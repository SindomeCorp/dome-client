import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { createOutputApp } from "../../test-support/output-app.js";
import { JSDOM } from "jsdom";
import { exportSnapshot } from "../../src/client/features/output-windows/history-tools.js";

const settle = () => new Promise((resolve) => setTimeout(resolve, 180));
async function expectText(element, expected) {
  for (let attempt = 0; attempt < 150; attempt++) {
    if (element.textContent === expected) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(element.textContent, expected);
}

async function expectProbe(probe, message) {
  const deadline = new AbortController();
  try {
    await Promise.race([
      probe,
      delay(2000, undefined, { signal: deadline.signal }).then(() => assert.fail(message))
    ]);
  } finally {
    deadline.abort();
  }
}

test("Find searches unmounted output, scopes results, and clears old highlights", async (t) => {
  const { manager, feed, doc, win } = await createOutputApp(t);
  manager.updateSettings({ open: true, selected: ["team-chat"] });
  await feed("first literal .* here\n[-][Team-Chat] literal .* there\nthird line\n");
  manager.tools.open();
  const query = doc.querySelector("#output-find-query");
  query.value = "literal .*";
  query.dispatchEvent(new win.Event("input"));
  await settle();
  assert.match(doc.querySelector("#output-find-count").textContent, /1 of 2/);
  manager.views.main.render();
  assert.equal(doc.querySelector("#lineBuffer mark").textContent, "literal .*");
  doc.querySelector("#output-find").dispatchEvent(new win.Event("submit", { cancelable: true }));
  await settle();
  manager.views.secondary.render();
  assert.equal(doc.querySelector("#secondaryBuffer mark").textContent, "literal .*");
  query.value = "third";
  query.dispatchEvent(new win.Event("input"));
  await settle();
  manager.views.main.render();
  manager.views.secondary.render();
  assert.equal(doc.querySelectorAll("mark").length, 1);
  assert.equal(doc.querySelector("mark").textContent, "third");
  const scope = doc.querySelector("#output-find-scope");
  scope.value = "secondary";
  scope.dispatchEvent(new win.Event("input"));
  await settle();
  assert.equal(doc.querySelector("#output-find-count").textContent, "No matches");
  manager.updateSettings({ open: false });
  assert.equal(scope.value, "all");
  doc.querySelector("#output-find-close").click();
  assert.equal(doc.querySelector("#output-find").classList.contains("hide"), true);
});

test("Find preserves an active occurrence across new output and pruning in a scoped search", async (t) => {
  const { manager, feed, doc, win, client } = await createOutputApp(t);
  manager.updateSettings({ open: true, selected: ["team-chat"] });
  await feed("keep Needle one\n[-][Team-Chat] Needle excluded\nkeep Needle two\nkeep needle excluded\nkeep Needle three\n");
  const query = doc.querySelector("#output-find-query");
  const scope = doc.querySelector("#output-find-scope");
  const matchCase = doc.querySelector("#output-find-case");
  const count = doc.querySelector("#output-find-count");
  const previous = doc.querySelector("#output-find-previous");
  const next = () => doc.querySelector("#output-find").dispatchEvent(new win.Event("submit", { cancelable: true }));
  const highlighted = () => manager.views.main.highlight?.id;
  const mark = (name) => {
    manager.views[name].render();
    return manager.views[name].element.querySelector("mark")?.textContent;
  };
  query.value = "Needle";
  scope.value = "main";
  matchCase.checked = true;
  manager.tools.open();
  await expectText(count, "1 of 3");
  assert.equal(highlighted(), undefined, "opening searches without jumping");
  next();
  await expectText(count, "2 of 3");
  assert.equal(highlighted(), 3);
  assert.equal(mark("main"), "Needle");

  await feed("[-][Team-Chat] Needle still excluded\nkeep Needle four\n");
  await expectText(count, "2 of 4");
  assert.equal(highlighted(), 3);
  client.preferences.performanceBuffer = 6;
  manager.prune();
  await expectText(count, "1 of 3");
  assert.equal(highlighted(), 3);
  previous.click();
  await expectText(count, "3 of 3");
  assert.equal(highlighted(), 7);
  next();
  await expectText(count, "1 of 3");
  assert.equal(highlighted(), 3);

  scope.value = "secondary";
  scope.dispatchEvent(new win.Event("input"));
  await expectText(count, "1 of 2");
  assert.equal(mark("main"), undefined);
  assert.equal(mark("secondary"), "Needle");
  assert.equal(manager.activePanel, "secondary");

  scope.value = "all";
  scope.dispatchEvent(new win.Event("input"));
  await expectText(count, "1 of 5");
  assert.equal(mark("secondary"), "Needle");
  next();
  await expectText(count, "2 of 5");
  assert.equal(mark("secondary"), undefined);
  assert.equal(mark("main"), "Needle");
  assert.equal(manager.activePanel, "main");

  query.value = "new search";
  query.dispatchEvent(new win.Event("input"));
  const jump = t.mock.method(manager.views.main, "jump");
  next();
  await new Promise(setImmediate);
  assert.equal(jump.mock.callCount(), 0, "a change to the query immediately invalidates navigation");

  query.value = "Needle";
  scope.value = "main";
  scope.dispatchEvent(new win.Event("input"));
  await expectText(count, "1 of 3");
  manager.updateSettings({ open: false });
  await expectText(count, "1 of 5");
  assert.equal(mark("main"), undefined, "routing refresh does not jump to an occurrence");
});

test("Find keeps pending jumps scoped to the active search and route", async (t) => {
  for (const action of ["close", "change query", "newer result", "routing change", "output arrives", "dispose"]) {
    await t.test(action, async (t) => {
      const { manager, feed, doc, win } = await createOutputApp(t);
      await feed("first needle\nsecond needle\nreplacement\n");
      manager.tools.open();
      const form = doc.querySelector("#output-find");
      const query = doc.querySelector("#output-find-query");
      query.value = "needle";
      query.dispatchEvent(new win.Event("input"));
      await expectText(doc.querySelector("#output-find-count"), "1 of 2");
      const view = manager.views.main;
      const previous = view.highlight;
      assert.equal(previous.id, 1);

      let indexed = Promise.withResolvers();
      const waitForIndex = manager.whenIndexed.bind(manager);
      const heldIndex = t.mock.method(manager, "whenIndexed", () => indexed.promise);
      const submit = (calls) => {
        const event = new win.Event("submit", { cancelable: true });
        form.dispatchEvent(event);
        assert.equal(event.defaultPrevented, true, "Find must keep the page open when submitted");
        assert.equal(heldIndex.mock.callCount(), calls, "submission must queue the next match");
      };
      submit(1);
      const stale = indexed;
      if (action === "close") {
        doc.querySelector("#output-find-close").click();
      } else if (action === "change query") {
        query.value = "replacement";
        query.dispatchEvent(new win.Event("input"));
      } else if (action === "newer result") {
        indexed = Promise.withResolvers();
        submit(2);
        indexed.resolve();
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(view.highlight, previous);
      } else if (action === "routing change") {
        manager.updateSettings({ open: true, selected: ["team-chat"] });
        await waitForIndex();
      } else if (action === "dispose") {
        manager.tools.cancel();
      } else {
        manager.tools.changed();
      }
      stale.resolve();
      await new Promise(resolve => setImmediate(resolve));
      if (action === "output arrives") assert.equal(view.highlight.id, 2);
      else if (action === "close" || action === "routing change") assert.equal(view.highlight, null);
      else assert.deepEqual(view.highlight, previous);
    });
  }
});

test("editing the Find query retires an in-flight snapshot before the next debounce", async (t) => {
  const { manager, feed, doc, win } = await createOutputApp(t);
  await feed("old needle\nnew replacement\n");
  manager.tools.open();
  const query = doc.querySelector("#output-find-query");
  const count = doc.querySelector("#output-find-count");
  await expectText(count, "");
  const pending = Promise.withResolvers();
  const started = Promise.withResolvers();
  const snapshot = manager.snapshot.bind(manager);
  let hold = true;
  const readSnapshot = t.mock.method(manager, "snapshot", (signal, ...args) => {
    if (hold) {
      hold = false;
      started.resolve(signal);
      return pending.promise;
    }
    return snapshot(signal, ...args);
  });
  const update = (value) => {
    query.value = value;
    query.dispatchEvent(new win.Event("input"));
  };
  update("need");
  update("needle");
  await expectText(count, "Searching…");
  const oldSignal = await started.promise;
  manager.tools.changed();
  await settle();
  manager.tools.changed();
  update("replacement");
  pending.resolve(manager.history.snapshot());
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(manager.views.main.highlight, null);
  assert.equal(oldSignal.aborted, true);
  assert.equal(readSnapshot.mock.callCount(), 1, "the queued refresh must not bypass the replacement debounce");
  await expectText(count, "1 of 1");
  manager.views.main.render();
  assert.equal(doc.querySelector("#lineBuffer mark").textContent, "replacement");
  await settle();
  assert.equal(readSnapshot.mock.callCount(), 2, "rapid input and arrivals must coalesce into one replacement search");
});

test("Find waits for the first live matches without carrying navigation through an empty search", async (t) => {
  const { manager, feed, doc, win } = await createOutputApp(t);
  await feed("unrelated output\n");
  const query = doc.querySelector("#output-find-query");
  const count = doc.querySelector("#output-find-count");
  const previous = doc.querySelector("#output-find-previous");
  const view = manager.views.main;
  query.value = "future";
  manager.tools.open();
  await expectText(count, "No matches");
  previous.click();
  doc.querySelector("#output-find").dispatchEvent(new win.Event("submit", { cancelable: true }));
  await feed("future first\nfuture last\n");
  await expectText(count, "1 of 2");
  assert.equal(view.highlight, null);
  previous.click();
  await expectText(count, "2 of 2");
  assert.equal(view.highlight.id, 3);
  previous.click();
  await expectText(count, "1 of 2");
  assert.equal(view.highlight.id, 2);
});

test("Find skips pruned occurrences before indexing and while a jump is waiting", async (t) => {
  const { manager, feed, client, doc, win } = await createOutputApp(t);
  await feed("needle first\nneedle second\nneedle last\n");
  manager.tools.open();
  const query = doc.querySelector("#output-find-query");
  const count = doc.querySelector("#output-find-count");
  const previous = doc.querySelector("#output-find-previous");
  const next = () => doc.querySelector("#output-find").dispatchEvent(new win.Event("submit", { cancelable: true }));
  query.value = "needle";
  query.dispatchEvent(new win.Event("input"));
  await expectText(count, "1 of 3");

  const gate = Promise.withResolvers();
  t.after(gate.resolve);
  const whenIndexed = manager.whenIndexed.bind(manager);
  let hasHeld = false;
  const indexed = t.mock.method(manager, "whenIndexed", () => {
    if (hasHeld) return whenIndexed();
    hasHeld = true;
    return gate.promise;
  });
  const jump = t.mock.method(manager.views.main, "jump");
  next();
  assert.equal(indexed.mock.callCount(), 1);
  client.preferences.performanceBuffer = 1;
  manager.prune();
  assert.equal(manager.history.first, 3);
  previous.click();
  assert.equal(indexed.mock.callCount(), 1, "a pruned occurrence has no valid jump target");
  gate.resolve();
  await new Promise(setImmediate);
  assert.equal(jump.mock.callCount(), 0, "a target removed while indexing is skipped");

  await expectText(count, "1 of 1");
  next();
  await new Promise(setImmediate);
  assert.equal(jump.mock.callCount(), 1);
  assert.equal(manager.views.main.highlight.id, 3);
});

test("Find close aborts a pending snapshot quietly and falls back when the original focus disappears", async (t) => {
  const { manager, client, doc, feed, messages } = await createOutputApp(t);
  await feed("available needle\n");
  const query = doc.querySelector("#output-find-query");
  const close = doc.querySelector("#output-find-close");
  const count = doc.querySelector("#output-find-count");
  const previous = doc.createElement("button");
  doc.body.append(previous);
  previous.focus();
  const started = Promise.withResolvers();
  t.mock.method(manager, "snapshot", (signal) => new Promise((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    started.resolve(signal);
  }), { times: 1 });
  query.value = "needle";
  manager.tools.open();
  await expectProbe(started.promise, "Find should start a snapshot when opened");
  const signal = await started.promise;
  previous.remove();
  close.click();
  assert.equal(signal.aborted, true);
  assert.equal(doc.activeElement, client.inputReader);
  await new Promise(setImmediate);
  assert.equal(messages.some((message) => message.startsWith("Output search failed")), false);

  doc.querySelector("#button-output-find").click();
  await expectText(count, "1 of 1");
  assert.equal(doc.activeElement, query);
  assert.equal(manager.views.main.highlight, null);
});

test("Find cannot replace new matches with an obsolete empty snapshot", async (t) => {
  const { manager, doc, win, feed } = await createOutputApp(t);
  await feed("first needle\nsecond needle\n");
  const held = Promise.withResolvers();
  const started = Promise.withResolvers();
  t.after(() => held.resolve(manager.history.snapshot()));
  t.mock.method(manager, "snapshot", (signal) => {
    started.resolve(signal);
    return held.promise;
  }, { times: 1 });
  manager.tools.open();
  await expectProbe(started.promise, "opening Find should prepare the empty query's snapshot");

  const query = doc.querySelector("#output-find-query");
  const count = doc.querySelector("#output-find-count");
  query.value = "needle";
  query.dispatchEvent(new win.Event("input"));
  await expectText(count, "1 of 2");
  assert.equal((await started.promise).aborted, true);
  held.resolve(manager.history.snapshot());
  await new Promise(setImmediate);
  doc.querySelector("#output-find").dispatchEvent(new win.Event("submit", { cancelable: true }));
  await expectText(count, "2 of 2");
  assert.equal(manager.views.main.highlight.id, 2);
});

test("Find centers a result while keyboard jumps retain top alignment and manual scroll cancels centering", async (t) => {
  const { manager, feed, doc, win } = await createOutputApp(t);
  await feed(Array.from({ length: 2000 }, (_, i) => "row " + i + (i === 999 ? " CENTER_NEEDLE" : "")).join("\n") + "\n");
  const view = manager.views.main;
  Object.defineProperties(view.element, {
    clientHeight: { value: 400 },
    scrollHeight: { get: () => view.index.total + 25 }
  });
  view.element.style.padding = "10px 0 15px";
  manager.tools.open();
  const query = doc.querySelector("#output-find-query");
  query.value = "CENTER_NEEDLE";
  query.dispatchEvent(new win.Event("input"));
  await settle();
  view.render();
  const index = view.index.indexOfId(1000);
  const rowCenter = (view.index.prefix(index) + view.index.prefix(index + 1)) / 2;
  assert.equal(view.element.scrollTop, rowCenter - view.viewportHeight() / 2);
  assert.equal(view.paused, true);
  assert.equal(view.highlight.id, 1000);
  assert.ok(view.mounted.size < 150);
  const searchedPosition = view.element.scrollTop;
  doc.querySelector("#output-find-close").click();
  view.render();
  assert.equal(view.element.scrollTop, searchedPosition, "closing Find must not move the selected viewport");
  view.jump(1000, { start: 0, length: 3 }, { align: "center" });
  view.render();
  view.element.scrollTop -= 20;
  view.onScroll();
  const manualPosition = view.element.scrollTop;
  view.render();
  assert.equal(view.element.scrollTop, manualPosition, "a manual scroll must not snap back to the result");
  assert.equal(view.anchor.align, undefined);
  view.jump(1000);
  view.render();
  assert.equal(view.element.scrollTop, view.index.prefix(index), "ordinary row navigation stays top-aligned");
});

test("centering uses the measured wrapped match and preserves the viewport when reindexing", async (t) => {
  const { manager, feed } = await createOutputApp(t);
  manager.updateSettings({ open: true });
  await feed(Array.from({ length: 1000 }, (_, i) => "row " + i).join("\n") + "\n");
  const view = manager.views.main;
  Object.defineProperties(view.element, {
    clientHeight: { value: 400 },
    scrollHeight: { get: () => view.index.total }
  });
  view.jump(500, { start: 0, length: 3 }, { align: "center" });
  view.render();
  const row = view.mounted.get(500);
  row.getBoundingClientRect = () => ({ top: 100, height: 2000 });
  row.querySelector("mark").getClientRects = () => [{ top: 900, height: 20 }];
  view.render();
  view.render();
  assert.equal(view.anchor.offset, 810, "use the highlighted fragment rather than the whole wrapped row's center");
  assert.equal(view.element.scrollTop, view.index.prefix(499) + 810 - view.viewportHeight() / 2);
  const topId = view.index.at(view.index.offsetIndex(view.logicalTop())).id;
  manager.updateSettings({ open: false });
  await manager.idle();
  view.render();
  assert.equal(view.anchor.id, topId, "reindexing retains the visible top anchor after clearing the highlight");
  assert.equal(view.anchor.align, undefined);
});

test("pruning selected native text clears the selection with an explanation", async (t) => {
  const { manager, client, doc, feed, messages } = await createOutputApp(t);
  await feed("one\ntwo\nthree\nfour\nfive\n");
  doc.getSelection().selectAllChildren(manager.views.main.mounted.get(2));
  client.preferences.performanceBuffer = 2;
  manager.prune();
  assert.equal(doc.getSelection().isCollapsed, true);
  assert.ok(messages.some((message) => message.includes("text selection was cleared")));
});

test("output selection survives at the pruning boundary until an endpoint is evicted", async (t) => {
  for (const [direction, anchorId, focusId] of [["forward", 4, 5], ["reverse", 5, 4]]) {
    await t.test(direction, async (t) => {
      const { manager, client, doc, feed, messages } = await createOutputApp(t);
      await feed("one\ntwo\nthree\nfour\nfive\n");
      const { mounted } = manager.views.main;
      const anchor = mounted.get(anchorId).firstChild;
      const focus = mounted.get(focusId).firstChild;
      const selection = doc.getSelection();
      selection.setBaseAndExtent(anchor, 2, focus, 1);

      client.preferences.performanceBuffer = 2;
      manager.prune();
      assert.equal(manager.history.first, 4);
      assert.equal(selection.anchorNode, anchor);
      assert.equal(selection.focusNode, focus);
      assert.equal(selection.isCollapsed, false);
      assert.deepEqual(messages, []);

      await feed("six\n");
      assert.equal(manager.history.first, 5);
      assert.equal(selection.isCollapsed, true);
      assert.deepEqual(messages, ["The text selection was cleared because some of its history was removed."]);
    });
  }
});

test("pruning does not treat selection endpoints outside the output as lost history", async (t) => {
  const { manager, client, doc, feed, messages } = await createOutputApp(t);
  await feed("one\ntwo\nthree\nfour\nfive\n");
  const outside = doc.createElement("p");
  outside.textContent = "Text beyond the output pane";
  doc.body.append(outside);
  const anchor = manager.views.main.mounted.get(5).firstChild;
  const selection = doc.getSelection();

  for (const [focus, offset, limit] of [[outside.firstChild, 3, 3], [doc, 0, 2]]) {
    selection.setBaseAndExtent(anchor, 2, focus, offset);
    client.preferences.performanceBuffer = limit;
    manager.prune();

    assert.equal(selection.anchorNode, anchor);
    assert.equal(selection.focusNode, focus);
    assert.equal(selection.focusOffset, offset);
    assert.equal(selection.isCollapsed, false);
    assert.deepEqual(messages, []);
  }
});

test("native log export uses history and clear cancels a pending export", async (t) => {
  const { manager, client, win, feed, doc } = await createOutputApp(t);
  await feed("first\nsecond\n");
  const downloads = [];
  win.DomeNative = { downloadLog: (name, html) => downloads.push({ name, html }) };
  manager.tools.saveLog();
  await settle();
  assert.equal(downloads.length, 1);
  assert.match(downloads[0].html, /first<\/div><div>second/);
  assert.ok(!downloads[0].html.includes("class=\"output-spacer\""));
  const status = doc.querySelector("#output-announcements");
  manager.tools.saveLog();
  manager.clear();
  await settle();
  assert.equal(downloads.length, 1);
  assert.equal(doc.querySelector("#output-operation").classList.contains("hide"), true);
  assert.doesNotMatch(status.textContent, /failed:/);
  manager.tools.saveLog();
  doc.querySelector("#output-operation-cancel").click();
  await settle();
  assert.equal(downloads.length, 1);
  assert.equal(client.outputWindows.history.length, 0);
  assert.equal(doc.querySelector("#output-operation").classList.contains("hide"), true);
  assert.doesNotMatch(status.textContent, /failed:/);
});

test("a superseded export cannot hide or cancel its replacement", { timeout: 5000 }, async (t) => {
  const { manager, win, feed, doc } = await createOutputApp(t);
  await feed("Log export fixture\n");

  const first = { started: Promise.withResolvers(), snapshot: Promise.withResolvers() };
  const second = { started: Promise.withResolvers(), snapshot: Promise.withResolvers() };
  const requests = [first, second];
  t.mock.method(manager, "snapshot", (signal) => {
    const request = requests.shift();
    request.started.resolve(signal);
    return request.snapshot.promise;
  });
  const downloads = [];
  const saved = Promise.withResolvers();
  win.DomeNative = {
    downloadLog(_name, html) {
      downloads.push(html);
      saved.resolve();
    }
  };
  const operation = doc.querySelector("#output-operation");
  const status = doc.querySelector("#output-announcements");

  manager.tools.saveLog();
  const oldSignal = await first.started.promise;
  manager.tools.saveLog();
  const currentSignal = await second.started.promise;
  assert.equal(oldSignal.aborted, true);
  assert.equal(currentSignal.aborted, false);
  first.snapshot.reject(oldSignal.reason);
  await Promise.resolve();

  assert.equal(operation.classList.contains("hide"), false);
  assert.doesNotMatch(status.textContent, /failed:/);
  assert.equal(downloads.length, 0);
  second.snapshot.resolve(manager.history.snapshot());
  await saved.promise;
  await settle();
  assert.equal(downloads.length, 1);
  assert.match(downloads[0], /Log export fixture/);
  assert.equal(operation.classList.contains("hide"), true);
});

test("clear discards a partial protocol line and later output remains usable", async (t) => {
  const { manager, client, feed } = await createOutputApp(t);
  await feed("partial");
  manager.clear();
  client.resetOutputProtocol();
  await feed("new line\n");
  assert.equal(manager.history.length, 1);
  assert.equal(manager.views.main.element.textContent, "new line");
});

test("reconnecting resets stream fragments and ANSI state without losing retained history", async (t) => {
  const { manager, client, feed } = await createOutputApp(t);
  await feed("\u001b[31mold red line\npartial old");
  client.resetOutputStream();
  await feed("new connection\n");
  assert.equal(manager.history.length, 2);
  assert.equal(manager.history.get(2).runs[0].text, "new connection");
  assert.deepEqual(manager.history.get(2).runs[0].classes, []);
});

test("closing a split releases its native selection and preserves all history", async (t) => {
  const { manager, feed, doc } = await createOutputApp(t);
  manager.updateSettings({ open: true, selected: ["team-chat"] });
  await feed("main\n[-][Team-Chat] chat\n");
  doc.getSelection().selectAllChildren(manager.views.secondary.mounted.get(2));
  manager.updateSettings({ open: false });
  await manager.idle();
  assert.equal(doc.getSelection().isCollapsed, true);
  assert.equal(manager.views.main.index.length, 2);
  assert.equal(doc.querySelector("[data-output-action]"), null);
});

test("live Find visits only new rows, updates during continuous traffic, and preserves the chosen match", async (t) => {
  const { manager, doc, win, feed } = await createOutputApp(t);
  await feed(Array.from({ length: 20_000 }, (_, i) => "needle row " + i).join("\n") + "\n");
  manager.tools.open();
  const query = doc.querySelector("#output-find-query");
  query.value = "needle";
  query.dispatchEvent(new win.Event("input"));
  const count = doc.querySelector("#output-find-count");
  await expectText(count, "1 of 20000");
  doc.querySelector("#output-find").dispatchEvent(new win.Event("submit", { cancelable: true }));
  await expectText(count, "2 of 20000");
  let visited = 0;
  const snapshot = manager.history.snapshot.bind(manager.history);
  manager.history.snapshot = (...args) => {
    const result = snapshot(...args);
    return { ...result, *[Symbol.iterator]() { for (const record of result) { visited++; yield record; } } };
  };
  await feed("needle fresh\n");
  await expectText(count, "2 of 20001");
  assert.equal(visited, 1);
  assert.equal(manager.views.main.highlight.id, 2);
  let updatedDuringTraffic = false;
  for (let i = 0; i < 8; i++) {
    await feed("needle traffic " + i + "\n");
    await new Promise((resolve) => setTimeout(resolve, 40));
    if (/of 2000[2-9]$/.test(count.textContent)) updatedDuringTraffic = true;
  }
  assert.equal(updatedDuringTraffic, true);
  await expectText(count, "2 of 20009");
  assert.equal(visited, 9);
  manager.client.preferences.performanceBuffer = 2;
  manager.prune();
  await expectText(count, "1 of 2");
});

test("live Find queues one refresh while the previous output snapshot is pending", { timeout: 5000 }, async (t) => {
  const { manager, doc, feed } = await createOutputApp(t);
  const query = doc.querySelector("#output-find-query");
  const count = doc.querySelector("#output-find-count");
  await feed("needle original\n");
  const snapshotStarted = Promise.withResolvers();
  const releaseSnapshot = Promise.withResolvers();
  t.after(releaseSnapshot.resolve);
  const starts = [];
  const snapshot = manager.snapshot.bind(manager);
  t.mock.method(manager, "snapshot", async (signal, first, last) => {
    starts.push(first);
    // A refresh loop can also start before the first new line arrives.
    if (starts.length > 3) doc.querySelector("#output-find-close").click();
    const result = await snapshot(signal, first, last);
    if (starts.length === 2) {
      snapshotStarted.resolve();
      await releaseSnapshot.promise;
    }
    return result;
  });
  query.value = "needle";
  manager.tools.open();
  await expectText(count, "1 of 1");
  await feed("needle first arrival\n");
  await expectProbe(snapshotStarted.promise, "the first arrival must start a Find snapshot");
  assert.equal(count.textContent, "Searching…");

  const refreshAttempted = Promise.withResolvers();
  const schedule = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", (callback, delay, ...args) => {
    if (delay !== 120) return schedule(callback, delay, ...args);
    return schedule(() => { callback(...args); refreshAttempted.resolve(); }, delay);
  });
  await feed("needle second arrival\nneedle third arrival\n");
  await expectProbe(refreshAttempted.promise, "more arrivals must schedule a Find refresh");
  assert.deepEqual(starts, [undefined, 2], "more output must not restart an active incremental search");

  releaseSnapshot.resolve();
  await expectText(count, "1 of 4");
  assert.deepEqual(starts, [undefined, 2, 3], "the pending refresh starts after the earlier snapshot boundary");
});

