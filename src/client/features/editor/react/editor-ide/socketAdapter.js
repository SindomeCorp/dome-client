import { getSocket } from "../../editor-support.js";

function currentGameSocket() {
  try {
    return window.opener?.getDomeIdeSocket?.() ?? getSocket();
  } catch {
    return null;
  }
}

export function browserAvailable() {
  const socket = currentGameSocket();
  return Boolean(socket?.connected && socket.domeBrowser);
}

export function emitInput(message, onBrowserResult) {
  const socket = onBrowserResult ? currentGameSocket() : getSocket();
  if (onBrowserResult) {
    if (!socket?.connected || !socket.domeBrowser) {
      onBrowserResult("Browsing is unavailable on this connection.");
      return false;
    }
    socket.timeout(10000).emit("input", message, (error, result) =>
      onBrowserResult(error ? "The browser request timed out." : result));
    return true;
  }
  if (!socket || typeof socket.emit !== "function") return false;
  socket.emit("input", message);
  return true;
}

export function saveProperty(tab, messages, report) {
  const socket = currentGameSocket();
  if (!socket?.connected || socket.domeGame !== tab.propertyGame || !socket.propertySaves) {
    report("Property editor unavailable. Reopen this property in the original game.", false);
    return false;
  }
  if (!socket.propertySaves.start(tab.command, tab.commandTarget, report)) {
    report("A property save is in progress. Wait for the result before saving again.", false);
    return false;
  }
  for (const message of messages) socket.emit("input", message);
  return true;
}

export function saveMcpEdit(id, content, note, onResult, ticket, game) {
  const send = (socket, done) => {
    if (!game || !socket?.connected || socket.domeGame !== game || currentGameSocket()?.domeGame !== game) return done("unavailable");
    const acknowledge = (error, result, nextTicket) => done(error ? "unconfirmed" : result, nextTicket);
    if (note === null) socket.timeout(5000).emit("mcp-save", id, content, acknowledge);
    else socket.timeout(22_000).emit("mcp-save", id, content, note, acknowledge);
  };

  send(getSocket(), (result, nextTicket) => {
    if (!ticket || (result !== "unavailable" && result !== "expired")) return onResult(result, nextTicket);
    const socket = currentGameSocket();
    if (!game || !socket?.connected || socket.domeGame !== game) return onResult("unavailable");
    socket.timeout(6500).emit("mcp-renew", id, ticket, (error, renewal) => {
      if (error || renewal !== "renewed") return onResult(error ? "unavailable" : renewal);
      if (!socket.connected || socket.domeGame !== game || currentGameSocket() !== socket) return onResult("unavailable");
      window.uploadSocket = socket;
      send(socket, onResult);
    });
  });
}
