// "Edit in YAML" (#132, docs/PLAN_YAML_EDIT.md): for the five levels (setting, schedule, day, mode, program), the plain
// object the YAML editor shows, and the way back from the parsed object to the data to save. Hidden fields are kept.
// Pure: no YAML text is parsed here and nothing is saved.

import { slotKey, stable } from "./actions";
import type { SlotGroup } from "./actions";
import { removeDeviceFromSlots } from "./device-edits";
import { allSlots, holidayOwnSlots } from "./holiday";
import { t } from "./i18n";
import { allowedOf, compatible, labelName } from "./labels";
import { friendlyName, newId as defaultNewId } from "./planner";
import { actionProblem } from "./services";
import { applicable, normaliseEntities, specMinutes } from "./slots";
import { checkColor, checkDevices, checkFollows, checkOverlap, checkSlot, langOfHass, timeName } from "./yaml-checks";
import type { SlotEnv } from "./yaml-checks";
import { detachedCopy, matchSlots } from "./yaml-ids";
import type { EditedSlot } from "./yaml-ids";
import {
  SLOT_KEYS, bool, colorText, isBlank, isMapping, list, mapping, modeName, readAction, readAnticipation, readConditions, readEntity,
  readMode, readSlot, readSlots, required, text,
} from "./yaml-read";
import type { EditedMode, Mapping } from "./yaml-read";
import { DAY_KEYS, YamlRefusal, refuse } from "./yaml-refusal";
import type { Refusal, YamlPath } from "./yaml-refusal";
import type { HaCondition, HolidaySetting, HomeAssistant, Label, Profile, Program, ProgramEntity, Slot } from "./types";

export interface YamlContext {
  hass: HomeAssistant;
  labels: Label[];
  newId?: () => string;
  /** false: Home Assistant does not let this user write conditions (administrators only). */
  canEditConditions?: boolean;
}

export interface ProgramContext extends YamlContext {
  /** The stored program the text was opened from. */
  program: Program;
  /**
   * The device of a one-device screen: a new schedule written without `entities` is for it, as one added with the form
   * (decision 6). A stored schedule keeps the meaning of its text: no `entities` line is every device.
   */
  device?: string;
}

/** What a change takes away, to confirm before saving. */
export interface Removals {
  /** Schedules (one per day) that go, apart from those counted with a removed device. */
  schedules: number;
  /** Devices taken out of the program, each with the schedules it alone had (every mode). */
  devices: { entityId: string; schedules: number }[];
  /** Modes that lose their day-off setting. */
  dayOff: string[];
}

export const removesSomething = (r: Removals): boolean => Boolean(r.schedules || r.devices.length || r.dayOff.length);

/** The question asked before a save that takes something away: each loss with its numbers. */
export function removalText(lang: string, removed: Removals, name: (entityId: string) => string): string {
  const counted = (n: number, one: "yaml_gone_one" | "yaml_gone_device_one", many: "yaml_gone_many" | "yaml_gone_device_many",
    params: Record<string, string> = {}) => t(lang, n === 1 ? one : many, { ...params, n: String(n) });
  return [
    ...(removed.schedules ? [counted(removed.schedules, "yaml_gone_one", "yaml_gone_many")] : []),
    ...removed.devices.map((d) => (d.schedules
      ? counted(d.schedules, "yaml_gone_device_one", "yaml_gone_device_many", { name: name(d.entityId) })
      : t(lang, "yaml_gone_device", { name: name(d.entityId) }))),
    ...removed.dayOff.map((mode) => t(lang, "yaml_gone_dayoff", { name: mode })),
    t(lang, "yaml_save_ask"),
  ].join(" ");
}

/**
 * The rule of the server (administrators only): another user may cut, copy, move or delete what carries conditions, so
 * every list saved must be one the program already holds; a new or changed list is refused.
 */
