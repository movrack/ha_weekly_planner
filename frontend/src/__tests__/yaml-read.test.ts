// "Edit in YAML" (#132): what the card refuses in the shape of the text, with the YAML 1.1 type traps (a time without
// quotes is a number, on / off a boolean, "#..." a comment).
import { describe, expect, it } from "vitest";
import { dayFromObject, modeFromObject, programFromObject, programToObject, scheduleFromObject, scheduleToObject, settingFromObject, settingToObject } from "../yaml-forms";
import { accepted, context, formats, labels, refused, slot, small, stored } from "./helpers/yaml";

const monday = (found: unknown) => dayFromObject(found, { ...context(), program: small(), slots: [], weekday: 0 });
const one = (patch: Record<string, unknown>) => monday([{ start: { time: "08:00" }, end: { time: "09:00" }, label: "eco", ...patch }]);
const card = (edit: (o: any) => void) => {
  const shown: any = structuredClone(formats.card);
  edit(shown);
  return programFromObject(shown, context(), stored());
};
const setting = (patch: Record<string, unknown>) =>
  settingFromObject({ ...(settingToObject(labels[0]) as object), ...patch }, context(), labels[0]);

describe("an empty text", () => {
  it.each([undefined, null, "", {}])("is refused for %j", (found) => {
    expect(refused(monday(found))).toBe("yaml_empty");
    expect(refused(programFromObject(found, context(), stored()))).toBe("yaml_empty");
  });

  it("is refused for a mode that follows none", () => {
    expect(refused(modeFromObject({}, { ...context(), program: stored() }, stored().profiles[1]))).toBe("yaml_empty");
  });

  it("is refused for one empty schedule or one empty mode", () => {
    expect(refused(monday([{}]))).toBe("yaml_empty mon.0");
    expect(refused(card((o) => { o.modes.Away = null; }))).toBe("yaml_empty modes.Away");
  });
});

describe("the shape of a schedule", () => {
  it.each([
    ["a list is not a list", () => monday({ a: 1 }), "yaml_list mon"],
    ["a schedule is not made of lines", () => monday(["x"]), "yaml_mapping mon.0"],
    ["a key is unknown", () => one({ strat: 1 }), "yaml_unknown_key mon.0.strat"],
    ["a seed is written (hidden)", () => one({ seed: "x" }), "yaml_unknown_key mon.0.seed"],
    ["the start is missing", () => monday([{ label: "eco" }]), "yaml_missing mon.0.start"],
    ["the setting is missing", () => monday([{ start: { time: "08:00" } }]), "yaml_missing mon.0.label"],
    ["a time without quotes became a number", () => one({ start: 420 }), "yaml_time mon.0.start"],
    ["a time inside time: without quotes", () => one({ start: { time: 420 } }), "yaml_time mon.0.start.time"],
    ["a time is out of range", () => one({ start: { time: "25:00" } }), "yaml_time mon.0.start.time"],
    ["a time is written alone", () => one({ start: "08:00" }), "yaml_time_shape mon.0.start"],
    ["a time has both time and sun", () => one({ start: { time: "08:00", sun: "sunset" } }), "yaml_unknown_key mon.0.start.time"],
    ["a sun event is unknown", () => one({ start: { sun: "noon" } }), "yaml_choice mon.0.start.sun"],
    ["a sun offset is too large", () => one({ start: { sun: "sunset", offset: 241 } }), "yaml_number mon.0.start.offset"],
    ["a sun limit without quotes", () => one({ start: { sun: "sunset", earliest: 1020 } }), "yaml_time mon.0.start.earliest"],
    ["a random delay is text", () => one({ start: { time: "08:00", random_minutes: "5" } }), "yaml_number mon.0.start.random_minutes"],
    ["a setting reads as true (on without quotes)", () => one({ label: true }), "yaml_quotes mon.0.label"],
    ["an id reads as a number", () => one({ id: 123456 }), "yaml_quotes mon.0.id"],
    ["a colour without quotes became empty", () => one({ color: null }), "yaml_color_quotes mon.0.color"],
    ["conditions are not a list", () => one({ conditions: { condition: "state" } }), "yaml_list mon.0.conditions"],
    ["a condition is not made of lines", () => one({ conditions: ["x"] }), "yaml_mapping mon.0.conditions.0"],
    ["on without quotes in a condition", () => one({ conditions: [{ condition: "state", entity_id: "a.b", state: true }] }), "yaml_quotes mon.0.conditions.0.state"],
    ["off in a list of states", () => one({ conditions: [{ condition: "state", state: ["x", false] }] }), "yaml_quotes mon.0.conditions.0.state"],
    ["a time condition without quotes, nested", () => one({ conditions: [{ or: [{ condition: "time", after: 420 }] }] }), "yaml_quotes mon.0.conditions.0.or.0.after"],
    ["an anticipation mode is unknown", () => one({ anticipation: { mode: false } }), "yaml_choice mon.0.anticipation.mode"],
    ["an anticipation lead is too long", () => one({ anticipation: { mode: "fixed", minutes: 1441 } }), "yaml_number mon.0.anticipation.minutes"],
    ["entities is one name", () => one({ entities: "climate.office" }), "yaml_list mon.0.entities"],
  ])("is refused when %s", (_name, run, expected) => {
    expect(refused(run())).toBe(expected);
  });

  it("accepts what a hand writes: no end, an empty end, an attribute condition that is a boolean", () => {
    const value = accepted(monday([
      { start: { time: "08:00" }, label: "eco" },
      { start: { time: "10:00" }, end: null, label: "eco", conditions: [{ condition: "state", entity_id: "a.b", attribute: "x", state: true }] },
    ]));
    expect(value.map((s) => s.end)).toEqual([undefined, null]);
  });
});