test("Find reports a snapshot failure and the next query can recover", async (t) => {
  const { manager, doc, win, feed, messages } = await createOutputApp(t);
  await feed("searchable line\n");
  t.mock.method(manager, "snapshot", () => Promise.reject(new Error("Fixture history unavailable")), { times: 1 });
  const query = doc.querySelector("#output-find-query");
  const count = doc.querySelector("#output-find-count");
  query.value = "searchable";
  manager.tools.open();
  await expectText(count, "No matches");
  assert.ok(messages.includes("Output search failed: Fixture history unavailable"));

  query.value = "line";
  query.dispatchEvent(new win.Event("input"));
  await expectText(count, "1 of 1");
});

test("Find settles without resnapshotting unchanged output", async (t) => {
  const { manager, doc, feed } = await createOutputApp(t);
  await feed("first result\nsecond result\n");
  const snapshot = manager.snapshot.bind(manager);
  let snapshots = 0;
  t.mock.method(manager, "snapshot", (...args) => {
    if (++snapshots > 1) manager.tools.close();
    return snapshot(...args);
  });

  doc.querySelector("#output-find-query").value = "result";
  manager.tools.open();
  await expectText(doc.querySelector("#output-find-count"), "1 of 2");
  assert.equal(snapshots, 1);
});

