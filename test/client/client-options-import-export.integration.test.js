import { test } from "node:test";
import assert from "node:assert/strict";
import { setupClientOptionsDom } from "./index.js";
import { bindImportExportControls, buildExportPayload, importClientOptionsJson } from "../../src/client/features/options/client-options-import-export-ui.js";
import { buildClientOptionState } from "../../src/shared/client-options.js";

const setOutputActions = (options, output = [], extraActions = {}) => {
  options.setClientOptionsActions({
    setClientOption(name, value) {
      const keyByPreference = {
        commandSuggestions: "commands",
        shortenUrls: "shorten",
        localEcho: "localecho",
        playDing: "playding",
        imagePreview: "imageview",
        autoScroll: "scroll",
        scrollUpToPause: "scrolluppause",
        broadSearch: "broadly",
        transparentOverlay: "transparent",
        inlineLogCss: "logcss",
        sdwcNowrapBlocks: "sdwcnowrap",
        lineBufferFont: "outfont",
        lineBufferFontSizePt: "outfontsize",
        inputFont: "inputfont",
        inputFontSizePt: "inputfontsize",
        inputFontColor: "inputfontcolor",
        inputBackgroundColor: "inputbgcolor",
        editorFont: "editorfont",
        edittheme: "edittheme",
        editorType: "edittype",
        colorSet: "colorset",
        secondaryColorSet: "secondarycolorset",
        secondaryLineBufferFont: "secondaryoutfont",
        secondaryLineBufferFontSizePt: "secondaryoutfontsize",
        performanceBuffer: "buffer"
      };
      options.clientOptions.save(keyByPreference[name], value);
    },
    appendOutput: (text) => output.push(text),
    scrollBuffer() {},
    ...extraActions
  });
};