function checkConditionRights(ctx: ProgramContext, slots: Slot[], own?: HaCondition[]): void {
  if (ctx.canEditConditions !== false) return;
  const held = new Set([ctx.program.conditions, ...ctx.program.profiles.flatMap(allSlots).map((s) => s.conditions)].map(stable));
  if ([own, ...slots.map((s) => s.conditions)].some((list) => list?.length && !held.has(stable(list)))) refuse("yaml_cond_admin", []);
}

/** `changed: false`: nothing may be saved. */
export type Converted<T> =
  | { ok: true; changed: false }
  | { ok: true; changed: true; value: T; removed: Removals }
  | { ok: false; error: Refusal };

type Include = (slot: Slot) => boolean;

const NOTHING: Removals = { schedules: 0, devices: [], dayOff: [] };

/** The text as shown is never converted: no check, no new id, no save. */
function convert<T>(shown: unknown, found: unknown, build: () => { value: T; removed?: Removals; same?: boolean }): Converted<T> {
  if (stable(shown) === stable(found)) return { ok: true, changed: false };
  try {
    const { value, removed = NOTHING, same } = build();
    return same ? { ok: true, changed: false } : { ok: true, changed: true, value, removed };
  } catch (err) {
    if (err instanceof YamlRefusal) return { ok: false, error: err.refusal };
    throw err;
  }
}

/** Without the keys whose value is empty (an unquoted "#ff0000" reads as empty, so an empty colour is never shown). */
function without(source: object, hidden: readonly string[], whenNull: readonly string[]): Mapping {
  return Object.fromEntries(Object.entries(source)
    .filter(([key, value]) => value !== undefined && !hidden.includes(key) && !(value === null && whenNull.includes(key)))
    .map(([key, value]) => [key, structuredClone(value)]));
}

/** Puts back the empty values the server wrote and the text does not show. */
function restoreNulls<T extends object>(out: T, origin: object | undefined, keys: readonly string[]): T {
  const record = out as Mapping;
  for (const key of keys) if (origin && (origin as Mapping)[key] === null && record[key] === undefined) record[key] = null;
  return out;
}

/** Schedules of `before` that `after` no longer holds, by id (a stored id may appear twice). */
function missing(before: Slot[], after: Slot[]): Slot[] {
  const left = new Map<string, number>();
  for (const s of after) left.set(s.id, (left.get(s.id) ?? 0) + 1);
  return before.filter((s) => {
    const n = left.get(s.id) ?? 0;
    left.set(s.id, n - 1);
    return n <= 0;
  });
}

/* ------------------------------------------------------------------ lists of schedules */

interface SlotList {
  path: YamlPath;
  /** The stored list, every device. */
  stored: Slot[];
  edited: EditedSlot[];
  include?: Include;
}

const visible = (l: Pick<SlotList, "stored" | "include">): Slot[] => (l.include ? l.stored.filter(l.include) : l.stored);
const hidden = (stored: Slot[], include?: Include): Slot[] => (include ? stored.filter((s) => !include(s)) : []);

/** A new schedule without `entities`, written on one device's screen, is for that device (decision 6). */
function forShownDevice(slot: Slot, origin: Slot | undefined, env: SlotEnv, device?: string): Slot {
  if (origin || !device || slot.entities !== undefined) return slot;
  const entities = normaliseEntities([device], env.program.entities.map((e) => e.entity_id));
  return entities ? { ...slot, entities } : slot;
}

/** Recognises, checks and completes the schedules of every list the text shows; hidden schedules stay. */
function editLists(lists: SlotList[], env: SlotEnv, newId?: () => string, device?: string): Slot[][] {
  const matched = matchSlots(lists.map(visible), lists.map((l) => l.edited), newId);
  return lists.map((l, i) => {
    const shown = matched[i].map(({ slot, origin }, k) => {
      const path = [...l.path, k];
      const filled = forShownDevice(restoreNulls(slot, origin, ["end", "color"]), origin, env, device);
      const ready = checkDevices(filled, path, env, { time: timeName(langOfHass(env.hass), filled.start) });
      checkSlot(ready, origin, path, env);
      return ready;
    });
    const kept = hidden(l.stored, l.include);
    const slots = kept.length
      ? [...kept, ...shown].sort((a, b) => specMinutes(env.hass, a.start) - specMinutes(env.hass, b.start))
      : shown;
    checkOverlap(slots, l.stored, l.path, env.hass);
    return slots;
  });
}

