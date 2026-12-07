import { MAX_MCP_LINE_BYTES } from "./mud-mcp.js";

const MESSAGE = "#$#";
const QUOTED = "#$\"";
const IDENTITY_MARKERS = ["#$# dome-client-user", "#$# dome-client-user identify"];
const LEGACY_EDIT = "#$# edit";
const RETIRED_SDWC = "#$# SDWC";

export function createMudOutputFramer() {
  let mode;
  let held = "";
  let overflow = false;
  let legacyEdit = false;
  let previousCR;

  function classify(line, complete) {
    if (legacyEdit) {
      if (line === "." && complete) {
        legacyEdit = false;
        return "raw";
      }
      return !complete && ".".startsWith(line) ? undefined : "raw";
    }
    if (line.startsWith(MESSAGE + " ")) {
      if (complete && IDENTITY_MARKERS.includes(line)) return "identity";
      if (line.startsWith(LEGACY_EDIT + " ") || (line === LEGACY_EDIT && complete)) return "legacy-header";
      if (line.toUpperCase().startsWith(RETIRED_SDWC)) return "discard";
      if (!complete && (IDENTITY_MARKERS.some(marker => marker.startsWith(line)) || LEGACY_EDIT.startsWith(line) ||
        RETIRED_SDWC.startsWith(line.toUpperCase()))) return;
      return "raw";
    }
    if (!complete && [MESSAGE, QUOTED].some(prefix => prefix.startsWith(line))) return;
    if (line.startsWith(MESSAGE)) return "mcp";
    return line.startsWith(QUOTED) ? "raw" : "display";
  }

  return function frameOutput(text, emit) {
    for (const [part] of text.matchAll(/[^\r\n]*(?:\r\n?|\n|$)/g)) {
      if (!part) break;
      if (previousCR !== undefined) {
        const kind = previousCR;
        previousCR = undefined;
        if (part === "\n") {
          if (kind) emit(kind, part);
          continue;
        }
      }

      const ending = /\r\n?$|\n$/.exec(part)?.[0] || "";
      const line = ending ? part.slice(0, -ending.length) : part;
      if (!mode) {
        held += line;
        mode = classify(held, Boolean(ending));
        if (!mode) continue;
      } else if (mode === "mcp" && !overflow) {
        held += line;
      }

      if (mode === "mcp" && !overflow && Buffer.byteLength(held) > MAX_MCP_LINE_BYTES) {
        // Keep enough of the header to invalidate an oversized continuation.
        held = held.slice(0, 512);
        overflow = true;
      }

      const kind = mode === "display" ? "display" : mode === "raw" || mode === "legacy-header" ? "raw" : "";
      if (kind) {
        emit(kind, (held || line) + ending);
        held = "";
      }

      if (ending) {
        if (mode === "mcp") emit("mcp", held, overflow);
        else if (mode === "identity") emit("identity");
        else if (mode === "legacy-header") legacyEdit = true;
        mode = undefined;
        held = "";
        overflow = false;
        if (ending === "\r") previousCR = kind;
      }
    }
  };
}
