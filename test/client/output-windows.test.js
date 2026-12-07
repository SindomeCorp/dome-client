import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { createOutputApp } from "../../test-support/output-app.js";
import { setupOutputToolbar } from "../../src/client/features/output-windows/toolbar.js";
import { VirtualOutputView } from "../../src/client/features/output-windows/virtual-view.js";
import { recordText } from "../../src/client/features/output-windows/history.js";
import { exportSnapshot } from "../../src/client/features/output-windows/history-tools.js";
import { bindToggleOverlayButton, clearClientBuffer } from "../../src/client/features/terminal/button-workflows.js";
import { buildExportPayload, importClientOptionsJson } from "../../src/client/features/options/client-options-import-export-ui.js";
import { copyOutputSelection } from "../../src/client/features/output-windows/selection.js";
import { outputWindowDefaults } from "../../src/shared/output-windows.js";

test("splits route future output and closing restores chronology; reopening starts empty", async (t) => {
  const { manager, feed } = await createOutputApp(t);
  await feed("before\n[-][Team-Chat] before selection\n");
  manager.updateSettings({ selected: ["team-chat"] });
  await feed("[-][Team-Chat] while closed\n");
  assert.equal(manager.views.secondary.index.length, 0);
  manager.updateSettings({ open: true });
  await feed("main one\n\u001b[31m[-][Team-Chat] moved\u001b[0m\nmain two\n");
  assert.equal(manager.views.main.index.length, 5);
  assert.equal(manager.views.secondary.index.length, 1);
  assert.equal(recordText(manager.views.secondary.index.at(0)), "[-][Team-Chat] moved");
  manager.updateSettings({ selected: [] });
  await feed("[-][Team-Chat] stays in main\n");
  assert.equal(manager.views.secondary.index.length, 1);
  manager.views.main.setPaused(true);
  manager.updateSettings({ open: false });
  await manager.idle();
  assert.equal(manager.views.secondary.index.length, 0);
  assert.equal(manager.views.main.unread, 0);
  assert.deepEqual(Array.from({ length: manager.views.main.index.length }, (_, i) => recordText(manager.views.main.index.at(i))), [
    "before", "[-][Team-Chat] before selection", "[-][Team-Chat] while closed", "main one",
    "[-][Team-Chat] moved", "main two", "[-][Team-Chat] stays in main"
  ]);
  manager.updateSettings({ open: true });
  await manager.idle();
  assert.equal(manager.views.secondary.index.length, 0);
});

test("managed output placement updates the divider and restores main as active when closed", async (t) => {
  const stored = { ...outputWindowDefaults(), secondarySize: 37.5 };
  const { manager, doc } = await createOutputApp(t, { stored });
  const workspace = doc.querySelector("#output-workspace");
  const divider = doc.querySelector("#output-divider");
  const split = doc.querySelector("#button-output-split");
  const panel = doc.querySelector("#output-secondary-panel");
  const verify = (open) => {
    assert.equal(workspace.classList.contains("split-open"), open);
    assert.equal(divider.classList.contains("hide"), !open);
    assert.equal(panel.classList.contains("hide"), !open);
    assert.equal(split.textContent, open ? "CLOSE SPLIT" : "SPLIT");
    assert.equal(split.getAttribute("aria-expanded"), String(open));
  };
  verify(false);
  for (const [position, orientation] of [["left", "vertical"], ["right", "vertical"], ["top", "horizontal"], ["bottom", "horizontal"]]) {
    manager.updateSettings({ open: true, position });
    verify(true);
    assert.equal(workspace.dataset.position, position);
    assert.equal(workspace.style.getPropertyValue("--secondary-size"), "37.5%");
    assert.equal(divider.getAttribute("aria-orientation"), orientation);
    assert.equal(divider.getAttribute("aria-valuenow"), "38");
  }
  doc.querySelector("[data-output-pause=secondary]").click();
  assert.equal(manager.activePanel, "secondary");
  manager.updateSettings({ open: false });
  verify(false);
  assert.equal(manager.activePanel, "main");
});

test("managed output placement supports clients without mini controls", async (t) => {
  const { manager, doc } = await createOutputApp(t, { showReporter: false });
  assert.equal(doc.querySelector("#button-output-split"), null);
  manager.updateSettings({ open: true, position: "bottom" });
  assert.equal(doc.querySelector("#output-workspace").classList.contains("split-open"), true);
  assert.equal(doc.querySelector("#output-divider").getAttribute("aria-orientation"), "horizontal");
  manager.updateSettings({ open: false });
  assert.equal(doc.querySelector("#output-secondary-panel").classList.contains("hide"), true);
});

test("output presentation refreshes each pane only when its rendering preferences change", async (t) => {
  const { manager, client, doc, feed } = await createOutputApp(t);
  const { main, secondary } = manager.views;
  const mainRefresh = t.mock.method(main, "refreshPresentation");
  const secondaryRefresh = t.mock.method(secondary, "refreshPresentation");
  const refreshCounts = () => [mainRefresh.mock.callCount(), secondaryRefresh.mock.callCount()];
  main.element.className = "menloText colorset-acid";
  main.element.style.fontSize = "14pt";
  main.element.style.backgroundColor = "rgb(11, 22, 33)";
  main.element.style.color = "rgb(44, 55, 66)";
  const style = doc.createElement("style");
  style.textContent = ".colorset-snow { background-color: rgb(241, 242, 243); color: rgb(37, 38, 39); }";
  doc.head.append(style);
  Object.assign(client.preferences, {
    lineBufferFont: "menlo", colorSet: "acid",
    secondaryLineBufferFont: "courier", secondaryColorSet: "snow", secondaryLineBufferFontSizePt: 16
  });
  manager.refreshPresentation();
  assert.deepEqual(refreshCounts(), [1, 1]);
  assert.equal(main.element.className, "menloText colorset-acid");
  assert.equal(main.element.style.fontSize, "14pt");
  assert.equal(secondary.element.className, "courierText colorset-snow");
  assert.equal(secondary.element.style.fontSize, "16pt");
  const panel = secondary.element.closest(".output-panel");
  assert.equal(manager.workspace.style.getPropertyValue("--output-background"), "rgb(11, 22, 33)");
  assert.equal(manager.workspace.style.getPropertyValue("--output-foreground"), "rgb(44, 55, 66)");
  assert.equal(panel.style.getPropertyValue("--output-background"), "rgb(241, 242, 243)");
  assert.equal(panel.style.getPropertyValue("--output-foreground"), "rgb(37, 38, 39)");
  assert.equal(doc.querySelector("#browser-client").style.backgroundColor, "");
  manager.refreshPresentation();
  assert.deepEqual(refreshCounts(), [1, 1]);
  client.preferences.secondaryColorSet = "normal";
  manager.refreshPresentation();
  assert.equal(secondary.element.className, "courierText");
  assert.deepEqual(refreshCounts(), [1, 2]);
  client.preferences.imagePreview = !client.preferences.imagePreview;
  manager.refreshPresentation();
  assert.deepEqual(refreshCounts(), [2, 3]);
  client.preferences.sdwcNowrapBlocks = !client.preferences.sdwcNowrapBlocks;
  manager.refreshPresentation();
  assert.deepEqual(refreshCounts(), [3, 4]);

  main.unread = 7;
  manager.refreshPresentation();
  assert.equal(doc.querySelector("[data-output-unread=main]").textContent, "7 unread");

  await feed("first fixture row\nsecond fixture row\nthird fixture row\n");
  client.preferences.performanceBuffer = 2;
  manager.refreshPresentation();
  assert.deepEqual([...manager.history.snapshot()].map(recordText), ["second fixture row", "third fixture row"]);
});

test("local echo matching an active output filter stays in main", async (t) => {
  const { manager, feed } = await createOutputApp(t);
  const echo = "[-][Team-Chat] local echo";
  manager.updateSettings({ open: true, selected: ["team-chat"] });
  manager.appendLocal(echo, { echo: true });
  await feed("[-][Team-Chat] server output\n");
  const output = (pane) => {
    const { index } = manager.views[pane];
    return Array.from({ length: index.length }, (_, i) => recordText(index.at(i)));
  };
  assert.deepEqual(output("main"), [echo]);
  assert.deepEqual(output("secondary"), ["[-][Team-Chat] server output"]);
  assert.equal(manager.views.main.element.querySelector(".input-echo")?.textContent, echo);
  assert.equal(manager.views.secondary.element.querySelector(".input-echo"), null);
  const html = (await exportSnapshot(await manager.snapshot(), { client: manager.client })).join("");
  assert.ok(html.includes("<span class=\"input-echo\">[-][Team-Chat] local echo</span></div>"), "exported echo closes its span");
});

test("global and custom flags enforce policy without deleting saved rules", async (t) => {
  const stored = { ...outputWindowDefaults(), open: true, selected: ["custom-one", "grid-output"], custom: [{ id: "custom-one", name: "One", pattern: "chat" }] };
  const { manager, doc, feed } = await createOutputApp(t, { config: { enabled: false, customRegexEnabled: false }, stored });
  await feed("chat\n");
  assert.equal(manager.views.main.index.length, 1);
  assert.equal(manager.settings.custom.length, 1);
  assert.equal(manager.isSplitOpen(), false);
  assert.equal(doc.querySelector("#button-output-split").classList.contains("hide"), true);
  doc.querySelector("#button-output-find").click();
  assert.equal(doc.querySelector("#output-find").classList.contains("hide"), false);
  const imported = manager.importSettings({
    ...outputWindowDefaults(), custom: [{ id: "custom-two", name: "Two", pattern: "other" }], selected: ["custom-two"]
  });
  assert.equal(imported.skipped, 1);
  assert.equal(manager.settings.custom[0].id, "custom-one");
  assert.deepEqual(manager.settings.selected, ["custom-one"]);
  assert.equal(manager.importSettings({ version: 100 }).valid, false);
  assert.deepEqual(manager.settings.selected, ["custom-one"]);
});

test("nowrap blocks route intact, share pruning, and local echo joins the unified log", async (t) => {
  const { manager, client, feed } = await createOutputApp(t);
  client.preferences.sdwcNowrapBlocks = true;
  manager.updateSettings({ open: true, selected: ["team-chat"] });
  await feed("#$# SDWC-START-NOWRAP\n[-][Team-Chat] table\nsecond row\n#$# SDWC-END-NOWRAP\n[-][Team-Chat] routed\n");
  manager.appendLocal(">look\n", { echo: true });
  await manager.idle();
  assert.equal(manager.views.main.index.length, 1);
  assert.equal(manager.views.secondary.index.length, 3);
  const html = (await exportSnapshot(await manager.snapshot(), { client })).join("");
  assert.ok(html.indexOf("table") < html.indexOf("routed"));
  assert.ok(html.indexOf("routed") < html.indexOf("&gt;look"));
  client.preferences.performanceBuffer = 2;
  manager.prune();
  await manager.idle();
  assert.equal(manager.history.length, 2);
  clearClientBuffer(client);
  assert.equal(manager.history.length, 0);
  assert.equal(manager.settings.open, true);
  await feed("after clear\n");
  assert.equal(manager.views.main.index.length, 1);
  assert.equal(recordText(manager.views.main.index.at(0)), "after clear");
});

test("pruning an arriving nowrap block across local echo never retains its suffix", async (t) => {
  const { manager, client, feed } = await createOutputApp(t);
  client.preferences.performanceBuffer = 4;
  await feed("#$# SDWC-START-NOWRAP\nmap one\nmap two\nmap three\n");
  manager.appendLocal(">look\n", { echo: true });
  await manager.idle();
  await feed("map four\nmap five\nmap six\n#$# SDWC-END-NOWRAP\nafter\n");
  assert.deepEqual([...manager.history.snapshot()].map(recordText), ["after"]);
  assert.equal(manager.views.main.index.length, 1);
});

test("a yielded output index finishes without another socket message", async (t) => {
  const { client, manager, win } = await createOutputApp(t);
  const timers = new Map();
  let timerId = 0;
  let elapsed = 0;
  t.mock.method(win.performance, "now", () => elapsed);
  t.mock.method(win, "setTimeout", (callback) => {
    timers.set(--timerId, callback);
    return timerId;
  });
  const view = manager.views.main;
  const append = view.append.bind(view);
  t.mock.method(view, "append", (record, live) => {
    // Simulate reaching the eight millisecond budget at the 64th row.
    elapsed += 8 / 64;
    return append(record, live);
  });

  const lines = Array.from({ length: 70 }, (_, index) => "output " + (index + 1));
  client.parseSocketData(lines.join("\n") + "\n");
  await manager.inputQueue.idle();
  const firstSlice = timers.get(manager.indexTimer);
  assert.ok(firstSlice, "socket output must schedule an index update");
  let indexed = false;
  manager.whenIndexed().then(() => { indexed = true; });
  firstSlice();
  await Promise.resolve();
  assert.equal(indexed, false);
  assert.equal(view.index.length, 64, "indexing should yield when the batch reaches its time budget");
  const nextSlice = timers.get(manager.indexTimer);
  assert.ok(nextSlice, "remaining output must schedule a continuation");
  nextSlice();
  await Promise.resolve();
  assert.equal(indexed, true);
  assert.equal(view.index.length, lines.length);
  assert.equal(recordText(view.index.at(lines.length - 1)), lines.at(-1));
  assert.equal(manager.indexTimer, null, "finished output needs no further indexing");
});

test("a socket batch indexes routed nowrap rows and ordinary output in their respective panes", async (t) => {
  const { client, manager, win } = await createOutputApp(t);
  client.preferences.sdwcNowrapBlocks = true;
  manager.updateSettings({ open: true, selected: ["team-chat"] });
  await manager.idle();
  const timers = new Map();
  let timerId = 0;
  t.mock.method(win, "setTimeout", (callback) => {
    timers.set(--timerId, callback);
    return timerId;
  });

  client.parseSocketData("#$# SDWC-START-NOWRAP\n[-][Team-Chat] table\ncontinued\n#$# SDWC-END-NOWRAP\nordinary\n");
  await manager.inputQueue.idle();
  await Promise.all([...manager.pending]);
  const indexOutput = timers.get(manager.indexTimer);
  assert.ok(indexOutput, "routed output must schedule an index update");
  indexOutput();

  const { main, secondary } = manager.views;
  assert.equal(main.index.length, 1);
  assert.equal(recordText(main.index.at(0)), "ordinary");
  assert.equal(secondary.index.length, 2);
  assert.equal(recordText(secondary.index.at(0)), "[-][Team-Chat] table");
  assert.equal(recordText(secondary.index.at(1)), "continued");
});

