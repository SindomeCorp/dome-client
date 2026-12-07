import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { JSDOM } from "jsdom";
import ejs from "ejs";
import { SOCKET_STATE_ENUM, logger } from "../../src/client/core/constants.js";
import { createClientState } from "../../src/client/core/client-state.js";
import { setupClientPreferences } from "../../src/client/core/preferences.js";
import { store as clientStore } from "../../src/client/core/store.js";
import { setupClientOptionsTabs } from "../../src/client/features/options/page/tabs.js";
import { CLIENT_OPTION_GROUPS } from "../../src/shared/client-options.js";

const dome = createClientState();

const { window } = new JSDOM(`<!doctype html><html><body>
  <div id="disconnect-overlay" class="hide"></div>
  <div class="disconnect-buttons hide"></div>
  <input id="inputBuffer" />
  <span id="statusMsg"></span>
</body></html>`, { url: "http://example.com", pretendToBeVisual: true });

const orig = {
  window: globalThis.window,
  document: globalThis.document,
  socketUrl: globalThis.socketUrl,
  socketUrlSSL: globalThis.socketUrlSSL,
  gameName: globalThis.gameName,
  poweredBy: globalThis.poweredBy
};

globalThis.window = window;
globalThis.document = window.document;

dome.disconnectView = {

  overlay: window.document.querySelector("#disconnect-overlay"),
  buttonGroup: window.document.querySelector(".disconnect-buttons")

};

dome.socketState = SOCKET_STATE_ENUM.BEFORE_FIRST;
dome.activeEditor = { readingContent: true };
dome.health = {
  handleSocketError() {},
  showStatus() {}
};

dome.statusDisplay = window.document.querySelector("#statusMsg");
dome.inputReader = window.document.querySelector("#inputBuffer");

dome.preferences = { shortenUrls: false };
setupClientPreferences({ client: dome, doc: window.document, win: window });

Object.assign(clientStore, { get: () => null, remove: () => {}, put: () => {} });
globalThis.socketUrl = "http://sock";
globalThis.socketUrlSSL = "https://sock";
globalThis.gameName = "Game";
globalThis.poweredBy = "Powered";
dome.setWindowTitle = () => {};
let currentEmitter;
mock.module("socket.io-client", { namedExports: { io: () => currentEmitter } });
const { setupSocket } = await import("../../src/client/features/terminal/socket-lifecycle.js");

dome.alert = {};

test.after(() => {
  globalThis.window = orig.window;
  globalThis.document = orig.document;
  if (orig.socketUrl === undefined) delete globalThis.socketUrl; else globalThis.socketUrl = orig.socketUrl;
  if (orig.socketUrlSSL === undefined) delete globalThis.socketUrlSSL; else globalThis.socketUrlSSL = orig.socketUrlSSL;
  if (orig.gameName === undefined) delete globalThis.gameName; else globalThis.gameName = orig.gameName;
  if (orig.poweredBy === undefined) delete globalThis.poweredBy; else globalThis.poweredBy = orig.poweredBy;
});

test("socket lifecycle updates state and disconnect view", async (t) => {
  const origTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn) => { fn(); };
  t.after(() => {
    globalThis.setTimeout = origTimeout;
    t.mock.restoreAll();
  });

  currentEmitter = new EventEmitter();
  currentEmitter.disconnect = () => {};

  const ioSocket = setupSocket({ client: dome });

  ioSocket.emit("connected");
  assert.equal(dome.socketState, SOCKET_STATE_ENUM.CONNECTED);
  assert.ok(dome.disconnectView.overlay.classList.contains("hide"));
  assert.ok(dome.disconnectView.buttonGroup.classList.contains("hide"));

  ioSocket.emit("disconnected");
  assert.equal(dome.socketState, SOCKET_STATE_ENUM.DISCONNECTED);
  assert.ok(!dome.disconnectView.overlay.classList.contains("hide"));
  assert.ok(!dome.disconnectView.buttonGroup.classList.contains("hide"));

  ioSocket.emit("reconnect_failed");
  assert.equal(dome.socketState, SOCKET_STATE_ENUM.RECONNECT_FAILED);
  assert.ok(!dome.disconnectView.overlay.classList.contains("hide"));
  assert.ok(!dome.disconnectView.buttonGroup.classList.contains("hide"));
});

