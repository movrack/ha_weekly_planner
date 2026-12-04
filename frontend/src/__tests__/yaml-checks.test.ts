// "Edit in YAML" (#132): the checks that today only the card's forms do, applied to what changes.
import { describe, expect, it } from "vitest";
import { dayFromObject, dayToObject, modeFromObject, programFromObject, programToObject, scheduleFromObject, scheduleToObject, settingFromObject, settingToObject } from "../yaml-forms";
import type { Slot } from "../types";
import { accepted, context, formats, labels, refused, slot, small, stored } from "./helpers/yaml";

const day = (found: unknown, slots: Slot[] = [], extra: string[] = []) =>
  dayFromObject(found, { ...context(), program: small({ 0: slots }, extra), slots, weekday: 0 });
const line = (patch: Record<string, unknown> = {}) => ({ start: { time: "08:00" }, end: { time: "09:00" }, label: "eco", ...patch });
const card = (edit: (o: any) => void) => {
  const shown: any = structuredClone(formats.card);
  edit(shown);
  return programFromObject(shown, context(), stored());
};

describe("checks of a schedule", () => {
  it.each([
    ["start equals end, whatever the key order", line({ start: { time: "08:00", random_minutes: 5 }, end: { random_minutes: 5, time: "08:00" } }), "w_err_same mon.0.end"],
    ["a sun limit comes after the other", line({ start: { sun: "sunset", earliest: "19:00", latest: "18:00" } }), "yaml_sun_bounds mon.0.start"],
    ["the setting is unknown", line({ label: "gone" }), "yaml_unknown_setting mon.0.label"],
    ["the end setting is unknown", line({ end_label: "gone" }), "yaml_unknown_setting mon.0.end_label"],
    ["an end setting has no end", { start: { time: "08:00" }, label: "eco", end_label: "t18" }, "yaml_end_needed mon.0.end_label"],
    ["the colour is not a colour", line({ color: "red" }), "yaml_color mon.0.color"],
    ["no device is left", line({ entities: [] }), "err_slot_entities mon.0.entities"],
    ["a device is listed twice", line({ entities: ["climate.office", "climate.office"] }), "yaml_device_twice mon.0.entities.1"],
    ["a device is not in the program", line({ entities: ["climate.attic"] }), "err_slot_unknown mon.0.entities.0"],
    ["a listed device cannot take the setting", line({ entities: ["cover.window"] }), "yaml_service_device mon.0.label"],
    ["no device at all can take the setting", line({ label: "open" }), "yaml_service_device mon.0.label"],
  ])("refuses it when %s", (name, found, expected) => {
    const extra = name.startsWith("a listed") ? ["cover.window"] : [];
    expect(refused(day([found], [], extra))).toBe(expected);
  });

  it("lets a setting for one kind of device stay on a schedule of every device", () => {
    expect(accepted(day([line()], [], ["cover.window"]))).toHaveLength(1);
  });

  it("does not block another change because of a schedule already stored wrong", () => {
    const old = slot("old", "05:00", null, { start: { sun: "sunset", earliest: "20:00", latest: "19:00" }, color: "red", label: "open" });
    const edited = [...(dayToObject([old]) as unknown[]), line()];
    expect(accepted(day(edited, [old]))).toHaveLength(2);
  });

  it("names the two times of overlapping schedules", () => {
    const result = day([line(), line({ start: { time: "08:30" }, end: { time: "10:00" } })]);
    expect(refused(result)).toBe("yaml_overlap mon");
    expect(!result.ok && result.error.params).toMatchObject({ a: "8 am", b: "8:30 am" });
  });

  it("checks the overlap of the days of a mode and of the own day of its day off", () => {
    const two = [line(), line()];
    const run = (found: unknown) => modeFromObject(found, { ...context(), program: small() }, small().profiles[0]);
    expect(refused(run({ tue: two }))).toBe("yaml_overlap tue");
    expect(refused(run({ holiday: { day: two } }))).toBe("yaml_overlap holiday.day");
  });

  it("refuses to change the devices when the change is for this device only", () => {
    const program = small({ 0: [slot("mo")] }, ["climate.attic"]);
    const group = { slot: program.profiles[0].days[0][0], days: [0], ids: { 0: "mo" } };
    const shown: any = { ...(scheduleToObject(group) as object), entities: ["climate.office"] };
    const run = (thisDevice: boolean) => scheduleFromObject(shown, { ...context(), program }, { profile: program.profiles[0], group }, { thisDevice });
    expect(refused(run(true))).toBe("yaml_this_device entities");
    expect(accepted(run(false)).group.slot.entities).toEqual(["climate.office"]);
  });

  it("drops a device list that names every device, as the server stores it", () => {
    const value = accepted(day([line({ entities: ["climate.attic", "climate.office"] })], [], ["climate.attic"]));
    expect(value[0]).not.toHaveProperty("entities");
  });

  it("applies the same checks to a single schedule", () => {
    const program = small({ 0: [slot("mo")] });
    const group = { slot: program.profiles[0].days[0][0], days: [0], ids: { 0: "mo" } };
    const shown: any = { ...(scheduleToObject(group) as object), end: { time: "08:00" } };
    expect(refused(scheduleFromObject(shown, { ...context(), program }, { profile: program.profiles[0], group }))).toBe("w_err_same end");
  });
});

