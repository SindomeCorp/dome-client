import test from "node:test";
import assert from "node:assert/strict";
import ejs from "ejs";
import { JSDOM } from "jsdom";
import { createOutputApp } from "../../test-support/output-app.js";

async function companion(t, options) {
  const app = await createOutputApp(t, options);
  const html = await ejs.renderFile(new URL("../../views/output-window.ejs", import.meta.url).pathname, {});
  const child = new JSDOM(html, { url: "https://example.com/output-window/", pretendToBeVisual: true });
  const popup = child.window;
  let closed = false;
  let request;
  const originalClose = popup.close.bind(popup);
  popup.focus = app.win.focus = () => {};
  popup.close = () => { closed = true; };
  Object.defineProperty(popup, "closed", { get: () => closed });
  app.win.open = (url, name, features) => { request = { url, name, features }; return popup; };
  t.after(() => originalClose());
  const send = (type, extra = {}) => app.win.dispatchEvent(new app.win.MessageEvent("message", {
    source: popup, origin: app.win.location.origin,
    data: { type, instance: new URL(request.url, app.win.location.href).hash.slice("#instance=".length) }, ...extra
  }));
  return { ...app, popup, send, get request() { return request; }, close: () => { closed = true; } };
}

test("pop-out transfers the existing index/state without history iteration or new routing and redocks idempotently", async (t) => {
  const app = await companion(t);
  const { manager, feed, popup, send, doc, win, client } = app;
  client.preferences.secondaryColorSet = "snow";
  manager.updateSettings({ open: true, position: "left", selected: ["team-chat"] });
  await feed(Array.from({ length: 500 }, (_, i) => "[-][Team-Chat] row " + i).join("\n") + "\n");
  manager.views.secondary.jump(25, { start: 0, length: 3 });
  await feed("[-][Team-Chat] unread\n");
  const index = manager.views.secondary.index;
  const retired = manager.views.secondary;
  const generation = manager.generation;
  manager.history.snapshot = () => { throw new Error("transfer must not scan history"); };
  const setTimeout = t.mock.method(win, "setTimeout");
  const setInterval = t.mock.method(win, "setInterval");
  const clearTimeout = t.mock.method(win, "clearTimeout");
  const clearInterval = t.mock.method(win, "clearInterval");
  const parentFocus = t.mock.method(win, "focus");
  const inputFocus = t.mock.method(client.inputReader, "focus");
  manager.popout.open();
  const readiness = setTimeout.mock.calls.find(({ arguments: args }) => args[1] === 10_000);
  const healthPoll = setInterval.mock.calls.find(({ arguments: args }) => args[1] === 1000);
  assert.ok(readiness && healthPoll);
  assert.equal(manager.popout.isDetached(), false, "dock remains live until ready");
  assert.match(app.request.features, /width=640,height=480/);
  send("output-popout-ready", { origin: "https://other.example" });
  assert.equal(manager.popout.isDetached(), false);
  send("output-popout-ready", { source: null });
  assert.equal(manager.popout.isDetached(), false);
  send("output-popout-ready");
  assert.ok(clearTimeout.mock.calls.some(({ arguments: args }) => args[0] === readiness.result));
  const active = manager.views.secondary;
  send("output-popout-ready");
  assert.ok(manager.views.secondary === active, "duplicate readiness must not recreate the attached view");
  retired.render();
  retired.schedule();
  assert.equal(retired.mounted.size, 0, "retired hosts cannot remount hidden history after transfer");
  assert.equal(manager.views.secondary.index, index);
  assert.equal(manager.generation, generation);
  assert.equal(manager.views.secondary.paused, true);
  assert.equal(manager.views.secondary.unread, 1);
  assert.equal(manager.views.secondary.anchor.id, 25);
  assert.equal(manager.views.secondary.highlight.length, 3);
  assert.equal(manager.views.secondary.win, popup);
  assert.ok(manager.views.secondary.element.classList.contains("colorset-snow"));
  assert.equal(doc.querySelector("#button-output-split").textContent, "REDOCK");
  assert.equal(manager.settings.version, 1);
  let focused = 0;
  popup.focus = () => focused++;
  manager.popout.open();
  assert.equal(focused, 1);
  const pause = popup.document.querySelector("[data-output-pause]");
  const redock = popup.document.querySelector("#button-output-redock");
  const configure = t.mock.method(manager, "configure", () => {});
  for (const button of popup.document.querySelectorAll("[data-output-configure], #button-output-configure")) {
    button.click();
  }
  assert.equal(configure.mock.callCount(), 2);
  pause.click();
  assert.equal(manager.views.secondary.paused, false);
  const alreadyHandled = new popup.KeyboardEvent("keydown", { key: "Pause", cancelable: true, bubbles: true });
  alreadyHandled.preventDefault();
  pause.dispatchEvent(alreadyHandled);
  assert.equal(manager.views.secondary.paused, false);
  const shortcut = new popup.KeyboardEvent("keydown", { key: "Pause", cancelable: true, bubbles: true });
  pause.dispatchEvent(shortcut);
  assert.equal(shortcut.defaultPrevented, true);
  assert.equal(manager.views.secondary.paused, true);

  const close = t.mock.method(popup, "close");
  redock.click();
  assert.equal(popup.closed, true, "the companion Redock button closes its window");
  manager.popout.redock();
  assert.ok(clearInterval.mock.calls.some(({ arguments: args }) => args[0] === healthPoll.result));
  assert.equal(parentFocus.mock.callCount(), 1, "only explicit redock refocuses the opener");
  assert.equal(inputFocus.mock.callCount(), 1);
  assert.equal(close.mock.callCount(), 1);
  assert.equal(popup.closed, true);
  assert.equal(manager.views.secondary.index, index);
  assert.equal(manager.views.secondary.win, app.win);
  assert.equal(manager.settings.position, "left");

  pause.click();
  assert.equal(manager.views.secondary.paused, true, "retired companion button cannot pause the current view");
  const retiredShortcut = new popup.KeyboardEvent("keydown", { key: "Pause", cancelable: true, bubbles: true });
  pause.dispatchEvent(retiredShortcut);
  assert.equal(retiredShortcut.defaultPrevented, false);
  assert.equal(manager.views.secondary.paused, true);
  popup.document.querySelector("[data-output-configure]").click();
  assert.equal(configure.mock.callCount(), 2);
  popup.document.querySelector("#button-output-find").click();
  assert.equal(popup.document.querySelector("#output-find").classList.contains("hide"), true);
});

