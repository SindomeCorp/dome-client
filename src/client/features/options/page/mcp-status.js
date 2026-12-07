import { CONTEXT_PROFILE_PACKAGE, NOWRAP_PACKAGE } from "../../../../shared/dome-mcp-packages.js";

function packageAvailable(status, name) {
  return Boolean(status?.complete && status.packages?.some(entry => entry.name === name && entry.negotiatedVersion));
}

function renderGameSupport(doc, status) {
  const finished = status && (status.complete || !status.negotiatedVersion);
  const wrapSupport = doc.getElementById("nowrap-game-support");
  if (wrapSupport) {
    const available = packageAvailable(status, NOWRAP_PACKAGE);
    for (const button of doc.querySelectorAll("#sdwcnowrap-option button[data-val]")) {
      button.disabled = !available;
    }
    let message = "Game support not detected.";
    if (available) message = "";
    else if (finished) message = "Not supported by this game.";
    else if (status) message = "Checking game support…";
    if (wrapSupport.textContent !== message) wrapSupport.textContent = message;
  }

  const contextSupport = doc.getElementById("context-menu-game-support");
  if (contextSupport) {
    const available = packageAvailable(status, CONTEXT_PROFILE_PACKAGE);
    let message = "Automatic profile selection has not been detected for this game.";
    if (available) message = "This game can select a context menu profile automatically.";
    else if (finished) message = "This game does not support automatic profile selection.";
    else if (status) message = "Checking whether this game can select a profile automatically…";
    if (contextSupport.textContent !== message) contextSupport.textContent = message;
  }
}

function versionLabel(minVersion, maxVersion) {
  return minVersion === maxVersion ? minVersion : `${minVersion}–${maxVersion}`;
}

export function renderMcpStatus(doc, status = null) {
  const summary = doc?.getElementById?.("mcp-status-summary");
  if (!summary) return;
  renderGameSupport(doc, status);
  const table = doc.getElementById("mcp-packages");
  const rows = table.tBodies[0];
  const packages = status?.packages ?? [];
  let message = "No MCP detected.";
  if (status) {
    const versions = versionLabel(status.minVersion, status.maxVersion);
    message = `Server advertises MCP ${versions}.`;
    if (!status.negotiatedVersion) message += " No compatible MCP version negotiated.";
    else if (packages.length) message += ` Negotiated MCP ${status.negotiatedVersion}.`;
    else if (status.complete) message += " The server advertised no packages.";
    else message += " Waiting for package reports.";
    if (status.truncated) message += " Additional package reports were omitted.";
  }
  summary.textContent = message;
  rows.replaceChildren();
  table.hidden = packages.length === 0;
  for (const entry of packages) {
    const row = rows.insertRow();
    const name = doc.createElement("th");
    name.scope = "row";
    name.textContent = entry.name;
    row.append(name);
    row.insertCell().textContent = versionLabel(entry.minVersion, entry.maxVersion);
    row.insertCell().textContent = entry.negotiatedVersion
      ? `Negotiated ${entry.negotiatedVersion}`
      : "Not negotiated";
  }
}