test("a Find snapshot queued with incoming output settles at its requested boundary", async (t) => {
  const { client, manager } = await createOutputApp(t);
  const controller = new AbortController();
  t.after(() => controller.abort());
  let snapshot;
  let error;
  const row = manager.history.next;
  client.parseSocketData("first row\nsecond row\nthird row\n");
  manager.snapshot(controller.signal, row + 1, row + 1).then(
    (value) => { snapshot = value; },
    (reason) => { error = reason; }
  );
  await manager.inputQueue.idle();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(error, undefined);
  assert.ok(snapshot, "the queued snapshot must settle after its input boundary");
  assert.deepEqual([...snapshot].map(recordText), ["second row"]);
});

test("mounted rows stay bounded; offscreen history remains copyable", async (t) => {
  const { manager, doc, feed } = await createOutputApp(t);
  await feed(Array.from({ length: 20_000 }, (_, i) => "line " + i).join("\n") + "\n");
  assert.equal(manager.history.length, 20_000);
  assert.ok(doc.querySelectorAll("[data-output-id]").length < 150);
  manager.views.main.jump(100);
  manager.views.main.render();
  assert.ok(manager.views.main.mounted.has(100));
  assert.ok(doc.querySelectorAll("[data-output-id]").length < 150);
  const copied = await copyOutputSelection(await manager.snapshot(undefined, 100, 102), { start: { id: 100, offset: 0 }, end: { id: 102, offset: 8 } });
  assert.equal(copied, "line 99\nline 100\nline 101");
});

