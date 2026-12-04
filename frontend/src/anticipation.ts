// Heating anticipation (#95), card side: which choice applies, why "Automatic" is unavailable, and the dotted zone
// drawn on a bar between the early start and the normal start. The server decides everything; this only reads it.

import { t } from "./i18n";
import { fmtClock, localMinutes } from "./time";
import type { Anticipation, AnticipationPrediction, AnticipationView, Program, Slot } from "./types";

/** Where the choice that applies comes from. */
export type AnticipationOrigin = "slot" | "program" | "global";

/** The choice that applies to a slot: the slot's own, else its program's, else the global switch (as the server does). */
export function effectiveAnticipation(program: Pick<Program, "anticipation">, slot: Pick<Slot, "anticipation"> | null,
  view: Pick<AnticipationView, "config"> | undefined): { choice: Anticipation; origin: AnticipationOrigin } {
  if (slot?.anticipation) return { choice: slot.anticipation, origin: "slot" };
  if (program.anticipation) return { choice: program.anticipation, origin: "program" };
  return { choice: { mode: view?.config?.enabled ? "automatic" : "disabled" }, origin: "global" };
}

/** Why "Automatic" cannot be chosen (translation key), or null when it can. */
export function automaticReason(view: AnticipationView | undefined): "ant_no_ihp" | "ant_ihp_no_device" | "ant_ihp_off" | null {
  if (!view?.ihp_available) return "ant_no_ihp";
  if (!view.devices?.length) return "ant_ihp_no_device";
  if (view.devices.every((d) => !d.enabled)) return "ant_ihp_off";
  return null;
}

/** Only thermostats can be anticipated. */
export const isThermostat = (entityId: string): boolean => entityId.startsWith("climate.");

export const hasThermostat = (entityIds: readonly string[]): boolean => entityIds.some(isThermostat);

/**
 * A lead typed as hours and minutes ("8 h 00", "8h30", "0:45", "1 h"): whole minutes between 0 and 1440, or null when the
 * text is not one. A bare number is refused (hours or minutes?).
 */
export function leadMinutes(text: string): number | null {
  const m = /^(\d{1,2})\s*(?:h|:)\s*(\d{1,2})?$/i.exec(text.trim());
  if (!m) return null;
  const minutes = m[2] === undefined ? 0 : Number(m[2]);
  const total = Number(m[1]) * 60 + minutes;
  return minutes < 60 && total <= 1440 ? total : null;
}

