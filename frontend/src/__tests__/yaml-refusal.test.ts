// The messages of a refusal of "Edit in YAML" (#132), fr and en.
import { describe, expect, it } from "vitest";
import { strings } from "../i18n";
import { REFUSAL_KEYS, refusalText } from "../yaml-refusal";

describe("refusal messages", () => {
  it.each(REFUSAL_KEYS)("%s exists in both languages and says condition, never rule", (key) => {
    const en = strings("en")[key] as string, fr = strings("fr")[key] as string;
    expect(en.length).toBeGreaterThan(0);
    expect(fr.length).toBeGreaterThan(0);
    expect(fr).not.toBe(en);
    expect(`${en} ${fr}`).not.toMatch(/\brules?\b|règle/i);
  });

  it.each([
    ["en", "Unknown setting: gone. Where: Home, Monday, schedule at 8 am, label."],
    ["fr", "Réglage inconnu : gone. Emplacement : Home, Lundi, horaire de 8 h, label."],
  ])("names the mode, the day, the time of the schedule and the field in %s", (lang, expected) => {
    const time = lang === "fr" ? "8 h" : "8 am";
    expect(refusalText(lang, { key: "yaml_unknown_setting", params: { name: "gone", time }, path: ["modes", "Home", "mon", 0, "label"] })).toBe(expected);
  });

  it("never translates a mode name, even one written like a day", () => {
    expect(refusalText("en", { key: "yaml_holiday", params: {}, path: ["modes", "mon", "holiday"] }))
      .toBe("Day off: write copy: mon, or day: with its schedules. Where: mon, day off.");
  });

  it("names the day off, numbers schedules and items, and drops a last place already named", () => {
    expect(refusalText("en", { key: "yaml_overlap", params: { a: "8 am", b: "9 am" }, path: ["holiday", "day"] }))
      .toBe("Two schedules overlap: 8 am and 9 am. Where: day off.");
    expect(refusalText("en", { key: "yaml_quotes", params: { name: "state", time: "8 am" }, path: ["mon", 0, "conditions", 1, "state"] }))
      .toBe("state: put quotes around the value. Where: Monday, schedule at 8 am, conditions, item 2.");
    expect(refusalText("en", { key: "yaml_device_id", params: { name: "entity_id" }, path: ["entities", 0, "entity_id"] }))
      .toBe(`${strings("en").yaml_device_id.replace("{name}", "entity_id")} Where: entities, item 1.`);
    expect(refusalText("fr", { key: "yaml_end_needed", params: {}, path: ["tue", 2, "end_label"] }))
      .toBe(`${strings("fr").yaml_end_needed} Emplacement : Mardi, horaire 3, end_label.`);
  });

  it("adds no place when there is none, and names the text itself at its root", () => {
    expect(refusalText("en", { key: "yaml_empty", params: {}, path: [] })).toBe("The text is empty.");
    expect(refusalText("en", { key: "yaml_mapping", params: {}, path: [] })).not.toContain("{name}");
    expect(refusalText("fr", { key: "yaml_list", params: {}, path: [] })).toMatch(/^Le texte : /);
  });

  it("says no place for the refusals that tell where to go instead", () => {
    for (const key of ["yaml_others_dayoff", "yaml_others_follows"] as const) {
      expect(refusalText("fr", { key, params: {}, path: ["holiday"] })).toBe(strings("fr")[key]);
    }
  });

  it("tells how to reach the program's YAML, with Home Assistant's words for the menu", () => {
    for (const lang of ["en", "fr"]) {
      const said = strings(lang).yaml_others_dayoff;
      expect(said).toContain(strings(lang).yaml_edit);
      expect(said).not.toMatch(/faites-le|do it in/i);
    }
  });
});
