// "Edit in YAML" (#132): the part of a mode that the day and mode texts show, and the mode once the text is applied.
import { describe, expect, it } from "vitest";
import { scopeFromObject, scopeSnapshot, scopeToObject } from "../yaml-scope";
import type { Profile, Slot } from "../types";
import { accepted, context, slot, small } from "./helpers/yaml";

const mine = (s: Slot) => !s.entities || s.entities.includes("climate.office");
const program = () => {
  const p = small({ 0: [slot("a"), slot("x", "12:00", "13:00", { entities: ["climate.attic"] })], 1: [slot("b")] }, ["climate.attic"]);
  p.profiles[0].holiday = { day: [slot("h")] };
  return p;
};
const home = (): Profile => program().profiles[0];
const ctx = () => ({ ...context(), program: program() });

describe("the scope shown by a day or mode text", () => {
  it("is one weekday, or the whole mode, as the screen shows it", () => {
    expect((scopeToObject(home(), 0, mine) as any[]).map((s) => s.id)).toEqual(["a"]);
    expect(Object.keys(scopeToObject(home(), null, mine) as object)).toContain("holiday");
  });

  it("replaces that day only, keeps the schedules of the other devices and the rest of the mode", () => {
    const shown = scopeToObject(home(), 0, mine) as any[];
    const value = accepted(scopeFromObject([{ ...shown[0], end: { time: "09:30" } }], ctx(), home(), 0, mine));
    expect(value.days[0].map((s) => [s.id, s.end])).toEqual([["a", { time: "09:30" }], ["x", { time: "13:00" }]]);
    expect([value.days[1], value.holiday]).toEqual([home().days[1], home().holiday]);
  });

  it.each([
    ["the shown day changes", 0, (p: Profile) => { p.days[0][0].end = { time: "10:00" }; }, true],
    ["another device changes on that day", 0, (p: Profile) => { p.days[0][1].end = { time: "14:00" }; }, false],
    ["another day changes", 0, (p: Profile) => { p.days[1] = []; }, false],
    ["a day of the shown mode changes", null, (p: Profile) => { p.days[1] = []; }, true],
    ["its day off changes", null, (p: Profile) => { p.holiday = { copy: 2 }; }, true],
    ["it starts following another mode", null, (p: Profile) => { p.follows = "Other"; }, true],
    ["another device changes in the mode", null, (p: Profile) => { p.days[0][1].end = { time: "14:00" }; }, false],
  ])("tells that it changed since the opening when %s: %#", (_what, weekday, change, differs) => {
    const after = home();
    change(after);
    expect(scopeSnapshot(after, weekday, mine) !== scopeSnapshot(home(), weekday, mine)).toBe(differs);
  });
});

describe("one device's screen: what a new schedule and a removed day off mean (decisions 6 and 7)", () => {
  const office = () => ({ ...ctx(), device: "climate.office" });
  const fresh = (start: string) => ({ start: { time: start }, end: { time: "16:00" }, label: "comfort", conditions: [] });

  it("gives a new schedule written without `entities` to the device shown, at day level as at schedule level", () => {
    const shown = scopeToObject(home(), 1, mine) as any[];
    const value = accepted(scopeFromObject([...shown, fresh("15:00")], office(), home(), 1, mine));
    expect(value.days[1].map((s) => [s.id, s.entities])).toEqual([["b", undefined], [expect.any(String), ["climate.office"]]]);
  });

  it("does the same at mode level, on a weekday and on the own day of the day off", () => {
    const shown = scopeToObject(home(), null, mine) as any;
    const text = { ...shown, tue: [...shown.tue, fresh("15:00")], holiday: { day: [...shown.holiday.day, fresh("15:00")] } };
    const value = accepted(scopeFromObject(text, office(), home(), null, mine));
    expect(value.days[1][1].entities).toEqual(["climate.office"]);
    expect(value.holiday!.day!.map((s) => s.entities)).toEqual([undefined, ["climate.office"]]);
  });

  it("keeps the documented meaning for a stored schedule: no `entities` line is every device", () => {
    const shown = scopeToObject(home(), 1, mine) as any[];
    const value = accepted(scopeFromObject([{ ...shown[0], end: { time: "09:30" } }], office(), home(), 1, mine));
    expect(value.days[1][0].entities).toBeUndefined();
  });

  it("writes `entities` as given, and nothing on the screen of every device", () => {
    const shown = scopeToObject(home(), 1, mine) as any[];
    const all = accepted(scopeFromObject([...shown, fresh("15:00")], ctx(), home(), 1, mine));
    expect(all.days[1][1].entities).toBeUndefined();
    const both = accepted(scopeFromObject([...shown, { ...fresh("15:00"), entities: ["climate.office", "climate.attic"] }], office(), home(), 1, mine));
    expect(both.days[1][1].entities).toBeUndefined();
  });

  const withOthers = (): Profile => {
    const p = home();
    p.holiday = { day: [slot("h"), slot("ho", "12:00", "13:00", { entities: ["climate.attic"] })] };
    return p;
  };
  const programOf = (p: Profile) => ({ ...program(), profiles: [p] });

  it("refuses to remove the day off while another device has day-off schedules, and says where to do it", () => {
    const p = withOthers();
    const { holiday: _h, ...rest } = scopeToObject(p, null, mine) as any;
    const result = scopeFromObject(rest, { ...office(), program: programOf(p) }, p, null, mine);
    expect(result.ok ? "accepted" : `${result.error.key} ${result.error.path.join(".")}`).toBe("yaml_others_dayoff holiday");
  });

  it("refuses `follows` in place of the days when another device has schedules in the mode", () => {
    const p = withOthers();
    const result = scopeFromObject({ follows: "Other" }, { ...office(), program: programOf(p) }, p, null, mine);
    expect(result.ok ? "accepted" : `${result.error.key} ${result.error.path.join(".")}`).toBe("yaml_others_follows follows");
  });

  it("keeps the other devices' day-off schedules when `copy` or `off` replaces `day`, as the day-off switch and choices do", () => {
    const p = withOthers();
    const shown = scopeToObject(p, null, mine) as any;
    const copy = accepted(scopeFromObject({ ...shown, holiday: { copy: "sun" } }, { ...office(), program: programOf(p) }, p, null, mine));
    expect(copy.holiday).toEqual({ copy: 6, day: [p.holiday!.day![1]] });
    const off = accepted(scopeFromObject({ ...shown, holiday: { ...shown.holiday, off: true } }, { ...office(), program: programOf(p) }, p, null, mine));
    expect(off.holiday!.off).toBe(true);
    expect(off.holiday!.day!.map((s) => s.id)).toEqual(["h", "ho"]);
  });

  it("lets the day off go when no other device has a day-off schedule, and on the screen of every device", () => {
    const { holiday: _h, ...rest } = scopeToObject(home(), null, mine) as any;
    expect(accepted(scopeFromObject(rest, office(), home(), null, mine)).holiday).toBeNull();
    const p = withOthers();
    const { holiday: _all, ...every } = scopeToObject(p, null, () => true) as any;
    expect(accepted(scopeFromObject(every, { ...ctx(), program: programOf(p) }, p, null, () => true)).holiday).toBeNull();
  });
});