test("pause, unread, row navigation and keyboard resizing are independent", async (t) => {
  const { manager, doc, win, feed } = await createOutputApp(t);
  manager.updateSettings({ open: true, selected: ["team-chat"], position: "bottom" });
  await feed("main\n[-][Team-Chat] chat\n");
  doc.querySelector("[data-output-pause=secondary]").click();
  await feed("main two\n[-][Team-Chat] chat two\n");
  assert.equal(manager.views.secondary.paused, true);
  assert.equal(manager.views.main.paused, false);
  assert.equal(manager.views.secondary.unread, 1);
  assert.match(doc.querySelector("[data-output-unread=secondary]").textContent, /1 unread/);
  manager.togglePause();
  assert.equal(manager.views.secondary.paused, false);
  const divider = doc.querySelector("#output-divider");
  divider.dispatchEvent(new win.KeyboardEvent("keydown", { key: "End", bubbles: true }));
  assert.equal(manager.settings.secondarySize, 85);
  divider.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Home", bubbles: true }));
  assert.equal(manager.settings.secondarySize, 15);
  divider.dispatchEvent(new win.KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
  assert.equal(manager.settings.secondarySize, 17);
  manager.views.main.element.dispatchEvent(new win.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
  assert.equal(manager.views.main.paused, true);
  assert.ok(manager.views.main.mounted.has(Number(doc.activeElement.dataset.outputId)));
  doc.querySelector("#button-output-configure").click();
  assert.equal(manager.client.clientOptionsOverlay.classList.contains("hide"), false);
});

test("split drag termination persists the latest size once before the next frame", async (t) => {
  for (const end of ["pointerup", "pointercancel", "lostpointercapture"]) {
    await t.test(end, async (t) => {
      const { doc, manager, memory, storage, win } = await createOutputApp(t);
      manager.updateSettings({ open: true, position: "left", secondarySize: 30 });
      const divider = doc.querySelector("#output-divider");
      const send = (type, clientX = 0) =>
        divider.dispatchEvent(new win.MouseEvent(type, { bubbles: true, cancelable: true, clientX }));

      // Exercise the fallback in a host without the optional pointer capture API.
      Object.defineProperty(divider, "setPointerCapture", { value: undefined });
      t.mock.method(manager.workspace, "getBoundingClientRect", () => new win.DOMRect(0, 0, 100, 80));
      const schedule = t.mock.method(win, "requestAnimationFrame", () => 71);
      const cancel = t.mock.method(win, "cancelAnimationFrame", () => {});
      const save = t.mock.method(storage, "put");
      send(end);
      assert.equal(save.mock.callCount(), 0, "ending without an active drag must not store anything");

      assert.equal(send("pointerdown"), false);
      send("pointermove", 41);
      send("pointermove", 50);
      assert.equal(schedule.mock.callCount(), 1, "pointer moves in one frame must coalesce");
      assert.equal(divider.getAttribute("aria-valuenow"), "30");
      assert.equal(save.mock.callCount(), 0);

      send(end);
      assert.equal(cancel.mock.callCount(), 1);
      assert.deepEqual(cancel.mock.calls[0].arguments, [71]);
      assert.equal(divider.getAttribute("aria-valuenow"), "50");
      assert.equal(memory.get("dc-output-windows").secondarySize, 50);
      assert.equal(save.mock.callCount(), 1);
      send("pointermove", 72);
      send(end);
      assert.equal(save.mock.callCount(), 1);
      assert.equal(divider.getAttribute("aria-valuenow"), "50");
    });
  }
});

test("only main unread label width changes remeasure the toolbar", async (t) => {
  const { manager, doc, feed } = await createOutputApp(t);
  manager.updateSettings({ open: true, selected: ["team-chat"] });
  await feed("main\n[-][Team-Chat] secondary\n");
  manager.views.main.setPaused(true);
  manager.views.secondary.setPaused(true);
  const resize = t.mock.method(manager.toolbar, "resize");
  const main = doc.querySelector("[data-output-unread=main]");
  const secondary = doc.querySelector("[data-output-unread=secondary]");

  await feed("first unread\n");
  assert.equal(main.textContent, "1 unread");
  assert.equal(resize.mock.callCount(), 1);
  await feed("more unread\n".repeat(8));
  assert.equal(main.textContent, "9 unread");
  assert.equal(resize.mock.callCount(), 1);
  await feed("tenth unread\n");
  assert.equal(main.textContent, "10 unread");
  assert.equal(resize.mock.callCount(), 2);

  await feed("[-][Team-Chat] unread secondary\n".repeat(10));
  assert.equal(secondary.textContent, "10 unread");
  assert.equal(resize.mock.callCount(), 2);
  manager.views.main.setPaused(false);
  assert.equal(main.textContent, "");
  assert.equal(resize.mock.callCount(), 3);
});

test("custom rule UI validates, tests, edits and confirms removal", async (t) => {
  const { manager, doc, win } = await createOutputApp(t);
  doc.querySelector("[data-filter-group=custom]").click();
  const name = doc.querySelector("#output-rule-name");
  const pattern = doc.querySelector("#output-rule-pattern");
  name.value = "Messages";
  pattern.value = "[";
  doc.querySelector("#output-rule-form").dispatchEvent(new win.Event("submit", { cancelable: true }));
  assert.equal(manager.settings.custom.length, 0);
  assert.ok(doc.querySelector("#output-rule-error").textContent);
  pattern.value = "^hello";
  doc.querySelector("#output-rule-case").checked = true;
  doc.querySelector("#output-rule-sample").value = "HELLO there\nno match";
  doc.querySelector("#output-rule-test").click();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.match(doc.querySelector("#output-rule-test-result").textContent, /✓ 1: HELLO/);
  doc.querySelector("#output-rule-form").dispatchEvent(new win.Event("submit", { cancelable: true }));
  assert.equal(manager.settings.custom.length, 1);
  assert.equal(manager.settings.selected.length, 0);
  doc.querySelector("#output-custom-rules input").click();
  assert.equal(manager.settings.selected.length, 1);
  doc.querySelector("#output-custom-rules button").click();
  assert.equal(name.value, "Messages");
  name.value = "Renamed";
  doc.querySelector("#output-rule-form").dispatchEvent(new win.Event("submit", { cancelable: true }));
  assert.equal(manager.settings.custom[0].name, "Renamed");
  win.confirm = () => false;
  doc.querySelector("[aria-label='Delete Renamed']").click();
  assert.equal(manager.settings.custom.length, 1);
  win.confirm = () => true;
  doc.querySelector("[aria-label='Delete Renamed']").click();
  assert.equal(manager.settings.custom.length, 0);
  assert.equal(manager.settings.selected.length, 0);
});

test("custom filter preview skips invalid drafts and clears feedback when editing or saving", async (t) => {
  const { manager, doc, win } = await createOutputApp(t);
  doc.querySelector("[data-filter-group=custom]").click();
  const form = doc.querySelector("#output-rule-form");
  const name = doc.querySelector("#output-rule-name");
  const pattern = doc.querySelector("#output-rule-pattern");
  const sample = doc.querySelector("#output-rule-sample");
  const preview = doc.querySelector("#output-rule-test");
  const result = doc.querySelector("#output-rule-test-result");
  const error = doc.querySelector("#output-rule-error");
  const submit = () => form.dispatchEvent(new win.Event("submit", { cancelable: true }));
  const match = t.mock.method(manager.runner, "match", async () => [true, false, true]);
  const uuid = t.mock.method(win.crypto, "randomUUID", () => "ad1f8b31-bd33-4d25-a5d2-806f749c5c42");

  name.value = "Example";
  pattern.value = "[";
  preview.click();
  assert.match(error.textContent, /invalid/i);
  assert.equal(match.mock.callCount(), 0);
  assert.equal(result.textContent, "");

  pattern.value = "^MATCH";
  sample.value = "MATCH first\r\nskip\rMATCH last";
  preview.click();
  assert.equal(error.textContent, "");
  assert.equal(result.textContent, "Testing…");
  assert.deepEqual(match.mock.calls[0].arguments[0], ["MATCH first", "skip", "MATCH last"]);
  await Promise.resolve();
  assert.equal(result.textContent, "✓ 1: MATCH first\n– 2: skip\n✓ 3: MATCH last");
  assert.equal(submit(), false, "prevent the form from navigating");
  assert.deepEqual([name.value, pattern.value, sample.value, result.textContent, error.textContent], ["", "", "", "", ""]);
  assert.equal(manager.settings.custom[0].id, "custom-ad1f8b31-bd33-4d25-a5d2-806f749c5c42");

  const row = doc.querySelector("#output-custom-rules .output-rule");
  assert.deepEqual([...row.querySelectorAll("button")].map((button) => [button.type, button.textContent]), [["button", "Edit"], ["button", "×"]]);
  manager.runner.suspended.add(manager.settings.custom[0].id);
  manager.options.refresh();
  assert.match(doc.querySelector("#output-custom-rules label").textContent, /suspended; edit or toggle to retry/);
  doc.querySelector("[aria-label='Edit Example']").click();
  const issued = uuid.mock.callCount();
  preview.click();
  await Promise.resolve();
  assert.equal(uuid.mock.callCount(), issued, "preview keeps the ID of the filter being edited");
  assert.equal(doc.querySelector("#output-rule-save").textContent, "Save filter");
  assert.equal(result.textContent, "✓ 1: ");
  doc.querySelector("#output-rule-cancel").click();
  assert.equal(result.textContent, "");
  assert.equal(doc.querySelector("#output-rule-save").textContent, "Add filter");
  assert.equal(manager.settings.custom[0].name, "Example");

  doc.querySelector("[aria-label='Edit Example']").click();
  preview.click();
  const older = match.mock.calls.at(-1).arguments[2].signal;
  preview.click();
  const newer = match.mock.calls.at(-1).arguments[2].signal;
  assert.equal(older.aborted, true, "retesting supersedes the previous preview");
  assert.equal(newer.aborted, false);
  doc.querySelector("[aria-label='Edit Example']").click();
  assert.equal(newer.aborted, true, "opening a saved draft discards its previous preview");
  await Promise.resolve();
  assert.equal(result.textContent, "");
});

test("output layout controls open, reposition, and close without prompting while already single", async (t) => {
  const { manager, doc, win } = await createOutputApp(t);
  const layout = doc.querySelector("#output-layout");
  const confirm = t.mock.method(win, "confirm", () => true);
  const change = (position) => {
    layout.value = position;
    layout.dispatchEvent(new win.Event("change", { bubbles: true }));
  };
  assert.equal(layout.value, "single");
  change("single");
  assert.equal(manager.isSplitOpen(), false);
  assert.equal(confirm.mock.callCount(), 0);
  for (const position of ["bottom", "left"]) {
    change(position);
    assert.equal(manager.isSplitOpen(), true);
    assert.equal(manager.settings.position, position);
    assert.equal(layout.value, position);
    assert.equal(confirm.mock.callCount(), 0);
  }
  change("single");
  assert.equal(manager.isSplitOpen(), false);
  assert.equal(confirm.mock.callCount(), 1);
  assert.equal(layout.value, "single");
});

test("deleting custom rules clears only the draft for the deleted rule", async (t) => {
  const stored = {
    ...outputWindowDefaults(),
    custom: [
      { id: "custom-alpha", name: "Alpha", pattern: "^alpha" },
      { id: "custom-beta", name: "Beta", pattern: "^beta", ignoreCase: true }
    ],
    selected: ["custom-alpha", "custom-beta"]
  };
  const { manager, doc, memory, win } = await createOutputApp(t, { stored });
  doc.querySelector("[data-filter-group=custom]").click();
  const name = doc.querySelector("#output-rule-name");
  const pattern = doc.querySelector("#output-rule-pattern");
  const ignoreCase = doc.querySelector("#output-rule-case");
  const error = doc.querySelector("#output-rule-error");
  const save = doc.querySelector("#output-rule-save");
  const cancel = doc.querySelector("#output-rule-cancel");

  doc.querySelector("[aria-label='Edit Alpha']").click();
  assert.equal(doc.activeElement, name);
  pattern.value = "[";
  doc.querySelector("#output-rule-test").click();
  assert.match(error.textContent, /invalid/i);

  doc.querySelector("[aria-label='Edit Beta']").click();
  assert.equal(doc.activeElement, name);
  assert.equal(error.textContent, "");
  assert.deepEqual([name.value, pattern.value, ignoreCase.checked], ["Beta", "^beta", true]);
  name.value = "Unsaved draft";

  let prompt;
  win.confirm = (message) => { prompt = message; return false; };
  doc.querySelector("[aria-label='Delete Alpha']").click();
  assert.match(prompt, /Alpha/);
  assert.deepEqual(manager.settings.selected, stored.selected);
  assert.equal(name.value, "Unsaved draft");

  win.confirm = () => true;
  doc.querySelector("[aria-label='Delete Alpha']").click();
  assert.deepEqual(manager.settings.selected, ["custom-beta"]);
  assert.deepEqual(manager.settings.custom.map(({ id }) => id), ["custom-beta"]);
  assert.equal(name.value, "Unsaved draft");
  assert.equal(save.textContent, "Save filter");
  assert.equal(cancel.classList.contains("hide"), false);

  doc.querySelector("[aria-label='Delete Beta']").click();
  assert.deepEqual(manager.settings.custom, []);
  assert.deepEqual(manager.settings.selected, []);
  assert.deepEqual(memory.get("dc-output-windows").selected, []);
  assert.deepEqual([name.value, pattern.value, ignoreCase.checked], ["", "", false]);
  assert.equal(save.textContent, "Add filter");
  assert.equal(cancel.classList.contains("hide"), true);
});

test("discarding custom filter previews releases routing work without disabling the saved rule", { timeout: 5000 }, async (t) => {
  let next = Promise.withResolvers();
  const { manager, doc, win, client, messages } = await createOutputApp(t, {
    workerFactory() {
      let receive;
      return {
        addEventListener(type, listener) { if (type === "message") receive = listener; },
        postMessage(request) {
          const reply = (response) => receive({ data: { id: request.id, ...response } });
          next.resolve({ request, reply });
          next = Promise.withResolvers();
        },
        terminate() {}
      };
    }
  });
  const post = (trigger) => {
    const request = next.promise;
    trigger();
    return request;
  };
  const rule = { id: "custom-saved", name: "Saved rule", pattern: "^live", ignoreCase: false };
  manager.updateSettings({ open: true, selected: [rule.id], custom: [rule] });
  doc.querySelector("[data-filter-group=custom]").click();

  const edit = () => doc.querySelector("[aria-label='Edit Saved rule']").click();
  const testPreview = () => doc.querySelector("#output-rule-test").click();
  const sample = doc.querySelector("#output-rule-sample");
  const result = doc.querySelector("#output-rule-test-result");
  const liveBefore = await post(() => client.parseSocketData("live before\n"));
  assert.deepEqual(liveBefore.request.lines, ["live before"]);

  edit();
  sample.value = "live queued sample";
  testPreview();
  assert.equal(manager.runner.pendingLines, 2);
  doc.querySelector("#output-rule-cancel").click();
  assert.equal(manager.runner.pendingLines, 1, "canceled preview should leave only the real output pending");
  liveBefore.reply({ matches: [true] });
  await manager.idle();
  assert.equal(manager.runner.pendingLines, 0);

  edit();
  sample.value = "live active sample";
  const preview = await post(testPreview);
  assert.deepEqual(preview.request.lines, ["live active sample"]);
  assert.equal(manager.runner.pendingLines, 1);
  sample.value = "changed sample";
  sample.dispatchEvent(new win.Event("input", { bubbles: true }));
  assert.equal(manager.runner.pendingLines, 0, "edited input should release the active preview");
  preview.reply({ error: "Discarded preview should not suspend the saved rule" });
  assert.equal(manager.runner.suspended.has(rule.id), false);
  assert.equal(messages.length, 0);
  assert.equal(result.textContent, "");

  const liveAfter = await post(() => client.parseSocketData("live after\n"));
  assert.deepEqual(liveAfter.request.lines, ["live after"]);
  assert.deepEqual(liveAfter.request.rules.map(({ id }) => id), [rule.id]);
  liveAfter.reply({ matches: [true] });
  await manager.idle();
  assert.equal(manager.runner.pendingLines, 0);
  const index = manager.views.secondary.index;
  assert.deepEqual(Array.from({ length: index.length }, (_, i) => recordText(index.at(i))), ["live before", "live after"]);

  const failing = await post(() => client.parseSocketData("live failure\n"));
  failing.reply({ activeRule: rule.id });
  failing.reply({ error: "Fixture rule was suspended." });
  await manager.idle();
  assert.equal(manager.runner.suspended.has(rule.id), true);
  const layout = doc.querySelector("#output-layout");
  layout.value = "top";
  layout.dispatchEvent(new win.Event("change"));
  assert.equal(manager.runner.suspended.has(rule.id), true, "a layout change must not re-enable a suspended filter");

  const saved = doc.querySelector("#client-options-save-indicator");
  saved.classList.add("hide");
  edit();
  doc.querySelector("#output-rule-pattern").value = "^recovered";
  doc.querySelector("#output-rule-form").dispatchEvent(new win.Event("submit", { cancelable: true }));
  assert.equal(saved.classList.contains("hide"), false);
  assert.equal(manager.runner.suspended.has(rule.id), false);
  const recovered = await post(() => client.parseSocketData("recovered output\n"));
  assert.deepEqual(recovered.request.rules, [{ ...rule, pattern: "^recovered" }]);
  recovered.reply({ matches: [true] });
  await manager.idle();
  assert.equal(recordText(index.at(index.length - 1)), "recovered output");
});

test("preference exports round-trip output windows and older files preserve them", async (t) => {
  const { manager } = await createOutputApp(t);
  const custom = { id: "custom-export", name: "Exported filter", pattern: "^fixture" };
  manager.updateSettings({ position: "top", selected: ["ooc-chat", custom.id], custom: [custom] });
  const options = { options: {}, get() {} };
  const actions = {
    getOutputWindows: () => manager.settings, importOutputWindows: (value) => manager.importSettings(value),
    appendOutput() {}, scrollBuffer() {}
  };
  const payload = buildExportPayload({ options, actions });
  assert.equal(payload.outputWindows.position, "top");
  manager.resetSettings();
  await importClientOptionsJson({ file: { text: async () => JSON.stringify(payload) }, options, actions, applyOptionValue() {}, refreshClientOptions() {}, showToast() {} });
  assert.equal(manager.settings.position, "top");
  assert.deepEqual(manager.settings.custom, [{ ...custom, ignoreCase: false }]);
  assert.deepEqual(manager.settings.selected, ["ooc-chat", custom.id]);
  await importClientOptionsJson({ file: { text: async () => JSON.stringify({ preferences: {} }) }, options, actions, applyOptionValue() {}, refreshClientOptions() {}, showToast() {} });
  assert.equal(manager.settings.position, "top");
  assert.equal(manager.importSettings({ version: 100 }).valid, false);
  assert.equal(manager.settings.position, "top");
});

test("rendered output keeps ANSI references, host links, and plain text in order", async (t) => {
  const { manager, feed } = await createOutputApp(t);
  const first = "before #123 \u001b[31m$alpha_2 #456\u001b[0m https://fixture.invalid/doc?a=1&b=2 end $beta_3";
  const second = "[host=192.0.2.1] [HOST=fixture.invalid] [host=192.0.2.1] [host=unknown]";
  await feed(first + "\n" + second + "\n\n");
  const [links, hosts, blank] = manager.views.main.element.querySelectorAll("[data-output-id]");
  assert.equal(links.textContent, "before #123 $alpha_2 #456 https://fixture.invalid/doc?a=1&b=2 end $beta_3");
  assert.deepEqual([...links.querySelectorAll(".all-copy")].map((span) => span.textContent), ["#123", "$alpha_2", "#456", "$beta_3"]);
  const anchor = links.querySelector("a");
  assert.equal(anchor.getAttribute("href"), "https://fixture.invalid/doc?a=1&b=2");
  assert.equal(anchor.getAttribute("rel"), "noopener noreferrer");
  assert.equal(anchor.getAttribute("target"), "_blank");
  assert.equal(links.querySelector("[data-output-media]"), null);
  assert.equal(hosts.textContent, "192.0.2.1 fixture.invalid 192.0.2.1 unknown");
  assert.deepEqual([...hosts.querySelectorAll("a")].map((link) => link.getAttribute("href")), [
    "https://whatismyipaddress.com/ip/192.0.2.1",
    "https://whatismyipaddress.com/hostname-ip?DOMAINNAME=fixture.invalid",
    "https://whatismyipaddress.com/ip/192.0.2.1"
  ]);
  assert.ok([...hosts.querySelectorAll("a")].every((link) => link.target === "_blank" && link.rel === "noopener noreferrer"));
  assert.deepEqual([...hosts.querySelectorAll("a")].map((link) => link.textContent), ["192.0.2.1", "fixture.invalid", "192.0.2.1"]);
  assert.ok(blank);
  assert.ok(blank.querySelector("br")?.parentElement === blank);
});

test("live and exported output keep media controls independent on one ANSI row", async (t) => {
  const { manager, client, doc, feed } = await createOutputApp(t);
  const image = "https://fixture.invalid/picture.png?a=1&b=2";
  const video = "https://fixture.invalid/movie.mp4";
  client.preferences.imagePreview = true;
  await feed("Media " + image + " \u001b[32m" + video + "\u001b[0m end\n");
  const row = manager.views.main.element.querySelector("[data-output-id]");
  const [first, second] = row.querySelectorAll("button[data-output-media]");
  const slots = [...row.querySelectorAll("[data-preview-for]")];
  assert.equal(slots.length, 2);
  assert.notEqual(first.dataset.outputMedia, second.dataset.outputMedia);
  assert.deepEqual(slots.map((slot) => slot.dataset.previewFor), [first.dataset.outputMedia, second.dataset.outputMedia]);
  assert.equal(first.dataset.outputUrl, image);
  assert.equal(second.dataset.outputUrl, video);
  assert.equal(first.getAttribute("aria-expanded"), "true");
  assert.equal(first.textContent, "▾");
  assert.equal(second.getAttribute("aria-expanded"), "true");
  assert.equal(slots[0].querySelector("img")?.getAttribute("src"), image);
  assert.equal(slots[1].querySelector("video source")?.getAttribute("src"), video);
  assert.equal(row.querySelector("template"), null);

  first.click();
  assert.equal(first.getAttribute("aria-expanded"), "false");
  assert.equal(first.textContent, "▸");
  assert.equal(slots[0].querySelector("img"), null);
  assert.equal(slots[0].textContent, "");
  assert.equal(slots[1].querySelector("video source")?.getAttribute("src"), video);
  first.click();
  assert.equal(first.getAttribute("aria-expanded"), "true");
  assert.equal(first.textContent, "▾");
  assert.equal(slots[0].querySelector("img")?.getAttribute("src"), image);

  const exported = doc.createElement("div");
  exported.innerHTML = (await exportSnapshot(await manager.snapshot(), { client })).join("");
  const exportedControls = [...exported.querySelectorAll("button[data-output-media]")];
  assert.deepEqual(exportedControls.map((button) => [button.getAttribute("aria-expanded"), button.textContent]), [["false", "▸"], ["false", "▸"]]);
  assert.equal(exported.querySelector("img, video"), null);
  const templates = [...exported.querySelectorAll("template")];
  assert.equal(templates.length, 2);
  for (const [index, button] of exportedControls.entries()) {
    const slot = button.nextElementSibling;
    assert.equal(slot?.dataset.previewFor, button.dataset.outputMedia);
    assert.ok(slot.nextElementSibling === templates[index], "the saved preview script reads the template after the slot");
  }
  assert.equal(templates[0].content.querySelector("img")?.getAttribute("src"), image);
  assert.equal(templates[1].content.querySelector("video source")?.getAttribute("src"), video);
});

test("preview IDs distinguish a later row from a multi-digit index in the first row", async (t) => {
  const { manager, feed } = await createOutputApp(t);
  const first = Array.from({ length: 11 }, (_, index) => "https://fixture.invalid/first-" + index + ".png");
  const last = "https://fixture.invalid/later.png";
  await feed([first.join(" "), ...Array.from({ length: 9 }, (_, index) => "plain " + index), last].join("\n") + "\n");
  const [firstRow, lastRow] = [1, 11].map((id) => manager.views.main.element.querySelector(`[data-output-id="${id}"]`));
  const a = firstRow.querySelectorAll("[data-output-media]")[10];
  const b = lastRow.querySelector("[data-output-media]");
  assert.ok(a && b);
  a.click();
  b.click();
  const images = [...manager.views.main.element.querySelectorAll("img")];
  assert.deepEqual(images.map((image) => image.getAttribute("src")), [first.at(-1), last]);
  assert.notEqual(images[0].id, images[1].id);
});

test("media mounts once and remounting historical rows does not retrigger alerts", async (t) => {
  const { manager, client, doc, feed } = await createOutputApp(t);
  let alerts = 0;
  client.alert = { active: true, pattern: /picture/, tone: { play: () => alerts++ } };
  client.windowAlert = () => {};
  client.preferences.imagePreview = true;
  await feed("picture https://example.com/picture.png\n");
  assert.equal(alerts, 1);
  assert.equal(doc.querySelectorAll("img").length, 1);
  const control = doc.querySelector("[data-output-media]");
  control.click();
  assert.equal(doc.querySelectorAll("img").length, 0);
  control.click();
  assert.equal(doc.querySelectorAll("img").length, 1);
  await feed(Array.from({ length: 500 }, (_, i) => "later " + i).join("\n") + "\n");
  assert.equal(doc.querySelectorAll("img").length, 0);
  manager.views.main.jump(1);
  manager.views.main.render();
  assert.equal(doc.querySelectorAll("img").length, 0);
  assert.equal(alerts, 1);
});

test("slow routing cannot retain a pruned backlog or delay current output behind discarded batches", async (t) => {
  const realSetTimeout = globalThis.setTimeout;
  // This worker only responds manually. Keep its watchdog from racing a slow test host.
  t.mock.method(globalThis, "setTimeout", (callback, delay, ...args) => {
    if (delay === 1000) return {};
    return realSetTimeout(callback, delay, ...args);
  });
  const sent = [];
  let worker;
  const { manager, client } = await createOutputApp(t, { workerFactory: () => worker = {
    addEventListener(name, listener) { this[name] = listener; },
    postMessage(message) { sent.push(message); },
    terminate() {}
  } });
  client.preferences.performanceBuffer = 10;
  manager.updateSettings({ open: true, selected: ["team-chat"] });
  client.parseSocketData(Array.from({ length: 50_000 }, (_, i) => "[-][Team-Chat] queued " + i).join("\n") + "\n");
  await manager.inputQueue.idle();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(manager.history.length, 10);
  assert.ok(manager.routing.size <= 2);
  assert.ok(manager.pending.size <= 2);
  assert.ok(manager.runner.pendingLines < 300);
  assert.equal(sent.length, 1, "obsolete queued work was never sent to the worker");
  worker.message({ data: { id: sent[0].id, matches: sent[0].lines.map(() => true) } });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(sent.length, 2, "the next batch is current output, not an old backlog");
  worker.message({ data: { id: sent[1].id, matches: sent[1].lines.map(() => true) } });
  await manager.idle();
  assert.equal(manager.views.secondary.index.length, 10);
  assert.equal(manager.views.main.index.length, 0);
  assert.equal(manager.pending.size, 0);
  manager.updateSettings({ open: false });
  await manager.idle();
  const html = (await exportSnapshot(await manager.snapshot(), { client })).join("");
  assert.equal(manager.views.main.index.length, 10);
  assert.equal((html.match(/queued 49999/g) || []).length, 1);
  assert.ok(html.indexOf("queued 49990") < html.indexOf("queued 49999"));
});

test("manual scrollback survives repaints and measurements until new output with auto-pause disabled", async (t) => {
  const { manager, client, feed } = await createOutputApp(t);
  await feed(Array.from({ length: 2000 }, (_, i) => "row " + i).join("\n") + "\n");
  manager.updateSettings({ open: true });
  await manager.idle();
  const view = manager.views.main;
  Object.defineProperties(view.element, {
    clientHeight: { value: 400 },
    scrollHeight: { get: () => view.index.total }
  });
  assert.equal(client.preferences.scrollUpToPause, false);
  view.render(); // Establish the painted tail position before the user's scroll.
  view.programmatic = false;
  view.element.scrollTop = 1000;
  view.onScroll();
  view.render();
  assert.equal(view.element.scrollTop, 1000);
  assert.equal(view.paused, false);
  const anchor = view.anchor.id;
  view.index.measure(0, 80);
  view.render();
  assert.equal(view.anchor.id, anchor);
  assert.ok(view.element.scrollTop < 2000);
  manager.updateSettings({ open: false });
  await manager.idle();
  view.render();
  assert.equal(view.following, false);
  assert.equal(view.anchor.id, anchor);
  assert.ok(view.element.scrollTop < 2000);
  await feed("new output\n");
  assert.equal(view.following, true);
  assert.ok(view.element.scrollTop > 2000);
  view.setPaused(true);
  const paused = view.element.scrollTop;
  await feed("paused output\n");
  assert.equal(view.element.scrollTop, paused);
});

test("clearing resets spacer heights and the expected native position before new output", async (t) => {
  const { manager, feed } = await createOutputApp(t);
  await feed(Array.from({ length: 500 }, (_, i) => "row " + i).join("\n") + "\n");
  const view = manager.views.main;
  assert.ok(parseFloat(view.top.style.height) > 0);
  manager.clear();
  assert.equal(view.top.style.height, "0px");
  assert.equal(view.bottom.style.height, "0px");
  assert.equal(view.element.scrollTop, 0);
  assert.equal(view.expectedScrollTop, 0);
  view.onScroll();
  assert.equal(view.following, true, "the browser clamp after clearing must not leave following mode");
  manager.updateSettings({ open: true, position: "left", selected: ["team-chat"] });
  await feed("new main\n[-][Team-Chat] new secondary\n");
  for (const panel of Object.values(manager.views)) assert.equal(panel.following, true);
});

test("forward adjustments during content growth keep following but a later upward gesture pauses", async (t) => {
  const { manager, client, doc, win, feed } = await createOutputApp(t);
  client.preferences.autoScroll = "dbl";
  client.preferences.scrollUpToPause = true;
  manager.updateSettings({ open: true, selected: ["team-chat"] });
  await feed(Array.from({ length: 1000 }, (_, i) => "main " + i + "\n[-][Team-Chat] secondary " + i).join("\n") + "\n");
  for (const view of Object.values(manager.views)) {
    Object.defineProperties(view.element, {
      clientHeight: { value: 400 },
      scrollHeight: { get: () => view.index.total + 25 }
    });
    view.element.style.padding = "10px 0 15px";
    view.setPaused(false);
    view.render();
    const before = view.element.scrollTop;
    // Mimic the headed Firefox trace: the scroll surface grows by a media
    // preview, then the native viewport advances by a fraction of one pixel.
    view.index.measure(view.index.length - 1, 268);
    doc.querySelector("#inputBuffer").dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
    view.element.scrollTop = before + 0.625;
    view.onScroll();
    assert.equal(view.paused, false, "a forward adjustment must not trigger Scroll Up to Pause");
    assert.equal(view.following, true, "following should survive temporary distance from the new bottom");
    view.render();
    assert.equal(view.element.scrollTop, view.index.total - view.viewportHeight());
    view.element.scrollTop -= 0.25;
    view.onScroll();
    assert.equal(view.paused, true, "genuine upward movement still pauses immediately");
    doc.querySelector("#inputBuffer").dispatchEvent(new win.MouseEvent("dblclick", { bubbles: true }));
    assert.equal(view.paused, true, "input gestures must not toggle buffer pause state");
    view.element.dispatchEvent(new win.MouseEvent("dblclick", { bubbles: true }));
    assert.equal(view.paused, false, "double-clicking the output buffer still resumes scrolling");
  }
});

for (const mode of ["single", "split", "disabled"]) {
  for (const autoPause of [false, true]) {
    test("small upward scrolls leave the tail and downward scrolling resumes: " + mode + ", auto-pause " + autoPause, async (t) => {
      const { manager, client, feed } = await createOutputApp(t, { config: { enabled: mode !== "disabled" } });
      client.preferences.scrollUpToPause = autoPause;
      manager.updateSettings({ open: mode === "split", selected: ["team-chat"] });
      await feed(Array.from({ length: 200 }, (_, i) => "main " + i + "\n[-][Team-Chat] chat " + i).join("\n") + "\n");
      for (const name of mode === "split" ? ["main", "secondary"] : ["main"]) {
        const view = manager.views[name];
        Object.defineProperties(view.element, {
          clientHeight: { value: 400 },
          scrollHeight: { get: () => view.index.total + 25 }
        });
        view.element.style.padding = "10px 0 15px";
        view.setPaused(false);
        view.render();
        const before = view.element.scrollTop;
        // This event is generated by our own render, not by a user gesture.
        view.onScroll();
        assert.equal(view.following, true);
        view.index.measure(view.index.length - 1, 500);
        view.render();
        view.index.measure(view.index.length - 1, 18);
        view.element.scrollTop = view.element.scrollHeight - view.element.clientHeight;
        view.onScroll();
        assert.equal(view.following, true, "a smaller scroll range clamps the viewport without user intent");
        assert.equal(view.paused, false);
        view.render();
        const tail = view.element.scrollTop;
        view.element.scrollTop -= 0.25;
        view.onScroll();
        view.render();
        assert.equal(view.following, false, "subpixel upward movement also leaves the tail");
        assert.equal(view.element.scrollTop, tail - 0.25);
        view.element.scrollTop += 0.25;
        view.onScroll();
        view.render();
        assert.equal(view.following, true);
        for (let i = 1; i <= 3; i++) {
          view.element.scrollTop -= 5;
          view.onScroll();
          view.render();
          assert.equal(view.element.scrollTop, before - i * 5);
          assert.equal(view.following, false);
          assert.equal(view.paused, autoPause);
        }
        // Track direction even when two native scroll events precede a frame.
        view.element.scrollTop -= 5;
        view.onScroll();
        view.element.scrollTop += 2;
        view.onScroll();
        view.render();
        assert.equal(view.following, true, "downward movement within 24px resumes following");
        assert.equal(view.paused, false);
        assert.equal(view.element.scrollTop, before);
        view.element.scrollTop -= 10;
        view.onScroll();
        view.render();
        await feed("new main\n[-][Team-Chat] new chat\n");
        assert.equal(view.paused, autoPause);
        assert.equal(view.following, !autoPause, "new output respects the existing automatic-pause preference");
        if (autoPause) {
          assert.equal(view.element.scrollTop, before - 10);
          assert.ok(view.unread > 0);
        }
      }
    });
  }
}

test("closing through either split button or layout options requires confirmation", async (t) => {
  const { manager, win, doc, feed } = await createOutputApp(t);
  manager.updateSettings({ open: true, selected: ["team-chat"] });
  await feed("main\n[-][Team-Chat] retained\n");
  let prompts = 0;
  win.confirm = () => { prompts++; return false; };
  for (const selector of ["#button-output-close", "#button-output-split"]) {
    doc.querySelector(selector).click();
    assert.equal(manager.isSplitOpen(), true);
    assert.equal(manager.views.secondary.index.length, 1);
  }
  const layout = doc.querySelector("#output-layout");
  layout.value = "single";
  layout.dispatchEvent(new win.Event("change"));
  assert.equal(layout.value, "right");
  assert.equal(prompts, 3);
  win.confirm = () => true;
  doc.querySelector("#button-output-close").click();
  await manager.idle();
  assert.equal(manager.isSplitOpen(), false);
  assert.equal(manager.views.main.index.length, 2);
  assert.deepEqual([...doc.querySelectorAll(".client-options-tab")].map((tab) => tab.textContent), ["General", "Presentation", "Local Editor", "Context Menus", "Output Windows", "Protocols", "Import/Export"]);
  assert.equal(doc.querySelector("#output-main-panel header"), null);
});

test("toolbar pause always controls main and secondary uses the same styled pause control", async (t) => {
  const { manager, doc, client } = await createOutputApp(t);
  manager.updateSettings({ open: true });
  const secondary = doc.querySelector("[data-output-pause=secondary]");
  const expectMainPause = (action) => {
    assert.equal(client.scrollButton.getAttribute("aria-label"), action + " main scrolling");
    assert.equal(client.scrollButton.title, action + " main output scrolling");
  };
  expectMainPause("Pause");
  secondary.click();
  assert.equal(manager.views.secondary.paused, true);
  assert.equal(client.scrollButton.classList.contains("btn-primary"), true);
  client.onToggleAutoScroll({ type: "click" });
  assert.equal(manager.views.main.paused, true);
  assert.equal(manager.views.secondary.paused, true);
  assert.equal(client.scrollButton.classList.contains("btn-danger"), true);
  expectMainPause("Resume");
  assert.equal(secondary.classList.contains("btn-danger"), true);
  assert.equal(secondary.textContent, client.scrollButton.textContent);
  assert.ok(secondary.querySelector("svg"));
  manager.activePanel = "secondary";
  client.onToggleAutoScroll();
  assert.equal(manager.views.secondary.paused, false, "keyboard shortcut still follows the active pane");
  assert.equal(manager.views.main.paused, true);
  manager.updateSettings({ open: false });
  client.onToggleAutoScroll({ type: "click" });
  assert.equal(manager.views.main.paused, false);
  expectMainPause("Pause");
});

test("following the newest output excludes pane padding and avoids redundant native scroll writes", async (t) => {
  const { manager, feed } = await createOutputApp(t);
  await feed(Array.from({ length: 100 }, (_, i) => "row " + i).join("\n") + "\n");
  const view = manager.views.main;
  Object.defineProperty(view.element, "clientHeight", { value: 400 });
  view.element.style.padding = "10px 0 15px";
  assert.equal(view.viewportHeight(), 375);

  const tail = view.index.total - 375;
  let position = tail - 20;
  const writes = [];
  Object.defineProperty(view.element, "scrollTop", {
    get: () => position,
    set(value) {
      writes.push(value);
      position = value;
    }
  });
  view.render();
  assert.deepEqual(writes, [tail]);
  assert.equal(view.element.scrollTop, tail);

  // The renderer must leave the native scroll position alone for rounding noise.
  position = tail - 0.005;
  view.render();
  assert.deepEqual(writes, [tail]);
});

test("scaled scrollback redistributes gaps around distant selection endpoints", async (t) => {
  const { manager, doc, feed } = await createOutputApp(t);
  const view = manager.views.main;
  Object.defineProperty(view.element, "clientHeight", { value: 400 });
  view.element.style.padding = "0px";
  await feed(Array.from({ length: 32 }, (_, i) => "row " + (i + 1)).join("\n") + "\n");
  view.jump(1);
  view.render();
  const first = view.mounted.get(1).firstChild;
  const last = view.mounted.get(32).firstChild;
  const selection = doc.getSelection();
  selection.setBaseAndExtent(last, 2, first, 1);

  const rowHeight = 500_000;
  for (let index = 0; index < 32; index++) view.index.measure(index, rowHeight);
  const geometry = () => {
    const gaps = [...view.rows.querySelectorAll(".output-spacer")];
    assert.ok(gaps.every((gap) => parseFloat(gap.style.height) > 0 && gap.getAttribute("aria-hidden") === "true"));
    const physical = [view.top, view.bottom, ...gaps]
      .reduce((total, spacer) => total + parseFloat(spacer.style.height), view.mounted.size * rowHeight);
    return { gaps, physical };
  };
  const visibleIds = () => [...view.rows.querySelectorAll("[data-output-id]")].map((node) => Number(node.dataset.outputId));

  view.jump(16);
  view.render();
  assert.deepEqual(visibleIds(), [1, 15, 16, 32]);
  assert.ok(Math.abs(view.logicalTop() - 15 * rowHeight) < 0.001);
  const middle = geometry();
  // CSS serializes million-pixel spacer heights with limited precision.
  const cssRounding = 10;
  assert.equal(middle.gaps.length, 2);
  assert.ok(Math.abs(middle.physical - 8_000_000) <= cssRounding);
  const anchorOffset = parseFloat(middle.gaps[0].style.height) + 2 * rowHeight;
  assert.ok(Math.abs(view.element.scrollTop - anchorOffset) <= cssRounding, `scroll top ${view.element.scrollTop}, gap-adjusted anchor ${anchorOffset}`);
  assert.equal(selection.anchorNode, last);
  assert.equal(selection.anchorOffset, 2);
  assert.equal(selection.focusNode, first);
  assert.equal(selection.focusOffset, 1);

  view.jump(32);
  view.render();
  assert.deepEqual(visibleIds(), [1, 31, 32]);
  assert.equal(geometry().gaps.length, 1);
  assert.equal(selection.anchorNode, last);
  assert.equal(selection.anchorOffset, 2);
  assert.equal(selection.focusNode, first);
  assert.equal(selection.focusOffset, 1);

  selection.removeAllRanges();
  view.setPaused(false);
  view.render();
  assert.deepEqual(visibleIds(), [32]);
  const tail = geometry();
  assert.equal(tail.gaps.length, 0);
  assert.ok(Math.abs(tail.physical - 8_000_000) <= cssRounding);
  assert.equal(first.isConnected, false);
  assert.equal(last.isConnected, true);

  view.jump(16);
  view.render();
  assert.ok(parseFloat(view.bottom.style.height) > 0);
  assert.ok(Math.abs(geometry().physical - 8_000_000) <= cssRounding);
  // A native clamp may arrive before the frame that reapplies the paused anchor.
  view.element.scrollTop = 0;
  view.prune(2);
  assert.deepEqual(view.anchor, { id: 16, offset: 0 });
  view.prune(33);
  view.render();
  assert.equal(view.index.length, 0);
  assert.equal(view.top.style.height, "0px");
  assert.equal(view.bottom.style.height, "0px");
});

test("the first selected row after the render window counts toward the physical scroll height", async (t) => {
  const { manager, doc, feed } = await createOutputApp(t);
  const view = manager.views.main;
  Object.defineProperty(view.element, "clientHeight", { value: 400 });
  view.element.style.padding = "0px";
  await feed(Array.from({ length: 32 }, (_, index) => "row " + (index + 1)).join("\n") + "\n");
  view.jump(1);
  view.render();
  const pinned = view.mounted.get(17).firstChild;
  const last = view.mounted.get(32).firstChild;
  doc.getSelection().setBaseAndExtent(last, 2, pinned, 1);

  const rowHeight = 500_000;
  for (let index = 0; index < 32; index++) view.index.measure(index, rowHeight);
  view.jump(16);
  view.render();
  assert.deepEqual([...view.mounted.keys()].sort((left, right) => left - right), [15, 16, 17, 32]);
  const spacers = view.element.querySelectorAll(".output-spacer");
  const physicalHeight = [...spacers].reduce((total, spacer) => total + parseFloat(spacer.style.height), view.mounted.size * rowHeight);
  // CSS can round spacers that are millions of pixels high.
  assert.ok(Math.abs(physicalHeight - 8_000_000) <= 10, `scroll height was ${physicalHeight}`);
});

test("selected media endpoints remain selectable but release previews outside the viewport", async (t) => {
  const { manager, client, doc, feed } = await createOutputApp(t);
  client.preferences.imagePreview = true;
  await feed("https://example.com/selected.mp4\n");
  const view = manager.views.main;
  const row = view.mounted.get(1);
  assert.ok(row.querySelector("video"));
  doc.getSelection().selectAllChildren(row.querySelector("a"));
  await feed(Array.from({ length: 2000 }, (_, i) => "later " + i).join("\n") + "\n");
  view.setPaused(true);
  view.element.scrollTop = view.index.total - 400;
  view.onScroll();
  view.render();
  assert.ok(row.isConnected);
  assert.equal(row.querySelector("video"), null);
  assert.equal(manager.history.get(1).collapsed, true);
  assert.ok(view.mounted.size < 150);
});

test("puppet presets route ANSI-stripped line prefixes once even when both match", async (t) => {
  const { manager, feed } = await createOutputApp(t);
  manager.updateSettings({ open: true, selected: ["puppet-1", "puppet-all"] });
  await feed("\u001b[32m[p1 first\u001b[0m\n[p2 second\n[p0 zero\nbefore [p1 stays main\n[P1 upper stays main\n[px stays main\n");
  assert.equal(manager.views.secondary.index.length, 3);
  assert.equal(manager.views.main.index.length, 3);
  assert.deepEqual(Array.from({ length: 3 }, (_, i) => recordText(manager.views.secondary.index.at(i))), ["[p1 first", "[p2 second", "[p0 zero"]);
});

test("filter groups keep hidden selections active and display selected/total counts", async (t) => {
  const { manager, doc, win, feed } = await createOutputApp(t);
  const player = doc.querySelector("[data-filter-group=player]");
  const admin = doc.querySelector("[data-filter-group=gm]");
  const custom = doc.querySelector("[data-filter-group=custom]");
  assert.equal(player.getAttribute("aria-selected"), "true");
  assert.equal(player.textContent, "Player Filters [0/13]");
  assert.equal(admin.textContent, "GM Filters [0/33]");
  assert.equal(custom.textContent, "Custom Filters [0/0]");
  const checkbox = (id) => [...doc.querySelectorAll("[data-output-rule-id]")].find((element) => element.dataset.outputRuleId === id);
  assert.equal(checkbox("team-chat"), undefined);
  checkbox("ooc-chat").click();
  admin.click();
  checkbox("team-chat").click();
  assert.equal(player.textContent, "Player Filters [1/13]");
  assert.equal(admin.textContent, "GM Filters [1/33]");
  custom.click();
  doc.querySelector("#output-rule-name").value = "Custom message";
  doc.querySelector("#output-rule-pattern").value = "^custom";
  doc.querySelector("#output-rule-form").dispatchEvent(new win.Event("submit", { cancelable: true }));
  assert.equal(custom.textContent, "Custom Filters [0/1]");
  const id = manager.settings.custom[0].id;
  assert.equal(checkbox(id).checked, false);
  checkbox(id).click();
  assert.equal(custom.textContent, "Custom Filters [1/1]");
  player.click();
  assert.equal(checkbox("ooc-chat").checked, true);
  manager.updateSettings({ open: true });
  await feed("[-][OOC-Chat] player message\n[-][Team-Chat] admin message\ncustom message\nordinary\n");
  assert.equal(manager.views.secondary.index.length, 3);
  assert.equal(manager.views.main.index.length, 1);
  admin.click();
  admin.dispatchEvent(new win.KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }));
  assert.equal(custom.getAttribute("aria-selected"), "true");
  doc.querySelector("#client-options-tab-output").click();
  assert.equal(player.getAttribute("aria-selected"), "true");
  assert.equal(manager.settings.selected.length, 3);
  assert.equal(custom.textContent, "Custom Filters [1/1]");
});