const shownSlot = (slot: Slot): Mapping => ({ id: slot.id, ...without(slot, ["id", "seed"], ["end", "color"]) });
const shownList = (slots: Slot[], include?: Include): Mapping[] => visible({ stored: slots, include }).map(shownSlot);

/* ------------------------------------------------------------------ day */

/** One day (a weekday or the own day of a day off): the list of its schedules, each with its id. */
export const dayToObject = (slots: Slot[], include?: Include): unknown => shownList(slots, include);

export interface DayContext extends ProgramContext {
  /** The stored schedules of that day. */
  slots: Slot[];
  weekday: number | "holiday";
  /** The schedules the screen shows (one device); the others are kept. */
  include?: Include;
}

export function dayFromObject(found: unknown, ctx: DayContext): Converted<Slot[]> {
  return convert(dayToObject(ctx.slots, ctx.include), found, () => {
    if (isBlank(found)) refuse("yaml_empty", []);
    const path: YamlPath = ctx.weekday === "holiday" ? ["holiday", "day"] : [DAY_KEYS[ctx.weekday]];
    const edited = list(found, path).map((item, i) => readSlot(item, [...path, i]));
    const env: SlotEnv = { ...ctx, originProgram: ctx.program };
    const target = { path, stored: ctx.slots, edited, include: ctx.include };
    const [value] = editLists([target], env, ctx.newId, ctx.device);
    checkConditionRights(ctx, value);
    return { value, removed: { ...NOTHING, schedules: missing(ctx.slots, value).length } };
  });
}

/* ------------------------------------------------------------------ mode */

/** One mode: `mon` … `sun` and `holiday`, or `follows`. */
export function modeToObject(profile: Profile, include?: Include): unknown {
  if (profile.follows) return { follows: profile.follows };
  const out: Mapping = Object.fromEntries(DAY_KEYS.map((day, i) => [day, shownList(profile.days[i], include)]));
  const holiday = profile.holiday;
  if (holiday) {
    out.holiday = {
      ...("copy" in holiday ? { copy: DAY_KEYS[holiday.copy] } : {}),
      ...(holiday.day ? { day: shownList(holiday.day, include) } : {}),
      ...(holiday.off ? { off: true } : {}),
    };
  }
  return out;
}

interface ModeEdit {
  profile: Profile;
  read: EditedMode;
  path: YamlPath;
}

/**
 * One device's screen cannot take away what the other devices have in the mode (decision 7): a day off with their own
 * schedules, or their schedules replaced by `follows`. `copy` or `off` keep those schedules, as the day-off form does.
 */
function checkOthersKept({ profile, read, path }: ModeEdit, include?: Include): void {
  if (!include) return;
  const ownOfOthers = hidden(holidayOwnSlots(profile), include).length > 0;
  if (read.follows && !profile.follows && (ownOfOthers || profile.days.some((d) => hidden(d, include).length))) {
    refuse("yaml_others_follows", [...path, "follows"]);
  }
  if (!read.follows && !read.holiday && ownOfOthers) refuse("yaml_others_dayoff", [...path, "holiday"]);
}

