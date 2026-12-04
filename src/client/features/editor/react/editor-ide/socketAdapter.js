import { getSocket } from "../../editor-support.js";

export function emitInput(message) {
  const socket = getSocket();
  if (!socket || typeof socket.emit !== "function") return false;
  socket.emit("input", message);
  return true;
}

export function saveMcpEdit(id, content, note, onResult) {
  const socket = getSocket();
  if (!socket?.connected) return onResult("unavailable");
  const acknowledge = (error, result) => {
    onResult(error ? "unconfirmed" : result);
  };
  if (note === null) socket.timeout(5000).emit("mcp-save", id, content, acknowledge);
  else socket.timeout(22_000).emit("mcp-save", id, content, note, acknowledge);
}
