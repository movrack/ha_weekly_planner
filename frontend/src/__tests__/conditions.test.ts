import { describe, expect, it, vi } from "vitest";
import { isConditional, lightMark, lightOf, lightSentence, subscribeConditionLights } from "../conditions";
import { strings } from "../i18n";
import type { ConditionLight, ConditionLightState, ConditionLightsPayload, HomeAssistant } from "../types";

const cond = [{ condition: "state", entity_id: "person.a", state: "home" }] as never;
const STATES: ConditionLightState[] = ["will_start", "started", "false_now", "skipped", "invalid"];
const payload: ConditionLightsPayload = {
  date: "2026-12-02", programs: { p1: { slots: { s1: { state: "started", at: "x" } } } },
};

describe("conditional slot detection", () => {
  it.each([
    ["neither list", undefined, undefined, false],
    ["both lists empty", [], [], false],
    ["the program list", cond, [], true],
    ["the slot list", [], cond, true],
    ["both lists", cond, cond, true],
  ])("with %s the slot is conditional: %s", (_n, program, slot, expected) => {
    expect(isConditional({ conditions: program as never }, { conditions: slot as never })).toBe(expected);
  });
});

describe("light of a slot", () => {
  const program = { id: "p1", conditions: cond }, slot = { id: "s1" };
  it("finds the light by program and slot", () => { expect(lightOf(program, slot, payload)?.state).toBe("started"); });
  it.each([
    ["no payload yet", program, slot, undefined],
    ["an unknown program", { id: "p2", conditions: cond }, slot, payload],
    ["an unknown slot", program, { id: "s2" }, payload],
    ["a slot that is not conditional", { id: "p1", conditions: [] as never }, slot, payload],
  ])("has no light for %s", (_n, p, s, lights) => { expect(lightOf(p, s, lights)).toBeUndefined(); });
});

describe("light marks", () => {
  it.each([
    ["will_start", "✓", "check-outline", "--secondary-text-color"],
    ["started", "✓", "check-solid", "--success-color"],
    ["false_now", "✗", "cross-outline", "--error-color"],
    ["skipped", "✗", "cross-solid", "--error-color"],
    ["invalid", "✗", "cross-warning", "--error-color"],
  ] as const)("%s shows %s in shape %s with colour %s", (state, mark, shape, color) => {
    expect(lightMark(state)).toEqual({ mark, shape, color });
  });
  it("gives every state its own shape, so colour is never the only difference", () => {
    expect(new Set(STATES.map((s) => lightMark(s).shape)).size).toBe(STATES.length);
  });
});

describe("light sentences", () => {
  const sentence = (state: ConditionLightState, lang = "en", reason?: ConditionLight["reason"]) =>
    lightSentence(lang, { state, reason, at: "x" });
  it.each([
    ["will_start", "Will start (from the current state; time and sun conditions are read at the start)", "Démarrera (selon l’état actuel ; les conditions d’heure et de soleil sont lues au début)"],
    ["started", "Started", "Démarré"],
    ["false_now", "Condition false right now", "Condition fausse maintenant"],
    ["skipped", "Skipped today", "Sauté aujourd’hui"],
    ["invalid", "Invalid condition", "Condition invalide"],
  ] as const)("says %s in both languages", (state, en, fr) => {
    expect(sentence(state)).toBe(en);
    expect(sentence(state, "fr")).toBe(fr);
  });
  it.each([
    ["en", { kind: "false", index: 0, type: "state", entity_id: "person.a" }, "Skipped today · Rule 1 is not met (person.a)"],
    ["en", { kind: "false", index: 2, type: "time" }, "Skipped today · Rule 3 is not met"],
    ["en", { kind: "invalid", index: 1, type: "device", entity_id: "light.x" }, "Skipped today · Rule 2 needs fixing (light.x)"],
    ["en", { kind: "invalid", index: 0, type: "template" }, "Skipped today · Rule 1 needs fixing"],
    ["fr", { kind: "false", index: 0, type: "state", entity_id: "person.a" }, "Sauté aujourd’hui · La condition 1 n’est pas remplie (person.a)"],
    ["fr", { kind: "invalid", index: 1, type: "sun" }, "Sauté aujourd’hui · Condition 2 à corriger"],
  ] as const)("adds the reason in %s: %j", (lang, reason, expected) => {
    expect(sentence("skipped", lang, reason as ConditionLight["reason"])).toBe(expected);
  });
});

describe("light sentences, wording", () => {
  it("never shows a raw condition type name such as (state) or (template)", () => {
    const text = lightSentence("en", { state: "skipped", at: "x", reason: { kind: "false", index: 0, type: "template" } });
    expect(text).not.toMatch(/template|state/);
  });
});

describe("translations", () => {
  it("has the same keys in English and French, none empty, with the same placeholders", () => {
    const en = strings("en") as Record<string, unknown>, fr = strings("fr") as Record<string, unknown>;
    expect(Object.keys(fr).sort()).toEqual(Object.keys(en).sort());
    const holes = (v: unknown) => String(v).match(/\{\w+\}/g)?.sort().join() ?? "";
    for (const key of Object.keys(en).filter((k) => k.startsWith("cond_light_") || k.startsWith("cond_reason_"))) {
      expect(String(fr[key]).length, key).toBeGreaterThan(0);
      expect(holes(fr[key]), key).toBe(holes(en[key]));
    }
  });
});

describe("light subscription", () => {
  const setup = () => {
    let push!: (p: ConditionLightsPayload) => void;
    const stop = vi.fn();
    const subscribeMessage = vi.fn((cb: typeof push, _msg: unknown) => { push = cb; return Promise.resolve(stop); });
    return { hass: { connection: { subscribeMessage } } as unknown as HomeAssistant, subscribeMessage, stop, push: (p: ConditionLightsPayload) => push(p) };
  };
  it("subscribes to the conditions channel and forwards each payload", () => {
    const s = setup(), listener = vi.fn();
    subscribeConditionLights(s.hass, listener);
    expect(s.subscribeMessage.mock.calls[0][1]).toEqual({ type: "weekly_planner/conditions/subscribe" });
    s.push(payload);
    expect(listener).toHaveBeenCalledWith(payload);
  });
  it("stops the subscription and ignores later payloads after unsubscribing", async () => {
    const s = setup(), listener = vi.fn();
    const off = subscribeConditionLights(s.hass, listener);
    off();
    await Promise.resolve(); await Promise.resolve();
    expect(s.stop).toHaveBeenCalledTimes(1);
    s.push(payload);
    expect(listener).not.toHaveBeenCalled();
  });
  it("survives a failed subscription", async () => {
    const hass = { connection: { subscribeMessage: () => Promise.reject(new Error("x")) } } as unknown as HomeAssistant;
    const off = subscribeConditionLights(hass, vi.fn());
    await Promise.resolve();
    expect(() => off()).not.toThrow();
  });
});
