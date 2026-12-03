// A save the server refuses after "Edit in YAML" (#132): the message names the day, the schedule (its time) and the field.
import { describe, expect, it } from "vitest";
import { serverRefusal } from "../yaml-server-errors";
import { labels, small, slot, stored } from "./helpers/yaml";

const run = (message: string, program = stored()) => {
  const found = serverRefusal(message, { lang: "en", program, labels, name: (id) => id.split(".")[1] });
  return found && { key: found.key, path: found.path.join("."), ...found.params };
};

describe("server refusals", () => {
  it.each([
    "value must be at most 240 at 'profiles[0].days[0][1].start.offset'",
    "value must be at most 240 @ data['profiles'][0]['days'][0][1]['start']['offset']",
  ])("places a schema error: %s", (message) => {
    expect(run(message)).toEqual({ key: "yaml_refused", path: "modes.Home.mon.1.start.offset", name: "offset", time: "Sunset" });
  });

  it("places a schema error of the day off and of the program itself", () => {
    expect(run("bad @ data['profiles'][1]['holiday']['day'][0]['label']")?.path).toBe("modes.Away.holiday.day.0.label");
    expect(run("bad value at 'name'")).toEqual({ key: "yaml_refused", path: "name", name: "name" });
  });

  it.each([
    ["unknown_label:zz", { key: "yaml_unknown_setting", path: "", name: "zz" }],
    ["unknown_label:eco", { key: "yaml_unknown_setting", path: "modes.Home.mon.1.end_label", name: "Eco", time: "Sunset" }],
    ["end_label_without_end:tue-morning", { key: "yaml_end_needed", path: "modes.Home.tue.0.end_label", time: "6:30 am" }],
    ["empty_slot_entities:own-kept", { key: "err_slot_entities", path: "modes.Home.holiday.day.0.entities", time: "9 am" }],
    ["duplicate_slot_entity:mon-evening:climate.office", { key: "err_slot_duplicate", path: "modes.Home.mon.1.entities", time: "Sunset" }],
    ["unknown_slot_entity:mon-evening:climate.attic", { key: "err_slot_unknown", path: "modes.Home.mon.1.entities", time: "Sunset" }],
    ["overlapping_slots:climate.office", { key: "err_overlap_device", path: "", name: "office" }],
    ["overlapping_slots", { key: "w_err_overlap", path: "" }],
    ["random_window_too_short", { key: "random_too_short", path: "" }],
    ["earliest_after_latest @ data['profiles'][0]['days'][1][0]['start']", { key: "yaml_sun_bounds", path: "modes.Home.tue.0.start", time: "6:30 am" }],
    ["service_not_for_entity:cover.open_cover:climate.office", { key: "yaml_service_device", path: "", name: "cover.open_cover", device: "office" }],
    ["unknown_service:climate.fly", { key: "yaml_unknown_service", path: "", name: "climate.fly" }],
    ["duplicate_profile_name", { key: "err_profile_name", path: "" }],
  ])("translates %s", (message, expected) => {
    expect(run(message)).toEqual(expected);
  });

  it.each(["too_many_conditions", "Condition 1 of the program is not valid", "Modified elsewhere, reload"])(
    "leaves %s to the existing messages", (message) => { expect(run(message)).toBeNull(); });

  it("finds the end setting of a setting save without a program", () => {
    expect(serverRefusal("not a valid value at 'color'", { lang: "en", labels, name: String })).toEqual({ key: "yaml_refused", params: { name: "color" }, path: ["color"] });
  });

  it("falls back to the position of a schedule the program does not hold", () => {
    expect(run("bad at 'profiles[0].days[6][4].label'", small({ 0: [slot("a")] }))?.path).toBe("modes.Home.sun.4.label");
  });
});
