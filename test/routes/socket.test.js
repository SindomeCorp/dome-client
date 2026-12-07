/* eslint indent: ["error", 2], quotes: ["error", "double"], semi: ["error", "always"] */
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import path from "node:path";
import net from "node:net";
import tls from "node:tls";
import dns from "node:dns";
import config from "../../src/config/index.js";
import logger from "../../src/logger.js";
import nock from "nock";
import { createSocket } from "../helpers/socket.js";

let importCounter = 0;
async function loadRoute(options = {}) {
  const hadProxied = Object.prototype.hasOwnProperty.call(config.node, "socketProxied");
  const origProxied = config.node.socketProxied;
  const hadMultiMud = Object.prototype.hasOwnProperty.call(config.node, "multiMud");
  const origMultiMud = config.node.multiMud;
  const hadMudTls = Object.prototype.hasOwnProperty.call(config.moo, "tlsEnabled");
  const origMudTls = config.moo.tlsEnabled;
  if (Object.prototype.hasOwnProperty.call(options, "proxied")) {
    config.node.socketProxied = options.proxied;
  }
  if (Object.prototype.hasOwnProperty.call(options, "multiMud")) {
    config.node.multiMud = options.multiMud;
  }
  if (Object.prototype.hasOwnProperty.call(options, "mudTlsEnabled")) {
    config.moo.tlsEnabled = options.mudTlsEnabled;
  }
  const route = await import(`../../src/controllers/socket.js?cachebust=${importCounter++}`);
  if (hadProxied) {
    config.node.socketProxied = origProxied;
  } else {
    delete config.node.socketProxied;
  }
  if (hadMultiMud) {
    config.node.multiMud = origMultiMud;
  } else {
    delete config.node.multiMud;
  }
  if (hadMudTls) {
    config.moo.tlsEnabled = origMudTls;
  } else {
    delete config.moo.tlsEnabled;
  }
  return route;
}

test("error utility logs via stub logger", async (t) => {
  const messages = { error: [], debug: [] };
  const debug = t.mock.method(logger, "debug", () => {});
  const childMock = t.mock.method(logger, "child", () => ({
    error: msg => messages.error.push(msg),
    debug: msg => messages.debug.push(msg),
    info: () => {},
  }));
  const route = await loadRoute();
  const err = new Error("boom");
  route.error(err);
  assert.deepEqual(messages.error, [err]);
  assert.ok(messages.debug.includes("args:"));
  assert.deepEqual(childMock.mock.calls.at(-1).arguments, [{ namespace: "controllers/socket" }]);
  assert.match(debug.mock.calls[0].arguments[0], /Error: boom/);
  childMock.mock.restore();
});

test("handles net.connect failure and releases the provisional socket", async (t) => {
  const moo = new EventEmitter();
  const err = new Error("connect fail");
  const errorLogs = [];
  t.mock.method(logger, "child", () => ({
    error: (message) => errorLogs.push(message),
    info: () => {},
    debug: () => {}
  }));
  t.mock.method(net, "connect", () => {
    process.nextTick(() => moo.emit("error", err));
    return moo;
  });
  const reverse = t.mock.method(dns.promises, "reverse", async () => ["host"]);
  const route = await loadRoute();
  const { socket, events } = createSocket();
  await route.connection(socket);

  assert.ok(errorLogs.some((message) => message.includes("error while connecting to moo")));
  assert.ok(errorLogs.some((message) => message.includes("ERR 127.0.0.1") && message.endsWith("connect fail")));
  assert.deepEqual(events, [["error", err.toString()]]);
  assert.equal(reverse.mock.callCount(), 0);
  assert.equal(socket.listenerCount("disconnect"), 0);
  assert.equal(moo.listenerCount("data"), 0);
});

test("connection emits error when connect handshake times out", async (t) => {
  const original = {
    connect: net.connect,
    reverse: dns.promises.reverse,
  };
  const timerUnref = t.mock.fn();
  const connectTimeoutMock = t.mock.method(global, "setTimeout", (fn) => {
    fn();
    return { unref: timerUnref };
  });
  net.connect = () => new EventEmitter();
  dns.promises.reverse = async () => [];
  const route = await loadRoute();
  const { socket, events } = createSocket();
  await route.connection(socket);
  assert.ok(events.some(e => e[0] === "error" && String(e[1]).includes("socket connect timeout")));
  assert.equal(timerUnref.mock.callCount(), 1);
  connectTimeoutMock.mock.restore();
  net.connect = original.connect;
  dns.promises.reverse = original.reverse;
});

test("connection connect handler clears socket timeout timer", async (t) => {
  const moo = new EventEmitter();
  moo.write = () => {};
  moo.end = () => {};
  const original = {
    connect: net.connect,
    reverse: dns.promises.reverse,
  };
  const connectTimeoutMock = t.mock.method(global, "setTimeout", () => ({ unref() {} }));
  const clearTimeoutMock = t.mock.method(global, "clearTimeout", t.mock.fn());
  net.connect = () => moo;
  dns.promises.reverse = async () => [];
  const route = await loadRoute();
  const { socket } = createSocket();
  const p = route.connection(socket);
  moo.emit("connect");
  await p;
  assert.equal(clearTimeoutMock.mock.callCount(), 1);
  connectTimeoutMock.mock.restore();
  clearTimeoutMock.mock.restore();
  net.connect = original.connect;
  dns.promises.reverse = original.reverse;
});

test("negotiates GMCP and forwards Aardwolf-style vitals and room data", async (t) => {
  const moo = new EventEmitter();
  const writes = [];
  moo.write = (data) => writes.push(data);
  t.mock.method(net, "connect", () => moo);
  t.mock.method(dns.promises, "reverse", async () => []);
  const route = await loadRoute({ multiMud: true });
  const { socket, events } = createSocket();
  socket.handshake.query = { host: "AardMud.org", port: "4000" };
  const connection = route.connection(socket);
  moo.emit("connect");
  await connection;
  assert.equal(events.find(([name]) => name === "connected")[3], "aardwolf");

  const offer = Buffer.from([255, 251, 201]);
  const frame = (message) => Buffer.concat([Buffer.from([255, 250, 201]), Buffer.from(message), Buffer.from([255, 240])]);
  const vitals = { hp: 100, mana: 90, moves: 42 };
  const maxStats = { maxhp: 150, maxmana: 120 };
  const room = { num: 5922, name: "At the entrance of the park", exits: { e: 5920, s: 5916 } };
  const vitalsFrame = frame(`Char.Vitals ${JSON.stringify(vitals)}`);
  moo.emit("data", vitalsFrame);
  moo.emit("data", offer.subarray(0, 2));
  moo.emit("data", offer.subarray(2));
  moo.emit("data", offer);
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].subarray(0, 3), Buffer.from([255, 253, 201]));
  assert.match(writes[0].toString(), /Core\.Hello \{"client":"Dome Client","version":"[^"]+"\}/);
  assert.match(writes[0].toString(), /Core\.Supports\.Set \["Char 1","Room 1"\]/);

  moo.emit("data", vitalsFrame.subarray(0, 10));
  moo.emit("data", Buffer.concat([
    vitalsFrame.subarray(10),
    frame(`room.info ${JSON.stringify(room)}`),
    frame(`Char.Maxstats ${JSON.stringify(maxStats)}`),
    frame("room.info invalid JSON"),
    frame(`custom.room ${JSON.stringify(["n", "e"])}`),
    frame("!invalid.name {}"),
    Buffer.from("ordinary output\r\n")
  ]));
  moo.emit("data", Buffer.from([255, 252, 201]));
  moo.emit("data", vitalsFrame);

  assert.deepEqual(events.filter(([name]) => name.startsWith("gmcp-")), [
    ["gmcp-status", true],
    ["gmcp-data", { name: "char.vitals", data: vitals }],
    ["gmcp-data", { name: "room.info", data: room }],
    ["gmcp-data", { name: "char.maxstats", data: maxStats }],
    ["gmcp-data", { name: "custom.room", data: ["n", "e"] }],
    ["gmcp-status", false]
  ]);
  assert.ok(events.some(([name, value]) => name === "data" && value === "ordinary output\r\n"));
  assert.deepEqual(writes[1], Buffer.from([255, 254, 201]));
});

