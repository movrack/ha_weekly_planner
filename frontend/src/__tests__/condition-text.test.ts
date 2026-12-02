import { describe, expect, it, vi } from "vitest";
import { describeCondition } from "../condition-text";
import { strings } from "../i18n";

const hass = {
  states: {
    "light.salon": { attributes: { friendly_name: "Salon" } },
    "sensor.temp": { attributes: { friendly_name: "Température" } },
    "person.alice": { attributes: { friendly_name: "Alice" } },
    "zone.home": { attributes: { friendly_name: "Maison" } },
    "input_number.seuil": { attributes: { friendly_name: "Seuil" } },
  },
};

const salonOn = { condition: "state", entity_id: "light.salon", state: "on" };

describe("describeCondition", () => {
  it.each<[string, unknown, string, string]>([
    ["state", salonOn, "Salon is on", "Salon est on"],
    ["state, several values", { ...salonOn, state: ["on", "off"] }, "Salon is on or off", "Salon est on ou off"],
    ["state, attribute", { ...salonOn, attribute: "brightness", state: 10 }, "brightness of Salon is 10", "brightness de Salon est 10"],
    ["state, several entities", { ...salonOn, entity_id: ["light.salon", "person.alice"] }, "Salon, Alice is on", "Salon, Alice est on"],
    ["state, for 5 min as text", { ...salonOn, for: "00:05:00" }, "Salon is on for at least 5 min", "Salon est on depuis au moins 5 min"],
    ["state, for as number", { ...salonOn, for: 5400 }, "Salon is on for at least 1 h 30 min", "Salon est on depuis au moins 1 h 30 min"],
    ["state, for as object", { ...salonOn, for: { minutes: 2, seconds: 30 } }, "Salon is on for at least 2 min 30 s", "Salon est on depuis au moins 2 min 30 s"],
    ["numeric above", { condition: "numeric_state", entity_id: "sensor.temp", above: 18 }, "Température is above 18", "Température est au-dessus de 18"],
    ["numeric below", { condition: "numeric_state", entity_id: "sensor.temp", below: 25 }, "Température is below 25", "Température est en dessous de 25"],
    ["numeric between", { condition: "numeric_state", entity_id: "sensor.temp", above: 18, below: 25 }, "Température is between 18 and 25", "Température est entre 18 et 25"],
    ["numeric against an entity", { condition: "numeric_state", entity_id: "sensor.temp", above: "input_number.seuil" }, "Température is above Seuil", "Température est au-dessus de Seuil"],
    ["numeric, for", { condition: "numeric_state", entity_id: "sensor.temp", above: 1, for: 60 }, "Température is above 1 for at least 1 min", "Température est au-dessus de 1 depuis au moins 1 min"],
    ["numeric without bounds", { condition: "numeric_state", entity_id: "sensor.temp" }, "Custom condition", "Condition personnalisée"],
    ["time after", { condition: "time", after: "08:00:00" }, "After 08:00", "Après 08:00"],
    ["time before", { condition: "time", before: "22:30:00" }, "Before 22:30", "Avant 22:30"],
    ["time between", { condition: "time", after: "08:00:00", before: "22:00:00" }, "Between 08:00 and 22:00", "Entre 08:00 et 22:00"],
    ["time with weekdays", { condition: "time", after: "08:00:00", weekday: ["mon", "sat"] }, "After 08:00, days: Monday, Saturday", "Après 08:00, jours : lundi, samedi"],
    ["weekdays only", { condition: "time", weekday: "sun" }, "Days: Sunday", "Jours : dimanche"],
    ["time bound by an entity", { condition: "time", after: "input_number.seuil" }, "After Seuil", "Après Seuil"],
    ["time without anything", { condition: "time" }, "Custom condition", "Condition personnalisée"],
    ["sun after", { condition: "sun", after: "sunrise" }, "After sunrise", "Après le lever du soleil"],
    ["sun before", { condition: "sun", before: "sunset" }, "Before sunset", "Avant le coucher du soleil"],
    ["sun both", { condition: "sun", after: "sunrise", before: "sunset" }, "After sunrise and before sunset", "Après le lever du soleil et avant le coucher du soleil"],
    ["sun with offsets", { condition: "sun", after: "sunset", after_offset: "-00:30:00", before: "sunrise", before_offset: 3600 }, "After sunset (−30 min) and before sunrise (+1 h)", "Après le coucher du soleil (−30 min) et avant le lever du soleil (+1 h)"],
    ["sun without bound", { condition: "sun" }, "Custom condition", "Condition personnalisée"],
    ["zone", { condition: "zone", entity_id: "person.alice", zone: "zone.home" }, "Alice is in Maison", "Alice est dans Maison"],
    ["device", { condition: "device", device_id: "abc", domain: "light", type: "is_on" }, "Device condition", "Condition d’appareil"],
    ["template", { condition: "template", value_template: "{{ true }}" }, "Custom condition: {{ true }}", "Condition personnalisée : {{ true }}"],
    ["template, long text is cut", { condition: "template", value_template: "{{ states('sensor.a') | float > 12.5 and is_state('x','y') }}" }, "Custom condition: {{ states('sensor.a') | float…", "Condition personnalisée : {{ states('sensor.a') | float…"],
    ["template without text", { condition: "template" }, "Custom condition", "Condition personnalisée"],
    ["state without entity or state", { condition: "state" }, "Incomplete condition", "Condition incomplète"],
    ["unknown kind", { condition: "trigger", id: "x" }, "Custom condition", "Condition personnalisée"],
    ["text shorthand", "{{ true }}", "Custom condition", "Condition personnalisée"],
    ["null", null, "Custom condition", "Condition personnalisée"],
    ["empty group", { condition: "and", conditions: [] }, "Custom condition", "Condition personnalisée"],
  ])("%s", (_name, cond, en, fr) => {
    expect(describeCondition(cond, hass, "en")).toBe(en);
    expect(describeCondition(cond, hass, "fr")).toBe(fr);
  });

  it("joins and / or and negates with not", () => {
    const sun = { condition: "sun", after: "sunrise" };
    expect(describeCondition({ condition: "and", conditions: [salonOn, sun] }, hass, "en")).toBe("(Salon is on) and (After sunrise)");
    expect(describeCondition({ condition: "or", conditions: [salonOn, sun] }, hass, "fr")).toBe("(Salon est on) ou (Après le lever du soleil)");
    expect(describeCondition({ condition: "not", conditions: [salonOn] }, hass, "en")).toBe("Opposite of: Salon is on");
    expect(describeCondition({ condition: "not", conditions: [salonOn, sun] }, hass, "fr")).toBe("Contraire de : (Salon est on) ou (Après le lever du soleil)");
  });

  it("puts each part of a group in parentheses, nested or not, and keeps a lone part bare", () => {
    const inner = { condition: "or", conditions: [salonOn, { condition: "template", value_template: "x" }] };
    expect(describeCondition({ condition: "and", conditions: [inner, { condition: "device" }] }, hass, "en"))
      .toBe("((Salon is on) or (Custom condition: x)) and (Device condition)");
    expect(describeCondition({ condition: "not", conditions: [inner] }, hass, "fr")).toBe("Contraire de : (Salon est on) ou (Condition personnalisée : x)");
  });

  it("falls back to the entity id when the entity is unknown or has no name", () => {
    expect(describeCondition({ condition: "state", entity_id: "light.gone", state: "on" }, hass, "en")).toBe("light.gone is on");
    expect(describeCondition({ condition: "state", entity_id: "light.x", state: "on" }, { states: { "light.x": { attributes: {} } } }, "fr")).toBe("light.x est on");
    expect(describeCondition({ condition: "state", state: "on" }, hass, "en")).toBe("Incomplete condition");
  });

  it("ignores unreadable durations and unknown weekdays", () => {
    expect(describeCondition({ ...salonOn, for: "soon" }, hass, "en")).toBe("Salon is on");
    expect(describeCondition({ ...salonOn, for: 0 }, hass, "en")).toBe("Salon is on");
    expect(describeCondition({ condition: "time", weekday: ["xyz"], after: "09:15" }, hass, "en")).toBe("After 09:15");
  });
});

