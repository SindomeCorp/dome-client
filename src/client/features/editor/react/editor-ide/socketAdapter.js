import { getSocket } from "../../editor-support.js";

export function emitInput(message) {
  const socket = getSocket();
  if (!socket || typeof socket.emit !== "function") return false;
  socket.emit("input", message);
  return true;
}

export function saveMcpEdit(id, content, note, onResult, ticket) {
  const send = (socket, done) => {
    if (!socket?.connected) return done("unavailable");
    const acknowledge = (error, result, nextTicket) => done(error ? "unconfirmed" : result, nextTicket);
    if (note === null) socket.timeout(5000).emit("mcp-save", id, content, acknowledge);
    else socket.timeout(22_000).emit("mcp-save", id, content, note, acknowledge);
  };

  send(getSocket(), (result, nextTicket) => {
    if (!ticket || (result !== "unavailable" && result !== "expired")) return onResult(result, nextTicket);
    let socket;
    try { socket = window.opener?.getDomeIdeSocket?.() ?? getSocket(); } catch { return onResult("unavailable"); }
    if (!socket?.connected) return onResult("unavailable");
    socket.timeout(6500).emit("mcp-renew", id, ticket, (error, renewal) => {
      if (error || renewal !== "renewed") return onResult(error ? "unavailable" : renewal);
      window.uploadSocket = socket;
      send(socket, onResult);
    });
  });
}