test("an aborted Find snapshot cannot clear the newer query's searching status", { timeout: 5000 }, async (t) => {
  const { manager, doc, win, feed } = await createOutputApp(t);
  await feed("first result\nsecond result\n");
  const queries = Array.from({ length: 2 }, () => ({ started: Promise.withResolvers(), release: Promise.withResolvers() }));
  t.after(() => queries.forEach(({ release }) => release.resolve()));
  const snapshot = manager.snapshot.bind(manager);
  let next = 0;
  t.mock.method(manager, "snapshot", async (...args) => {
    const current = queries[next++];
    const result = await snapshot(...args);
    current.started.resolve();
    await current.release.promise;
    return result;
  });
  const query = doc.querySelector("#output-find-query");
  const count = doc.querySelector("#output-find-count");
  query.value = "first";
  manager.tools.open();
  await expectProbe(queries[0].started.promise, "opening Find must start the first snapshot");
  query.value = "second";
  query.dispatchEvent(new win.Event("input"));
  await expectProbe(queries[1].started.promise, "the new query must start a replacement snapshot");
  assert.equal(count.textContent, "Searching…");

  queries[0].release.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(count.textContent, "Searching…");
  queries[1].release.resolve();
  await expectText(count, "1 of 1");
  assert.equal(next, 2);
});

