import { createRequire } from "node:module";
import { IAC, SE, SB, WILL, WONT, DO, DONT } from "../services/telnet-iac-processor.js";
import { GMCP_MESSAGE_NAME } from "../shared/gmcp.js";

const { version } = createRequire(import.meta.url)("../../package.json");
const GMCP = 201;

function gmcpFrame(message, data) {
  return Buffer.concat([
    Buffer.from([IAC, SB, GMCP]),
    Buffer.from(`${message} ${JSON.stringify(data)}`),
    Buffer.from([IAC, SE])
  ]);
}

export function createGmcpHandler({ moo, socket }) {
  let connected = false;

  return function handleTelnetIacEvent(event) {
    if (!socket.isActive || event.option !== GMCP) return;

    if (event.command === WILL && !connected) {
      moo.write(Buffer.concat([
        Buffer.from([IAC, DO, GMCP]),
        gmcpFrame("Core.Hello", { client: "Dome Client", version }),
        gmcpFrame("Core.Supports.Set", ["Char 1", "Room 1"])
      ]));
      connected = true;
      socket.emit("gmcp-status", true);
    } else if (event.command === WONT && connected) {
      connected = false;
      moo.write(Buffer.from([IAC, DONT, GMCP]));
      socket.emit("gmcp-status", false);
    } else if (event.command === SB && connected) {
      const message = event.data.toString("utf8");
      const separator = message.indexOf(" ");
      if (separator === -1) return;
      const name = message.slice(0, separator).toLowerCase();
      if (name.length > 128 || !GMCP_MESSAGE_NAME.test(name)) return;
      let data;
      try {
        data = JSON.parse(message.slice(separator + 1));
      } catch {
        return;
      }
      socket.emit("gmcp-data", { name, data });
    }
  };
}
