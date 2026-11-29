import test from "node:test";
import assert from "node:assert/strict";
import { createOutputApp, FakeRuleWorker } from "../../test-support/output-app.js";
import { recordText } from "../../src/client/features/output-windows/history.js";
import { exportSnapshot } from "../../src/client/features/output-windows/history-tools.js";
import { createRuleRunner } from "../../src/client/features/output-windows/rule-runner.js";

const start = "#$# SDWC-START-NOWRAP\n";
const end = "#$# SDWC-END-NOWRAP\n";
const lines = (view) => Array.from({ length: view.index.length }, (_, i) => recordText(view.index.at(i)));

test("panel routing uses group decisions and respects the captured split generation", async (t) => {
  const { manager } = await createOutputApp(t);
  const fromClosedSplit = { generation: manager.routeState().generation, secondary: true };
  assert.equal(manager.panelFor(fromClosedSplit), "main");

  manager.updateSettings({ open: true });
  const opened = manager.routeState();
  const routed = { generation: opened.generation, secondary: true };
  assert.equal(manager.panelFor(fromClosedSplit), "main");
  assert.equal(manager.panelFor(routed), "secondary");
  assert.equal(manager.panelFor({ ...routed, group: { ...routed, secondary: false } }), "main");
  assert.equal(manager.panelFor({ ...routed, secondary: false, group: routed }), "secondary");

  manager.updateSettings({ open: false });
  assert.equal(manager.panelFor(routed), "main");
  assert.equal(manager.panelFor(routed, opened), "secondary");
});

test("output indexing releases waiters only after the new row is indexed", async (t) => {
  const { manager, win } = await createOutputApp(t);
  let ready = false;
  const watchIndex = () => {
    manager.whenIndexed().then(() => { ready = true; });
  };
  watchIndex();
  await Promise.resolve();
  assert.equal(ready, true, "idle indexing resolves immediately");

  ready = false;
  const timers = t.mock.method(win, "setTimeout", () => 1);
  manager.appendRuns([{ text: "queued output\n", classes: [], inlineStyles: [] }], { local: true });
  assert.equal(manager.views.main.index.length, 0);
  watchIndex();
  await Promise.resolve();
  assert.equal(ready, false);

  assert.equal(timers.mock.callCount(), 1);
  timers.mock.calls[0].arguments[0]();
  await Promise.resolve();
  assert.equal(ready, true);
  assert.deepEqual(lines(manager.views.main), ["queued output"]);
});

test("output indexing drains later slices without repeating an announcement", async (t) => {
  const { doc, manager, win } = await createOutputApp(t);
  const timers = t.mock.method(win, "setTimeout", () => 1);
  let elapsed = 0;
  const clock = t.mock.method(win.performance, "now", () => elapsed);
  const rows = Array.from({ length: 65 }, (_, i) => `output row ${i + 1}`);
  const status = doc.querySelector("#output-announcements");
  const observer = new win.MutationObserver(() => {});
  observer.observe(status, { childList: true });
  t.after(() => observer.disconnect());

  manager.appendRuns([{ text: rows.join("\n") + "\n", classes: [], inlineStyles: [] }], { local: true });
  let ready = false;
  manager.whenIndexed().then(() => { ready = true; });
  clock.mock.mockImplementationOnce(() => 0);
  elapsed = 9;
  assert.equal(timers.mock.callCount(), 1);
  timers.mock.calls[0].arguments[0]();

  assert.equal(manager.views.main.index.length, 64);
  assert.equal(status.textContent, rows.slice(-20).join("\n"));
  assert.equal(observer.takeRecords().length, 1);
  await Promise.resolve();
  assert.equal(ready, false);
  assert.equal(timers.mock.callCount(), 2);

  timers.mock.calls[1].arguments[0]();
  assert.equal(observer.takeRecords().length, 0, "the same batch only updates the live region once");
  await Promise.resolve();
  assert.equal(ready, true);
  assert.deepEqual(lines(manager.views.main), rows);
});