test("double-click pause and resume in either pane return focus to the existing input command", async (t) => {
  const { manager, doc, win, client } = await createOutputApp(t);
  manager.updateSettings({ open: true });
  client.preferences.autoScroll = "dbl";
  client.inputReader.value = "look at painting";
  for (const view of Object.values(manager.views)) {
    for (const paused of [true, false]) {
      view.element.focus();
      const event = new win.MouseEvent("dblclick", { bubbles: true, cancelable: true });
      view.element.dispatchEvent(event);
      assert.equal(event.defaultPrevented, true);
      assert.equal(view.paused, paused);
      assert.equal(doc.activeElement, client.inputReader);
      assert.equal(client.inputReader.value, "look at painting");
    }
  }
});

test("empty secondary uses its scroll surface for help and pause state before output arrives", async (t) => {
  const { client, manager, doc, win, feed } = await createOutputApp(t);
  manager.updateSettings({ open: true, selected: ["ooc-chat"] });
  const secondary = manager.views.secondary;
  const help = doc.querySelector("#output-secondary-help");
  assert.equal(help.parentElement, secondary.element);
  assert.equal(help.querySelector("p").textContent, "Waiting for matching output.");
  const pause = doc.querySelector("[data-output-pause=secondary]");
  assert.ok(pause.querySelector("svg"));
  pause.click();
  assert.equal(secondary.element.classList.contains("scroll-disabled"), true);
  assert.equal(pause.getAttribute("aria-label"), "Resume secondary scrolling");
  const pageDown = new win.KeyboardEvent("keydown", { key: "PageDown", cancelable: true });
  secondary.onKey(pageDown);
  assert.equal(pageDown.defaultPrevented, false);
  await feed("[-][OOC-Chat] first matching line\n");
  assert.equal(secondary.paused, true);
  assert.equal(help.classList.contains("hide"), true);
  assert.equal(secondary.element.classList.contains("scroll-disabled"), true);
  assert.equal(secondary.unread, 1);
  assert.equal(secondary.anchor, null);

  client.preferences.performanceBuffer = 2;
  await feed("[-][OOC-Chat] second matching line\n");
  assert.equal(secondary.index.length, 2);
  await feed("[-][OOC-Chat] third matching line\n");
  assert.equal(manager.history.first, 2);
  assert.equal(secondary.paused, true);
  assert.equal(secondary.anchor?.id, 2);
  assert.equal(secondary.anchor?.offset, 0);
  assert.equal(secondary.index.at(0).id, 2);

  manager.clear();
  secondary.render();
  assert.equal(help.parentElement, secondary.element);
  assert.equal(help.classList.contains("hide"), false);
});

