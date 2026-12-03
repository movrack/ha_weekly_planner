// "Edit in YAML" (#132): the shape of what the editor parsed. The card never parses YAML text; it receives values and
// refuses what has the wrong shape, including the YAML 1.1 type traps (07:00 is a number, on / off are booleans, an
// unquoted "#ff0000" is a comment). Pure.

import { serviceFields } from "./services";
import type { EditedSlot } from "./yaml-ids";
import { DAY_KEYS, refuse } from "./yaml-refusal";
import type { YamlPath } from "./yaml-refusal";
import type { Action, Anticipation, HaCondition, HomeAssistant, ProgramEntity, TimeSpec } from "./types";

export type Mapping = Record<string, unknown>;

const CLOCK = /^(?:(?:[01]?\d|2[0-3]):[0-5]\d|24:00)$/;
const ENTITY_ID = /^[a-z0-9_]+\.[a-z0-9_]+$/;
const SUNS = ["dawn", "sunrise", "sunset", "dusk"] as const;
const TARGET_KEYS = ["entity_id", "device_id", "area_id", "floor_id", "label_id"];
export const SLOT_KEYS = ["start", "end", "conditions", "color", "label", "end_label", "entities", "anticipation"];

export const isMapping = (value: unknown): value is Mapping =>
  value !== null && typeof value === "object" && !Array.isArray(value) && !(value instanceof Date);

/** Nothing written: no value at all, or no line. */
export const isBlank = (value: unknown): boolean =>
  value === undefined || value === null || value === "" || (isMapping(value) && !Object.keys(value).length);

/** "key: value" lines; with `keys`, no other key. */
export function mapping(value: unknown, path: YamlPath, keys?: readonly string[]): Mapping {
  if (!isMapping(value)) refuse("yaml_mapping", path);
  const out = Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined));
  for (const key of Object.keys(out)) if (keys && !keys.includes(key)) refuse("yaml_unknown_key", [...path, key]);
  return out;
}

export function list(value: unknown, path: YamlPath): unknown[] {
  if (!Array.isArray(value)) refuse("yaml_list", path);
  return value;
}

export function required(found: Mapping, key: string, path: YamlPath): unknown {
  if (found[key] === undefined) refuse("yaml_missing", [...path, key]);
  return found[key];
}

export function text(value: unknown, path: YamlPath): string {
  if (typeof value !== "string") refuse("yaml_quotes", path);
  return value;
}

export function bool(value: unknown, path: YamlPath): boolean {
  if (typeof value !== "boolean") refuse("yaml_bool", path);
  return value;
}

function integer(value: unknown, path: YamlPath, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    refuse("yaml_number", path, { min: String(min), max: String(max) });
  }
  return value;
}

function choice<T extends string>(value: unknown, path: YamlPath, choices: readonly T[]): T {
  if (!choices.includes(value as T)) refuse("yaml_choice", path, { choices: choices.join(", ") });
  return value as T;
}

function clock(value: unknown, path: YamlPath): string {
  if (typeof value !== "string" || !CLOCK.test(value)) refuse("yaml_time", path);
  return value;
}

export function entityId(value: unknown, path: YamlPath): string {
  const found = text(value, path);
  if (!ENTITY_ID.test(found)) refuse("yaml_device_id", path);
  return found;
}

/** A colour that is written but empty is the trap of an unquoted "#..."; the format is a check, not a shape. */
export function colorText(value: unknown, path: YamlPath): string {
  if (value === null) refuse("yaml_color_quotes", path);
  return text(value, path);
}

function readTime(value: unknown, path: YamlPath): TimeSpec {
  if (typeof value === "number") refuse("yaml_time", path);
  if (!isMapping(value)) refuse("yaml_time_shape", path);
  const sun = value.sun !== undefined;
  const found = mapping(value, path, sun ? ["sun", "offset", "earliest", "latest", "random_minutes"] : ["time", "random_minutes"]);
  if (sun) choice(found.sun, [...path, "sun"], SUNS);
  else clock(required(found, "time", path), [...path, "time"]);
  if (found.offset !== undefined) integer(found.offset, [...path, "offset"], -240, 240);
  for (const key of ["earliest", "latest"]) if (found[key] !== undefined) clock(found[key], [...path, key]);
  if (found.random_minutes !== undefined) integer(found.random_minutes, [...path, "random_minutes"], 0, 240);
  return found as TimeSpec;
}