describe("condition texts", () => {
  it("has the same cond_ sentence keys in English and French", () => {
    const keys = (lang: string) => Object.keys(strings(lang)).filter((k) => k.startsWith("cond_")).sort();
    expect(keys("fr")).toEqual(keys("en"));
    for (const k of keys("en")) expect((strings("fr") as unknown as Record<string, string>)[k]).not.toBe("");
  });

  it("keeps the same placeholders in both languages", () => {
    const en = strings("en") as unknown as Record<string, string>, fr = strings("fr") as unknown as Record<string, string>;
    for (const k of Object.keys(en).filter((k) => k.startsWith("cond_")))
      expect((fr[k].match(/\{\w+\}/g) ?? []).sort()).toEqual((en[k].match(/\{\w+\}/g) ?? []).sort());
  });
});

describe("describeCondition: state values as Home Assistant words them", () => {
  const stub = (fn: (s: unknown, v?: string) => string) => ({ ...hass, formatEntityState: fn });
  const presence = { condition: "state", entity_id: "light.salon", state: "on", for: "00:05:00" };
  const words: Record<string, string> = { on: "Activé", off: "Désactivé" };

  it("translates the state through Home Assistant, for each value of the list", () => {
    const h = stub((_s, v) => words[v ?? ""] ?? v ?? "");
    expect(describeCondition(presence, h, "fr")).toBe("Salon est Activé depuis au moins 5 min");
    expect(describeCondition({ ...presence, state: ["on", "off"], for: undefined }, h, "fr")).toBe("Salon est Activé ou Désactivé");
  });
  it("hands Home Assistant the entity state object and the stored value", () => {
    const seen = vi.fn(() => "X");
    describeCondition(salonOn, stub(seen), "en");
    expect(seen).toHaveBeenCalledWith(hass.states["light.salon"], "on");
  });
  it.each([
    ["Home Assistant has no translation function", hass],
    ["the entity is unknown", stub(() => "Activé")],
    ["the translation throws", stub(() => { throw new Error("no"); })],
    ["the translation is empty", stub(() => "")],
  ])("keeps the raw value when %s", (_n, h) => {
    const cond = _n === "the entity is unknown" ? { ...salonOn, entity_id: "light.gone" } : salonOn;
    expect(describeCondition(cond, h, "en")).toBe(`${_n === "the entity is unknown" ? "light.gone" : "Salon"} is on`);
  });
  it("does not translate the value of an attribute", () => {
    const seen = vi.fn(() => "X");
    expect(describeCondition({ ...salonOn, attribute: "mode", state: "on" }, stub(seen), "en")).toBe("mode of Salon is on");
    expect(seen).not.toHaveBeenCalled();
  });
});