test("userIp handles object and proxied addresses", async () => {
  const moo = new EventEmitter();
  moo.write = () => {};
  moo.end = () => {};
  const original = {
    connect: net.connect,
    reverse: dns.promises.reverse,
  };
  net.connect = () => moo;
  dns.promises.reverse = async () => [];
  const route = await loadRoute();
  const { socket } = createSocket();
  socket.handshake.address = { address: "127.0.0.1" };
  const p = route.connection(socket);
  moo.emit("connect");
  await p;
  assert.equal(socket.hostname, "127.0.0.1");
  net.connect = original.connect;
  dns.promises.reverse = original.reverse;

  const proxiedRoute = await loadRoute({ proxied: true });
  const { socket: proxiedSocket } = createSocket();
  proxiedSocket.handshake.address = "9.9.9.9";
  proxiedSocket.handshake.headers["x-forwarded-for"] = "5.6.7.8";
  assert.equal(proxiedRoute.userIp(proxiedSocket), "5.6.7.8");

  const { socket: shapedSocket } = createSocket();
  shapedSocket.handshake.address = { nope: "::ffff:8.8.8.8" };
  assert.throws(() => route.userIp(shapedSocket), /replace is not a function/);
});

test("connection uses query host/port only when multi-mud is enabled", async () => {
  const moo = new EventEmitter();
  moo.write = () => {};
  moo.end = () => {};
  const connectCalls = [];
  const original = {
    connect: net.connect,
    reverse: dns.promises.reverse,
  };
  net.connect = (opts) => {
    connectCalls.push(opts);
    return moo;
  };
  dns.promises.reverse = async () => [];

  const multiRoute = await loadRoute({ multiMud: true });
  const { socket: multiSocket } = createSocket();
  multiSocket.handshake.query = { host: "example.org", port: "7777" };
  const p1 = multiRoute.connection(multiSocket);
  moo.emit("connect");
  await p1;
  assert.equal(connectCalls[0]?.host, "example.org");
  assert.equal(connectCalls[0]?.port, 7777);
  assert.equal(typeof connectCalls[0]?.lookup, "function");

  const singleRoute = await loadRoute({ multiMud: false });
  const { socket: singleSocket } = createSocket();
  singleSocket.handshake.query = { host: "example.net", port: "8888" };
  const p2 = singleRoute.connection(singleSocket);
  moo.emit("connect");
  await p2;
  assert.equal(connectCalls[1]?.host, config.moo.host);
  assert.equal(connectCalls[1]?.port, config.moo.port);
  assert.equal(connectCalls[1]?.lookup, undefined);

  net.connect = original.connect;
  dns.promises.reverse = original.reverse;

  const metricsPath = path.join(process.cwd(), "data", "multi-mud-metrics.json");
  await fs.rm(metricsPath, { force: true });
});

test("disconnect during connection setup releases the transport without starting a session", async (t) => {
  for (const stage of ["pending", "transport ready", "already disconnected"]) {
    await t.test(stage, { timeout: 1000 }, async (t) => {
      const mud = new EventEmitter();
      mud.destroy = t.mock.fn();
      t.mock.method(net, "connect", () => mud);
      const reverse = t.mock.method(dns.promises, "reverse", async () => []);
      const { connection } = await loadRoute({ multiMud: false, mudTlsEnabled: false });
      const { socket, events } = createSocket();

      const pending = connection(socket);
      if (stage === "pending") socket.emit("disconnect");
      mud.emit("connect");
      if (stage === "transport ready") socket.emit("disconnect");
      if (stage === "already disconnected") socket.disconnected = true;
      await pending;

      assert.equal(mud.destroy.mock.callCount(), 1);
      assert.equal(reverse.mock.callCount(), 0);
      assert.equal(mud.listenerCount("data"), 0);
      assert.equal(socket.listenerCount("disconnect"), 0);
      assert.deepEqual(events.filter(([event]) => event !== "disconnect"), []);
    });
  }
});

test("the socket route strips and logs Telnet negotiation while forwarding text", async (t) => {
  const mud = new EventEmitter();
  t.mock.method(net, "connect", () => mud);
  t.mock.method(dns.promises, "reverse", async () => []);
  const debug = t.mock.fn();
  t.mock.method(logger, "child", () => ({ debug, info() {} }));
  const { connection } = await loadRoute({ multiMud: false, mudTlsEnabled: false });
  const { socket, events } = createSocket();

  const pending = connection(socket);
  mud.emit("connect");
  await pending;
  mud.emit("data", Buffer.concat([Buffer.from([255, 251, 1]), Buffer.from("fixture text")]));

  assert.deepEqual(events.filter(([event]) => event === "data"), [["data", "fixture text"]]);
  assert.ok(debug.mock.calls.some(({ arguments: [message] }) => message === "telnet iac command: WILL 1"));
});

test("connection selects TLS connector from single-MUD env config", async () => {
  const moo = new EventEmitter();
  moo.write = () => {};
  moo.end = () => {};
  const netCalls = [];
  const tlsCalls = [];
  const original = {
    connect: net.connect,
    tlsConnect: tls.connect,
    reverse: dns.promises.reverse,
  };
  net.connect = (opts) => {
    netCalls.push(opts);
    return moo;
  };
  tls.connect = (opts) => {
    tlsCalls.push(opts);
    return moo;
  };
  dns.promises.reverse = async () => [];

  const route = await loadRoute({ multiMud: false, mudTlsEnabled: true });
  const { socket } = createSocket();
  socket.handshake.query = { host: "example.net", port: "8888", transport_mode: "tcp" };
  const pending = route.connection(socket);
  moo.emit("secureConnect");
  await pending;

  assert.equal(netCalls.length, 0);
  assert.equal(tlsCalls[0]?.host, config.moo.host);
  assert.equal(tlsCalls[0]?.port, config.moo.port);

  net.connect = original.connect;
  tls.connect = original.tlsConnect;
  dns.promises.reverse = original.reverse;
});