/** The modes as edited; the ids are recognised over every list the text shows. */
function editModes(modes: ModeEdit[], env: SlotEnv, newId: (() => string) | undefined, include?: Include, device?: string): Profile[] {
  const lists = modes.flatMap((edit): SlotList[] => {
    const { profile, read, path } = edit;
    if (read.follows && (read.days.some((d) => d.length) || read.holiday)) refuse("yaml_follows_days", [...path, "follows"]);
    checkOthersKept(edit, include);
    return [
      ...DAY_KEYS.map((day, i) => ({ path: [...path, day], stored: profile.days[i], edited: read.days[i], include })),
      { path: [...path, "holiday", "day"], stored: holidayOwnSlots(profile), edited: read.holiday?.day ?? [], include },
    ];
  });
  const done = editLists(lists, env, newId, device);
  return modes.map(({ profile, read }, m) => {
    const days = done.slice(m * 8, m * 8 + 7);
    const own = done[m * 8 + 7];
    const { follows: _follows, holiday: stored, ...rest } = profile;
    const out: Profile = { ...rest, days };
    if (read.follows) out.follows = read.follows;
    if (read.holiday) {
      const { day, ...setting } = read.holiday;
      out.holiday = { ...setting, ...(day !== undefined || own.length ? { day: own } : {}) } as HolidaySetting;
    } else if (stored !== undefined) {
      out.holiday = null; // said explicitly: a save without the key would restore the stored setting
    }
    return out;
  });
}

/** `follows` removed without writing any day: the mode gets a copy of the schedules and day off of its source. */
function detach(results: Profile[], modes: ModeEdit[], others: Profile[], newId?: () => string): Profile[] {
  return results.map((result, i) => {
    const { profile, read } = modes[i];
    if (!profile.follows || !read.bare) return result;
    const source = [...results, ...others].find((p) => p.name === profile.follows);
    if (!source) return result;
    const own = holidayOwnSlots(source);
    const copied = detachedCopy([...source.days, own], newId);
    const out: Profile = { ...result, days: copied.slice(0, 7) };
    if (source.holiday) out.holiday = { ...source.holiday, ...(source.holiday.day ? { day: copied[7] } : {}) };
    return out;
  });
}

const losesDayOff = (before: Profile, after: Profile): boolean => Boolean(before.holiday) && !after.holiday;

export function modeFromObject(found: unknown, ctx: ProgramContext, profile: Profile, include?: Include): Converted<Profile> {
  return convert(modeToObject(profile, include), found, () => {
    const emptied = isMapping(found) && !Object.keys(found).length;
    if (isBlank(found) && !(emptied && profile.follows)) refuse("yaml_empty", []);
    const edit: ModeEdit = { profile, read: readMode(found, []), path: [] };
    const env: SlotEnv = { ...ctx, originProgram: ctx.program };
    const others = ctx.program.profiles.filter((p) => p.name !== profile.name);
    const [value] = detach(editModes([edit], env, ctx.newId, include, ctx.device), [edit], others, ctx.newId);
    checkFollows([value, ...others], (name) => (name === value.name ? ["follows"] : [name, "follows"]), value.name);
    checkConditionRights(ctx, allSlots(value));
    return {
      value,
      removed: { ...NOTHING, schedules: missing(allSlots(profile), allSlots(value)).length, dayOff: losesDayOff(profile, value) ? [profile.name] : [] },
    };
  });
}

/* ------------------------------------------------------------------ program */

const PROGRAM_KEYS = ["name", "icon", "area", "reapply", "anticipation", "conditions", "entities", "modes"];
const NAME_MAX = 60;

/** A program: its general fields, its devices and its modes by name. */
export function programToObject(program: Program): unknown {
  const source = program as unknown as Mapping;
  const out: Mapping = {};
  for (const key of PROGRAM_KEYS) {
    if (key !== "modes" && source[key] !== undefined && source[key] !== null) out[key] = structuredClone(source[key]);
  }
  out.modes = Object.fromEntries(program.profiles.map((p) => [p.name, modeToObject(p)]));
  return out;
}

function readName(found: Mapping, max: number, blank: "err_name" | "lb_err_name"): string {
  const name = text(required(found, "name", []), ["name"]).trim();
  if (!name) refuse(blank, ["name"]);
  if (name.length > max) refuse("yaml_too_long", ["name"], { max: String(max) });
  return name;
}

