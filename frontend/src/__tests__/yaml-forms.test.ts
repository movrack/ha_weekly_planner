// "Edit in YAML" (#132): data -> object shown -> data, for the five levels.
import { describe, expect, it } from "vitest";
import { groupSlots } from "../actions";
import { removalText, removesSomething, dayFromObject, dayToObject, modeFromObject, modeToObject, programFromObject, programToObject,
  scheduleFromObject, scheduleToObject, settingFromObject, settingToObject, withDaySeeds } from "../yaml-forms";
import type { ScheduleOrigin } from "../yaml-forms";
import { t } from "../i18n";
import type { Label, Profile, Program, Slot } from "../types";
import { at } from "./helpers/edits";
import { accepted, context, formats, labels, refused, slot, small, stored } from "./helpers/yaml";

const card = (): any => structuredClone(formats.card);
const home = (): Profile => stored().profiles[0];
const inProgram = (program: Program = stored()) => ({ ...context(), program });

describe("a program", () => {
  it("is shown as the shared example: the file form without the hidden fields", () => {
    expect(programToObject(stored())).toEqual(formats.card);
  });

  it("is not saved when the text did not change, even with the keys in another order", () => {
    const { modes, ...rest } = card();
    expect(programFromObject({ modes, ...rest }, context(), stored())).toEqual({ ok: true, changed: false });
  });

  it("keeps every hidden field and server value through a change", () => {
    const edited = { ...card(), name: "Lounge" };
    const value = accepted(programFromObject(edited, context(), stored()));
    expect(value).toEqual({ ...stored(), name: "Lounge" });
  });

  it("never ends a pause nor changes the revision it was opened with", () => {
    const value = accepted(programFromObject({ ...card(), reapply: false }, context(), stored()));
    expect([value.revision, value.enabled, value.paused_until, value.priority]).toEqual([4, false, "2026-12-24T18:00:00+00:00", 2]);
  });

  it.each(["icon", "area", "anticipation"])("removes %s when its line is deleted", (key) => {
    const edited = card();
    delete edited[key];
    expect(accepted(programFromObject(edited, context(), stored()))).not.toHaveProperty(key);
  });

  it("empties the conditions when their lines are deleted", () => {
    const edited = card();
    delete edited.conditions;
    expect(accepted(programFromObject(edited, context(), stored())).conditions).toEqual([]);
  });

  it("keeps the order of the stored modes (without a selector the first one runs)", () => {
    const edited = card();
    const { Home, Away, On } = edited.modes;
    edited.modes = { On, Away, Home };
    edited.name = "x";
    expect(accepted(programFromObject(edited, context(), stored())).profiles.map((p) => p.name)).toEqual(["Home", "Away", "On"]);
  });

  it("gives a device added to the program the same values as the form", () => {
    const edited = card();
    edited.entities.push({ entity_id: "climate.attic" });
    expect(accepted(programFromObject(edited, context(), stored())).entities[2])
      .toEqual({ entity_id: "climate.attic", default_label: null, label_overrides: {}, allowed_services: [], restrict_services: true });
  });

  it("never widens the commands of a device because the restriction line was deleted", () => {
    const edited = card();
    delete edited.entities[0].restrict_services;
    edited.name = "x";
    expect(accepted(programFromObject(edited, context(), stored())).entities[0].restrict_services).toBe(true);
  });

  it("takes a removed device out of every schedule and counts what goes with it", () => {
    const edited = card();
    edited.entities = [edited.entities[0]];
    const result = programFromObject(edited, context(), stored());
    const value = accepted(result);
    expect(value.profiles[0].days[0].map((s) => s.id)).toEqual(["a1b2c3d4e5f6"]);
    expect(result.ok && result.changed && result.removed).toEqual(
      { schedules: 0, devices: [{ entityId: "climate.office", schedules: 1 }], dayOff: [] });
  });

  it("counts and drops the day-off schedules of a removed device", () => {
    const program = small({}, ["climate.attic"]);
    program.profiles[0].holiday = { day: [slot("h", "09:00", "10:00", { entities: ["climate.attic"] })] };
    const edited: any = programToObject(program);
    edited.entities = [edited.entities[0]];
    const result = programFromObject(edited, context(), program);
    expect(accepted(result).profiles[0].holiday).toEqual({ day: [] });
    expect(result.ok && result.changed && result.removed.devices).toEqual([{ entityId: "climate.attic", schedules: 1 }]);
  });

  it("counts the schedules and the day off that the text removes", () => {
    const edited = card();
    edited.modes.Home.mon = [edited.modes.Home.mon[1]];
    delete edited.modes.Away.holiday;
    const result = programFromObject(edited, context(), stored());
    expect(accepted(result).profiles[1].holiday).toBeNull();
    expect(result.ok && result.changed && result.removed).toEqual({ schedules: 2, devices: [], dayOff: ["Away"] });
    expect(result.ok && result.changed && removesSomething(result.removed)).toBe(true);
  });

  it("moves a schedule to another mode with its id", () => {
    const edited = card();
    edited.modes.Away.mon = [edited.modes.Home.tue.pop()];
    const value = accepted(programFromObject(edited, context(), stored()));
    expect(value.profiles[1].days[0][0].id).toBe("tue-morning");
  });

  it("copies the schedules and day off of the source when follows is removed without writing days", () => {
    const edited = card();
    edited.modes.On = {};
    const value = accepted(programFromObject(edited, context(), stored()));
    const on = value.profiles[2];
    expect(on.follows).toBeUndefined();
    expect(on.days[0].map((s) => [s.id, s.seed, s.label])).toEqual([["n1", "seed-monday", "comfort"], ["n2", "mon-evening", "comfort"]]);
    expect(on.holiday).toMatchObject({ copy: 6, off: true, day: [{ id: "n4", seed: "own-kept" }] });
  });
});