test("connection honors multi-mud TLS query only when feature is enabled", async () => {
  const moo = new EventEmitter();
  moo.write = () => {};
  moo.end = () => {};
  const netCalls = [];
  const tlsCalls = [];
  const original = {
    connect: net.connect,
    tlsConnect: tls.connect,
    reverse: dns.promises.reverse,
  };
  net.connect = (opts) => {
    netCalls.push(opts);
    return moo;
  };
  tls.connect = (opts) => {
    tlsCalls.push(opts);
    return moo;
  };
  dns.promises.reverse = async () => [];

  const enabledRoute = await loadRoute({ multiMud: true, mudTlsEnabled: true });
  const { socket: tlsSocket } = createSocket();
  tlsSocket.handshake.query = { host: "secure.example", port: "6697", transport_mode: "tls" };
  const pendingTls = enabledRoute.connection(tlsSocket);
  moo.emit("secureConnect");
  await pendingTls;

  const disabledRoute = await loadRoute({ multiMud: true, mudTlsEnabled: false });
  const { socket: tcpSocket } = createSocket();
  tcpSocket.handshake.query = { host: "plain.example", port: "7777", transport_mode: "tls" };
  const pendingTcp = disabledRoute.connection(tcpSocket);
  moo.emit("connect");
  await pendingTcp;

  assert.equal(tlsCalls[0]?.host, "secure.example");
  assert.equal(tlsCalls[0]?.port, 6697);
  assert.equal(netCalls[0]?.host, "plain.example");
  assert.equal(netCalls[0]?.port, 7777);

  net.connect = original.connect;
  tls.connect = original.tlsConnect;
  dns.promises.reverse = original.reverse;
});

test("connection falls back to configured host/port for invalid query port", async () => {
  const moo = new EventEmitter();
  moo.write = () => {};
  moo.end = () => {};
  const connectCalls = [];
  const original = {
    connect: net.connect,
    reverse: dns.promises.reverse,
  };
  net.connect = (opts) => {
    connectCalls.push(opts);
    return moo;
  };
  dns.promises.reverse = async () => [];

  const route = await loadRoute({ multiMud: true });
  const { socket } = createSocket();
  socket.handshake.query = { host: "example.org", port: "22" };
  const p = route.connection(socket);
  moo.emit("connect");
  await p;

  assert.equal(connectCalls[0]?.host, config.moo.host);
  assert.equal(connectCalls[0]?.port, config.moo.port);

  net.connect = original.connect;
  dns.promises.reverse = original.reverse;
});

test("multi-MUD rejects private targets and reports a destination policy error", async (t) => {
  const dial = t.mock.method(net, "connect", () => assert.fail("private host reached the dialer"));
  const route = await loadRoute({ multiMud: true });
  const { socket } = createSocket();
  socket.handshake.query = { host: "10.0.0.1", port: "7777" };
  let error;
  socket.on("error", (value) => { error = value; });
  await route.connection(socket);
  assert.equal(dial.mock.callCount(), 0);
  assert.deepEqual(error, { code: "MUD_DESTINATION_BLOCKED" });
});

test("logUser formats info messages", async (t) => {
  const entries = [];
  const childMock = t.mock.method(logger, "child", () => ({
    info: msg => entries.push(msg),
    error: () => {},
    debug: () => {},
  }));
  const route = await loadRoute();
  const { socket } = createSocket();
  route.logUser(socket, "HI", ["there"]);
  route.logUser(socket);
  assert.deepEqual(entries, ["HI 127.0.0.1 there", " 127.0.0.1"]);
  childMock.mock.restore();
});

test("userIp strips ipv6-mapped prefix", async () => {
  const route = await loadRoute();
  const { socket } = createSocket();
  socket.handshake.address = "::ffff:10.2.3.4";
  assert.equal(route.userIp(socket), "10.2.3.4");
});

test("logError logs error details", async (t) => {
  const entries = [];
  const childMock = t.mock.method(logger, "child", () => ({
    error: (...args) => entries.push(args),
    info: () => {},
    debug: () => {},
  }));
  const route = await loadRoute();
  const { socket } = createSocket();
  const err = new Error("fail");
  route.logError(socket, err);
  assert.equal(entries.length, 1);
  const [msg, obj] = entries[0];
  assert.ok(msg.startsWith("ERR 127.0.0.1"));
  assert.match(msg, /fail/);
  assert.equal(obj, err);
  childMock.mock.restore();
});

test("network error codes remain visible for connections without device details", async (t) => {
  const error = t.mock.fn();
  t.mock.method(logger, "child", () => ({ error }));
  const route = await loadRoute();
  const { socket } = createSocket();
  const failure = { code: "ENOTFOUND" };

  route.logError(socket, failure);
  route.logError(socket, new Error(""));

  const { arguments: [message, detail] } = error.mock.calls[0];
  assert.equal(message, "ERR 127.0.0.1 Other 0.0.0    ENOTFOUND");
  assert.equal(detail, failure);
  assert.equal(error.mock.calls[1].arguments[0], "ERR 127.0.0.1 Other 0.0.0    ");
});

test("logUser handles error objects", async (t) => {
  const entries = [];
  const childMock = t.mock.method(logger, "child", () => ({
    error: (msg, obj) => entries.push([msg, obj]),
    info: () => {},
    debug: () => {},
  }));
  const route = await loadRoute();
  const { socket } = createSocket();
  const err = new Error("bad");
  route.logUser(socket, err, ["oops"]);
  assert.equal(entries.length, 1);
  const [msg, obj] = entries[0];
  assert.ok(msg.startsWith("ERR 127.0.0.1"));
  assert.equal(obj, err);
  childMock.mock.restore();
});

test("logUser treats plain objects without message/code as info labels", async (t) => {
  const infoEntries = [];
  const errorEntries = [];
  const childMock = t.mock.method(logger, "child", () => ({
    info: msg => infoEntries.push(msg),
    error: (msg, obj) => errorEntries.push([msg, obj]),
    debug: () => {},
  }));
  const route = await loadRoute();
  const { socket } = createSocket();
  route.logUser(socket, {});
  assert.equal(infoEntries.length, 1);
  assert.ok(infoEntries[0].startsWith("[object Object] 127.0.0.1"));
  assert.equal(errorEntries.length, 0);
  childMock.mock.restore();
});

async function runDnsTest(t, proxied) {
  const infoLogs = [];
  const childMock = t.mock.method(logger, "child", () => ({
    info: msg => infoLogs.push(msg),
    error: () => {},
    debug: () => {},
  }));
  const route = await loadRoute({ proxied });
  const originals = { connect: net.connect, reverse: dns.promises.reverse };
  const moo = new EventEmitter();
  moo.write = () => {};
  net.connect = () => moo;
  dns.promises.reverse = async () => { const e = new Error("x"); e.code = "NOTFOUND"; throw e; };
  const { socket } = createSocket();
  if (proxied) {
    socket.handshake.address = "9.9.9.9";
    socket.handshake.headers["x-forwarded-for"] = "5.6.7.8";
  } else {
    socket.handshake.address = "2.3.4.5";
  }
  const p = route.connection(socket);
  moo.emit("connect");
  await p;
  const expectedIp = proxied ? "5.6.7.8" : "2.3.4.5";
  assert.ok(infoLogs.some(m => m.includes(`DNS ${expectedIp} NOTFOUND`)));
  net.connect = originals.connect;
  dns.promises.reverse = originals.reverse;
  childMock.mock.restore();
}