test("Coder Filters owns Debug Info and saved selections survive the GM rename", async (t) => {
  const { manager, doc } = await createOutputApp(t);
  manager.updateSettings({ selected: ["debug-info", "team-chat"] });
  const gm = doc.querySelector("[data-filter-group=gm]");
  const coder = doc.querySelector("[data-filter-group=coder]");
  assert.equal(gm.textContent, "GM Filters [1/33]");
  assert.equal(coder.textContent, "Coder Filters [1/6]");
  gm.click();
  assert.equal(doc.querySelector("[data-output-rule-id=debug-info]"), null);
  coder.click();
  assert.equal(doc.querySelector("[data-output-rule-id=debug-info]").checked, true);
  assert.deepEqual(manager.settings.selected, ["debug-info", "team-chat"]);
});

test("new GM channels and coder tracebacks route once with All Channels selected", async (t) => {
  const { manager, feed } = await createOutputApp(t);
  const names = { "login-watcher": "Login-Watcher", "grid-info": "Grid-Info", "sic-pm": "SIC-PM", "sic-enc": "SIC-ENC", "local-ooc": "Local-OOC", "trace-backs": "Trace-Backs" };
  manager.updateSettings({ open: true, selected: ["all-channels", "sic", "grid-output", ...Object.keys(names)] });
  await feed(Object.values(names).map((name) => "[-][" + name + "] sample").join("\n") + "\n|C| SIC message\n[g] grid output\nnormal main output\n");
  assert.equal(manager.views.secondary.index.length, 8);
  assert.equal(manager.views.main.index.length, 1);
  assert.equal(manager.history.length, 9);
  for (const id of Object.keys(names)) {
    const preset = manager.config.presets.find((rule) => rule.id === id);
    assert.equal(preset.group, id === "trace-backs" ? "coder" : "gm");
  }
});

test("SIC routes both ANSI-formatted prefixes and leaves quoted or lowercase prefixes in main", async (t) => {
  const { manager, feed } = await createOutputApp(t);
  manager.updateSettings({ open: true, selected: ["sic"] });
  await feed("\u001b[32m|C| first\u001b[0m\n\u001b[33m|W| second\u001b[0m\nbefore |W| stays main\n|w| stays main\n");
  assert.deepEqual(Array.from({ length: manager.views.secondary.index.length }, (_, i) => recordText(manager.views.secondary.index.at(i))), ["|C| first", "|W| second"]);
  assert.deepEqual(Array.from({ length: manager.views.main.index.length }, (_, i) => recordText(manager.views.main.index.at(i))), ["before |W| stays main", "|w| stays main"]);
});

test("output filter tabs announce their labels and consume only navigation keys", async (t) => {
  const presets = [
    { id: "ungrouped", name: "Ungrouped", pattern: "^one" },
    { id: "admin", name: "Admin preset", pattern: "^two", group: "admin" },
    { id: "gm", name: "GM preset", pattern: "^three", group: "gm" }
  ];
  const stored = { ...outputWindowDefaults(), selected: ["ungrouped", "admin"] };
  const { doc, win } = await createOutputApp(t, { config: { presets }, stored });
  const tabs = [...doc.querySelectorAll("[data-filter-group]")];
  assert.deepEqual(tabs.map((tab) => tab.textContent),
    ["Player Filters [1/1]", "GM Filters [1/2]", "Coder Filters [0/0]", "Custom Filters [0/0]"]);
  const presetsPanel = doc.querySelector("#output-presets");
  const customPanel = doc.querySelector("#output-custom-panel");
  const verify = (active) => {
    for (const tab of tabs) {
      assert.equal(tab.classList.contains("btn-primary"), tab === active);
      assert.equal(tab.getAttribute("aria-selected"), String(tab === active));
      assert.equal(tab.tabIndex, tab === active ? 0 : -1);
      assert.equal(tab.id, "output-filter-tab-" + tab.dataset.filterGroup);
    }
    assert.equal(presetsPanel.hidden || presetsPanel.classList.contains("hide"), active === tabs[3]);
    assert.equal(customPanel.hidden || customPanel.classList.contains("hide"), active !== tabs[3]);
    assert.equal(presetsPanel.getAttribute("aria-labelledby"), active.id);
    assert.equal(customPanel.getAttribute("aria-labelledby"), tabs[3].id);
  };
  const key = (from, name) => {
    const event = new win.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });
    from.dispatchEvent(event);
    return event.defaultPrevented;
  };
  tabs[0].focus();
  assert.equal(key(tabs[0], "ArrowDown"), false);
  verify(tabs[0]);
  for (const [from, name, next] of [
    [0, "ArrowRight", 1], [1, "ArrowRight", 2], [2, "ArrowLeft", 1],
    [1, "Home", 0], [0, "ArrowLeft", 3], [3, "ArrowRight", 0], [0, "End", 3]
  ]) {
    assert.equal(key(tabs[from], name), true, name);
    verify(tabs[next]);
    assert.equal(doc.activeElement, tabs[next]);
  }
});

test("output filter focus follows the exact checkbox through repeated refreshes", async (t) => {
  const { doc, manager } = await createOutputApp(t);
  const checkbox = () => doc.querySelector("[data-output-rule-id=sic]");
  const before = checkbox();
  before.focus();
  before.click();
  assert.notEqual(checkbox(), before);
  assert.equal(doc.activeElement, checkbox());
  assert.equal(checkbox().checked, true);
  checkbox().click();
  assert.equal(checkbox().checked, false);
  assert.equal(doc.activeElement, checkbox());
  assert.equal(manager.settings.selected.includes("sic"), false);

  const layout = doc.querySelector("#output-layout");
  layout.focus();
  manager.updateSettings({ position: "left" });
  assert.equal(doc.activeElement, layout);

  const custom = { id: "custom-focus", name: "Saved filter", pattern: "^saved" };
  manager.updateSettings({ custom: [custom] });
  doc.querySelector("[data-filter-group=custom]").click();
  const removed = doc.querySelector("[data-output-rule-id=custom-focus]");
  removed.focus();
  assert.equal(doc.activeElement, removed);
  assert.doesNotThrow(() => manager.importSettings(outputWindowDefaults()));
  assert.equal(removed.isConnected, false);
  assert.equal(doc.activeElement, doc.body);
});