/** Conditions stay raw (Home Assistant checks them); only the values YAML 1.1 silently turns into another type are refused. */
function conditionTraps(value: unknown, path: YamlPath): void {
  const found = mapping(value, path);
  const state = found.state;
  if (found.attribute === undefined && (Array.isArray(state) ? state : [state]).some((s) => typeof s === "boolean")) {
    refuse("yaml_quotes", [...path, "state"]);
  }
  if (found.condition === "time") {
    for (const key of ["after", "before"]) if (typeof found[key] === "number") refuse("yaml_quotes", [...path, key]);
  }
  for (const key of ["conditions", "and", "or", "not"]) {
    const nested = found[key];
    if (Array.isArray(nested)) nested.forEach((item, i) => { if (typeof item !== "string") conditionTraps(item, [...path, key, i]); });
  }
}

export function readConditions(value: unknown, path: YamlPath): HaCondition[] {
  const found = list(value, path);
  found.forEach((item, i) => conditionTraps(item, [...path, i]));
  return found as HaCondition[];
}

export function readAnticipation(value: unknown, path: YamlPath): Anticipation {
  const found = mapping(value, path, ["mode", "minutes"]);
  choice(found.mode, [...path, "mode"], ["automatic", "fixed", "disabled"]);
  if (found.minutes !== undefined) integer(found.minutes, [...path, "minutes"], 0, 1440);
  return found as unknown as Anticipation;
}

/** One schedule. `extra`: keys read by the caller (`id` in a list, `days` for a single schedule). */
export function readSlot(value: unknown, path: YamlPath, extra: readonly string[] = ["id"]): EditedSlot {
  if (isBlank(value)) refuse("yaml_empty", path);
  const found = mapping(value, path, [...SLOT_KEYS, ...extra]);
  const at = (key: string): YamlPath => [...path, key];
  const out: EditedSlot = {
    start: readTime(required(found, "start", path), at("start")),
    label: text(required(found, "label", path), at("label")),
    conditions: found.conditions === undefined ? [] : readConditions(found.conditions, at("conditions")),
  };
  if (found.id !== undefined && extra.includes("id")) out.id = text(found.id, at("id"));
  if (found.end !== undefined) out.end = found.end === null ? null : readTime(found.end, at("end"));
  if (found.color !== undefined) out.color = colorText(found.color, at("color"));
  if (found.end_label !== undefined && found.end_label !== null && found.end_label !== "") out.end_label = text(found.end_label, at("end_label"));
  if (found.entities !== undefined) out.entities = list(found.entities, at("entities")).map((e, i) => text(e, [...at("entities"), i]));
  if (found.anticipation !== undefined) out.anticipation = readAnticipation(found.anticipation, at("anticipation"));
  return out;
}

export const readSlots = (value: unknown, path: YamlPath): EditedSlot[] =>
  value === null || value === undefined ? [] : list(value, path).map((item, i) => readSlot(item, [...path, i]));

export interface EditedHoliday {
  copy?: number;
  day?: EditedSlot[];
  off?: boolean;
}

export interface EditedMode {
  follows?: string;
  /** Seven days, Monday first (a day left out is empty). */
  days: EditedSlot[][];
  holiday?: EditedHoliday;
  /** Neither a day, nor a day off, nor `follows` is written. */
  bare: boolean;
}

function readHoliday(value: unknown, path: YamlPath): EditedHoliday {
  // YAML 1.1 reads the key `off` as the boolean false
  const found = mapping(value, path, ["copy", "day", "off", "false"]);
  if (found.copy === undefined && found.day === undefined) refuse("yaml_holiday", path);
  const out: EditedHoliday = {};
  if (found.copy !== undefined) out.copy = DAY_KEYS.indexOf(choice(found.copy, [...path, "copy"], DAY_KEYS));
  if (found.day !== undefined) out.day = readSlots(found.day, [...path, "day"]);
  const off = found.off ?? found.false;
  if (off !== undefined && bool(off, [...path, "off"])) out.off = true;
  return out;
}