describe("the days of a schedule", () => {
  const run = (days: unknown) => {
    const program = small({ 0: [slot("mo")] });
    const group = { slot: program.profiles[0].days[0][0], days: [0], ids: { 0: "mo" } };
    const shown: any = scheduleToObject(group);
    if (days === undefined) delete shown.days; else shown.days = days;
    return scheduleFromObject(shown, { ...context(), program }, { profile: program.profiles[0], group });
  };

  it.each([
    [undefined, "yaml_missing days"], [[], "err_days days"], ["mon", "yaml_list days"],
    [["monday"], "yaml_unknown_day days.0"], [[true], "yaml_unknown_day days.0"],
  ])("refuses %j", (days, expected) => {
    expect(refused(run(days))).toBe(expected);
  });

  it("reads them in week order, once each", () => {
    expect(accepted(run(["wed", "mon", "wed"])).group.days).toEqual([0, 2]);
  });
});

describe("the shape of a mode", () => {
  const run = (found: unknown) => modeFromObject(found, { ...context(), program: stored() }, stored().profiles[1]);

  it.each([
    [{ monday: [] }, "yaml_unknown_key monday"],
    [{ holiday: "mon" }, "yaml_mapping holiday"],
    [{ holiday: { copy: "monday" } }, "yaml_choice holiday.copy"],
    [{ holiday: { off: true } }, "yaml_holiday holiday"],
    [{ holiday: { copy: "mon", off: "yes" } }, "yaml_bool holiday.off"],
    [{ holiday: { copy: "mon", other: 1 } }, "yaml_unknown_key holiday.other"],
    [{ follows: true }, "yaml_mode_quotes follows"],
  ])("refuses %j", (found, expected) => {
    expect(refused(run(found))).toBe(expected);
  });

  it("reads the day-off key `off` that YAML 1.1 turned into false", () => {
    expect(accepted(run({ holiday: { copy: "mon", false: true } })).holiday).toEqual({ copy: 0, off: true });
  });

  it("empties the own day written as an empty line", () => {
    expect(accepted(run({ holiday: { day: null } })).holiday).toEqual({ day: [] });
  });
});

