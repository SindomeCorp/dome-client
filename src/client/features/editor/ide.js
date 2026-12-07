import { logger } from "../../core/constants.js";
import { parseCommand } from "../../core/command-utils.js";
import { CLIENT_OPTION_BY_PREFERENCE } from "../../../shared/client-options.js";

const IDE_WINDOW_URL = "/editor/ide/";
const IDE_WINDOW_FEATURES = "width=640,height=480,resizable,scrollbars=yes";

export function setupIdeLauncher({
  client,
  win = globalThis.window,
  getSocket = () => client.socket
} = {}) {
  let ideWindow = client.ideWindow || null;
  let pendingInitialEditor = null;
  let pendingUploadSocket = null;
  let readyWindow = null;
  let pendingMcpEditors = [];
  win.getDomeIdeSocket = getSocket;

  const postMcpEditor = (editor) => ideWindow.postMessage({ type: "ide-open-tab", editor }, win.location.origin);

  const rememberPendingState = (editor) => {
    pendingInitialEditor = editor;
    pendingUploadSocket = getSocket();
  };

  const primeWindowState = (targetWindow) => {
    if (!targetWindow) return;
    const uploadSocket = pendingUploadSocket || getSocket();
    try {
      if (uploadSocket) {
        targetWindow.uploadSocket = uploadSocket;
      }
    } catch {}
    try {
      if (pendingInitialEditor) {
        targetWindow.initialEditor = pendingInitialEditor;
      }
    } catch {}
  };

  client.openIDE = (editor) => {
    if (editor?.mcpEdit && ideWindow && !ideWindow.closed && readyWindow !== ideWindow &&
      (pendingInitialEditor || pendingMcpEditors.length)) {
      pendingMcpEditors.push(editor);
      pendingUploadSocket = getSocket();
      return;
    }
    if (editor?.mcpEdit) logger.info("IDE Simple Edit tab opened");
    else {
      const uploadCommand = editor?.uploadCommand || "";
      const { command, commandTarget } = parseCommand(uploadCommand);
      logger.info("IDE editor invoked", editor?.contextScratch ? { contextScratch: true } : { ...editor, uploadCommand, command, commandTarget });
    }

    let existing = ideWindow && !ideWindow.closed ? ideWindow : null;
    if (!existing) {
      try {
        existing = win.open("", "dome-ide", IDE_WINDOW_FEATURES);
      } catch {
        existing = null;
      }
    }

    let reuse = false;
    let blankHandle = false;
    try {
      if (existing) {
        const { location } = existing;
        const pathname = typeof location?.pathname === "string" ? location.pathname : "";
        const href = typeof location?.href === "string" ? location.href : "";
        if (pathname === IDE_WINDOW_URL) {
          reuse = true;
          ideWindow = existing;
          ideWindow.uploadSocket = getSocket();
          pendingInitialEditor = null;
          pendingUploadSocket = null;
          if (editor?.mcpEdit) {
            if (readyWindow === ideWindow) {
              postMcpEditor(editor);
            } else {
              // A refreshed game page may rediscover an IDE that is already loaded.
              pendingMcpEditors.push(editor);
              ideWindow.postMessage({ type: "ide-check-ready" }, win.location.origin);
            }
          } else {
            ideWindow.postMessage({ type: "ide-open-tab", editor }, win.location.origin);
          }
          ideWindow.focus();
          client.ideWindow = ideWindow;
        } else if (!href || href === "about:blank" || pathname === "" || pathname === "blank") {
          blankHandle = true;
        }
      }
    } catch {
      // Ignore cross-origin access errors and proceed to open a new window.
    }

    if (!reuse) {
      readyWindow = null;
      pendingMcpEditors = editor?.mcpEdit ? [editor] : [];
      rememberPendingState(editor?.mcpEdit ? null : editor);
      const theme = client.preferences?.edittheme;
      const editorUrl = theme && theme !== CLIENT_OPTION_BY_PREFERENCE.edittheme.def
        ? `${IDE_WINDOW_URL}?et=${encodeURIComponent(theme)}` : IDE_WINDOW_URL;

      if (!blankHandle) {
        try { existing && existing.close(); } catch {}
      }

      let opened;
      try {
        opened = win.open(editorUrl, "dome-ide", IDE_WINDOW_FEATURES);
      } catch {
        opened = null;
      }

      if (!opened && blankHandle && existing) {
        try {
          existing.location.href = editorUrl;
          opened = existing;
        } catch {
          opened = existing;
        }
      }

      ideWindow = opened || null;
      primeWindowState(ideWindow);
      client.ideWindow = ideWindow;
    }
    if (!ideWindow) throw new Error("The browser blocked the IDE. Allow pop-ups and try again.");
  };

  win.addEventListener("message", (event) => {
    if (event.data?.type === "ide-scratch-unavailable" && event.source === ideWindow && event.origin === win.location.origin) {
      const message = "Scratchpad is disabled by this client's existing IDE settings.";
      if (client.health) client.health.showStatus(message);
      else if (client.outputWindows) client.outputWindows.appendLocal(message + "\n");
      else client.buffer?.append(message + "\n");
      return;
    }
    if (!(event.data && event.data.type === "ide-ready" && event.source === ideWindow && event.origin === win.location.origin)) {
      return;
    }
    try {
      const uploadSocket = pendingUploadSocket || getSocket();
      if (uploadSocket && (pendingMcpEditors.length || !ideWindow.uploadSocket)) {
        ideWindow.uploadSocket = uploadSocket;
      }
    } catch {}
    if (!ideWindow.initialEditor && pendingInitialEditor) {
      try {
        ideWindow.initialEditor = pendingInitialEditor;
      } catch {}
    }
    if (ideWindow.initialEditor) {
      ideWindow.postMessage({ type: "ide-open-tab", editor: ideWindow.initialEditor }, win.location.origin);
      delete ideWindow.initialEditor;
    }
    readyWindow = ideWindow;
    for (const editor of pendingMcpEditors) postMcpEditor(editor);
    pendingMcpEditors = [];
    pendingInitialEditor = null;
    pendingUploadSocket = null;
    const openedWindow = ideWindow;
    openedWindow.addEventListener("unload", () => {
      if (ideWindow !== openedWindow) return;
      ideWindow = null;
      client.ideWindow = null;
      pendingInitialEditor = null;
      pendingUploadSocket = null;
      readyWindow = null;
      pendingMcpEditors = [];
    }, { once: true });
  });
}