test("clearing during Find cancels the old snapshot and subsequent results contain only new history", async (t) => {
  const { manager, doc, win, feed, messages } = await createOutputApp(t);
  await feed(Array.from({ length: 2000 }, () => "needle old").join("\n") + "\n");
  manager.tools.open();
  const snapshot = manager.history.snapshot.bind(manager.history);
  let cleared = false;
  manager.history.snapshot = (...args) => {
    const result = snapshot(...args);
    return {
      ...result,
      *[Symbol.iterator]() {
        for (const record of result) {
          yield record;
          if (!cleared) { cleared = true; manager.clear(); }
        }
      }
    };
  };
  const query = doc.querySelector("#output-find-query");
  query.value = "needle";
  query.dispatchEvent(new win.Event("input"));
  await settle();
  assert.equal(cleared, true);
  assert.equal(manager.history.length, 0);
  await feed("needle new\n");
  await settle();
  assert.equal(doc.querySelector("#output-find-count").textContent, "1 of 1");
  doc.querySelector("#output-find").dispatchEvent(new win.Event("submit", { cancelable: true }));
  await settle();
  manager.views.main.render();
  assert.equal(manager.views.main.highlight.id, manager.history.first);
  assert.equal(doc.querySelector("mark").textContent, "needle");
  assert.equal(messages.some((message) => message.startsWith("Output search failed:")), false);
});

