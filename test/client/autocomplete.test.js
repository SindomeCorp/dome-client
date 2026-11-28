import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { logger } from "../../src/client/core/constants.js";
import { createClientState } from "../../src/client/core/client-state.js";
import {
  normalizeAutocompleteUserType,
  setupAutoCompleteFeature
} from "../../src/client/features/terminal/autocomplete.js";

const dome = createClientState();

const setup = async (commands = []) => {
  const dom = new JSDOM("<!doctype html><html><body><input id=\"input\" /></body></html>", {
    url: "https://example.com/",
    pretendToBeVisual: true
  });
  const { window } = dom;
  globalThis.window = window;
  globalThis.document = window.document;
  dome.preferences = { broadSearch: false };
  globalThis.fetch = () =>
    Promise.resolve({
      json: () => Promise.resolve(commands)
    });
  setupAutoCompleteFeature({ client: dome, doc: window.document, win: window });
  const input = window.document.querySelector("#input");
  await dome.setupAutoComplete(input, "user");
  return { window, input };
};

test("setupAutoComplete loads commands and attaches widget", async () => {
  const { input } = await setup(["say | say something"]);

  assert.equal(dome.setupAutoComplete.constructor.name, "AsyncFunction");

  assert.equal(dome.autoCommands.length, 1);
  assert.equal(dome.autoCommands[0].value, "say");
  assert.equal(typeof input.commandSuggestions, "function");
  assert.equal(input.commandSuggestionsOptions.minLength, 2);
});

test("setupAutoComplete warns when fetch fails", async () => {
  const dom = new JSDOM("<!doctype html><html><body><input id=\"input\" /></body></html>", {
    url: "https://example.com/",
    pretendToBeVisual: true
  });
  const { window } = dom;
  globalThis.window = window;
  globalThis.document = window.document;
  dome.preferences = { broadSearch: false };
  setupAutoCompleteFeature({ client: dome, doc: window.document, win: window });

  globalThis.fetch = () => Promise.reject(new Error("boom"));
  let warned = false;
  logger.warn = () => {
    warned = true;
  };

  const input = window.document.querySelector("#input");
  await dome.setupAutoComplete(input, "user");

  assert.equal(warned, true);
});

test("source filters suggestions and handles edge cases", async () => {
  const { input } = await setup([
    "say | say something",
    "save | save game",
    "list | list items"
  ]);
  const source = input.commandSuggestionsOptions.source;
  let matches = [];

  source({ term: "" }, (m) => {
    matches = m;
  });
  assert.equal(matches.length, 3);

  source({ term: "sa" }, (m) => {
    matches = m;
  });
  assert.deepEqual(
    matches.map((m) => m.value),
    ["say", "save"]
  );

  source({ term: "sav" }, (m) => {
    matches = m;
  });
  assert.equal(matches.length, 1);
  assert.equal(matches[0].value, "save");

  source({ term: "zz" }, (m) => {
    matches = m;
  });
  assert.equal(matches.length, 0);
});

test("typing displays matching suggestions", async () => {
  const { window, input } = await setup(["say | say something"]);
  input.getBoundingClientRect = () => ({
    left: 5,
    top: 100,
    bottom: 110,
    width: 150,
    height: 10,
    right: 155
  });
  input.value = "sa";
  input.dispatchEvent(new window.Event("input"));
  const list = window.document.querySelector(".command-suggestions");
  assert.ok(list);
  assert.equal(list.children.length, 1);
  assert.ok(list.innerHTML.includes("say"));
  assert.equal(list.style.display, "block");
  assert.equal(list.style.zIndex, "1000");
  assert.equal(list.style.top, "60px");
  assert.equal(list.style.maxHeight, "84px");
  assert.equal(list.style.overflowY, "auto");
});