/** Minutes as the field shows them: 480 becomes "8 h 00". */
export const leadText = (minutes: number): string => `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;

/** The choice as saved: `fixed` always carries its lead; an automatic one keeps an optional backup lead. */
export function normalizeChoice(mode: Anticipation["mode"], minutes: number | null | undefined): Anticipation {
  if (mode === "disabled") return { mode };
  if (mode === "fixed") return { mode, minutes: minutes ?? 30 };
  return minutes === null || minutes === undefined ? { mode } : { mode, minutes };
}

/** Dotted zone of a span: minutes of the day where the early start begins, and whether it is running now. */
export interface LeadZone {
  lead: number;
  active: boolean;
  /** An IHP estimate, not confirmed yet: drawn lighter. */
  estimate: boolean;
}

/** An estimate: calculated ahead by IHP and never applied. A fixed lead is known in advance, so it stays firm. */
export const isEstimate = (p: Pick<AnticipationPrediction, "projected" | "source">): boolean => Boolean(p.projected) && p.source === "ihp";

/**
 * IHP answered "start at the slot's time" (the room is already warm enough): the record has `start == at`, lead 0.
 * A fixed lead of 0 min or a missing record is not this: nothing is drawn for them.
 */
export const isNoLead = (p: Pick<AnticipationPrediction, "source" | "start" | "at">): boolean =>
  p.source === "ihp" && Number.isFinite(Date.parse(p.at)) && Date.parse(p.start) >= Date.parse(p.at);

/** Mark of a bar span whose start IHP did not anticipate: null unless such a record matches this device, slot and start. */
export function noLeadMark(predictions: readonly AnticipationPrediction[] | undefined, entityId: string, slotId: string | undefined,
  startMs: number | undefined): { estimate: boolean } | null {
  if (!predictions?.length || !slotId || startMs === undefined) return null;
  const found = predictions.find((p) => p.entity_id === entityId && p.slot_id === slotId && Date.parse(p.at) === startMs);
  return found && isNoLead(found) ? { estimate: isEstimate(found) } : null;
}

/** A tick of the day chart: minute from the start of the window of a start with no lead, firm or estimated. */
export interface ChartNoLead { at: number; estimate: boolean; label?: string | null }

/** Ticks to draw on the chart of one thermostat between `startMs` and `endMs`. */
export function chartNoLead(predictions: readonly AnticipationPrediction[] | undefined, entityId: string, programId: string,
  startMs: number, endMs: number): ChartNoLead[] {
  const out: ChartNoLead[] = [];
  for (const p of predictions ?? []) {
    if (p.entity_id !== entityId || (p.program_id !== undefined && p.program_id !== programId) || !isNoLead(p)) continue;
    const at = Date.parse(p.at);
    if (at < startMs || at >= endMs) continue;
    out.push({ at: (at - startMs) / 60000, estimate: isEstimate(p), label: p.label });
  }
  return out.sort((a, b) => a.at - b.at);
}

/**
 * The zone to draw before a span that starts at `startMs`: from the early start (clamped at the start of the day) to
 * the normal start. Null without a prediction for this device and slot, or when the lead is zero.
 */
export function leadZone(predictions: readonly AnticipationPrediction[] | undefined, entityId: string, slotId: string | undefined,
  startMs: number | undefined, dayStartMs: number): LeadZone | null {
  if (!predictions?.length || !slotId || startMs === undefined) return null;
  const found = predictions.find((p) => p.entity_id === entityId && p.slot_id === slotId && Date.parse(p.at) === startMs);
  if (!found) return null;
  const early = Date.parse(found.start);
  if (!Number.isFinite(early) || early >= startMs) return null;
  const minute = Math.max(0, Math.round((early - dayStartMs) / 60000));
  const normal = Math.round((startMs - dayStartMs) / 60000);
  return minute < normal ? { lead: minute, active: Boolean(found.active), estimate: isEstimate(found) } : null;
}

/** A band of the day chart: minutes from the start of the window, firm or estimated. */
export interface ChartZone { from: number; to: number; estimate: boolean; active: boolean; label?: string | null; start: string; at: string }

/** Bands to draw on the chart of one thermostat between `startMs` and `endMs`: from the early start to the normal start, clipped to the day. */
export function chartZones(predictions: readonly AnticipationPrediction[] | undefined, entityId: string, programId: string,
  startMs: number, endMs: number): ChartZone[] {
  const zones: ChartZone[] = [];
  for (const p of predictions ?? []) {
    if (p.entity_id !== entityId || (p.program_id !== undefined && p.program_id !== programId)) continue;
    const early = Date.parse(p.start), normal = Date.parse(p.at);
    if (!Number.isFinite(early) || !Number.isFinite(normal) || early >= normal || normal <= startMs || early >= endMs) continue;
    zones.push({ from: (Math.max(early, startMs) - startMs) / 60000, to: (Math.min(normal, endMs) - startMs) / 60000,
      estimate: isEstimate(p), active: Boolean(p.active) && !p.completed, label: p.label, start: p.start, at: p.at });
  }
  return zones.sort((a, b) => a.from - b.from);
}

/** What the legend under the bars names: the firm dots, the estimated ones, or nothing (translation keys). */
type LegendKey = "ant_legend" | "ant_legend_firm" | "ant_legend_estimate" | "ant_legend_none";
export function legendKeys(predictions: readonly AnticipationPrediction[] | undefined): LegendKey[] {
  const early = (predictions ?? []).filter((p) => Date.parse(p.start) < Date.parse(p.at));
  const estimates = early.some(isEstimate), firm = early.some((p) => !isEstimate(p));
  const keys: LegendKey[] = estimates ? (firm ? ["ant_legend_firm", "ant_legend_estimate"] : ["ant_legend_estimate"]) : firm ? ["ant_legend"] : [];
  if ((predictions ?? []).some(isNoLead)) keys.push("ant_legend_none");
  return keys;
}

/** Predictions of a slot for the devices shown, newest first, without those already finished on an earlier day. */
export function slotPredictions(predictions: readonly AnticipationPrediction[] | undefined, slotId: string,
  entityIds: readonly string[]): AnticipationPrediction[] {
  return (predictions ?? []).filter((p) => p.slot_id === slotId && entityIds.includes(p.entity_id))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/** What the IHP device select shows for a thermostat: "" found automatically, NONE no device, else the sensor id. */
export const NO_DEVICE = "none";

export function deviceChoice(config: AnticipationView["config"] | undefined, thermostat: string): string {
  const map = config?.ihp_devices ?? {};
  if (!(thermostat in map)) return "";
  return map[thermostat] ?? NO_DEVICE;
}

/** The new `ihp_devices` after a pick: "" back to automatic (key removed), NONE explicit no device (null), else the sensor. */
export function withDevice(map: Record<string, string | null> | undefined, thermostat: string, choice: string): Record<string, string | null> {
  const next = { ...(map ?? {}) };
  if (choice === "") delete next[thermostat];
  else next[thermostat] = choice === NO_DEVICE ? null : choice;
  return next;
}

/** What the slot dialog says of one prediction: one sentence, its state, and the source as a detail. */
export interface PredictionLines {
  /** "Today, the heating starts at 06:20 to be ready at 07:00." */
  planned: string;
  /** An estimate: IHP has not confirmed it, nothing is applied. */
  estimate: boolean;
  /** Actual start, or the state while it has not happened ("Running now", "Planned"). */
  state: string;
  /** The source of the calculation (IHP or fixed), secondary detail. */
  source: string;
  /** A manual change keeps the thermostat as it is until the normal start. */
  manual: string | null;
  active: boolean;
}

export function predictionLines(lang: string, p: AnticipationPrediction, timeZone: string): PredictionLines {
  const clock = (iso: string) => fmtClock(lang, localMinutes(iso, timeZone));
  const source = t(lang, p.source === "ihp" ? "ant_source_ihp" : "ant_source_fixed");
  const estimate = isEstimate(p);
  const none = isNoLead(p);
  const key = none ? (estimate ? "ant_none_estimate" : "ant_none") : estimate ? "ant_estimated" : "ant_planned";
  return {
    estimate,
    planned: t(lang, key, { time: clock(p.start), at: clock(p.at) }),
    state: p.actual_start && !none ? t(lang, "ant_actual", { time: clock(p.actual_start) })
      : t(lang, estimate ? "ant_estimated_state" : p.active ? "ant_active" : "ant_planned_state"),
    source: t(lang, "ant_source_line", { source }),
    manual: p.manual_until ? t(lang, "ant_manual", { time: clock(p.manual_until) }) : null,
    active: p.active && !p.completed,
  };
}

/** Predictions worth showing in the slot dialog: an early start earlier than the normal one, or IHP's "no lead needed". */
export const earlyPredictions = (predictions: readonly AnticipationPrediction[]): AnticipationPrediction[] =>
  predictions.filter((p) => Date.parse(p.start) < Date.parse(p.at) || isNoLead(p));

/** Spoken name of a dotted zone, for the bar. */
export const zoneText = (lang: string, fromMinute: number, toMinute: number, running = false, estimate = false): string =>
  t(lang, estimate ? "ant_zone_estimate" : "ant_zone", { from: fmtClock(lang, fromMinute), to: fmtClock(lang, toMinute) }) + (running ? ` (${t(lang, "ant_zone_running")})` : "");


/** Spoken name of the tick of a start with no lead needed (bar and chart). */
export const noLeadText = (lang: string, minute: number, estimate = false): string =>
  t(lang, estimate ? "ant_none_zone_estimate" : "ant_none_zone", { time: fmtClock(lang, minute) });
