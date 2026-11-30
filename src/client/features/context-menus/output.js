import { readOutputSelection, copyOutputSelection } from "../output-windows/selection.js";
import { actionableContextRanges, createContextUnderlines } from "./underlines.js";
import { buildContextGroups } from "../../../shared/context-menu-groups.js";

const excluded = "button, [data-preview-for], img, video, iframe, input, textarea, .ace_editor";

export function projectOutputRow(row) {
  const doc = row.ownerDocument;
  const walker = doc.createTreeWalker(row, 4);
  const nodes = [];
  let text = "";
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.parentElement.closest(excluded)) continue;
    nodes.push({ node, start: text.length, end: text.length + node.length });
    text += node.textContent;
  }
  return { text, nodes };
}

export function characterAtPoint(doc, projection, x, y) {
  const caret = doc.caretPositionFromPoint?.(x, y);
  const fallback = !caret && doc.caretRangeFromPoint?.(x, y);
  const node = caret?.offsetNode || fallback?.startContainer;
  const offset = caret?.offset ?? fallback?.startOffset;
  const part = projection.nodes.find((entry) => entry.node === node);
  if (!part) return null;
  for (const index of [offset, offset - 1]) {
    if (index < 0 || index >= node.length) continue;
    const range = doc.createRange();
    range.setStart(node, index);
    range.setEnd(node, index + 1);
    if ([...range.getClientRects()].some((rect) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom)) return part.start + index;
  }
  return null;
}