test("selected endpoints stay mounted while older rows render and Ctrl+C includes unmounted lines", async (t) => {
  const { manager, doc, win, feed, messages } = await createOutputApp(t);
  Object.defineProperty(win.navigator, "clipboard", { get() { throw new Error("Async clipboard must not be used"); } });
  await feed(Array.from({ length: 2000 }, (_, i) => "line " + i).join("\n") + "\n");
  const view = manager.views.main;
  view.setPaused(true);
  const source = view.mounted.get(2000).firstChild;
  const selection = doc.getSelection();
  selection.setBaseAndExtent(source, 2, source, 5);
  view.element.scrollTop = 0;
  view.onScroll();
  view.render();
  assert.ok(view.mounted.has(1), "scrolling still mounts old output during a selection");
  assert.ok(source.isConnected, "the selected endpoint is retained");
  assert.ok(view.mounted.size < 150);
  const first = view.mounted.get(1).firstChild;
  selection.setBaseAndExtent(source, 5, first, 2);
  const event = new win.Event("copy", { bubbles: true, cancelable: true });
  doc.body.dispatchEvent(event);
  assert.equal(event.defaultPrevented, true);
  for (let i = 0; i < 150 && !messages.some((message) => message.includes("Selected output is ready")); i++) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(messages.some((message) => message.includes("Selected output is ready")));
  let copied;
  const retry = new win.Event("copy", { bubbles: true, cancelable: true });
  retry.clipboardData = { setData(type, text) { assert.equal(type, "text/plain"); copied = text; } };
  doc.body.dispatchEvent(retry);
  assert.equal(retry.defaultPrevented, true);
  const expected = Array.from({ length: 2000 }, (_, i) => "line " + i);
  expected[0] = expected[0].slice(2);
  expected[1999] = expected[1999].slice(0, 5);
  assert.equal(copied, expected.join("\n"));
});