describe("a mode", () => {
  const away = () => stored().profiles[1];

  it("is shown as in the program, without its id", () => {
    expect(modeToObject(home())).toEqual(formats.card.modes.Home);
    expect(modeToObject(stored().profiles[2])).toEqual({ follows: "Home" });
  });

  it("is not saved when the text did not change", () => {
    expect(modeFromObject(modeToObject(home()), inProgram(), home())).toEqual({ ok: true, changed: false });
  });

  it("keeps its id and name, and empties a day left out", () => {
    const edited: any = modeToObject(home());
    delete edited.tue;
    const result = modeFromObject(edited, inProgram(), home());
    const value = accepted(result);
    expect([value.id, value.name, value.days[1]]).toEqual(["p-home", "Home", []]);
    expect(result.ok && result.changed && result.removed.schedules).toBe(1);
  });

  it("sends an explicit empty day off when the holiday line is deleted, so that the server does not restore it", () => {
    const result = modeFromObject({ ...(modeToObject(away()) as object), holiday: undefined, mon: [] }, inProgram(), away());
    expect(accepted(result).holiday).toBeNull();
    expect(result.ok && result.changed && result.removed).toEqual({ schedules: 1, devices: [], dayOff: ["Away"] });
  });

  it("applies the id rules to the own day of the day off", () => {
    const edited: any = modeToObject(away());
    edited.holiday.day = [{ ...edited.holiday.day[0], start: { time: "11:00" } }, { start: { time: "15:00" }, label: "eco" }];
    const value = accepted(modeFromObject(edited, inProgram(), away()));
    expect((value.holiday as { day: Slot[] }).day.map((s) => s.id)).toEqual(["away-holiday", "n1"]);
  });

  it("starts following another mode and gives up its own schedules and day off", () => {
    const result = modeFromObject({ follows: "Home" }, inProgram(), away());
    expect(accepted(result)).toEqual({ id: "p-away", name: "Away", days: [[], [], [], [], [], [], []], follows: "Home", holiday: null });
    expect(result.ok && result.changed && result.removed).toEqual({ schedules: 1, devices: [], dayOff: ["Away"] });
  });

  it("copies the schedules of its source when follows is removed without writing days", () => {
    const follower = stored().profiles[2];
    const value = accepted(modeFromObject({}, inProgram(), follower));
    expect(value.days[1].map((s) => [s.id, s.seed])).toEqual([["n3", "tue-morning"]]);
    expect(value).not.toHaveProperty("follows");
  });

  it("takes the days written when follows is replaced by days", () => {
    const value = accepted(modeFromObject({ mon: [{ start: { time: "08:00" }, label: "eco" }] }, inProgram(), stored().profiles[2]));
    expect(value.days.map((d) => d.length)).toEqual([1, 0, 0, 0, 0, 0, 0]);
    expect(value).not.toHaveProperty("holiday");
  });

  it("adds a mode that has no schedules yet", () => {
    const empty = { id: "new", name: "Night", days: [[], [], [], [], [], [], []] } as Profile;
    expect(accepted(modeFromObject({ mon: [{ start: { time: "08:00" }, label: "eco" }] }, inProgram(), empty)).id).toBe("new");
  });

  describe("seen from one device", () => {
    const program = () => small({ 0: [slot("mine", "08:00", "09:00", { entities: ["climate.office"] }), slot("theirs", "07:00", "07:30", { entities: ["climate.attic"] })] }, ["climate.attic"]);
    const include = (s: Slot) => !s.entities || s.entities.includes("climate.office");

    it("shows only the schedules of the screen", () => {
      expect((modeToObject(program().profiles[0], include) as any).mon.map((s: Slot) => s.id)).toEqual(["mine"]);
    });

    it("keeps the schedules of the other devices", () => {
      const p = program();
      const result = modeFromObject({ mon: [] }, inProgram(p), p.profiles[0], include);
      expect(accepted(result).days[0].map((s) => s.id)).toEqual(["theirs"]);
      expect(result.ok && result.changed && result.removed.schedules).toBe(1);
    });

    it("gives a new id to a pasted id of a hidden schedule", () => {
      const p = program();
      const edited = { mon: [{ id: "theirs", start: { time: "10:00" }, end: { time: "11:00" }, label: "eco", entities: ["climate.office"] }] };
      expect(accepted(modeFromObject(edited, inProgram(p), p.profiles[0], include)).days[0].map((s) => s.id)).toEqual(["theirs", "n1"]);
    });

    it("keeps the day-off schedules of the other devices when the screen's ones change", () => {
      const p = program();
      p.profiles[0].holiday = { day: [slot("h-theirs", "07:00", "08:00", { entities: ["climate.attic"] })] };
      const value = accepted(modeFromObject({ mon: [], holiday: { day: [] } }, inProgram(p), p.profiles[0], include));
      expect((value.holiday as { day: Slot[] }).day.map((s) => s.id)).toEqual(["h-theirs"]);
    });
  });
});