test("client-options import/export controls round-trip preferences", async () => {
  const html = `<!doctype html><html><body>
  <div class="client-options-page">
    <div id="commands-option" class="option-row">
      <button class="enabled-state btn-primary" data-val="true">on</button>
      <button class="disabled-state" data-val="false">off</button>
    </div>
    <div id="edittheme-option" class="option-row">
      <select>
        <option value="twilight">twilight</option>
        <option value="ambience">ambience</option>
        <option value="tomorrow_night">tomorrow_night</option>
      </select>
    </div>
    <div id="buffer-option" class="option-row">
      <input type="number" value="0" />
    </div>
    <button id="client-options-export">Export</button>
    <button id="client-options-import">Import</button>
    <input id="client-options-import-file" type="file" />
    <button id="client-options-reset-defaults">Reset</button>
    <span id="client-options-import-export-indicator" class="hide">Saved</span>
  </div>
  </body></html>`;

  const { window, store } = setupClientOptionsDom(html);
  const output = [];

  let exportedBlob;
  let exportedFilename;
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;
  const originalAnchorClick = window.HTMLAnchorElement.prototype.click;
  const originalConfirm = window.confirm;
  URL.createObjectURL = (blob) => {
    exportedBlob = blob;
    return "blob:test";
  };
  URL.revokeObjectURL = () => {};
  window.HTMLAnchorElement.prototype.click = function() {
    exportedFilename = this.download;
  };
  window.confirm = () => true;

  try {
    const options = await import(`../../src/client/entrypoints/client-options.js?import-export=${Date.now()}`);
    Object.assign(options.store, store);
    setOutputActions(options, output);
    window.document.dispatchEvent(new window.Event("DOMContentLoaded"));

    options.clientOptions.save("commands", false);
    options.clientOptions.save("edittheme", "twilight");
    options.clientOptions.save("buffer", 5);

    window.document.getElementById("client-options-export").click();
    assert.ok(exportedBlob);
    assert.match(exportedFilename || "", /^dome-client-options-.*\.json$/);
    const exportedText = await exportedBlob.text();
    const exportedJson = JSON.parse(exportedText);
    assert.equal(exportedJson.type, "dome-client-options");
    assert.equal(exportedJson.version, 1);
    assert.equal(exportedJson.preferences.commands, false);
    assert.equal(exportedJson.preferences.edittheme, "twilight");
    assert.equal(exportedJson.preferences.buffer, 5);

    const importPayload = {
      preferences: {
        commands: "true",
        edittheme: "ambiance",
        buffer: 42,
        logcss: false,
        unknownOption: "ignored"
      }
    };
    const importInput = window.document.getElementById("client-options-import-file");
    Object.defineProperty(importInput, "files", {
      configurable: true,
      value: [{ text: async () => JSON.stringify(importPayload) }]
    });
    importInput.dispatchEvent(new window.Event("change"));
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.equal(options.clientOptions.get("commands").state, true);
    assert.equal(options.clientOptions.get("edittheme").state, "ambience");
    assert.equal(options.clientOptions.get("buffer").state, 42);
    assert.equal(options.clientOptions.get("logcss").state, false);
    assert.ok(output.some((line) => line.includes("Imported 4 client options.")));

    window.document.getElementById("client-options-reset-defaults").click();
    assert.equal(options.clientOptions.get("commands").state, true);
    assert.equal(options.clientOptions.get("buffer").state, 0);
    assert.equal(options.clientOptions.get("logcss").state, true);
    assert.ok(output.some((line) => line.includes("Reset all client options to defaults.")));

    Object.defineProperty(importInput, "files", {
      configurable: true,
      value: [{ text: async () => "{bad-json" }]
    });
    importInput.dispatchEvent(new window.Event("change"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.ok(output.some((line) => line.includes("Client options import error: invalid JSON file.")));
  } finally {
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    window.HTMLAnchorElement.prototype.click = originalAnchorClick;
    window.confirm = originalConfirm;
  }
});

test("client-options import rejects non-object payload", async () => {
  const html = `<!doctype html><html><body>
  <div class="client-options-page">
    <button id="client-options-export">Export</button>
    <button id="client-options-import">Import</button>
    <input id="client-options-import-file" type="file" />
    <button id="client-options-reset-defaults">Reset</button>
    <span id="client-options-import-export-indicator" class="hide">Saved</span>
  </div>
  </body></html>`;
  const { window, store } = setupClientOptionsDom(html);
  const output = [];
  const originalConfirm = window.confirm;
  window.confirm = () => true;
  try {
    const options = await import(`../../src/client/entrypoints/client-options.js?import-error=${Date.now()}`);
    Object.assign(options.store, store);
    setOutputActions(options, output);
    window.document.dispatchEvent(new window.Event("DOMContentLoaded"));
    const importInput = window.document.getElementById("client-options-import-file");
    Object.defineProperty(importInput, "files", {
      configurable: true,
      value: [{ text: async () => "[]" }]
    });
    importInput.dispatchEvent(new window.Event("change"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.ok(output.some((line) => line.includes("JSON must be an object of option keys.")));
  } finally {
    window.confirm = originalConfirm;
  }
});

test("client-options reset cancellation keeps current preferences", async (t) => {
  const html = `<!doctype html><html><body>
  <div class="client-options-page">
    <div id="commands-option" class="option-row">
      <button class="enabled-state btn-primary" data-val="true">on</button>
      <button class="disabled-state" data-val="false">off</button>
    </div>
    <button id="client-options-export">Export</button>
    <button id="client-options-import">Import</button>
    <input id="client-options-import-file" type="file" />
    <button id="client-options-reset-defaults">Reset</button>
    <span id="client-options-import-export-indicator" class="hide">Saved</span>
  </div>
  </body></html>`;
  const { window, store } = setupClientOptionsDom(html);
  const originalConfirm = window.confirm;
  window.confirm = () => false;
  try {
    const options = await import(`../../src/client/entrypoints/client-options.js?reset-cancel=${Date.now()}`);
    Object.assign(options.store, store);
    const output = [];
    const scrollBuffer = t.mock.fn();
    setOutputActions(options, output, { scrollBuffer });
    window.document.dispatchEvent(new window.Event("DOMContentLoaded"));
    options.clientOptions.save("commands", false);
    options.refreshClientOptions();
    const { document } = window;
    const reset = document.getElementById("client-options-reset-defaults");
    reset.click();
    assert.equal(options.clientOptions.get("commands").state, false);
    assert.deepEqual(output, []);
    assert.equal(scrollBuffer.mock.callCount(), 0);

    let confirmation;
    window.confirm = (message) => { confirmation = message; return true; };
    reset.click();
    assert.match(confirmation, /Resetting to defaults will overwrite your current settings/);
    assert.equal(options.clientOptions.get("commands").state, true);
    assert.ok(document.querySelector("#commands-option .enabled-state").classList.contains("btn-primary"));
    assert.equal(scrollBuffer.mock.callCount(), 1);
    assert.deepEqual(output, ["Reset all client options to defaults.\n"]);
    assert.equal(document.querySelector("#client-options-import-export-indicator").textContent, "Defaults restored.");
  } finally {
    window.confirm = originalConfirm;
  }
});

test("client-options import applies valid values and reports skipped invalid values", async () => {
  const html = `<!doctype html><html><body>
  <div class="client-options-page">
    <div id="commands-option" class="option-row">
      <button class="enabled-state btn-primary" data-val="true">on</button>
      <button class="disabled-state" data-val="false">off</button>
    </div>
    <div id="edittheme-option" class="option-row">
      <select>
        <option value="twilight">twilight</option>
        <option value="ambience">ambience</option>
      </select>
    </div>
    <button id="client-options-export">Export</button>
    <button id="client-options-import">Import</button>
    <input id="client-options-import-file" type="file" />
    <button id="client-options-reset-defaults">Reset</button>
    <span id="client-options-import-export-indicator" class="hide">Saved</span>
  </div>
  </body></html>`;
  const { window, store } = setupClientOptionsDom(html);
  const output = [];
  const originalConfirm = window.confirm;
  window.confirm = () => true;
  try {
    const options = await import(`../../src/client/entrypoints/client-options.js?partial-invalid=${Date.now()}`);
    Object.assign(options.store, store);
    setOutputActions(options, output);
    window.document.dispatchEvent(new window.Event("DOMContentLoaded"));

    const importInput = window.document.getElementById("client-options-import-file");
    Object.defineProperty(importInput, "files", {
      configurable: true,
      value: [{
        text: async () => JSON.stringify({
          preferences: {
            commands: "false",
            edittheme: "not-a-theme",
            outfontsize: [12],
            inputfontsize: true,
            inputfontcolor: null,
            buffer: { value: 48 },
            secondaryoutfontsize: "24",
            unknownOption: true
          }
        })
      }]
    });
    importInput.dispatchEvent(new window.Event("change"));
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.equal(options.clientOptions.get("commands").state, false);
    assert.equal(options.clientOptions.get("edittheme").state, "twilight");
    assert.equal(options.clientOptions.get("outfontsize").state, 9.75);
    assert.equal(options.clientOptions.get("inputfontsize").state, 11);
    assert.equal(options.clientOptions.get("inputfontcolor").state, "#EEEEEE");
    assert.equal(options.clientOptions.get("buffer").state, 0);
    assert.equal(options.clientOptions.get("secondaryoutfontsize").state, 24);
    assert.ok(output.some((line) => line.includes("Imported 2 client options.")));
    assert.ok(output.some((line) => line.includes("Skipped 5 invalid imported option values.")));
  } finally {
    window.confirm = originalConfirm;
  }
});

test("client-options import cancellation does not open file picker", async () => {
  const html = `<!doctype html><html><body>
  <div class="client-options-page">
    <button id="client-options-export">Export</button>
    <button id="client-options-import">Import</button>
    <input id="client-options-import-file" type="file" />
    <button id="client-options-reset-defaults">Reset</button>
    <span id="client-options-import-export-indicator" class="hide">Saved</span>
  </div>
  </body></html>`;
  const { window, store } = setupClientOptionsDom(html);
  const originalConfirm = window.confirm;
  window.confirm = () => false;
  try {
    const options = await import(`../../src/client/entrypoints/client-options.js?import-cancel=${Date.now()}`);
    Object.assign(options.store, store);
    setOutputActions(options);
    window.document.dispatchEvent(new window.Event("DOMContentLoaded"));
    const importInput = window.document.getElementById("client-options-import-file");
    let clickCount = 0;
    importInput.click = () => {
      clickCount += 1;
    };
    const importButton = window.document.getElementById("client-options-import");
    importButton.click();
    assert.equal(clickCount, 0);
    let confirmation;
    window.confirm = (message) => { confirmation = message; return true; };
    importButton.click();
    assert.match(confirmation, /Importing preferences will overwrite your current settings/);
    assert.equal(clickCount, 1);
  } finally {
    window.confirm = originalConfirm;
  }
});

test("client-options import change with no selected file is a no-op", async () => {
  const html = `<!doctype html><html><body>
  <div class="client-options-page">
    <div id="commands-option" class="option-row">
      <button class="enabled-state btn-primary" data-val="true">on</button>
      <button class="disabled-state" data-val="false">off</button>
    </div>
    <button id="client-options-export">Export</button>
    <button id="client-options-import">Import</button>
    <input id="client-options-import-file" type="file" />
    <button id="client-options-reset-defaults">Reset</button>
    <span id="client-options-import-export-indicator" class="hide">Saved</span>
  </div>
  </body></html>`;
  const { window, store } = setupClientOptionsDom(html);
  const output = [];
  const options = await import(`../../src/client/entrypoints/client-options.js?import-empty=${Date.now()}`);
  Object.assign(options.store, store);
  setOutputActions(options, output);
  window.document.dispatchEvent(new window.Event("DOMContentLoaded"));

  const importInput = window.document.getElementById("client-options-import-file");
  Object.defineProperty(importInput, "files", {
    configurable: true,
    value: []
  });
  importInput.dispatchEvent(new window.Event("change"));
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(options.clientOptions.get("commands").state, true);
  assert.equal(output.length, 0);
});


test("Options reports when browser download support is unavailable and retries with a JSON blob", async (t) => {
  const { window } = setupClientOptionsDom(`<div class="client-options-page">
    <button id="client-options-export">Export</button>
    <button id="client-options-import">Import</button>
    <input id="client-options-import-file" type="file">
    <button id="client-options-reset-defaults">Reset</button>
  </div>`);
  const { document } = window;
  const options = { options: { commands: {} }, get: () => ({ state: false }) };
  const appendOutput = t.mock.fn();
  const scrollBuffer = t.mock.fn();
  const showToast = t.mock.fn();
  const create = t.mock.method(URL, "createObjectURL", () => "blob:options-fixture");
  const revoke = t.mock.method(URL, "revokeObjectURL", () => {});
  let filename;
  t.mock.method(window.HTMLAnchorElement.prototype, "click", function () {
    assert.equal(this.isConnected, true);
    filename = this.download;
  });
  const actions = { appendOutput, scrollBuffer };
  bindImportExportControls({ doc: document, win: window, options, actions, showToast });
  const button = document.querySelector("#client-options-export");
  const blob = Object.getOwnPropertyDescriptor(globalThis, "Blob");
  try {
    Object.defineProperty(globalThis, "Blob", { configurable: true, value: undefined });
    button.click();
  } finally {
    Object.defineProperty(globalThis, "Blob", blob);
  }

  assert.deepEqual(appendOutput.mock.calls.map(({ arguments: args }) => args), [
    ["Client options export is not supported in this environment.\n"]
  ]);
  assert.equal(scrollBuffer.mock.callCount(), 1);
  assert.equal(create.mock.callCount(), 0);
  assert.equal(revoke.mock.callCount(), 0);

  assert.equal(Object.hasOwn(buildExportPayload({ options, actions }), "outputWindows"), false);
  actions.getOutputWindows = () => ({ version: 1, open: true });
  create.mock.mockImplementationOnce(() => { throw new Error("Fixture download is unavailable"); });
  button.click();
  assert.equal(scrollBuffer.mock.callCount(), 2);
  assert.deepEqual(appendOutput.mock.calls.at(-1).arguments, ["Client options export error: unable to download preferences.\n"]);
  assert.equal(revoke.mock.callCount(), 0);

  button.click();
  assert.equal(create.mock.callCount(), 2);
  const [exported] = create.mock.calls[1].arguments;
  assert.equal(exported.type, "application/json;charset=utf-8");
  assert.deepEqual(revoke.mock.calls[0].arguments, ["blob:options-fixture"]);
  assert.equal(document.querySelector("a[download]"), null);
  assert.match(filename, /^dome-client-options-.*\.json$/);
  assert.deepEqual(showToast.mock.calls.map(({ arguments: args }) => args), [["Export failed.", true], ["Preferences exported."]]);
  const payload = JSON.parse(await exported.text());
  assert.deepEqual(payload.preferences, { commands: false });
  assert.deepEqual(payload.outputWindows, { version: 1, open: true });
});

test("Options import preserves an explicit secondary value and reads live main settings for older backups", async (t) => {
  const options = { options: buildClientOptionState(), get: () => ({ state: "standard" }) };
  const applyOptionValue = t.mock.fn();
  const refreshClientOptions = t.mock.fn();
  const showToast = t.mock.fn();
  const appendOutput = t.mock.fn();
  const scrollBuffer = t.mock.fn();
  const routing = { version: 1, open: true, position: "left" };
  const importOutputWindows = t.mock.fn(() => ({ skipped: 2 }));
  const actions = {
    getPreference: (name) => ({
      lineBufferFont: "courier", colorSet: "snow", lineBufferFontSizePt: 17
    })[name],
    importOutputWindows,
    appendOutput,
    scrollBuffer
  };
  const config = { options, actions, applyOptionValue, refreshClientOptions, showToast };
  await importClientOptionsJson(config);
  assert.equal(applyOptionValue.mock.callCount(), 0);
  assert.equal(appendOutput.mock.callCount(), 0);
  assert.equal(refreshClientOptions.mock.callCount(), 0);

  for (const text of ["{", "[]"]) {
    await importClientOptionsJson({ ...config, file: { text: async () => text } });
  }
  assert.equal(applyOptionValue.mock.callCount(), 0);
  assert.equal(refreshClientOptions.mock.callCount(), 0);
  assert.equal(scrollBuffer.mock.callCount(), 2);
  assert.deepEqual(appendOutput.mock.calls.map(({ arguments: args }) => args[0]), [
    "Client options import error: invalid JSON file.\n",
    "Client options import error: JSON must be an object of option keys.\n"
  ]);
  assert.deepEqual(showToast.mock.calls.map(({ arguments: args }) => args), [
    ["Import failed.", true], ["Import failed.", true]
  ]);
  appendOutput.mock.resetCalls();
  scrollBuffer.mock.resetCalls();
  showToast.mock.resetCalls();

  await importClientOptionsJson({ ...config, file: {
    text: async () => JSON.stringify({ preferences: { secondarycolorset: "acid" }, outputWindows: routing })
  } });
  assert.deepEqual(new Map(applyOptionValue.mock.calls.map(({ arguments: args }) => args)), new Map([
    ["secondarycolorset", "acid"],
    ["secondaryoutfont", "courier"],
    ["secondaryoutfontsize", 17]
  ]));
  assert.equal(applyOptionValue.mock.callCount(), 3);
  assert.equal(importOutputWindows.mock.callCount(), 1);
  assert.deepEqual(importOutputWindows.mock.calls[0].arguments, [routing]);
  assert.equal(refreshClientOptions.mock.callCount(), 1);
  assert.equal(scrollBuffer.mock.callCount(), 1);
  assert.deepEqual(appendOutput.mock.calls.map(({ arguments: args }) => args[0]), [
    "Imported 1 client option.\n", "Skipped 2 invalid imported option values.\n"
  ]);
  assert.deepEqual(showToast.mock.calls[0].arguments, ["Preferences imported."]);

  const withoutRouting = { appendOutput, scrollBuffer };
  await importClientOptionsJson({ ...config, actions: withoutRouting, file: {
    text: async () => JSON.stringify({ preferences: { commands: true }, outputWindows: routing })
  } });
  assert.ok(applyOptionValue.mock.calls.some(({ arguments: args }) => args[0] === "commands" && args[1] === true));
  assert.equal(importOutputWindows.mock.callCount(), 1);
  assert.equal(appendOutput.mock.calls.at(-1).arguments[0], "Imported 1 client option.\n");
});
