// Conditional slots on the card (spec § 5.6 "Carte", #62): detection, the ✓/✗ light and its sentence. Pure, but the subscription.

import { t } from "./i18n";
import type { ConditionLight, ConditionLightState, ConditionLightsPayload, HomeAssistant, Program, Slot } from "./types";

/** Round mark and shape of a light: the shape carries the meaning, colour only repeats it (colour-blind safe). */
export interface LightMark {
  mark: "✓" | "✗";
  /** `check`/`cross` in an outline ring (not decided yet or false now), solid (decided), warning (cannot be evaluated). */
  shape: "check-outline" | "check-solid" | "cross-outline" | "cross-solid" | "cross-warning";
  /** CSS custom property of the colour; `--secondary-text-color` is the neutral of a slot that has not started yet. */
  color: "--success-color" | "--error-color" | "--secondary-text-color";
}

const MARKS: Record<ConditionLightState, LightMark> = {
  will_start: { mark: "✓", shape: "check-outline", color: "--secondary-text-color" },
  started: { mark: "✓", shape: "check-solid", color: "--success-color" },
  false_now: { mark: "✗", shape: "cross-outline", color: "--error-color" },
  skipped: { mark: "✗", shape: "cross-solid", color: "--error-color" },
  invalid: { mark: "✗", shape: "cross-warning", color: "--error-color" },
};

/** A slot is conditional when its program's list or its own list is not empty. */
export function isConditional(program: Pick<Program, "conditions">, slot: Pick<Slot, "conditions">): boolean {
  return Boolean(program.conditions?.length || slot.conditions?.length);
}

/** The light of a slot, or undefined (not conditional, not of today, or not computed yet). */
export function lightOf(
  program: Pick<Program, "id" | "conditions">, slot: Pick<Slot, "id" | "conditions">,
  lights: ConditionLightsPayload | undefined,
): ConditionLight | undefined {
  if (!isConditional(program, slot)) return undefined;
  return lights?.programs[program.id]?.slots[slot.id];
}

export const lightMark = (state: ConditionLightState): LightMark => MARKS[state];

/** One sentence for the bubble and the spoken reading: the state, then the reason when there is one. */
export function lightSentence(lang: string, light: ConditionLight): string {
  const state = t(lang, `cond_light_${light.state}`);
  const why = light.reason;
  if (!why) return state;
  const entity = why.entity_id;
  const key = `cond_reason_${why.kind}${entity ? "_entity" : ""}` as
    "cond_reason_false" | "cond_reason_false_entity" | "cond_reason_invalid" | "cond_reason_invalid_entity";
  return `${state} · ${t(lang, key, { n: String(why.index + 1), type: why.type, entity: entity ?? "" })}`;
}

/** What a screen reader says of the light of a bar slot; a skipped slot says it is greyed (never read like "skip next"). */
export function lightSpeech(lang: string, light: ConditionLight): string {
  return t(lang, light.state === "skipped" ? "bar_cond_skipped" : "bar_cond_light", { text: lightSentence(lang, light) });
}

/** Subscribes to the lights (read only; the server pushes when one changes). Returns the unsubscribe function. */
export function subscribeConditionLights(
  hass: HomeAssistant, listener: (payload: ConditionLightsPayload) => void,
): () => void {
  let closed = false;
  const pending = hass.connection.subscribeMessage<ConditionLightsPayload>(
    (payload) => { if (!closed) listener(payload); }, { type: "weekly_planner/conditions/subscribe" });
  pending.catch(() => undefined);
  return () => {
    closed = true;
    pending.then((unsub) => unsub()).catch(() => undefined);
  };
}

/**
 * The message of a save the server refused because of a condition (too many, too deep, trigger, written wrongly,
 * administrators only), or "" for any other error. The server's text is already in the user's language and every
 * one of those texts says "condition".
 */
export function conditionError(err: unknown): string {
  const message = (err as { message?: unknown } | null)?.message;
  return typeof message === "string" && /condition/i.test(message) ? message : "";
}