test("blocked or throwing opens leave routing and dock intact; native bridges hide launch", async (t) => {
  const { manager, win, doc, messages } = await createOutputApp(t);
  const disabledOpen = t.mock.method(win, "open", () => null);
  manager.popout.open();
  assert.equal(disabledOpen.mock.callCount(), 0, "opening requires an enabled split");
  manager.updateSettings({ open: true });
  const generation = manager.generation;
  for (const open of [() => null, () => { throw new Error("blocked"); }]) {
    win.open = open;
    manager.popout.open();
    assert.equal(manager.popout.isDetached(), false);
    assert.equal(manager.generation, generation);
    assert.match(messages.at(-1), /blocked/);
  }
  win.DomeNative = { sendInput() {} };
  win.open = disabledOpen;
  manager.popout.open();
  assert.equal(disabledOpen.mock.callCount(), 0, "a native bridge cannot open a browser companion");
  manager.popout.refresh();
  assert.equal(doc.querySelector("#button-output-popout").classList.contains("hide"), true);
});

test("redocking uses captured cleanup APIs after the previous host becomes inaccessible", async (t) => {
  const { manager, win, popup, send, feed } = await companion(t);
  manager.updateSettings({ open: true, selected: ["team-chat"] });
  await feed("[-][Team-Chat] retained\n");
  manager.popout.open(); send("output-popout-ready");
  const retired = manager.views.secondary;
  const index = retired.index;
  retired.win = new Proxy(popup, { get() { throw new Error("WindowProxy is inaccessible"); } });
  retired.following = false;
  retired.anchor = null;
  manager.popout.redock({ focus: false });
  assert.equal(retired.destroyed, true);
  assert.equal(retired.mounted.size, 0);
  assert.equal(manager.views.secondary.win, win);
  assert.equal(manager.views.secondary.index, index);
  assert.equal(manager.popout.isDetached(), false);
  await feed("[-][Team-Chat] after\n");
  assert.equal(manager.history.length, 2);
});

