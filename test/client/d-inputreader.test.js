import { test } from "node:test";
import assert from "node:assert/strict";
/* global document */
import { setupDom } from "./index.js";
import { logger } from "../../src/client/core/constants.js";
import { createClientState } from "../../src/client/core/client-state.js";
import { setupInputReader } from "../../src/client/features/terminal/input-reader.js";

const client = createClientState();

const loadInputReader = async (t, { ack = true, history = ["look"] } = {}) => {
  const { window } = setupDom("<!doctype html><html><body><textarea id=\"input\"></textarea><button id=\"button-input-history-up\" type=\"button\"></button><button id=\"button-input-history-down\" type=\"button\"></button><div id=\"history-search-overlay\" class=\"hide\"><div class=\"history-search-content\"><button id=\"button-history-search-close\" type=\"button\">x</button><input id=\"history-search-query\" /><ul id=\"history-search-results\"></ul><div id=\"history-search-empty\" class=\"hide\">No matching commands.</div></div></div></body></html>");
  const origGlobals = { window: globalThis.window, document: globalThis.document };
  const { store } = await import("../../src/client/core/store.js");
  Object.assign(store, {
    history,
    get() {
      return this.history;
    },
    put(key, val) {
      this.history = val;
    }
  });
  const testSocket = {
    events: [],
    emit(event, cmd, cb) {
      this.events.push({ event, cmd });
      if (ack && cb) cb({ status: "command sent" });
    }
  };
  const origClient = {
    buffer: client.buffer,
    socket: client.socket,
    preferences: client.preferences,
    inputReader: client.inputReader,
    onToggleAutoScroll: client.onToggleAutoScroll,
    health: client.health,
    statusDisplay: client.statusDisplay
  };
  client.socket = testSocket;
  const output = [];
  client.buffer = {
    appended: [],
    insertAdjacentHTML(pos, str) {
      this.appended.push(str);
    },
    append: (text) => output.push(text)
  };
  client.preferences = { localEcho: true };
  client.inputReader = document.querySelector("#input");
  client.onToggleAutoScroll = () => {};
  client.health = { showStatus() {} };
  client.statusDisplay = {};
  setupInputReader({ client, doc: document });
  t.after(() => {
    Object.assign(client, origClient);
    globalThis.window = origGlobals.window;
    globalThis.document = origGlobals.document;
  });
  return { window, store, testSocket };
};

test("double-click selection includes the hash on an object number", async (t) => {
  const { window } = await loadInputReader(t);
  const input = client.inputReader;
  input.value = "@show #1243.name 567";
  for (const [start, end, expected] of [
    [7, 11, "#1243"],
    [6, 11, "#1243"],
    [12, 16, "name"],
    [17, 20, "567"],
    [7, 7, ""]
  ]) {
    input.setSelectionRange(start, end);
    input.dispatchEvent(new window.MouseEvent("dblclick"));
    assert.equal(input.value.slice(input.selectionStart, input.selectionEnd), expected);
  }
});

test("up arrow recalls previous command", async (t) => {
  const { window } = await loadInputReader(t);
  const input = client.inputReader;
  input.value = "";
  input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowUp" }));
  assert.equal(input.value, "look");
});

test("enter emits command and echoes", async (t) => {
  const { window, store, testSocket } = await loadInputReader(t);
  const input = client.inputReader;
  input.value = "say hi";
  input.dispatchEvent(new window.KeyboardEvent("keypress", { key: "Enter", shiftKey: false }));
  assert.equal(testSocket.events.length, 1);
  assert.deepEqual(testSocket.events[0], { event: "input", cmd: "say hi" });
  assert.equal(client.buffer.appended[0], "<span class=\"input-echo\">&gt;say hi</span>\n");
  assert.equal(store.history.at(-1), "say hi");
  assert.equal(input.value, "");
});

test("enter with command suggestions disabled does not log error", async (t) => {
  const { window } = await loadInputReader(t);
  client.preferences.commandSuggestions = false;
  const origError = logger.error;
  let logged = false;
  logger.error = () => {
    logged = true;
  };
  t.after(() => {
    logger.error = origError;
  });
  const input = client.inputReader;
  input.value = "say hi";
  assert.doesNotThrow(() => {
    input.dispatchEvent(
      new window.KeyboardEvent("keypress", { key: "Enter", shiftKey: false })
    );
  });
  assert.equal(logged, false);
});