test("output commitment resumes on its next turn even without more socket traffic", async (t) => {
  const { manager, win } = await createOutputApp(t);
  const timers = t.mock.method(win, "setTimeout", () => 1);
  const clock = t.mock.method(win.performance, "now", () => 109);
  clock.mock.mockImplementationOnce(() => 100);
  const rows = Array.from({ length: 129 }, (_, i) => `committed row ${i + 1}`);

  manager.appendRuns([{ text: rows.join("\n") + "\n", classes: [], inlineStyles: [] }], { local: true });
  assert.equal(timers.mock.callCount(), 2, "the budget queues both more commitment and indexing");
  assert.equal(manager.committed, 64);
  assert.equal(manager.views.main.index.length, 0);

  const extra = "row before the queued slice";
  rows.push(extra);
  clock.mock.mockImplementationOnce(() => 100);
  manager.appendRuns([{ text: extra + "\n", classes: [], inlineStyles: [] }], { local: true });
  assert.equal(manager.committed, 128);
  assert.equal(timers.mock.callCount(), 2, "another batch must reuse the already scheduled continuation");

  timers.mock.calls[0].arguments[0]();
  timers.mock.calls[1].arguments[0]();
  assert.equal(timers.mock.callCount(), 2, "draining the final row schedules no additional work");
  assert.deepEqual(lines(manager.views.main), rows);
});

test("output commitment completes a slice at exactly eight milliseconds without yielding", async (t) => {
  const { manager, win } = await createOutputApp(t);
  const timers = t.mock.method(win, "setTimeout", () => 1);
  const clock = t.mock.method(win.performance, "now", () => 108);
  clock.mock.mockImplementationOnce(() => 100);
  const rows = Array.from({ length: 65 }, (_, index) => "boundary row " + index);
  manager.appendRuns([{ text: rows.join("\n") + "\n", classes: [], inlineStyles: [] }], { local: true });
  assert.equal(timers.mock.callCount(), 1, "only indexing needs a new turn");
  timers.mock.calls[0].arguments[0]();
  assert.deepEqual(lines(manager.views.main), rows);
});

test("projection clear drops pending screen reader announcements", async (t) => {
  const { doc, manager, win } = await createOutputApp(t);
  const timers = t.mock.method(win, "setTimeout", () => 1);
  manager.appendRuns([{ text: "discard this announcement\n", classes: [], inlineStyles: [] }], { local: true });
  assert.equal(timers.mock.callCount(), 1);
  manager.clear();
  timers.mock.calls[0].arguments[0]();
  assert.equal(doc.querySelector("#output-announcements").textContent, "");
  assert.deepEqual(lines(manager.views.main), []);
});

test("projection snapshots wait for the pending block decision within their captured bounds", { timeout: 5000 }, async (t) => {
  const { manager, client } = await createOutputApp(t);
  manager.updateSettings({ open: true, selected: ["grid-output"] });
  const reply = Promise.withResolvers();
  const match = t.mock.method(manager.runner, "match", (batch) =>
    batch[0] === "[g] header" ? reply.promise : Promise.resolve(batch.map(() => false)));

  client.parseSocketData("first\n" + start + "[g] header\ncontinuation\n" + end + "last\n");
  await manager.inputQueue.idle();
  const { id: first } = manager.history.get(manager.history.first + 1);
  const { id: last } = manager.history.get(first + 1);
  let completed = false;
  const snapshot = manager.snapshot(undefined, first, last).then((value) => { completed = true; return value; });
  await manager.inputQueue.idle();
  await new Promise(setImmediate);
  assert.ok(match.mock.calls.some(({ arguments: [batch] }) => batch[0] === "[g] header"));
  assert.equal(manager.routing.size, 1);
  assert.equal(completed, false, "the snapshot must wait for the block's destination");

  reply.resolve([true]);
  const retained = [...await snapshot];
  assert.deepEqual(retained.map(recordText), ["[g] header", "continuation"]);
  assert.deepEqual(retained.map((row) => manager.panelFor(row)), ["secondary", "secondary"]);
  await manager.idle();
  assert.deepEqual(lines(manager.views.main), ["first", "last"]);
  assert.deepEqual(lines(manager.views.secondary), ["[g] header", "continuation"]);
  assert.equal(manager.pending.size, 0);
  assert.equal(manager.routing.size, 0);
});