test("connection logs DNS error for direct IP", async (t) => {
  await runDnsTest(t, false);
});

test("connection logs DNS error for proxied IP", async (t) => {
  await runDnsTest(t, true);
});

test("dns reverse handling", async (t) => {
  await t.test("success", async () => {
    const moo = new EventEmitter();
    moo.write = () => {};
    moo.end = () => {};
    const original = {
      connect: net.connect,
      reverse: dns.promises.reverse,
      child: logger.child,
    };
    const infoLogs = [];
    logger.child = () => ({
      info: msg => infoLogs.push(msg),
      error: () => {},
      debug: () => {},
    });
    net.connect = () => moo;
    dns.promises.reverse = async () => ["host.name"];
    const route = await loadRoute();
    const { socket } = createSocket();
    const p = route.connection(socket);
    moo.emit("connect");
    await p;
    assert.equal(socket.hostname, "host.name");
    assert.ok(infoLogs.includes("DNS 127.0.0.1 host.name "));
    net.connect = original.connect;
    dns.promises.reverse = original.reverse;
    logger.child = original.child;
  });

  await t.test("ENOTIMP", async () => {
    const moo = new EventEmitter();
    moo.write = () => {};
    moo.end = () => {};
    const original = {
      connect: net.connect,
      reverse: dns.promises.reverse,
      child: logger.child,
    };
    const debugLogs = [];
    logger.child = () => ({
      debug: msg => debugLogs.push(msg),
      info: () => {},
      error: () => {},
    });
    net.connect = () => moo;
    dns.promises.reverse = async () => { const e = new Error("x"); e.code = "ENOTIMP"; throw e; };
    const route = await loadRoute();
    const { socket } = createSocket();
    const p = route.connection(socket);
    moo.emit("connect");
    await p;
    assert.ok(debugLogs.some(m => m.includes("reverse dns not implemented")));
    net.connect = original.connect;
    dns.promises.reverse = original.reverse;
    logger.child = original.child;
  });

  for (const code of ["NOTFOUND", "SERVFAIL", "TIMEOUT"]) {
    await t.test(code, async () => {
      const moo = new EventEmitter();
      moo.write = () => {};
      moo.end = () => {};
      const original = {
        connect: net.connect,
        reverse: dns.promises.reverse,
        child: logger.child,
      };
      const infoLogs = [];
      logger.child = () => ({
        info: msg => infoLogs.push(msg),
        error: () => {},
        debug: () => {},
      });
      net.connect = () => moo;
      dns.promises.reverse = async () => { const e = new Error("x"); e.code = code; throw e; };
      const route = await loadRoute();
      const { socket } = createSocket();
      const p = route.connection(socket);
      moo.emit("connect");
      await p;
      assert.ok(infoLogs.some(m => m.includes("DNS") && m.includes(code)));
      net.connect = original.connect;
      dns.promises.reverse = original.reverse;
      logger.child = original.child;
    });
  }

  await t.test("throws", async () => {
    const moo = new EventEmitter();
    moo.write = () => {};
    moo.end = () => {};
    const original = {
      connect: net.connect,
      reverse: dns.promises.reverse,
      child: logger.child,
    };
    const errorLogs = [];
    logger.child = () => ({
      error: msg => errorLogs.push(msg),
      info: () => {},
      debug: () => {},
    });
    net.connect = () => moo;
    dns.promises.reverse = async () => { throw new Error("boom"); };
    const route = await loadRoute();
    const { socket } = createSocket();
    const p = route.connection(socket);
    moo.emit("connect");
    await p;
    assert.ok(errorLogs.some(m => m.includes("exception while resolving name")));
    net.connect = original.connect;
    dns.promises.reverse = original.reverse;
    logger.child = original.child;
  });

  await t.test("throws synchronously", async () => {
    const moo = new EventEmitter();
    moo.write = () => {};
    moo.end = () => {};
    const original = {
      connect: net.connect,
      reverse: dns.promises.reverse,
      child: logger.child,
    };
    const errorLogs = [];
    logger.child = () => ({
      error: msg => errorLogs.push(msg),
      info: () => {},
      debug: () => {},
    });
    net.connect = () => moo;
    dns.promises.reverse = () => { throw new Error("sync"); };
    const route = await loadRoute();
    const { socket } = createSocket();
    const p = route.connection(socket);
    moo.emit("connect");
    await p;
    assert.ok(errorLogs.some(m => m.includes("exception while resolving name")));
    net.connect = original.connect;
    dns.promises.reverse = original.reverse;
    logger.child = original.child;
  });
});