test("enter echoes even without server ack", async (t) => {
  const { window } = await loadInputReader(t, { ack: false });
  const input = client.inputReader;
  input.value = "say hi";
  input.dispatchEvent(new window.KeyboardEvent("keypress", { key: "Enter", shiftKey: false }));
  assert.equal(client.buffer.appended[0], "<span class=\"input-echo\">&gt;say hi</span>\n");
});

test("insert prompts and sends command", async (t) => {
  const { window, testSocket } = await loadInputReader(t);
  const origPrompt = globalThis.prompt;
  window.prompt = globalThis.prompt = () => "look";
  document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Insert" }));
  window.prompt = globalThis.prompt = origPrompt;
  assert.equal(testSocket.events.length, 1);
  assert.deepEqual(testSocket.events[0], { event: "input", cmd: "look" });
  assert.equal(client.buffer.appended[0], "<span class=\"input-echo\">&gt;look</span>\n");
});

test("enter uses socket assigned after input reader setup", async (t) => {
  const { window, testSocket } = await loadInputReader(t);
  client.socket = null;
  const input = client.inputReader;
  input.value = "early setup";

  client.socket = testSocket;
  input.dispatchEvent(new window.KeyboardEvent("keypress", { key: "Enter", shiftKey: false }));

  assert.deepEqual(testSocket.events.at(-1), { event: "input", cmd: "early setup" });
});


test("command history capped at 2000 entries", async (t) => {
  const longHistory = Array.from({ length: 2000 }, (_, i) => `c${i}`);
  const { window, store } = await loadInputReader(t, { history: longHistory });
  const input = client.inputReader;
  input.value = "extra";
  input.dispatchEvent(new window.KeyboardEvent("keypress", { key: "Enter", shiftKey: false }));
  assert.equal(store.history.length, 2000);
  assert.equal(store.history[0], "c1");
  assert.equal(store.history.at(-1), "extra");
});

test("down arrow stores current input and clears field", async (t) => {
  t.mock.timers.enable();
  const { window, store } = await loadInputReader(t);
  const input = client.inputReader;
  input.value = "temp";
  input.dispatchEvent(new window.KeyboardEvent("keypress", { key: "t" }));
  t.mock.timers.tick(5);
  input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowDown" }));
  assert.equal(input.value, "");
  assert.equal(store.history.length, 2);
  assert.equal(store.history.at(-1), "temp");
  input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowUp" }));
  assert.equal(input.value, "temp");
});

test("pause key toggles autoscroll", async (t) => {
  const { window } = await loadInputReader(t);
  let toggled = 0;
  client.onToggleAutoScroll = () => { toggled++; };
  document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Pause" }));
  assert.equal(toggled, 1);
});

test("down arrow restores last input", async (t) => {
  t.mock.timers.enable();
  const { window } = await loadInputReader(t);
  const input = client.inputReader;
  input.value = "say";
  input.dispatchEvent(new window.KeyboardEvent("keypress", { key: "a" }));
  t.mock.timers.tick(5);
  input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowUp" }));
  assert.equal(input.value, "look");
  input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowDown" }));
  assert.equal(input.value, "say");
});

test("long line arrow navigation respects cursor position", async (t) => {
  const { window } = await loadInputReader(t);
  const input = client.inputReader;
  const longLine = "a".repeat(160);
  input.value = longLine;
  input.selectionStart = 5;
  input.selectionEnd = 5;
  input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowUp" }));
  assert.equal(input.value, longLine);
});

test("enter on empty input sends empty command", async (t) => {
  const { window, store, testSocket } = await loadInputReader(t);
  const input = client.inputReader;
  input.value = "";
  input.dispatchEvent(new window.KeyboardEvent("keypress", { key: "Enter", shiftKey: false }));
  assert.equal(testSocket.events.length, 1);
  assert.deepEqual(testSocket.events[0], { event: "input", cmd: "" });
  assert.equal(client.buffer.appended[0], "<span class=\"input-echo\">&gt;</span>\n");
  assert.deepEqual(store.history, ["look"]);
});

test("arrow up after send recalls last command", async (t) => {
  const { window } = await loadInputReader(t);
  const input = client.inputReader;
  input.value = "say hi";
  input.dispatchEvent(new window.KeyboardEvent("keypress", { key: "Enter", shiftKey: false }));
  input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowUp" }));
  assert.equal(input.value, "say hi");
});

test("mobile history buttons trigger up and down navigation", async (t) => {
  t.mock.timers.enable();
  const { window } = await loadInputReader(t);
  const input = client.inputReader;
  input.value = "temp";
  input.dispatchEvent(new window.KeyboardEvent("keypress", { key: "t" }));
  t.mock.timers.tick(5);

  document.querySelector("#button-input-history-up").click();
  assert.equal(input.value, "look");
  document.querySelector("#button-input-history-down").click();
  assert.equal(input.value, "temp");
});