describe("a day", () => {
  const monday = () => home().days[0];
  const day = (weekday: number | "holiday" = 0, include?: (s: Slot) => boolean) =>
    ({ ...inProgram(), slots: monday(), weekday, include });

  it("is shown as the list of its schedules with their id and without seed", () => {
    expect(dayToObject(monday())).toEqual(formats.card.modes.Home.mon);
  });

  it("is not saved when the text did not change", () => {
    expect(dayFromObject(dayToObject(monday()), day())).toEqual({ ok: true, changed: false });
  });

  it("keeps the seed of a changed schedule and restores the empty values the server wrote", () => {
    const edited: any = dayToObject(monday());
    edited[0].end = { time: "09:00" };
    const value = accepted(dayFromObject(edited, day()));
    expect(value[0].seed).toBe("seed-monday");
    expect(value[1]).toEqual(monday()[1]);
  });

  it("removes every schedule with an empty list, and counts them", () => {
    const result = dayFromObject([], day());
    expect(accepted(result)).toEqual([]);
    expect(result.ok && result.changed && result.removed.schedules).toBe(2);
  });

  it("keeps the schedules the screen does not show, in time order", () => {
    const include = (s: Slot) => s.id === "a1b2c3d4e5f6";
    expect(accepted(dayFromObject([], day(0, include))).map((s) => s.id)).toEqual(["mon-evening"]);
    const edited = [{ start: { time: "23:00" }, label: "eco" }];
    // the only schedule shown, before and after, and no id written: it is the same one, now after the hidden one
    expect(accepted(dayFromObject(edited, day(0, include))).map((s) => s.id)).toEqual(["mon-evening", "a1b2c3d4e5f6"]);
  });
});