const createSocket = async (t) => {
  dome.disconnectView.overlay.classList.add("hide");
  dome.disconnectView.buttonGroup.classList.add("hide");
  dome.socketState = SOCKET_STATE_ENUM.BEFORE_FIRST;
  const origTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn) => { fn(); };
  currentEmitter = new EventEmitter();
  currentEmitter.disconnect = () => {};
  const ioSocket = setupSocket({ client: dome });
  const origStore = { get: clientStore.get, remove: clientStore.remove, put: clientStore.put };
  t.after(() => {
    globalThis.setTimeout = origTimeout;
    Object.assign(clientStore, origStore);
  });
  return { ioSocket, emitter: currentEmitter };
};

test("MCP verb tab identity survives a new socket and includes the game and verb signature", (t) => {
  const client = createClientState();
  client.disconnectView = dome.disconnectView;
  const open = t.mock.fn();
  client.openIDE = open;
  const originalLocation = window.location.href;
  t.after(() => window.history.replaceState(null, "", originalLocation));
  const openEdit = (host, id, target) => {
    window.history.replaceState(null, "", "?gh=" + host);
    const socket = new EventEmitter();
    socket.disconnect = () => {};
    setupSocket({ client, ioClient: () => socket, sleepFn: async () => {} });
    socket.emit("connected");
    socket.emit("mcp-editor", { id, name: "Probe", type: "moo-code", content: "return 41;", target });
    return open.mock.calls.at(-1).arguments[0];
  };
  const original = openEdit("same-game.example", "first", "#12:probe this none this");
  const refreshed = openEdit("same-game.example", "second", "#12:probe this none this");
  assert.equal(refreshed.name, original.name);
  assert.equal(refreshed.mcpEdit.id, "second");
  assert.notEqual(openEdit("same-game.example", "third", "#12:probe any none none").name, original.name);
  assert.notEqual(openEdit("other-game.example", "fourth", "#12:probe this none this").name, original.name);
  assert.notEqual(openEdit("same-game.example", "text-one").name, openEdit("same-game.example", "text-two").name);
});

test("Options shows live MCP packages and clears them when the connection changes", async () => {
  const overlay = await ejs.renderFile("views/partials/client-options-overlay.ejs", {
    clientOptionGroups: CLIENT_OPTION_GROUPS,
    contextMenus: { enabled: false },
    outputWindows: { enabled: false },
    shortenEnabled: false
  });
  const doc = window.document;
  const container = doc.createElement("div");
  container.innerHTML = overlay;
  doc.body.append(container);
  try {
    setupClientOptionsTabs({ root: container });
    const client = createClientState();
    client.disconnectView = dome.disconnectView;
    const first = new EventEmitter();
    const second = new EventEmitter();
    first.disconnect = () => {};
    const connect = ioSocket => setupSocket({
      client, ioClient: () => ioSocket, sleepFn: async () => {}
    });
    connect(first);
    container.querySelector("#client-options-tab-protocols").click();
    assert.equal(container.querySelector("#client-options-panel-protocols").classList.contains("hide"), false);
    assert.equal(container.querySelector("#protocol-tab-mcp").getAttribute("aria-selected"), "true");
    const summary = container.querySelector("#mcp-status-summary");
    const table = container.querySelector("#mcp-packages");
    assert.equal(summary.textContent, "No MCP detected.");
    assert.equal(table.hidden, true);
    const status = { minVersion: "2.1", maxVersion: "2.1", negotiatedVersion: "2.1", complete: false, packages: [] };
    first.emit("connected");
    first.emit("mcp-status", status);
    assert.match(summary.textContent, /Waiting for package reports/);
    first.emit("mcp-status", {
      ...status,
      packages: [
        { name: "example", minVersion: "1.0", maxVersion: "2.0", negotiatedVersion: null },
        { name: "simpleedit", minVersion: "1.0", maxVersion: "1.0", negotiatedVersion: "1.0" }
      ]
    });
    assert.equal(table.hidden, false);
    assert.deepEqual([...table.tBodies[0].rows].map(row => [...row.cells].map(cell => cell.textContent)), [
      ["example", "1.0–2.0", "Not negotiated"], ["simpleedit", "1.0", "Negotiated 1.0"]
    ]);
    first.emit("disconnect");
    assert.equal(summary.textContent, "No MCP detected.");
    assert.equal(table.hidden, true);
    connect(second);
    second.emit("connected");
    first.emit("mcp-status", status);
    assert.equal(summary.textContent, "No MCP detected.");
  } finally {
    container.remove();
  }
});