describe("the shape of a program", () => {
  it.each([
    ["enabled is written (it keeps its button)", (o: any) => { o.enabled = true; }, "yaml_unknown_key enabled"],
    ["the name is missing", (o: any) => { delete o.name; }, "yaml_missing name"],
    ["the name reads as a number", (o: any) => { o.name = 12; }, "yaml_quotes name"],
    ["the name is too long", (o: any) => { o.name = "x".repeat(61); }, "yaml_too_long name"],
    ["reapply is text", (o: any) => { o.reapply = "yes"; }, "yaml_bool reapply"],
    ["the modes are missing", (o: any) => { delete o.modes; }, "yaml_missing modes"],
    ["a mode is missing", (o: any) => { delete o.modes.Away; }, "yaml_mode_missing modes.Away"],
    ["a mode is new", (o: any) => { o.modes.Night = { mon: [] }; }, "yaml_mode_unknown modes.Night"],
    ["a mode name read as true (On without quotes)", (o: any) => { o.modes.true = o.modes.On; delete o.modes.On; }, "yaml_mode_quotes modes.true"],
    ["the devices are missing", (o: any) => { delete o.entities; }, "yaml_missing entities"],
    ["a device line has an unknown key", (o: any) => { o.entities[0].area = "x"; }, "yaml_unknown_key entities.0.area"],
    ["a device is not an entity", (o: any) => { o.entities[0].entity_id = "kitchen"; }, "yaml_device_id entities.0.entity_id"],
    ["a command is not a service", (o: any) => { o.entities[0].allowed_services = [true]; }, "yaml_quotes entities.0.allowed_services.0"],
    ["the chart sources are not a list", (o: any) => { o.entities[0].chart_sources = {}; }, "yaml_list entities.0.chart_sources"],
  ])("is refused when %s", (_name, edit, expected) => {
    expect(refused(card(edit))).toBe(expected);
  });

  it("keeps the chart sources of a device through a round trip", () => {
    const program = stored();
    program.entities[0].chart_sources = [{ entity_id: "sensor.t", kind: "numeric", states: [] }];
    const value = accepted(programFromObject({ ...(programToObject(program) as object), name: "x" }, context(), program));
    expect(value.entities[0].chart_sources).toEqual(program.entities[0].chart_sources);
  });
});

describe("the shape of a setting", () => {
  const action = (found: unknown) => setting({ action: found });

  it.each([
    ["the id is written", () => setting({ id: "x" }), "yaml_unknown_key id"],
    ["the colour without quotes became empty", () => setting({ color: null }), "yaml_color_quotes color"],
    ["the name reads as true", () => setting({ name: true }), "yaml_quotes name"],
    ["the name is too long", () => setting({ name: "x".repeat(31) }), "yaml_too_long name"],
    ["show_value is text", () => setting({ show_value: "x" }), "yaml_bool show_value"],
    ["the action is text", () => action("climate.set_temperature"), "yaml_mapping action"],
    ["the action kind is unknown", () => action({ kind: "script" }), "yaml_choice action.kind"],
    ["a scene is not a scene", () => action({ kind: "scene", scene: "light.a" }), "yaml_device_id action.scene"],
    ["the data names a device", () => action({ kind: "service", service: "climate.set_temperature", data: { entity_id: "climate.a" } }), "yaml_data_target action.data.entity_id"],
    ["off without quotes in a choice of the command", () => action({ kind: "service", service: "climate.set_hvac_mode", data: { hvac_mode: false } }), "yaml_quotes action.data.hvac_mode"],
    ["the sources are not lines", () => action({ kind: "service", service: "climate.set_temperature", data_sources: [] }), "yaml_mapping action.data_sources"],
  ])("is refused when %s", (_name, run, expected) => {
    expect(refused(run())).toBe(expected);
  });

  it.each(["name", "color", "action"])("is refused without %s", (key) => {
    const shown: any = settingToObject(labels[0]);
    delete shown[key];
    expect(refused(settingFromObject(shown, context(), labels[0]))).toBe(`yaml_missing ${key}`);
  });

  it("accepts a boolean for a field that is a switch", () => {
    expect(accepted(setting({ action: { kind: "service", service: "switch.turn_on", data: { force: true } } })).action)
      .toMatchObject({ data: { force: true } });
  });
});
