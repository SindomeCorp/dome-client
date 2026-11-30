import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { projectOutputRow } from "../../src/client/features/context-menus/output.js";
import { CONTEXT_UNDERLINE, actionableContextRanges, createContextUnderlines, supportsContextUnderlines } from "../../src/client/features/context-menus/underlines.js";

function browser(t, html) {
  const { window } = new JSDOM(html);
  window.Highlight = Set;
  window.CSS = { highlights: new Map() };
  t.after(() => window.close());
  return window;
}

test("underline intervals respect priority, unavailable actions and gaps without matching regex again", () => {
  const matches = [{ start: 2, end: 5, enabled: false }, { start: 0, end: 8, enabled: true }, { start: 10, end: 12, enabled: true }];
  assert.deepEqual(actionableContextRanges(matches, (match) => match.enabled), [{ start: 0, end: 2 }, { start: 5, end: 8 }, { start: 10, end: 12 }]);
  assert.deepEqual(actionableContextRanges(matches, () => true), [{ start: 0, end: 8 }, { start: 10, end: 12 }]);
  assert.deepEqual(actionableContextRanges(matches, () => false), []);
  assert.deepEqual(actionableContextRanges([], () => true), []);
});

test("paint-only underlines cross ANSI and Find spans, skip links, reuse ranges and preserve DOM selection", (t) => {
  const win = browser(t, "<div id='row'>Plain <span class='all-copy'>#12</span><span class='ansi'>3:inspect</span> <a href='https://example.test'>#999</a></div>");
  const row = win.document.querySelector("#row");
  const before = row.innerHTML;
  const selection = win.document.getSelection();
  selection.selectAllChildren(row);
  const selected = selection.toString();
  const manager = createContextUnderlines(win);
  assert.equal(supportsContextUnderlines(win), true);
  manager.update(row, projectOutputRow(row), [{ start: 6, end: 18 }, { start: 19, end: 23 }]);
  const highlight = win.CSS.highlights.get(CONTEXT_UNDERLINE);
  assert.equal([...highlight].map((range) => range.toString()).join(""), "#123:inspect");
  assert.equal(row.innerHTML, before);
  assert.equal(selection.toString(), selected);
  const ranges = [...highlight];
  manager.update(row, projectOutputRow(row), [{ start: 6, end: 18 }, { start: 19, end: 23 }]);
  assert.equal(highlight.size, ranges.length);
  assert.ok(ranges.every((range) => highlight.has(range)), "unchanged output should keep the same Range objects");
  const find = win.document.createRange();
  find.setStart(row.querySelector(".ansi").firstChild, 0);
  find.setEnd(row.querySelector(".ansi").firstChild, 3);
  find.surroundContents(win.document.createElement("mark"));
  const marked = row.innerHTML;
  manager.update(row, projectOutputRow(row), [{ start: 6, end: 18 }, { start: 19, end: 23 }]);
  assert.equal([...highlight].map((range) => range.toString()).join(""), "#123:inspect");
  assert.equal(row.innerHTML, marked);
  const mark = row.querySelector("mark");
  const moved = mark.firstChild;
  mark.replaceWith(moved);
  assert.equal(moved.parentElement, row.querySelector(".ansi"));
  manager.update(row, projectOutputRow(row), [{ start: 6, end: 18 }, { start: 19, end: 23 }]);
  assert.equal([...highlight].map((range) => range.toString()).join(""), "#123:inspect");
  assert.ok([...highlight].some((range) => range.startContainer === moved && range.endContainer === moved));
  manager.update(row, projectOutputRow(row), []);
  assert.equal(highlight.size, 0);
});

test("underline cache repairs each moved endpoint even when the displayed text is identical", (t) => {
  const win = browser(t, "<div id='row'>abc #123 tail</div>");
  const row = win.document.querySelector("#row");
  const node = row.firstChild;
  const intervals = [{ start: 4, end: 8 }];
  const manager = createContextUnderlines(win);
  const update = () => manager.update(row, projectOutputRow(row), intervals);
  update();
  const highlight = win.CSS.highlights.get(CONTEXT_UNDERLINE);

  // Replacing the character immediately before a boundary moves that boundary.
  for (const [index, boundary] of [[3, "startOffset"], [7, "endOffset"]]) {
    const [range] = highlight;
    const expected = range[boundary];
    node.replaceData(index, 1, node.data[index]);
    assert.equal(row.textContent, "abc #123 tail");
    assert.equal(range[boundary], expected - 1);
    update();
    assert.equal(highlight.size, 1);
    assert.deepEqual([...highlight].map((current) => current.toString()), ["#123"]);
    assert.equal(highlight.has(range), false);
  }
});

test("underline cache follows changed node layout even when the interval is unchanged", (t) => {
  const win = browser(t, "<div id='row'><span>q</span><a href='#'>ab</a><span>cdef</span></div>");
  const row = win.document.querySelector("#row");
  const linkText = row.querySelector("a").firstChild;
  const manager = createContextUnderlines(win);
  const update = () => manager.update(row, projectOutputRow(row), [{ start: 4, end: 6 }]);
  update();
  const highlight = win.CSS.highlights.get(CONTEXT_UNDERLINE);
  const painted = () => [...highlight].map((range) => range.toString());
  assert.deepEqual(painted(), ["de"]);

  row.append(" tail");
  update();
  assert.deepEqual(painted(), ["de"]);
  linkText.appendData("x");
  update();
  assert.deepEqual(painted(), ["cd"]);
});