describe("a schedule", () => {
  const origin = (profile: Profile, id: string): ScheduleOrigin =>
    ({ profile, group: groupSlots(profile, () => true, at).find((g) => Object.values(g.ids).includes(id))! });
  /** The same schedule on Monday and Tuesday, each day with its own id and seed. */
  const twoDays = () => small({ 0: [slot("mo", "08:00", "09:00", { seed: "s-mo" })], 1: [slot("tu", "08:00", "09:00", { seed: "s-tu" })] });
  const run = (edit: (o: any) => void, program = twoDays(), id = "mo", options = {}) => {
    const from = origin(program.profiles[0], id);
    const shown: any = scheduleToObject(from.group, options);
    edit(shown);
    return scheduleFromObject(shown, inProgram(program), from, options);
  };

  it("is shown with its days by name and without any id or seed", () => {
    expect(scheduleToObject(origin(twoDays().profiles[0], "mo").group))
      .toEqual({ days: ["mon", "tue"], start: { time: "08:00" }, end: { time: "09:00" }, conditions: [], label: "t18" });
  });

  it("is not saved when the text did not change", () => {
    expect(run(() => {})).toEqual({ ok: true, changed: false });
  });

  it("keeps the id and the seed of each day, and gives a new id without seed to an added day", () => {
    const { group, seeds } = accepted(run((o) => { o.days = ["mon", "tue", "wed"]; o.label = "eco"; }));
    expect(group.days).toEqual([0, 1, 2]);
    expect(group.ids).toEqual({ 0: "mo", 1: "tu", 2: "n1" });
    expect(seeds).toEqual({ mo: "s-mo", tu: "s-tu", n1: undefined });
  });

  it("writes each day back with its own seed, never the seed of the first day", () => {
    const written: Profile = { ...twoDays().profiles[0] };
    written.days = written.days.map((d, i) => (i < 3 ? [slot(["mo", "tu", "n1"][i], "08:00", "09:00", { seed: "s-mo" })] : d));
    expect(withDaySeeds(written, { mo: "s-mo", tu: "s-tu", n1: undefined }).days.slice(0, 3).map((d) => d[0].seed))
      .toEqual(["s-mo", "s-tu", undefined]);
  });

  it("counts a day taken off", () => {
    const result = run((o) => { o.days = ["mon"]; });
    expect(result.ok && result.changed && result.removed.schedules).toBe(1);
  });

  it("really removes a deleted optional line: conditions, colour, anticipation, end setting", () => {
    const program = small({ 0: [slot("mo", "08:00", "09:00",
      { conditions: [{ condition: "time", after: "07:00" }], color: "#ff0000", anticipation: { mode: "disabled" }, end_label: "eco" })] });
    const { group } = accepted(run((o) => { delete o.conditions; delete o.color; delete o.anticipation; delete o.end_label; }, program));
    expect(group.slot).toEqual({ id: "mo", start: { time: "08:00" }, end: { time: "09:00" }, label: "t18", conditions: [], color: null });
  });

  it("removes the end when its line is deleted", () => {
    expect(accepted(run((o) => { delete o.end; })).group.slot.end).toBeUndefined();
  });

  it("has no days line for a day-off schedule", () => {
    const program = small();
    program.profiles[0].holiday = { day: [slot("h", "08:00", "09:00", { seed: "s-h" })] };
    const group = { slot: (program.profiles[0].holiday as { day: Slot[] }).day[0], days: [0], ids: { 0: "h" } };
    const from = { profile: program.profiles[0], group };
    const shown: any = scheduleToObject(group, { noDays: true });
    expect(shown).not.toHaveProperty("days");
    const value = accepted(scheduleFromObject({ ...shown, label: "eco" }, inProgram(program), from, { noDays: true }));
    expect(value.seeds).toEqual({ h: "s-h" });
  });
});

describe("a setting", () => {
  const comfort = (): Label => ({ ...structuredClone(labels[0]), show_value: true });
  const run = (patch: Record<string, unknown>, options = {}) =>
    settingFromObject({ ...(settingToObject(comfort()) as object), ...patch }, { ...context(), ...options }, comfort());

  it("is shown without its id", () => {
    expect(settingToObject(comfort())).toEqual(
      { name: "Comfort", color: "#ff9800", action: comfort().action, show_value: true });
  });

  it("is not saved when the text did not change", () => {
    expect(run({})).toEqual({ ok: true, changed: false });
  });

  it("keeps its id and the values the server wrote through a change", () => {
    expect(accepted(run({ name: " Warm " }))).toEqual({ ...comfort(), name: "Warm" });
  });

  it("removes the value display when its line is deleted", () => {
    const shown: any = settingToObject(comfort());
    delete shown.show_value;
    expect(accepted(settingFromObject(shown, context(), comfort()))).not.toHaveProperty("show_value");
  });
});

