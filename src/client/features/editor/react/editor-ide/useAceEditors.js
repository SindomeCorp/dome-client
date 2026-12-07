import { useEffect, useRef } from "react";
import ace from "ace-builds/src-noconflict/ace.js";
import "ace-builds/src-noconflict/theme-tomorrow_night_blue.js";
import "../../ace/keybinding-vim.js";
import "../../ace/mode-moo.js";
import "ace-builds/src-noconflict/mode-text.js";
import { getFontFamily } from "../../ace/fonts.js";
import { configureEditorParser, configureEditorTheme } from "../../ace/editor-options.js";
import { attachMooParserDiagnostics } from "../../parser/moo-parser-diagnostics.js";
import {
  getDefinitionTargetAtPosition,
  getEditingObjectId,
  resolveThisReference,
  splitReferenceTarget
} from "./targets.js";
import {
  formatOpenReferenceCommand,
  formatPropertyOverlayCommand,
  formatVerbOverlayCommand
} from "./protocol.js";
import { emitInput } from "./socketAdapter.js";

ace?.config?.set?.("basePath", "/js/ace");

const BLOCKED_SAVE_MARKER_CLASS = "moo-parser-blocked-save-line";
const BLOCKED_SAVE_MARKER_MS = 1400;

export function useAceEditors({
  active,
  editorFont,
  editorParser,
  editorTheme,
  ideEditOpenParent,
  ideHoverOverlaysEnabled,
  ideReferenceNavigationEnabled,
  lineLimits,
  onContentChange,
  onHoverOverlay,
  onHoverOverlayClear,
  orientation,
  overlayCache,
  pendingOverlayKey,
  vimMode,
  wordWrap
}) {
  const editors = useRef({});
  const editReferences = useRef({});
  const diagnostics = useRef({});
  const parserAnnotations = useRef({});
  const blockedSaveMarkers = useRef({});

  useEffect(() => {
    const id = setTimeout(() => editors.current[active]?.resize(), 0);
    return () => clearTimeout(id);
  }, [orientation, active]);

  useEffect(() => {
    const onWinResize = () => {
      requestAnimationFrame(() => editors.current[active]?.resize());
    };
    window.addEventListener("resize", onWinResize);
    return () => window.removeEventListener("resize", onWinResize);
  }, [active]);

  useEffect(() => {
    Object.values(editors.current).forEach((ed) => {
      ed.setKeyboardHandler(vimMode ? "ace/keyboard/vim" : "");
    });
  }, [vimMode]);

  useEffect(() => {
    const family = getFontFamily(editorFont);
    Object.values(editors.current).forEach((ed) => {
      ed.setOption("fontFamily", family);
    });
  }, [editorFont]);

  useEffect(() => {
    Object.values(editors.current).forEach((ed) => {
      const session = ed.getSession();
      session.setUseWrapMode(wordWrap);
      ed.setOption("wrap", wordWrap ? "free" : "off");
      ed.renderer.updateFull();
    });
  }, [wordWrap]);

  const setEditorRef = (id, node, content, command, commandTarget = "", contextScratch = false, mcpType, editId) => {
    if (!node) return;
    const existing = editors.current[id];
    if (existing) {
      if (editId && editReferences.current[id] !== editId) {
        editReferences.current[id] = editId;
        if (existing.getValue() !== content) existing.setValue(content, -1);
      }
      return;
    }
    if (typeof ace?.edit !== "function") return;

    const ed = ace.edit(node);
    if (!ed || typeof ed.getSession !== "function") return;
    const isProgram = command === "@program";
    const parser = mcpType === "moo-code" && !isProgram ? "moo" : editorParser;
    const editingObjectId = getEditingObjectId(command, commandTarget);
    const lineLimit = getLineLimit(command, lineLimits);

    configureEditorTheme(ed, editorTheme);
    if (isProgram || mcpType === "moo-code") {
      configureEditorParser(ed, parser);
    } else {
      ed.getSession().setMode("ace/mode/text");
    }
    if (vimMode) ed.setKeyboardHandler("ace/keyboard/vim");
    ed.setOption("fontFamily", getFontFamily(editorFont));
    ed.setOption("printMarginColumn", 120);
    const session = ed.getSession();
    session.setUseWrapMode(wordWrap);
    ed.setOption("wrap", wordWrap ? "free" : "off");
    ed.renderer.updateFull();
    ed.setValue(content, -1);
    if (isProgram || mcpType === "moo-code") {
      diagnostics.current[id] = attachMooParserDiagnostics(ed, parser, {
        onAnnotations: (annotations) => {
          parserAnnotations.current[id] = annotations;
        }
      });
    }
    if (lineLimit) {
      ed.commands.on("exec", (event) => {
        const { name } = event.command;
        const text = name === "paste" ? event.args?.text : name === "insertstring" ? event.args : null;
        if (typeof text !== "string" || ed.inMultiSelectMode) return;
        const addedLines = text.match(/\r\n|\r|\n/g)?.length ?? 0;
        if (!addedLines) return;
        const { start, end } = ed.getSelectionRange();
        // Reject before Ace records an undo group that could be replayed.
        if (session.getLength() + addedLines - (end.row - start.row) > lineLimit) {
          event.preventDefault();
        }
      });
    }
    ed.on("change", () => {
      if (lineLimit) {
        const currentSession = ed.getSession();
        const lineCount = currentSession.getLength();
        if (lineCount > lineLimit) {
          const cursor = ed.getCursorPosition();
          ed.undo();
          ed.moveCursorTo(
            Math.min(cursor.row, lineLimit - 1),
            cursor.column
          );
          ed.clearSelection();
          return;
        }
      }
      onContentChange(id, ed.getValue());
    });
    ed.on("click", (event) => {
      if (!isProgram) return;
      if (!ideReferenceNavigationEnabled) return;
      const domEvent = event?.domEvent;
      if (!domEvent || !(domEvent.metaKey || domEvent.ctrlKey)) return;
      const pos = event?.getDocumentPosition?.();
      if (!pos) return;
      const line = ed.getSession()?.getLine?.(pos.row) || "";
      const target = resolveThisReference(getDefinitionTargetAtPosition(line, pos.column), editingObjectId);
      if (!target) return;
      domEvent.preventDefault?.();
      domEvent.stopPropagation?.();
      const editCommand = formatOpenReferenceCommand(target, { openParent: ideEditOpenParent });
      if (editCommand) emitInput(editCommand);
    });
    const clearHover = () => {
      onHoverOverlayClear(id);
      pendingOverlayKey.current = "";
    };
    ed.on("mousemove", (event) => {
      if (contextScratch || (mcpType && !commandTarget)) return;
      if (!ideHoverOverlaysEnabled) return;
      const pos = event?.getDocumentPosition?.();
      const domEvent = event?.domEvent;
      if (!pos || !domEvent) return;
      const line = ed.getSession()?.getLine?.(pos.row) || "";
      const target = resolveThisReference(getDefinitionTargetAtPosition(line, pos.column), editingObjectId);
      const parsed = splitReferenceTarget(target);
      if (!parsed) {
        clearHover();
        return;
      }
      const key = `${parsed.objectId}::${parsed.itemName}`;
      const cached = overlayCache.current[parsed.kind].get(key);
      onHoverOverlay({
        tabId: id,
        kind: parsed.kind,
        objectId: parsed.objectId,
        itemName: parsed.itemName,
        x: (domEvent.clientX || 0) + 12,
        y: (domEvent.clientY || 0) + 12,
        loading: !cached,
        payload: cached || null
      });
      if (cached) return;
      if (pendingOverlayKey.current === `${parsed.kind}:${key}`) return;
      pendingOverlayKey.current = `${parsed.kind}:${key}`;
      const overlayCommand = parsed.kind === "verb"
        ? formatVerbOverlayCommand(parsed.objectId, parsed.itemName)
        : formatPropertyOverlayCommand(parsed.objectId, parsed.itemName);
      emitInput(overlayCommand, error => {
        if (!error || pendingOverlayKey.current !== `${parsed.kind}:${key}`) return;
        pendingOverlayKey.current = "";
        onHoverOverlay(previous => previous?.tabId === id && previous.objectId === parsed.objectId && previous.itemName === parsed.itemName
          ? { ...previous, loading: false, payload: { value: error } } : previous);
      });
    });
    node.addEventListener("mouseleave", clearHover);
    ed.on("destroy", () => node.removeEventListener("mouseleave", clearHover));
    editReferences.current[id] = editId;
    editors.current[id] = ed;
  };

  const destroyEditor = (id) => {
    diagnostics.current[id]?.();
    delete diagnostics.current[id];
    delete parserAnnotations.current[id];
    clearBlockedSaveMarker(blockedSaveMarkers, id, editors.current[id]);
    editors.current[id]?.destroy();
    delete editReferences.current[id];
    delete editors.current[id];
  };

  const getEditorValue = (id) => editors.current[id]?.getValue();

  const getParserAnnotations = (id) => parserAnnotations.current[id] || [];

  const revealParserAnnotation = (id, annotation) => {
    const editor = editors.current[id];
    if (!editor || !annotation) return;
    const row = Number(annotation.row) || 0;
    const column = Number(annotation.column) || 0;
    editor.focus?.();
    if (typeof editor.gotoLine === "function") {
      editor.gotoLine(row + 1, column, true);
    } else {
      editor.moveCursorTo?.(row, column);
    }
    editor.scrollToLine?.(row, true, true, null);
    editor.clearSelection?.();
    flashBlockedSaveLine(blockedSaveMarkers, id, editor, row);
  };

  const resizeActiveEditor = () => {
    setTimeout(() => editors.current[active]?.resize(), 0);
  };

  return {
    destroyEditor,
    editors,
    getEditorValue,
    getParserAnnotations,
    revealParserAnnotation,
    resizeActiveEditor,
    setEditorRef
  };
}