test("saved log document preserves grouped rows across export batches and writes the presentation once", async (t) => {
  const { manager, client, feed } = await createOutputApp(t);
  Object.assign(client.preferences, {
    sdwcNowrapBlocks: true, imagePreview: true, colorSet: "snow", lineBufferFont: "courier", lineBufferFontSizePt: 16
  });
  const rows = Array.from({ length: 260 }, (_, index) => "group row " + (index + 1));
  rows[254] += " https://media.example/log-batch.png";
  const start = "#$# SDWC-START-NOWRAP\n";
  const end = "#$# SDWC-END-NOWRAP\n";
  await feed("before\n" + start + rows.join("\n") + "\n" + end + "between\n" + start + "final grouped row\n" + end);
  const snapshot = await manager.snapshot();
  const progress = [];
  const css = "body{--log-fixture-color:#123456}";
  const html = (await exportSnapshot(snapshot, { client, css, progress: (...entry) => progress.push(entry) })).join("");
  assert.deepEqual(progress, [[256, 263], [263, 263]]);
  assert.ok(html.endsWith("</div></div></body></html>"));
  assert.ok(html.startsWith("<html><head>"));
  assert.equal((html.match(/id="lineBuffer"/g) ?? []).length, 1);
  const exported = new JSDOM(html, { runScripts: "dangerously" });
  t.after(() => exported.window.close());
  const doc = exported.window.document;
  const buffer = doc.querySelector("#browser-client > #lineBuffer");
  assert.ok(buffer);
  assert.equal(buffer.className, "courierText colorset-snow");
  assert.equal(buffer.style.fontSize, "16pt");
  assert.equal(buffer.style.lineHeight, "20pt");
  const styles = [...doc.head.querySelectorAll("style")].map((style) => style.textContent);
  assert.ok(styles.includes(css));
  assert.ok(styles.some((style) => style.includes("#browser-client #lineBuffer{height:auto!important;overflow:visible!important;display:block!important}")));
  assert.deepEqual([...buffer.children].map((node) => node.tagName), ["DIV", "DIV", "DIV", "DIV", "SCRIPT"]);
  assert.equal(buffer.children[0].textContent, "before");
  assert.equal(buffer.children[2].textContent, "between");
  assert.deepEqual([...buffer.childNodes]
    .filter((node) => node.nodeType === exported.window.Node.TEXT_NODE)
    .map((node) => node.textContent.trim())
    .filter(Boolean), []);
  const [first, last] = buffer.querySelectorAll(":scope > .sdwc-nowrap-block");
  assert.ok(first && last);
  assert.deepEqual([...first.children].map((row) => row.firstChild?.textContent.trim()), rows.map((text) => text.split(" https:")[0]));
  assert.equal(last.textContent, "final grouped row");
  assert.equal(buffer.querySelector(".sdwc-nowrap-block script"), null);
  assert.equal(first.querySelector("img"), null);
  const preview = first.querySelector("[data-output-media]");
  assert.equal(preview.getAttribute("aria-expanded"), "false");
  preview.click();
  assert.equal(first.querySelector("img").getAttribute("src"), "https://media.example/log-batch.png");
  preview.click();
  assert.equal(first.querySelector("img"), null);

  client.preferences.sdwcNowrapBlocks = false;
  client.preferences.colorSet = "normal";
  const flat = (await exportSnapshot(snapshot, { client, inlineCss: false })).join("");
  const flatLog = new JSDOM(flat);
  t.after(() => flatLog.window.close());
  const flatBuffer = flatLog.window.document.querySelector("#browser-client > #lineBuffer");
  assert.equal(flatBuffer.querySelectorAll(":scope > div").length, 263);
  assert.equal(flatBuffer.lastElementChild.tagName, "SCRIPT");
  assert.ok(flat.includes("class=\"courierText\""));
  assert.ok(!flat.includes("colorset-normal"));
  assert.ok(!flat.includes("class=\"sdwc-nowrap-block\""));
  assert.ok(flat.includes("href=\"https://play.sindome.org/css/client.css\""));
  const defaultCss = (await exportSnapshot(snapshot, { client })).join("");
  assert.ok(defaultCss.includes("<style></style>"));
});

test("saved log document aborts after a completed batch without reporting a successful finish", async (t) => {
  const { manager, client, feed } = await createOutputApp(t);
  await feed(Array.from({ length: 260 }, (_, index) => "export row " + index).join("\n") + "\n");
  const snapshot = await manager.snapshot();
  const controller = new AbortController();
  const progress = [];
  await assert.rejects(exportSnapshot(snapshot, {
    client, signal: controller.signal,
    progress(done, total) {
      progress.push([done, total]);
      controller.abort();
    }
  }), { name: "AbortError" });
  assert.deepEqual(progress, [[256, 260]]);
});

test("saved log document stops reporting progress when a replacement starts at a batch boundary", async (t) => {
  const { manager, feed, doc, win } = await createOutputApp(t);
  await feed(Array.from({ length: 256 }, (_, index) => "batch row " + index).join("\n") + "\n");
  // Keep this single export batch within the time budget so replacement runs
  // between the batch notification and the final progress callback.
  t.mock.method(performance, "now", () => 0);
  const message = doc.querySelector("#output-operation-message");
  const progress = [];
  const downloaded = Promise.withResolvers();
  const downloads = [];
  win.DomeNative = {
    downloadLog(_name, html) {
      downloads.push(html);
      downloaded.resolve();
    }
  };
  let replaced = false;
  const observer = new win.MutationObserver((records) => {
    for (const record of records) {
      progress.push(...Array.from(record.addedNodes, (node) => node.textContent));
    }
    if (!replaced && progress.includes("Preparing log… 256 / 256")) {
      replaced = true;
      manager.tools.saveLog();
    }
  });
  observer.observe(message, { childList: true });
  t.after(() => observer.disconnect());
  manager.tools.saveLog();
  await expectProbe(downloaded.promise, "the replacement did not finish saving");
  await new Promise(setImmediate);
  assert.deepEqual(progress, [
    "Preparing log…", "Preparing log… 256 / 256",
    "Preparing log…", "Preparing log… 256 / 256", "Preparing log… 256 / 256"
  ]);
  assert.equal(downloads.length, 1);
  assert.match(downloads[0], /batch row 255/);
});