test("redocking releases the companion measurements, pending frame and hold", async (t) => {
  const { client, manager, popup, send, feed } = await companion(t);
  const observers = [];
  popup.ResizeObserver = class {
    observed = new Set();
    disconnected = false;
    constructor(notify) {
      this.notify = notify;
      observers.push(this);
    }
    observe(element) { this.observed.add(element); }
    unobserve(element) { this.observed.delete(element); }
    disconnect() { this.disconnected = true; this.observed.clear(); }
  };
  const frames = new Map();
  let frameId = 0;
  t.mock.method(popup, "requestAnimationFrame", (render) => {
    frames.set(++frameId, render);
    return frameId;
  });
  const cancelFrame = t.mock.method(popup, "cancelAnimationFrame", (id) => frames.delete(id));
  const flushFrame = (view) => {
    const id = view.frame;
    assert.ok(frames.has(id));
    const render = frames.get(id);
    frames.delete(id);
    render();
  };
  const clearTimer = t.mock.method(popup, "clearTimeout");
  client.preferences.autoScroll = "long";
  manager.updateSettings({ open: true, selected: ["team-chat"] });
  manager.popout.open();
  send("output-popout-ready");
  await feed("[-][Team-Chat] companion row\n");

  const retired = manager.views.secondary;
  const row = retired.element.querySelector(".output-row");
  assert.ok(row);
  const rowObserver = observers.find((observer) => observer.observed.has(row));
  const scrollObserver = observers.find((observer) => observer.observed.has(retired.element));
  const header = popup.document.querySelector("header");
  const headerObserver = observers.find((observer) => observer.observed.has(header));
  const workspace = popup.document.querySelector("#output-workspace");
  assert.ok(headerObserver);
  assert.equal(workspace.style.getPropertyValue("--secondary-header-height"), "32px");
  t.mock.method(header, "getBoundingClientRect", () => ({ height: 64 }));
  headerObserver.notify();
  assert.equal(workspace.style.getPropertyValue("--secondary-header-height"), "64px");
  assert.ok(rowObserver);
  assert.ok(scrollObserver);
  flushFrame(retired);

  const measurement = { target: row, borderBoxSize: [{ blockSize: 52 }], contentRect: { height: 44 } };
  rowObserver.notify([measurement]);
  assert.equal(retired.index.prefix(1), 52, "the first current row uses its border box");
  flushFrame(retired);

  const measure = t.mock.method(retired.index, "measure");
  const missing = popup.document.createElement("div");
  missing.dataset.outputId = "999";
  rowObserver.notify([
    { target: row, borderBoxSize: [], contentRect: { height: 46 } },
    { target: missing, contentRect: { height: 70 } }
  ]);
  rowObserver.notify([{ target: row, contentRect: { height: 47 } }]);
  assert.deepEqual(measure.mock.calls.map(({ arguments: args }) => args), [[0, 46], [0, 47]]);
  assert.equal(retired.index.prefix(1), 47);
  assert.equal(frames.size, 1, "concurrent observer notifications share one frame");
  flushFrame(retired);

  scrollObserver.notify([]);
  row.dispatchEvent(new popup.MouseEvent("pointerdown", { button: 0, bubbles: true }));
  const { frame, longPress } = retired;
  assert.notEqual(frame, null);
  assert.ok(longPress);

  manager.popout.redock({ focus: false });
  assert.ok(cancelFrame.mock.calls.some(({ arguments: args }) => args[0] === frame));
  assert.ok(clearTimer.mock.calls.some(({ arguments: args }) => args[0] === longPress));
  for (const observer of [rowObserver, scrollObserver, headerObserver]) {
    assert.ok(observer.disconnected);
    assert.equal(observer.observed.size, 0);
  }
  assert.equal(retired.mounted.size, 0);
  assert.equal(row.isConnected, false);
  assert.equal(frames.size, 0);
  rowObserver.notify([measurement]);
  assert.equal(manager.views.secondary.index.prefix(1), 47, "the retired host cannot overwrite measurements");
  const afterRetirement = retired.frame;
  retired.element.dispatchEvent(new popup.Event("pointerdown", { bubbles: true }));
  popup.document.dispatchEvent(new popup.Event("selectionchange"));
  assert.equal(retired.frame, afterRetirement);
  assert.equal(retired.longPress, longPress);
});