test("disabled custom filters remain visible and read-only without clearing saved rules", async (t) => {
  const custom = { id: "custom-one", name: "Saved match", pattern: "^saved" };
  const stored = { ...outputWindowDefaults(), open: true, selected: [custom.id], custom: [custom] };
  const { doc, manager, feed } = await createOutputApp(t, { config: { customRegexEnabled: false }, stored });
  doc.querySelector("[data-filter-group=custom]").click();
  const checkbox = doc.querySelector("[data-output-rule-id=custom-one]");
  assert.equal(checkbox.checked, true);
  assert.equal(checkbox.disabled, true);
  assert.equal(checkbox.closest(".output-rule").textContent, "Saved match (custom filters disabled by this game)");
  assert.equal(checkbox.closest("label").title, "^saved");
  assert.equal(doc.querySelector("#output-custom-rules button"), null);
  const form = doc.querySelector("#output-rule-form");
  assert.equal(form.classList.contains("hide"), true);
  doc.querySelector("#output-rule-name").value = "New filter";
  doc.querySelector("#output-rule-pattern").value = "^new";
  const match = t.mock.method(manager.runner, "match", async () => []);
  doc.querySelector("#output-rule-test").click();
  form.dispatchEvent(new doc.defaultView.Event("submit", { cancelable: true }));
  assert.equal(match.mock.callCount(), 0);
  assert.deepEqual(manager.settings.custom, [{ ...custom, ignoreCase: false }]);
  assert.deepEqual(manager.settings.selected, [custom.id]);
  await feed("saved output\n");
  assert.equal(manager.views.main.index.length, 1);
  assert.equal(manager.views.secondary.index.length, 0);
});

test("output filter groups reset to Player only when the Options overlay opens", async (t) => {
  const { doc } = await createOutputApp(t);
  const button = doc.querySelector("#button-client-options");
  const overlay = doc.querySelector("#client-options-overlay");
  const custom = doc.querySelector("[data-filter-group=custom]");
  const player = doc.querySelector("[data-filter-group=player]");
  bindToggleOverlayButton({ button, overlay });

  button.click();
  assert.equal(overlay.classList.contains("hide"), false);
  custom.click();
  assert.equal(custom.getAttribute("aria-selected"), "true");
  assert.equal(doc.querySelectorAll("#output-presets .output-rule").length, 0);
  button.click();
  assert.equal(overlay.classList.contains("hide"), true);
  assert.equal(custom.getAttribute("aria-selected"), "true");
  button.click();
  assert.equal(overlay.classList.contains("hide"), false);
  assert.equal(player.getAttribute("aria-selected"), "true");
  assert.equal(custom.getAttribute("aria-selected"), "false");
});

test("custom filter IDs can be assigned without randomUUID and deletion names the saved rule", async (t) => {
  const { doc, win, manager } = await createOutputApp(t);
  Object.defineProperty(win.crypto, "randomUUID", { value: undefined, configurable: true });
  const prompt = t.mock.method(win, "confirm", () => false);
  const form = doc.querySelector("#output-rule-form");
  doc.querySelector("[data-filter-group=custom]").click();
  doc.querySelector("#output-rule-name").value = "Fallback rule";
  doc.querySelector("#output-rule-pattern").value = "^fallback";
  form.dispatchEvent(new win.Event("submit", { cancelable: true }));
  const [saved] = manager.settings.custom;
  assert.ok(saved, "saving still works when randomUUID is absent");
  assert.match(saved.id, /^custom-\d+-[a-z0-9]+$/);
  const row = doc.querySelector("#output-custom-rules .output-rule");
  assert.equal(row.textContent.includes("disabled by this game"), false);
  const edit = row.querySelector("[aria-label='Edit Fallback rule']");
  assert.equal(edit.classList.contains("btn-xs"), true);
  const remove = row.querySelector("[aria-label='Delete Fallback rule']");
  assert.equal(remove.classList.contains("btn-xs"), true);
  remove.click();
  assert.deepEqual(prompt.mock.calls[0].arguments, ["Delete the custom filter “Fallback rule”?"]);
  assert.equal(manager.settings.custom[0].id, saved.id);

  doc.querySelector("[data-filter-group=player]").click();
  assert.equal(doc.querySelectorAll("#output-presets .output-rule button").length, 0);
  assert.equal(doc.querySelector("#output-presets").textContent.includes("disabled by this game"), false);
});

test("filter groups sort by name without changing saved selections or custom rule order", async (t) => {
  const custom = [
    { id: "custom-zulu", name: "Zulu", pattern: "^zulu" },
    { id: "custom-alpha", name: "alpha", pattern: "^alpha" },
    { id: "custom-ten", name: "Bravo 10", pattern: "^ten" },
    { id: "custom-two", name: "bravo 2", pattern: "^two" }
  ];
  const stored = { ...outputWindowDefaults(), open: true, selected: ["bit-chat", "custom-zulu"], custom };
  const { manager, doc, win, feed } = await createOutputApp(t, { stored });
  const labels = (selector) => [...doc.querySelectorAll(selector + " .output-rule label")].map((label) => label.textContent);
  assert.deepEqual(labels("#output-presets"), ["Fix It", "Free Chat", "Game Help", "Grid Output", "Guided Discussion", "OOC Chat", "OOC Messages", "Politics Wow", "SIC", "Television", "Tip Line", "War Stories", "XHELP"]);
  doc.querySelector("[data-filter-group=gm]").click();
  assert.deepEqual(labels("#output-presets").slice(0, 5), ["All Channels", "Anti Gravity", "Babble Net", "Bit Chat", "Build Yard"]);
  assert.equal(doc.querySelector("[data-output-rule-id=bit-chat]").checked, true);
  doc.querySelector("[data-filter-group=coder]").click();
  assert.deepEqual(labels("#output-presets"), ["Action Listener", "Code Talk", "Debug Info", "Eval Log", "Security Theater", "Trace-Backs"]);
  doc.querySelector("[data-filter-group=custom]").click();
  assert.deepEqual(labels("#output-custom-rules"), ["alpha", "bravo 2", "Bravo 10", "Zulu"]);
  assert.deepEqual(manager.settings.custom.map((rule) => rule.id), custom.map((rule) => rule.id));
  doc.querySelector("[aria-label='Edit Zulu']").click();
  doc.querySelector("#output-rule-name").value = "Aardvark";
  doc.querySelector("#output-rule-form").dispatchEvent(new win.Event("submit", { cancelable: true }));
  assert.deepEqual(labels("#output-custom-rules"), ["Aardvark", "alpha", "bravo 2", "Bravo 10"]);
  assert.equal(doc.querySelector("[data-output-rule-id=custom-zulu]").checked, true);
  await feed("[-][Bit-Chat] restored\nbefore [-][Bit-Chat] stays main\n[-][bit-chat] stays main\n");
  assert.equal(manager.views.secondary.index.length, 1);
  assert.equal(manager.views.main.index.length, 2);
});

test("channel presets route primary and secondary markers once after ANSI decoding", async (t) => {
  const { manager, feed } = await createOutputApp(t);
  manager.updateSettings({ open: true, selected: ["team-chat", "all-channels"] });
  await feed("\u001b[33m[+][Team-Chat] primary\u001b[0m\n[-][Team-Chat] secondary\n[+][Future-Channel] primary\n[-][Future-Channel] secondary\nbefore [+][Team-Chat] quoted\n[x][Team-Chat] invalid\n");
  assert.equal(manager.views.secondary.index.length, 4);
  assert.equal(manager.views.main.index.length, 2);
  assert.equal(manager.history.length, 6);
});

test("XHELP routes complete matching lines after ANSI decoding", async (t) => {
  const { manager, feed } = await createOutputApp(t);
  manager.updateSettings({ open: true, selected: ["xhelp"] });
  await feed("\u001b[33mXHELP assistance requested\u001b[0m\nXHELPER stays main\nxhelp stays main\nbefore XHELP stays main\n");
  assert.equal(manager.views.secondary.index.length, 1);
  assert.equal(recordText(manager.views.secondary.index.at(0)), "XHELP assistance requested");
  assert.equal(manager.views.main.index.length, 3);
});

test("Television routes complete ANSI-formatted screen broadcasts and preserves ordinary output", async (t) => {
  const { manager, feed } = await createOutputApp(t);
  manager.updateSettings({ open: true, selected: ["television"] });
  const screens = ["wall screen", "flatscreen monitor", "television", "security monitor", "touch screen"];
  await feed(screens.map((screen) => "\u001b[36mOn the large " + screen + ": a broadcast\u001b[0m").join("\n")
    + "\nOn the radio: the television: mentioned in dialogue\nordinary output\n");
  assert.equal(manager.views.secondary.index.length, 5);
  assert.equal(manager.views.main.index.length, 2);
  assert.equal(recordText(manager.views.secondary.index.at(0)), "On the large wall screen: a broadcast");
});

test("copied history uses displayed offsets across split and complete host tags", async (t) => {
  const { manager, feed } = await createOutputApp(t);
  await feed("[ho\u001b[31mst=example.invalid\u001b[0m] choose styled tail\nlast [host=plain.invalid] tail\n");
  const first = manager.history.first;
  const last = first + 1;
  const copied = await copyOutputSelection(await manager.snapshot(undefined, first, last), {
    start: { id: first, offset: "[host=example.invalid] choose ".length },
    end: { id: last, offset: "last plain.invalid".length }
  });
  assert.equal(copied, "styled tail\nlast plain.invalid");
});

test("a pruned virtual jump target leaves live output following and unhighlighted", async (t) => {
  const { manager, client, feed } = await createOutputApp(t);
  const view = manager.views.main;
  await feed("expired target\n");
  const expired = view.index.at(0).id;
  client.preferences.performanceBuffer = 2;
  await feed("retained target\nlive output\n");
  assert.equal(view.index.indexOfId(expired), -1);
  assert.equal(view.following, true);
  assert.equal(view.jump(expired, { start: 0, length: 7 }), false);
  view.render();
  assert.equal(view.following, true);
  assert.equal(view.paused, false);
  assert.equal(view.element.classList.contains("scroll-disabled"), false);
  assert.equal(view.element.querySelector("mark"), null);

  const retained = view.index.at(0).id;
  assert.equal(view.jump(retained, { start: 0, length: 8 }), true);
  view.render();
  assert.equal(view.element.querySelector("mark")?.textContent, "retained");
  assert.equal(view.paused, true);
});

test("virtual rows expose list positions, honor the preview boundary, and retire media without reopening it", async (t) => {
  const { manager, client, feed } = await createOutputApp(t);
  const view = manager.views.main;
  Object.defineProperty(view.element, "clientWidth", { value: 320, configurable: true });
  client.preferences.imagePreview = true;
  const cutoff = manager.history.next;
  view.collapsePreviewsThrough = cutoff;
  await feed("https://youtu.be/abcdefghijk\nhttps://youtu.be/lmnopqrstuv\nplain retained row\n");
  const row = (id) => view.rows.querySelector(`[data-output-id="${id}"]`);
  const control = (id) => row(id).querySelector("[data-output-media]");
  const verifyList = () => {
    assert.deepEqual([...view.rows.querySelectorAll("[data-output-id]")].map((element) => [
      element.getAttribute("role"), element.getAttribute("aria-posinset"), element.getAttribute("aria-setsize"), element.tabIndex
    ]), [["listitem", "1", "3", -1], ["listitem", "2", "3", -1], ["listitem", "3", "3", -1]]);
  };
  verifyList();
  assert.equal(control(cutoff).getAttribute("aria-expanded"), "false");
  assert.equal(control(cutoff + 1).getAttribute("aria-expanded"), "true");
  assert.equal(row(cutoff + 1).querySelector("iframe").getAttribute("width"), "300");
  const old = row(cutoff + 1);
  view.releaseAll();
  assert.equal(old.isConnected, false);
  assert.equal(manager.history.get(cutoff + 1).collapsed, true);
  assert.equal(manager.history.get(cutoff + 2).collapsed, undefined);
  view.render();
  verifyList();
  assert.equal(control(cutoff + 1).getAttribute("aria-expanded"), "false");
  assert.equal(row(cutoff + 1).querySelector("iframe"), null);

  Object.defineProperty(view.element, "clientWidth", { value: 0, configurable: true });
  await feed("https://youtu.be/wxyzabcdefg\n");
  assert.equal(row(cutoff + 3).querySelector("iframe").getAttribute("width"), "560");
});

test("virtual rows retain unchanged Find highlights and clear them when the result moves", async (t) => {
  const { manager, client, feed } = await createOutputApp(t);
  client.preferences.imagePreview = false;
  const prefix = "https://media.example/find.png ";
  await feed(prefix + "\u001b[31msp\u001b[32mlit\u001b[0m result\nsecond result\nabcdefghijklmnopqrstuvwxyz\n");
  const view = manager.views.main;
  const first = view.index.at(0).id;
  const second = view.index.at(1).id;
  const third = view.index.at(2).id;
  const row = (id) => view.rows.querySelector(`[data-output-id="${id}"]`);
  assert.equal(view.jump(first, { start: prefix.length, length: 5 }), true);
  view.render();
  const initialMarks = [...row(first).querySelectorAll("mark")];
  assert.deepEqual(initialMarks.map((mark) => mark.textContent), ["sp", "lit"]);
  assert.equal(row(first).querySelector("button mark"), null);
  view.render();
  const retainedMarks = row(first).querySelectorAll("mark");
  assert.equal(retainedMarks.length, initialMarks.length);
  initialMarks.forEach((mark, index) => assert.equal(retainedMarks[index], mark));
  assert.equal(view.jump(second, { start: 7, length: 6 }), true);
  view.render();
  assert.equal(row(first).querySelector("mark"), null);
  assert.equal(row(second).querySelector("mark").textContent, "result");
  assert.equal(view.jump(third, { start: 1, length: 23 }), true);
  view.render();
  assert.equal(row(third).querySelector("mark").textContent, "bcdefghijklmnopqrstuvwx");
  assert.equal(view.jump(third, { start: 12, length: 3 }), true);
  view.render();
  assert.equal(row(third).querySelector("mark").textContent, "mno");
  view.highlight = null;
  view.render();
  assert.equal(view.rows.querySelector("mark"), null);
});

