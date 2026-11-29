// Zoom of the time bars (Today, Week, Compare) and of the dial views: pure model, no DOM.
// The window is the visible part [from, to] of the day in minutes; `null` means the whole day.
// The window maths come from chart-zoom.ts; this file adds the day limits, the minimum span and the dial mapping.
import { t } from "./i18n";
import { DAY, fmtClock, fmtDayEnd } from "./time";
import { minuteAt, tickStep, ticksIn, zoomTimeline, type ZoomWindow } from "./chart-zoom";

export type BarWindow = ZoomWindow | null;

/** Narrowest window (minutes). */
export const MIN_SPAN = 60;
/** Factor of one zoom step (button, key). */
export const STEP_FACTOR = 1.5;

const full = (): ZoomWindow => ({ from: 0, to: DAY }); // lazy: DAY is read at call time, not at import
const ok = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const unit = (n: number): number => (ok(n) ? Math.min(1, Math.max(0, n)) : 0.5);

/** Valid window inside [0, DAY] with at least MIN_SPAN; the whole day (or garbage) gives `null`. */
export function clampWindow(w: BarWindow | undefined): BarWindow {
  if (!w || !ok(w.from) || !ok(w.to)) return null;
  const lo = Math.min(w.from, w.to);
  const span = Math.min(DAY, Math.max(MIN_SPAN, Math.max(w.from, w.to) - lo));
  if (span >= DAY) return null;
  const from = Math.min(DAY - span, Math.max(0, lo));
  return { from, to: from + span };
}

/** Same visible window (the whole day equals `null`). */
export function sameWindow(a: BarWindow, b: BarWindow): boolean {
  const x = clampWindow(a), y = clampWindow(b);
  return x === null || y === null ? x === y : x.from === y.from && x.to === y.to;
}

export const spanOf = (w: BarWindow): number => { const c = clampWindow(w); return c ? c.to - c.from : DAY; };

/** Zoom by `scale` (>1 zooms in, <1 out) keeping the minute under `frac` (0..1 of the width) in place. */
export function zoomAround(w: BarWindow, scale: number, frac: number): BarWindow {
  const cur = clampWindow(w) ?? full();
  const f = unit(frac);
  if (!ok(scale) || scale <= 0) return clampWindow(cur);
  const eff = Math.min(scale, (cur.to - cur.from) / MIN_SPAN);
  return clampWindow(zoomTimeline(cur, eff, minuteAt(cur, f), f, DAY));
}

/** Pinch: ratio of the finger distances (now / start), anchored on the pinch centre fraction. */
export const pinchZoom = (w: BarWindow, ratio: number, centerFrac: number): BarWindow => zoomAround(w, ratio, centerFrac);

/** One step in (`dir` > 0) or out (`dir` < 0) around `frac` (default: the centre). */
export const zoomStep = (w: BarWindow, dir: number, frac = 0.5): BarWindow =>
  dir > 0 ? zoomAround(w, STEP_FACTOR, frac) : dir < 0 ? zoomAround(w, 1 / STEP_FACTOR, frac) : clampWindow(w);

/** Wheel: scale for a `deltaY` (up = in). */
export const wheelScale = (deltaY: number): number => (ok(deltaY) ? Math.exp(-Math.max(-400, Math.min(400, deltaY)) * 0.0025) : 1);

/** Pan by minutes (positive = later); stays inside the day. */
export function panBy(w: BarWindow, minutes: number): BarWindow {
  const cur = clampWindow(w);
  if (!cur || !ok(minutes)) return cur;
  return clampWindow({ from: cur.from + minutes, to: cur.to + minutes });
}

/** Pan by a fraction of the visible width (drag distance / track width). */
export function panByFraction(w: BarWindow, frac: number): BarWindow {
  const cur = clampWindow(w);
  return cur && ok(frac) ? panBy(cur, frac * (cur.to - cur.from)) : cur;
}

export const resetWindow = (): BarWindow => null;

/** Position of a minute in % of the window width; out of the window gives `null`, or the edge with `clamp`. */
export function minutePct(w: BarWindow, minute: number, clamp = false): number | null {
  if (!ok(minute)) return null;
  const c = clampWindow(w) ?? full();
  const p = (minute - c.from) / (c.to - c.from) * 100;
  if (p >= 0 && p <= 100) return p;
  return clamp ? (p < 0 ? 0 : 100) : null;
}

/** Fraction (0..1) of the width of a point, to anchor a gesture; the minute under it is `minuteAt`. */
export const minuteUnder = (w: BarWindow, frac: number): number => minuteAt(clampWindow(w) ?? full(), unit(frac));

/** Axis labels following the zoom: round step and the minutes inside the window. */
export function axisTicks(w: BarWindow, maxLabels = 8.5): { step: number; ticks: number[] } {
  const c = clampWindow(w) ?? full();
  const step = tickStep(c.to - c.from, maxLabels);
  return { step, ticks: ticksIn(c, step) };
}