test("mobile buttons always navigate history even in multiline input", async (t) => {
  await loadInputReader(t);
  const input = client.inputReader;
  const multiline = `${"a".repeat(70)}\n${"b".repeat(70)}\n${"c".repeat(70)}`;
  input.value = multiline;
  const pos = input.value.lastIndexOf("\n") + 3;
  input.selectionStart = pos;
  input.selectionEnd = pos;
  input.focus();

  document.querySelector("#button-input-history-up").click();
  assert.equal(input.value, "look");

  document.querySelector("#button-input-history-down").click();
  assert.equal(input.value, "");
});

test("ctrl+r opens history search overlay and focuses query", async (t) => {
  const { window } = await loadInputReader(t);
  const overlay = document.querySelector("#history-search-overlay");
  const query = document.querySelector("#history-search-query");
  document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "r", ctrlKey: true, bubbles: true, cancelable: true }));
  assert.ok(!overlay.classList.contains("hide"));
  assert.equal(document.activeElement, query);
});

test("ctrl+r while overlay is open does not prevent default", async (t) => {
  const { window } = await loadInputReader(t);
  document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "r", ctrlKey: true, bubbles: true, cancelable: true }));
  const event = new window.KeyboardEvent("keydown", { key: "r", ctrlKey: true, bubbles: true, cancelable: true });
  document.dispatchEvent(event);
  assert.equal(event.defaultPrevented, false);
});

test("history search filters by contains and selects with enter", async (t) => {
  const { window } = await loadInputReader(t, { history: ["look", "say hi", "pose hi there"] });
  const input = client.inputReader;
  const query = document.querySelector("#history-search-query");
  const results = document.querySelector("#history-search-results");
  const overlay = document.querySelector("#history-search-overlay");

  document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "r", ctrlKey: true, bubbles: true, cancelable: true }));
  query.value = "hi";
  query.dispatchEvent(new window.Event("input", { bubbles: true }));
  assert.equal(results.children.length, 2);
  assert.equal(results.children[0].textContent, "pose hi there");
  assert.equal(results.children[1].textContent, "say hi");

  query.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
  query.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));

  assert.ok(overlay.classList.contains("hide"));
  assert.equal(input.value, "say hi");
});

test("history search closes on escape without changing input", async (t) => {
  const { window } = await loadInputReader(t);
  const input = client.inputReader;
  input.value = "keep me";
  document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "r", ctrlKey: true, bubbles: true, cancelable: true }));
  const query = document.querySelector("#history-search-query");
  query.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  assert.ok(document.querySelector("#history-search-overlay").classList.contains("hide"));
  assert.equal(input.value, "keep me");
});

test("history search close button and backdrop close overlay", async (t) => {
  const { window } = await loadInputReader(t);
  const overlay = document.querySelector("#history-search-overlay");
  document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "r", ctrlKey: true, bubbles: true, cancelable: true }));
  document.querySelector("#button-history-search-close").click();
  assert.ok(overlay.classList.contains("hide"));

  document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "r", ctrlKey: true, bubbles: true, cancelable: true }));
  overlay.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  assert.ok(overlay.classList.contains("hide"));
});

test("history search de-duplicates exact command matches", async (t) => {
  const { window } = await loadInputReader(t, { history: ["look", "@edit $su:nn", "@edit $su:nn", "@edit $su:nn", "say hi"] });
  const query = document.querySelector("#history-search-query");
  const results = document.querySelector("#history-search-results");

  document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "r", ctrlKey: true, bubbles: true, cancelable: true }));
  query.value = "@edit";
  query.dispatchEvent(new window.Event("input", { bubbles: true }));

  assert.equal(results.children.length, 1);
  assert.equal(results.children[0].textContent, "@edit $su:nn");
});

test("history search keyboard navigation scrolls active item into view", async (t) => {
  const { window } = await loadInputReader(t, { history: ["one", "two", "three"] });
  const query = document.querySelector("#history-search-query");
  let calls = 0;
  const original = window.HTMLElement.prototype.scrollIntoView;
  window.HTMLElement.prototype.scrollIntoView = () => {
    calls++;
  };
  t.after(() => {
    window.HTMLElement.prototype.scrollIntoView = original;
  });

  document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "r", ctrlKey: true, bubbles: true, cancelable: true }));
  query.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));

  assert.ok(calls >= 2);
});