test("virtual rows sync horizontal position only within the same nowrap block", async (t) => {
  const { manager, client, win, feed } = await createOutputApp(t);
  client.preferences.sdwcNowrapBlocks = true;
  await feed("#$# SDWC-START-NOWRAP\nfirst group row\nsecond group row\n#$# SDWC-END-NOWRAP\nindependent row\n");
  const [first, second, independent] = manager.views.main.rows.querySelectorAll("[data-output-id]");
  first.scrollLeft = 38;
  first.dispatchEvent(new win.Event("scroll"));
  assert.equal(second.scrollLeft, 38);
  assert.equal(independent.scrollLeft, 0);
  second.dispatchEvent(new win.Event("scroll"));
  assert.equal(second.dataset.syncedScroll, undefined);
  second.scrollLeft = 71;
  second.dispatchEvent(new win.Event("scroll"));
  assert.equal(first.scrollLeft, 71);
  first.dispatchEvent(new win.Event("scroll"));
  manager.views.main.render();
  assert.equal(first.dataset.syncedScroll, undefined);
  assert.equal(second.dataset.syncedScroll, undefined);
  assert.equal(independent.scrollLeft, 0);
});

test("virtual rows retire distant selection spacers when the selection clears or presentation changes", async (t) => {
  const { manager, doc, feed } = await createOutputApp(t);
  const view = manager.views.main;
  Object.defineProperty(view.element, "clientHeight", { value: 80 });
  await feed(Array.from({ length: 150 }, (_, index) => "selection row " + (index + 1)).join("\n") + "\n");

  const selection = doc.getSelection();
  const tail = view.rows.querySelector("[data-output-id]").firstChild;
  selection.collapse(tail, 1);
  assert.equal(view.hasSelection(), false);
  selection.removeAllRanges();
  const pinSelection = () => {
    view.jump(1);
    view.render();
    const first = view.mounted.get(1).firstChild;
    const second = view.mounted.get(2).firstChild;
    selection.setBaseAndExtent(second, 7, first, 2);
    view.jump(100);
    view.render();
    assert.equal(selection.anchorNode, second);
    assert.equal(selection.focusNode, first);
    assert.equal(selection.anchorOffset, 7);
    assert.equal(selection.focusOffset, 2);
    const [spacer] = view.rows.querySelectorAll(".output-spacer");
    assert.ok(spacer);
    assert.equal(spacer.getAttribute("aria-hidden"), "true");
    assert.ok(parseFloat(spacer.style.height) > 0);
    return spacer;
  };
  const previous = pinSelection();
  view.render();
  assert.equal(view.rows.querySelector(".output-spacer"), previous);
  selection.removeAllRanges();
  view.render();
  assert.equal(previous.isConnected, false);
  assert.equal(view.gaps.size, 0);

  const beforeRefresh = pinSelection();
  const scheduled = t.mock.method(view, "schedule");
  view.refreshPresentation();
  assert.equal(scheduled.mock.callCount(), 1);
  assert.equal(beforeRefresh.isConnected, true);
  selection.removeAllRanges();
  view.refreshPresentation();
  assert.equal(scheduled.mock.callCount(), 2);
  assert.equal(beforeRefresh.isConnected, false);
  assert.equal(view.gaps.size, 0);
  assert.equal(view.rows.childElementCount, 0);
  view.render();
  assert.equal(view.mounted.has(100), true);
});

test("virtual rows schedule through the timer when animation frames are unavailable", (t) => {
  const { window: win } = new JSDOM("<div id=\"output\"></div>");
  t.after(() => win.close());
  const element = win.document.querySelector("#output");
  const timers = t.mock.method(win, "setTimeout", () => 1);
  const view = new VirtualOutputView({ element, client: { preferences: {} }, win, name: "main" });
  assert.doesNotThrow(() => view.append({ id: 1, runs: [{ text: "scheduled row", classes: [], inlineStyles: [] }] }));
  assert.equal(timers.mock.callCount(), 1);
  const [callback, delay] = timers.mock.calls[0].arguments;
  assert.equal(delay, 16);
  callback();
  assert.equal(view.rows.textContent, "scheduled row");
  view.destroy();
});

test("virtual scrolling ignores pending jumps and layout clamps but honors the exact tail threshold", async (t) => {
  const { manager, client, feed, win } = await createOutputApp(t);
  await feed(Array.from({ length: 100 }, (_, index) => "scroll row " + (index + 1)).join("\n") + "\n");
  const view = manager.views.main;
  const active = t.mock.method(view, "onActive", () => {});
  const schedule = t.mock.method(view, "schedule", () => {});
  let scrollHeight = 1000;
  Object.defineProperties(view.element, {
    clientHeight: { value: 100 },
    scrollHeight: { get: () => scrollHeight }
  });
  const scrollTo = (top) => {
    view.element.scrollTop = top;
    view.element.dispatchEvent(new win.Event("scroll"));
  };
  client.preferences.scrollUpToPause = true;
  view.following = false;
  view.expectedScrollTop = 500;
  view.pendingJump = true;
  scrollTo(330);
  assert.equal(view.expectedScrollTop, 500);
  assert.equal(schedule.mock.callCount(), 0);
  assert.equal(active.mock.callCount(), 0);

  view.pendingJump = false;
  scrollTo(500);
  assert.equal(schedule.mock.callCount(), 0);
  view.expectedScrollTop = null;
  scrollTo(0);
  assert.equal(view.expectedScrollTop, 0, "the first scroll initializes its reference position");
  const scheduledBeforeEpsilon = schedule.mock.callCount();
  const activeBeforeEpsilon = active.mock.callCount();
  scrollTo(0.01);
  assert.equal(view.expectedScrollTop, 0.01, "the exact epsilon is still a scroll");
  assert.equal(active.mock.callCount(), activeBeforeEpsilon + 1);
  assert.equal(schedule.mock.callCount(), scheduledBeforeEpsilon + 1);
  assert.equal(view.anchor.id, 1);

  view.setPaused(false);
  view.expectedScrollTop = 800;
  const scheduledBeforeGrowth = schedule.mock.callCount();
  scrollTo(800.25);
  assert.equal(schedule.mock.callCount(), scheduledBeforeGrowth + 1);
  assert.equal(view.following, true);

  view.expectedScrollTop = 990;
  const scheduledBeforeClamp = schedule.mock.callCount();
  scrollTo(900);
  assert.equal(schedule.mock.callCount(), scheduledBeforeClamp + 1);
  assert.equal(view.expectedScrollTop, 900);
  assert.equal(view.following, true);
  assert.equal(view.paused, false);
  view.expectedScrollTop = 990;
  scrollTo(850);
  assert.equal(view.paused, true, "a real move above the new maximum still pauses");
  view.setPaused(false);

  // At exactly epsilon beyond the new maximum, moving to zero is still input.
  scrollHeight = 100;
  view.expectedScrollTop = 0.01;
  scrollTo(0);
  assert.equal(view.paused, true);
  assert.equal(view.following, false);

  scrollHeight = 1000;
  scrollTo(875);
  assert.equal(view.paused, true);
  assert.equal(view.following, false);
  scrollTo(876);
  assert.equal(view.paused, false);
  assert.equal(view.following, true);
  assert.equal(view.unread, 0);
  assert.equal(view.element.classList.contains("scroll-disabled"), false);
});

test("virtual keyboard navigation focuses the target without scrolling it again", async (t) => {
  const { manager, doc, client, win, feed } = await createOutputApp(t);
  client.preferences.imagePreview = false;
  await feed("https://media.example/key-focus.png\n" + Array.from({ length: 30 }, (_, index) => "keyboard row " + (index + 2)).join("\n") + "\n");
  const view = manager.views.main;
  view.jump(view.index.at(0).id);
  view.render();
  const media = view.rows.querySelector("[data-output-media]");
  const active = t.mock.method(view, "onActive");
  media.focus();
  assert.equal(active.mock.calls.at(-1)?.arguments[0], "main");
  const press = (target, key) => {
    const event = new win.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };
  assert.equal(press(media, "PageDown"), false);
  assert.equal(doc.activeElement, media);
  media.click();
  assert.equal(media.getAttribute("aria-expanded"), "true");
  assert.ok(view.rows.querySelector("img"));

  const focus = t.mock.method(win.HTMLElement.prototype, "focus");
  view.element.focus();
  assert.equal(press(view.element, "PageDown"), true);
  const target = view.mounted.get(view.index.at(20).id);
  assert.equal(target.textContent, "keyboard row 21");
  assert.equal(doc.activeElement, target);
  assert.deepEqual(focus.mock.calls.at(-1).arguments, [{ preventScroll: true }]);
  assert.equal(view.pendingJump, false);
  assert.equal(view.following, false);
  assert.equal(view.paused, true);
});

test("virtual scrolling maps a compressed viewport back to the correct logical row", async (t) => {
  const { manager, feed } = await createOutputApp(t);
  const view = manager.views.main;
  Object.defineProperty(view.element, "clientHeight", { value: 100 });
  await feed(Array.from({ length: 500 }, (_, index) => "tall row " + (index + 1)).join("\n") + "\n");
  for (const index of Array.from({ length: 500 }, (_, index) => index)) view.index.measure(index, 25000);
  const cap = 8000000;
  const physicalTop = (view.index.prefix(250) + 40) / ((view.index.total - 100) / (cap - 100));
  view.following = false;
  view.anchor = null;
  view.element.scrollTop = physicalTop;
  view.render();
  assert.ok(Math.abs(view.element.scrollTop - physicalTop) < 0.001);
  assert.equal(view.mounted.get(251).textContent, "tall row 251");
  assert.equal(view.mounted.has(view.index.at(0).id), false);
  const mountedHeight = [...view.mounted.values()].length * 25000;
  const physicalLength = parseFloat(view.top.style.height) + mountedHeight + parseFloat(view.bottom.style.height);
  assert.ok(Math.abs(physicalLength - cap) < 0.001);
  view.captureAnchor();
  assert.equal(view.anchor.id, 251);
  assert.ok(Math.abs(view.anchor.offset - 40) < 0.001);

  view.anchor = { id: view.index.at(0).id, offset: 25001 };
  view.render();
  assert.equal(view.anchor.offset, 24999.99, "the first row clamps an out-of-range offset");
  assert.ok(Math.abs(view.element.scrollTop - view.anchor.offset / view.scale()) < 0.001);
});

test("virtual scrolling schedules repaints through pause, append, prune, reset, and jump", async (t) => {
  const { manager, feed } = await createOutputApp(t);
  await feed("first retained row\nsecond retained row\nthird retained row\n");
  const view = manager.views.main;
  const schedule = t.mock.method(view, "schedule", () => {});
  const onState = t.mock.method(view, "onState", () => {});
  const repaint = (action) => {
    const before = schedule.mock.callCount();
    action();
    assert.equal(schedule.mock.callCount(), before + 1);
  };
  view.element.scrollTop = 0;
  repaint(() => view.setPaused(true));
  assert.deepEqual(view.anchor, { id: 1, offset: 0 });
  assert.equal(onState.mock.callCount(), 1);
  repaint(() => view.append({ id: 4, runs: [{ text: "fourth retained row", classes: [], inlineStyles: [] }] }));
  assert.equal(view.unread, 1);
  repaint(() => view.prune(2));
  assert.deepEqual(view.anchor, { id: 2, offset: 0 });
  repaint(() => assert.equal(view.jump(3), true));
  assert.equal(view.pendingJump, true);
  repaint(() => view.setPaused(false));
  assert.equal(view.unread, 0);
  assert.equal(view.anchor, null);
  repaint(() => view.reset());
  assert.equal(onState.mock.callCount(), 4);
  assert.equal(view.index.length, 0);
});

test("virtual selection restores each changed native endpoint without rewriting an unchanged range", async (t) => {
  const { manager, doc, feed } = await createOutputApp(t);
  await feed("first endpoint\nsecond endpoint\nthird endpoint\n");
  const view = manager.views.main;
  const [first, second, third] = [...view.mounted.values()].map((row) => row.firstChild);
  const selection = doc.getSelection();
  const placeRange = selection.setBaseAndExtent.bind(selection);
  const restore = t.mock.method(selection, "setBaseAndExtent");
  const insert = t.mock.method(view.rows, "insertBefore");
  let change;
  t.mock.method(view, "applyHighlight", () => {
    if (!change) return;
    placeRange(...change);
    change = null;
  });
  const original = [third, 5, first, 2];
  const endpoints = () => [selection.anchorNode, selection.anchorOffset, selection.focusNode, selection.focusOffset];
  placeRange(...original);
  view.anchor = null;
  view.render();
  assert.ok(view.anchor, "selecting text preserves the current viewport as an anchor");
  assert.deepEqual(endpoints(), original);
  assert.equal(restore.mock.callCount(), 0);
  assert.equal(insert.mock.callCount(), 0, "unchanged rows do not move in the DOM");

  for (const moved of [[second, 5, first, 2], [third, 6, first, 2], [third, 5, second, 2], [third, 5, first, 3]]) {
    placeRange(...original);
    change = moved;
    const before = restore.mock.callCount();
    view.render();
    assert.equal(restore.mock.callCount(), before + 1);
    assert.equal(selection.anchorNode, third);
    assert.equal(selection.anchorOffset, 5);
    assert.equal(selection.focusNode, first);
    assert.equal(selection.focusOffset, 2);
  }
});

test("virtual selection permits a range from an output row to the document boundary", async (t) => {
  const { manager, doc, feed } = await createOutputApp(t);
  const view = manager.views.main;
  Object.defineProperty(view.element, "clientHeight", { value: 80 });
  await feed(Array.from({ length: 140 }, (_, index) => "boundary selection " + index).join("\n") + "\n");
  view.jump(1);
  view.render();
  const anchor = view.mounted.get(1).firstChild;
  const selection = doc.getSelection();
  selection.setBaseAndExtent(anchor, 3, doc, 0);
  assert.equal(selection.anchorNode, anchor);
  assert.equal(selection.focusNode, doc);
  assert.equal(view.jump(120), true);
  assert.doesNotThrow(() => view.render());
  assert.equal(anchor.isConnected, true);
  assert.equal(view.mounted.has(120), true);
  assert.equal(selection.anchorNode, anchor);
  assert.equal(selection.anchorOffset, 3);
  assert.equal(selection.focusNode, doc);
  assert.equal(selection.focusOffset, 0);
});