test("saved logs expand and release inert image, video, and YouTube previews without client code", async (t) => {
  const { manager, client, feed } = await createOutputApp(t);
  client.preferences.imagePreview = true;
  await feed("https://example.com/picture.png\nhttps://example.com/movie.gifv\nhttps://youtu.be/abcdefghijk\n");
  const html = (await exportSnapshot(await manager.snapshot(), { client })).join("");
  const exported = new JSDOM(html, { runScripts: "dangerously" });
  t.after(() => exported.window.close());
  const doc = exported.window.document;
  assert.equal(doc.querySelectorAll("img, video, iframe").length, 0, "saved previews do not load eagerly");
  const controls = [...doc.querySelectorAll("[data-output-media]")];
  assert.equal(controls.length, 3);
  for (const [index, tag] of ["img", "video", "iframe"].entries()) {
    const control = controls[index];
    assert.equal(control.textContent, "▸");
    control.click();
    assert.equal(control.getAttribute("aria-expanded"), "true");
    assert.equal(control.textContent, "▾");
    assert.ok(control.nextElementSibling.querySelector(tag));
    if (tag === "video") assert.match(doc.querySelector("source").src, /movie\.mp4$/);
    if (tag === "iframe") assert.match(doc.querySelector("iframe").src, /youtube\.com\/embed\/abcdefghijk$/);
    control.click();
    assert.equal(control.getAttribute("aria-expanded"), "false");
    assert.equal(control.textContent, "▸");
    assert.equal(control.nextElementSibling.childNodes.length, 0);
    assert.equal(doc.querySelectorAll("img, video, iframe").length, 0);
  }
  const invalidMediaMarkup = doc.createElement("div");
  invalidMediaMarkup.innerHTML = `
    <div><button aria-expanded="false">unrelated</button></div>
    <div><button data-output-media aria-expanded="false">no slot</button></div>
    <div><button data-output-media aria-expanded="false">no template</button><span data-preview-for></span></div>
    <div><button data-output-media aria-expanded="false">wrong slot</button><span></span><template><img></template></div>
    <div><button data-output-media aria-expanded="false">wrong template</button><span data-preview-for></span><span></span></div>`;
  doc.body.append(invalidMediaMarkup);
  const errors = [];
  exported.window.addEventListener("error", (event) => {
    errors.push(event.message);
    event.preventDefault();
  });
  doc.dispatchEvent(new exported.window.MouseEvent("click", { bubbles: true }));
  for (const button of invalidMediaMarkup.querySelectorAll("button")) {
    button.click();
    assert.equal(button.getAttribute("aria-expanded"), "false");
  }
  assert.deepEqual(errors, []);
  assert.equal(invalidMediaMarkup.querySelectorAll("img, video, iframe").length, 0);
});

test("an offscreen export keeps its chronology while a split closes, history is pruned, and output arrives", async (t) => {
  const { manager, client, feed } = await createOutputApp(t);
  manager.updateSettings({ open: true, selected: ["team-chat"] });
  await feed(Array.from({ length: 20_000 }, (_, i) => (i % 2 ? "[-][Team-Chat] " : "") + "export row " + i).join("\n") + "\n");
  const snapshot = await manager.snapshot();
  let closed = false;
  const parts = await exportSnapshot(snapshot, { client, progress() {
    if (closed) return;
    closed = true;
    manager.updateSettings({ open: false });
    client.preferences.performanceBuffer = 4;
    manager.prune();
    manager.appendLocal("new output after boundary\n");
  } });
  await manager.idle();
  const html = parts.join("");
  const ids = [...html.matchAll(/export row (\d+)/g)].map((match) => Number(match[1]));
  assert.deepEqual(ids, Array.from({ length: 20_000 }, (_, i) => i));
  assert.equal(html.includes("new output after boundary"), false);
  assert.equal(manager.isSplitOpen(), false);
  assert.equal(manager.views.main.index.length, 4);
  assert.equal(manager.views.secondary.index.length, 0);
  assert.ok(manager.views.main.mounted.size <= 4);
});

test("a prepared selection uses the native clipboard event and is invalidated by clear", async (t) => {
  const { manager, doc, win, feed, messages } = await createOutputApp(t);
  await feed(Array.from({ length: 1000 }, (_, i) => "line " + i).join("\n") + "\n");
  const view = manager.views.main;
  view.setPaused(true);
  const tail = view.mounted.get(1000).firstChild;
  doc.getSelection().selectAllChildren(tail.parentElement);
  view.element.scrollTop = 0;
  view.onScroll();
  view.render();
  doc.getSelection().setBaseAndExtent(view.mounted.get(1).firstChild, 2, tail, 4);
  doc.dispatchEvent(new win.Event("selectionchange"));
  await settle();
  assert.equal(messages.some((message) => message.startsWith("Selected output is ready.")), false,
    "background preparation does not announce readiness before Copy");
  const missing = new win.Event("copy", { bubbles: true, cancelable: true });
  doc.body.dispatchEvent(missing);
  assert.equal(missing.defaultPrevented, true);
  assert.equal(messages.at(-1), "Copying selected output failed: This browser did not provide access to the Copy action.");

  const denied = new win.Event("copy", { bubbles: true, cancelable: true });
  denied.clipboardData = { setData() { throw new Error("clipboard denied"); } };
  doc.body.dispatchEvent(denied);
  assert.equal(messages.at(-1), "Copying selected output failed: clipboard denied");

  let copied;
  const event = new win.Event("copy", { bubbles: true, cancelable: true });
  let mimeType;
  event.clipboardData = { setData(type, text) { mimeType = type; copied = text; } };
  doc.body.dispatchEvent(event);
  const lines = Array.from({ length: 1000 }, (_, i) => "line " + i);
  lines[0] = lines[0].slice(2);
  lines[999] = lines[999].slice(0, 4);
  assert.equal(copied === lines.join("\n"), true, "prepared Copy keeps both partial endpoints");
  assert.equal(mimeType, "text/plain");
  assert.equal(messages.at(-1), "Selected output copied.");
  manager.clear();
  const after = new win.Event("copy", { bubbles: true, cancelable: true });
  after.clipboardData = { setData() { assert.fail("cleared selection must not be copied"); } };
  doc.body.dispatchEvent(after);
  assert.equal(after.defaultPrevented, false);
});

test("clearing during selection preparation aborts it without offering obsolete text", async (t) => {
  const { manager, doc, win, feed, messages } = await createOutputApp(t);
  await feed(Array.from({ length: 1000 }, (_, i) => "line " + i).join("\n") + "\n");
  const view = manager.views.main;
  view.setPaused(true);
  const tail = view.mounted.get(1000).firstChild;
  doc.getSelection().selectAllChildren(tail.parentElement);
  view.element.scrollTop = 0;
  view.onScroll();
  view.render();
  doc.getSelection().setBaseAndExtent(view.mounted.get(1).firstChild, 0, tail, 8);
  const snapshot = manager.snapshot.bind(manager);
  let signal;
  let resume;
  const gate = new Promise((resolve) => resume = resolve);
  t.after(resume);
  const snapshots = t.mock.method(manager, "snapshot", async (operationSignal, ...bounds) => {
    signal = operationSignal;
    await gate;
    operationSignal.throwIfAborted();
    return snapshot(operationSignal, ...bounds);
  });
  const selection = doc.getSelection();
  const oldHead = selection.anchorNode;
  const pageErrors = [];
  win.addEventListener("error", (event) => pageErrors.push(event.message));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  doc.dispatchEvent(new win.Event("selectionchange"));
  selection.removeAllRanges();
  doc.dispatchEvent(new win.Event("selectionchange"));
  t.mock.timers.tick(80);
  t.mock.timers.reset();
  assert.equal(snapshots.mock.callCount(), 0, "a cleared selection must cancel preparation before its timer fires");
  assert.deepEqual(pageErrors, []);
  assert.equal(messages.some((message) => message.includes("Preparing selected output failed")), false);

  selection.setBaseAndExtent(oldHead, 0, tail, 8);
  const askCopy = (target, { preempted = false } = {}) => {
    const event = new win.Event("copy", { bubbles: true, cancelable: true });
    if (preempted) event.preventDefault();
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };
  assert.equal(askCopy(doc.querySelector("#inputBuffer")), false, "the command field keeps native Copy");
  assert.equal(askCopy(doc.body, { preempted: true }), true);
  assert.equal(snapshots.mock.callCount(), 0, "a canceled Copy must not prepare history");
  assert.equal(askCopy(doc.body), true);
  assert.equal(askCopy(doc.body), true);
  assert.equal(snapshots.mock.callCount(), 1, "repeating Copy must reuse the pending snapshot");
  assert.equal(signal.aborted, false);
  manager.clear();
  assert.equal(signal.aborted, true);
  resume();
  await settle();
  assert.equal(messages.some((message) => message.includes("Selected output is ready")), false);
  await feed("new session output\n");
  const copy = new win.Event("copy", { bubbles: true, cancelable: true });
  doc.getSelection().selectAllChildren(manager.views.main.mounted.get(manager.history.first));
  doc.body.dispatchEvent(copy);
  assert.equal(copy.defaultPrevented, false, "ordinary new selections still use native copying");
});

