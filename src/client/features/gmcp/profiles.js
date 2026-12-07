import { GMCP_MESSAGE_NAME } from "../../../shared/gmcp.js";

export const profileFields = {
  hp: "Current HP",
  maxHp: "Maximum HP",
  mana: "Current mana",
  maxMana: "Maximum mana",
  roomName: "Room name",
  roomArea: "Area",
  roomId: "Room ID",
  roomExits: "Exit directions"
};

const field = (message, ...path) => ({ message, path });
export const aardwolfProfile = {
  version: 1,
  name: "Aardwolf",
  fields: {
    hp: field("char.vitals", "hp"),
    maxHp: field("char.maxstats", "maxhp"),
    mana: field("char.vitals", "mana"),
    maxMana: field("char.maxstats", "maxmana"),
    roomName: field("room.info", "name"),
    roomArea: field("room.info", "zone"),
    roomId: field("room.info", "num"),
    roomExits: field("room.info", "exits")
  }
};

const validKey = (key) => typeof key === "string" && key.length <= 128;
const isRecord = (value) => value && typeof value === "object" && !Array.isArray(value);

export function normalizeProfile(profile) {
  if (!isRecord(profile) || profile.version !== 1 || typeof profile.name !== "string" ||
    !profile.name.trim() || profile.name.length > 80 || !isRecord(profile.fields)) return null;

  const fields = {};
  for (const [key, mapping] of Object.entries(profile.fields)) {
    if (!Object.hasOwn(profileFields, key) || !isRecord(mapping) ||
      typeof mapping.message !== "string" || mapping.message.length > 128 || !GMCP_MESSAGE_NAME.test(mapping.message) ||
      !Array.isArray(mapping.path) || mapping.path.length > 12 || !mapping.path.every(validKey)) return null;
    fields[key] = field(mapping.message.toLowerCase(), ...mapping.path);
  }
  return { version: 1, name: profile.name.trim(), fields };
}

export function fieldLabel({ message, path }) {
  return message + path.map((key) => /^[a-z_][a-z0-9_]*$/i.test(key) ? `.${key}` : `[${JSON.stringify(key)}]`).join("");
}

export function listFields(message, payload) {
  const fields = [];
  const visit = (value, path) => {
    if (fields.length >= 256 || path.length > 12) return;
    fields.push({ mapping: field(message, ...path), value });
    if (!value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value)) {
      if (validKey(key)) visit(child, [...path, key]);
      if (fields.length >= 256) break;
    }
  };
  visit(payload, []);
  return fields;
}

function readField(messages, mapping) {
  if (!mapping) return undefined;
  let value = messages.get(mapping.message);
  for (const key of mapping.path) {
    if (!value || typeof value !== "object" || !Object.hasOwn(value, key)) return undefined;
    value = value[key];
  }
  return value;
}

export function asNumber(value) {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

export function asText(value) {
  if (typeof value === "number") return String(value);
  if (typeof value === "string") return value.trim() || undefined;
}

export function exitDirections(value) {
  if (Array.isArray(value)) return value.map((exit) => typeof exit === "string" ? exit : exit?.dir ?? exit?.direction)
    .filter((direction) => typeof direction === "string" && direction.trim());
  if (isRecord(value)) return Object.keys(value).filter((direction) => direction.trim());
  return [];
}

export function displayValues(profile, messages) {
  const read = (key) => readField(messages, profile?.fields[key]);
  return {
    hp: asNumber(read("hp")),
    maxHp: asNumber(read("maxHp")),
    mana: asNumber(read("mana")),
    maxMana: asNumber(read("maxMana")),
    roomName: asText(read("roomName")),
    roomArea: asText(read("roomArea")),
    roomId: asText(read("roomId")),
    roomExits: exitDirections(read("roomExits"))
  };
}
