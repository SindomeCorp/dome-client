import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import {
  bindClearBufferControls,
  bindCloseButton,
  bindEscapeOverlayClose,
  bindToggleOverlayButton,
  clearClientBuffer,
  shouldConfirmClearBuffer
} from "../../src/client/features/terminal/button-workflows.js";

test("clearClientBuffer empties output and resets renderer state", (t) => {
  const dom = new JSDOM("<!doctype html><div>log</div>");
  const client = {
    buffer: dom.window.document.querySelector("div"),
    resetSdwcNowrapState: () => {},
    resetAnsiRendererState: () => {}
  };
  const resetSdwc = t.mock.method(client, "resetSdwcNowrapState");
  const resetAnsi = t.mock.method(client, "resetAnsiRendererState");

  clearClientBuffer(client);

  assert.equal(client.buffer.innerHTML, "");
  assert.equal(resetSdwc.mock.callCount(), 1);
  assert.equal(resetAnsi.mock.callCount(), 1);
});

test("bindClearBufferControls opens mobile confirmation before clearing", () => {
  const dom = new JSDOM(`<!doctype html>
    <button id="clear"></button>
    <div id="overlay" class="hide"><div id="message">Clear?</div></div>
    <button id="confirm"></button>
    <button id="cancel"></button>
    <div id="buffer">log</div>`);
  const { document } = dom.window;
  const client = { buffer: document.querySelector("#buffer") };
  const overlay = document.querySelector("#overlay");
  const windowRef = { matchMedia: () => ({ matches: true }) };

  bindClearBufferControls({
    client,
    button: document.querySelector("#clear"),
    overlay,
    confirmButton: document.querySelector("#confirm"),
    cancelButton: document.querySelector("#cancel"),
    windowRef
  });

  document.querySelector("#clear").click();
  assert.equal(client.buffer.innerHTML, "log");
  assert.equal(overlay.classList.contains("hide"), false);

  document.querySelector("#cancel").click();
  assert.equal(overlay.classList.contains("hide"), true);

  document.querySelector("#clear").click();
  document.querySelector("#message").click();
  assert.equal(overlay.classList.contains("hide"), false);
  overlay.click();
  assert.equal(overlay.classList.contains("hide"), true);
  assert.equal(client.buffer.innerHTML, "log");

  document.querySelector("#clear").click();
  document.querySelector("#confirm").click();
  assert.equal(client.buffer.innerHTML, "");
  assert.equal(overlay.classList.contains("hide"), true);
});

test("shouldConfirmClearBuffer checks the small-screen media query", () => {
  assert.equal(shouldConfirmClearBuffer({ matchMedia: () => ({ matches: true }) }), true);
  assert.equal(shouldConfirmClearBuffer({ matchMedia: () => ({ matches: false }) }), false);
  assert.equal(shouldConfirmClearBuffer({}), false);
});

test("bindEscapeOverlayClose hides visible overlays only on escape", () => {
  const dom = new JSDOM("<!doctype html><div id=\"one\"></div><div id=\"two\" class=\"hide\"></div>");
  const { document, KeyboardEvent } = dom.window;
  const one = document.querySelector("#one");
  const two = document.querySelector("#two");

  bindEscapeOverlayClose({ documentRef: document, overlays: [one, two] });

  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
  assert.equal(one.classList.contains("hide"), false);

  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  assert.equal(one.classList.contains("hide"), true);
  assert.equal(two.classList.contains("hide"), true);
});

test("Options refreshes only when opened and dismisses on the backdrop or Close", (t) => {
  const { window } = new JSDOM(`<!doctype html>
    <form><button id="open" type="submit">Options</button></form>
    <div id="overlay" class="hide">
      <button id="close" type="button">Close</button>
      <button id="contents" type="button">A setting</button>
    </div>`);
  t.after(() => window.close());
  const { document } = window;
  const button = document.querySelector("#open");
  const overlay = document.querySelector("#overlay");
  const close = document.querySelector("#close");
  const contents = document.querySelector("#contents");
  const isHidden = () => overlay.classList.contains("hide");
  const onOpen = t.mock.fn(isHidden);

  bindToggleOverlayButton({ button, overlay, onOpen });
  bindCloseButton({ button: close, overlay });
  const toggle = () => {
    const click = new window.MouseEvent("click", { bubbles: true, cancelable: true });
    assert.equal(button.dispatchEvent(click), false);
    assert.ok(click.defaultPrevented);
  };

  toggle();
  assert.equal(isHidden(), false);
  assert.equal(onOpen.mock.callCount(), 1);
  assert.equal(onOpen.mock.calls[0].result, false);
  contents.click();
  assert.equal(isHidden(), false);
  toggle();
  assert.equal(isHidden(), true);
  assert.equal(onOpen.mock.callCount(), 1);

  toggle();
  overlay.click();
  assert.equal(isHidden(), true);
  toggle();
  close.click();
  assert.equal(isHidden(), true);
  assert.equal(onOpen.mock.callCount(), 3);
});

test("Shortcuts dismisses on a click inside its content", (t) => {
  const { window } = new JSDOM(`<!doctype html>
    <button id="open" type="button">Shortcuts</button>
    <div id="overlay" class="hide"><h1>Keyboard shortcuts</h1></div>`);
  t.after(() => window.close());
  const { document } = window;
  const button = document.querySelector("#open");
  const overlay = document.querySelector("#overlay");

  bindToggleOverlayButton({ button, overlay, closeOnAnyOverlayClick: true });
  button.click();
  assert.equal(overlay.classList.contains("hide"), false);
  overlay.querySelector("h1").click();
  assert.equal(overlay.classList.contains("hide"), true);
});

test("overlay binding accepts the shipped layout without toolbar launchers", (t) => {
  const { window } = new JSDOM("<div id=options class=hide></div>");
  t.after(() => window.close());
  const { document } = window;
  const overlay = document.querySelector("#options");
  const button = document.querySelector("#toolbar");
  assert.doesNotThrow(() => bindToggleOverlayButton({ button, overlay }));
  assert.equal(overlay.classList.contains("hide"), true);
});
