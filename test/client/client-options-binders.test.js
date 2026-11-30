import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { normalizeHexColor } from "../../src/shared/client-options.js";
import { createClientOptionControlBinder } from "../../src/client/features/options/page/controls.js";
import { setupClientOptionsTabs } from "../../src/client/features/options/page/tabs.js";

test("client options tab binder activates one panel", () => {
  const dom = new JSDOM(`<!doctype html><html><body>
    <button class="client-options-tab active" data-tab="general"></button>
    <button class="client-options-tab" data-tab="fonts"></button>
    <section class="client-options-panel" data-tab-panel="general"></section>
    <section class="client-options-panel hide" data-tab-panel="fonts"></section>
  </body></html>`);
  const { document } = dom.window;

  setupClientOptionsTabs({ root: document });
  document.querySelector("[data-tab=\"fonts\"]").click();

  assert.equal(document.querySelector("[data-tab=\"fonts\"]").getAttribute("aria-selected"), "true");
  assert.equal(document.querySelector("[data-tab-panel=\"fonts\"]").classList.contains("hide"), false);
  assert.equal(document.querySelector("[data-tab-panel=\"general\"]").classList.contains("hide"), true);
});

test("client options control binder applies button, select, and input values", () => {
  const dom = new JSDOM(`<!doctype html><html><body>
    <div class="client-options-page">
      <div class="option-row" id="commands-option">
        <button class="enabled-state btn-primary" data-val="true"></button>
        <button class="disabled-state" data-val="false"></button>
      </div>
      <div class="option-row" id="scroll-option">
        <select><option value="dbl"></option><option value="none"></option></select>
      </div>
      <div class="option-row" id="buffer-option">
        <input type="number" value="20" />
      </div>
    </div>
  </body></html>`);
  const { document, Event } = dom.window;
  const applied = [];
  const options = {
    options: {
      commands: { state: true, ok: [true, false] },
      scroll: { state: "dbl", ok: ["dbl", "none"] },
      buffer: { state: 10, ok: [0, 100] }
    },
    get(name) {
      return this.options[name];
    },
    save(name, value) {
      applied.push(["save", name, value]);
      this.options[name].state = value;
    }
  };
  let scrolls = 0;
  const binder = createClientOptionControlBinder({
    options,
    getActions: () => ({
      parseClientOptionCommand() {},
      refreshAutoscroll() {},
      scrollBuffer: () => {
        scrolls++;
      },
      setClientOption: (name, value) => {
        applied.push(["preference", name, value]);
      },
      setPreference() {}
    }),
    logger: { debug() {} }
  });

  binder.bindOptionButtons({ root: document });
  binder.bindOptionSelects({ root: document });
  binder.bindOptionInputs({ root: document });
  document.querySelector("#commands-option .disabled-state").click();
  const select = document.querySelector("#scroll-option select");
  select.value = "none";
  select.dispatchEvent(new Event("change"));
  const input = document.querySelector("#buffer-option input");
  for (const value of ["20", "12.5", "1e2", ""]) {
    input.value = value;
    input.dispatchEvent(new Event("change"));
  }

  assert.deepEqual(applied, [
    ["preference", "commandSuggestions", false],
    ["preference", "autoScroll", "none"],
    ["preference", "performanceBuffer", 20],
    ["preference", "performanceBuffer", 12.5],
    ["preference", "performanceBuffer", 100],
    ["preference", "performanceBuffer", NaN]
  ]);
  assert.equal(scrolls, 6);
});

test("client options button binder keeps selected yes/no state when active button is clicked", () => {
  const dom = new JSDOM(`<!doctype html><html><body>
    <div class="client-options-page">
      <div class="option-row" id="commands-option">
        <button class="enabled-state btn-primary" data-val="true"></button>
        <button class="disabled-state" data-val="false"></button>
      </div>
      <div class="option-row" id="scrolluppause-option">
        <button class="enabled-state" data-val="true"></button>
        <button class="disabled-state btn-primary" data-val="false"></button>
      </div>
    </div>
  </body></html>`);
  const { document } = dom.window;
  const applied = [];
  const options = {
    options: {
      commands: { state: true, ok: [true, false] },
      scrolluppause: { state: false, ok: [true, false] }
    },
    get(name) {
      return this.options[name];
    },
    save(name, value) {
      this.options[name].state = value;
    }
  };
  const binder = createClientOptionControlBinder({
    options,
    getActions: () => ({
      scrollBuffer() {},
      setClientOption: (name, value) => {
        applied.push([name, value]);
      }
    }),
    logger: { debug() {} }
  });

  binder.bindOptionButtons({ root: document });
  document.querySelector("#commands-option .enabled-state").click();
  document.querySelector("#scrolluppause-option .disabled-state").click();

  assert.deepEqual(applied, [
    ["commandSuggestions", true],
    ["scrollUpToPause", false]
  ]);
  assert.equal(document.querySelector("#commands-option .enabled-state").classList.contains("btn-primary"), true);
  assert.equal(document.querySelector("#commands-option .disabled-state").classList.contains("btn-primary"), false);
  assert.equal(document.querySelector("#scrolluppause-option .enabled-state").classList.contains("btn-primary"), false);
  assert.equal(document.querySelector("#scrolluppause-option .disabled-state").classList.contains("btn-primary"), true);
});