export function bindContextOutput({ controller, client, element, win }) {
  const doc = element.ownerDocument;
  if (!element.hasAttribute("tabindex")) element.tabIndex = 0;
  const cache = new WeakMap();
  const underlines = createContextUnderlines(win);
  const listeners = [];
  let timer;
  let menu;
  let restoreFocus;
  let savedSelection;
  let savedSelectionRows;
  let selectionCache;
  let selectionController;
  let pointerSelection;
  let disposed = false;
  let reportedError = "";
  const matchQueue = new Map();
  let matching = false;
  let retryTimer;
  function bind(target, type, handler, capture = false) {
    target.addEventListener(type, handler, capture);
    listeners.push(() => target.removeEventListener(type, handler, capture));
  }
  const stamp = () => [controller.revision, controller.session, controller.active().profile?.id].join(":");
  let underlineVersion = stamp();
  function rows() {
    const virtual = element.querySelector(".output-rows");
    if (virtual) return [...virtual.querySelectorAll("[data-output-id]")];
    return [...element.children].flatMap((row) => row.matches(".sdwc-nowrap-block") ? [...row.children] : [row]);
  }
  function rowFor(target) {
    const virtual = target.closest?.("[data-output-id]");
    if (virtual && element.contains(virtual)) return virtual;
    return rows().find((row) => row === target || row.contains(target));
  }
  // A live Range can move to a surviving ancestor when its original row is removed.
  const selectionRowsPresent = (rows) => !rows || rows.every((row) => element.contains(row));

  function close(focus = false) {
    const selection = doc.getSelection();
    const range = focus ? savedSelection || (selection && !selection.isCollapsed && element.contains(selection.anchorNode) ? selection.getRangeAt(0).cloneRange() : null) : null;
    menu?.remove();
    menu = null;
    savedSelection = null;
    savedSelectionRows = null;
    if (focus && restoreFocus?.isConnected) restoreFocus.focus({ preventScroll: true });
    if (range && range.startContainer.isConnected && range.endContainer.isConnected) { selection.removeAllRanges(); selection.addRange(range); }
  }
  function available(action) {
    try {
      if (action.type === "command-draft") return client.inputReader?.isConnected === true;
      return action.type === "game-command" || (action.action === "clipboard.copy"
        ? typeof win.navigator.clipboard?.writeText === "function" : typeof client.openIDE === "function");
    } catch { return false; }
  }
  function groupsFor(match) {
    try {
      return buildContextGroups(controller.snapshot, controller.active().profile?.id, match)
        .map((group) => ({ ...group, items: group.actions.filter(available) })).filter((group) => group.items.length);
    } catch (error) {
      if (reportedError !== error.message) { reportedError = error.message; controller.report(error.message); }
      return [];
    }
  }
  function paint(row, entry) {
    if (!row.isConnected || !element.contains(row)) return;
    const intervals = controller.preferences.underline && entry.version === stamp() && entry.matches
      ? actionableContextRanges(entry.matches, (match) => groupsFor(match).length > 0) : [];
    underlines.update(row, entry.projection, intervals);
  }
  function pumpMatches() {
    if (disposed || matching || retryTimer) return;
    let job;
    while (matchQueue.size) {
      const [row, entry] = matchQueue.entries().next().value;
      matchQueue.delete(row);
      if (row.isConnected && element.contains(row) && cache.get(row) === entry && entry.version === stamp() && entry.matches === null && !entry.failed) {
        job = { row, entry };
        break;
      }
    }
    if (!job) return;
    const { row, entry } = job;
    matching = true;
    let busy = false;
    controller.match(entry.projection.text).then((matches) => {
      if (!disposed && cache.get(row) === entry && entry.version === stamp()) {
        entry.matches = matches;
        if (controller.preferences.underline && row.isConnected && element.contains(row)) {
          const current = projectOutputRow(row);
          if (current.text !== entry.projection.text) { schedule(); return; }
          entry.projection = current;
        }
        paint(row, entry);
      }
    }).catch((error) => {
      if (!disposed && cache.get(row) === entry && entry.version === stamp()) {
        if (error.code === "CONTEXT_MATCHER_BUSY") {
          busy = true;
          matchQueue.set(row, entry);
        } else {
          entry.failed = true;
          if (reportedError !== error.message) { reportedError = error.message; controller.report(error.message); }
        }
      }
    }).finally(() => {
      matching = false;
      if (disposed) return;
      if (busy) retryTimer = win.setTimeout(() => { retryTimer = null; pumpMatches(); }, 25);
      else pumpMatches();
    });
  }
  function warm() {
    if (disposed) return;
    const version = stamp();
    const mounted = rows();
    const retained = new Set(mounted);
    for (const row of matchQueue.keys()) if (!retained.has(row)) matchQueue.delete(row);
    underlines.prune(mounted);
    for (const row of mounted) {
      if (!row.hasAttribute("tabindex")) row.tabIndex = -1;
      const projection = projectOutputRow(row);
      const old = cache.get(row);
      if (old?.version === version && old.projection.text === projection.text) {
        old.projection = projection;
        if (old.matches === null && !old.failed) matchQueue.set(row, old);
        paint(row, old);
        continue;
      }
      const entry = { version, projection, matches: null };
      cache.set(row, entry);
      underlines.update(row, projection, []);
      matchQueue.set(row, entry);
    }
    pumpMatches();
  }
  function schedule() {
    win.clearTimeout(timer);
    timer = win.setTimeout(warm, 0);
    if (menu && (!restoreFocus?.isConnected || !selectionRowsPresent(savedSelectionRows))) close();
  }
  function selectionKey() {
    const selection = doc.getSelection();
    if (!selection || selection.isCollapsed || !element.contains(selection.anchorNode) || !element.contains(selection.focusNode)) return null;
    const descriptor = readOutputSelection(doc);
    if (!descriptor) return { key: JSON.stringify([controller.session, selection.toString()]), text: selection.toString() };
    const manager = client.outputWindows;
    const values = { panel: descriptor.panel, start: { id: descriptor.start.id, offset: descriptor.start.offset }, end: { id: descriptor.end.id, offset: descriptor.end.offset } };
    return {
      key: JSON.stringify([controller.session, manager.history.epoch, manager.history.first, manager.routeState(), values]),
      descriptor: values,
      rows: [descriptor.start.row, descriptor.end.row]
    };
  }
  function prepareSelection() {
    const selected = selectionKey();
    if (selected?.key === selectionCache?.key) return;
    selectionController?.abort();
    selectionCache = null;
    if (!selected) return;
    const state = selectionCache = { key: selected.key };
    if (!selected.descriptor) { state.text = selected.text; return; }
    const manager = client.outputWindows;
    const routing = manager.routeState();
    const signal = (selectionController = new AbortController()).signal;
    const { start, end, panel } = selected.descriptor;
    manager.snapshot(signal, start.id, end.id).then(async (snapshot) => {
      if (snapshot.first > start.id || snapshot.last < end.id) throw new Error("Selected history was removed. Select the text again.");
      const text = await copyOutputSelection(snapshot, selected.descriptor, { signal, scope: (record) => manager.panelFor(record, routing) === panel });
      if (!signal.aborted && selectionCache === state) state.text = text;
    }).catch((error) => {
      if (!signal.aborted && !disposed && error.name !== "AbortError") controller.report(error.message);
    });
  }
  function show(items, context, position, groups) {
    close();
    savedSelection = context.selectionRange;
    savedSelectionRows = context.selectionRows;
    restoreFocus = context.row || element;
    menu = doc.createElement("div");
    menu.className = "context-menu-popup";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", context.kind === "selection" ? "Selected output actions" : "Reference actions");
    for (const group of groups || [{ items, context }]) {
      const itemContext = group.context;
      const container = groups ? doc.createElement("div") : menu;
      if (groups) {
        container.className = "context-menu-group";
        container.setAttribute("role", "group");
        container.setAttribute("aria-label", group.heading);
        const heading = doc.createElement("div");
        heading.className = "context-menu-heading";
        heading.setAttribute("aria-hidden", "true");
        heading.textContent = group.heading;
        container.append(heading);
        menu.append(container);
      }
      for (const item of group.items) {
        const button = doc.createElement("button");
        button.type = "button";
        button.setAttribute("role", "menuitem");
        button.textContent = item.label;
        button.addEventListener("click", () => {
          try {
            if (!selectionRowsPresent(itemContext.selectionRows)) { close(); return; }
            if (item.choose) { item.choose(); return; }
            if (itemContext.row && !itemContext.row.isConnected) throw new Error("Output changed; open the menu again.");
            const result = controller.activate(item, itemContext);
            Promise.resolve(result).catch((error) => controller.report(error.message));
            // A command draft already handed focus to the command input.
            close(item.type !== "command-draft");
          } catch (error) { controller.report(error.message); close(true); }
        });
        container.append(button);
      }
    }
    menu.addEventListener("keydown", (event) => {
      const buttons = [...menu.querySelectorAll("button")];
      const index = buttons.indexOf(doc.activeElement);
      const next = { ArrowDown: (index + 1) % buttons.length, ArrowUp: (index + buttons.length - 1) % buttons.length, Home: 0, End: buttons.length - 1 }[event.key];
      if (next !== undefined) { event.preventDefault(); event.stopPropagation(); buttons[next].focus(); }
      else if (event.key === "Escape" || event.key === "Tab") { event.preventDefault(); event.stopPropagation(); close(true); }
    });
    doc.body.append(menu);
    const rect = menu.getBoundingClientRect();
    menu.style.left = Math.max(0, Math.min(position.x, win.innerWidth - rect.width)) + "px";
    menu.style.top = Math.max(0, Math.min(position.y, win.innerHeight - rect.height)) + "px";
    menu.querySelector("button")?.focus({ preventScroll: true });
    if (savedSelection) { const selection = doc.getSelection(); selection.removeAllRanges(); selection.addRange(savedSelection.cloneRange()); }
  }
  function open(event, keyboard = false) {
    const automaticSelection = !keyboard && pointerSelection?.collapsed === true;
    pointerSelection = null;
    if (event.defaultPrevented || (!keyboard && event.shiftKey) || event.target.closest?.("a," + excluded)) return;
    if (!controller.active().profile) return;
    const position = keyboard ? (() => { const rect = event.target.getBoundingClientRect(); return { x: rect.left, y: rect.top }; })() : { x: event.clientX, y: event.clientY };
    const context = { session: controller.session, revision: controller.revision, profile: controller.active().profile.id, doc };
    const selection = doc.getSelection();
    if (selection && !selection.isCollapsed && !automaticSelection) {
      prepareSelection();
      const selected = selectionKey();
      if (!selectionCache?.text || selectionCache.key !== selected?.key) return;
      if (!keyboard && ![...selection.getRangeAt(0).getClientRects()].some((rect) => position.x >= rect.left && position.x <= rect.right && position.y >= rect.top && position.y <= rect.bottom)) return;
      const items = controller.active().profile.selectionActions.filter(available);
      if (!items.some((action) => action.action === "clipboard.copy")) return;
      event.preventDefault();
      event.stopPropagation();
      show(items, {
        ...context,
        kind: "selection",
        text: selectionCache.text,
        selectionRange: selection.getRangeAt(0).cloneRange(),
        selectionRows: selected.rows
      }, position);
      return;
    }
    const row = rowFor(event.target) || (keyboard ? rows()[0] : null);
    const entry = row && cache.get(row);
    if (!entry?.matches || entry.version !== stamp()) { schedule(); return; }
    // Find can change text nodes before the observer refreshes the cache.
    const projection = projectOutputRow(row);
    if (entry.projection.text !== projection.text) { schedule(); return; }
    const offset = keyboard ? null : characterAtPoint(doc, projection, position.x, position.y);
    const matches = entry.matches.filter((match) => keyboard || (offset !== null && offset >= match.start && offset < match.end));
    const winners = [];
    for (const match of matches) if (!winners.some((target) => match.start < target.end && match.end > target.start)) winners.push(match);
    const usable = winners.filter((match) => groupsFor(match).length).sort((left, right) => left.start - right.start);
    if (!usable.length) return;
    // user-select: all ANSI spans can select themselves between right-down and contextmenu.
    if (automaticSelection) selection?.removeAllRanges();
    const openMatch = (match) => {
      const target = { ...context, kind: "token", row, match, text: match.text };
      const groups = groupsFor(match).map((group) => ({ ...group, context: { ...target, match: group.match, text: group.text } }));
      const grouped = controller.snapshot.rules.get(match.rule).relatedContexts?.length;
      show(groups[0].items, target, position, grouped ? groups : undefined);
    };
    event.preventDefault();
    event.stopPropagation();
    if (!keyboard || usable.length === 1) openMatch(usable[0]);
    else {
      const targets = [];
      for (const match of usable) if (!targets.some((target) => match.start < target.end && match.end > target.start)) targets.push(match);
      show(targets.map((match) => ({ label: match.text, choose: () => openMatch(match) })), { ...context, kind: "token", row }, position);
    }
  }
  bind(element, "contextmenu", (event) => open(event));
  bind(element, "pointerdown", (event) => {
    pointerSelection = event.button === 2 ? { collapsed: doc.getSelection()?.isCollapsed !== false } : null;
  }, true);
  bind(element, "keydown", (event) => {
    if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) open(event, true);
    if (!client.outputWindows && ["ArrowUp", "ArrowDown"].includes(event.key) && !event.shiftKey && !event.target.closest?.("a," + excluded)) {
      const lines = rows();
      const index = lines.indexOf(rowFor(event.target));
      const next = lines[Math.max(0, Math.min(lines.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)))];
      if (next) { event.preventDefault(); next.focus(); }
    }
  }, true);
  bind(doc, "selectionchange", prepareSelection);
  bind(doc, "pointerdown", (event) => { if (menu && !menu.contains(event.target)) close(); });
  bind(win, "blur", () => close());
  bind(element, "scroll", () => close(), true);
  const observer = new win.MutationObserver(schedule);
  observer.observe(element, { childList: true, subtree: true, characterData: true });
  const unsubscribe = controller.subscribe(() => {
    close();
    prepareSelection();
    const version = stamp();
    if (!controller.preferences.underline || underlineVersion !== version) underlines.clear();
    underlineVersion = version;
    schedule();
  });
  controller.ready?.then(schedule);
  schedule();
  return () => { disposed = true; close(); underlines.clear(); selectionController?.abort(); matchQueue.clear(); win.clearTimeout(retryTimer); win.clearTimeout(timer); observer.disconnect(); unsubscribe(); listeners.forEach((remove) => remove()); };
}