function editDevices(value: unknown, ctx: YamlContext, origin: Program): ProgramEntity[] {
  const items = list(value, ["entities"]);
  if (!items.length) refuse("err_no_entity", ["entities"]);
  const seen = new Set<string>();
  return items.map((item, i) => {
    const read = readEntity(item, ["entities", i], ctx.hass);
    if (seen.has(read.entity_id)) refuse("yaml_device_twice", ["entities", i, "entity_id"], { name: read.entity_id });
    seen.add(read.entity_id);
    const was = origin.entities.find((e) => e.entity_id === read.entity_id);
    const out = { default_label: null, label_overrides: {}, ...(was ? {} : { allowed_services: [], restrict_services: true }), ...read };
    // a deleted line never widens what a restricted device may receive (`restrict_services: false` says it)
    if (was?.restrict_services && read.restrict_services === undefined) out.restrict_services = true;
    return out as ProgramEntity;
  });
}

/** The settings named by the devices exist, and a new value for a device is one that device offers. */
function checkDeviceSettings(program: Program, origin: Program, ctx: YamlContext): void {
  program.entities.forEach((entity, i) => {
    const path: YamlPath = ["entities", i];
    const known = (id: string, at: YamlPath): Label => ctx.labels.find((l) => l.id === id) ?? refuse("yaml_unknown_setting", at, { name: id });
    if (entity.default_label !== null) known(entity.default_label, [...path, "default_label"]);
    const was = origin.entities.find((e) => e.entity_id === entity.entity_id);
    for (const [id, action] of Object.entries(entity.label_overrides)) {
      const at = [...path, "label_overrides", id];
      const label = known(id, at);
      if (stable(was?.label_overrides?.[id]) === stable(action)) continue;
      if (!compatible(ctx.hass, entity.entity_id, action, allowedOf(program, entity.entity_id))) {
        refuse("yaml_service_device", at, { name: labelName(ctx.hass, label), device: friendlyName(ctx.hass, entity.entity_id) });
      }
    }
  });
}

/** Removed devices leave every schedule list of every mode, as the program editor and the server do (D5). */
function pruneDevices(program: Program, removed: ProgramEntity[]): Program {
  let wide: Program = { ...program, entities: [...program.entities, ...removed] };
  for (const gone of removed) {
    wide = { ...removeDeviceFromSlots(wide, gone.entity_id), entities: wide.entities.filter((e) => e.entity_id !== gone.entity_id) };
  }
  return { ...wide, entities: program.entities };
}

/**
 * What `value` no longer holds of `origin`, as it really goes: a removed device is counted with the schedules that
 * disappear and ran for it alone; every other schedule that disappears is counted apart.
 */
export function programRemovals(origin: Program, value: Program): Removals {
  const devices = origin.entities.map((e) => e.entity_id);
  const slots = (p: Program) => p.profiles.flatMap(allSlots);
  let lost = missing(slots(origin), slots(value));
  const gone = devices.filter((id) => !value.entities.some((e) => e.entity_id === id)).map((entityId) => {
    const own = lost.filter((s) => { const targets = applicable(s, devices); return targets.length === 1 && targets[0] === entityId; });
    lost = lost.filter((s) => !own.includes(s));
    return { entityId, schedules: own.length };
  });
  return {
    schedules: lost.length,
    devices: gone,
    dayOff: origin.profiles.filter((p) => { const now = value.profiles.find((x) => x.id === p.id); return now && losesDayOff(p, now); }).map((p) => p.name),
  };
}

export interface ProgramTextContext extends YamlContext {
  /** Defaults of a new program (`data.defaults`): used when the `reapply` line is deleted. */
  defaults?: { reapply: boolean };
}

/**
 * The program keeps everything the text does not show (id, revision as opened, creation date, rank, pause) and the
 * order of its modes: without a selector the first one runs.
 */