test("closed companions and incoming output restore the dock without dropping lines", async (t) => {
  const { manager, popup, feed, send, close } = await companion(t);
  manager.updateSettings({ open: true, selected: ["team-chat"] });
  await feed("[-][Team-Chat] before\n");
  manager.popout.open();
  send("output-popout-ready");
  close();
  await feed("[-][Team-Chat] after\n");
  assert.equal(popup.closed, true);
  assert.equal(manager.popout.isDetached(), false);
  assert.equal(manager.views.secondary.index.length, 2);
  assert.equal(manager.history.length, 2);
});

test("retrying Pop Out immediately starts a new attempt after a closed companion that never became ready", async (t) => {
  const { manager, popup, win, doc, close, feed, messages } = await companion(t);
  manager.updateSettings({ open: true, selected: ["team-chat"] });
  await feed("[-][Team-Chat] retained on retry\n");
  const focusClosed = t.mock.method(popup, "focus");
  const open = t.mock.method(win, "open", () => popup.closed ? null : popup);
  const launch = doc.querySelector("#button-output-popout");
  launch.click();
  close();
  launch.click();
  assert.equal(open.mock.callCount(), 2);
  assert.equal(focusClosed.mock.callCount(), 0);
  assert.match(messages.at(-1), /browser blocked the pop-out/);
  assert.equal(manager.popout.isDetached(), false);
  assert.match(manager.views.secondary.element.textContent, /retained on retry/);
});

test("companion checks recover secondary output when the child document becomes inaccessible", async (t) => {
  for (const signal of ["focus", "duplicate readiness"]) {
    const { manager, popup, win, feed } = await companion(t);
    manager.updateSettings({ open: true, selected: ["team-chat"] });
    await feed("[-][Team-Chat] retained after navigation\n");
    let inaccessible = false;
    const child = new Proxy(popup, {
      get(target, key) {
        if (inaccessible && key === "document") throw new win.DOMException("Cross-origin document", "SecurityError");
        return Reflect.get(target, key);
      }
    });
    const open = t.mock.method(win, "open", () => child);
    const focus = t.mock.method(win, "focus");
    const errors = [];
    win.addEventListener("error", (event) => errors.push(event.error));
    manager.popout.open();
    const [url] = open.mock.calls[0].arguments;
    const instance = new URL(url, win.location.href).hash.slice("#instance=".length);
    const receive = (data) => win.dispatchEvent(new win.MessageEvent("message", { source: child, origin: win.location.origin, data }));
    receive(null);
    const docked = manager.views.secondary;
    assert.equal(manager.popout.isDetached(), false);
    receive({ type: "output-popout-ready", instance });
    assert.equal(manager.popout.isDetached(), true);
    const detached = manager.views.secondary;

    inaccessible = true;
    if (signal === "focus") win.dispatchEvent(new win.Event("focus"));
    else receive({ type: "output-popout-ready", instance });
    assert.deepEqual(errors, []);
    assert.equal(detached.destroyed, true);
    assert.equal(manager.popout.isDetached(), false);
    assert.ok(manager.views.secondary.element === docked.element);
    assert.ok(manager.views.secondary.index === detached.index);
    assert.equal(focus.mock.callCount(), 0);
    assert.equal(popup.closed, true);
  }
});

test("closing, layout changes, import and reset cannot leave a companion behind", async (t) => {
  for (const action of ["close", "layout", "reset", "import"]) {
    const { manager, popup, feed, send } = await companion(t);
    manager.updateSettings({ open: true, selected: ["team-chat"] });
    await feed("[-][Team-Chat] retained\n");
    manager.popout.open(); send("output-popout-ready");
    if (action === "close") manager.closeSplit();
    else if (action === "layout") manager.updateSettings({ position: "bottom" });
    else if (action === "reset") manager.resetSettings();
    else manager.importSettings({ ...manager.settings, open: false });
    await manager.idle();
    assert.equal(popup.closed, true);
    assert.equal(manager.popout.isDetached(), false);
    assert.equal(manager.history.length, 1);
    assert.equal(manager.isSplitOpen(), action === "layout");
  }
});

