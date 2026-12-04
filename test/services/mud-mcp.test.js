import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { bindSocketSession } from "../../src/services/socket-session.js";
import { forwardMudData } from "../../src/services/socket-data-flow.js";
import { createSocketOutputProtocolParser } from "../../src/client/features/terminal/socket-output-protocol.js";
import { getSaveMessages } from "../../src/client/features/editor/react/editor-ide/protocol.js";

const PACKAGE = "dns-org-mud-moo-simpleedit";
const COMPANION = "dns-org-sindome-verbedit";
const logger = { debug() {}, warn() {}, error: (...args) => assert.fail(args.join(" ")) };

function createSession(shortenUrls) {
  const upstream = new EventEmitter();
  const socket = new EventEmitter();
  const writes = [];
  const events = [];
  const statuses = [];
  upstream.write = (packet, _encoding, done) => {
    writes.push(packet);
    done?.();
  };
  socket.isActive = true;
  socket.shortenUrls = Boolean(shortenUrls);
  socket.on("data", value => events.push(["data", value]));
  socket.on("mcp-editor", value => events.push(["editor", value]));
  socket.on("mcp-status", status => statuses.push(status));
  bindSocketSession({
    socket, moo: upstream, logger, poweredBy: "Fixture", logUser() {}, logError: logger.error
  });
  return {
    writes,
    events,
    statuses,
    upstream,
    input: value => socket.emit("input", value),
    receive: data => forwardMudData({
      data: Buffer.from(data), moo: upstream, socket, logger,
      shortenEnabled: Boolean(shortenUrls), shortenUrls, getUserIdentity: () => "fixture"
    }),
    sendEdit: (id, text, note = null) => new Promise(resolve => socket.emit("mcp-save", id, text, note, resolve))
  };
}

test("reports MCP detection and every valid advertised package with the selected versions", async () => {
  const incompatible = createSession();
  await incompatible.receive("#$#mcp version: 1.0\r\n");
  assert.equal(incompatible.writes.length, 0);
  assert.equal(incompatible.statuses[0].negotiatedVersion, null);

  const session = createSession();
  const key = await negotiate(session, { end: false });
  assert.deepEqual(session.statuses[0], {
    minVersion: "2.1", maxVersion: "2.1", negotiatedVersion: "2.1", complete: false, packages: [], truncated: false
  });
  await session.receive(
    `#$#mcp-negotiate-can ${key} package: MCP-NEGOTIATE min-version: 1.0 max-version: 3.0\r\n` +
    `#$#mcp-negotiate-can ${key} package: example-package min-version: 2.1 max-version: 2.4\r\n` +
    `#$#mcp-negotiate-can ${key} package: ${COMPANION} min-version: 2.0 max-version: 2.0\r\n` +
    `#$#mcp-negotiate-can ${key} package: malformed min-version: 2.0 max-version: 1.0\r\n` +
    "#$#mcp-negotiate-can wrong-key package: ignored min-version: 1.0 max-version: 1.0\r\n"
  );
  assert.deepEqual(session.statuses.at(-1).packages, [
    { name: PACKAGE, minVersion: "1.0", maxVersion: "1.0", negotiatedVersion: "1.0" },
    { name: "mcp-negotiate", minVersion: "1.0", maxVersion: "3.0", negotiatedVersion: "2.0" },
    { name: "example-package", minVersion: "2.1", maxVersion: "2.4", negotiatedVersion: null },
    { name: COMPANION, minVersion: "2.0", maxVersion: "2.0", negotiatedVersion: null }
  ]);
  await session.receive(`#$#mcp-negotiate-end ${key}\r\n`);
  assert.equal(session.statuses.at(-1).complete, true);
  const closed = session.statuses.length;
  await session.receive(`#$#mcp-negotiate-can ${key} package: late min-version: 1.0 max-version: 1.0\r\n`);
  assert.equal(session.statuses.length, closed);
});

async function negotiate(session, { end = true, companion = false } = {}) {
  await session.receive("#$");
  await session.receive("#mcp version: 2.1 to: 2.1\r");
  await session.receive("\n");
  const [reply, negotiation, editing, verbEditing, close] = session.writes[0].split("\r\n");
  const key = /^#\$#mcp authentication-key: ([a-f0-9]{32}) version: 2\.1 to: 2\.1$/.exec(reply)?.[1];
  assert.ok(key);
  assert.equal(negotiation, `#$#mcp-negotiate-can ${key} package: mcp-negotiate min-version: 1.0 max-version: 2.0`);
  assert.equal(editing, `#$#mcp-negotiate-can ${key} package: ${PACKAGE} min-version: 1.0 max-version: 1.0`);
  assert.equal(verbEditing, `#$#mcp-negotiate-can ${key} package: ${COMPANION} min-version: 1.0 max-version: 1.0`);
  assert.equal(close, `#$#mcp-negotiate-end ${key}`);
  await session.receive(`#$#mcp-negotiate-can ${key} package: ${PACKAGE} min-version: 1.0 max-version: 1.0\r\n` +
    (companion ? `#$#mcp-negotiate-can ${key} package: ${COMPANION} min-version: 1.0 max-version: 1.0\r\n` : "") +
    (end ? `#$#mcp-negotiate-end ${key}\r\n` : ""));
  return key;
}