export function programFromObject(found: unknown, ctx: ProgramTextContext, origin: Program): Converted<Program> {
  return convert(programToObject(origin), found, () => {
    if (isBlank(found)) refuse("yaml_empty", []);
    const read = mapping(found, [], PROGRAM_KEYS);
    const { icon: _icon, area: _area, anticipation: _anticipation, ...kept } = origin;
    const draft: Program = {
      ...kept,
      name: readName(read, NAME_MAX, "err_name"),
      reapply: read.reapply === undefined ? ctx.defaults?.reapply ?? true : bool(read.reapply, ["reapply"]),
      conditions: read.conditions === undefined ? [] : readConditions(read.conditions, ["conditions"]),
      entities: editDevices(required(read, "entities", []), ctx, origin),
    };
    for (const key of ["icon", "area"] as const) {
      if (read[key] !== undefined && read[key] !== null) draft[key] = text(read[key], [key]);
    }
    if (read.anticipation !== undefined) draft.anticipation = readAnticipation(read.anticipation, ["anticipation"]);
    restoreNulls(draft, origin, ["icon", "area"]);
    checkDeviceSettings(draft, origin, ctx);

    const modes = mapping(required(read, "modes", []), ["modes"]);
    for (const name of Object.keys(modes)) {
      if (origin.profiles.some((p) => p.name === name)) continue;
      refuse(name === "true" || name === "false" ? "yaml_mode_quotes" : "yaml_mode_unknown", ["modes", name]);
    }
    const edits = origin.profiles.map((profile): ModeEdit => {
      const path = ["modes", profile.name];
      if (!(profile.name in modes)) refuse("yaml_mode_missing", path);
      const written = readMode(modes[profile.name], path);
      if (written.bare && !profile.follows) refuse("yaml_empty", path);
      return { profile, read: written, path };
    });
    const env: SlotEnv = { hass: ctx.hass, labels: ctx.labels, program: draft, originProgram: origin };
    const profiles = detach(editModes(edits, env, ctx.newId), edits, [], ctx.newId);
    checkFollows(profiles, (name) => ["modes", name, "follows"]);
    const removed = origin.entities.filter((e) => !draft.entities.some((d) => d.entity_id === e.entity_id));
    const value = pruneDevices({ ...draft, profiles }, removed);
    checkConditionRights({ ...ctx, program: origin }, value.profiles.flatMap(allSlots), value.conditions);
    return { value, removed: programRemovals(origin, value), same: stable(value) === stable(origin) };
  });
}

/* ------------------------------------------------------------------ one schedule */

export interface ScheduleOrigin {
  /** The row as the schedule form opened it. */
  group: SlotGroup;
  /** The mode that holds it (the seed of each day is read there). */
  profile: Profile;
}

export interface ScheduleOptions {
  /** The own day of a day off: no `days` line. */
  noDays?: boolean;
  /** The change is for the device of the screen only: its device list cannot change. */
  thisDevice?: boolean;
}

export interface ScheduleDraft {
  /** The draft of the schedule form. */
  group: SlotGroup;
  /** Random-delay seed of each slot id of the draft (undefined: none), to apply after writing it (`withDaySeeds`). */
  seeds: Record<string, string | undefined>;
}

/** One schedule: its days by name and its content; no id, no seed. */
export function scheduleToObject(group: SlotGroup, options: ScheduleOptions = {}): unknown {
  const content = without(group.slot, ["id", "seed"], ["end", "color"]);
  return options.noDays ? content : { days: [...group.days].sort((a, b) => a - b).map((d) => DAY_KEYS[d]), ...content };
}

function readDays(value: unknown): number[] {
  const days = list(value, ["days"]).map((name, i) => {
    const day = (DAY_KEYS as readonly unknown[]).indexOf(name);
    if (day < 0) refuse("yaml_unknown_day", ["days", i], { name: String(name) });
    return day;
  });
  if (!days.length) refuse("err_days", ["days"]);
  return [...new Set(days)].sort((a, b) => a - b);
}

