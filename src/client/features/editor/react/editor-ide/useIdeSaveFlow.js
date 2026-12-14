import { useEffect, useRef, useState } from "react";
import { saveProperty } from "./socketAdapter.js";
import { getSaveMessages } from "./protocol.js";

const EMPTY_VMS_PROMPT_STATE = { open: false, tabId: null, value: "" };

const MCP_SAVE_STATUS = {
  sent: "Sent to game. Check game output for the result.",
  saved: "",
  "saved-warning": "Saved. Check game output for a warning.",
  rejected: "The game rejected the save. Check game output.",
  unavailable: "Edit session unavailable. Reopen from the game to send changes.",
  expired: "Edit reference expired. Reopen from the game to send changes.",
  invalid: "Text exceeds the Simple Edit limits or contains unsupported characters.",
  changed: "The game's copy changed. Reopen the verb to review it before saving.",
  unconfirmed: "Could not confirm sending. Check game output before retrying."
};

export function shouldPromptForVmsNote(tab, ideVmsNoteEnabled) {
  return Boolean(
    (ideVmsNoteEnabled || tab?.mcpEdit?.target)
      && tab?.command === "@program"
      && String(tab.vmsNote || "").trim() === ""
  );
}

export function saveTab({
  dispatchIde,
  emitInput,
  getEditorValue,
  getParserAnnotations = () => [],
  parserBlockSave = false,
  revealParserAnnotation = () => {},
  tab,
  vmsNoteLine = null
}) {
  if (parserBlockSave && tab.command === "@program") {
    const firstError = getParserAnnotations(tab.id)
      .find((annotation) => annotation?.type === "error");
    if (firstError) {
      revealParserAnnotation(tab.id, firstError);
      return false;
    }
  }
  const val = getEditorValue(tab.id);
  if (typeof val !== "string") return false;
  const messages = getSaveMessages(tab, val, vmsNoteLine);
  if (tab.propertyGame && !tab.mcpEdit) {
    return saveProperty(tab, messages, (message, confirmed) => dispatchIde({
      type: "reportPropertySave", id: tab.id, game: tab.propertyGame, content: val, message, confirmed
    }));
  }
  if (!messages.every((message) => emitInput(message))) return false;
  dispatchIde({ type: "markDocumentSaved", id: tab.id, content: val });
  return true;
}

export function useIdeSaveFlow({
  active,
  dispatchIde,
  emitInput,
  getEditorValue,
  getParserAnnotations = () => [],
  parserBlockSave = false,
  revealParserAnnotation = () => {},
  ideVmsNoteEnabled,
  saveMcpEdit,
  tabs
}) {
  const [vmsPrompt, setVmsPrompt] = useState(EMPTY_VMS_PROMPT_STATE);
  const vmsPromptInputRef = useRef(null);
  const sendingMcp = useRef(new Set());

  useEffect(() => {
    if (!vmsPrompt.open) return;
    const opener = vmsPromptInputRef.current?.ownerDocument.activeElement;
    const id = setTimeout(() => vmsPromptInputRef.current?.focus(), 0);
    return () => {
      clearTimeout(id);
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [vmsPrompt.open]);

  const runSave = (tab, vmsNoteLine = null) => {
    if (tab?.mcpEdit) {
      const editId = tab.mcpEdit.id;
      if (sendingMcp.current.has(editId)) return false;
      const content = getEditorValue(tab.id);
      if (typeof content !== "string") return false;
      if (tab.mcpSourceChanged && content !== tab.savedContent &&
          !window.confirm("The game's copy changed. Save this draft over the newer version?")) return false;
      const report = (message, confirmed = false, ticket) => dispatchIde({
        type: "reportMcpSave", id: tab.id, editId, content, message, confirmed, ticket
      });
      sendingMcp.current.add(editId);
      report("Sending to game…");
      saveMcpEdit(editId, content, vmsNoteLine, (result, ticket) => {
        sendingMcp.current.delete(editId);
        report(MCP_SAVE_STATUS[result] ?? MCP_SAVE_STATUS.unconfirmed, result === "saved" || result === "saved-warning", ticket);
      }, tab.mcpEdit.ticket, tab.mcpEdit.game);
      return true;
    }
    return saveTab({
      dispatchIde, emitInput, getEditorValue, getParserAnnotations, parserBlockSave,
      revealParserAnnotation, tab, vmsNoteLine
    });
  };

  const onSave = () => {
    const tab = tabs.find((t) => t.id === active);
    if (!tab || (!tab.mcpEdit && (!tab.commandTarget || tab.commandTarget === "none"))) return;
    if (parserBlockSave && tab.command === "@program") {
      const firstError = getParserAnnotations(tab.id)
        .find((annotation) => annotation?.type === "error");
      if (firstError) {
        revealParserAnnotation(tab.id, firstError);
        return;
      }
    }
    if (shouldPromptForVmsNote(tab, ideVmsNoteEnabled)) {
      setVmsPrompt({ open: true, tabId: tab.id, value: tab.vmsNote || "" });
      return;
    }
    const shouldSendVmsLine = (ideVmsNoteEnabled || tab.mcpEdit?.target) && tab.command === "@program";
    const vmsNote = shouldSendVmsLine ? String(tab.vmsNote || "") : "";
    const didSave = runSave(tab, shouldSendVmsLine ? vmsNote : null);
    if (didSave && ideVmsNoteEnabled && vmsPrompt.open) {
      setVmsPrompt(EMPTY_VMS_PROMPT_STATE);
    }
  };

  const cancelVmsPrompt = () => {
    setVmsPrompt(EMPTY_VMS_PROMPT_STATE);
  };

  const submitVmsPrompt = () => {
    if (!vmsPrompt.open || vmsPrompt.tabId == null) return;
    const targetTab = tabs.find((t) => t.id === vmsPrompt.tabId);
    if (!targetTab) {
      setVmsPrompt(EMPTY_VMS_PROMPT_STATE);
      return;
    }
    const nextNote = vmsPrompt.value || "";
    if (targetTab.mcpEdit?.target && !nextNote.trim()) return;
    const didSave = runSave({ ...targetTab, vmsNote: nextNote }, nextNote);
    if (!didSave) return;
    dispatchIde({ type: "updateVmsNote", id: targetTab.id, vmsNote: nextNote });
    setVmsPrompt(EMPTY_VMS_PROMPT_STATE);
  };

  const setVmsPromptValue = (value) => {
    setVmsPrompt((prev) => ({ ...prev, value }));
  };

  return {
    cancelVmsPrompt,
    onSave,
    setVmsPromptValue,
    submitVmsPrompt,
    vmsPrompt,
    vmsPromptInputRef
  };
}