test("moo and socket events", async (t) => {
  await t.test("handles moo end", async () => {
    const moo = new EventEmitter();
    moo.write = () => {};
    moo.end = () => {};
    const original = {
      connect: net.connect,
      reverse: dns.promises.reverse,
      child: logger.child,
    };
    const debugLogs = [];
    logger.child = () => ({
      debug: msg => debugLogs.push(msg),
      info: () => {},
      error: () => {},
    });
    net.connect = () => moo;
    dns.promises.reverse = async () => ["host"];
    const route = await loadRoute();
    const { socket, events } = createSocket();
    const p = route.connection(socket);
    moo.emit("connect");
    await p;
    moo.emit("end");
    assert.ok(events.some(e => e[0] === "disconnected"));
    assert.equal(socket.isActive, false);
    moo.emit("end");
    assert.ok(debugLogs.some(m => m.includes("socket is no longer active")));
    net.connect = original.connect;
    dns.promises.reverse = original.reverse;
    logger.child = original.child;
  });

  await t.test("logs socket error", async () => {
    const moo = new EventEmitter();
    moo.write = () => {};
    moo.end = () => {};
    const original = {
      connect: net.connect,
      reverse: dns.promises.reverse,
      child: logger.child,
    };
    const errorLogs = [];
    logger.child = () => ({
      error: msg => errorLogs.push(msg),
      info: () => {},
      debug: () => {},
    });
    net.connect = () => { process.nextTick(() => moo.emit("connect")); return moo; };
    dns.promises.reverse = async () => ["host"];
    const route = await loadRoute();
    const { socket } = createSocket();
    await route.connection(socket);
    const err = new Error("sock");
    socket.emit("error", err);
    assert.ok(errorLogs.some(m => m.includes("socket error event occurred")));
    net.connect = original.connect;
    dns.promises.reverse = original.reverse;
    logger.child = original.child;
  });

  await t.test("moo error event respects isActive", async () => {
    const moo = new EventEmitter();
    moo.write = () => {};
    moo.end = () => {};
    const original = {
      connect: net.connect,
      reverse: dns.promises.reverse,
    };
    net.connect = () => moo;
    dns.promises.reverse = async () => ["host"];
    const route = await loadRoute();
    const { socket, events } = createSocket();
    const p = route.connection(socket);
    moo.emit("connect");
    await p;
    const err1 = new Error("boom");
    moo.emit("error", err1);
    assert.ok(events.some(e => e[0] === "error" && e[1] === err1));
    socket.isActive = false;
    const err2 = new Error("later");
    moo.emit("error", err2);
    const errs = events.filter(e => e[0] === "error");
    assert.equal(errs.length, 1);
    net.connect = original.connect;
    dns.promises.reverse = original.reverse;
  });

  await t.test("shorten-on toggles flag", async () => {
    const moo = new EventEmitter();
    moo.write = () => {};
    moo.end = () => {};
    const original = {
      connect: net.connect,
      reverse: dns.promises.reverse,
    };
    net.connect = () => { process.nextTick(() => moo.emit("connect")); return moo; };
    dns.promises.reverse = async () => ["host"];
    const route = await loadRoute();
    const { socket } = createSocket();
    await route.connection(socket);
    assert.equal(socket.shortenUrls, undefined);
    socket.emit("shorten-on");
    assert.equal(socket.shortenUrls, true);
    net.connect = original.connect;
    dns.promises.reverse = original.reverse;
  });

  await t.test("shorten-on is ignored when shortener is disabled", async () => {
    const original = {
      connect: net.connect,
      reverse: dns.promises.reverse,
      shortenEnabled: config.shorten.enabled,
    };
    config.shorten.enabled = false;
    const moo = new EventEmitter();
    moo.write = () => {};
    moo.end = () => {};
    net.connect = () => { process.nextTick(() => moo.emit("connect")); return moo; };
    dns.promises.reverse = async () => ["host"];
    const route = await loadRoute();
    const { socket } = createSocket();
    await route.connection(socket);
    socket.emit("shorten-on");
    assert.equal(socket.shortenUrls, undefined);
    config.shorten.enabled = original.shortenEnabled;
    net.connect = original.connect;
    dns.promises.reverse = original.reverse;
  });
});

