import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import esbuild from "esbuild";
import { createPropertySaveTracker } from "../../src/client/features/terminal/property-save.js";
import setupDom from "../../test-support/setup-dom.js";

const aceStub = `
const ace = {
  config: {
    set() {},
    setModuleUrl() {}
  },
  require(name) {
    if (name === "ace/range") {
      return {
        Range: class {
          constructor(startRow, startColumn, endRow, endColumn) {
            this.start = { row: startRow, column: startColumn };
            this.end = { row: endRow, column: endColumn };
          }
        }
      };
    }
    return {
      CodeMirror: {
        Vim: {
          defineEx() {}
        }
      }
    };
  },
  edit(node) {
    const editor = createEditor(node);
    globalThis.__editorIdeAceEditors.push(editor);
    return editor;
  }
};

function createEditor(node) {
  let value = "";
  const handlers = {};
  const options = {};
  const session = {
    mode: "",
    useWrapMode: false,
    setMode(nextMode) {
      this.mode = nextMode;
    },
    setUseWrapMode(nextWrapMode) {
      this.useWrapMode = nextWrapMode;
    },
    setAnnotations(nextAnnotations) {
      this.annotations = nextAnnotations;
    },
    getLength() {
      return value.split("\\n").length;
    },
    getLine(row) {
      return value.split("\\n")[row] || "";
    },
    markers: [],
    removedMarkers: [],
    addMarker(range, className, type, inFront) {
      const id = this.markers.length + 1;
      this.markers.push({ id, range, className, type, inFront });
      return id;
    },
    removeMarker(id) {
      this.removedMarkers.push(id);
    }
  };

  return {
    node,
    handlers,
    options,
    session,
    keyboardHandler: "",
    destroyed: false,
    focused: false,
    gotoLineCalls: [],
    commands: { on() {} },
    scrollToLineCalls: [],
    resizeCalls: 0,
    renderer: {
      updateFull() {}
    },
    setTheme(theme) {
      this.theme = theme;
    },
    getSession() {
      return session;
    },
    setKeyboardHandler(handler) {
      this.keyboardHandler = handler;
    },
    setOption(key, optionValue) {
      options[key] = optionValue;
    },
    setValue(nextValue) {
      value = String(nextValue ?? "");
    },
    getValue() {
      return value;
    },
    setTestValue(nextValue) {
      value = String(nextValue ?? "");
      handlers.change?.();
    },
    on(eventName, handler) {
      handlers[eventName] = handler;
    },
    emitEditorEvent(eventName, event) {
      handlers[eventName]?.(event);
    },
    undo() {},
    getCursorPosition() {
      return { row: 0, column: 0 };
    },
    focus() {
      this.focused = true;
    },
    gotoLine(row, column, animate) {
      this.gotoLineCalls.push({ row, column, animate });
    },
    scrollToLine(row, center, animate, callback) {
      this.scrollToLineCalls.push({ row, center, animate, callback });
    },
    moveCursorTo() {},
    clearSelection() {},
    resize() {
      this.resizeCalls += 1;
    },
    destroy() {
      this.destroyed = true;
      handlers.destroy?.();
    }
  };
}

export default ace;
`;

async function buildEditorIdeBundle(t) {
  const tmpDir = await fs.mkdtemp(path.resolve(".editor-ide-test-"));
  const outfile = path.join(tmpDir, "EditorIDE.bundle.mjs");
  await esbuild.build({
    entryPoints: [path.resolve("src/client/features/editor/react/EditorIDE.jsx")],
    outfile,
    bundle: true,
    format: "esm",
    platform: "browser",
    external: ["react"],
    plugins: [
      {
        name: "editor-ide-test-stubs",
        setup(build) {
          build.onResolve({ filter: /^ace-builds\/src-noconflict\/ace\.js$/ }, () => ({
            path: "ace",
            namespace: "editor-ide-stub"
          }));
          build.onResolve({ filter: /^ace-builds\/src-noconflict\// }, () => ({
            path: "empty",
            namespace: "editor-ide-stub"
          }));
          build.onResolve({ filter: /(^|\/)(keybinding-vim|mode-moo|fonts)\.js$/ }, (args) => ({
            path: args.path.endsWith("fonts.js") ? "fonts" : "empty",
            namespace: "editor-ide-stub"
          }));
          build.onResolve({ filter: /(^|\/)editor-support\.js$/ }, () => ({
            path: "socket",
            namespace: "editor-ide-stub"
          }));
          build.onLoad({ filter: /.*/, namespace: "editor-ide-stub" }, (args) => {
            if (args.path === "ace") {
              return { contents: aceStub, loader: "js" };
            }
            if (args.path === "fonts") {
              return {
                contents: "export function getPreferredFont() { return \"standard\"; } export function getFontFamily() { return \"monospace\"; }",
                loader: "js"
              };
            }
            if (args.path === "socket") {
              return {
                contents: "export function getSocket() { return globalThis.__editorIdeSocket || null; }",
                loader: "js"
              };
            }
            return { contents: "", loader: "js" };
          });
        }
      }
    ]
  });
  t.after(async () => {
    await fs.rm(tmpDir, { force: true, recursive: true });
  });
  return `${pathToFileURL(outfile).href}?cache=${Date.now()}-${Math.random()}`;
}

function setupEditorDom(attributes = {}) {
  const dataAttrs = {
    "data-editor-theme": "tomorrow_night_blue",
    "data-local-save-node-max-lines": "200",
    "data-local-save-node-admin-max-lines": "800",
    "data-local-save-note-max-lines": "20",
    "data-ide-edit-open-parent": "false",
    "data-ide-vms-note-enabled": "false",
    "data-ide-object-browser-enabled": "true",
    "data-ide-property-browser-enabled": "true",
    "data-ide-hover-overlays-enabled": "true",
    "data-ide-reference-navigation-enabled": "true",
    "data-ide-scratch-enabled": "true",
    "data-editor-parser": "",
    "data-editor-parser-block-save": "false",
    ...attributes
  };
  const attrText = Object.entries(dataAttrs)
    .map(([key, value]) => `${key}="${value}"`)
    .join(" ");
  const dom = setupDom(null, `<!doctype html><html><body><div id="root" ${attrText}></div></body></html>`);
  dom.window.HTMLElement.prototype.attachEvent = () => {};
  dom.window.HTMLElement.prototype.detachEvent = () => {};
  return dom;
}