test("readiness timeout, stale handshakes and child unload safely retain secondary output", async (t) => {
  const { manager, win, popup, send, messages } = await companion(t);
  manager.updateSettings({ open: true });
  const set = win.setTimeout.bind(win);
  const readinessTimer = 99999;
  const clearTimeout = t.mock.method(win, "clearTimeout");
  let expire;
  win.setTimeout = (fn, delay, ...args) => delay === 10_000 ? (expire = fn, readinessTimer) : set(fn, delay, ...args);
  manager.popout.open();
  expire();
  assert.ok(clearTimeout.mock.calls.some(({ arguments: args }) => args[0] === readinessTimer));
  assert.equal(popup.closed, true);
  assert.match(messages.at(-1), /did not become ready/);
  send("output-popout-ready");
  assert.equal(manager.popout.isDetached(), false);
});

test("parent pagehide closes its companion, while beforeunload and reconnect preserve it", async (t) => {
  const { manager, client, win, popup, send, feed } = await companion(t);
  const companionMarkup = popup.document.documentElement.outerHTML;
  manager.updateSettings({ open: true, selected: ["team-chat"] });
  await feed("[-][Team-Chat] retained\n");
  manager.popout.open(); send("output-popout-ready");
  win.dispatchEvent(new win.Event("beforeunload"));
  client.resetOutputStream();
  assert.equal(popup.closed, false);
  assert.equal(manager.popout.isDetached(), true);
  const focus = t.mock.method(win, "focus");
  const layout = t.mock.method(manager, "applyLayout");
  win.dispatchEvent(new win.PageTransitionEvent("pagehide", { persisted: true }));
  assert.equal(layout.mock.callCount(), 0, "shutdown must not repaint the closing page");
  assert.equal(focus.mock.callCount(), 0);
  assert.equal(popup.closed, true);
  assert.equal(manager.views.secondary.win, win, "shutdown releases the child renderer and document");
  win.dispatchEvent(new win.PageTransitionEvent("pageshow"));
  assert.equal(layout.mock.callCount(), 0);
  win.dispatchEvent(new win.PageTransitionEvent("pageshow", { persisted: true }));
  assert.equal(layout.mock.callCount(), 1);
  assert.equal(manager.popout.isDetached(), false);
  manager.views.secondary.render();
  assert.match(manager.views.secondary.element.textContent, /retained/);

  const reopened = new JSDOM(companionMarkup, { url: popup.location.href, pretendToBeVisual: true }).window;
  t.after(() => reopened.close());
  const open = t.mock.method(win, "open", () => reopened);
  manager.popout.open();
  const [url] = open.mock.calls[0].arguments;
  const instance = new URLSearchParams(new URL(url, win.location.href).hash.slice(1)).get("instance");
  win.dispatchEvent(new win.MessageEvent("message", {
    source: reopened, origin: win.location.origin, data: { type: "output-popout-ready", instance }
  }));
  assert.equal(manager.popout.isDetached(), true);
  reopened.document.querySelector("#button-output-redock").click();
  assert.equal(manager.popout.isDetached(), false);
  assert.equal(layout.mock.callCount(), 3, "a restored page lays out both pop-out and redock");
  assert.equal(focus.mock.callCount(), 1);
});

test("child navigation redocks, malformed readiness cannot steal history, and load failures fall back safely", async (t) => {
  for (const failure of [false, true]) {
    const { manager, popup, send, feed, win, messages } = await companion(t);
    const warn = t.mock.method(manager.logger, "warn");
    const focus = t.mock.method(win, "focus");
    manager.updateSettings({ open: true, selected: ["team-chat"] });
    await feed("[-][Team-Chat] retained\n");
    const index = manager.views.secondary.index;
    manager.popout.open();
    send("output-popout-ready", { data: { type: "output-popout-ready", instance: "wrong-session" } });
    assert.equal(manager.popout.isDetached(), false);
    if (failure) {
      const query = popup.document.querySelector.bind(popup.document);
      popup.document.querySelector = (selector) => selector === "#secondaryBuffer" ? null : query(selector);
    }
    send("output-popout-ready");
    if (failure) {
      assert.match(messages.at(-1), /could not load.*remains docked/);
      const [message, error] = warn.mock.calls.at(-1)?.arguments ?? [];
      assert.match(message, /attach output pop-out/);
      assert.match(error?.message, /did not load its display/);
    } else {
      send("output-popout-closing");
    }
    assert.equal(focus.mock.callCount(), 0);
    assert.equal(popup.closed, true);
    assert.equal(manager.views.secondary.index, index);
    assert.equal(manager.views.secondary.win, win);
    assert.equal(manager.history.length, 1);
  }
});