/** Display rounding of a window bound: 15 minutes (the bounds themselves stay exact). */
export const roundQuarter = (minute: number): number => Math.round(minute / 15) * 15;

const clockAt = (lang: string, minute: number): string => (minute >= DAY ? fmtDayEnd(lang) : fmtClock(lang, minute));

/** Text of the visible window ("7 h – 11 h", bounds rounded to 15 minutes); empty when the whole day is shown. */
export function windowLabel(lang: string, w: BarWindow): string {
  const c = clampWindow(w);
  return c ? t(lang, "chart_zoom_window", { from: clockAt(lang, roundQuarter(c.from)), to: clockAt(lang, roundQuarter(c.to)) }) : "";
}

/** Sentence of the visible window ("Showing 7 am to 2 pm"), rounded to 15 minutes; empty when the whole day is shown. */
export function rangeText(lang: string, w: BarWindow): string {
  const c = clampWindow(w);
  return c ? t(lang, "bar_zoom_range", { from: clockAt(lang, roundQuarter(c.from)), to: clockAt(lang, roundQuarter(c.to)) }) : "";
}

/** A length in hours ("8 hours", "1 h 30 min"), rounded to 15 minutes. */
export function spanText(lang: string, minutes: number): string {
  const m = Math.max(15, roundQuarter(minutes));
  const h = Math.floor(m / 60);
  if (m % 60) return t(lang, "bar_zoom_span_hm", { h: String(h), m: String(m % 60).padStart(2, "0") });
  return h === 1 ? t(lang, "bar_zoom_span_1h") : t(lang, "bar_zoom_span_h", { n: String(h) });
}

/** Text near a zoomed dial ("Zoomed dial: 8 h to 4 pm, one turn = 8 hours"); empty when the whole day is shown. */
export function dialText(lang: string, w: BarWindow): string {
  const c = clampWindow(w);
  return c ? t(lang, "bar_zoom_dial", { from: clockAt(lang, roundQuarter(c.from)), to: clockAt(lang, roundQuarter(c.to)), span: spanText(lang, c.to - c.from) }) : "";
}

/** Is any of the spans (at least partly) inside the window? Always true without a window. */
export function anySeen(spans: ReadonlyArray<{ start: number; end: number; marker?: boolean }>, w: BarWindow): boolean {
  const c = clampWindow(w);
  return !c || spans.some((s) => spanSeen(s, c));
}

/** Is this span inside the window (a marker or an empty span: its minute)? */
export function spanSeen(s: { start: number; end: number; marker?: boolean }, c: { from: number; to: number }): boolean {
  return s.marker || s.end <= s.start ? s.start >= c.from && s.start <= c.to : s.end > c.from && s.start < c.to;
}

/** Announcement of the zoomed state ("Zoomed: 7 h – 11 h"); empty when the whole day is shown. */
export function zoomAnnouncement(lang: string, w: BarWindow): string {
  const c = clampWindow(w);
  return c ? t(lang, "bar_zoom_state", { window: windowLabel(lang, c) }) : t(lang, "bar_zoom_full");
}

/** True when the part of [start, end] inside the window is at least `labelPx` wide on a track of `trackPx`. */
export function labelFits(w: BarWindow, start: number, end: number, trackPx: number, labelPx: number): boolean {
  if (![start, end, trackPx, labelPx].every(ok) || trackPx <= 0) return false;
  const c = clampWindow(w) ?? full();
  const visible = Math.min(end, c.to) - Math.max(start, c.from);
  return visible > 0 && visible / (c.to - c.from) * trackPx >= labelPx;
}

// --- Dial (radial, radial_12h): the visible window takes the whole turn ---

/** Turn (0..1 from the top, clockwise) of a minute; the window fills the turn. `period`: 1440, or 720 for radial_12h unzoomed. */
export function dialTurn(w: BarWindow, minute: number, period = DAY): number | null {
  if (!ok(minute)) return null;
  const c = clampWindow(w);
  if (!c) return (((minute % period) + period) % period) / period;
  const f = (minute - c.from) / (c.to - c.from);
  return f >= 0 && f <= 1 ? f : null;
}

/** Minute under a turn; inverse of `dialTurn` (unzoomed: `turn` of the period; zoomed: inside the window). */
export function dialMinute(w: BarWindow, turn: number, period = DAY): number {
  const f = unit(turn);
  const c = clampWindow(w);
  return c ? minuteAt(c, f) : f * period;
}

/** Angle in radians (0 = top, clockwise) of a minute on the dial. */
export const dialAngle = (w: BarWindow, minute: number, period = DAY): number | null => {
  const f = dialTurn(w, minute, period);
  return f === null ? null : f * 2 * Math.PI;
};

/** Minute under an angle in radians (0 = top, clockwise). */
export const dialMinuteAtAngle = (w: BarWindow, angle: number, period = DAY): number =>
  dialMinute(w, ok(angle) ? ((angle / (2 * Math.PI)) % 1 + 1) % 1 : 0, period);