test("socket route connection lifecycle", async (t) => {
  await t.test("forwards data and shortens URLs", async t => {
    const moo = new EventEmitter();
    moo.write = (data, enc, cb) => { if (cb) cb(); };
    moo.end = () => { moo.emit("end"); };

    const original = {
      connect: net.connect,
      reverse: dns.promises.reverse,
    };
    net.connect = (options, ...args) => {
      // Leave native fetch's connection available to the HTTP interceptor.
      if (options?.host === config.moo.host && options.port === config.moo.port) return moo;
      return original.connect(options, ...args);
    };
    dns.promises.reverse = async () => ["host"];
    t.after(() => {
      net.connect = original.connect;
      dns.promises.reverse = original.reverse;
      nock.cleanAll();
    });

    const longUrl = "http://example.com/" + "a".repeat(60);

    const scope = nock(`http://${config.shorten.host}:${config.shorten.port}`)
      .post(config.shorten.path)
      .reply(200, { url: longUrl, key: "abc" });

    const route = await loadRoute();
    const { socket, events } = createSocket();
    const p = route.connection(socket);
    moo.emit("connect");
    await p;
    assert.ok(events.some(e => e[0] === "connected"));

    moo.emit("data", Buffer.from("plain"));
    assert.ok(events.some(e => e[0] === "data" && e[1] === "plain"));
    assert.equal(scope.isDone(), false);

    socket.emit("shorten-on");
    assert.equal(socket.shortenUrls, true);
    await new Promise(resolve => {
      socket.once("data", resolve);
      moo.emit("data", Buffer.from(longUrl));
    });
    const lastData = events.filter(e => e[0] === "data").pop();
    assert.equal(lastData[1], `https://${config.shorten.domain}/abc`);
    scope.done();
  });

  await t.test("marker response falls back to userIp when hostname is not present", async () => {
    const moo = new EventEmitter();
    const writes = [];
    moo.write = (data, _enc, cb) => {
      writes.push(data);
      if (typeof cb === "function") {
        cb();
      }
    };
    moo.end = () => {};

    const original = {
      connect: net.connect,
      reverse: dns.promises.reverse,
    };
    net.connect = () => moo;
    dns.promises.reverse = async () => [];

    const route = await loadRoute();
    const { socket } = createSocket();
    socket.handshake.address = "127.0.0.9";
    const p = route.connection(socket);
    moo.emit("connect");
    await p;

    delete socket.hostname;
    moo.emit("data", Buffer.from("hi\r\n#$# dome-client-user\r\n"));
    await new Promise(r => setImmediate(r));
    assert.ok(writes.some(line => line.includes("@dome-client-user 127.0.0.9\r\n")));

    net.connect = original.connect;
    dns.promises.reverse = original.reverse;
  });

  await t.test("reports active write errors and ignores input after the session ends", async () => {
    const moo = new EventEmitter();
    const err = new Error("write fail");
    moo.write = () => { throw err; };
    moo.end = () => {};

    const original = {
      connect: net.connect,
      reverse: dns.promises.reverse,
      child: logger.child,
    };

    const errorLogs = [];
    logger.child = () => ({
      error: msg => errorLogs.push(msg),
      info: () => {},
      debug: () => {},
    });

    net.connect = () => moo;
    dns.promises.reverse = async () => ["host"];

    const route = await loadRoute();
    const { socket, events } = createSocket();
    const p = route.connection(socket);
    moo.emit("connect");
    await p;

    socket.emit("input", "look");
    await new Promise(r => setImmediate(r));
    assert.ok(errorLogs.some(m => m.includes("exception while writing to moo")));
    assert.equal(errorLogs.filter(m => m === err.stack).length, 1);
    assert.ok(events.some(e => e[0] === "error" && e[1] === err));

    const errorCount = events.filter(e => e[0] === "error").length;
    socket.isActive = false;
    socket.emit("input", "look");
    await new Promise(r => setImmediate(r));
    assert.equal(errorLogs.filter(m => m === err.stack).length, 1);
    assert.equal(events.filter(e => e[0] === "error").length, errorCount);

    net.connect = original.connect;
    dns.promises.reverse = original.reverse;
    logger.child = original.child;
  });

  await t.test("connect timeout path emits exactly one terminal error and no connected", async (t) => {
    const original = {
      connect: net.connect,
      reverse: dns.promises.reverse,
    };
    const connectTimeoutMock = t.mock.method(global, "setTimeout", (fn) => {
      process.nextTick(fn);
      return { unref() {} };
    });
    net.connect = () => new EventEmitter();
    dns.promises.reverse = async () => [];
    const route = await loadRoute();
    const { socket, events } = createSocket();
    await route.connection(socket);
    const errorEvents = events.filter(e => e[0] === "error" && String(e[1]).includes("socket connect timeout"));
    const connectedEvents = events.filter(e => e[0] === "connected");
    assert.equal(errorEvents.length, 1);
    assert.equal(connectedEvents.length, 0);
    connectTimeoutMock.mock.restore();
    net.connect = original.connect;
    dns.promises.reverse = original.reverse;
  });

  await t.test("handles @quit and disconnect", async () => {
    const moo = new EventEmitter();
    const writes = [];
    moo.write = (data, enc, cb) => { writes.push(data); if (cb) cb(); };
    moo.end = () => { moo.emit("end"); };

    const original = {
      connect: net.connect,
      reverse: dns.promises.reverse,
    };

    net.connect = () => moo;
    dns.promises.reverse = async () => ["host"];

    const route = await loadRoute();
    const { socket, events } = createSocket();
    const p = route.connection(socket);
    moo.emit("connect");
    await p;

    socket.emit("input", "@quit");
    await new Promise(r => setImmediate(r));
    const writeCalled = writes.length;

    assert.equal(writeCalled, 1);
    assert.ok(writes.includes("@quit\r\n"));
    assert.ok(events.some(e => e[0] === "disconnected"));
    assert.equal(socket.isActive, false);
    assert.equal(moo.socketQuit, true);

    const disconnectCount = events.filter(e => e[0] === "disconnected").length;
    socket.emit("disconnect", "after-quit");
    assert.equal(events.filter(e => e[0] === "disconnected").length, disconnectCount);

    net.connect = original.connect;
    dns.promises.reverse = original.reverse;
  });

  await t.test("handles @quit with CRLF form", async () => {
    const moo = new EventEmitter();
    const writes = [];
    moo.write = (data, enc, cb) => { writes.push(data); if (cb) cb(); };
    moo.end = () => { moo.emit("end"); };
    const original = {
      connect: net.connect,
      reverse: dns.promises.reverse,
    };
    net.connect = () => moo;
    dns.promises.reverse = async () => ["host"];
    const route = await loadRoute();
    const { socket, events } = createSocket();
    const p = route.connection(socket);
    moo.emit("connect");
    await p;
    socket.emit("input", "@quit\r\n");
    await new Promise(r => setImmediate(r));
    assert.ok(writes.includes("@quit\r\n\r\n"));
    assert.ok(events.some(e => e[0] === "disconnected"));
    assert.equal(socket.isActive, false);
    net.connect = original.connect;
    dns.promises.reverse = original.reverse;
  });

  await t.test("emits status for non-quit commands", async () => {
    const moo = new EventEmitter();
    const writes = [];
    let writeCbCalled = false;
    moo.write = (data, enc, cb) => {
      writes.push(data);
      if (cb) {
        writeCbCalled = true;
        cb();
      }
    };
    moo.end = () => {};

    const original = {
      connect: net.connect,
      reverse: dns.promises.reverse,
    };

    net.connect = () => moo;
    dns.promises.reverse = async () => ["host"];

    const route = await loadRoute();
    const { socket, events } = createSocket();
    const p = route.connection(socket);
    moo.emit("connect");
    await p;

    socket.emit("input", "look");
    await new Promise(r => setImmediate(r));
    assert.equal(writeCbCalled, true);
    assert.ok(writes.includes("look\r\n"));
    assert.ok(events.some(e => e[0] === "status" && e[1] === "sent 4 characters"));
    assert.ok(!events.some(e => e[0] === "disconnected"));

    net.connect = original.connect;
    dns.promises.reverse = original.reverse;
  });

  await t.test("status and connection metadata emits after successful input", async () => {
    const moo = new EventEmitter();
    const writes = [];
    moo.write = (data, enc, cb) => {
      writes.push(data);
      if (cb) {
        cb();
      }
    };
    moo.end = () => {};
    const original = {
      connect: net.connect,
      reverse: dns.promises.reverse,
    };
    net.connect = () => moo;
    dns.promises.reverse = async () => ["host"];
    const route = await loadRoute();
    const { socket, events } = createSocket();
    const p = route.connection(socket);
    moo.emit("connect");
    await p;
    assert.equal(socket.isActive, true);
    socket.emit("input", "look");
    await new Promise(r => setImmediate(r));
    assert.ok(writes.includes("look\r\n"));
    assert.ok(events.some(e => e[0] === "status" && String(e[1]).includes("command sent from")));
    net.connect = original.connect;
    dns.promises.reverse = original.reverse;
  });

  await t.test("does not emit data when socket is inactive", async () => {
    const moo = new EventEmitter();
    moo.write = (_data, _enc, cb) => { if (cb) cb(); };
    moo.end = () => {};
    const original = {
      connect: net.connect,
      reverse: dns.promises.reverse,
    };
    net.connect = () => moo;
    dns.promises.reverse = async () => ["host"];
    const route = await loadRoute();
    const { socket, events } = createSocket();
    const p = route.connection(socket);
    moo.emit("connect");
    await p;

    socket.isActive = false;
    moo.emit("data", Buffer.from("hidden"));
    assert.ok(!events.some(e => e[0] === "data" && e[1] === "hidden"));
    socket.emit("shorten-on");
    moo.emit("data", Buffer.from("http://example.com/" + "a".repeat(70)));
    assert.ok(!events.some(e => e[0] === "data"));

    net.connect = original.connect;
    dns.promises.reverse = original.reverse;
  });

  await t.test("input rejects null command", async () => {
    const moo = new EventEmitter();
    const writes = [];
    moo.write = (data, enc, cb) => { if (cb) cb(); };
    const originalWrite = moo.write;
    moo.write = (data, enc, cb) => {
      writes.push(data);
      originalWrite(data, enc, cb);
    };
    moo.end = () => {};
    const original = {
      connect: net.connect,
      reverse: dns.promises.reverse,
    };
    net.connect = () => moo;
    dns.promises.reverse = async () => ["host"];
    const route = await loadRoute();
    const { socket, events } = createSocket();
    const p = route.connection(socket);
    moo.emit("connect");
    await p;
    socket.emit("input", null);
    const cbErr = events.find(e => e[0] === "error")[1];
    assert.equal(cbErr.message, "no input");
    assert.equal(writes.length, 0);
    socket.emit("input", "look");
    await new Promise(r => setImmediate(r));
    assert.ok(writes.includes("look\r\n"));
    socket.emit("input", undefined);
    await new Promise(r => setImmediate(r));
    const noInputErrors = events.filter(e => e[0] === "error" && e[1]?.message === "no input");
    assert.ok(noInputErrors.length >= 2);
    net.connect = original.connect;
    dns.promises.reverse = original.reverse;
  });

  await t.test("does not treat commands containing @quit as a quit command", async () => {
    const moo = new EventEmitter();
    const writes = [];
    moo.write = (data, enc, cb) => { writes.push(data); if (cb) cb(); };
    moo.end = () => { moo.emit("end"); };
    const original = {
      connect: net.connect,
      reverse: dns.promises.reverse,
    };
    net.connect = () => moo;
    dns.promises.reverse = async () => ["host"];
    const route = await loadRoute();
    const { socket, events } = createSocket();
    const p = route.connection(socket);
    moo.emit("connect");
    await p;
    socket.emit("input", "say @quit");
    await new Promise(r => setImmediate(r));
    assert.ok(writes.includes("say @quit\r\n"));
    assert.equal(moo.socketQuit, undefined);
    assert.equal(socket.isActive, true);
    assert.ok(!events.some(e => e[0] === "disconnected"));
    net.connect = original.connect;
    dns.promises.reverse = original.reverse;
  });

  await t.test("connect command logs user", async () => {
    const moo = new EventEmitter();
    moo.write = (data, enc, cb) => { if (cb) cb(); };
    moo.end = () => {};
    const original = {
      connect: net.connect,
      reverse: dns.promises.reverse,
      child: logger.child,
    };
    const infoLogs = [];
    logger.child = () => ({
      info: msg => infoLogs.push(msg),
      error: () => {},
      debug: () => {},
    });
    net.connect = () => moo;
    dns.promises.reverse = async () => ["host"];
    const route = await loadRoute();
    const { socket } = createSocket();
    const p = route.connection(socket);
    moo.emit("connect");
    await p;
    socket.emit("input", "connect Alice pass");
    assert.ok(infoLogs.some(m => m.includes("USR 127.0.0.1 Alice")));

    socket.emit("input", "co Bob pass");
    assert.ok(infoLogs.some(m => m.includes("USR 127.0.0.1 Bob")));

    const before = infoLogs.filter(m => m.includes("USR 127.0.0.1")).length;
    socket.emit("input", "connect onlyname");
    const after = infoLogs.filter(m => m.includes("USR 127.0.0.1")).length;
    assert.equal(after, before);
    socket.emit("input", "co");
    socket.emit("input", "connect");
    const afterInvalid = infoLogs.filter(m => m.includes("USR 127.0.0.1")).length;
    assert.equal(afterInvalid, before);

    net.connect = original.connect;
    dns.promises.reverse = original.reverse;
    logger.child = original.child;
  });

  await t.test("disconnect event with reason writes @quit", async () => {
    const moo = new EventEmitter();
    const writes = [];
    moo.write = (data, enc, cb) => { writes.push(data); if (cb) cb(); };
    moo.end = () => {};

    const original = {
      connect: net.connect,
      reverse: dns.promises.reverse,
      child: logger.child,
    };

    const infoLogs = [];
    const debugLogs = [];
    logger.child = () => ({
      info: msg => infoLogs.push(msg),
      error: () => {},
      debug: msg => debugLogs.push(msg),
    });

    net.connect = () => moo;
    dns.promises.reverse = async () => ["host"];

    const route = await loadRoute();
    const { socket } = createSocket();
    const p = route.connection(socket);
    moo.emit("connect");
    await p;

    socket.emit("shorten-on");
    assert.equal(socket.shortenUrls, true);
    assert.equal(socket.isActive, true);

    assert.equal(moo.socketQuit, undefined);
    socket.emit("disconnect", "timeout");
    assert.ok(infoLogs.some(m => m.startsWith("BYE")));
    assert.ok(debugLogs.some(m => m.includes("disconnected from client: timeout")));
    assert.ok(writes.includes("@quit\r\n"));
    assert.equal(socket.isActive, false);

    net.connect = original.connect;
    dns.promises.reverse = original.reverse;
    logger.child = original.child;
  });

  await t.test("disconnect event without reason writes @quit", async () => {
    const moo = new EventEmitter();
    const writes = [];
    moo.write = (data, enc, cb) => { writes.push(data); if (cb) cb(); };
    moo.end = () => {};

    const original = {
      connect: net.connect,
      reverse: dns.promises.reverse,
      child: logger.child,
    };

    const infoLogs = [];
    const debugLogs = [];
    logger.child = () => ({
      info: msg => infoLogs.push(msg),
      debug: msg => debugLogs.push(msg),
      error: () => {},
    });

    net.connect = () => { process.nextTick(() => moo.emit("connect")); return moo; };
    dns.promises.reverse = async () => ["host"];

    const route = await loadRoute();
    const { socket } = createSocket();
    await route.connection(socket);
    assert.equal(socket.isActive, true);

    socket.emit("disconnect");
    assert.ok(infoLogs.some(m => m.startsWith("BYE")));
    assert.equal(debugLogs.length, 0);
    assert.ok(writes.includes("@quit\r\n"));
    assert.equal(socket.isActive, false);

    socket.emit("disconnect");
    assert.equal(writes.filter(w => w === "@quit\r\n").length, 1);

    net.connect = original.connect;
    dns.promises.reverse = original.reverse;
    logger.child = original.child;
  });

  await t.test("disconnect does not write quit when moo already marked socketQuit", async () => {
    const moo = new EventEmitter();
    const writes = [];
    moo.write = (data, enc, cb) => { writes.push(data); if (cb) cb(); };
    moo.end = () => {};
    const original = {
      connect: net.connect,
      reverse: dns.promises.reverse,
    };
    net.connect = () => moo;
    dns.promises.reverse = async () => ["host"];
    const route = await loadRoute();
    const { socket } = createSocket();
    const p = route.connection(socket);
    moo.emit("connect");
    await p;
    moo.socketQuit = true;
    socket.emit("disconnect", "already-quit");
    assert.equal(writes.filter(w => w === "@quit\r\n").length, 0);
    net.connect = original.connect;
    dns.promises.reverse = original.reverse;
  });

  await t.test("handles dome-client-user marker and data errors", async () => {
    const writes = [];
    const moo = new EventEmitter();
    moo.write = (data, enc, cb) => { writes.push(data); if (cb) cb(); };
    moo.end = () => {};

    const original = {
      connect: net.connect,
      reverse: dns.promises.reverse,
      child: logger.child,
    };
    const errorLogs = [];
    logger.child = () => ({
      error: msg => errorLogs.push(msg),
      info: () => {},
      debug: () => {},
    });
    net.connect = () => moo;
    dns.promises.reverse = async () => [];
    const route = await loadRoute();
    const { socket, events } = createSocket();
    const p = route.connection(socket);
    moo.emit("connect");
    await p;

    moo.emit("data", Buffer.from("#$# dome-client-user\r\n"));
    assert.ok(writes.some(w => w.startsWith("@dome-client-user")));
    moo.emit("data", Buffer.from("plain"));
    assert.ok(events.some(e => e[0] === "data" && e[1] === "plain"));
    moo.emit("data", { toString() { throw new Error("bad"); } });
    assert.ok(errorLogs.some(m => m.includes("exception caught when receiving data")));

    net.connect = original.connect;
    dns.promises.reverse = original.reverse;
    logger.child = original.child;
  });

  await t.test("propagates error events from moo", async () => {
    const moo = new EventEmitter();
    moo.write = (data, enc, cb) => { if (cb) cb(); };
    moo.end = () => {};

    const original = {
      connect: net.connect,
      reverse: dns.promises.reverse,
    };

    net.connect = () => moo;
    dns.promises.reverse = async () => ["host"];

    const route = await loadRoute();
    const { socket, events } = createSocket();
    const p = route.connection(socket);
    moo.emit("connect");
    await p;

    const err = new Error("boom");
    moo.emit("error", err);
    assert.ok(events.some(e => e[0] === "error" && e[1] === err));

    net.connect = original.connect;
    dns.promises.reverse = original.reverse;
  });

  await t.test("logs proxied address and device", async () => {
    const moo = new EventEmitter();
    const writes = [];
    moo.write = (data, enc, cb) => { writes.push(data); if (cb) cb(); };
    moo.end = () => {};

    const hadProxied = Object.prototype.hasOwnProperty.call(config.node, "socketProxied");
    const original = {
      connect: net.connect,
      reverse: dns.promises.reverse,
      child: logger.child,
      socketProxied: config.node.socketProxied,
    };

    const infoLogs = [];
    const errorLogs = [];
    logger.child = () => ({
      info: msg => infoLogs.push(msg),
      error: msg => errorLogs.push(msg),
      debug: () => {},
    });

    net.connect = () => moo;
    dns.promises.reverse = async () => ["resolved.host"];

    config.node.socketProxied = true;

    const route = await loadRoute();
    const socket = new EventEmitter();
    socket.handshake = {
      address: { address: "1.2.3.4" },
      headers: {
        "x-forwarded-for": "5.6.7.8",
        "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 14_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/14.0 Mobile/15A372 Safari/604.1",
        referer: "",
      }
    };

    const p = route.connection(socket);
    moo.emit("connect");
    await p;
    assert.ok(infoLogs.some(m => m.startsWith("HI ") && m.includes("5.6.7.8") && m.includes("iPhone")));
    assert.ok(infoLogs.some(m => m.startsWith("DNS 5.6.7.8 resolved.host") && m.includes("iPhone")));

    const err = new Error("fail");
    moo.emit("error", err);
    assert.ok(errorLogs.some(m => m.includes("ERR 5.6.7.8") && m.includes("iPhone")));

    moo.emit("data", Buffer.from("#$# dome-client-user\r\n"));
    assert.ok(writes.includes("@dome-client-user resolved.host\r\n"));

    net.connect = original.connect;
    dns.promises.reverse = original.reverse;
    logger.child = original.child;
    if (hadProxied) {
      config.node.socketProxied = original.socketProxied;
    } else {
      delete config.node.socketProxied;
    }
  });

  await t.test("omits device field when UA device is Other 0.0.0", async () => {
    const moo = new EventEmitter();
    moo.write = (_data, _enc, cb) => { if (cb) cb(); };
    moo.end = () => {};
    const hadProxied = Object.prototype.hasOwnProperty.call(config.node, "socketProxied");
    const original = {
      connect: net.connect,
      reverse: dns.promises.reverse,
      child: logger.child,
      socketProxied: config.node.socketProxied,
    };
    const infoLogs = [];
    logger.child = () => ({
      info: msg => infoLogs.push(msg),
      error: () => {},
      debug: () => {},
    });
    net.connect = () => moo;
    dns.promises.reverse = async () => [];
    config.node.socketProxied = true;

    const route = await loadRoute({ proxied: true });
    const socket = new EventEmitter();
    socket.handshake = {
      address: { address: "1.2.3.4" },
      query: {},
      headers: {
        "x-forwarded-for": "5.6.7.8",
        "user-agent": "UA",
        referer: ""
      }
    };
    socket.on("error", () => {});
    const p = route.connection(socket);
    moo.emit("connect");
    await p;
    assert.ok(infoLogs.includes("HI  5.6.7.8 Other 0.0.0   "));

    net.connect = original.connect;
    dns.promises.reverse = original.reverse;
    logger.child = original.child;
    if (hadProxied) {
      config.node.socketProxied = original.socketProxied;
    } else {
      delete config.node.socketProxied;
    }
  });
});