test("virtual scrollback clears an empty help viewport and leaves an evicted anchor untouched", async (t) => {
  const { manager, feed } = await createOutputApp(t);
  const { main, secondary } = manager.views;
  secondary.top.style.height = "30px";
  secondary.bottom.style.height = "52px";
  secondary.pendingJump = true;
  const secondaryLookup = t.mock.method(secondary.index, "offsetIndex");
  secondary.render();
  assert.equal(secondary.top.style.height, "0px");
  assert.equal(secondary.bottom.style.height, "0px");
  assert.equal(secondary.pendingJump, false);
  assert.equal(secondary.rows.childElementCount, 0);
  assert.equal(secondaryLookup.mock.callCount(), 0);

  await feed("available row\n");
  main.following = false;
  main.anchor = { id: manager.history.next, offset: 0 };
  const insert = t.mock.method(main.rows, "insertBefore");
  const range = t.mock.method(main.index, "prefix");
  main.render();
  assert.equal(range.mock.callCount(), 0, "the renderer waits for a valid anchored row");
  assert.equal(insert.mock.callCount(), 0);

  main.anchor = null;
  main.following = true;
  main.element.scrollTop = 0.01;
  main.render();
  assert.equal(main.element.scrollTop, 0, "a full epsilon is corrected even for a short viewport");
  main.following = false;
  main.anchor = { id: main.index.at(0).id, offset: 10 };
  main.render();
  assert.equal(main.element.scrollTop, 0, "an anchor cannot scroll a viewport taller than its content");
});

test("virtual selection collapses media at the first pinned row beyond the render window", async (t) => {
  const { manager, client, doc, feed } = await createOutputApp(t);
  const view = manager.views.main;
  client.preferences.imagePreview = true;
  const lines = Array.from({ length: 20 }, (_, index) => "row " + (index + 1));
  lines[5] = "https://media.example/boundary.png";
  await feed(lines.join("\n") + "\n");
  const row = view.mounted.get(6);
  const link = row.querySelector("a");
  assert.ok(row.querySelector("img"));
  doc.getSelection().selectAllChildren(link);
  Object.defineProperty(view.element, "clientHeight", { value: 36 });
  view.jump(1);
  view.render();
  assert.equal(row.isConnected, true);
  assert.equal(row.querySelector("img"), null);
  assert.equal(row.querySelector("[data-output-media]").getAttribute("aria-expanded"), "false");
  assert.equal(doc.getSelection().toString(), lines[5]);
});

test("virtual output initializes distinct accessible regions and coalesces native events", async (t) => {
  const { manager, win, doc, feed } = await createOutputApp(t);
  for (const [name, label] of [["main", "Main output"], ["secondary", "Secondary output"]]) {
    const view = manager.views[name];
    assert.equal(view.paused, false);
    assert.equal(view.following, true);
    assert.equal(view.element.getAttribute("role"), "region");
    assert.equal(view.element.getAttribute("aria-label"), label);
    assert.equal(view.element.getAttribute("aria-live"), null);
    assert.equal(view.element.tabIndex, 0);
    assert.equal(view.rows.className, "output-rows");
    assert.equal(view.rows.getAttribute("role"), "list");
    for (const spacer of [view.top, view.bottom]) {
      assert.equal(spacer.className, "output-spacer");
      assert.equal(spacer.getAttribute("aria-hidden"), "true");
    }
  }
  await feed("fixture row\n");
  const main = manager.views.main;
  const scroll = t.mock.method(main, "onScroll", () => {});
  const onKey = t.mock.method(main, "onKey", () => {});
  const activate = t.mock.method(main, "activate", () => {});
  const onClick = t.mock.method(main, "onClick", () => {});
  const schedule = t.mock.method(main, "schedule", () => {});
  for (const type of ["scroll", "focusin", "pointerdown", "click", "keydown"]) {
    main.element.dispatchEvent(new win.Event(type, { bubbles: true }));
  }
  doc.dispatchEvent(new win.Event("selectionchange"));
  assert.deepEqual([scroll.mock.callCount(), onKey.mock.callCount(), activate.mock.callCount(), onClick.mock.callCount(),
    schedule.mock.callCount()], [1, 1, 2, 1, 1]);
});

test("virtual output double-click respects media, preferences, and selections in another pane", async (t) => {
  const { manager, client, doc, win, feed } = await createOutputApp(t);
  manager.updateSettings({ open: true, selected: ["ooc-chat"] });
  await feed("main words https://media.example/interaction.png\n[-][OOC-Chat] secondary words\n");
  const { main, secondary } = manager.views;
  const selection = doc.getSelection();
  const clearRange = t.mock.method(selection, "removeAllRanges");
  const own = main.rows.querySelector("[data-output-id]").firstChild;
  const other = secondary.rows.querySelector("[data-output-id]").firstChild;
  const double = (target) => !target.dispatchEvent(new win.MouseEvent("dblclick", { bubbles: true, cancelable: true }));
  client.preferences.autoScroll = "none";
  selection.setBaseAndExtent(own, 0, own, 4);
  assert.equal(double(main.element), false);
  assert.equal(selection.toString(), "main");
  assert.equal(main.paused, false);

  client.preferences.autoScroll = "dbl";
  for (const control of main.rows.querySelectorAll("a, button")) {
    assert.equal(double(control), false);
    assert.equal(selection.toString(), "main");
    assert.equal(main.paused, false);
  }
  selection.setBaseAndExtent(other, 0, other, 5);
  assert.equal(double(main.element), true);
  assert.equal(main.paused, true);
  assert.equal(clearRange.mock.callCount(), 0, "the pause gesture only explicitly clears its own pane's selection");
  selection.setBaseAndExtent(own, 0, own, 4);
  assert.equal(double(main.element), true);
  assert.equal(main.paused, false);
  assert.equal(clearRange.mock.callCount(), 1);
  assert.equal(doc.activeElement, client.inputReader);
});

test("virtual output cancels the hold timer on release, cancellation, and pointer exit", async (t) => {
  const { manager, client, win } = await createOutputApp(t);
  client.preferences.autoScroll = "long";
  const view = manager.views.main;
  const pending = new Map();
  let next = 0;
  t.mock.method(win, "setTimeout", (fn) => {
    pending.set(++next, fn);
    return next;
  });
  t.mock.method(win, "clearTimeout", (id) => pending.delete(id));
  const press = (type, button = 0) => view.element.dispatchEvent(new win.MouseEvent(type, { button, bubbles: true }));
  press("pointerdown", 2);
  assert.equal(pending.size, 0);
  for (const ending of ["pointerup", "pointercancel", "pointerleave"]) {
    press("pointerdown");
    assert.equal(pending.size, 1);
    press(ending);
    assert.equal(pending.size, 0, ending);
    assert.equal(view.paused, false);
  }
});

test("virtual output distinguishes first overscroll and empty-help events from user pauses", async (t) => {
  const { manager, client, feed } = await createOutputApp(t);
  client.preferences.scrollUpToPause = true;
  await feed("scroll reference\n");
  const { main, secondary } = manager.views;
  main.expectedScrollTop = null;
  main.element.scrollTop = -1;
  main.onScroll();
  assert.equal(main.following, true, "a first overscroll sample has no earlier position to move away from");
  assert.equal(main.paused, false);
  assert.equal(main.expectedScrollTop, -1);

  Object.defineProperties(main.element, {
    clientHeight: { value: 100 },
    scrollHeight: { value: 100 }
  });
  main.expectedScrollTop = 1;
  main.element.scrollTop = -0.01;
  main.onScroll();
  assert.equal(main.paused, true, "a full epsilon outside the clamp is still a scroll gesture");

  secondary.following = false;
  secondary.element.scrollTop = 0;
  secondary.expectedScrollTop = 20;
  const schedule = t.mock.method(secondary, "schedule", () => {});
  secondary.onScroll();
  assert.equal(secondary.paused, false);
  assert.equal(schedule.mock.callCount(), 0);
});

test("virtual output coalesces frames and ignores a late measurement after destruction", (t) => {
  const { window: win } = new JSDOM("<div id=\"output\" aria-live=\"polite\"></div>", { pretendToBeVisual: true });
  t.after(() => win.close());
  const doc = win.document;
  const element = doc.querySelector("#output");
  const frames = new Map();
  let nextFrame = 0;
  t.mock.method(win, "requestAnimationFrame", (callback) => {
    frames.set(++nextFrame, callback);
    return nextFrame;
  });
  const cancelFrame = t.mock.method(win, "cancelAnimationFrame", (id) => frames.delete(id));
  const setTimer = t.mock.method(win, "setTimeout");
  const clearTimer = t.mock.method(win, "clearTimeout");
  const heldPresses = () => setTimer.mock.calls.filter(({ arguments: args }) => args[1] === 2000);
  const press = () => element.dispatchEvent(new win.MouseEvent("pointerdown", { bubbles: true }));
  let notifyContainer;
  win.ResizeObserver = class {
    constructor(callback) { this.callback = callback; }
    observe(target) { if (target === element) notifyContainer = this.callback; }
    unobserve() {}
    disconnect() {}
  };

  const view = new VirtualOutputView({ element, client: { preferences: { autoScroll: "long" } }, win, name: "secondary" });
  assert.equal(element.getAttribute("aria-live"), null);
  view.append({ id: 1, runs: [{ text: "retained row", classes: [], inlineStyles: [] }] });
  view.render();
  const row = element.querySelector("[data-output-id]");
  assert.equal(row.textContent, "retained row");
  doc.dispatchEvent(new win.Event("selectionchange"));
  notifyContainer([]);
  assert.deepEqual([...frames.keys()], [1], "selection and resize share a pending frame");
  press();
  assert.equal(heldPresses().length, 1);
  const holdTimer = heldPresses()[0].result;

  view.destroy();
  assert.deepEqual(cancelFrame.mock.calls.map(({ arguments: args }) => args), [[1]]);
  assert.equal(frames.size, 0);
  assert.ok(clearTimer.mock.calls.some(({ arguments: [id] }) => id === holdTimer));
  assert.equal(row.isConnected, false);
  notifyContainer([]);
  doc.dispatchEvent(new win.Event("selectionchange"));
  press();
  assert.equal(frames.size, 0, "callbacks cannot queue layout for a retired pane");
  assert.equal(heldPresses().length, 1, "a retired pane no longer starts a long press");
});

test("the toolbar cancels pending layout work when its output panel is destroyed", async (t) => {
  for (const fontsReady of [false, true]) {
    await t.test(fontsReady ? "fonts ready before teardown" : "fonts ready after teardown", async (t) => {
      const { window: win } = new JSDOM(`
        <div class="output-shell">
          <div id="workspace">
            <div id="output-main-panel">
              <nav class="mini-controls">
                  <button id="button-output-split">Split</button>
                  <button id="button-auto-scroll"><span class="hidden-xs">Pause</span></button>
                </nav>
            </div>
            <div id="output-secondary-panel"><header></header></div>
          </div>
          <div class="input-buffer-row"></div>
        </div>`, { pretendToBeVisual: true });
      t.after(() => win.close());
      const doc = win.document;
      const workspace = doc.querySelector("#workspace");
      const main = doc.querySelector("#output-main-panel");
      const secondaryHeader = doc.querySelector("#output-secondary-panel header");
      const controls = doc.querySelector(".mini-controls");
      Object.defineProperty(main, "clientWidth", { value: 200 });
      const fonts = Promise.withResolvers();
      Object.defineProperty(doc, "fonts", { value: { ready: fonts.promise } });
      let measuredWidth = 120;
      const measurements = [];
      t.mock.method(win.HTMLElement.prototype, "getBoundingClientRect", function () {
        if (this.classList.contains("output-toolbar-measure")) {
          assert.equal(this.getAttribute("aria-hidden"), "true");
          assert.equal(this.querySelector("[id]"), null);
          assert.deepEqual([...this.querySelectorAll("button")].map((button) => button.textContent), ["CLOSE SPLIT", "RESUME SCROLL"]);
          measurements.push(measuredWidth);
          return { width: measuredWidth };
        }
        return { height: 44 };
      });

      let notify;
      const observed = [];
      const disconnect = t.mock.fn();
      win.ResizeObserver = class {
        constructor(callback) { notify = callback; }
        observe(element) { observed.push(element); }
        disconnect() { disconnect(); }
      };
      const frames = new Map();
      let nextFrame = 0;
      const schedule = t.mock.method(win, "requestAnimationFrame", (callback) => {
        frames.set(++nextFrame, callback);
        return nextFrame;
      });
      const cancel = t.mock.method(win, "cancelAnimationFrame", (id) => frames.delete(id));
      const unlisten = t.mock.method(win, "removeEventListener");
      const toolbar = setupOutputToolbar({ doc, win, workspace });

      assert.deepEqual(observed, [main, secondaryHeader]);
      assert.equal(controls.parentElement, main);
      assert.equal(workspace.style.getPropertyValue("--secondary-header-height"), "44px");
      assert.deepEqual(measurements, [120]);

      measuredWidth = 200;
      toolbar.resize();
      notify();
      win.dispatchEvent(new win.Event("resize"));
      const expectedWidths = [120, 200];
      if (fontsReady) {
        fonts.resolve();
        await Promise.resolve();
        expectedWidths.push(200);
      }
      assert.deepEqual(measurements, expectedWidths);
      assert.equal(schedule.mock.callCount(), 1);
      const frame = frames.get(1);
      frames.delete(1);
      frame();
      assert.equal(controls.classList.contains("compact-controls"), true);
      assert.equal(controls.nextElementSibling, doc.querySelector(".input-buffer-row"));

      win.dispatchEvent(new win.Event("resize"));
      assert.equal(frames.size, 1);
      toolbar.destroy();
      assert.equal(disconnect.mock.callCount(), 1);
      assert.equal(unlisten.mock.calls.some(({ arguments: args }) => args[0] === "resize"), true);
      assert.deepEqual(cancel.mock.calls.map(({ arguments: args }) => args), [[2]]);
      assert.equal(frames.size, 0);

      fonts.resolve();
      await Promise.resolve();
      win.dispatchEvent(new win.Event("resize"));
      assert.equal(schedule.mock.callCount(), 2);
      assert.deepEqual(measurements, expectedWidths);
    });
  }
});