describe("checks of the followed modes", () => {
  const run = (found: unknown, index = 1) => modeFromObject(found, { ...context(), program: stored() }, stored().profiles[index]);

  it.each([
    [{ follows: "Night" }, 1, "yaml_follows_unknown follows"],
    [{ follows: "Away" }, 1, "yaml_follows_chain follows"],
    [{ follows: "On" }, 1, "yaml_follows_chain follows"],
    [{ follows: "Away" }, 0, "yaml_follows_chain follows"],
    [{ follows: "Home", mon: [line()] }, 1, "yaml_follows_days follows"],
    [{ follows: "Home", holiday: { copy: "mon" } }, 1, "yaml_follows_days follows"],
  ])("refuses %j on mode %i", (found, index, expected) => {
    expect(refused(run(found, index))).toBe(expected);
  });

  it("names the mode in a program", () => {
    expect(refused(card((o) => { o.modes.On = { follows: "Night" }; }))).toBe("yaml_follows_unknown modes.On.follows");
  });
});

describe("checks of a program", () => {
  it.each([
    ["the name is blank", (o: any) => { o.name = "  "; }, "err_name name"],
    ["there is no device", (o: any) => { o.entities = []; }, "err_no_entity entities"],
    ["a device is there twice", (o: any) => { o.entities.push({ entity_id: "climate.office" }); }, "yaml_device_twice entities.2.entity_id"],
    ["the rest-of-the-time setting is unknown", (o: any) => { o.entities[0].default_label = "gone"; }, "yaml_unknown_setting entities.0.default_label"],
    ["a value for a device is for an unknown setting", (o: any) => { o.entities[0].label_overrides.gone = o.entities[0].label_overrides.comfort; }, "yaml_unknown_setting entities.0.label_overrides.gone"],
    ["a value for a device uses a command it does not offer", (o: any) => { o.entities[0].label_overrides.comfort = { kind: "service", service: "cover.open_cover" }; }, "yaml_service_device entities.0.label_overrides.comfort"],
    ["the commands offered no longer allow the schedules", (o: any) => { o.entities[0].allowed_services = []; o.entities = [o.entities[0]]; o.modes.Home.mon.pop(); }, "yaml_service_device modes.Home.mon.0.label"],
    ["sun limits are reversed in a mode", (o: any) => { o.modes.Home.mon[1].start = { sun: "sunset", earliest: "20:00", latest: "19:00" }; }, "yaml_sun_bounds modes.Home.mon.1.start"],
  ])("refuses it when %s", (_name, edit, expected) => {
    expect(refused(card(edit))).toBe(expected);
  });

  it("gives the time of the refused schedule for the message", () => {
    const result = card((o) => { o.modes.Home.tue[0].label = "gone"; });
    expect(!result.ok && result.error.params.time).toBe("6:30 am");
  });

  it("trims the name", () => {
    expect(accepted(programFromObject({ ...(programToObject(stored()) as object), name: " Lounge " }, context(), stored())).name).toBe("Lounge");
  });
});

describe("checks of a setting", () => {
  const run = (patch: Record<string, unknown>, options: Record<string, unknown> = {}) =>
    settingFromObject({ ...(settingToObject(labels[0]) as object), ...patch }, { ...context(), ...options }, labels[0]);
  const service = (name: string, extra = {}) => ({ action: { kind: "service", service: name, ...extra } });

  it.each([
    ["the name is blank", { name: " " }, "lb_err_name name"],
    ["no command is chosen", service(""), "lb_err_action action"],
    ["a command aims at nothing", service("climate.set_temperature", { target_entity_id: "" }), "lb_err_action action"],
    ["a required field is empty", service("climate.set_temperature", { data: {} }), "lb_err_fields action"],
    ["the colour is short", { color: "#fff" }, "yaml_color color"],
  ])("refuses it when %s", (_name, patch, expected) => {
    expect(refused(run(patch))).toBe(expected);
  });

  it("refuses a command that no device of the screen offers", () => {
    const options = { program: small(), entityIds: ["climate.office"] };
    expect(refused(run(service("cover.open_cover"), options))).toBe("yaml_service_device action");
    expect(accepted(run(service("climate.set_hvac_mode", { data: { hvac_mode: "off" } }), options)).name).toBe("Comfort");
  });
});
