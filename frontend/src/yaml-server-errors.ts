// "Edit in YAML" (#132): a save the server refused, as a refusal that names the day, the schedule (by its time) and the
// field instead of "could not save". Condition errors already arrive translated (`conditionError`). Pure.

import { allSlots } from "./holiday";
import { labelName } from "./labels";
import { timeName } from "./yaml-checks";
import { DAY_KEYS } from "./yaml-refusal";
import type { Refusal, RefusalKey, YamlPath } from "./yaml-refusal";
import type { HomeAssistant, Label, Program, Slot } from "./types";

export interface ServerContext {
  lang: string;
  /** The program as it was sent (absent: a setting save). */
  program?: Program;
  labels: Label[];
  /** Friendly name of a device. */
  name: (entityId: string) => string;
}

/** The path of a schema error, written `data['a'][0]` or `at 'a[0]'` by the server's validator. */
function schemaPath(message: string): YamlPath {
  const found = /@ data(\[.*\])/.exec(message)?.[1] ?? / at '([^']+)'/.exec(message)?.[1];
  if (!found) return [];
  return [...found.matchAll(/\['([^']*)'\]|\[(\d+)\]|([A-Za-z_][\w]*)/g)].map((m) => (m[2] !== undefined ? Number(m[2]) : m[1] ?? m[3]));
}

/** `profiles[i].days[d][k]` becomes the mode, the day and the position of the YAML, with the time of that schedule. */
function place(path: YamlPath, ctx: ServerContext): { path: YamlPath; time?: string } {
  const [root, m, area, d, k, ...rest] = path;
  const profile = root === "profiles" && typeof m === "number" ? ctx.program?.profiles[m] : undefined;
  if (!profile) return { path };
  if (area === "days" && typeof d === "number") {
    const slot = typeof k === "number" ? profile.days[d]?.[k] : undefined;
    return {
      path: ["modes", profile.name, DAY_KEYS[d], ...(k === undefined ? [] : [k]), ...rest],
      ...(slot ? { time: timeName(ctx.lang, slot.start) } : {}),
    };
  }
  if (area === "holiday" && d === "day") {
    const slot = typeof k === "number" ? profile.holiday?.day?.[k] : undefined;
    return { path: ["modes", profile.name, ...path.slice(2)], ...(slot ? { time: timeName(ctx.lang, slot.start) } : {}) };
  }
  return { path: ["modes", profile.name, ...path.slice(2)] };
}

/** The first schedule of the sent program that matches: where it is and when it starts. */
function findSlot(ctx: ServerContext, match: (slot: Slot) => boolean): { path: YamlPath; slot: Slot } | undefined {
  for (const profile of ctx.program?.profiles ?? []) {
    if (!allSlots(profile).some(match)) continue;
    for (const [d, slots] of profile.days.entries()) {
      const k = slots.findIndex(match);
      if (k >= 0) return { path: ["modes", profile.name, DAY_KEYS[d], k], slot: slots[k] };
    }
    const own = profile.holiday?.day ?? [];
    const k = own.findIndex(match);
    return { path: ["modes", profile.name, "holiday", "day", k], slot: own[k] };
  }
  return undefined;
}

function atSlot(key: RefusalKey, ctx: ServerContext, match: (slot: Slot) => boolean, field: (slot: Slot) => string,
  params: Record<string, string> = {}): Refusal {
  const found = findSlot(ctx, match);
  return found
    ? { key, params: { ...params, time: timeName(ctx.lang, found.slot.start) }, path: [...found.path, field(found.slot)] }
    : { key, params, path: [] };
}

const SLOT_CODES: Record<string, [RefusalKey, string]> = {
  end_label_without_end: ["yaml_end_needed", "end_label"],
  empty_slot_entities: ["err_slot_entities", "entities"],
  duplicate_slot_entity: ["err_slot_duplicate", "entities"],
  unknown_slot_entity: ["err_slot_unknown", "entities"],
};

const PLAIN_CODES: Record<string, RefusalKey> = {
  random_window_too_short: "random_too_short",
  earliest_after_latest: "yaml_sun_bounds",
  duplicate_profile_name: "err_profile_name",
  overlapping_slots: "w_err_overlap",
};

/** The refusal of a server message, or null when it is about something else (shown by the existing messages). */
export function serverRefusal(message: string, ctx: ServerContext): Refusal | null {
  if (/condition/i.test(message)) return null;
  const path = schemaPath(message);
  const [code, first = "", second = ""] = message.split(/ @ | at '/)[0].split(":").map((s) => s.trim());
  if (code === "unknown_label") {
    const label = ctx.labels.find((l) => l.id === first);
    const name = label ? labelName({} as HomeAssistant, { name: label.name }) : first;
    return atSlot("yaml_unknown_setting", ctx, (s) => s.label === first || s.end_label === first,
      (s) => (s.label === first ? "label" : "end_label"), { name });
  }
  if (code in SLOT_CODES) {
    const [key, field] = SLOT_CODES[code];
    return atSlot(key, ctx, (s) => s.id === first, () => field);
  }
  if (code === "overlapping_slots" && first) return { key: "err_overlap_device", params: { name: ctx.name(first) }, path: [] };
  if (code === "service_not_for_entity") return { key: "yaml_service_device", params: { name: first, device: ctx.name(second) }, path: [] };
  if (code === "unknown_service") return { key: "yaml_unknown_service", params: { name: first }, path: [] };
  const known = Object.keys(PLAIN_CODES).find((k) => message.includes(k));
  if (!known && !path.length) return null;
  const placed = place(path, ctx);
  const name = [...placed.path].reverse().find((p): p is string => typeof p === "string");
  return {
    key: known ? PLAIN_CODES[known] : "yaml_refused",
    params: { ...(known || name === undefined ? {} : { name }), ...(placed.time ? { time: placed.time } : {}) },
    path: placed.path,
  };
}