test("setupAutoComplete rebuilds visible suggestions after destroy", async () => {
  const { window, input } = await setup(["say | say something"]);
  input.commandSuggestions("destroy");

  await dome.setupAutoComplete(input, "user");
  input.getBoundingClientRect = () => ({
    left: 5,
    top: 100,
    bottom: 110,
    width: 150,
    height: 10,
    right: 155
  });
  input.value = "sa";
  input.dispatchEvent(new window.Event("input"));

  const list = window.document.querySelector(".command-suggestions");
  assert.ok(list);
  assert.equal(list.children.length, 1);
  assert.ok(list.innerHTML.includes("say"));
  assert.equal(list.style.display, "block");
});

test("setupAutoComplete normalizes named user types for autocomplete endpoints", async () => {
  const dom = new JSDOM("<!doctype html><html><body><input id=\"input\" /></body></html>", {
    url: "https://example.com/",
    pretendToBeVisual: true
  });
  const { window } = dom;
  globalThis.window = window;
  globalThis.document = window.document;
  dome.preferences = { broadSearch: false };
  let requestedUrl = "";
  globalThis.fetch = (url) => {
    requestedUrl = url;
    return Promise.resolve({ json: () => Promise.resolve(["@look_place"]) });
  };
  setupAutoCompleteFeature({ client: dome, doc: window.document, win: window });

  await dome.setupAutoComplete(window.document.querySelector("#input"), "player");

  assert.equal(requestedUrl, "/ac/p");
  const aliases = {
    " player ": "p", " JUSTICE ": "j", Agent: "a", CREATOR: "c", Watcher: "w", guest: "o",
    custom: "custom", "  ": "p"
  };
  for (const [name, expected] of Object.entries(aliases)) {
    assert.equal(normalizeAutocompleteUserType(name), expected);
  }
  assert.equal(normalizeAutocompleteUserType(), "p");
  assert.equal(normalizeAutocompleteUserType(null), "p");
});

test("keyboard navigation and selection of suggestions", async () => {
  const { window, input } = await setup([
    "say | say something",
    "save | save game"
  ]);

  let suggestions = [];
  input.commandSuggestionsOptions.source({ term: "sa" }, (m) => {
    suggestions = m;
  });

  let index = -1;
  input.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" && index < suggestions.length - 1) {
      index++;
    } else if (event.key === "ArrowUp" && index > 0) {
      index--;
    } else if (event.key === "Enter" && index >= 0) {
      input.value = suggestions[index].value;
    }
  });

  input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowDown" }));
  assert.equal(index, 0);
  input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowDown" }));
  assert.equal(index, 1);
  input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowUp" }));
  assert.equal(index, 0);

  input.value = "";
  input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter" }));
  assert.equal(input.value, "say");
});

test("setupAutoComplete respects existing commandSuggestions function", async () => {
  const dom = new JSDOM("<!doctype html><html><body><input id=\"input\" /></body></html>", {
    url: "https://example.com/",
    pretendToBeVisual: true
  });
  const { window } = dom;
  globalThis.window = window;
  globalThis.document = window.document;
  dome.preferences = { broadSearch: false };
  const input = window.document.querySelector("#input");
  let called = false;
  const original = function() {
    called = true;
  };
  input.commandSuggestions = original;
  globalThis.fetch = () =>
    Promise.resolve({ json: () => Promise.resolve(["say | say something"]) });
  setupAutoCompleteFeature({ client: dome, doc: window.document, win: window });
  await dome.setupAutoComplete(input, "user");
  assert.equal(called, true);
  assert.equal(input.commandSuggestions, original);
});

