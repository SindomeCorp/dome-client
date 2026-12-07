import { createHash } from "node:crypto";
import net from "node:net";
import tls from "node:tls";
import dns from "node:dns";
import { parse } from "../services/ua.js";
import config from "../config/index.js";
import { named, inspect } from "../logger.js";
import { urls as shortenUrls } from "../services/shorten.js";
import { dnsErrorHandler } from "../services/socket-utils.js";
import { recordConnection } from "../services/multi-mud-metrics.js";
import { connectToMud, DEFAULT_SOCKET_CONNECT_TIMEOUT_MS } from "../services/mud-connection.js";
import { resolveGameAddress } from "../services/socket-address.js";
import { forwardMudData } from "../services/socket-data-flow.js";
import { createTelnetIacProcessor } from "../services/telnet-iac-processor.js";
import { bindSocketSession } from "../services/socket-session.js";
import { createGmcpHandler } from "./telnet-iac.js";
import { getGmcpPreset } from "../shared/gmcp.js";

const logger = named("controllers/socket");

export function error(err) {
  logger.error(err);
  logger.debug("args:");
  inspect(arguments);
}

const SOCKET_PROXIED = config.node.socketProxied;
const SHORTEN_ENABLED = config.shorten.enabled;
const MULTI_MUD_ENABLED = config.node.multiMud;
const MUD_TLS_ENABLED = config.moo.tlsEnabled;

export function userIp(socket) {
  let handshakeAddress = socket.handshake.address;
  if (Object.hasOwn(handshakeAddress, "address")) {
    handshakeAddress = handshakeAddress.address;
  }
  const tempAddress = SOCKET_PROXIED ? (socket.handshake.headers["x-forwarded-for"] || handshakeAddress) : handshakeAddress;
  return tempAddress.replace("::ffff:", "");
}

export function logUser(socket, label, moreFields) {
  const isError = typeof label === "object" && (Object.prototype.hasOwnProperty.call(label, "message") || Object.prototype.hasOwnProperty.call(label, "code"));
  let fieldset = [isError ? "ERR" : label || "", userIp(socket)];
  if (moreFields && moreFields.length) fieldset = fieldset.concat(moreFields);
  const msg = fieldset.join(" ");
  isError ? logger.error(msg, label) : logger.info(msg);
}

export function logError(socket, err) {
  const userAgent = parse(socket.handshake.headers["user-agent"]);
  logUser(socket, err, [
    userAgent.toAgent(),
    userAgent.os.toString(),
    socket.handshake.headers.referer,
    userAgent.device && userAgent.device.toString() !== "Other 0.0.0" ? userAgent.device.toString() : "",
    err.message || err.code || ""
  ]);
}

export async function connection(socket) {
  socket.logger = logger;
  socket.logUser = logUser;
  socket.logError = logError;
  const gameAddress = resolveGameAddress(socket, {
    fallbackHost: config.moo.host,
    fallbackPort: config.moo.port,
    multiMudEnabled: MULTI_MUD_ENABLED,
    mudTlsEnabled: MUD_TLS_ENABLED
  });
  socket.gameAddress = gameAddress;
  const pendingConnection = new AbortController();
  let moo;
  const cancelConnection = () => {
    pendingConnection.abort();
    moo?.destroy?.();
  };
  socket.once("disconnect", cancelConnection);
  try {
    moo = await connectToMud({
      host: gameAddress.host,
      port: gameAddress.port,
      useTls: gameAddress.useTls,
      publicOnly: MULTI_MUD_ENABLED,
      signal: pendingConnection.signal,
      timeoutMs: DEFAULT_SOCKET_CONNECT_TIMEOUT_MS,
      netConnect: net.connect,
      tlsConnect: tls.connect
    });
  } catch (err) {
    if (pendingConnection.signal.aborted) return;
    logger.error("error while connecting to moo");
    logError(socket, err);
    if (err.code === "MUD_DESTINATION_BLOCKED") socket.emit("error", { code: err.code });
    else socket.emit("error", err.toString());
    return;
  } finally {
    if (!moo) socket.removeListener("disconnect", cancelConnection);
  }
  if (pendingConnection.signal.aborted || socket.disconnected === true) {
    socket.removeListener("disconnect", cancelConnection);
    moo.destroy();
    return;
  }

  const onEarlyUpstreamEnd = () => {
    if (pendingConnection.signal.aborted) return;
    pendingConnection.abort();
    socket.emit("disconnected");
  };
  moo.once("end", onEarlyUpstreamEnd);
  moo.once("close", onEarlyUpstreamEnd);
  bindSocketSession({
    socket,
    moo,
    logger,
    poweredBy: config.node.poweredBy,
    shortenEnabled: SHORTEN_ENABLED,
    logUser,
    logError
  });
  // Keep cancellation active through DNS. A late lookup must not revive this socket.
  try {
    recordConnection(gameAddress.host, gameAddress.port, gameAddress.useTls);
    const address = userIp(socket);
    const userAgent = parse(socket.handshake.headers["user-agent"]);
    logUser(socket, "HI ", [
      userAgent.toAgent(),
      userAgent.os.toString(),
      socket.handshake.headers.referer,
      userAgent.device && userAgent.device.toString() !== "Other 0.0.0" ? userAgent.device.toString() : ""
    ]);
    socket.hostname = address;
    try {
      const domains = await dns.promises.reverse(address);
      if (!pendingConnection.signal.aborted && domains && domains.length) {
        socket.hostname = domains[0];
        logUser(socket, "DNS", [
          socket.hostname,
          userAgent.device && userAgent.device.toString() !== "Other 0.0.0" ? userAgent.device.toString() : ""
        ]);
      }
    } catch (err) {
      if (!pendingConnection.signal.aborted) dnsErrorHandler(err, socket, address);
    }
  } finally {
    socket.removeListener("disconnect", cancelConnection);
    moo.removeListener("end", onEarlyUpstreamEnd);
    moo.removeListener("close", onEarlyUpstreamEnd);
  }
  if (pendingConnection.signal.aborted) return;

  const telnetIacProcessor = createTelnetIacProcessor({
    onEvent: createGmcpHandler({ moo, socket }),
    logger
  });
  moo.on("data", async function(data) {
    await forwardMudData({
      data,
      moo,
      socket,
      logger,
      shortenEnabled: SHORTEN_ENABLED,
      shortenUrls,
      getUserIdentity: userIp,
      telnetIacProcessor
    });
  });
  socket.isActive = true;
  const route = JSON.stringify([gameAddress.host.toLowerCase(), Number(gameAddress.port), gameAddress.useTls]);
  const preset = getGmcpPreset(gameAddress);
  socket.emit("connected", new Date().toString(), createHash("sha256").update(route).digest("hex"), preset);
}
