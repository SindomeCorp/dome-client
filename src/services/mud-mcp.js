import { randomBytes } from "node:crypto";

const SIMPLE_EDIT = "dns-org-mud-moo-simpleedit";
const VERB_EDIT = "dns-org-sindome-verbedit";
const VERB_TARGET = /^#\d+:[A-Za-z0-9_@*.-]+(?: [A-Za-z0-9_/.-]+){0,3}$/;
const SAVE_RESULTS = new Set(["saved", "saved-warning", "rejected"]);
const TYPES = new Set(["string", "string-list", "moo-code"]);
export const MAX_MCP_LINE_BYTES = 16 * 1024;
const MAX_DOCUMENT_BYTES = 256 * 1024;
const MAX_DOCUMENT_LINES = 8192;
const MAX_PENDING = 8;
const MAX_EDITS = 64;
const IDENT = "[a-zA-Z_][a-zA-Z_0-9-]*";
const TOKEN = "[!-~]+";
const UNQUOTED = /^[!-~]+$/;
const INVALID_TOKEN = /["\\:*]/;
// Permit tabs in editor text and reject wire control characters.
// eslint-disable-next-line no-control-regex
const INVALID_TEXT = /[\x00-\x08\x0a-\x1f\x7f]/u;
const CONTINUATION = new RegExp(`^\\* +(${TOKEN}) +(${IDENT}): (.*)$`, "s");
const TERMINATOR = new RegExp(`^: +(${TOKEN})$`);
const HEADER = new RegExp(`^(${IDENT})(?= |$)`);
const AUTH = new RegExp(` +(${TOKEN})`, "y");
const FIELD = new RegExp(` +(${IDENT})(\\*)?: +(?:"((?:[^"\\\\]|\\\\["\\\\])*)"|(${TOKEN}))`, "y");

function isToken(value) {
  return typeof value === "string" && UNQUOTED.test(value) && !INVALID_TOKEN.test(value);
}

function parseMessage(line) {
  const header = HEADER.exec(line);
  if (!header) return null;
  const name = header[1].toLowerCase();
  let offset = header[0].length;
  let key;
  if (name !== "mcp") {
    AUTH.lastIndex = offset;
    const match = AUTH.exec(line);
    if (!match || !isToken(match[1])) return null;
    key = match[1];
    offset = AUTH.lastIndex;
  }

  const args = new Map();
  const multiline = new Set();
  while (offset < line.length) {
    FIELD.lastIndex = offset;
    const match = FIELD.exec(line);
    if (!match || args.size >= 32) return null;
    const [, rawName, star, quoted, bare] = match;
    const arg = rawName.toLowerCase();
    if (args.has(arg) || (quoted === undefined && !isToken(bare))) return null;
    args.set(arg, quoted === undefined ? bare : quoted.replace(/\\(["\\])/g, "$1"));
    if (star) multiline.add(arg);
    offset = FIELD.lastIndex;
  }
  return { name, key, args, multiline };
}

function parseVersion(version) {
  if (!/^(?:0|[1-9][0-9]{0,5})\.(?:0|[1-9][0-9]{0,5})$/.test(version)) return null;
  const [major, minor] = version.split(".").map(Number);
  return major * 1_000_000 + minor;
}

function supports(minimum, maximum, wanted) {
  const min = parseVersion(minimum);
  const max = parseVersion(maximum);
  return min !== null && max !== null && min <= wanted && wanted <= max;
}

function quote(value) {
  return "\"" + value.replace(/["\\]/g, "\\$&") + "\"";
}

function validMetadata(value) {
  return typeof value === "string" && Buffer.byteLength(value) <= 1024 && !INVALID_TEXT.test(value);
}

function nonce() {
  return randomBytes(16).toString("hex");
}

export function createMudMcp({ write }) {
  let key;
  let negotiatedEdit = false;
  let negotiatedVerbEdit = false;
  let negotiationEnded = false;
  const pending = new Map();
  const edits = new Map();
  const verbTargets = new Map();
  const saves = new Map();

  function negotiate({ name, args, multiline }) {
    if (multiline.size) return;
    if (name === "mcp" && !key && supports(args.get("version"), args.get("to"), 2_000_001)) {
      key = nonce();
      write([
        `#$#mcp authentication-key: ${key} version: 2.1 to: 2.1`,
        `#$#mcp-negotiate-can ${key} package: mcp-negotiate min-version: 1.0 max-version: 2.0`,
        `#$#mcp-negotiate-can ${key} package: ${SIMPLE_EDIT} min-version: 1.0 max-version: 1.0`,
        `#$#mcp-negotiate-can ${key} package: ${VERB_EDIT} min-version: 1.0 max-version: 1.0`,
        `#$#mcp-negotiate-end ${key}\r\n`
      ].join("\r\n"));
    } else if (name === "mcp-negotiate-can" && !negotiationEnded) {
      const name = args.get("package")?.toLowerCase();
      const supported = supports(args.get("min-version"), args.get("max-version"), 1_000_000);
      if (name === SIMPLE_EDIT) negotiatedEdit ||= supported;
      if (name === VERB_EDIT) negotiatedVerbEdit ||= supported;
    } else if (name === "mcp-negotiate-end" && !args.size) {
      negotiationEnded = true;
    }
  }

  function startEdit({ args, multiline }) {
    const tag = args.get("_data-tag");
    if (!isToken(tag) || tag.length > 128 || multiline.has("_data-tag")) return;
    // A reused live tag makes both messages ambiguous.
    if (pending.delete(tag) || pending.size >= MAX_PENDING) return;
    const reference = args.get("reference");
    const name = args.get("name");
    const type = args.get("type");
    if (!reference || !validMetadata(reference) || !validMetadata(name) || !TYPES.has(type)) return;
    if (!multiline.has("content") || ["reference", "name", "type"].some(field => multiline.has(field))) return;
    pending.set(tag, { reference, name, type, lines: [], bytes: 0, count: 0 });
  }

  function continueEdit(line, overflow) {
    const match = CONTINUATION.exec(line);
    if (!match) return;
    const [, tag, field, value] = match;
    const edit = pending.get(tag);
    if (!edit) return;
    const fieldName = field.toLowerCase();
    edit.bytes += Buffer.byteLength(value) + 1;
    edit.count++;
    if (overflow || INVALID_TEXT.test(value) || edit.bytes > MAX_DOCUMENT_BYTES || edit.count > MAX_DOCUMENT_LINES) {
      pending.delete(tag);
    } else if (fieldName === "content") {
      if (edit.type === "string" && edit.lines.length) pending.delete(tag);
      else edit.lines.push(value);
    }
  }

  function finishEdit(line) {
    const tag = TERMINATOR.exec(line)?.[1];
    const edit = pending.get(tag);
    if (!edit) return;
    pending.delete(tag);
    if (edit.type === "string" && edit.lines.length !== 1) return;
    const id = nonce();
    const target = verbTargets.get(edit.reference);
    verbTargets.delete(edit.reference);
    if (negotiatedVerbEdit && (edit.type !== "moo-code" || !target)) return;
    if (edits.size >= MAX_EDITS) edits.delete(edits.keys().next().value);
    edits.set(id, { reference: edit.reference, type: edit.type, target, empty: edit.lines.length === 0 });
    return { id, type: edit.type, ...(target ? { target } : {}), name: edit.name, content: edit.lines.join("\n") };
  }

  function receiveCompanion({ name, args, multiline }) {
    const reference = args.get("reference");
    if (multiline.size || !reference || !validMetadata(reference)) return;
    if (name === VERB_EDIT + "-edit") {
      const target = args.get("target");
      if (!validMetadata(target) || !VERB_TARGET.test(target) || args.get("vms") !== "required") return;
      if (verbTargets.size >= MAX_EDITS) verbTargets.delete(verbTargets.keys().next().value);
      verbTargets.set(reference, target);
    } else if (name === VERB_EDIT + "-result") {
      const attempt = saves.get(reference);
      const status = args.get("status");
      if (attempt && attempt.request === args.get("request") && SAVE_RESULTS.has(status)) attempt.complete(status);
    }
  }

  function prepareSave(edit, note, acknowledge) {
    const request = nonce();
    const { reference } = edit;
    const complete = status => {
      if (saves.get(reference)?.request !== request) return;
      saves.delete(reference);
      clearTimeout(timeout);
      acknowledge(status);
    };
    const timeout = setTimeout(() => complete("unconfirmed"), 18_000);
    timeout.unref();
    saves.set(reference, { request, complete });
    const header = `#$#${VERB_EDIT}-prepare ${key} reference: ${quote(reference)} request: ${request} note: ${quote(note)}`;
    return { header, complete };
  }

  return {
    receive(line, overflow = false) {
      const body = line.slice(3);
      if (body.startsWith("*")) {
        continueEdit(body, overflow);
        return;
      }
      if (overflow || INVALID_TEXT.test(body)) return;
      if (body.startsWith(":")) {
        return finishEdit(body);
      }
      const message = parseMessage(body);
      if (!message) return;
      if (message.name === "mcp") {
        negotiate(message);
      } else if (key && message.key === key) {
        if (message.name.startsWith("mcp-negotiate-")) negotiate(message);
        else if (negotiatedEdit && message.name === SIMPLE_EDIT + "-content") startEdit(message);
        else if (negotiatedEdit && negotiatedVerbEdit) receiveCompanion(message);
      }
    },

    quoteInput(command) {
      // SDWC has its own legacy control lines, outside MCP.
      if (!key || /^#\$# SDWC%%[^\r\n]+$/.test(command)) return command;
      return command.replace(/(^|[\r\n])(#\$[#"])/g, "$1#$\"$2");
    },

    save(id, content, note, acknowledge) {
      const edit = edits.get(id);
      if (!edit) return acknowledge("unavailable");
      if (edit.target && (!validMetadata(note) || !note.trim() || saves.has(edit.reference))) return acknowledge("invalid");
      if (typeof content !== "string" || Buffer.byteLength(content) > MAX_DOCUMENT_BYTES) return acknowledge("invalid");
      const lines = content === "" && edit.empty ? [] : content.split("\n");
      const tag = nonce();
      const prefix = `#$#* ${tag} content: `;
      if (lines.length > MAX_DOCUMENT_LINES || (edit.type === "string" && lines.length !== 1)
        || Buffer.byteLength(content) + 1 > MAX_DOCUMENT_BYTES
        || lines.some(line => INVALID_TEXT.test(line) || Buffer.byteLength(line) + prefix.length > MAX_MCP_LINE_BYTES)) {
        return acknowledge("invalid");
      }
      const header = `#$#${SIMPLE_EDIT}-set ${key} reference: ${quote(edit.reference)} type: ${quote(edit.type)} content*: "" _data-tag: ${tag}`;
      const packet = [header, ...lines.map(line => prefix + line), `#$#: ${tag}\r\n`];
      if (!edit.target) return write(packet.join("\r\n"), error => acknowledge(error ? "unavailable" : "sent"));
      const attempt = prepareSave(edit, note, acknowledge);
      try {
        write([attempt.header, ...packet].join("\r\n"), error => {
          if (error) attempt.complete("unconfirmed");
        });
      } catch {
        attempt.complete("unconfirmed");
      }
    },

    reset() {
      key = undefined;
      negotiatedEdit = false;
      negotiatedVerbEdit = false;
      negotiationEnded = false;
      pending.clear();
      edits.clear();
      verbTargets.clear();
      for (const attempt of saves.values()) attempt.complete("unavailable");
    }
  };
}
