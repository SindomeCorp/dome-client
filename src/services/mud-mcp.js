import { randomBytes } from "node:crypto";
import { CONTEXT_PROFILE_PACKAGE as CONTEXT_PROFILE, NOWRAP_PACKAGE as NOWRAP } from "../shared/dome-mcp-packages.js";

const SIMPLE_EDIT = "dns-org-mud-moo-simpleedit";
const VERB_EDIT = "dns-org-sindome-verbedit";
const BROWSER = "dns-org-dome-client-verb-prop-browser";
const BROWSER_REQUEST = /^#\$# SDWC%%(VERBS|PROPS|VERB-OVERLAY|PROP-OVERLAY)%%([^%\r\n]+)(?:%%([^\r\n]+))?$/;
const PROFILE_ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const VERB_TARGET = /^#\d+:[A-Za-z0-9_@*.-]+(?: [A-Za-z0-9_/.-]+){0,3}$/;
const SAVE_RESULTS = new Set(["saved", "saved-warning", "rejected", "expired"]);
const TYPES = new Set(["string", "string-list", "moo-code"]);
export const MAX_MCP_LINE_BYTES = 16 * 1024;
const MAX_DOCUMENT_BYTES = 256 * 1024;
const MAX_DOCUMENT_LINES = 8192;
const MAX_PENDING = 8;
const MAX_EDITS = 64;
const MAX_REPORTED_PACKAGES = 128;
const MCP_VERSION = "2.1";
const PACKAGE_VERSIONS = new Map([
  ["mcp-negotiate", ["1.0", "2.0"]],
  [SIMPLE_EDIT, ["1.0", "1.0"]],
  [VERB_EDIT, ["1.0", "1.0"]],
  [CONTEXT_PROFILE, ["1.0", "1.0"]],
  [NOWRAP, ["1.0", "1.0"]],
  [BROWSER, ["1.0", "1.0"]]
]);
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
const PACKAGE_NAME = new RegExp(`^${IDENT}$`);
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

function versionRange(minVersion, maxVersion) {
  const min = parseVersion(minVersion);
  const max = parseVersion(maxVersion);
  return min !== null && max !== null && min <= max ? { min, max } : null;
}