test("autocomplete treats typed brackets and other regex punctuation as literal text", async () => {
  const { window, input } = await setup(["say | say something", "[z-a] | literal bracket command", "look.* | literal punctuation"]);
  const source = input.commandSuggestionsOptions.source;
  for (const term of ["[z-a]", "[", "\\", "(", "look.*", "say?", "a{2,1}"]) {
    assert.doesNotThrow(() => source({ term }, () => {}));
    input.value = term;
    assert.doesNotThrow(() => input.dispatchEvent(new window.Event("input")));
  }
  let matches;
  source({ term: "look.*" }, (found) => matches = found);
  assert.deepEqual(matches.map((item) => item.value), ["look.*"]);
  source({ term: "s.y" }, (found) => matches = found);
  assert.equal(matches.length, 0);
});

test("obsolete autocomplete fetches leave the current input and role hints alone", async (t) => {
  const { window } = new JSDOM("<input>", { url: "https://example.com/" });
  t.after(() => window.close());
  const input = window.document.querySelector("input");
  const client = { preferences: { broadSearch: false }, inputReader: input };
  const log = { warn: t.mock.fn() };
  const olderJson = Promise.withResolvers();
  const oldLoad = Promise.withResolvers();
  const fetchFn = t.mock.fn(async (path) => ({ json: async () => [path === "/ac/w" ? "watch" : "create"] }));
  fetchFn.mock.mockImplementationOnce(async () => ({ json: () => olderJson.promise }));
  const install = (fetchCommands) => setupAutoCompleteFeature({
    client, doc: window.document, win: window, fetchFn: fetchCommands, log
  });
  install(fetchFn);
  const older = client.setupAutoComplete(input, "player");
  await client.setupAutoComplete(input, "creator");
  olderJson.resolve(["obsolete"]);
  await older;
  assert.deepEqual(client.autoCommands.map(({ value }) => value), ["create"]);
  assert.equal(window.document.querySelectorAll(".command-suggestions").length, 1);

  install(() => oldLoad.promise);
  const retired = client.setupAutoComplete(input, "player");
  install(fetchFn);
  await client.setupAutoComplete(input, "watcher");
  oldLoad.reject(new Error("old role request failed"));
  await retired;
  assert.equal(log.warn.mock.callCount(), 0);
  assert.deepEqual(client.autoCommands.map(({ value }) => value), ["watch"]);

  install(async () => { throw new Error("current role request failed"); });
  await client.setupAutoComplete(input, "watcher");
  assert.match(log.warn.mock.calls[0].arguments[0], /current role request failed/);
});

test("command search can include help and preserves literal arguments for insertion", async (t) => {
  const { window } = new JSDOM("<textarea></textarea>", { url: "https://example.com/" });
  t.after(() => window.close());
  const input = window.document.querySelector("textarea");
  const client = { preferences: { broadSearch: true }, inputReader: input };
  setupAutoCompleteFeature({
    client, doc: window.document, win: window,
    fetchFn: async () => ({ json: async () => ["  @read <page-name> | read the manual <page-name> | member access ", "  @where  "] })
  });
  await client.setupAutoComplete(input, "player");
  const list = window.document.querySelector(".command-suggestions");
  const type = (value) => {
    input.value = value;
    input.dispatchEvent(new window.Event("input"));
  };
  type("me");
  assert.equal(list.style.display, "none", "two characters only match the beginning");
  type("manual");
  assert.equal(list.style.display, "block");
  assert.equal(list.querySelector(".command-syntax i").textContent, "<page-name>");
  assert.equal(list.querySelector(".command-instruction i").textContent, "<page-name>");
  assert.equal(list.querySelector(".command-requires").textContent, "member access");
  type("member");
  const select = new window.MouseEvent("mousedown", { cancelable: true });
  list.querySelector("li").dispatchEvent(select);
  assert.equal(select.defaultPrevented, true);
  assert.equal(input.value, "@read");
  assert.equal(list.style.display, "none");

  client.preferences.broadSearch = false;
  await client.setupAutoComplete(input, "player");
  type("manual");
  assert.equal(window.document.querySelector(".command-suggestions").style.display, "none");
  type("@wh");
  assert.equal(window.document.querySelector(".command-suggestions li").textContent, "@where");
});