test("Options shows GMCP status and clears its feeds when the connection changes", async (t) => {
  const overlay = await ejs.renderFile("views/partials/client-options-overlay.ejs", {
    clientOptionGroups: CLIENT_OPTION_GROUPS,
    contextMenus: { enabled: false },
    outputWindows: { enabled: false },
    shortenEnabled: false
  });
  const { window: optionsWindow } = new JSDOM(overlay, { url: "http://example.com" });
  optionsWindow.shortenEnabled = false;
  t.after(() => optionsWindow.close());
  const doc = optionsWindow.document;
  setupClientOptionsTabs({ root: doc });
  doc.getElementById("client-options-tab-protocols").click();
  doc.getElementById("protocol-tab-gmcp").click();
  assert.equal(doc.getElementById("protocol-panel-gmcp").classList.contains("hide"), false);
  assert.equal(doc.getElementById("protocol-panel-mcp").classList.contains("hide"), true);
  const summary = doc.getElementById("gmcp-status-summary");
  const client = createClientState();
  client.disconnectView = dome.disconnectView;
  const connect = () => {
    const socket = new EventEmitter();
    socket.disconnect = () => {};
    setupSocket({ client, doc, win: optionsWindow, ioClient: () => socket, sleepFn: async () => {} });
    socket.emit("connected");
    return socket;
  };
  const first = connect();
  const vitals = { hp: 100 };
  const room = { num: 5922, name: "At the entrance of the park" };
  const disconnected = { connected: false, vitals: null, room: null };
  assert.equal(summary.textContent, "GMCP disconnected.");
  first.emit("gmcp-data", { name: "char.vitals", data: vitals });
  assert.deepEqual(client.gmcp, disconnected);
  first.emit("gmcp-status", true);
  assert.equal(summary.textContent, "GMCP connected.");
  first.emit("gmcp-data", { name: "char.vitals", data: vitals });
  first.emit("gmcp-data", { name: "room.info", data: room });
  assert.deepEqual(client.gmcp, { connected: true, vitals, room });
  first.emit("gmcp-status", false);
  assert.deepEqual(client.gmcp, disconnected);
  first.emit("gmcp-status", true);
  first.emit("gmcp-data", { name: "room.info", data: room });
  first.emit("disconnect");
  assert.deepEqual(client.gmcp, disconnected);
  const second = connect();
  second.emit("gmcp-status", true);
  first.emit("gmcp-status", false);
  first.emit("gmcp-data", { name: "room.info", data: room });
  assert.equal(summary.textContent, "GMCP connected.");
  assert.deepEqual(client.gmcp, { connected: true, vitals: null, room: null });
});

