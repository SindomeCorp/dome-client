import test from "node:test";
import assert from "node:assert/strict";
import { createPropertySaveTracker } from "../../src/client/features/terminal/property-save.js";
import { createSocketOutputProtocolParser } from "../../src/client/features/terminal/socket-output-protocol.js";
import { createSocketOutputEventHandler } from "../../src/client/features/terminal/socket-output-effects.js";
import { buildOpenTabPlan } from "../../src/client/features/editor/react/editor-ide/openTabPlan.js";
import { ideReducer, initialIdeState } from "../../src/client/features/editor/react/editor-ide/state.js";
import { saveTab } from "../../src/client/features/editor/react/editor-ide/useIdeSaveFlow.js";

function open(t, command, supported = true) {
  const original = globalThis.window;
  const sent = [];
  const socket = {
    connected: true, domeGame: "game", propertySaves: supported ? createPropertySaveTracker() : null,
    emit(event, message) { sent.push([event, message]); }
  };
  globalThis.window = { uploadSocket: socket };
  t.after(() => {
    socket.propertySaves?.cancel();
    globalThis.window = original;
  });
  let state = initialIdeState;
  const dispatchIde = action => { state = ideReducer(state, action); };
  const client = {
    socket, buffer: { childNodes: [] }, updateEditorListView() {},
    makeEditor(editor) { dispatchIde(buildOpenTabPlan(editor, state.documents, () => 1)); }
  };
  const receive = createSocketOutputEventHandler({ client, renderer: { appendOutputSegment() {} } });
  const parser = createSocketOutputProtocolParser();
  const output = text => parser.parse(text).forEach(receive);
  output("#$# edit name: Thing.items upload: " + command + " #12.items\r\nold\r\n.\r\n");
  const tab = () => state.documents[0];
  const change = content => dispatchIde({ type: "markDocumentChanged", id: 1, content });
  change("draft");
  const save = () => saveTab({
    tab: tab(), dispatchIde, getEditorValue: () => tab().content,
    emitInput: message => { socket.emit("input", message); return true; }
  });
  return { tab, change, output, save, sent, socket };
}

const prompt = "[Type lines of input; use a period to finish.]\r\n";

test("property save waits for its own result and preserves later changes", t => {
  const { tab, output, save, sent, change } = open(t, "@@set");
  assert.equal(save(), true);
  assert.equal(save(), false);
  assert.deepEqual(sent, [["input", "@@set #12.items"], ["input", "draft\n."]]);
  output("Property #12.items set.\n" + prompt + "Property #13.items set.\nProperty #12.other set.\n");
  assert.equal(tab().dirty, true);
  change("newer");
  output("Property #12.ite");
  output("ms set.\r\n");
  assert.equal(tab().savedContent, "draft");
  assert.equal(tab().dirty, true);
  assert.equal(tab().content, "newer");
});

for (const command of ["@set-note-text", "@set-note-string"]) {
  test(command + " retains parse failures and confirms a corrected save", t => {
    const { tab, output, save, change } = open(t, command);
    save();
    output(prompt + "Property unchanged. Could not parse the value: Expected a comma.\n");
    assert.equal(tab().savedContent, "old");
    assert.match(tab().mcpSaveStatus, /Expected a comma/);
    change("corrected");
    save();
    output(prompt + "Set items property of Thing (#13).\n");
    assert.equal(tab().dirty, true);
    output("Set items property of Thing (#12)" + (command === "@set-note-text" ? " via :set_items" : "") + ".\n");
    assert.equal(tab().dirty, false);
    assert.equal(tab().savedContent, "corrected");
  });
}

test("timeout, disconnect and game changes never acknowledge a save", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { tab, save, socket, sent, output } = open(t, "@@set");
  save();
  t.mock.timers.tick(20001);
  output("Property #12.items set.\n");
  assert.match(tab().mcpSaveStatus, /unconfirmed/);
  save();
  socket.propertySaves.cancel();
  assert.match(tab().mcpSaveStatus, /unconfirmed/);
  socket.domeGame = "other";
  assert.equal(save(), false);
  assert.equal(sent.length, 4);
  assert.equal(tab().dirty, true);
});

test("legacy games keep the existing property upload flow without the extension", t => {
  const { tab, save, sent } = open(t, "@@set", false);
  assert.equal(save(), true);
  assert.equal(tab().dirty, false);
  assert.deepEqual(sent, [["input", "@@set #12.items"], ["input", "draft\n."]]);
});