test("projection pruning cancels discarded work and retains the last row of a partially pruned batch", { timeout: 5000 }, async (t) => {
  const { manager, client } = await createOutputApp(t);
  manager.updateSettings({ open: true, selected: ["grid-output"] });
  const jobs = [];
  t.mock.method(manager.runner, "match", (batch, _rules, { signal }) => {
    const reply = Promise.withResolvers();
    signal?.addEventListener("abort", () => reply.resolve(batch.map(() => false)), { once: true });
    jobs.push({ batch, signal, resolve: reply.resolve });
    return reply.promise;
  });
  manager.startBlock();
  manager.appendRuns([{ text: "[g] discarded block\nblock body\n", classes: [], inlineStyles: [] }]);
  manager.endBlock();
  for (const text of ["[g] discarded batch\n", "discarded earlier row\n[g] retained last row\n"]) {
    manager.appendRuns([{ text, classes: [], inlineStyles: [] }]);
  }
  assert.deepEqual(jobs.map(({ batch }) => batch), [["[g] discarded block"], ["[g] discarded batch"], ["discarded earlier row", "[g] retained last row"]]);
  client.preferences.performanceBuffer = 1;
  manager.prune();
  assert.equal(jobs[0].signal?.aborted, true, "an evicted block must cancel its routing request");
  assert.equal(jobs[1].signal.aborted, true);
  assert.equal(jobs[2].signal.aborted, false, "the row exactly at the retention boundary still needs its decision");
  assert.equal(manager.routing.size, 1);

  jobs[2].resolve([false, true]);
  await manager.idle();
  assert.deepEqual(lines(manager.views.main), []);
  assert.deepEqual(lines(manager.views.secondary), ["[g] retained last row"]);
  assert.equal(manager.pending.size, 0);
  assert.equal(manager.routing.size, 0);
});

test("projection after a split closes preserves only anchors that still belong to their pane", async (t) => {
  const { manager, feed } = await createOutputApp(t);
  manager.updateSettings({ open: true, selected: ["grid-output"] });
  await feed("first\nmain anchor\n" + start + "[g] secondary anchor\nblock tail\n" + end);
  const { main, secondary } = manager.views;
  assert.deepEqual(lines(main), ["first", "main anchor"]);
  assert.deepEqual(lines(secondary), ["[g] secondary anchor", "block tail"]);
  const anchor = { id: main.index.at(1).id, offset: 3 };
  main.anchor = anchor;
  main.following = false;
  secondary.setPaused(true);
  secondary.anchor = { id: secondary.index.at(0).id, offset: 2 };

  manager.updateSettings({ open: false });
  assert.deepEqual(main.anchor, anchor);
  assert.equal(main.following, false);
  assert.equal(main.pendingJump, true);
  assert.equal(secondary.anchor, null);
  assert.equal(secondary.pendingJump, false);
  await manager.idle();
  assert.deepEqual(lines(main), ["first", "main anchor", "[g] secondary anchor", "block tail"]);
  assert.deepEqual(lines(secondary), []);
  assert.equal(main.unread, 0);
  assert.equal(secondary.unread, 0);
});

test("grid blocks route using the first nonblank ANSI-stripped line and stream before END", async (t) => {
  const { manager, client, feed } = await createOutputApp(t);
  client.preferences.sdwcNowrapBlocks = true;
  manager.updateSettings({ open: true, selected: ["grid-output"] });
  await feed("before\n" + start + "\n  \n");
  await feed("\u001b[32m[g] Header\u001b[0m\n");
  assert.deepEqual(lines(manager.views.secondary), ["", "  ", "[g] Header"]);
  await feed("[g] Body\ncontinuation without prefix\n");
  manager.appendLocal(">look\n", { echo: true });
  await manager.idle();
  await feed(end + "after\n");
  assert.deepEqual(lines(manager.views.main), ["before", ">look", "after"]);
  assert.deepEqual(lines(manager.views.secondary), ["", "  ", "[g] Header", "[g] Body", "continuation without prefix"]);
  const view = manager.views.secondary;
  view.render();
  assert.equal(view.rows.querySelectorAll(".output-nowrap-row").length, 5);
  assert.equal(view.index.at(0).group, view.index.at(4).group);
  const html = (await exportSnapshot(await manager.snapshot(), { client })).join("");
  assert.match(html, /sdwc-nowrap-block/);
  assert.match(html, /xterm256-Green/);
  assert.ok(html.indexOf("Header") < html.indexOf("Body"));
  assert.ok(html.indexOf("Body") < html.indexOf("&gt;look"));
  assert.ok(html.indexOf("&gt;look") < html.indexOf("after"));
});

