// Project the day bar's resolved spans onto one 24-hour or two concentric 12-hour rings.
import type { BarSpan } from "./components/day-bar";
import { clampWindow, dialAngle, type BarWindow } from "./bar-zoom";

export interface RadialSegment {
  /** Original span, retaining its label, colour and true endpoint metadata. */
  source: BarSpan;
  /** Absolute minutes of the visible piece; markers have equal start/end. */
  start: number;
  end: number;
  /** Fraction of a clockwise turn from the top of this ring. */
  offset: number;
  /** Fraction of a turn occupied by this piece; zero for a one-shot marker. */
  fraction: number;
  /** In double mode, 0 is 00:00–12:00 (inner), 1 is 12:00–24:00 (outer). */
  ring: 0 | 1;
}

const DAY = 1440;
const HALF_DAY = DAY / 2;

/** With a zoom window the dial has ONE ring (the whole turn is the window); `double` is ignored. */
export function radialSegments(spans: readonly BarSpan[], double = false, window: BarWindow = null): RadialSegment[] {
  const w = clampWindow(window);
  if (w) return zoomedSegments(spans, w.from, w.to);
  const period = double ? HALF_DAY : DAY;
  const out: RadialSegment[] = [];
  for (const source of spans) {
    if (source.ignored || !Number.isFinite(source.start) || !Number.isFinite(source.end)) continue;
    if (source.marker) {
      if (source.start < 0 || source.start >= DAY) continue;
      const ring = double && source.start >= HALF_DAY ? 1 : 0;
      out.push({ source, start: source.start, end: source.start,
        offset: (source.start - ring * period) / period, fraction: 0, ring });
      continue;
    }
    const start = Math.max(0, source.start);
    const end = Math.min(DAY, source.end);
    if (end <= start) continue;
    const rings: (0 | 1)[] = double ? [0, 1] : [0];
    for (const ring of rings) {
      const ringStart = ring * period;
      const pieceStart = Math.max(start, ringStart);
      const pieceEnd = Math.min(end, ringStart + period);
      if (pieceEnd <= pieceStart) continue;
      out.push({ source, start: pieceStart, end: pieceEnd,
        offset: (pieceStart - ringStart) / period,
        fraction: (pieceEnd - pieceStart) / period, ring });
    }
  }
  return out;
}

function zoomedSegments(spans: readonly BarSpan[], from: number, to: number): RadialSegment[] {
  const size = to - from;
  const out: RadialSegment[] = [];
  for (const source of spans) {
    if (source.ignored || !Number.isFinite(source.start) || !Number.isFinite(source.end)) continue;
    if (source.marker) {
      if (source.start < from || source.start > to) continue;
      out.push({ source, start: source.start, end: source.start, offset: (source.start - from) / size, fraction: 0, ring: 0 });
      continue;
    }
    const start = Math.max(from, source.start);
    const end = Math.min(to, source.end);
    if (end <= start) continue;
    out.push({ source, start, end, offset: (start - from) / size, fraction: (end - start) / size, ring: 0 });
  }
  return out;
}

/** Real endpoints: noon ends on the inner ring and starts on the outer ring. */
export function radialPosition(minute: number, double = false, end = false, window: BarWindow = null): { x: number; y: number } {
  if (clampWindow(window)) {
    const a = dialAngle(window, minute) ?? 0;
    return { x: 160 + 112 * Math.sin(a), y: 160 - 112 * Math.cos(a) };
  }
  const period = double ? HALF_DAY : DAY;
  const ring = double && (minute > HALF_DAY || (minute === HALF_DAY && !end)) ? 1 : 0;
  const radius = double && ring === 0 ? 78 : 112;
  const angle = (minute - ring * period) / period * 2 * Math.PI - Math.PI / 2;
  return { x: 160 + radius * Math.cos(angle), y: 160 + radius * Math.sin(angle) };
}

type DialRect = { left: number; top: number; width: number; height: number };
const turnAt = (x: number, y: number, r: DialRect): number =>
  ((Math.atan2(y - r.top - r.height / 2, x - r.left - r.width / 2) + Math.PI / 2) / (2 * Math.PI) + 1) % 1;

export function radialPointerMinute(x: number, y: number, r: DialRect, double = false, window: BarWindow = null): number {
  const w = clampWindow(window);
  if (w) return w.from + turnAt(x, y, r) * (w.to - w.from);
  const distance = Math.hypot((x - r.left - r.width / 2) * 320 / r.width, (y - r.top - r.height / 2) * 320 / r.height);
  return turnAt(x, y, r) * (double ? HALF_DAY : DAY) + (double && distance >= 95 ? HALF_DAY : 0);
}

/** Signed displacement across midnight; changing rings never jumps twelve hours. */
export function radialDelta(x0: number, y0: number, x: number, y: number, r: DialRect, double = false, window: BarWindow = null): number {
  const w = clampWindow(window);
  const turns = turnAt(x, y, r) - turnAt(x0, y0, r);
  return (turns > .5 ? turns - 1 : turns < -.5 ? turns + 1 : turns) * (w ? w.to - w.from : double ? HALF_DAY : DAY);
}
