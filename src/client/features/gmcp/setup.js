import { aardwolfProfile, asNumber, asText, displayValues, fieldLabel, listFields, normalizeProfile, profileFields } from "./profiles.js";

const numericFields = new Set(["hp", "maxHp", "mana", "maxMana"]);
const maxMessages = 64;
const maxProfileBytes = 128 * 1024;

function bindReadout(root) {
  const room = root.querySelector(".gmcp-room");
  const vitals = [...root.querySelectorAll("[data-gmcp-vital]")].map((element) => ({
    element,
    key: element.dataset.gmcpVital,
    meter: element.querySelector("meter"),
    text: element.querySelector("[data-gmcp-value]")
  }));

  return ({ hp, maxHp, mana, maxMana, roomName, roomArea, roomId, roomExits }) => {
    const values = { hp: [hp, maxHp], mana: [mana, maxMana] };
    for (const { element, key, meter, text } of vitals) {
      const [current, max] = values[key];
      element.hidden = current === undefined;
      meter.hidden = element.hidden || !(max > 0);
      if (!meter.hidden) {
        meter.max = max;
        meter.value = Math.max(0, Math.min(current, max));
      }
      text.textContent = element.hidden ? "" : String(current) + (max > 0 ? ` / ${max}` : "");
    }
    const roomText = [roomName, roomArea, roomId && `#${roomId}`,
      roomExits.length && `Exits: ${roomExits.join(", ")}`].filter(Boolean).join(" · ");
    room.textContent = roomText;
    room.hidden = !roomText;
    root.hidden = hp === undefined && mana === undefined && !roomText;
    return !root.hidden;
  };
}

function setChoices(select, choices, selected) {
  const signature = JSON.stringify(choices);
  if (select.dataset.choices !== signature) {
    const options = choices.map(([value, label]) => {
      const option = select.ownerDocument.createElement("option");
      option.value = value;
      option.textContent = label;
      return option;
    });
    select.replaceChildren(...options);
    select.dataset.choices = signature;
  }
  if (select.value !== selected) select.value = selected;
}

function canMap(key, value) {
  if (key === "roomExits") return Boolean(value && typeof value === "object");
  if (numericFields.has(key)) return asNumber(value) !== undefined;
  return asText(value) !== undefined;
}

function downloadProfile(doc, win, profile) {
  const url = win.URL.createObjectURL(new win.Blob([JSON.stringify(profile, null, 2)], { type: "application/json" }));
  const anchor = doc.createElement("a");
  anchor.href = url;
  anchor.download = "dome-gmcp-profile.json";
  try {
    doc.body.append(anchor);
    anchor.click();
  } finally {
    anchor.remove();
    win.URL.revokeObjectURL(url);
  }
}