test("a duplicate nowrap start preserves the original block and its routing", async (t) => {
  const { manager, feed } = await createOutputApp(t);
  manager.updateSettings({ open: true, selected: ["grid-output"] });
  await feed(start + "[g] header\n");
  const block = manager.views.secondary.index.at(0).group;
  manager.updateSettings({ selected: [] });
  await feed(start + "continuation\n" + end + "ordinary output\n");

  assert.deepEqual(lines(manager.views.secondary), ["[g] header", "continuation"]);
  assert.equal(manager.views.secondary.index.at(1).group === block, true);
  assert.deepEqual(lines(manager.views.main), ["ordinary output"]);
});

test("a standalone nowrap end releases held rows and an extra end leaves ordinary output intact", async (t) => {
  const { client, feed, manager } = await createOutputApp(t);
  manager.updateSettings({ open: true, selected: ["grid-output"] });

  client.parseSocketData(start + "  \n");
  await manager.inputQueue.idle();
  await manager.whenIndexed();
  assert.deepEqual(lines(manager.views.main), []);

  client.parseSocketData(end);
  await manager.inputQueue.idle();
  await manager.whenIndexed();
  assert.deepEqual(lines(manager.views.main), ["  "]);

  await feed(end + "ordinary output\n");
  assert.deepEqual(lines(manager.views.main), ["  ", "ordinary output"]);
  assert.deepEqual(lines(manager.views.secondary), []);
});

test("blank-only blocks finish in main and later matching lines cannot split a nonmatching block", async (t) => {
  const { manager, feed } = await createOutputApp(t);
  manager.updateSettings({ open: true, selected: ["grid-output"] });
  await feed(start + "\n \n" + end + start + "ordinary header\n[g] later match\n" + end);
  assert.deepEqual(lines(manager.views.main), ["", " ", "ordinary header", "[g] later match"]);
  assert.equal(manager.views.secondary.index.length, 0);
});

test("block routing survives filter changes and close/reopen keeps the whole old block in main", async (t) => {
  const { manager, feed } = await createOutputApp(t);
  manager.updateSettings({ open: true, selected: ["grid-output"] });
  await feed(start + "[g] first\n");
  manager.updateSettings({ selected: [] });
  await feed("[g] second\n");
  assert.equal(manager.views.secondary.index.length, 2);
  manager.closeSplit();
  manager.updateSettings({ open: true, selected: ["grid-output"] });
  await feed("[g] third\n" + end + start + "[g] new block\n" + end);
  assert.deepEqual(lines(manager.views.main), ["[g] first", "[g] second", "[g] third"]);
  assert.deepEqual(lines(manager.views.secondary), ["[g] new block"]);
});

test("routing is independent of nowrap display and frozen when the START marker arrives", async (t) => {
  const { manager, client, feed } = await createOutputApp(t);
  client.preferences.sdwcNowrapBlocks = false;
  await feed(start);
  manager.updateSettings({ open: true, selected: ["grid-output"] });
  await feed("[g] started while closed\n" + end + start + "[g] started while open\n" + end);
  assert.deepEqual(lines(manager.views.main), ["[g] started while closed"]);
  assert.deepEqual(lines(manager.views.secondary), ["[g] started while open"]);
  assert.equal(manager.views.secondary.rows.querySelector(".output-nowrap-row"), null);
});

test("queued block data keeps the filters active when it arrived", async (t) => {
  const { manager, client, feed } = await createOutputApp(t);
  manager.updateSettings({ open: true, selected: ["grid-output"] });

  client.parseSocketData(start + "[g] queued header\nqueued body\n" + end);
  manager.updateSettings({ selected: [] });
  await feed("[g] later output\n");

  assert.deepEqual(lines(manager.views.secondary), ["[g] queued header", "queued body"]);
  assert.deepEqual(lines(manager.views.main), ["[g] later output"]);
});

test("the routing worker sees only eligible output and one line per block", async (t) => {
  const requests = [];
  class RecordingWorker extends FakeRuleWorker {
    postMessage(message) {
      requests.push(message.lines);
      super.postMessage(message);
    }
  }
  const { manager, feed } = await createOutputApp(t, { workerFactory: () => new RecordingWorker() });

  manager.updateSettings({ selected: ["grid-output"] });
  await feed("[g] while split is closed\n" + start + "[g] closed block\n" + end);
  assert.deepEqual(requests, []);
  manager.updateSettings({ open: true });
  await feed(start);
  manager.appendLocal("[g] matching local echo\n", { echo: true });
  await feed("[g] block first\n[g] block tail\n" + end + "[g] standalone\n");

  assert.deepEqual(requests, [["[g] block first"], ["[g] standalone"]]);
  assert.deepEqual(lines(manager.views.main), ["[g] while split is closed", "[g] closed block", "[g] matching local echo"]);
  assert.deepEqual(lines(manager.views.secondary), ["[g] block first", "[g] block tail", "[g] standalone"]);
});

