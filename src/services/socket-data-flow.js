import { StringDecoder } from "node:string_decoder";
import { createMudMcp } from "./mud-mcp.js";
import { createMudOutputFramer } from "./mud-output-framing.js";

const connections = new WeakMap();

export function getMudDataFlow({ moo, socket }) {
  if (connections.has(moo)) return connections.get(moo);
  const decoder = new StringDecoder("utf8");
  let pendingOutput;
  const mcp = createMudMcp({ write: (data, done) => moo.write(data, "utf8", done) });
  const frame = createMudOutputFramer();

  const flow = {
    mcp,
    forward({ data, logger, shortenEnabled, shortenUrls, getUserIdentity, telnetIacProcessor }) {
      if (!socket.isActive) return;
      try {
        const displayData = telnetIacProcessor ? telnetIacProcessor.filter(data) : data;
        if (!displayData.length) return;
        const batch = [];
        const previousMcpStatus = mcp.status;
        const shortening = shortenEnabled && socket.shortenUrls;
        frame(decoder.write(displayData), (kind, value, overflow) => {
          if (kind === "identity") {
            const identity = Object.hasOwn(socket, "hostname") ? socket.hostname : getUserIdentity(socket);
            moo.write("@dome-client-user " + identity + "\r\n", "utf8");
            return;
          }
          if (kind === "mcp") {
            const message = mcp.receive(value, overflow);
            // Feed validated output controls through the same ordered stream as terminal text.
            if (message?.control) batch.push({ kind: "data", value: message.control });
            else if (message) batch.push({ kind: "editor", value: message });
            return;
          }
          const outputKind = shortening && kind === "display" ? "shortenable" : "data";
          const last = batch.at(-1);
          if (last?.kind === outputKind) last.value += value;
          else batch.push({ kind: outputKind, value });
        });
        if (mcp.status !== previousMcpStatus) batch.push({ kind: "mcp-status", value: mcp.status });
        if (!batch.length) return;

        const publish = async () => {
          for (const { kind, value } of batch) {
            if (!socket.isActive) return;
            if (kind === "editor") {
              socket.emit("mcp-editor", value);
            } else if (kind === "mcp-status") {
              socket.emit("mcp-status", value);
            } else if (kind === "shortenable" && socket.shortenUrls) {
              let output = value;
              try {
                output = await shortenUrls(value);
              } catch (err) {
                logger.warn("url shortening failed", err);
              }
              if (socket.isActive) socket.emit("data", socket.shortenUrls ? output : value);
            } else {
              socket.emit("data", value);
            }
          }
        };

        // A pending shortener must finish before later data or editor events are published.
        if (!pendingOutput && !batch.some(({ kind }) => kind === "shortenable")) {
          return publish().catch(err => logger.error("exception caught when receiving data from the moo", err));
        }
        const output = (pendingOutput ? pendingOutput.then(publish) : publish())
          .catch(err => logger.error("exception caught when receiving data from the moo", err));
        pendingOutput = output;
        moo.pause?.();
        return output.finally(() => {
          if (pendingOutput !== output) return;
          pendingOutput = undefined;
          if (socket.isActive) moo.resume?.();
        });
      } catch (err) {
        logger.error("exception caught when receiving data from the moo", err);
      }
    }
  };
  connections.set(moo, flow);
  return flow;
}

export function forwardMudData(options) {
  return getMudDataFlow(options).forward(options);
}