test("moving a character out of a link makes the full reference underlineable", (t) => {
  const win = browser(t, "<div id='row'><span>#12</span><a href='#'>3 tail</a></div>");
  const row = win.document.querySelector("#row");
  const manager = createContextUnderlines(win);
  const update = () => manager.update(row, projectOutputRow(row), [{ start: 0, end: 4 }]);
  update();
  const highlight = win.CSS.highlights.get(CONTEXT_UNDERLINE);
  assert.deepEqual([...highlight].map((range) => range.toString()), ["#12"]);

  row.firstChild.firstChild.appendData("3");
  row.lastChild.firstChild.deleteData(0, 1);
  assert.equal(row.textContent, "#123 tail");
  update();
  assert.deepEqual([...highlight].map((range) => range.toString()), ["#123"]);
});

test("underlines follow the eligible text node when preview markup changes", (t) => {
  const win = browser(t, "<div id='row'><span>#123</span><span data-preview-for='fixture'>#123</span></div>");
  const row = win.document.querySelector("#row");
  const [original, replacement] = row.children;
  const manager = createContextUnderlines(win);
  const update = () => manager.update(row, projectOutputRow(row), [{ start: 0, end: 4 }]);
  update();
  const highlight = win.CSS.highlights.get(CONTEXT_UNDERLINE);
  assert.equal([...highlight][0].startContainer, original.firstChild);

  original.dataset.previewFor = "fixture";
  delete replacement.dataset.previewFor;
  assert.equal(projectOutputRow(row).text, "#123");
  update();
  assert.equal(highlight.size, 1);
  assert.equal([...highlight][0].startContainer, replacement.firstChild);
});

test("pruning removes only retired underlines and excludes empty intersections", (t) => {
  const win = browser(t, "<div id='retired'><span>before </span><span>#123</span><span> after</span></div><div id='kept'>#456</div>");
  const retired = win.document.querySelector("#retired");
  const kept = win.document.querySelector("#kept");
  const manager = createContextUnderlines(win);
  manager.update(retired, projectOutputRow(retired), [{ start: 7, end: 11 }]);
  manager.update(kept, projectOutputRow(kept), [{ start: 0, end: 4 }]);
  const highlight = win.CSS.highlights.get(CONTEXT_UNDERLINE);
  const painted = () => [...highlight].map((range) => range.toString());
  assert.deepEqual(painted(), ["#123", "#456"]);
  retired.remove();
  manager.prune([kept]);
  assert.deepEqual(painted(), ["#456"]);
  manager.update(kept, projectOutputRow(kept), []);
  assert.deepEqual(painted(), []);
  manager.update(kept, projectOutputRow(kept), [{ start: 0, end: 4 }]);
  manager.clear();
  assert.deepEqual(painted(), []);
});

test("output panes share a document highlight without clearing each other and release unmounted rows", (t) => {
  const win = browser(t, "<div id='main'>#123</div><div id='secondary'>#456</div>");
  const main = win.document.querySelector("#main");
  const secondary = win.document.querySelector("#secondary");
  const first = createContextUnderlines(win);
  const second = createContextUnderlines(win);
  const intervals = [{ start: 0, end: 4 }];
  first.update(main, projectOutputRow(main), intervals);
  second.update(secondary, projectOutputRow(secondary), intervals);
  const highlight = win.CSS.highlights.get(CONTEXT_UNDERLINE);
  assert.equal(highlight.size, 2);
  second.prune([secondary]);
  assert.equal(highlight.size, 2);
  first.clear();
  assert.deepEqual([...highlight].map((range) => range.toString()), ["#456"]);
  secondary.remove();
  second.prune([]);
  assert.equal(highlight.size, 0);
  first.prune([]);
  first.update(main, projectOutputRow(main), intervals);
  assert.deepEqual([...highlight].map((range) => range.toString()), ["#123"]);
  first.clear();
  second.clear();
});

test("unsupported or incomplete highlight APIs leave output unchanged", async (t) => {
  const cases = [
    ["missing Highlight", { CSS: { highlights: new Map() } }],
    ["missing CSS", { Highlight: Set, CSS: undefined }],
    ["missing registry", { Highlight: Set, CSS: {} }],
    ["missing set", { Highlight: Set, CSS: { highlights: { get() {} } } }],
    ["missing get", { Highlight: Set, CSS: { highlights: { set() {} } } }]
  ];
  for (const [name, features] of cases) {
    await t.test(name, (t) => {
      const { window } = new JSDOM("<div id='row'>#123</div>");
      t.after(() => window.close());
      Object.assign(window, features);
      assert.equal(supportsContextUnderlines(window), false);
      const row = window.document.querySelector("#row");
      const manager = createContextUnderlines(window);
      manager.update(row, projectOutputRow(row), [{ start: 0, end: 4 }]);
      manager.prune([]);
      manager.clear();
      assert.equal(row.innerHTML, "#123");
    });
  }
});