test("provisional socket handles browser disconnect, game termination, and successful DNS", async (t) => {
  for (const action of ["browser disconnect", "late DNS failure", "game end", "game close", "establish"]) {
    await t.test(action, { timeout: 1000 }, async (t) => {
      const lookup = Promise.withResolvers();
      const logEntries = [];
      t.mock.method(logger, "child", () => ({
        info: (message) => logEntries.push(message),
        error: (message) => logEntries.push(message),
        debug: (message) => logEntries.push(message)
      }));
      const moo = new EventEmitter();
      moo.destroy = t.mock.fn(() => { moo.emit("close"); });
      t.mock.method(net, "connect", () => {
        process.nextTick(() => moo.emit("connect"));
        return moo;
      });
      const reverse = t.mock.method(dns.promises, "reverse", () => lookup.promise);
      const { connection } = await loadRoute({ multiMud: false, mudTlsEnabled: false });
      const { socket, events } = createSocket();
      let settled = false;
      const starting = connection(socket);
      starting.then(() => { settled = true; }, () => {});
      await new Promise(setImmediate);
      assert.deepEqual(reverse.mock.calls.map(({ arguments: args }) => args), [["127.0.0.1"]]);
      assert.equal(settled, false, "connection remains provisional while DNS is pending");
      assert.equal(moo.listenerCount("data"), 0);

      const rejectedAfterDisconnect = action === "late DNS failure";
      const browserDisconnected = action === "browser disconnect" || rejectedAfterDisconnect;
      if (browserDisconnected) socket.emit("disconnect", "transport close");
      if (action === "game end") {
        moo.emit("end");
        assert.deepEqual(events, [["disconnected"]]);
      }
      if (action === "game close") moo.emit("close");
      if (rejectedAfterDisconnect) {
        lookup.reject(Object.assign(new Error("fixture reverse lookup failed"), { code: "ENOTFOUND" }));
      } else {
        lookup.resolve(["resolved.fixture.invalid"]);
      }
      await starting;
      assert.equal(settled, true);
      assert.equal(moo.listenerCount("close"), 1);
      assert.equal(moo.listenerCount("end"), 1);
      assert.equal(socket.listenerCount("disconnect"), 1);

      if (action === "establish") {
        assert.equal(socket.hostname, "resolved.fixture.invalid");
        assert.equal(socket.isActive, true);
        moo.emit("data", Buffer.from("fresh output\n"));
        moo.emit("end");
        moo.emit("close");
        assert.deepEqual(events.map(([event]) => event), ["connected", "data", "disconnected"]);
      } else {
        assert.equal(socket.hostname, "127.0.0.1");
        assert.equal(Boolean(socket.isActive), false);
        assert.equal(moo.listenerCount("data"), 0);
        moo.emit("data", Buffer.from("stale output\n"));
        assert.deepEqual(events.map(([event]) => event), browserDisconnected ? ["disconnect"] : ["disconnected"]);
        assert.equal(moo.destroy.mock.callCount(), browserDisconnected ? 1 : 0);
        if (action === "game end") {
          moo.emit("close");
          assert.deepEqual(events, [["disconnected"]]);
        }
        assert.ok(!logEntries.some((message) => /DNS|fixture reverse lookup failed/.test(message)));
      }
    });
  }
});