test("refresh restores saved Options controls and a color change synchronizes both inputs", (t) => {
  const dom = new JSDOM(`<div class="client-options-page">
    <div class="option-row" id="commands-option">
      <button class="enabled-state btn-primary" data-val="true"></button>
      <button class="disabled-state" data-val="false"></button>
    </div>
    <div class="option-row" id="scroll-option">
      <select><option value="dbl" selected></option><option value="none"></option></select>
    </div>
    <div class="option-row" id="inputfontcolor-option">
      <input type="color" value="#eeeeee">
      <input type="text" data-color-hex="true" value="#EEEEEE">
    </div>
  </div>`);
  t.after(() => dom.window.close());
  const { document, Event } = dom.window;
  const states = {
    commands: { state: false, ok: [true, false] },
    scroll: { state: "none", ok: ["dbl", "none"] },
    inputfontcolor: { state: "#112233" }
  };
  const edits = [];
  let scrolls = 0;
  const binder = createClientOptionControlBinder({
    options: { options: states, get: (name) => states[name] },
    getActions: () => ({
      scrollBuffer: () => scrolls++,
      getPreference: (name) => name === "inputFontColor" ? states.inputfontcolor.state : undefined,
      setClientOption: (name, value, context) => {
        edits.push([name, value, context]);
        const color = normalizeHexColor(value);
        if (color) states.inputfontcolor.state = color;
      }
    }),
    logger: { debug() {} }
  });

  binder.refreshClientOptions({ root: document });
  assert.equal(document.querySelector("#commands-option .enabled-state").classList.contains("btn-primary"), false);
  assert.equal(document.querySelector("#commands-option .disabled-state").classList.contains("btn-primary"), true);
  const select = document.querySelector("#scroll-option select");
  assert.equal(select.value, "none");
  assert.deepEqual([...select.querySelectorAll("option[selected]")].map((option) => option.value), ["none"]);
  const [picker, hex] = document.querySelectorAll("#inputfontcolor-option input");
  assert.equal(picker.value, "#112233");
  assert.equal(hex.value, "#112233");

  binder.bindOptionInputs({ root: document });
  hex.value = " 7b9ae1";
  hex.dispatchEvent(new Event("change"));
  assert.equal(hex.value, "#7B9AE1");
  assert.equal(picker.value, "#7b9ae1");
  hex.value = "#b9a37c";
  hex.dispatchEvent(new Event("change"));
  assert.equal(hex.value, "#B9A37C");
  assert.equal(picker.value, "#b9a37c");
  hex.value = "bad";
  hex.dispatchEvent(new Event("change"));
  assert.equal(hex.value, "#B9A37C");
  assert.equal(picker.value, "#b9a37c");
  picker.value = "#e1927b";
  picker.dispatchEvent(new Event("change"));
  assert.equal(hex.value, "#E1927B");
  assert.deepEqual(edits, [
    ["inputFontColor", "#7b9ae1", { source: "ui" }],
    ["inputFontColor", "#b9a37c", { source: "ui" }],
    ["inputFontColor", "#bad", { source: "ui" }],
    ["inputFontColor", "#e1927b", { source: "ui" }]
  ]);
  assert.equal(scrolls, 4);
});


test("the Options binder skips unregistered rows and restores a toggle in either direction", (t) => {
  const dom = new JSDOM(`<div class="client-options-page">
    <div class="option-row" id="commands-option">
      <button class="enabled-state" data-val="true">Yes</button>
      <button class="disabled-state btn-primary" data-val="false">No</button>
    </div>
    <div class="option-row" id="unknown-option">
      <button class="enabled-state" data-val="true">Unknown</button>
      <select><option value="unregistered">Unknown</option></select>
      <input type="text" value="unregistered">
    </div>
    <div class="option-row" id="options-import-row"><input type="file"></div>
  </div>`);
  t.after(() => dom.window.close());
  const { document, Event } = dom.window;
  const command = { state: false, ok: [true, false] };
  const get = t.mock.fn((name) => {
    assert.equal(name, "commands");
    return command;
  });
  const save = t.mock.fn();
  const apply = t.mock.fn((_name, state) => { command.state = state; });
  const scrollBuffer = t.mock.fn();
  const binder = createClientOptionControlBinder({
    options: { options: { commands: command }, save, get },
    getActions: () => ({ setClientOption: apply, scrollBuffer }),
    logger: { debug() {} }
  });
  const root = { root: document };
  binder.refreshClientOptions(root);
  binder.bindOptionButtons(root);
  binder.bindOptionSelects(root);
  binder.bindOptionInputs(root);
  document.querySelector("#unknown-option button").click();
  document.querySelector("#unknown-option select").dispatchEvent(new Event("change"));
  document.querySelector("#unknown-option input").dispatchEvent(new Event("change"));
  document.querySelector("#options-import-row input").dispatchEvent(new Event("change"));
  assert.equal(get.mock.callCount(), 1);
  assert.equal(apply.mock.callCount(), 0);
  assert.equal(save.mock.callCount(), 0);
  assert.equal(scrollBuffer.mock.callCount(), 0);

  const yes = document.querySelector("#commands-option .enabled-state");
  const no = document.querySelector("#commands-option .disabled-state");
  yes.click();
  assert.equal(yes.classList.contains("btn-primary"), true);
  assert.equal(no.classList.contains("btn-primary"), false);
  binder.refreshClientOptions(root);
  assert.equal(yes.classList.contains("btn-primary"), true);
  assert.equal(no.classList.contains("btn-primary"), false);
  no.click();
  assert.equal(yes.classList.contains("btn-primary"), false);
  assert.equal(no.classList.contains("btn-primary"), true);
  assert.deepEqual(apply.mock.calls.map(({ arguments: args }) => args), [
    ["commandSuggestions", true, { source: "ui" }],
    ["commandSuggestions", false, { source: "ui" }]
  ]);
});