describe("what a change takes away", () => {
  it("counts only what really goes when the single device is replaced: schedules without device list stay", () => {
    const program = small({ 0: [slot("a")] });
    program.profiles[0].holiday = { day: [slot("h")] };
    const edited: any = programToObject(program);
    edited.entities = [{ entity_id: "climate.attic", restrict_services: false }];
    const result = programFromObject(edited, context(), program);
    expect(result.ok && result.changed && result.removed).toEqual(
      { schedules: 0, devices: [{ entityId: "climate.office", schedules: 0 }], dayOff: [] });
  });

  it("counts the own schedules of a removed device, day off included, apart from the others the text deletes", () => {
    const program = small({ 0: [slot("a", "08:00", "09:00", { entities: ["climate.attic"] }), slot("b", "10:00", "11:00")] }, ["climate.attic"]);
    program.profiles[0].holiday = { day: [slot("h", "08:00", "09:00", { entities: ["climate.attic"] })] };
    const edited: any = programToObject(program);
    edited.entities = [edited.entities[0]];
    edited.modes.Home.mon = [edited.modes.Home.mon[0]];
    const result = programFromObject(edited, context(), program);
    expect(result.ok && result.changed && result.removed).toEqual(
      { schedules: 1, devices: [{ entityId: "climate.attic", schedules: 2 }], dayOff: [] });
  });

  it.each([
    [{ schedules: 1, devices: [], dayOff: [] }, ["yaml_gone_one"]],
    [{ schedules: 3, devices: [], dayOff: [] }, ["yaml_gone_many"]],
    [{ schedules: 0, devices: [{ entityId: "a.b", schedules: 0 }], dayOff: [] }, ["yaml_gone_device"]],
    [{ schedules: 0, devices: [{ entityId: "a.b", schedules: 1 }], dayOff: [] }, ["yaml_gone_device_one"]],
    [{ schedules: 2, devices: [{ entityId: "a.b", schedules: 4 }], dayOff: ["Away"] }, ["yaml_gone_many", "yaml_gone_device_many", "yaml_gone_dayoff"]],
  ] as const)("is said with the numbers, then asked (%#)", (removed, keys) => {
    const count = (key: string) => (key.includes("device") ? String(removed.devices[0]?.schedules ?? 0) : String(removed.schedules));
    const said = keys.map((key) => t("en", key, { n: count(key), name: key === "yaml_gone_dayoff" ? "Away" : "Lamp" }));
    expect(removalText("en", removed as never, () => "Lamp")).toBe([...said, t("en", "yaml_save_ask")].join(" "));
  });
});

describe("conditions without the right to write them (administrators only)", () => {
  const rule = [{ condition: "state", entity_id: "input_boolean.x", state: "on" }];
  const other = [{ condition: "state", entity_id: "input_boolean.y", state: "on" }];
  const program = () => small({ 0: [slot("a", "08:00", "09:00", { conditions: rule })], 1: [slot("b")] });
  const plain = (p: Program) => ({ ...context(), program: p, canEditConditions: false });
  const run: Record<string, (conditions: unknown) => unknown> = {
    schedule: (conditions) => {
      const p = program();
      const group = groupSlots(p.profiles[0], () => true, at).find((g) => g.slot.id === "b")!;
      return scheduleFromObject({ ...(scheduleToObject(group) as object), conditions }, plain(p), { group, profile: p.profiles[0] });
    },
    day: (conditions) => {
      const p = program();
      const shown = dayToObject(p.profiles[0].days[1]) as object[];
      return dayFromObject([{ ...shown[0], conditions }], { ...plain(p), slots: p.profiles[0].days[1], weekday: 1 });
    },
    mode: (conditions) => {
      const p = program();
      const shown: any = modeToObject(p.profiles[0]);
      shown.tue[0].conditions = conditions;
      return modeFromObject(shown, plain(p), p.profiles[0]);
    },
    program: (conditions) => {
      const p = program();
      return programFromObject({ ...(programToObject(p) as object), conditions }, plain(p), p);
    },
  };

  it.each(Object.keys(run))("refuses a new condition list at the %s level", (level) => {
    expect(refused(run[level](other) as never)).toBe("yaml_cond_admin");
  });

  it.each(Object.keys(run))("lets a stored list be copied at the %s level, and lets an administrator write any", (level) => {
    expect(accepted(run[level](structuredClone(rule)) as never)).toBeTruthy();
  });

  it("lets a schedule that carries conditions be moved or deleted", () => {
    const p = program();
    const shown = dayToObject(p.profiles[0].days[0]) as any[];
    expect(accepted(dayFromObject([{ ...shown[0], start: { time: "07:00" } }], { ...plain(p), slots: p.profiles[0].days[0], weekday: 0 }))).toHaveLength(1);
    expect(accepted(dayFromObject([], { ...plain(p), slots: p.profiles[0].days[0], weekday: 0 }))).toEqual([]);
  });
});
