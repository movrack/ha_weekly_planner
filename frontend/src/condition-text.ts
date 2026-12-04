// One short plain sentence per Home Assistant automation condition (#62 T17).
// Our own sentences: Home Assistant's describeCondition is not reachable from a custom card (see PLAN T17 spike).
import { t } from "./i18n";

/** Minimal shape of a stored condition: only what the sentences read. */
export interface ConditionInput {
  condition?: unknown;
  [key: string]: unknown;
}

/** Minimal Home Assistant object: entity names come from `states`. */
export interface ConditionHass {
  states: Record<string, { attributes: Record<string, unknown> }>;
  /** Home Assistant's own state translation ("on" -> "Activé" by device class); absent in old versions and in tests. */
  formatEntityState?: (stateObj: any, state?: string) => string;
}

type Key = Parameters<typeof t>[1];

const asList = (value: unknown): unknown[] => (value === undefined || value === null ? [] : Array.isArray(value) ? value : [value]);

function entityName(hass: ConditionHass, id: string): string {
  const name = hass.states?.[id]?.attributes?.friendly_name;
  return typeof name === "string" && name ? name : id;
}

function names(hass: ConditionHass, value: unknown): string {
  return asList(value).map((id) => entityName(hass, String(id))).join(", ");
}

/** A value that may be an entity id (input_number.x) or a plain value. */
function valueOrEntity(hass: ConditionHass, value: unknown): string {
  const text = String(value);
  return /^[a-z_]+\.[a-z0-9_]+$/.test(text) ? entityName(hass, text) : text;
}

function seconds(value: unknown): number | null {
  if (typeof value === "number") return value;
  if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    return Number(o.days ?? 0) * 86400 + Number(o.hours ?? 0) * 3600 + Number(o.minutes ?? 0) * 60 + Number(o.seconds ?? 0);
  }
  if (typeof value === "string") {
    const m = /^(-?)(\d+):(\d+)(?::(\d+))?$/.exec(value.trim());
    if (m) return (m[1] ? -1 : 1) * (Number(m[2]) * 3600 + Number(m[3]) * 60 + Number(m[4] ?? 0));
  }
  return null;
}

/** 300 -> "5 min", 5400 -> "1 h 30 min", 45 -> "45 s". */
function duration(total: number): string {
  const s = Math.abs(Math.round(total));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const parts = [h ? `${h} h` : "", m ? `${m} min` : "", r ? `${r} s` : ""].filter(Boolean);
  return parts.length ? parts.join(" ") : "0 s";
}

function clock(hass: ConditionHass, value: unknown): string {
  const text = String(value);
  const m = /^(\d{1,2}:\d{2}):00$/.exec(text);
  return m ? m[1] : valueOrEntity(hass, text);
}

function weekdays(lang: string, value: unknown): string {
  const order = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
  return asList(value)
    .map((d) => order.indexOf(String(d)))
    .filter((i) => i >= 0)
    .map((i) => new Date(Date.UTC(2026, 0, 5 + i)).toLocaleDateString(lang, { weekday: "long", timeZone: "UTC" }))
    .join(", ");
}

/** Our own sentence words continue a sentence in lower case. */
const lower = (text: string, on: boolean): string => (on ? text.charAt(0).toLowerCase() + text.slice(1) : text);

function withFor(lang: string, text: string, cond: ConditionInput): string {
  const secs = cond.for === undefined ? null : seconds(cond.for);
  return secs ? t(lang, "cond_for", { text, d: duration(secs) }) : text;
}

/** A state value as the user reads it in Home Assistant (device class aware); the raw value when it cannot be translated. */
function stateLabel(hass: ConditionHass, entity: unknown, value: unknown): string {
  const raw = String(value);
  const stateObj = hass.states?.[String(asList(entity)[0])];
  if (!stateObj || typeof hass.formatEntityState !== "function") return raw;
  try {
    const out = hass.formatEntityState(stateObj, raw);
    return typeof out === "string" && out ? out : raw;
  } catch { return raw; }
}

function stateText(cond: ConditionInput, hass: ConditionHass, lang: string): string {
  if (!asList(cond.entity_id).length || !asList(cond.state).length) return t(lang, "cond_incomplete");
  const attr = typeof cond.attribute === "string" && cond.attribute ? cond.attribute : "";
  const states = asList(cond.state).map((v) => (attr ? String(v) : stateLabel(hass, cond.entity_id, v))).join(` ${t(lang, "cond_or_word")} `);
  const name = names(hass, cond.entity_id);
  const text = attr ? t(lang, "cond_state_attr", { attr, name, state: states }) : t(lang, "cond_state", { name, state: states });
  return withFor(lang, text, cond);
}