export function scheduleFromObject(found: unknown, ctx: ProgramContext, origin: ScheduleOrigin,
  options: ScheduleOptions = {}): Converted<ScheduleDraft> {
  return convert(scheduleToObject(origin.group, options), found, () => {
    if (isBlank(found)) refuse("yaml_empty", []);
    const read = mapping(found, [], options.noDays ? SLOT_KEYS : [...SLOT_KEYS, "days"]);
    const days = options.noDays ? origin.group.days : readDays(required(read, "days", []));
    const { days: _days, ...content } = read;
    const was = origin.group.slot;
    const slot: Slot = { ...readSlot(content, [], []), id: was.id, ...(was.seed === undefined ? {} : { seed: was.seed }) };
    // an edit for one device only changes the fields it carries: a deleted colour is sent as empty, not left out
    if (slot.color === undefined && was.color !== undefined) slot.color = null;
    restoreNulls(slot, was, ["end"]);
    if (options.thisDevice && stable(slot.entities) !== stable(was.entities)) refuse("yaml_this_device", ["entities"]);
    const env: SlotEnv = { ...ctx, originProgram: ctx.program };
    const ready = checkDevices(slot, [], env, {});
    checkSlot(ready, was, [], env);
    checkConditionRights(ctx, [ready]);
    const newId = ctx.newId ?? defaultNewId;
    const stored = allSlots(origin.profile);
    const ids: Record<number, string> = {};
    const seeds: Record<string, string | undefined> = {};
    for (const day of days) {
      const id = origin.group.ids[day];
      ids[day] = id ?? newId();
      seeds[ids[day]] = id === undefined ? undefined : stored.find((s) => s.id === id)?.seed;
    }
    const group: SlotGroup = { ...origin.group, slot: ready, days, ids };
    return {
      value: { group, seeds },
      removed: { ...NOTHING, schedules: origin.group.days.filter((d) => !days.includes(d)).length },
      same: slotKey(ready) === slotKey(was) && stable(days) === stable([...origin.group.days].sort((a, b) => a - b)),
    };
  });
}

/** Writing a row copies one slot to each of its days: puts each day's own seed back (a day added has none). */
export function withDaySeeds(profile: Profile, seeds: ScheduleDraft["seeds"]): Profile {
  const apply = (slot: Slot): Slot => {
    if (!(slot.id in seeds)) return slot;
    const { seed: _seed, ...rest } = slot;
    const seed = seeds[slot.id];
    return seed === undefined ? rest : { ...rest, seed };
  };
  const holiday = profile.holiday?.day ? { ...profile.holiday, day: profile.holiday.day.map(apply) } : profile.holiday;
  return { ...profile, days: profile.days.map((d) => d.map(apply)), ...(holiday === undefined ? {} : { holiday }) };
}

/* ------------------------------------------------------------------ setting */

const SETTING_NAME_MAX = 30;

/** A setting: everything but its id. */
export const settingToObject = (label: Label): unknown => without(label, ["id"], []);

export interface SettingContext extends YamlContext {
  /** The program and devices of the screen the setting is edited from, when there is one. */
  program?: Program;
  entityIds?: string[];
}

export function settingFromObject(found: unknown, ctx: SettingContext, origin: Label): Converted<Label> {
  return convert(settingToObject(origin), found, () => {
    if (isBlank(found)) refuse("yaml_empty", []);
    const read = mapping(found, [], ["name", "color", "action", "show_value"]);
    const name = readName(read, SETTING_NAME_MAX, "lb_err_name");
    const color = colorText(required(read, "color", []), ["color"]);
    checkColor(color, ["color"]);
    const action = readAction(required(read, "action", []), ["action"], ctx.hass);
    const ids = ctx.entityIds ?? [];
    const problem = actionProblem(ctx.hass, action, ids[0]);
    if (problem) refuse(problem, ["action"]);
    if (ids.length && stable(action) !== stable(origin.action)
      && !ids.some((eid) => compatible(ctx.hass, eid, action, allowedOf(ctx.program, eid)))) {
      refuse("yaml_service_device", ["action"], { name, device: friendlyName(ctx.hass, ids[0]) });
    }
    const { show_value: _shown, ...kept } = origin;
    const value: Label = { ...kept, name, color, action };
    if (read.show_value !== undefined) value.show_value = bool(read.show_value, ["show_value"]);
    return { value, same: stable(value) === stable(origin) };
  });
}