async function waitFor(assertion, { timeoutMs = 1500, intervalMs = 10 } = {}) {
  const startedAt = Date.now();
  let lastError;
  while (Date.now() - startedAt < timeoutMs) {
    try {
      await assertion();
      return;
    } catch (err) {
      lastError = err;
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  }
  throw lastError;
}

async function renderEditorIde(t, attributes = {}) {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.__editorIdeAceEditors = [];
  const emit = t.mock.fn();
  globalThis.__editorIdeSocket = { emit, domeBrowser: true, connected: true, timeout: () => ({ emit: (event, message) => emit(event, message) }) };
  const { window, cleanup } = setupEditorDom(attributes);
  window.opener = { postMessage() {} };
  const moduleUrl = await buildEditorIdeBundle(t);
  const { default: EditorIDE } = await import(moduleUrl);
  const rootElement = window.document.getElementById("root");
  const root = createRoot(rootElement);

  await act(async () => {
    root.render(React.createElement(EditorIDE));
  });

  t.after(async () => {
    await act(async () => {
      root.unmount();
    });
    delete globalThis.__editorIdeAceEditors;
    delete globalThis.__editorIdeSocket;
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
    cleanup();
  });

  return { window, rootElement, emit };
}

async function postIdeMessage(window, data) {
  await act(async () => {
    window.dispatchEvent(new window.MessageEvent("message", { data, source: window.opener, origin: window.location.origin }));
  });
}

async function click(window, element) {
  assert.ok(element, "Expected element to click");
  await act(async () => {
    element.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
}

async function keydown(window, key, options = {}) {
  await act(async () => {
    window.dispatchEvent(new window.KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
      ...options
    }));
  });
}

function getTabs(window) {
  return Array.from(window.document.querySelectorAll("[role='tab']")).map((tab) => tab.getAttribute("title"));
}

function getButtonByText(window, text) {
  return Array.from(window.document.querySelectorAll("button")).find((button) =>
    button.textContent.trim() === text
  );
}

async function openTab(window, editor) {
  await postIdeMessage(window, { type: "ide-open-tab", editor });
  await waitFor(() => {
    assert.ok(globalThis.__editorIdeAceEditors.length > 0);
    assert.ok(getTabs(window).includes(editor.editorName));
  });
}

test("EditorIDE submits targetless MOO mail from Save and the save shortcut", async (t) => {
  const { window, emit } = await renderEditorIde(t);
  const draft = "To: *Admin\nSubject: Test\n\nMessage body";
  await openTab(window, { editorName: "MOOMail(Test)", uploadCommand: "@@sendmail", buffer: draft });
  assert.equal(emit.mock.callCount(), 0);
  await click(window, getButtonByText(window, "Save"));
  assert.deepEqual(emit.mock.calls.map((call) => call.arguments), [
    ["input", "@@sendmail"], ["input", `${draft}\n.`]
  ]);

  const revisedDraft = `${draft}\nFollow-up`;
  await act(async () => globalThis.__editorIdeAceEditors[0].setTestValue(revisedDraft));
  await keydown(window, "s", { ctrlKey: true });
  assert.deepEqual(emit.mock.calls.slice(2).map((call) => call.arguments), [
    ["input", "@@sendmail"], ["input", `${revisedDraft}\n.`]
  ]);
});

test("EditorIDE keeps tabs without an upload command read-only for saves", async (t) => {
  const { window, emit } = await renderEditorIde(t);
  await openTab(window, { editorName: "Read-only", uploadCommand: "none", buffer: "View only" });
  assert.equal(getButtonByText(window, "Save"), undefined);
  await keydown(window, "s", { ctrlKey: true });
  assert.equal(emit.mock.callCount(), 0);
});

test("selection scratchpads start unsaved, preserve two selections, warn on immediate close and write only on Save", async (t) => {
  const { window, emit } = await renderEditorIde(t);
  window.opener = { postMessage() {} };
  const first = "\n@quit\n#123:look\n;selected_text()\n.\n";
  await postIdeMessage(window, { type: "ide-open-tab", editor: { contextScratch: true, buffer: first } });
  assert.deepEqual(getTabs(window), ["Temporary Scratch Pad"]);
  assert.equal(globalThis.__editorIdeAceEditors[0].getValue(), first);
  assert.match(window.document.body.textContent, /Unsaved/);
  const firstEditor = globalThis.__editorIdeAceEditors[0];
  await act(async () => {
    firstEditor.emitEditorEvent("mousemove", { getDocumentPosition: () => ({ row: 2, column: 3 }), domEvent: { clientX: 20, clientY: 20 } });
    firstEditor.setTestValue("changed");
    firstEditor.setTestValue(first);
  });
  assert.match(window.document.body.textContent, /Unsaved/, "undoing to the prefill is still unsaved");
  assert.equal(emit.mock.callCount(), 0);
  const confirm = t.mock.method(window, "confirm", () => false);
  await click(window, getButtonByText(window, "Close"));
  assert.equal(confirm.mock.callCount(), 1);
  assert.equal(getTabs(window).length, 1);
  const unload = new window.Event("beforeunload", { cancelable: true });
  window.dispatchEvent(unload);
  assert.equal(unload.defaultPrevented, true);
  await postIdeMessage(window, { type: "ide-open-tab", editor: { contextScratch: true, buffer: "second selection" } });
  assert.equal(getTabs(window).length, 2);
  assert.equal(globalThis.__editorIdeAceEditors[0].getValue(), first);
  assert.equal(globalThis.__editorIdeAceEditors[1].getValue(), "second selection");
  assert.equal(emit.mock.callCount(), 0);
  await click(window, getButtonByText(window, "Save"));
  assert.deepEqual(emit.mock.calls.map((call) => call.arguments), [["input", "@scratch Temporary Scratch Pad"], ["input", "second selection\n."]]);
  const tabs = window.document.querySelectorAll("[role=tab]");
  assert.match(tabs[0].textContent, /\*/);
  assert.doesNotMatch(tabs[1].textContent, /\*/);
});

test("selection scratchpad respects existing scratch eligibility", async (t) => {
  const { window, emit } = await renderEditorIde(t, { "data-ide-scratch-enabled": "false" });
  window.opener = { postMessage() {} };
  await postIdeMessage(window, { type: "ide-open-tab", editor: { contextScratch: true, buffer: "not uploaded" } });
  assert.equal(getTabs(window).length, 0);
  assert.equal(emit.mock.callCount(), 0);
});

test("EditorIDE displays property rejection and waits for a successful retry", async t => {
  const { window } = await renderEditorIde(t);
  const propertySaves = createPropertySaveTracker();
  t.after(() => propertySaves.cancel());
  Object.assign(globalThis.__editorIdeSocket, { propertySaves, domeGame: "game" });
  await openTab(window, {
    editorName: "Inventory", uploadCommand: "@@set #12.items", buffer: "{}", propertyGame: "game"
  });
  const editor = globalThis.__editorIdeAceEditors[0];
  await act(async () => editor.setTestValue("{1,}"));
  await click(window, getButtonByText(window, "Save"));
  assert.match(window.document.body.textContent, /Waiting for the game/);
  await act(async () => propertySaves.observe("[Type lines of input; ...]\nProperty unchanged. Expected a value.\n"));
  assert.match(window.document.body.textContent, /Expected a value/);
  assert.match(window.document.body.textContent, /Unsaved/);
  await act(async () => editor.setTestValue("{1}"));
  await click(window, getButtonByText(window, "Save"));
  await act(async () => propertySaves.observe("[Type lines of input; ...]\nProperty #12.items set.\n"));
  assert.doesNotMatch(window.document.body.textContent, /Unsaved|Waiting for the game/);
  assert.match(window.document.body.textContent, /Saved/);
});

test("EditorIDE pins browser tabs and saves an editable program tab", async (t) => {
  const { window, emit } = await renderEditorIde(t);

  await openTab(window, {
    editorName: "Look",
    uploadCommand: "@program #12:look",
    buffer: "initial"
  });

  assert.deepEqual(getTabs(window), ["Object Browser", "Look"]);
  assert.match(window.document.body.textContent, /Saved/);

  await click(window, getButtonByText(window, "Save"));

  assert.deepEqual(emit.mock.calls.map((call) => call.arguments), [
    ["input", "@program #12:look"],
    ["input", "initial\n."]
  ]);
});

test("EditorIDE blocks program save and flashes first parser error when configured", async (t) => {
  const previousWorker = globalThis.Worker;
  const workers = [];
  class WorkerStub {
    constructor(url, options) {
      this.url = url;
      this.options = options;
      this.handlers = {};
      this.messages = [];
      workers.push(this);
    }
    addEventListener(eventName, handler) {
      this.handlers[eventName] = handler;
    }
    postMessage(message) {
      this.messages.push(message);
    }
    terminate() {
      this.terminated = true;
    }
  }
  globalThis.Worker = WorkerStub;
  t.after(() => {
    if (previousWorker === undefined) {
      delete globalThis.Worker;
    } else {
      globalThis.Worker = previousWorker;
    }
  });
  const { window, emit } = await renderEditorIde(t, {
    "data-editor-parser": "moo",
    "data-editor-parser-block-save": "true",
    "data-ide-object-browser-enabled": "false",
    "data-ide-property-browser-enabled": "false"
  });

  await openTab(window, {
    editorName: "Look",
    uploadCommand: "@program #12:look",
    buffer: "return 1;\nreturn 3 4;"
  });
  await waitFor(() => assert.equal(workers[0]?.messages.length, 1));
  workers[0].handlers.message({
    data: {
      id: 1,
      annotations: [{ row: 1, column: 9, text: "MOO syntax error", type: "error" }]
    }
  });

  await openTab(window, {
    editorName: "Other",
    uploadCommand: "@program #12:other",
    buffer: "return 2;"
  });
  await click(window, window.document.querySelector("[role='tab'][title='Look']"));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const save = () => click(window, getButtonByText(window, "Save"));
  await save();

  const editor = globalThis.__editorIdeAceEditors[0];
  assert.deepEqual(emit.mock.calls, []);
  assert.equal(editor.focused, true);
  assert.deepEqual(editor.gotoLineCalls[0], { row: 2, column: 9, animate: true });
  assert.deepEqual(editor.scrollToLineCalls[0], { row: 1, center: true, animate: true, callback: null });
  assert.equal(editor.session.markers[0].className, "moo-parser-blocked-save-line");
  assert.equal(editor.session.markers[0].type, "fullLine");
  assert.equal(editor.session.markers[0].inFront, true);
  assert.deepEqual(editor.session.markers[0].range.start, { row: 1, column: 0 });
  assert.equal(editor.session.markers[0].range.end.row, 1);

  t.mock.timers.tick(1000);
  await save();
  assert.deepEqual(editor.session.removedMarkers, [1]);
  t.mock.timers.tick(400);
  assert.deepEqual(editor.session.removedMarkers, [1], "the first timer must leave the replacement marker alone");
  t.mock.timers.tick(1000);
  assert.deepEqual(editor.session.removedMarkers, [1, 2]);

  await save();
  await click(window, window.document.querySelector("button[aria-label='Close Look']"));
  assert.deepEqual(getTabs(window), ["Other"]);
  assert.equal(editor.destroyed, true);
  assert.equal(workers[0].terminated, true);
  assert.equal(workers[1].terminated, undefined);
  assert.deepEqual(editor.session.removedMarkers, [1, 2, 3]);
  t.mock.timers.tick(1400);
  assert.deepEqual(editor.session.removedMarkers, [1, 2, 3]);
  assert.deepEqual(emit.mock.calls, []);
});

test("EditorIDE applies MOO mode when configured", async (t) => {
  const rendered = await renderEditorIde(t, { "data-editor-parser": "MOO" });
  await openTab(rendered.window, {
    editorName: "Look",
    uploadCommand: "@program #12:look",
    buffer: "initial"
  });
  assert.equal(globalThis.__editorIdeAceEditors[0].session.mode, "ace/mode/moo");
  assert.equal(globalThis.__editorIdeAceEditors[0].options.tabSize, 2);
});

test("EditorIDE falls back to text mode for unsupported parser values", async (t) => {
  const rendered = await renderEditorIde(t, { "data-editor-parser": "python" });
  await openTab(rendered.window, {
    editorName: "Look",
    uploadCommand: "@program #12:look",
    buffer: "initial"
  });
  assert.equal(globalThis.__editorIdeAceEditors[0].session.mode, "ace/mode/text");
});

test("EditorIDE lets the user keep or replace the contents of a duplicate tab", async (t) => {
  const { window, emit } = await renderEditorIde(t);
  const confirm = t.mock.method(window, "confirm", () => false);

  await openTab(window, {
    editorName: "Look",
    uploadCommand: "@program #12:look",
    buffer: "initial"
  });
  const [original] = globalThis.__editorIdeAceEditors;
  await act(async () => original.setTestValue("unsaved draft"));
  const reopen = () => openTab(window, {
    editorName: "Look",
    uploadCommand: "@program #12:look",
    buffer: "replacement"
  });
  await reopen();

  assert.deepEqual(getTabs(window), ["Object Browser", "Look"]);
  assert.equal(original.getValue(), "unsaved draft");
  assert.match(confirm.mock.calls[0].arguments[0], /already open.*\nUnsaved changes/);
  assert.deepEqual(emit.mock.calls.at(-1).arguments, [
    "input",
    "@@editor-message There was already a tab with that information open so we have switched the view to that. We did not update the contents."
  ]);

  confirm.mock.mockImplementation(() => true);
  await reopen();
  assert.deepEqual(getTabs(window), ["Object Browser", "Look"]);
  assert.equal(original.destroyed, true);
  assert.equal(globalThis.__editorIdeAceEditors.at(-1).getValue(), "replacement");
  assert.equal(emit.mock.callCount(), 1);
});

test("EditorIDE pins the property browser before editable property tabs", async (t) => {
  const { window } = await renderEditorIde(t);

  await openTab(window, {
    editorName: "Name",
    uploadCommand: "@edit #12.name",
    buffer: "old name"
  });

  assert.deepEqual(getTabs(window), ["Property Browser", "Name"]);
  assert.doesNotMatch(window.document.querySelector("[role='tab']").textContent, /Saved|Unsaved/);
});

test("EditorIDE does not pin browser tabs when browser features are disabled", async (t) => {
  const { window } = await renderEditorIde(t, {
    "data-ide-object-browser-enabled": "false",
    "data-ide-property-browser-enabled": "false"
  });

  await openTab(window, {
    editorName: "Look",
    uploadCommand: "@program #12:look",
    buffer: "initial"
  });
  assert.deepEqual(getTabs(window), ["Look"]);

  await openTab(window, {
    editorName: "Name",
    uploadCommand: "@edit #12.name",
    buffer: "old name"
  });
  assert.deepEqual(getTabs(window), ["Look", "Name"]);
});

test("EditorIDE detaches a closed plain editor's hover listener without disturbing the active editor", async (t) => {
  const { window, emit } = await renderEditorIde(t, {
    "data-ide-object-browser-enabled": "false",
    "data-ide-property-browser-enabled": "false"
  });
  const property = { editorName: "Name", uploadCommand: "@edit #12.name", buffer: "old name" };
  await openTab(window, property);
  const [plain] = globalThis.__editorIdeAceEditors;
  assert.equal(plain.session.mode, "ace/mode/text");
  const detach = t.mock.method(plain.node, "removeEventListener");

  await openTab(window, {
    editorName: "Look", uploadCommand: "@program #12:look", buffer: "return this:foo();"
  });
  const [, activeEditor] = globalThis.__editorIdeAceEditors;
  const hover = () => act(async () => {
    activeEditor.emitEditorEvent("mousemove", {
      getDocumentPosition: () => ({ row: 0, column: 13 }),
      domEvent: { clientX: 10, clientY: 20 }
    });
  });
  const overlay = () => window.document.querySelector(".sdwc-hover-overlay");
  await hover();
  assert.ok(overlay());
  await click(window, window.document.querySelector("button[aria-label='Close Name']"));
  assert.equal(plain.destroyed, true);
  assert.equal(activeEditor.destroyed, false);
  assert.ok(!plain.node.isConnected);
  assert.equal(detach.mock.calls.filter(({ arguments: [type] }) => type === "mouseleave").length, 1);
  assert.ok(overlay());
  await hover();
  assert.deepEqual(emit.mock.calls.map(({ arguments: args }) => args), [
    ["input", "#$# SDWC%%VERB-OVERLAY%%#12%%foo"]
  ]);
  await openTab(window, { ...property, buffer: "new name" });
  const [, , reopened] = globalThis.__editorIdeAceEditors;
  assert.notEqual(reopened.node, plain.node);
  assert.equal(reopened.getValue(), "new name");
  assert.equal(activeEditor.getValue(), "return this:foo();");
  assert.equal(overlay(), null);
});

test("EditorIDE closes browser panels without destroying editable documents", async (t) => {
  const { window, emit } = await renderEditorIde(t);

  await openTab(window, {
    editorName: "Look",
    uploadCommand: "@program #12:look",
    buffer: "initial"
  });
  await click(window, window.document.querySelector("button[aria-label='Close Object Browser']"));

  assert.deepEqual(getTabs(window), ["Look"]);
  assert.equal(globalThis.__editorIdeAceEditors[0].destroyed, false);

  await click(window, getButtonByText(window, "Save"));

  assert.deepEqual(emit.mock.calls.slice(-2).map((call) => call.arguments), [
    ["input", "@program #12:look"],
    ["input", "initial\n."]
  ]);
});

test("EditorIDE closes the window when only browser panels remain", async (t) => {
  const { window } = await renderEditorIde(t);
  let closeCalls = 0;
  window.close = () => {
    closeCalls += 1;
  };

  await openTab(window, {
    editorName: "Look",
    uploadCommand: "@program #12:look",
    buffer: "initial"
  });
  await click(window, getButtonByText(window, "Close"));

  await waitFor(() => {
    assert.equal(closeCalls, 1);
  });
});

test("EditorIDE does not close the window while editable tabs remain", async (t) => {
  const { window } = await renderEditorIde(t);
  let closeCalls = 0;
  window.close = () => {
    closeCalls += 1;
  };

  await openTab(window, {
    editorName: "Look",
    uploadCommand: "@program #12:look",
    buffer: "initial"
  });
  await openTab(window, {
    editorName: "Tell",
    uploadCommand: "@program #12:tell",
    buffer: "second"
  });
  await click(window, getButtonByText(window, "Close"));

  assert.equal(closeCalls, 0);
  assert.deepEqual(getTabs(window), ["Object Browser", "Look"]);
});

test("EditorIDE prompts for VMS notes before saving program tabs when enabled", async (t) => {
  const { window, emit } = await renderEditorIde(t, { "data-ide-vms-note-enabled": "true" });

  await openTab(window, {
    editorName: "Look",
    uploadCommand: "@program #12:look",
    buffer: "initial"
  });
  await click(window, getButtonByText(window, "Save"));

  assert.equal(emit.mock.calls.length, 0);
  assert.match(window.document.body.textContent, /VMS Save Note/);

  const input = window.document.querySelector("input[aria-label='VMS note prompt input']");
  await act(async () => {
    const propsKey = Object.keys(input).find((key) => key.startsWith("__reactProps$"));
    input[propsKey].onChange({ target: { value: "changed look behavior" } });
  });
  await click(window, getButtonByText(window, "Submit"));

  assert.deepEqual(emit.mock.calls.map((call) => call.arguments), [
    ["input", "@program #12:look"],
    ["input", "initial\n."],
    ["input", "changed look behavior"]
  ]);
});

test("Simple Edit only sends on explicit Save and leaves the draft unconfirmed", async (t) => {
  const { window, emit } = await renderEditorIde(t, { "data-ide-vms-note-enabled": "true" });
  window.opener = window;
  const send = t.mock.fn();
  Object.assign(globalThis.__editorIdeSocket, { domeGame: "fixture-game", connected: true, timeout: () => ({ emit: send }) });
  await openTab(window, {
    name: "mcp:fixture",
    editorName: "Fixture verb",
    buffer: "return 41;",
    mcpEdit: { game: "fixture-game", id: "fixture", type: "moo-code" }
  });
  const [editor] = globalThis.__editorIdeAceEditors;
  assert.equal(editor.session.mode, "ace/mode/moo");
  await act(async () => editor.setTestValue("return );"));
  assert.equal(send.mock.callCount(), 0);

  await click(window, getButtonByText(window, "Save"));
  const [event, id, body, acknowledge] = send.mock.calls[0].arguments;
  assert.deepEqual([event, id, body], ["mcp-save", "fixture", "return );"]);
  const status = window.document.querySelector("[role=status]");
  assert.equal(status.textContent, "Sending to game…");
  assert.equal(status.previousElementSibling.textContent, "Normal Editing | Fixture verb");
  await act(async () => acknowledge(null, "sent"));
  assert.equal(status.textContent, "Sent to game. Check game output for the result.");
  assert.match(window.document.body.textContent, /Unsaved/);
  assert.equal(emit.mock.callCount(), 0);
  assert.doesNotMatch(window.document.body.textContent, /VMS Save Note/);

  globalThis.__editorIdeSocket.connected = false;
  await click(window, getButtonByText(window, "Save"));
  assert.match(window.document.querySelector("[role=status]").textContent, /Edit session unavailable/);
  assert.equal(editor.getValue(), "return );");
  assert.equal(send.mock.callCount(), 1);
});

test("the verb pilot reuses the VMS shortcut and only marks the submitted revision clean", async (t) => {
  const { window, emit } = await renderEditorIde(t, {
    "data-editor-parser": "moo",
    "data-ide-vms-note-enabled": "true"
  });
  window.opener = window;
  const send = t.mock.fn();
  Object.assign(globalThis.__editorIdeSocket, { domeGame: "fixture-game", connected: true, timeout: () => ({ emit: send }) });
  await openTab(window, {
    name: "mcp:pilot",
    editorName: "Pilot verb",
    buffer: "return 41;",
    mcpEdit: { game: "fixture-game", id: "pilot", type: "moo-code", target: "#12:probe any none none" }
  });
  const [editor] = globalThis.__editorIdeAceEditors;
  await act(async () => editor.setTestValue("return 42;"));
  await keydown(window, "s", { ctrlKey: true });
  const input = window.document.querySelector("input[aria-label='VMS note prompt input']");
  assert.ok(input);
  await act(async () => {
    const propsKey = Object.keys(input).find(key => key.startsWith("__reactProps$"));
    input[propsKey].onChange({ target: { value: "Update pilot fixture." } });
  });
  assert.equal(send.mock.callCount(), 0);
  await click(window, getButtonByText(window, "Submit"));
  const [event, id, body, note, acknowledge] = send.mock.calls[0].arguments;
  assert.deepEqual([event, id, body, note], ["mcp-save", "pilot", "return 42;", "Update pilot fixture."]);
  await act(async () => editor.setTestValue("return 43;"));
  await act(async () => acknowledge(null, "saved"));
  assert.match(window.document.body.textContent, /Unsaved/);
  assert.equal(editor.getValue(), "return 43;");
  await act(async () => editor.setTestValue("return 42;"));
  assert.match(window.document.body.textContent, /Saved/);
  assert.equal(emit.mock.callCount(), 0);
});

test("reopening an MCP verb refreshes its save reference and keeps the existing draft", async (t) => {
  const { window } = await renderEditorIde(t);
  const confirm = t.mock.method(window, "confirm", () => false);
  window.opener = window;
  const sendFirst = t.mock.fn();
  const sendSecond = t.mock.fn();
  globalThis.__editorIdeSocket = { domeGame: "fixture-game", connected: true, timeout: () => ({ emit: sendFirst }) };
  const openVerb = (id, buffer) => openTab(window, {
    name: "mcp:game:verb",
    editorName: "Reconnect fixture",
    buffer,
    mcpEdit: { game: "fixture-game", id, type: "moo-code", target: "#12:probe this none this" }
  });
  await openVerb("old-connection", "return 41;");
  const [editor] = globalThis.__editorIdeAceEditors;
  await act(async () => editor.setTestValue("return 42;"));
  await click(window, getButtonByText(window, "Save"));
  const input = window.document.querySelector("input[aria-label='VMS note prompt input']");
  await act(async () => {
    const propsKey = Object.keys(input).find(key => key.startsWith("__reactProps$"));
    input[propsKey].onChange({ target: { value: "Verify the reconnect draft." } });
  });
  await click(window, getButtonByText(window, "Submit"));
  const [event, oldReference, draft, note, acknowledgeOld] = sendFirst.mock.calls[0].arguments;
  assert.deepEqual([event, oldReference, draft, note], ["mcp-save", "old-connection", "return 42;", "Verify the reconnect draft."]);

  globalThis.__editorIdeSocket = { domeGame: "fixture-game", connected: true, timeout: () => ({ emit: sendSecond }) };
  await openVerb("new-connection", "return 41;");
  assert.deepEqual(getTabs(window), ["Object Browser", "Reconnect fixture"]);
  assert.deepEqual(globalThis.__editorIdeAceEditors, [editor]);
  assert.equal(editor.getValue(), "return 42;");
  await act(async () => acknowledgeOld(null, "saved"));
  assert.match(window.document.body.textContent, /Unsaved/);

  await click(window, getButtonByText(window, "Save"));
  const [, newReference, newDraft, newNote, acknowledgeNew] = sendSecond.mock.calls[0].arguments;
  assert.deepEqual([newReference, newDraft, newNote], ["new-connection", "return 42;", note]);
  await act(async () => acknowledgeNew(null, "saved"));
  assert.match(window.document.body.textContent, /Saved/);

  confirm.mock.mockImplementation(() => true);
  await openVerb("clean-refresh", "return 50;");
  const replacement = globalThis.__editorIdeAceEditors.at(-1);
  assert.equal(editor.destroyed, true);
  assert.equal(replacement.getValue(), "return 50;");
  assert.match(window.document.body.textContent, /Saved/);
  confirm.mock.mockImplementation(() => false);
  await act(async () => replacement.setTestValue("return 43;"));
  await openVerb("changed-source", "return 44;");
  assert.equal(replacement.getValue(), "return 43;");
  assert.match(window.document.querySelector("[role=status]").textContent, /game's copy changed/);
  await click(window, getButtonByText(window, "Save"));
  const replacementNote = window.document.querySelector("input[aria-label='VMS note prompt input']");
  await act(async () => {
    const propsKey = Object.keys(replacementNote).find(key => key.startsWith("__reactProps$"));
    replacementNote[propsKey].onChange({ target: { value: "Verify the new game baseline." } });
  });
  await click(window, getButtonByText(window, "Submit"));
  assert.match(confirm.mock.calls.at(-1).arguments[0], /Save this draft over the newer version/);
  assert.equal(sendSecond.mock.callCount(), 1);
});

test("the IDE renews an expired save once and leaves an uncertain save alone", async (t) => {
  const { window } = await renderEditorIde(t);
  const first = t.mock.fn();
  const next = t.mock.fn();
  const originalSocket = { domeGame: "fixture-game", connected: true, timeout: () => ({ emit: first }) };
  const currentSocket = { domeGame: "fixture-game", connected: true, timeout: () => ({ emit: next }) };
  globalThis.__editorIdeSocket = originalSocket;
  window.opener = { getDomeIdeSocket: () => currentSocket };
  await openTab(window, {
    editorName: "Renewal fixture",
    buffer: "return 41;",
    mcpEdit: { game: "fixture-game", id: "fixture", type: "moo-code", target: "#12:probe this none this", ticket: "signed-ticket" }
  });
  const [editor] = globalThis.__editorIdeAceEditors;
  await act(async () => editor.setTestValue("return 42;"));
  await click(window, getButtonByText(window, "Save"));
  const input = window.document.querySelector("input[aria-label='VMS note prompt input']");
  await act(async () => {
    const propsKey = Object.keys(input).find(key => key.startsWith("__reactProps$"));
    input[propsKey].onChange({ target: { value: "Use a fresh reference." } });
  });
  await click(window, getButtonByText(window, "Submit"));
  assert.equal(first.mock.calls[0].arguments[0], "mcp-save");
  assert.equal(next.mock.callCount(), 0);
  await act(async () => first.mock.calls[0].arguments.at(-1)(new Error("timed out")));
  assert.equal(next.mock.callCount(), 0);

  await click(window, getButtonByText(window, "Save"));
  await act(async () => first.mock.calls[1].arguments.at(-1)(null, "expired"));
  assert.deepEqual(next.mock.calls[0].arguments.slice(0, -1), ["mcp-renew", "fixture", "signed-ticket"]);
  await act(async () => next.mock.calls[0].arguments.at(-1)(null, "renewed"));
  assert.deepEqual(next.mock.calls[1].arguments.slice(0, -1), ["mcp-save", "fixture", "return 42;", "Use a fresh reference."]);
  await act(async () => next.mock.calls[1].arguments.at(-1)(null, "unavailable"));
  assert.equal(next.mock.callCount(), 2);
  // A game switch while the renewal is in flight must also cancel the retry.
  await click(window, getButtonByText(window, "Save"));
  await act(async () => first.mock.calls.at(-1).arguments.at(-1)(null, "expired"));
  assert.equal(next.mock.calls.at(-1).arguments[0], "mcp-renew");
  const beforeSwitch = next.mock.callCount();
  currentSocket.domeGame = "different-game";
  await act(async () => next.mock.calls.at(-1).arguments.at(-1)(null, "renewed"));
  assert.equal(next.mock.callCount(), beforeSwitch);
  const originalAttempts = first.mock.callCount();
  await click(window, getButtonByText(window, "Save"));
  assert.equal(first.mock.callCount(), originalAttempts);
  assert.equal(next.mock.callCount(), beforeSwitch);
  assert.equal(editor.getValue(), "return 42;");
  assert.match(window.document.body.textContent, /Unsaved/);
});

test("EditorIDE toolbar switches between horizontal and vertical tabs", async (t) => {
  const { window } = await renderEditorIde(t);
  const horizontal = window.document.querySelector("button[aria-label='Horizontal tabs (top)']");
  const vertical = window.document.querySelector("button[aria-label='Vertical tabs (left)']");
  await click(window, vertical);
  assert.deepEqual([horizontal.getAttribute("aria-pressed"), vertical.getAttribute("aria-pressed")], ["false", "true"]);
  await click(window, horizontal);
  assert.deepEqual([horizontal.getAttribute("aria-pressed"), vertical.getAttribute("aria-pressed")], ["true", "false"]);
});

test("EditorIDE hides scratch actions when scratch support is disabled", async (t) => {
  const { window } = await renderEditorIde(t, { "data-ide-scratch-enabled": "false" });

  assert.equal(getButtonByText(window, "Add Scratch"), undefined);
  assert.equal(getButtonByText(window, "View Scratch"), undefined);
});

test("EditorIDE keeps an empty VMS note field visible until blur", async (t) => {
  const { window } = await renderEditorIde(t, { "data-ide-vms-note-enabled": "true" });

  await openTab(window, {
    editorName: "Look",
    uploadCommand: "@program #12:look",
    buffer: "initial"
  });
  await click(window, getButtonByText(window, "Save"));

  const promptInput = window.document.querySelector("input[aria-label='VMS note prompt input']");
  await act(async () => {
    const propsKey = Object.keys(promptInput).find((key) => key.startsWith("__reactProps$"));
    promptInput[propsKey].onChange({ target: { value: "changed look behavior" } });
  });
  await click(window, getButtonByText(window, "Submit"));

  const noteInput = window.document.querySelector("input[aria-label='VMS note']");
  assert.ok(noteInput);
  await act(async () => {
    const propsKey = Object.keys(noteInput).find((key) => key.startsWith("__reactProps$"));
    noteInput[propsKey].onFocus();
    noteInput[propsKey].onChange({ target: { value: "" } });
  });

  const emptyNoteInput = window.document.querySelector("input[aria-label='VMS note']");
  assert.ok(emptyNoteInput);
  await act(async () => {
    const propsKey = Object.keys(emptyNoteInput).find((key) => key.startsWith("__reactProps$"));
    emptyNoteInput[propsKey].onBlur();
  });

  assert.equal(window.document.querySelector("input[aria-label='VMS note']"), null);
});

test("EditorIDE keyboard shortcuts preserve current editor behavior", async (t) => {
  const { window, emit } = await renderEditorIde(t, { "data-editor-parser": "moo" });

  await openTab(window, {
    editorName: "Look",
    uploadCommand: "@program #12:look",
    buffer: "initial"
  });
  const editor = globalThis.__editorIdeAceEditors[0];
  assert.equal(editor.options.tabSize, 2);
  assert.equal(editor.options.useSoftTabs, true);

  await keydown(window, "1", { ctrlKey: true });
  assert.equal(editor.keyboardHandler, "ace/keyboard/vim");

  await keydown(window, "0", { ctrlKey: true });
  assert.equal(editor.keyboardHandler, "");

  await keydown(window, "L", { ctrlKey: true, shiftKey: true });
  assert.equal(editor.session.useWrapMode, true);

  await keydown(window, "s", { ctrlKey: true });
  assert.deepEqual(emit.mock.calls.slice(-2).map((call) => call.arguments), [
    ["input", "@program #12:look"],
    ["input", "initial\n."]
  ]);
});

test("EditorIDE renders shortcut overlay when bundled with the production JSX runtime", async (t) => {
  const { window } = await renderEditorIde(t);

  await keydown(window, "/", { ctrlKey: true });

  assert.match(window.document.body.textContent, /Editor Shortcuts/);
  assert.match(window.document.body.textContent, /Save tab/);
  assert.match(window.document.body.textContent, /Edit Verb \/ Prop/);
});

test("EditorIDE defaults to dark mode without a saved preference", async (t) => {
  const { window } = await renderEditorIde(t);

  assert.equal(window.document.documentElement.classList.contains("dark"), true);
});

test("EditorIDE hides reference navigation shortcut when disabled", async (t) => {
  const { window } = await renderEditorIde(t, {
    "data-ide-reference-navigation-enabled": "false"
  });

  await keydown(window, "/", { ctrlKey: true });

  assert.match(window.document.body.textContent, /Editor Shortcuts/);
  assert.match(window.document.body.textContent, /Save tab/);
  assert.doesNotMatch(window.document.body.textContent, /Edit Verb \/ Prop/);
  assert.doesNotMatch(window.document.body.textContent, /Ctrl Click ref/);
});

test("EditorIDE hover overlays request and reuse cached SDWC payloads", async (t) => {
  const { window, emit } = await renderEditorIde(t);

  await openTab(window, {
    editorName: "Look",
    uploadCommand: "@program #12:look",
    buffer: "return this:foo();\n$tools.label;"
  });
  const editor = globalThis.__editorIdeAceEditors[0];

  await act(async () => {
    editor.emitEditorEvent("mousemove", {
      getDocumentPosition: () => ({ row: 0, column: 13 }),
      domEvent: { clientX: 10, clientY: 20 }
    });
  });

  assert.deepEqual(emit.mock.calls.at(-1).arguments, [
    "input",
    "#$# SDWC%%VERB-OVERLAY%%#12%%foo"
  ]);
  const position = () => {
    const { left, top } = window.document.querySelector(".sdwc-hover-overlay").style;
    return [left, top];
  };
  assert.deepEqual(position(), ["22px", "32px"]);

  await postIdeMessage(window, {
    type: "ide-verb-overlay",
    objectId: "#12",
    verbName: "foo",
    payload: {
      object: "#12",
      verb: "foo",
      value: ["line one", "line two"]
    }
  });
  await act(async () => {
    editor.node.dispatchEvent(new window.MouseEvent("mouseleave"));
  });
  assert.equal(window.document.querySelector(".sdwc-hover-overlay"), null);

  await act(async () => {
    editor.emitEditorEvent("mousemove", {
      getDocumentPosition: () => ({ row: 0, column: 13 }),
      domEvent: { clientX: 30, clientY: 40 }
    });
  });

  const overlayRequests = emit.mock.calls.filter((call) =>
    String(call.arguments[1]).includes("SDWC%%VERB-OVERLAY")
  );
  assert.equal(overlayRequests.length, 1);
  assert.match(window.document.body.textContent, /line one\s+line two/);
  assert.deepEqual(position(), ["42px", "52px"]);

  await act(async () => {
    editor.emitEditorEvent("mousemove", {
      getDocumentPosition: () => ({ row: 1, column: 8 }),
      domEvent: { clientX: 0, clientY: 0 }
    });
  });
  assert.deepEqual(emit.mock.calls.at(-1).arguments, ["input", "#$# SDWC%%PROP-OVERLAY%%$tools%%label"]);
  assert.deepEqual(position(), ["12px", "12px"]);
});

test("EditorIDE does not request hover overlays when disabled", async (t) => {
  const { window, emit } = await renderEditorIde(t, {
    "data-ide-hover-overlays-enabled": "false"
  });

  await openTab(window, {
    editorName: "Look",
    uploadCommand: "@program #12:look",
    buffer: "return this:foo();"
  });
  const editor = globalThis.__editorIdeAceEditors[0];

  await act(async () => {
    editor.emitEditorEvent("mousemove", {
      getDocumentPosition: () => ({ row: 0, column: 13 }),
      domEvent: { clientX: 10, clientY: 20 }
    });
  });

  assert.equal(emit.mock.calls.length, 0);
  assert.equal(window.document.querySelector(".sdwc-hover-overlay"), null);
});

test("EditorIDE Ctrl/Cmd-click reference navigation emits edit commands by default", async (t) => {
  const { window, emit } = await renderEditorIde(t);

  await openTab(window, {
    editorName: "Look",
    uploadCommand: "@program #12:look",
    buffer: "return this:foo();"
  });
  await act(async () => {
    globalThis.__editorIdeAceEditors[0].emitEditorEvent("click", {
      getDocumentPosition: () => ({ row: 0, column: 13 }),
      domEvent: {
        ctrlKey: true,
        preventDefault() {},
        stopPropagation() {}
      }
    });
  });
  assert.deepEqual(emit.mock.calls.at(-1).arguments, ["input", "@edit #12:foo"]);
});

test("EditorIDE disables Ctrl/Cmd-click reference navigation when configured", async (t) => {
  const { window, emit } = await renderEditorIde(t, {
    "data-ide-reference-navigation-enabled": "false"
  });

  await openTab(window, {
    editorName: "Look",
    uploadCommand: "@program #12:look",
    buffer: "return this:foo();"
  });
  await act(async () => {
    globalThis.__editorIdeAceEditors.at(-1).emitEditorEvent("click", {
      getDocumentPosition: () => ({ row: 0, column: 13 }),
      domEvent: {
        ctrlKey: true,
        preventDefault() {},
        stopPropagation() {}
      }
    });
  });
  assert.equal(emit.mock.calls.length, 0);
});

test("browser requests surface list and hover failures and disable browsing on disconnect", async (t) => {
  const { window } = await renderEditorIde(t);
  const socket = globalThis.__editorIdeSocket;
  let reply;
  socket.timeout = () => ({ emit: (_event, _command, callback) => { reply = callback; } });
  await openTab(window, { editorName: "Look", uploadCommand: "@program #12:look", buffer: "return this:foo();" });
  const load = getButtonByText(window, "Load Verbs");
  assert.equal(load.disabled, false);
  await click(window, load);
  await act(async () => reply(new Error("timeout")));
  assert.match(window.document.body.textContent, /timed out/);
  await act(async () => {
    globalThis.__editorIdeAceEditors[0].emitEditorEvent("mousemove", {
      getDocumentPosition: () => ({ row: 0, column: 13 }),
      domEvent: { clientX: 10, clientY: 20 }
    });
  });
  await act(async () => reply(null, "Object or member unavailable."));
  assert.match(window.document.querySelector(".sdwc-hover-overlay").textContent, /unavailable/);
  socket.connected = false;
  socket.domeBrowser = false;
  await postIdeMessage(window, { type: "ide-browser-support" });
  assert.equal(load.disabled, true);
  assert.equal(window.document.querySelector(".sdwc-hover-overlay"), null);
});