export function modeName(value: unknown, path: YamlPath): string {
  if (typeof value === "boolean") refuse("yaml_mode_quotes", path);
  return text(value, path);
}

export function readMode(value: unknown, path: YamlPath): EditedMode {
  if (value === null || value === undefined || value === "") refuse("yaml_empty", path);
  const found = mapping(value, path, [...DAY_KEYS, "holiday", "follows"]);
  const out: EditedMode = {
    days: DAY_KEYS.map((day) => readSlots(found[day], [...path, day])),
    bare: !Object.keys(found).length,
  };
  if (found.follows !== undefined && found.follows !== null && found.follows !== "") out.follows = modeName(found.follows, [...path, "follows"]);
  if (found.holiday !== undefined && found.holiday !== null) out.holiday = readHoliday(found.holiday, [...path, "holiday"]);
  return out;
}

/** The data of a service: no target, and no value that YAML 1.1 read as another type than the field expects. */
function readData(value: unknown, path: YamlPath, hass: HomeAssistant, service: string): Mapping {
  const found = mapping(value, path);
  const fields = service.includes(".") ? serviceFields(hass, service) : [];
  for (const [key, v] of Object.entries(found)) {
    if (TARGET_KEYS.includes(key)) refuse("yaml_data_target", [...path, key]);
    const selector = fields.find((f) => f.key === key)?.selector;
    if (!selector) continue;
    if (typeof v === "boolean" && !("boolean" in selector)) refuse("yaml_quotes", [...path, key]);
    if (typeof v === "number" && "time" in selector) refuse("yaml_time", [...path, key]);
  }
  return found;
}

export function readAction(value: unknown, path: YamlPath, hass: HomeAssistant): Action {
  const kind = choice(mapping(value, path).kind, [...path, "kind"], ["service", "scene"]);
  if (kind === "scene") {
    const found = mapping(value, path, ["kind", "scene"]);
    if (!entityId(required(found, "scene", path), [...path, "scene"]).startsWith("scene.")) refuse("yaml_device_id", [...path, "scene"]);
    return found as unknown as Action;
  }
  const found = mapping(value, path, ["kind", "service", "target_entity_id", "data", "data_sources"]);
  const service = text(required(found, "service", path), [...path, "service"]);
  if (found.target_entity_id !== undefined && found.target_entity_id !== "") entityId(found.target_entity_id, [...path, "target_entity_id"]);
  if (found.data !== undefined) readData(found.data, [...path, "data"], hass, service);
  if (found.data_sources !== undefined) mapping(found.data_sources, [...path, "data_sources"]);
  return found as unknown as Action;
}

/** One device of a program. Defaults and settings are checked by the caller. */
export function readEntity(value: unknown, path: YamlPath, hass: HomeAssistant): Partial<ProgramEntity> & { entity_id: string } {
  const found = mapping(value, path, ["entity_id", "default_label", "label_overrides", "allowed_services", "restrict_services", "chart_sources"]);
  const at = (key: string): YamlPath => [...path, key];
  entityId(required(found, "entity_id", path), at("entity_id"));
  if (found.default_label !== undefined && found.default_label !== null) text(found.default_label, at("default_label"));
  if (found.label_overrides !== undefined) {
    for (const [id, action] of Object.entries(mapping(found.label_overrides, at("label_overrides")))) readAction(action, [...at("label_overrides"), id], hass);
  }
  if (found.allowed_services !== undefined) {
    list(found.allowed_services, at("allowed_services")).forEach((s, i) => entityId(s, [...at("allowed_services"), i]));
  }
  if (found.restrict_services !== undefined) bool(found.restrict_services, at("restrict_services"));
  if (found.chart_sources !== undefined) list(found.chart_sources, at("chart_sources"));
  return found as unknown as Partial<ProgramEntity> & { entity_id: string };
}