function selectPackageVersion(range, versions) {
  if (!versions) return null;
  const minimum = Math.max(range.min, parseVersion(versions[0]));
  const maximum = Math.min(range.max, parseVersion(versions[1]));
  return minimum <= maximum ? `${Math.floor(maximum / 1_000_000)}.${maximum % 1_000_000}` : null;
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
  let status = null;
  const pending = new Map();
  const edits = new Map();
  const browserRequests = new Map();
  const verbTargets = new Map();
  const saves = new Map();
  const renewals = new Map();

  function detectMcp(args) {
    if (key) return;
    const minVersion = args.get("version");
    const maxVersion = args.get("to") ?? minVersion;
    const range = versionRange(minVersion, maxVersion);
    if (!range) return;
    const negotiatedVersion = args.has("to") ? selectPackageVersion(range, [MCP_VERSION, MCP_VERSION]) : null;
    status = { minVersion, maxVersion, negotiatedVersion, complete: false, packages: [], truncated: false };
    if (!negotiatedVersion) return;
    key = nonce();
    write([
      `#$#mcp authentication-key: ${key} version: ${MCP_VERSION} to: ${MCP_VERSION}`,
      ...Array.from(PACKAGE_VERSIONS, ([name, [min, max]]) =>
        `#$#mcp-negotiate-can ${key} package: ${name} min-version: ${min} max-version: ${max}`),
      `#$#mcp-negotiate-end ${key}\r\n`
    ].join("\r\n"));
  }

  function reportPackage(args) {
    const name = args.get("package")?.toLowerCase();
    const minVersion = args.get("min-version");
    const maxVersion = args.get("max-version");
    const range = versionRange(minVersion, maxVersion);
    if (!name || name.length > 128 || !PACKAGE_NAME.test(name) || !range) return;
    const versions = PACKAGE_VERSIONS.get(name);
    const selected = selectPackageVersion(range, versions);
    if (name === SIMPLE_EDIT) negotiatedEdit ||= selected !== null;
    if (name === VERB_EDIT) negotiatedVerbEdit ||= selected !== null;

    const { packages } = status;
    const index = packages.findIndex(entry => entry.name === name);
    const previous = packages[index];
    if (previous?.minVersion === minVersion && previous.maxVersion === maxVersion) return;
    if (!previous && !versions && packages.length >= MAX_REPORTED_PACKAGES) {
      if (!status.truncated) status = { ...status, truncated: true };
      return;
    }
    const report = { name, minVersion, maxVersion, negotiatedVersion: previous?.negotiatedVersion ?? selected };
    status = { ...status, packages: previous ? packages.with(index, report) : [...packages, report] };
  }

  function negotiate({ name, args, multiline }) {
    if (multiline.size) return;
    if (name === "mcp") detectMcp(args);
    else if (!status.complete && name === "mcp-negotiate-can") reportPackage(args);
    else if (!status.complete && name === "mcp-negotiate-end" && !args.size) status = { ...status, complete: true };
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
      edit.browser?.browserResult?.("Browser response exceeds the supported limits.");
    } else if (fieldName === (edit.browser ? "json" : "content")) {
      if (edit.type === "string" && edit.lines.length) pending.delete(tag);
      else edit.lines.push(value);
    }
  }

  function finishEdit(line) {
    const tag = TERMINATOR.exec(line)?.[1];
    const edit = pending.get(tag);
    if (!edit) return;
    pending.delete(tag);
    if (edit.browser) {
      try {
        const data = JSON.parse(edit.lines.join(""));
        edit.browser.browserResult?.(typeof data?.error === "string" ? data.error : null);
        if (data?.error) return;
        const payload = JSON.stringify(data);
        return { control: `#$# SDWC%%${edit.browser.kind}%%${payload}\r\n` };
      } catch {
        edit.browser.browserResult?.("Unreadable browser reply.");
        return;
      }
    }
    if (edit.type === "string" && edit.lines.length !== 1) return;
    const id = nonce();
    const { target, ticket } = verbTargets.get(edit.reference) ?? {};
    verbTargets.delete(edit.reference);
    if (negotiatedVerbEdit && (edit.type !== "moo-code" || !target)) return;
    if (edits.size >= MAX_EDITS) edits.delete(edits.keys().next().value);
    edits.set(id, { reference: edit.reference, type: edit.type, target, empty: edit.lines.length === 0 });
    return { id, type: edit.type, ...(target ? { target } : {}), ...(ticket ? { ticket } : {}),
      name: edit.name, content: edit.lines.join("\n") };
  }

  function receiveCompanion({ name, args, multiline }) {
    if (multiline.size) return;
    const reference = args.get("reference");
    const request = args.get("request");
    if (name === VERB_EDIT + "-renewed-reply") {
      const renewal = renewals.get(request);
      const status = args.get("status");
      if (renewal && (status === "changed" || status === "unavailable" ||
          (status === "renewed" && reference && validMetadata(reference)))) {
        renewal(status, reference);
      }
      return;
    }
    if (!reference || !validMetadata(reference)) return;
    const rawTicket = args.get("ticket");
    const ticket = validMetadata(rawTicket) && rawTicket ? rawTicket : undefined;
    if (name === VERB_EDIT + "-edit") {
      const target = args.get("target");
      if (!validMetadata(target) || !VERB_TARGET.test(target) || args.get("vms") !== "required") return;
      if (verbTargets.size >= MAX_EDITS) verbTargets.delete(verbTargets.keys().next().value);
      verbTargets.set(reference, { target, ticket });
    } else if (name === VERB_EDIT + "-result") {
      const attempt = saves.get(reference);
      const status = args.get("status");
      if (attempt && attempt.request === request && SAVE_RESULTS.has(status)) attempt.complete(status, ticket);
    }
  }

  function prepareSave(edit, note, acknowledge) {
    const request = nonce();
    const { reference } = edit;
    const complete = (status, ticket) => {
      if (saves.get(reference)?.request !== request) return;
      saves.delete(reference);
      clearTimeout(timeout);
      acknowledge(status, ticket);
    };
    const timeout = setTimeout(() => complete("unconfirmed"), 18_000);
    timeout.unref();
    saves.set(reference, { request, complete });
    const header = `#$#${VERB_EDIT}-prepare ${key} reference: ${quote(reference)} request: ${request} note: ${quote(note)}`;
    return { header, complete };
  }

  function renew(ticket, acknowledge) {
    if (!key || !negotiatedEdit || !negotiatedVerbEdit || !validMetadata(ticket) || !ticket || renewals.size >= MAX_PENDING) {
      return acknowledge("unavailable");
    }
    const request = nonce();
    const complete = (result, reference) => {
      if (!renewals.delete(request)) return;
      clearTimeout(timeout);
      acknowledge(result, reference);
    };
    const timeout = setTimeout(() => complete("unavailable"), 5000);
    timeout.unref();
    renewals.set(request, complete);
    try {
      write(`#$#${VERB_EDIT}-renew ${key} request: ${request} ticket: ${quote(ticket)}\r\n`, error => {
        if (error) complete("unavailable");
      });
    } catch {
      complete("unavailable");
    }
  }

  function packageReady(name) {
    return status?.complete && status.packages.some(entry => entry.name === name && entry.negotiatedVersion);
  }

  function startBrowserResponse({ args, multiline }) {
    if (!packageReady(BROWSER) || multiline.size !== 1 || !multiline.has("json") || args.size !== 3) return;
    const request = args.get("request");
    const tag = args.get("_data-tag");
    if (!isToken(tag) || tag.length > 128 || pending.has(tag) || pending.size >= MAX_PENDING) return;
    const browser = browserRequests.get(request);
    if (!browser) return;
    browserRequests.delete(request);
    pending.set(tag, { browser, lines: [], bytes: 0, count: 0 });
  }

  function receiveOutputControl({ name, args, multiline }) {
    if (!status?.complete || multiline.size) return;
    if (name === CONTEXT_PROFILE + "-select" && packageReady(CONTEXT_PROFILE)) {
      const id = args.get("id");
      if (args.size === 1 && typeof id === "string" && PROFILE_ID.test(id)) {
        return `#$# SDWC%%CONTEXT-PROFILE%%${JSON.stringify(id)}\r\n`;
      }
      return;
    }
    if (args.size) return;
    if (name === CONTEXT_PROFILE + "-reset" && packageReady(CONTEXT_PROFILE)) return "#$# SDWC%%CONTEXT-RESET\r\n";
    if (name === NOWRAP + "-start" && packageReady(NOWRAP)) return "#$# SDWC-START-NOWRAP\r\n";
    if (name === NOWRAP + "-end" && packageReady(NOWRAP)) return "#$# SDWC-END-NOWRAP\r\n";
  }

  return {
    get status() { return status; },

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
        else if (message.name === BROWSER + "-reply") startBrowserResponse(message);
        else if (message.name.startsWith(CONTEXT_PROFILE + "-") || message.name.startsWith(NOWRAP + "-")) {
          const control = receiveOutputControl(message);
          if (control) return { control };
        } else if (negotiatedEdit && negotiatedVerbEdit) receiveCompanion(message);
      }
    },

    quoteInput(command, browserResult) {
      if (command.startsWith("#$# SDWC%%")) {
        const match = BROWSER_REQUEST.exec(command);
        if (!match || !packageReady(BROWSER)) return null;
        const [, kind, object, member] = match;
        const overlay = kind.endsWith("-OVERLAY");
        if (!validMetadata(object) || overlay !== Boolean(member) || (member && !validMetadata(member))) return null;
        const request = nonce();
        if (browserRequests.size >= MAX_EDITS) {
          const oldest = browserRequests.keys().next().value;
          browserRequests.get(oldest).browserResult?.("Browser request expired.");
          browserRequests.delete(oldest);
        }
        browserRequests.set(request, { kind, browserResult });
        return `#$#${BROWSER}-${kind.toLowerCase()} ${key} request: ${request} object: ${quote(object)}` +
          (member ? ` member: ${quote(member)}` : "");
      }
      return key ? command.replace(/(^|[\r\n])(#\$[#"])/g, "$1#$\"$2") : command;
    },

    renewEdit(id, ticket, acknowledge) {
      if (typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id)) return acknowledge("unavailable");
      return renew(ticket, (result, reference) => {
        if (result === "renewed") {
          if (edits.size >= MAX_EDITS) edits.delete(edits.keys().next().value);
          edits.set(id, { reference, type: "moo-code", target: true, empty: true });
        }
        acknowledge(result);
      });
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
      status = null;
      for (const edit of pending.values()) edit.browser?.browserResult?.("Game disconnected.");
      for (const request of browserRequests.values()) request.browserResult?.("Game disconnected.");
      pending.clear();
      browserRequests.clear();
      edits.clear();
      verbTargets.clear();
      for (const attempt of saves.values()) attempt.complete("unconfirmed");
      for (const complete of renewals.values()) complete("unavailable");
    }
  };
}