export function setupGmcpProfiles({ doc, win, storage }) {
  const get = (name) => doc.getElementById(`gmcp-${name}`);
  const dialog = get("setup");
  const bar = get("bar");
  if (!dialog || !bar) return;

  const openButton = get("open");
  const optionsButton = get("options-open");
  const name = get("profile-name");
  const message = get("live-message");
  const raw = get("live-data");
  const status = get("profile-status");
  const importFile = get("import-file");
  const renderReadout = bindReadout(bar.querySelector(".gmcp-readout"));
  const renderPreview = bindReadout(dialog.querySelector(".gmcp-readout"));
  const messages = new Map();
  const selects = new Map();
  let storageKey;
  let applied;
  let draft;
  let importRevision = 0;

  function renderDisplay() {
    if (!storageKey) return;
    renderReadout(displayValues(applied, messages));
    openButton.textContent = applied ? "Game displays" : "Set up game displays";
  }

  function refreshPreview() {
    get("preview-empty").hidden = renderPreview(displayValues(draft, messages));
  }

  function refreshFields() {
    const names = [...messages.keys()].sort();
    const selected = messages.has(message.value) ? message.value : names[0] || "";
    setChoices(message, names.length ? names.map((item) => [item, item]) : [["", "Waiting for GMCP data"]], selected);
    message.disabled = !names.length;
    const payload = messages.get(selected);
    raw.textContent = selected ? JSON.stringify(payload, null, 2) : "Messages may arrive after you log in.";
    const fields = selected ? listFields(selected, payload) : [];

    for (const [key, select] of selects) {
      const mapping = draft.fields[key];
      const current = mapping ? JSON.stringify(mapping) : "";
      const choices = [["", "Unmapped"], ...fields.filter(({ value }) => canMap(key, value))
        .map(({ mapping: candidate }) => [JSON.stringify(candidate), fieldLabel(candidate)])];
      if (mapping && !choices.some(([value]) => value === current)) choices.push([current, fieldLabel(mapping)]);
      setChoices(select, choices, current);
    }
    refreshPreview();
  }

  for (const [key, title] of Object.entries(profileFields)) {
    const label = doc.createElement("label");
    const select = doc.createElement("select");
    label.textContent = title;
    label.htmlFor = select.id = `gmcp-map-${key}`;
    select.addEventListener("change", () => {
      if (select.value) draft.fields[key] = JSON.parse(select.value);
      else delete draft.fields[key];
      status.textContent = "Unsaved changes.";
      refreshPreview();
    });
    get("fields").append(label, select);
    selects.set(key, select);
  }

  function setDraft(profile, notice = "") {
    draft = normalizeProfile(profile);
    name.value = draft.name;
    status.textContent = notice;
    refreshFields();
  }

  function openSetup() {
    if (!storageKey || dialog.open) return;
    importRevision++;
    setDraft(applied || { version: 1, name: "Game profile", fields: {} });
    dialog.showModal();
  }

  openButton.addEventListener("click", openSetup);
  optionsButton?.addEventListener("click", openSetup);
  message.addEventListener("change", refreshFields);
  name.addEventListener("input", () => { status.textContent = "Unsaved changes."; });
  get("load-preset").addEventListener("click", () => setDraft(aardwolfProfile, "Aardwolf preset loaded. Save to apply it."));
  get("clear-mappings").addEventListener("click", () => {
    draft.fields = {};
    status.textContent = "Mappings cleared. Save to apply the change.";
    refreshFields();
  });
  get("save").addEventListener("click", () => {
    if (!storageKey) return;
    const profile = normalizeProfile({ ...draft, name: name.value });
    if (!profile) {
      status.textContent = "Enter a profile name.";
      return;
    }
    if (storage.put(storageKey, profile) === false) {
      status.textContent = "Unable to save this profile in your browser.";
      return;
    }
    applied = profile;
    setDraft(profile, "Saved for this game.");
    renderDisplay();
  });
  get("import").addEventListener("click", () => importFile.click());
  importFile.addEventListener("change", async () => {
    const file = importFile.files[0];
    importFile.value = "";
    if (!file) return;
    const revision = ++importRevision;
    let profile;
    try {
      if (file.size <= maxProfileBytes) profile = normalizeProfile(JSON.parse(await file.text()));
    } catch {
      // Report invalid JSON and unreadable files in the same place.
    }
    if (revision !== importRevision || !dialog.open) return;
    if (profile) setDraft(profile, "Profile loaded. Save to apply it to this game.");
    else status.textContent = "Unable to import this GMCP profile. Choose a valid Dome profile JSON file.";
  });
  get("export").addEventListener("click", () => {
    const profile = normalizeProfile({ ...draft, name: name.value });
    if (!profile) {
      status.textContent = "Enter a profile name.";
      return;
    }
    try {
      downloadProfile(doc, win, profile);
      status.textContent = "Profile exported.";
    } catch {
      status.textContent = "Unable to download this profile.";
    }
  });

  return {
    connect(game, preset) {
      if (dialog.open) dialog.close();
      importRevision++;
      messages.clear();
      storageKey = game ? `dc-gmcp-profile:${preset === "aardwolf" ? "aardwolf" : game}` : undefined;
      const saved = storageKey && normalizeProfile(storage.get(storageKey));
      applied = saved || (preset === "aardwolf" ? aardwolfProfile : null);
      bar.hidden = !storageKey;
      if (optionsButton) optionsButton.hidden = bar.hidden;
      renderDisplay();
    },
    receive(name, data) {
      if (!storageKey) return;
      // Keep infrequent mapped values, such as maximum HP, while rotating other live messages.
      messages.delete(name);
      messages.set(name, data);
      if (messages.size > maxMessages) {
        const mapped = new Set(Object.values(applied?.fields || {}).map(({ message }) => message));
        mapped.add(dialog.open ? message.value : "");
        const oldest = [...messages.keys()].find((key) => !mapped.has(key));
        messages.delete(oldest);
      }
      renderDisplay();
      if (dialog.open) refreshFields();
    }
  };
}