function numericText(cond: ConditionInput, hass: ConditionHass, lang: string): string {
  const name = names(hass, cond.entity_id);
  const hasA = cond.above !== undefined && cond.above !== null, hasB = cond.below !== undefined && cond.below !== null;
  if (!hasA && !hasB) return t(lang, "cond_advanced");
  const a = hasA ? valueOrEntity(hass, cond.above) : "", b = hasB ? valueOrEntity(hass, cond.below) : "";
  const text = hasA && hasB ? t(lang, "cond_between", { name, a, b }) : hasA ? t(lang, "cond_above", { name, v: a }) : t(lang, "cond_below", { name, v: b });
  return withFor(lang, text, cond);
}

function timeText(cond: ConditionInput, hass: ConditionHass, lang: string): string {
  const hasA = cond.after !== undefined && cond.after !== null, hasB = cond.before !== undefined && cond.before !== null;
  const days = cond.weekday === undefined ? "" : weekdays(lang, cond.weekday);
  const parts: string[] = [];
  if (hasA && hasB) parts.push(t(lang, "cond_time_between", { a: clock(hass, cond.after), b: clock(hass, cond.before) }));
  else if (hasA) parts.push(t(lang, "cond_time_after", { t: clock(hass, cond.after) }));
  else if (hasB) parts.push(t(lang, "cond_time_before", { t: clock(hass, cond.before) }));
  if (days) parts.push(lower(t(lang, "cond_weekdays", { days }), parts.length > 0));
  return parts.length ? parts.join(", ") : t(lang, "cond_advanced");
}

function sunText(cond: ConditionInput, lang: string): string {
  const one = (which: "after" | "before"): string | null => {
    const sun = cond[which];
    if (sun !== "sunrise" && sun !== "sunset") return null;
    const text = t(lang, which === "after" ? "cond_sun_after" : "cond_sun_before", { sun: t(lang, sun === "sunrise" ? "cond_sunrise" : "cond_sunset") });
    const off = seconds(cond[`${which}_offset`]);
    return off ? t(lang, "cond_sun_offset", { text, offset: `${off > 0 ? "+" : "−"}${duration(off)}` }) : text;
  };
  const parts = [one("after"), one("before")].filter((p): p is string => p !== null).map((p, i) => lower(p, i > 0));
  return parts.length ? parts.join(` ${t(lang, "cond_and_word")} `) : t(lang, "cond_advanced");
}

function zoneText(cond: ConditionInput, hass: ConditionHass, lang: string): string {
  return t(lang, "cond_zone", { name: names(hass, cond.entity_id), zone: names(hass, cond.zone) });
}

function groupText(cond: ConditionInput, hass: ConditionHass, lang: string): string {
  const kind = cond.condition as string;
  const subs = asList(cond.conditions);
  if (!subs.length) return t(lang, "cond_advanced");
  const word = t(lang, kind === "and" ? "cond_and_word" : "cond_or_word");
  const wrap = (sub: unknown): string => {
    const text = describeCondition(sub, hass, lang);
    return subs.length > 1 ? `(${text})` : text;
  };
  const joined = subs.map(wrap).join(` ${kind === "not" ? t(lang, "cond_or_word") : word} `);
  return kind === "not" ? t(lang, "cond_not", { x: joined }) : joined;
}

/** A custom template reads as its first ~30 characters, so that several of them can be told apart. */
function templateText(cond: ConditionInput, lang: string): string {
  const raw = typeof cond.value_template === "string" ? cond.value_template.replace(/\s+/g, " ").trim() : "";
  if (!raw) return t(lang, "cond_advanced");
  return t(lang, "cond_template", { x: raw.length > 30 ? `${raw.slice(0, 30).trimEnd()}…` : raw });
}

/** One short sentence for a stored condition; unknown kinds read "Custom condition". */
export function describeCondition(cond: unknown, hass: ConditionHass, lang: string): string {
  if (!cond || typeof cond !== "object" || Array.isArray(cond)) return t(lang, "cond_advanced");
  const c = cond as ConditionInput;
  switch (c.condition) {
    case "state": return stateText(c, hass, lang);
    case "numeric_state": return numericText(c, hass, lang);
    case "time": return timeText(c, hass, lang);
    case "sun": return sunText(c, lang);
    case "zone": return zoneText(c, hass, lang);
    case "and": case "or": case "not": return groupText(c, hass, lang);
    case "device": return t(lang, "cond_device");
    case "template": return templateText(c, lang);
    default: return t(lang, "cond_advanced");
  }
}