test("waits for a correlated pilot result and leaves Simple Edit's schema unchanged", async () => {
  const session = createSession();
  const key = await negotiate(session, { companion: true });
  const reference = "opaque-42";
  const target = "#12:probe any none none";
  await session.receive(`#$#${COMPANION}-edit ${key} reference: ${reference} target: "${target}" vms: required\r\n`);
  await session.receive(header(key, "Verb", "moo-code", reference) + content("Verb", ["return 41;"]));
  const [, edit] = session.events[0];
  assert.equal(edit.target, target);
  let result;
  const saved = session.sendEdit(edit.id, "return 42;", "A \"quoted\" note").then(status => { result = status; });
  const [prepare, set] = session.writes[1].split("\r\n");
  const request = / request: (\w+).* note: /.exec(prepare)[1];
  assert.equal(prepare, `#$#${COMPANION}-prepare ${key} reference: "${reference}" request: ${request} note: "A \\"quoted\\" note"`);
  assert.match(set, / reference: "opaque-42" type: "moo-code" content\*: "" _data-tag: \w+$/);
  await session.receive(`#$#${COMPANION}-result ${key} reference: ${reference} request: unrelated status: saved\r\n`);
  assert.equal(result, undefined);
  await session.receive(`#$#${COMPANION}-result ${key} reference: ${reference} request: ${request} status: saved-warning\r\n`);
  await saved;
  assert.equal(result, "saved-warning");
});

function header(key, tag, type = "moo-code", reference = "\"opaque: *\\\"a\\\\b\"") {
  return `#$#${PACKAGE}-content ${key} reference: ${reference} name: "Edit fixture" type: ${type} content*: "" _data-tag: ${tag}\r\n`;
}

function content(tag, lines) {
  return lines.map(line => `#$#* ${tag} content: ${line}\r\n`).join("") + `#$#: ${tag}\r\n`;
}

test("negotiates and sends verb code on Save while the server controls acceptance", async () => {
  const session = createSession();
  const key = await negotiate(session);
  await session.receive(header(key, "Verb"));
  await session.receive(content("Verb", ["return 41;"]));
  const [kind, edit] = session.events[0];
  assert.equal(kind, "editor");
  assert.deepEqual({ ...edit, id: undefined }, {
    id: undefined, type: "moo-code", name: "Edit fixture", content: "return 41;"
  });
  assert.equal(session.writes.length, 1);
  assert.equal(await session.sendEdit(edit.id, "return );"), "sent");
  assert.match(session.writes[1], new RegExp(`^#\\$#${PACKAGE}-set ${key} `));
  assert.ok(session.writes[1].includes("reference: \"opaque: *\\\"a\\\\b\" type: \"moo-code\""));
  await session.receive("Line 1: syntax error\r\n0 lines compiled.\r\n");
  await session.receive(header(key, "Reopen") + content("Reopen", ["return 41;"]));
  assert.deepEqual(session.events.slice(1).map(([type, value]) => [type, value.content ?? value]), [
    ["data", "Line 1: syntax error\r\n0 lines compiled.\r\n"],
    ["editor", "return 41;"]
  ]);
});

test("accepts negotiation 1.0 without end and preserves tagged lines exactly", async () => {
  const session = createSession();
  const key = await negotiate(session, { end: false });
  const lines = ["  https://example.invalid/edit  ", "", ".", "#$# dome-client-user", "#$\" quoted", ""];
  await session.receive(header(key, "Text", "string-list") + header(key, "Other", "string"));
  await session.receive("#$#* Text content: " + lines[0] + "\r\n#$#* text content: wrong tag\r\n#$#: text\r\n");
  await session.receive(content("Other", ["one line"]) + content("Text", lines.slice(1)));
  const [[, single], [, multi]] = session.events;
  assert.equal(single.content, "one line");
  assert.equal(multi.content, lines.join("\n"));
  assert.equal(session.writes.length, 1);
  assert.equal(await session.sendEdit(single.id, "one\ntwo"), "invalid");
  assert.equal(await session.sendEdit(multi.id, multi.content), "sent");
  const packet = session.writes[1];
  const tag = /_data-tag: (\w+)\r\n/.exec(packet)[1];
  assert.equal(packet.slice(packet.indexOf("\r\n") + 2), content(tag, lines));
});