test("GMCP presets, live mapping, and profile sharing work through the game connection", async (t) => {
  const markup = await ejs.renderFile("views/client.ejs", {
    debugMode: true,
    req: {},
    showReporter: () => true,
    decache: (path) => path,
    clientOptionGroups: CLIENT_OPTION_GROUPS,
    contextMenus: { enabled: false },
    outputWindows: { enabled: false },
    shortenEnabled: false
  });
  const { window: gameWindow } = new JSDOM(markup, { url: "http://example.com" });
  t.after(() => gameWindow.close());
  gameWindow.shortenEnabled = false;
  const doc = gameWindow.document;
  const get = (name) => doc.getElementById(`gmcp-${name}`);
  const dialog = get("setup");
  // jsdom omits the native dialog and download methods.
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; };
  let exported;
  gameWindow.URL.createObjectURL = (blob) => { exported = blob; return "blob:profile"; };
  gameWindow.URL.revokeObjectURL = () => {};
  t.mock.method(gameWindow.HTMLAnchorElement.prototype, "click", () => {});
  const saved = new Map();
  const storage = { get: (key) => saved.get(key), put: (key, value) => saved.set(key, value) };
  const client = createClientState();
  client.disconnectView = dome.disconnectView;
  const connect = (route, preset) => {
    const socket = new EventEmitter();
    socket.disconnect = () => {};
    setupSocket({ client, doc, win: gameWindow, ioClient: () => socket, storage, sleepFn: async () => {} });
    socket.emit("connected", null, route, preset);
    socket.emit("gmcp-status", true);
    return socket;
  };
  const send = (socket, name, data) => socket.emit("gmcp-data", { name, data });
  const hp = () => get("bar").querySelector("[data-gmcp-vital=hp] [data-gmcp-value]").textContent;
  const room = () => get("bar").querySelector(".gmcp-room").textContent;
  const aardwolf = connect("aardwolf-route", "aardwolf");
  send(aardwolf, "char.vitals", { hp: 72, mana: 25 });
  send(aardwolf, "char.maxstats", { maxhp: 100, maxmana: 50 });
  send(aardwolf, "room.info", { num: 5922, name: "At the park", zone: "zoo", exits: { e: 5920 } });
  assert.equal(dialog.open, false);
  assert.equal(hp(), "72 / 100");
  assert.match(get("bar").textContent, /25 \/ 50/);
  assert.equal(room(), "At the park · zoo · #5922 · Exits: e");

  const custom = connect("other-route");
  assert.equal(hp(), "");
  assert.equal(get("open").textContent, "Set up game displays");
  send(custom, "custom.stats", { alternate: { health: "15" } });
  get("options-open").click();
  assert.equal(dialog.open, true);
  assert.match(get("live-data").textContent, /"health": "15"/);
  const field = get("map-hp");
  field.value = [...field.options].find((option) => option.textContent === "custom.stats.alternate.health").value;
  field.dispatchEvent(new gameWindow.Event("change"));
  assert.equal(dialog.querySelector("[data-gmcp-vital=hp] [data-gmcp-value]").textContent, "15");
  assert.equal(hp(), "");
  get("save").click();
  assert.equal(hp(), "15");
  get("export").click();
  const profile = JSON.parse(await exported.text());
  assert.deepEqual(profile, {
    version: 1, name: "Game profile", fields: { hp: { message: "custom.stats", path: ["alternate", "health"] } }
  });

  const customReconnect = connect("other-route");
  send(customReconnect, "custom.stats", { alternate: { health: 0 } });
  assert.equal(dialog.open, false);
  assert.equal(hp(), "0");
  assert.equal(room(), "");

  const importer = connect("import-route");
  send(importer, "custom.stats", { alternate: { health: 34 } });
  get("open").click();
  const input = get("import-file");
  Object.defineProperty(input, "files", { value: [new gameWindow.File([JSON.stringify(profile)], "profile.json")] });
  input.dispatchEvent(new gameWindow.Event("change"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(get("profile-status").textContent, /Profile loaded/);
  assert.equal(hp(), "");
  get("save").click();
  assert.equal(hp(), "34");
  importer.emit("disconnect");
  assert.equal(dialog.open, false);
  assert.equal(get("bar").hidden, true);
});

test("Options updates wrap and automatic context profile support for the active connection", async () => {
  const overlay = await ejs.renderFile("views/partials/client-options-overlay.ejs", {
    clientOptionGroups: CLIENT_OPTION_GROUPS,
    contextMenus: { enabled: true },
    outputWindows: { enabled: false },
    shortenEnabled: false
  });
  const doc = new JSDOM(overlay).window.document;
  const client = createClientState();
  client.disconnectView = dome.disconnectView;
  const connect = () => {
    const socket = new EventEmitter();
    socket.disconnect = () => {};
    setupSocket({ client, doc, ioClient: () => socket, sleepFn: async () => {} });
    socket.emit("connected");
    return socket;
  };
  const wrapButtons = [...doc.querySelectorAll("#sdwcnowrap-option button")];
  const wrapHelp = doc.querySelector("#nowrap-game-support");
  const contextHelp = doc.querySelector("#context-menu-game-support");
  const chooseProfile = doc.querySelector("#context-menu-override");
  const wrapDisabled = () => wrapButtons.map(button => button.disabled);
  const first = connect();
  assert.deepEqual(wrapDisabled(), [true, true]);
  assert.match(wrapHelp.textContent, /support not detected/);
  assert.equal(chooseProfile.disabled, false);

  const nowrap = { name: "dns-org-dome-client-nowrap", minVersion: "1.0", maxVersion: "1.0", negotiatedVersion: "1.0" };
  const context = { ...nowrap, name: "dns-org-dome-client-context-profile" };
  const status = { minVersion: "2.1", maxVersion: "2.1", negotiatedVersion: "2.1", complete: false, packages: [nowrap] };
  first.emit("mcp-status", status);
  assert.deepEqual(wrapDisabled(), [true, true]);
  assert.match(wrapHelp.textContent, /Checking game support/);

  first.emit("mcp-status", { ...status, complete: true });
  assert.deepEqual(wrapDisabled(), [false, false]);
  assert.equal(wrapHelp.textContent, "");
  assert.match(contextHelp.textContent, /does not support automatic profile selection/);
  assert.equal(chooseProfile.disabled, false);

  first.emit("disconnect");
  assert.deepEqual(wrapDisabled(), [true, true]);
  assert.match(contextHelp.textContent, /has not been detected/);

  const second = connect();
  second.emit("mcp-status", {
    ...status, complete: true, packages: [{ ...nowrap, minVersion: "2.0", maxVersion: "2.0", negotiatedVersion: null }, context]
  });
  first.emit("mcp-status", { ...status, complete: true });
  assert.deepEqual(wrapDisabled(), [true, true]);
  assert.match(wrapHelp.textContent, /Not supported by this game/);
  assert.match(contextHelp.textContent, /can select a context menu profile automatically/);
  doc.defaultView.close();
});

test("blocked multi-MUD destinations appear in output without a status service", () => {
  const buffer = window.document.createElement("div");
  const messages = [];
  for (const outputWindows of [{ appendLocal: (text) => messages.push(text) }, undefined]) {
    const socket = new EventEmitter();
    const client = { buffer, outputWindows };
    setupSocket({ client, ioClient: () => socket });
    socket.emit("error", { code: "MUD_DESTINATION_BLOCKED" });
  }
  assert.deepEqual(messages, ["Multi-MUD connections require a public game address.\n"]);
  assert.equal(buffer.textContent, "Multi-MUD connections require a public game address.");
});

test("connection replacement and transport disconnect reset only session context selection", async (t) => {
  let resets = 0;
  dome.contextMenus = { resetSession() { resets++; } };
  t.after(() => { delete dome.contextMenus; });
  const { ioSocket } = await createSocket(t);
  assert.ok(resets >= 1);
  const previous = resets;
  ioSocket.emit("disconnect", "transport close");
  assert.ok(resets > previous);
  assert.equal(dome.socketState, SOCKET_STATE_ENUM.DISCONNECTED);
});

test("handlers manage reconnect, login branches, and errors", async (t) => {
  {
    const { ioSocket } = await createSocket(t);
    const warnMock = t.mock.method(logger, "warn");
    ioSocket.emit("disconnected");
    assert.equal(warnMock.mock.calls.length, 1);
  }

  {
    const { ioSocket } = await createSocket(t);
    ioSocket.emit("disconnected");
    dome.socketState = SOCKET_STATE_ENUM.DISCONNECTED;
    const addMock = t.mock.method(dome.disconnectView.overlay.classList, "add", function(cls) {
      return window.DOMTokenList.prototype.add.call(this, cls);

    });
    ioSocket.emit("connected");
    assert.ok(dome.disconnectView.overlay.classList.contains("hide"));
    assert.equal(addMock.mock.calls[0]?.arguments[0], "hide");
  }

  {
    const { ioSocket, emitter } = await createSocket(t);
    let emitted = false;
    const emitMock = t.mock.method(emitter, "emit", function(event, ...args) {
      const cb = typeof args[args.length - 1] === "function" ? args.pop() : null;
      const res = EventEmitter.prototype.emit.call(this, event, ...args);
      emitted = true;
      if (cb) cb();
      return res;
    });
    Object.assign(clientStore, {
      get: (k) => (k === "dc-initial-command" ? "look" : null),
      remove: t.mock.fn(() => {
        assert.ok(emitted);
      })
    });
    dome.setWindowTitle = t.mock.fn();
    ioSocket.emit("connected");
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(dome.setWindowTitle.mock.calls[0]?.arguments[0], "Guest | Game | Powered");
    const inputCall = emitMock.mock.calls.find((c) => c.arguments[0] === "input");
    assert.ok(inputCall);
    assert.equal(typeof inputCall.arguments[2], "function");
    assert.equal(clientStore.remove.mock.calls[0]?.arguments[0], "dc-initial-command");
  }

  {
    const { ioSocket, emitter } = await createSocket(t);
    dome.preferences.shortenUrls = true;
    const removeMock = t.mock.fn();
    Object.assign(clientStore, {
      get: (k) => {
        if (k === "dc-user-login") return "login";
        if (k === "last-username") return "User";
        return null;
      },
      remove: removeMock
    });
    const emitMock = t.mock.method(emitter, "emit", function(event, ...args) {
      const cb = typeof args[args.length - 1] === "function" ? args.pop() : null;
      const res = EventEmitter.prototype.emit.call(this, event, ...args);
      if (cb) cb();
      return res;
    });
    dome.setWindowTitle = t.mock.fn();
    dome.health.handleSocketError = t.mock.fn();
    ioSocket.emit("connected");
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(dome.setWindowTitle.mock.calls[0]?.arguments[0], "User | Game | Powered");
    const events = emitMock.mock.calls.map((c) => c.arguments[0]);
    assert.ok(events.includes("input"));
    assert.ok(events.includes("shorten-on"));
    assert.equal(removeMock.mock.calls[0]?.arguments[0], "dc-user-login");
    const err = new Error("boom");
    ioSocket.emit("error", err);
    assert.equal(dome.health.handleSocketError.mock.calls[0]?.arguments[0], err);
  }

  {
    const { ioSocket } = await createSocket(t);
    dome.setWindowTitle = t.mock.fn();
    Object.assign(clientStore, {
      get: (k) => {
        if (k === "dc-user-login") return "login";
        if (k === "last-username") return "User(1)";
        return null;
      },
      remove: () => {}
    });
    dome.alert = {};
    ioSocket.emit("connected");
    await new Promise((resolve) => setImmediate(resolve));
    assert.ok(dome.alert.pattern instanceof RegExp);
    assert.equal(dome.alert.pattern.source, "User\\(1\\)");
    assert.ok(dome.alert.pattern.test("User(1)"));
  }
});

test("toggling shortenUrls after connection emits event", async (t) => {
  const { ioSocket, emitter } = await createSocket(t);
  dome.preferences.shortenUrls = false;
  const emitMock = t.mock.method(emitter, "emit", function(event, ...args) {
    return EventEmitter.prototype.emit.call(this, event, ...args);
  });
  ioSocket.emit("connected");
  dome.setClientOption("shortenUrls", true);
  assert.ok(emitMock.mock.calls.some((c) => c.arguments[0] === "shorten-on"));
});

test("setupSocket disconnects existing socket", async (t) => {
  const oldEmitter = new EventEmitter();
  oldEmitter.disconnect = () => {};
  t.mock.method(oldEmitter, "disconnect");
  dome.socket = oldEmitter;
  currentEmitter = new EventEmitter();
  currentEmitter.connected = false;
  currentEmitter.disconnect = () => {};
  const newSocket = setupSocket({ client: dome });
  assert.equal(oldEmitter.disconnect.mock.callCount(), 1);
  assert.equal(newSocket.connected, false);
  assert.strictEqual(newSocket, currentEmitter);
});

test("setupSocket forwards direct TLS transport query when present", () => {
  const calls = [];
  const ioClient = (url, options) => {
    calls.push({ url, options });
    const emitter = new EventEmitter();
    emitter.disconnect = () => {};
    return emitter;
  };
  const directWindow = new JSDOM("<!doctype html><html><body></body></html>", {
    url: "http://example.com/player-client/?gh=secure.example&gp=4444&transport_mode=tls"
  }).window;
  const client = createClientState();
  client.disconnectView = {
    overlay: directWindow.document.createElement("div"),
    buttonGroup: directWindow.document.createElement("div")
  };

  setupSocket({
    client,
    win: directWindow,
    doc: directWindow.document,
    ioClient,
    socketUrlValue: "http://sock",
    socketUrlSSLValue: "https://sock"
  });

  assert.deepEqual(calls[0].options.query, {
    host: "secure.example",
    port: "4444",
    transport_mode: "tls"
  });
});

test("web output belongs to the ready connection across transport loss and replacement", async (t) => {
  const client = createClientState();
  client.disconnectView = dome.disconnectView;
  client.preferences = { shortenUrls: false };
  client.parseSocketData = t.mock.fn();
  client.resetOutputStream = t.mock.fn();
  client.contextMenus = { resetSession: t.mock.fn() };
  client.health = { showStatus: t.mock.fn(), handleSocketError: t.mock.fn() };
  const init = (socket) => setupSocket({ client, ioClient: () => socket, sleepFn: async () => {} });
  const first = new EventEmitter();
  first.disconnect = () => first.emit("disconnect", "io client disconnect");
  init(first);

  first.emit("data", "before game ready");
  first.emit("connected");
  first.emit("data", "first");
  first.emit("disconnect", "transport close");
  first.emit("data", "stale during transport loss");
  first.emit("connected");
  first.emit("data", "after transport reconnect");

  const next = new EventEmitter();
  next.disconnect = () => {};
  init(next);
  first.emit("data", "stale after replacement");
  first.emit("error", new Error("stale error"));
  next.emit("data", "before replacement is ready");
  next.emit("connected");
  next.emit("data", "replacement");
  await new Promise(resolve => setImmediate(resolve));

  assert.deepEqual(client.parseSocketData.mock.calls.map(({ arguments: args }) => args[0]), [
    "first", "after transport reconnect", "replacement"
  ]);
  assert.equal(client.health.handleSocketError.mock.callCount(), 0);
});

test("an old login timer cannot consume the replacement connection's saved login", async (t) => {
  const client = createClientState();
  client.disconnectView = dome.disconnectView;
  client.preferences = { shortenUrls: false };
  const old = new EventEmitter();
  old.disconnect = () => old.emit("disconnect", "io client disconnect");
  const next = new EventEmitter();
  next.disconnect = () => {};
  const storage = { get: t.mock.fn(() => "fixture-command"), remove: t.mock.fn() };
  const oldInput = t.mock.fn();
  old.on("input", (command, ack) => { oldInput(command); ack(); });
  const delay = Promise.withResolvers();
  setupSocket({ client, ioClient: () => old, sleepFn: () => delay.promise, storage });
  old.emit("connected");
  setupSocket({ client, ioClient: () => next, storage });
  delay.resolve();
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(oldInput.mock.callCount(), 0);
  assert.equal(storage.remove.mock.callCount(), 0);
});

test("only the current generation initializes after Socket.IO reconnects on the same object", async (t) => {
  const client = createClientState();
  client.disconnectView = dome.disconnectView;
  client.preferences = { shortenUrls: false };
  const ioSocket = new EventEmitter();
  ioSocket.io = new EventEmitter();
  ioSocket.disconnect = t.mock.fn(() => ioSocket.emit("disconnect"));
  const sleeps = [Promise.withResolvers(), Promise.withResolvers()];
  let nextSleep = 0;
  const sleepFn = t.mock.fn(() => sleeps[nextSleep++].promise);
  const storage = { get: t.mock.fn(() => "fixture-command"), remove: t.mock.fn() };
  const input = t.mock.fn();
  ioSocket.on("input", (command, ack) => { input(command); ack(); });
  setupSocket({ client, ioClient: () => ioSocket, sleepFn, storage });

  ioSocket.emit("connected");
  ioSocket.emit("connected");
  ioSocket.emit("disconnect", "transport close");
  ioSocket.emit("connected");
  sleeps[0].resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(input.mock.callCount(), 0);
  sleeps[1].resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(input.mock.callCount(), 1);
  assert.equal(storage.remove.mock.callCount(), 1);

  ioSocket.io.emit("reconnect_failed");
  assert.equal(client.socketState, SOCKET_STATE_ENUM.CONNECTED);
  ioSocket.emit("disconnect");
  ioSocket.io.emit("reconnect_failed");
  assert.equal(client.socketState, SOCKET_STATE_ENUM.RECONNECT_FAILED);
  assert.equal(ioSocket.disconnect.mock.callCount(), 1);
});
