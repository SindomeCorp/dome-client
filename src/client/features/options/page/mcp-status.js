function versionLabel(minVersion, maxVersion) {
  return minVersion === maxVersion ? minVersion : `${minVersion}–${maxVersion}`;
}

export function renderMcpStatus(doc, status = null) {
  const summary = doc?.getElementById?.("mcp-status-summary");
  if (!summary) return;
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