test("discovers controls across fragments and keeps delayed shortening in arrival order", async () => {
  const short = Promise.withResolvers();
  const shortened = [];
  const session = createSession(text => {
    shortened.push(text);
    return short.promise;
  });
  const key = await negotiate(session);
  const preceding = session.receive("before\r\n#$");
  const edit = session.receive(header(key, "Text", "string-list").slice(2) + content("Text", ["https://example.invalid/raw"]));
  const later = session.receive("#$\"#$# SDWC%%VERBS%%[]\r\n");
  assert.deepEqual(session.events, []);
  short.resolve("shortened\r\n");
  await Promise.all([preceding, edit, later]);
  assert.deepEqual(shortened, ["before\r\n"]);
  assert.deepEqual(session.events.map(([type, value]) => [type, value.content ?? value]), [
    ["data", "shortened\r\n"], ["editor", "https://example.invalid/raw"], ["data", "#$\"#$# SDWC%%VERBS%%[]\r\n"]
  ]);
  assert.deepEqual(createSocketOutputProtocolParser().parse(session.events[2][1]), [
    { type: "text", text: "#$# SDWC%%VERBS%%[]\n" }
  ]);
  session.input("say hi\r\n#$#hello\n#$\"hello");
  assert.equal(session.writes.at(-1), "say hi\r\n#$\"#$#hello\n#$\"#$\"hello\r\n");
});

test("isolates connections and clears pending edits and save handles on disconnect", async () => {
  const first = createSession();
  const second = createSession();
  const firstKey = await negotiate(first);
  const secondKey = await negotiate(second);
  assert.notEqual(firstKey, secondKey);
  await first.receive(header(firstKey, "Done") + content("Done", ["return 41;"]) + header(firstKey, "Pending"));
  const id = first.events[0][1].id;
  first.upstream.emit("end");
  await first.receive(content("Pending", ["return 99;"]));
  assert.equal(first.events.length, 1);
  assert.equal(await first.sendEdit(id, "return 42;"), "unavailable");

  await second.receive(header(firstKey, "Foreign") + content("Foreign", ["return 41;"]));
  await second.receive(content("Pending", ["return 99;"]));
  assert.equal(second.events.length, 0);
  assert.equal(await second.sendEdit(id, "return 42;"), "unavailable");
  assert.equal(second.writes.length, 1);
});

test("drops oversize or ambiguous edits instead of opening truncated content", async () => {
  const session = createSession();
  const key = await negotiate(session);
  await session.receive(header(key, "Long") + "#$#* Long content: " + "x".repeat(16_384));
  await session.receive("\r\n#$#: Long\r\n" + header(key, "Both") + header(key, "Both") + content("Both", ["return 1;"]));
  const malformed = header(key, "Malformed").replace("Edit fixture", "Unexpected\\q escape");
  await session.receive(malformed + content("Malformed", ["return 1;"]));
  assert.deepEqual(session.events, []);
  await session.receive(header(key, "Valid", "string-list") + content("Valid", []));
  assert.equal(await session.sendEdit(session.events[0][1].id, "embedded\rcommand"), "invalid");
  assert.equal(await session.sendEdit(session.events[0][1].id, "x".repeat(16_384)), "invalid");
  assert.equal(session.writes.length, 1);
});

test("keeps the Sindome-style @edit, SDWC and VMS fixture on the legacy command path", async () => {
  const session = createSession(text => text.replaceAll("https://", "shortened://"));
  await negotiate(session);
  const parser = createSocketOutputProtocolParser();
  session.input("#$# SDWC%%VERBS%%#12");
  session.input("@edit #12:look");
  await session.receive("#$# edit name: #12:look upload: @program #12:look\r\n");
  await session.receive("return \"https://example.invalid/source\";\r\n#$# dome-client-user\r\n.\r\n#$# SDWC%%VERBS%%{\"object\":\"#12\"}\r\n");
  const events = session.events.flatMap(([, value]) => parser.parse(value));
  const editor = events.find(event => event.type === "editor-content").editor;
  assert.equal(editor.buffer, "return \"https://example.invalid/source\";\n#$# dome-client-user");
  assert.deepEqual(events.at(-1), { type: "sdwc-verbs", payload: { object: "#12" } });

  for (const message of getSaveMessages(editor, "return 5;", "VMS fixture note")) session.input(message);
  assert.deepEqual(session.writes.slice(1), [
    "#$# SDWC%%VERBS%%#12\r\n", "@edit #12:look\r\n",
    "@program #12:look\r\n", "return 5;\n.\r\n", "VMS fixture note\r\n"
  ]);
});