test("companion Find waits for the opener index and abandons a jump on redock", { timeout: 4000 }, async (t) => {
  const { manager, doc, popup, send, feed } = await companion(t);
  manager.updateSettings({ open: true, selected: ["team-chat"] });
  await feed("main needle\n[-][Team-Chat] first needle\n[-][Team-Chat] second needle\n");
  manager.popout.open();
  send("output-popout-ready");
  doc.querySelector("#lineBuffer").focus();
  const find = popup.document.querySelector("#button-output-find");
  const query = popup.document.querySelector("#output-find-query");
  const count = popup.document.querySelector("#output-find-count");
  const form = query.form;
  query.value = "needle";
  const counted = new Promise((resolve) => {
    const observer = new popup.MutationObserver(() => {
      if (count.textContent !== "1 of 2") return;
      observer.disconnect();
      resolve();
    });
    observer.observe(count, { childList: true });
    t.after(() => observer.disconnect());
  });
  find.click();
  await counted;
  const settle = () => form.dispatchEvent(new popup.Event("submit", { cancelable: true }));
  let index = Promise.withResolvers();
  const whenIndexed = t.mock.method(manager, "whenIndexed", () => index.promise);
  settle();
  assert.equal(whenIndexed.mock.callCount(), 1);
  assert.equal(manager.views.secondary.highlight, null);
  assert.equal(manager.activePanel, "main");
  index.resolve();
  await Promise.resolve();
  assert.equal(manager.activePanel, "secondary");
  assert.equal(count.textContent, "2 of 2");
  assert.equal(manager.views.secondary.highlight?.id, manager.history.next - 1);

  index = Promise.withResolvers();
  settle();
  assert.equal(whenIndexed.mock.callCount(), 2);
  manager.popout.redock({ focus: false });
  const highlight = manager.views.secondary.highlight;
  index.resolve();
  await Promise.resolve();
  assert.ok(manager.views.secondary.highlight === highlight, "a retired Find request must not overwrite the docked highlight");
});

test("a paused wrapped row keeps its anchor when the new host measures it shorter", async (t) => {
  const { manager, send, feed } = await companion(t);
  manager.updateSettings({ open: true, selected: ["team-chat"] });
  await feed(Array.from({ length: 500 }, (_, i) => "[-][Team-Chat] long row " + i).join("\n") + "\n");
  const view = manager.views.secondary;
  view.index.measure(249, 1000);
  view.jump(250);
  view.anchor.offset = 900;
  manager.popout.open(); send("output-popout-ready");
  const transferred = manager.views.secondary;
  transferred.index.measure(249, 18);
  transferred.render();
  assert.equal(transferred.anchor.id, 250);
  assert.ok(transferred.anchor.offset < 18);
  assert.ok(transferred.mounted.has(250));
});

test("standalone entry only announces to its same-origin opener and handles direct visits without a session", async (t) => {
  const { popup } = await companion(t);
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  globalThis.window = popup;
  globalThis.document = popup.document;
  try {
    const sent = [];
    popup.opener = { postMessage: (message, origin) => sent.push({ message, origin }) };
    await import("../../src/client/entrypoints/output-window.js?direct-visit");
    assert.deepEqual(sent, []);
    assert.match(popup.document.querySelector("#output-popout-status").textContent, /No active main client/);
    assert.equal(popup.document.querySelector("#inputBuffer"), null);
    popup.location.hash = "instance=expected-session";
    await import("../../src/client/entrypoints/output-window.js?companion-visit");
    popup.dispatchEvent(new popup.Event("pagehide"));
    popup.dispatchEvent(new popup.Event("pagehide"));
    assert.deepEqual(sent.map((value) => value.message.type), ["output-popout-ready", "output-popout-closing"]);
    for (const value of sent) {
      assert.equal(value.origin, "https://example.com");
      assert.equal(value.message.instance, "expected-session");
    }
  } finally {
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
  }
});