test("obsolete clipboard errors stay silent, and a current failure can be retried", async (t) => {
  const { manager, client, doc, win, feed, messages } = await createOutputApp(t);
  const lines = Array.from({ length: 1000 }, (_, index) => "line " + index);
  await feed(lines.join("\n") + "\n");
  const view = manager.views.main;
  view.setPaused(true);
  const tail = view.mounted.get(1000).firstChild;
  const selection = doc.getSelection();
  selection.selectAllChildren(tail.parentElement);
  view.element.scrollTop = 0;
  view.onScroll();
  view.render();
  const head = view.mounted.get(2).firstChild;
  const copy = (setData) => {
    const event = new win.Event("copy", { bubbles: true, cancelable: true });
    if (setData) event.clipboardData = { setData };
    doc.body.dispatchEvent(event);
    assert.equal(event.defaultPrevented, true);
  };

  const snapshot = manager.snapshot.bind(manager);
  const requests = [];
  const snapshots = t.mock.method(manager, "snapshot", (signal, ...bounds) => {
    if (requests.length === 3) return snapshot(signal, ...bounds);
    const pending = Promise.withResolvers();
    requests.push({ signal, ...pending });
    return pending.promise;
  });
  selection.setBaseAndExtent(tail, 8, head, 0);
  copy();
  selection.setBaseAndExtent(tail, 8, head, 2);
  copy();
  assert.deepEqual(requests.map(({ signal }) => signal.aborted), [true, false]);
  requests[0].reject(new Error("obsolete clipboard fixture failure"));
  await delay(0);
  assert.equal(messages.at(-1), "Preparing selected output. Copy again when it is ready.");
  assert.equal(requests[1].signal.aborted, false);

  requests[1].reject(new Error("current clipboard fixture failure"));
  await delay(0);
  assert.equal(messages.at(-1), "Preparing selected output failed: current clipboard fixture failure");
  copy();
  assert.equal(requests.length, 3);
  requests[2].resolve({ first: 3 });
  await delay(0);
  assert.equal(messages.at(-1), "Preparing selected output failed: Some selected history was removed. Please select the text again.");

  copy();
  await expectText(doc.querySelector("#output-announcements"), "Selected output is ready. Press Ctrl/Cmd+C or choose Copy again to copy it.");
  const retained = lines.slice(1);
  retained[0] = retained[0].slice(2);
  const written = t.mock.fn();
  copy(written);
  assert.deepEqual(written.mock.calls[0].arguments, ["text/plain", retained.join("\n")]);

  client.preferences.performanceBuffer = 999;
  manager.prune();
  assert.equal(manager.history.first, 2);
  copy(written);
  assert.equal(snapshots.mock.callCount(), 4, "pruning only older rows keeps the prepared selection");
  assert.deepEqual(written.mock.calls[1].arguments, written.mock.calls[0].arguments);

  const visible = view.mounted.get(3).firstChild;
  selection.setBaseAndExtent(visible, 1, visible, 4);
  const native = new win.Event("copy", { bubbles: true, cancelable: true });
  native.clipboardData = { setData: written };
  doc.body.dispatchEvent(native);
  assert.equal(native.defaultPrevented, false);
  assert.equal(written.mock.callCount(), 2);
});

test("prepared selections include only their pane and split closure releases the cached copy", async (t) => {
  const { manager, doc, win, feed } = await createOutputApp(t);
  manager.updateSettings({ open: true, selected: ["team-chat"] });
  await feed(Array.from({ length: 1000 }, (_, i) => "main " + i + "\n[-][Team-Chat] secondary " + i).join("\n") + "\n");
  const view = manager.views.main;
  view.setPaused(true);
  const tail = view.mounted.get(1999).firstChild;
  doc.getSelection().selectAllChildren(tail.parentElement);
  view.element.scrollTop = 0;
  view.onScroll();
  view.render();
  doc.getSelection().setBaseAndExtent(view.mounted.get(1).firstChild, 0, tail, 8);
  doc.dispatchEvent(new win.Event("selectionchange"));
  await settle();
  let copied;
  const copy = new win.Event("copy", { bubbles: true, cancelable: true });
  copy.clipboardData = { setData(_type, text) { copied = text; } };
  doc.body.dispatchEvent(copy);
  assert.equal(copied, Array.from({ length: 1000 }, (_, i) => "main " + i).join("\n"));

  const snapshot = Promise.withResolvers();
  let pendingSignal;
  t.mock.method(manager, "snapshot", (signal) => {
    pendingSignal = signal;
    return snapshot.promise;
  });
  doc.getSelection().setBaseAndExtent(view.mounted.get(1).firstChild, 1, tail, 8);
  const pending = new win.Event("copy", { bubbles: true, cancelable: true });
  doc.body.dispatchEvent(pending);
  assert.equal(pending.defaultPrevented, true);
  assert.equal(pendingSignal.aborted, false);
  manager.updateSettings({ secondarySize: 40 });
  assert.equal(pendingSignal.aborted, false, "resizing must preserve the pending Copy");
  manager.updateSettings({ open: false });
  assert.equal(pendingSignal.aborted, true, "closing the split must cancel the old routing snapshot");
  snapshot.reject(new Error("output route changed"));
  await manager.idle();
  const after = new win.Event("copy", { bubbles: true, cancelable: true });
  after.clipboardData = { setData() { assert.fail("a selection invalidated by closing the split must not be reused"); } };
  doc.body.dispatchEvent(after);
  assert.equal(after.defaultPrevented, false);
  assert.equal(manager.views.main.index.length, 2000);
});
