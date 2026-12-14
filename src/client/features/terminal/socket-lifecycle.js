import { createPropertySaveTracker } from "./property-save.js";
import { io } from "socket.io-client";
import { logger, SOCKET_STATE_ENUM } from "../../core/constants.js";
import { store } from "../../core/store.js";
import { renderMcpStatus } from "../options/page/mcp-status.js";

const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const emitAsync = (socket, event, ...args) => new Promise((resolve, reject) => {
  socket.emit(event, ...args, (err) => {
    if (err) reject(err);
    else resolve();
  });
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function setupSocket({
  client,
  win = globalThis.window,
  doc = globalThis.document,
  storage = store,
  ioClient = io,
  log = logger,
  socketUrlValue = globalThis.socketUrl,
  socketUrlSSLValue = globalThis.socketUrlSSL,
  gameNameValue = globalThis.gameName,
  poweredByValue = globalThis.poweredBy,
  sleepFn = sleep
} = {}) {
  client.resetOutputStream?.();
  client.contextMenus?.resetSession();
  renderMcpStatus(doc);
  const previousSocket = client.socket;
  client.socket = undefined;
  previousSocket?.propertySaves?.cancel();
  previousSocket?.disconnect?.();
  let sessionActive = false;
  let sessionGeneration = 0;
  const updateBrowserSupport = (available) => {
    ioSocket.domeBrowser = available;
    if (client.ideWindow && !client.ideWindow.closed) {
      client.ideWindow.postMessage({ type: "ide-browser-support" }, win.location.origin);
    }
  };
  const endSession = () => {
    sessionActive = false;
    ioSocket.propertySaves?.cancel();
    ioSocket.propertySaves = null;
    ioSocket.domeGame = null;
    updateBrowserSupport(false);
    sessionGeneration++;
    renderMcpStatus(doc);
  };
  const onDisconnectedHandler = function() {
    if (client.socket !== ioSocket) return;
    endSession();
    client.contextMenus?.resetSession();
    log.info("disconnected");
    if (client.socketState != SOCKET_STATE_ENUM.CONNECTED) {
      log.warn("disconnected before we connected!");
    }
    client.socketState = SOCKET_STATE_ENUM.DISCONNECTED;
    ioSocket.disconnect();
    if (client.activeEditor) {
      client.activeEditor.readingContent = false;
    }
    if (client.resetOutputStream) client.resetOutputStream();
    else client.resetSdwcNowrapState?.();
    client.health?.showStatus("DISCONNECTED", { persist: true });
    client.disconnectView.overlay.classList.remove("hide");
    client.disconnectView.buttonGroup.classList.remove("hide");
  };
  const onReconnectHandler = function() {
    client.disconnectView.overlay.classList.add("hide");
    client.disconnectView.buttonGroup.classList.add("hide");
  };
  const onReconnectFailedHandler = function() {
    if (client.socket !== ioSocket || sessionActive) return;
    endSession();
    client.resetOutputStream?.();
    client.contextMenus?.resetSession();
    client.socketState = SOCKET_STATE_ENUM.RECONNECT_FAILED;
    ioSocket.disconnect();
    client.disconnectView.overlay.classList.remove("hide");
    client.disconnectView.buttonGroup.classList.remove("hide");
  };

  let initialCommand = false;
  const onConnectedHandler = async function(_date, route) {
    if (client.socket !== ioSocket || sessionActive) return;
    sessionActive = true;
    ioSocket.domeGame = typeof route === "string" ? JSON.stringify([endpoint, route]) : null;
    const generation = ++sessionGeneration;
    const ownsSession = () => client.socket === ioSocket && generation === sessionGeneration;
    client.contextMenus?.resetSession();
    if (client.socketState == SOCKET_STATE_ENUM.DISCONNECTED) {
      onReconnectHandler();
    }
    client.socketState = SOCKET_STATE_ENUM.CONNECTED;
    if (client.resetOutputStream) client.resetOutputStream();
    else client.resetSdwcNowrapState?.();
    if (client.inputReader) client.inputReader.focus(); // focus the cursor in the input field
    client.health?.showStatus("CONNECTED");

    if (initialCommand) return;
    try {
      await sleepFn(2000); // delayed input to account for latency
      if (!ownsSession()) return;
      initialCommand = true;
      const guestCmd = storage.get("dc-initial-command");
      if (guestCmd) {
        // Remove guest auto-connect before emit so a reconnect does not repeat it.
        storage.remove("dc-initial-command");
        if (client.setWindowTitle) client.setWindowTitle("Guest | " + gameNameValue + " | " + poweredByValue);
        await emitAsync(ioSocket, "input", guestCmd);
      } else {
        const cmd = storage.get("dc-user-login");
        if (cmd) {
          const who = storage.get("last-username");
          if (who) client.alert.pattern = new RegExp(escapeRegex(who), "i");
          if (client.setWindowTitle) client.setWindowTitle(who + " | " + gameNameValue + " | " + poweredByValue);
          await emitAsync(ioSocket, "input", cmd);
          if (ownsSession()) storage.remove("dc-user-login");
        }
      }
      if (ownsSession() && win.shortenEnabled !== false && client.preferences.shortenUrls) {
        await emitAsync(ioSocket, "shorten-on", "shorten-on");
        if (ownsSession()) log.info("enabling short urls");
      }
    } catch (error) {
      if (ownsSession()) log.error("failed to initialize socket session", error);
    }
  };

  const searchParams = win ? new URLSearchParams(win.location.search || "") : new URLSearchParams();
  const queryHost = (searchParams.get("gh") || "").trim();
  const queryPort = (searchParams.get("gp") || "").trim();
  const transportMode = (searchParams.get("transport_mode") || "").trim().toLowerCase();
  const socketQuery = {};
  if (queryHost) {
    socketQuery.host = queryHost;
  }
  if (queryPort) {
    socketQuery.port = queryPort;
  }
  if (transportMode === "tls") {
    socketQuery.transport_mode = "tls";
  }

  const endpoint = "https:" == doc.location.protocol ? socketUrlSSLValue : socketUrlValue;
  const ioSocket = ioClient(endpoint, {
    "sync disconnect on unload": true, // send 'disconnect' event when the page is left
    query: socketQuery
  });
  client.socket = ioSocket;

  ioSocket.on("connected", onConnectedHandler);
  ioSocket.on("disconnected", () => {
    onDisconnectedHandler();
  });
  const manager = ioSocket.io ?? ioSocket;
  manager.on("reconnect_failed", onReconnectFailedHandler);
  ioSocket.on("disconnect", () => {
    if (client.socket !== ioSocket) return;
    endSession();
    if (client.socketState === SOCKET_STATE_ENUM.DISCONNECTED || client.socketState === SOCKET_STATE_ENUM.RECONNECT_FAILED) return;
    client.contextMenus?.resetSession();
    client.socketState = SOCKET_STATE_ENUM.DISCONNECTED;
    client.resetOutputStream?.();
  });
  ioSocket.on("data", (part) => {
    if (client.socket === ioSocket && sessionActive) client.parseSocketData?.(part);
  });
  ioSocket.on("mcp-status", (status) => {
    if (client.socket !== ioSocket || !sessionActive) return;
    if (status?.complete && status.packages?.some(entry =>
      entry.name === "dns-org-sindome-verbedit" && entry.negotiatedVersion)) {
      ioSocket.propertySaves ??= createPropertySaveTracker();
    }
    updateBrowserSupport(Boolean(status?.complete && status.packages?.some(entry =>
      entry.name === "dns-org-dome-client-verb-prop-browser" && entry.negotiatedVersion)));
    renderMcpStatus(doc, status);
  });
  ioSocket.on("mcp-editor", ({ id, name, type, content, target, ticket }) => {
    const generation = sessionGeneration;
    const open = () => {
      if (client.socket !== ioSocket || !sessionActive || generation !== sessionGeneration) return;
      try {
        const tabKey = target
          ? JSON.stringify([ioSocket.domeGame ?? [endpoint, queryHost.toLowerCase(), queryPort, socketQuery.transport_mode], target.toLowerCase()])
          : id;
        client.openIDE?.({
          name: `mcp:${tabKey}`,
          editorName: name,
          buffer: content,
          mcpEdit: { id, type, target, game: ioSocket.domeGame, ...(ticket ? { ticket } : {}) }
        });
      } catch (error) {
        log.warn("Could not open the Simple Edit tab", error);
        client.health?.showStatus("Allow pop-ups for this site and try editing again.");
      }
    };
    if (client.outputWindows) client.outputWindows.inputQueue.task(open);
    else open();
  });
  ioSocket.on("error", (e) => {
    if (client.socket !== ioSocket) return;
    if (e?.code === "MUD_DESTINATION_BLOCKED") {
      const message = "Multi-MUD connections require a public game address.";
      if (client.outputWindows) client.outputWindows.appendLocal(message + "\n");
      else if (client.buffer) {
        const line = doc.createElement("div");
        line.textContent = message;
        client.buffer.append(line);
      }
      return;
    }
    client.health?.handleSocketError(e);
  });

  return ioSocket;
}
