// "Edit in YAML" (#132): the checks that today only the forms do (the server does not make all of them), through the same
// functions as the forms. They apply to what the edit changes: something already stored wrong never blocks another change. Pure.

import { slotKey, specText, stable } from "./actions";
import { appliedAction, labelName } from "./labels";
import { friendlyName } from "./planner";
import { applies, findOverlap, normaliseEntities, sameTimes, sunBoundsInvalid } from "./slots";
import { refuse } from "./yaml-refusal";
import type { YamlPath } from "./yaml-refusal";
import type { HomeAssistant, Label, Program, Slot, TimeSpec } from "./types";

const COLOR = /^#[0-9a-fA-F]{6}$/;

export interface SlotEnv {
  hass: HomeAssistant;
  labels: Label[];
  /** The program as it will be (its devices). */
  program: Program;
  /** The program as stored. */
  originProgram: Program;
}

export const langOfHass = (hass: HomeAssistant): string => hass.locale?.language ?? hass.language ?? "en";

/** "6:30 am", "Sunset": how a message names a schedule. */
export const timeName = (lang: string, spec: TimeSpec): string =>
  specText(lang, { ...spec, random_minutes: 0 }).replace(/ /g, " ");

export function checkColor(color: string | null | undefined, path: YamlPath, params: Record<string, string> = {}): void {
  if (color !== null && color !== undefined && !COLOR.test(color)) refuse("yaml_color", path, params);
}

/** The device list of a schedule: not empty, no duplicate, only known devices; naming every device means no list. */
export function checkDevices(slot: Slot, path: YamlPath, env: SlotEnv, params: Record<string, string>): Slot {
  const targets = slot.entities;
  if (targets === undefined) return slot;
  const at = [...path, "entities"];
  if (!targets.length) refuse("err_slot_entities", at, params);
  const devices = env.program.entities.map((e) => e.entity_id);
  // a device the edit removes from the program may still be listed: it is taken out afterwards, as in the program editor
  const known = new Set([...devices, ...env.originProgram.entities.map((e) => e.entity_id)]);
  targets.forEach((eid, i) => {
    if (targets.indexOf(eid) !== i) refuse("yaml_device_twice", [...at, i], { ...params, name: eid });
    if (!known.has(eid)) refuse("err_slot_unknown", [...at, i], params);
  });
  if (targets.some((eid) => !devices.includes(eid)) || normaliseEntities(targets, devices) !== undefined) return slot;
  const { entities: _all, ...rest } = slot;
  return rest;
}

/**
 * A setting must act on the devices of the schedule: on each device of its list, and without list on one device at
 * least. A device that could not take it before the edit either is left alone.
 */
function checkService(slot: Slot, origin: Slot | undefined, field: "label" | "end_label", label: Label, path: YamlPath,
  env: SlotEnv, params: Record<string, string>): void {
  const devices = env.program.entities.map((e) => e.entity_id);
  const targets = devices.filter((eid) => applies(slot, eid));
  const fails = targets.filter((eid) => !appliedAction(env.hass, env.program, eid, label));
  const already = (eid: string): boolean => Boolean(origin && origin[field] === label.id && applies(origin, eid)
    && env.originProgram.entities.some((e) => e.entity_id === eid) && !appliedAction(env.hass, env.originProgram, eid, label));
  const broken = fails.filter((eid) => !already(eid));
  if (broken.length && (slot.entities !== undefined || fails.length === targets.length)) {
    refuse("yaml_service_device", [...path, field], { ...params, name: labelName(env.hass, label), device: friendlyName(env.hass, broken[0]) });
  }
}

/** Every check of one schedule; `origin` is the stored schedule it comes from (absent: new). */
export function checkSlot(slot: Slot, origin: Slot | undefined, path: YamlPath, env: SlotEnv): void {
  const params = { time: timeName(langOfHass(env.hass), slot.start) };
  const changed = !origin || slotKey(origin) !== slotKey(slot);
  if (slot.end_label && !slot.end) refuse("yaml_end_needed", [...path, "end_label"], params);
  if (changed) {
    for (const key of ["start", "end"] as const) {
      if (sunBoundsInvalid(slot[key])) refuse("yaml_sun_bounds", [...path, key], params);
    }
    if (sameTimes(slot)) refuse("w_err_same", [...path, "end"], params);
    checkColor(slot.color, [...path, "color"], params);
  }
  for (const field of ["label", "end_label"] as const) {
    const id = slot[field];
    if (id === undefined || id === null) continue;
    const label = env.labels.find((l) => l.id === id);
    if (!label) refuse("yaml_unknown_setting", [...path, field], { ...params, name: id });
    checkService(slot, origin, field, label, path, env, params);
  }
}

/** Two fixed-time schedules of a changed day may not overlap on a common device (the check of the schedule form). */
export function checkOverlap(slots: Slot[], before: Slot[], path: YamlPath, hass: HomeAssistant): void {
  if (stable(slots) === stable(before)) return;
  const pair = findOverlap(slots);
  if (!pair) return;
  const lang = langOfHass(hass);
  refuse("yaml_overlap", path, { a: timeName(lang, pair[0].start), b: timeName(lang, pair[1].start) });
}

export interface Follower { name: string; follows?: string }

/** The rules of `follows` (docs/adr/0002), as the server: an existing other mode, no chain. `first` is reported first. */
export function checkFollows(modes: Follower[], pathOf: (name: string) => YamlPath, first?: string): void {
  const sources = new Set(modes.map((m) => m.follows).filter(Boolean));
  const ordered = [...modes].sort((a, b) => Number(b.name === first) - Number(a.name === first));
  for (const mode of ordered) {
    if (!mode.follows) continue;
    const source = modes.find((m) => m.name === mode.follows);
    if (!source) refuse("yaml_follows_unknown", pathOf(mode.name), { name: mode.follows });
    if (source.name === mode.name || source.follows || sources.has(mode.name)) refuse("yaml_follows_chain", pathOf(mode.name));
  }
}