test("large streaming blocks test only one line and prune as whole units", async (t) => {
  const requests = [];
  class CountingWorker extends FakeRuleWorker {
    postMessage(message) { requests.push(message.lines); super.postMessage(message); }
  }
  const { manager, client, feed } = await createOutputApp(t, { workerFactory: () => new CountingWorker() });
  manager.updateSettings({ open: true, selected: ["grid-output"] });
  await feed(start);
  for (let batch = 0; batch < 4; batch++) {
    await feed(Array.from({ length: 5000 }, (_, i) => "[g] row " + (batch * 5000 + i)).join("\n") + "\n");
  }
  assert.deepEqual(requests, [["[g] row 0"]]);
  assert.equal(manager.views.secondary.index.length, 20_000);
  assert.ok(manager.views.secondary.mounted.size < 150);
  client.preferences.performanceBuffer = 10;
  manager.prune();
  await feed("[g] discarded suffix\n" + end + "after\n");
  assert.equal(manager.views.secondary.index.length, 0);
  assert.deepEqual([...manager.history.snapshot()].map(recordText), ["after"]);
});

test("a stalled block decision falls back to main in order and stays there", async (t) => {
  const { manager, feed } = await createOutputApp(t);
  manager.runner.cancel();
  manager.runner = createRuleRunner({
    timeoutMs: 15,
    workerFactory: () => ({ addEventListener() {}, postMessage() {}, terminate() {} }),
    onError: (message) => manager.report(message)
  });
  manager.updateSettings({ open: true, selected: ["grid-output"] });
  await feed("before\n" + start + "[g] first\n[g] second\n");
  await feed("[g] third\n" + end + "after\n");
  assert.deepEqual(lines(manager.views.main), ["before", "[g] first", "[g] second", "[g] third", "after"]);
  assert.equal(manager.views.secondary.index.length, 0);
});

test("clear during a pending decision releases the old block and reconnect ends routing inheritance", async (t) => {
  const workers = [];
  class HeldWorker extends FakeRuleWorker {
    postMessage(message) { this.message = message; }
    release() { super.postMessage(this.message); }
  }
  const { manager, client, feed } = await createOutputApp(t, { workerFactory: () => {
    const worker = new HeldWorker(); workers.push(worker); return worker;
  } });
  manager.updateSettings({ open: true, selected: ["grid-output"] });
  client.parseSocketData(start + "[g] discarded\n");
  await manager.inputQueue.idle();
  assert.equal(manager.routing.size, 1);
  client.parseSocketData(end + "discard queued socket output\n");
  manager.clear();
  assert.equal(workers[0].terminated, true, "clearing stops the running routing worker");
  assert.equal(manager.routing.size, 0, "clearing releases old routing controllers before the next batch");
  workers[0].release();
  manager.updateSettings({ selected: [] });
  await feed("after clear\n");
  assert.deepEqual(lines(manager.views.main), ["after clear"]);
  manager.updateSettings({ selected: ["grid-output"] });
  client.parseSocketData(start + "[g] before reconnect\n");
  await manager.inputQueue.idle();
  workers.at(-1).release();
  await manager.idle();
  client.resetOutputStream();
  await feed("ordinary output after reconnect\n");
  assert.deepEqual(lines(manager.views.secondary), ["[g] before reconnect"]);
  assert.deepEqual(lines(manager.views.main), ["after clear", "ordinary output after reconnect"]);
});

test("transport reset drops stale queued output even with context menus disabled", async (t) => {
  const { manager, client, feed } = await createOutputApp(t);
  await feed("retained history\n");
  assert.equal(client.contextMenus, undefined);

  client.parseSocketData("stale data from old transport\n");
  client.resetOutputStream();
  await feed("fresh data\n");

  assert.deepEqual(lines(manager.views.main), ["retained history", "fresh data"]);
});