function flashBlockedSaveLine(markersRef, id, editor, row) {
  const session = editor?.getSession?.();
  if (!session || typeof session.addMarker !== "function") return;
  clearBlockedSaveMarker(markersRef, id, editor);
  const Range = ace?.require?.("ace/range")?.Range;
  if (typeof Range !== "function") return;
  const markerId = session.addMarker(
    new Range(row, 0, row, Number.MAX_SAFE_INTEGER),
    BLOCKED_SAVE_MARKER_CLASS,
    "fullLine",
    true
  );
  const timeout = setTimeout(() => {
    clearBlockedSaveMarker(markersRef, id, editor);
  }, BLOCKED_SAVE_MARKER_MS);
  markersRef.current[id] = { markerId, timeout };
}

function clearBlockedSaveMarker(markersRef, id, editor) {
  const marker = markersRef.current[id];
  if (!marker) return;
  clearTimeout(marker.timeout);
  editor?.getSession?.()?.removeMarker?.(marker.markerId);
  delete markersRef.current[id];
}

function getLineLimit(command, lineLimits) {
  if (command === "@local-save-node") return lineLimits.localSaveNodeMaxLines;
  if (command === "@local-save-node-admin") return lineLimits.localSaveNodeAdminMaxLines;
  if (command === "@local-save-note") return lineLimits.localSaveNoteMaxLines;
  return null;
}
