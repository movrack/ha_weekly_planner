// A 24-hour bar of colored slots (read-only). Used in the week view and the day view.

import { readableOn, tokenStyles } from "../styles";
import { LitElement, css, html, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import "./tip";
import { strings, t } from "../i18n";
import { DAY, fmtClock, fmtDayEnd } from "../time";
import type { ConditionLight, TimeSpec } from "../types";
import { lightMark, lightSentence, lightSpeech } from "../conditions";
import { selectedTimeText } from "../selected-time";
import { noLeadText, zoneText } from "../anticipation";
import { anySeen, axisTicks, clampWindow, labelFits, minutePct, spanSeen, zoomAnnouncement, type BarWindow } from "../bar-zoom";
import { ZoomController } from "../bar-zoom-controller";

export interface BarSpan {
  start: number; // minutes 0–1440
  end: number;
  color: string;
  label: string;
  sun?: boolean;
  /** The start / end of this span follows the sun: which icon to draw there (sunrise side or sunset side). */
  startSun?: "up" | "down" | null;
  endSun?: "up" | "down" | null;
  /** The start / end as stored (for the tooltip of the sun icon: event and offset). */
  startSpec?: TimeSpec | null;
  endSpec?: TimeSpec | null;
  /** When the start / end has a random delay: its time before the delay (sun, offset and bounds only), for the tooltip. */
  startBase?: number | null;
  endBase?: number | null;
  ignored?: string | null;
  /** Slot this span comes from (spill: the part of the previous day's slot that crosses midnight). */
  slotId?: string;
  /** Setting (label id) of the span. */
  labelId?: string;
  /** Start / stop slot (issue #93): colour and id of the setting sent at the end; the span is drawn half and half. */
  endColor?: string;
  endLabelId?: string;
  spill?: boolean;
  /** The program is paused: planned but not applied, drawn hatched (same colours, diagonal stripes). */
  paused?: boolean;
  /** Heating anticipation (#95): minute of the early start; dots of this span's colour are drawn from there to its start. */
  lead?: number;
  /** The anticipation runs now (the dots are stronger). */
  leadActive?: boolean;
  /** The lead is an IHP estimate (not confirmed yet): drawn with hollow, lighter dots. */
  leadEstimate?: boolean;
  /** IHP answered "no lead needed" (the room is already warm enough): a thin tick is drawn at the start. */
  noLead?: boolean;
  /** The "no lead" answer is an estimate: the tick is hollow with a dashed outline. */
  noLeadEstimate?: boolean;
  /** Light of a conditional slot of today (spec § 5.6): drawn as a round ✓/✗ whose shape carries the state. */
  light?: ConditionLight;
  /** Skipped today by its conditions: stays on the bar, greyed (distinct from `ignored`, `paused` and "skip next"), reason in the bubble. */
  skipped?: boolean;
  /** A one-shot (no end): drawn as a small marker. */
  marker?: boolean;
  /** Real instants (ms) of the resolved start / end, when the span comes from a resolved preview (absent from the fallbacks). */
  startMs?: number;
  endMs?: number | null;
}

/** Visible transitions between distinct schedules; paint order decides overlapping spans. */
export function scheduleBoundaries(spans: readonly BarSpan[]): { minute: number; color: string }[] {
  const events = new Map<number, { index: number; start: boolean }[]>();
  spans.forEach((s, index) => {
    if (s.ignored || s.marker || !Number.isFinite(s.start) || !Number.isFinite(s.end) || s.end <= s.start) return;
    const start = Math.max(0, s.start), end = Math.min(DAY, s.end);
    if (end <= start) return;
    for (const [minute, begins] of [[start, true], [end, false]] as const) {
      const at = events.get(minute) ?? [];
      at.push({ index, start: begins });
      events.set(minute, at);
    }
  });
  const active = new Set<number>();
  const out: { minute: number; color: string }[] = [];
  let before: BarSpan | undefined;
  for (const [minute, changes] of [...events].sort(([a], [b]) => a - b)) {
    for (const e of changes) {
      if (e.start) active.add(e.index);
      else active.delete(e.index);
    }
    const after = active.size ? spans[Math.max(...active)] : undefined;
    if (before && after && before !== after && (before.slotId === undefined || before.slotId !== after.slotId)) {
      out.push({ minute, color: readableOn(after.color).fg });
    }
    before = after;
  }
  return out;
}

/** Icon side of a time that follows the sun: sunrise side ("up") or sunset side ("down"), null for a fixed time. */
export function sunDir(spec: { time: string } | { sun: string } | null | undefined): "up" | "down" | null {
  if (!spec || !("sun" in spec)) return null;
  return spec.sun === "sunrise" || spec.sun === "dawn" ? "up" : "down";
}

/**
 * Text of a sun icon, short: "Sunset + 30 min · 5:55 pm" (the time is the resolved one). With a random delay: the sun time and the
 * delay, "Sunset · 4:55 pm + 19 min" (without the time before it: "Sunset, random · 5:14 pm"). A bound is named only when it
 * decides the time ("Sunset, not before 5:15 pm · 5:15 pm").
 */
export function sunTip(lang: string, spec: TimeSpec | null | undefined, minutes: number, base?: number | null): string {
  if (!spec || !("sun" in spec)) return "";
  const offset = spec.offset ?? 0;
  const name = strings(lang)[`sun_${spec.sun}` as "sun_sunset"] ?? spec.sun;
  const off = offset ? ` ${offset > 0 ? "+" : "-"} ${Math.abs(offset)} min` : "";
  if (spec.random_minutes) {
    return typeof base === "number"
      ? `${name}${off} · ${fmtClock(lang, base)}\n${t(lang, "sun_delay", { n: String(spec.random_minutes) })}`
      : `${name}${off}, ${t(lang, "sun_random_word")} · ${fmtClock(lang, minutes)}`;
  }
  const at = (v: string | undefined) => { if (!v) return null; const [h, m] = v.split(":").map(Number); return h * 60 + m; };
  const bound = at(spec.earliest) === minutes ? t(lang, "sun_bound_earliest", { time: fmtClock(lang, minutes) })
    : at(spec.latest) === minutes ? t(lang, "sun_bound_latest", { time: fmtClock(lang, minutes) }) : "";
  return `${name}${off}${bound ? `, ${bound}` : ""} · ${fmtClock(lang, minutes)}`;
}

/** Text of the "now" icon: "Now · 2:05 pm". */
export const nowTip = (lang: string, minutes: number): string => `${t(lang, "now")} · ${fmtClock(lang, minutes)}`;

/** Width (px) a light takes at the start of its span. */
const LIGHT_ROOM = 24;

@customElement("wp-day-bar")
export class WpDayBar extends LitElement {
  @property({ attribute: false }) spans: BarSpan[] = [];
  @property({ type: Number }) now: number | null = null;
  @property({ type: Boolean }) thin = false;
  @property({ type: Boolean, attribute: "show-hours" }) showHours = false;
  /** The markers are out of the tab order (the bar sits in a button whose name already lists them). */
  @property({ type: Boolean, attribute: "no-tab" }) noTab = false;
  /** The "now" line without its clock icon (stacked bars: only the first one of a group carries the icon). */
  @property({ type: Boolean, attribute: "no-clock" }) noClock = false;
  /** Hour lines inside the bar at 6, 12 and 18 h, behind the slots. */
  @property({ type: Boolean }) notches = false;
  /** Taller bar (direct editing). */
  @property({ type: Boolean }) tall = false;
  /** Language of the texts (set by the card). */
  @property() lang = "en";
  /** Device the bar belongs to: said by the "now" marker so that several bars do not read the same. */
  @property({ attribute: "device-name" }) deviceName = "";

  /** Visible part of the day (zoom); `null` = the whole day. Everything is drawn to this scale and clipped to it. */
  @property({ attribute: false }) window: BarWindow = null;
  /** Gestures (pinch, drag, Ctrl + wheel, keys) change the window: the bar then sends `window-change`; the view that owns the window applies it. */
  @property({ type: Boolean, reflect: true }) zoomable = false;

  readonly zoom = new ZoomController(this);

  /** Rectangle of the drawn track (anchor of the gestures). */
  zoomTrack(): { left: number; width: number } {
    const r = (this.renderRoot?.querySelector?.(".wrap") ?? this).getBoundingClientRect();
    return { left: r.left, width: r.width };
  }

  @state() private _width = 0;
  private _ro?: ResizeObserver;

  connectedCallback(): void {
    super.connectedCallback();
    if (typeof ResizeObserver !== "undefined") {
      this._ro = new ResizeObserver((entries) => {
        const w = Math.round(entries[0]?.contentRect.width ?? 0);
        if (w !== this._width) this._width = w;
      });
      this._ro.observe(this);
    }
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this._ro?.disconnect();
  }

  /** Position (% of the width) of a minute: the whole day without a window, else the window; null outside it. */
  private _at(m: number): number | null {
    return clampWindow(this.window) ? minutePct(this.window, m) : (m / DAY) * 100;
  }

  /** Is this span (at least partly) inside the window? Always true without a window. */
  private _seen(s: BarSpan): boolean {
    const w = clampWindow(this.window);
    if (!w) return true;
    return spanSeen(s, w);
  }

  /**
   * Where the label of a span is drawn (left and width in % of the span), or null when it does not fit (never cut
   * off). Crossed by the "now" line, it goes in the wider side of the span, if that side is wide enough.
   */
  private _labelBox(s: BarSpan): { left: number; width: number; text: string } | null {
    if (this.thin || this._width <= 0) return null;
    const w = clampWindow(this.window);
    if (w && !this._seen(s)) return null;
    const vs = w ? Math.max(s.start, w.from) : s.start; // visible part of the span
    const ve = w ? Math.min(s.end, w.to) : s.end;
    // the light sits at the start of the span: the name starts after it
    let from = s.light && this._width > 0 && !this._lightNarrow(s) ? Math.min(ve, vs + (LIGHT_ROOM / this._width) * (w ? w.to - w.from : DAY)) : vs;
    let to = ve;
    const now = this.now;
    if (now !== null && now > s.start - 20 && now < s.end + 20) {
      const gap = 20; // minutes kept clear on each side of the line
      if (now - s.start >= s.end - now) to = Math.min(ve, now - gap);
      else from = Math.max(vs, now + gap);
    }
    // Room needed: about 7 px per character, the sun icon and the padding. A name too long for the room
    // ("Comfort (19 °C)") gives up its closing bracket ("Comfort") before giving up altogether.
    const room = ((to - from) / (w ? w.to - w.from : DAY)) * this._width;
    const needFor = (text: string) => Math.max(40, text.length * 7 + 14);
    const short = s.label.replace(/\s*[(（][^()（）]*[)）]\s*$/, "").trim();
    const fits = (text: string) => w ? labelFits(w, from, to, this._width, needFor(text)) : room >= needFor(text);
    const text = fits(s.label) ? s.label : short && short !== s.label && fits(short) ? short : null;
    if (text === null) return null;
    const span = Math.max(ve - vs, 1);
    return { left: ((from - vs) / span) * 100, width: ((to - from) / span) * 100, text };
  }

  /** Pixels a light needs at the start of its span (18 px disc and a little air). */
  private _lightNarrow(s: BarSpan): boolean {
    if (this.thin) return true;
    if (this._width <= 0) return false; // not measured yet: draw it
    const w = clampWindow(this.window);
    const vs = w ? Math.max(s.start, w.from) : s.start;
    const ve = w ? Math.min(s.end, w.to) : s.end;
    return ((Math.max(ve - vs, 5)) / (w ? w.to - w.from : DAY)) * this._width < LIGHT_ROOM + 8;
  }

  /** What the bubble of a span says: the name, then its light and the reason (the fallback of a span too narrow for the light). */
  private _bubbleText(s: BarSpan): string {
    return s.light ? `${s.label}\n${lightSentence(this.lang, s.light)}` : s.label;
  }

  /** The round lights of the conditional slots; a span too narrow keeps only an invisible target with the same bubble (Q11). */
  private _lights() {
    return this.spans.filter((s) => s.light && !s.ignored && this._seen(s)).map((s) => {
      const w = clampWindow(this.window);
      const vs = w ? Math.max(s.start, w.from) : s.start;
      const at = `left:calc(${this._at(vs) ?? 0}% + ${LIGHT_ROOM / 2}px)`;
      if (this._lightNarrow(s)) {
        return this.thin ? nothing : html`<wp-tip class="lighttip" through ?passive=${this.tall} ?no-tab=${this.noTab} text=${s.marker ? `${this._bubbleText(s)} · ${fmtClock(this.lang, s.start)}` : this._bubbleText(s)}
          style=${`left:clamp(12px, ${this._at(vs) ?? 0}%, calc(100% - 12px))`}></wp-tip>`;
      }
      const m = lightMark(s.light!.state);
      return html`<wp-tip class="lightic" ?passive=${this.tall} ?no-tab=${this.noTab} text=${this._bubbleText(s)} label=${lightSpeech(this.lang, s.light!)} style=${at}>
        <span class="light ${m.shape}" data-shape=${m.shape} style="--lc:var(${m.color})" aria-hidden="true">${m.mark}</span></wp-tip>`;
    });
  }

  /** Sun icons at the start / end of the spans that follow the sun (visible even when the label does not fit). */
  private _sunIcons() {
    const icons: { m: number; dir: "up" | "down"; spec?: TimeSpec | null; label?: string; base?: number | null }[] = [];
    for (const s of this.spans) {
      // a one-shot is only a thin line: its icon also says what it does
      if (s.startSun) icons.push({ m: s.start, dir: s.startSun, spec: s.startSpec, base: s.startBase, label: s.marker ? s.label : undefined });
      if (s.endSun && s.end < DAY) icons.push({ m: s.end, dir: s.endSun, spec: s.endSpec, base: s.endBase });
    }
    // While editing, the handles below keep the pointer; the icon is still read by keyboard and screen readers.
    // Only the action and the times: the line already is the device, so a room in brackets ("Close (Dining room)") is dropped.
    // A bracket with a figure ("Open (50 %)") is part of the action and stays.
    const said = (l?: string) => (l ?? "").replace(/\s*[(（]([^()（）]*)[)）]\s*$/, (m, n: string) => /[\d%]/.test(n) ? m : "").trim();
    return icons.filter((i) => this._at(i.m) !== null).map((i) => html`<wp-tip class="sunic" ?passive=${this.tall} ?no-tab=${this.noTab}
      text=${`${said(i.label) ? `${said(i.label)}\n` : ""}${sunTip(this.lang, i.spec, i.m, i.base)}`}
      style="left:clamp(16px, ${this._at(i.m)}%, calc(100% - 16px))" data-sun=${i.dir}>
      <span class="sunc"><ha-icon icon=${i.dir === "up" ? "mdi:weather-sunset-up" : "mdi:weather-sunset-down"}></ha-icon></span></wp-tip>`);
  }

  /** A one-shot is a thin line: a wider invisible target over it shows its label and time. */
  private _markerTips() {
    return this.spans.filter((s) => s.marker && !s.light && !s.startSun && !this.thin && this._at(s.start) !== null).map((s) => html`<wp-tip class="mktip" through
      ?passive=${this.tall} ?no-tab=${this.noTab} text=${`${s.label} · ${fmtClock(this.lang, s.start)}`}
      style="left:clamp(12px, ${this._at(s.start)}%, calc(100% - 12px))"></wp-tip>`);
  }

  /** Names drawn on the bar (the ones that fit), left to right: the visible text of the bar, for the name of its zone. */
  visibleText(): string {
    return this.spans.map((s) => this._labelBox(s)?.text).filter(Boolean).join(" ");
  }

  private _lastText: string | null = null;

  protected updated(): void {
    const text = this.visibleText();
    if (text === this._lastText) return;
    this._lastText = text;
    this.dispatchEvent(new CustomEvent("visible-text", { detail: text }));
  }

  /** What a screen reader says of the bar: every span with its times (WCAG 1.1.1, as the name of the bar button does). */
  private _name(): string {
    const lit = (s: BarSpan) => (s.light ? ` (${lightSpeech(this.lang, s.light)})` : "");
    const text = this.spans.map((s) => `${s.label} · ${selectedTimeText(this.lang, s.start, s.marker ? null : s.end, s.startSpec ?? undefined, s.endSpec)}${s.lead !== undefined && s.lead < s.start ? ` (${zoneText(this.lang, s.lead, s.start, Boolean(s.leadActive), Boolean(s.leadEstimate))})` : ""}${s.noLead && !s.ignored ? ` · ${noLeadText(this.lang, s.start, Boolean(s.noLeadEstimate))}` : ""}${lit(s)}`).join(", ");
    const named = text && this.spans.some((s) => s.paused) ? `${text} (${t(this.lang, "compare_paused")})` : text;
    return clampWindow(this.window) ? `${zoomAnnouncement(this.lang, this.window)}. ${named}` : named;
  }

  render() {
    const w = clampWindow(this.window);
    const size = w ? w.to - w.from : DAY;
    // clamped to the window edges (elements are only drawn when seen); without a window: the whole day, as always
    const x = (m: number) => (w ? minutePct(w, m, true)! : (m / DAY) * 100);
    const pct = (m: number) => `${x(m)}%`;
    const wpct = (minutes: number) => `${(minutes / size) * 100}%`;
    const inside = (m: number) => !w || (m >= w.from && m <= w.to);
    const now = this.now !== null && inside(this.now) ? this.now : null;
    const hours = w ? axisTicks(w).ticks : [0, 6, 12, 18, 24].map((h) => h * 60);
    return html`
      <div class="wrap">
        <div class="bar ${this.thin ? "thin" : ""} ${this.tall ? "tall" : ""}" role="img"
          aria-label=${this._name()}>
          ${this.notches ? [6, 12, 18].filter((h) => inside(h * 60)).map((h) => html`<i class="tick" style="left:${pct(h * 60)}"></i>`) : nothing}
          ${this.spans.filter((s) => this._seen(s)).map((s) => {
            const box = this._labelBox(s);
            const vs = w ? Math.max(s.start, w.from) : s.start;
            const ve = w ? Math.min(s.end, w.to) : s.end;
            const cut = w && s.end > w.to ? " cut" : "";
            return html`<div
              class="span ${s.ignored ? "ignored" : s.skipped ? "skipped" : s.paused ? "paused" : ""}${s.endColor ? " pair" : ""}${cut}"
              style="left:${pct(vs)};width:${w ? `min(${wpct(Math.max(ve - vs, 5))}, ${100 - x(vs)}%)` : wpct(Math.max(ve - vs, 5))};--c:${s.color};--c2:${s.endColor ?? s.color};--fg:${readableOn(s.color).fg};--sh:${readableOn(s.color).shadow}"
              title=${this._bubbleText(s)}
            >${box ? html`<span class="name" style="left:${box.left}%;width:${box.width}%">${box.text}</span>` : nothing}</div>`;
          })}
          ${this.spans.filter((s) => s.lead !== undefined && s.lead < s.start && !s.ignored && (!w || (s.start > w.from && s.lead! < w.to))).map((s) => {
            const ls = w ? Math.max(s.lead!, w.from) : s.lead!;
            const le = w ? Math.min(s.start, w.to) : s.start;
            return html`<i class="lead ${s.leadActive ? "on" : ""}${s.leadEstimate ? " est" : ""}" aria-hidden="true"
            style="left:${pct(ls)};width:${wpct(le - ls)};--c:${s.color}"></i>`;
          })}
          ${this.spans.filter((s) => s.noLead && !s.ignored && !s.spill && inside(s.start)).map((s) => html`<i class="nolead${s.noLeadEstimate ? " est" : ""}" aria-hidden="true"
            style="left:${pct(s.start)};--c:${s.color}"></i>`)}
          ${scheduleBoundaries(this.spans).filter((b) => inside(b.minute)).map((b) => html`<i class="schedule-boundary" aria-hidden="true" style="left:${pct(b.minute)};--c:${b.color}"></i>`)}
        </div>
        <div class="icons">${this._markerTips()}${this._lights()}${this._sunIcons()}</div>
        <slot></slot>
        ${now !== null ? html`<div class="nowline" style="left:${pct(now)}">
          ${this.noClock ? nothing : html`<wp-tip class="nowic" no-tab text=${nowTip(this.lang, now)} label=${this.deviceName ? `${nowTip(this.lang, now)}, ${this.deviceName}` : nowTip(this.lang, now)}><ha-icon icon="mdi:clock-outline"></ha-icon></wp-tip>`}</div>` : nothing}
      </div>
      ${this.showHours
        ? html`<div class="hours" aria-hidden="true">${hours.map((m) => {
          const text = m >= DAY ? fmtDayEnd(this.lang) : fmtClock(this.lang, m);
          return w ? html`<span class=${x(m) <= 0 ? "zl" : x(m) >= 100 ? "zr" : "zm"} style="left:${pct(m)}">${text}</span>`
            : html`<span class=${m <= 0 ? "zl" : m >= DAY ? "zr" : "zm"} style="left:${pct(m)}">${text}</span>`;
        })}</div>`
        : nothing}
      ${w && !anySeen(this.spans, w) ? html`<p class="empty">${t(this.lang, "bar_zoom_empty")}</p>` : nothing}
    `;
  }

  static styles = css`
    ${tokenStyles}
    :host { display: block; }
    :host([zoomable]) { touch-action: pan-y; } /* the page still scrolls up and down; a pinch and a sideways drag are the bar's */
    .wrap { position: relative; }
    .empty { margin: 4px 0 0; font-size: 0.8125rem; color: var(--primary-text-color); overflow-wrap: anywhere; }
    .bar {
      position: relative; height: var(--wp-bar-height, 28px); border-radius: var(--wp-bar-radius, 14px); overflow: hidden; /* taller where the bar is a touch target */
      background: var(--divider-color, rgba(127, 127, 127, 0.2));
    }
    .bar.thin { height: 10px; border-radius: 5px; }
    .bar.tall { height: 44px; border-radius: 12px; transition: height 0.12s; }
    .span {
      position: absolute; top: 0; bottom: 0; background: var(--c);
      display: flex; align-items: center; justify-content: center; overflow: hidden;
    }
    /* start / stop slot (issue #93): the whole segment in the start setting's colour, a vertical bar in the end setting's colour at its end */
    .span.pair { position: absolute; }
    .span.pair::after { content: ""; position: absolute; top: 0; bottom: 0; right: 0; width: 4px; background: var(--c2); }
    /* anticipation (#95): a warming ramp, a rounded inset pill that fades in from the bar and ends in the setting's colour exactly
       where the slot starts (heat rising towards the target). Firm = opaque ramp; estimate = paler ramp with a dashed outline, so the
       shape says "estimate", not the colour alone. Never the diagonal stripes of "paused". */
    .lead {
      position: absolute; top: 4px; bottom: 4px; pointer-events: none; box-sizing: border-box;
      --dot: color-mix(in srgb, var(--c) 60%, var(--primary-text-color, #000));
      border-radius: 999px 0 0 999px;
      background: linear-gradient(90deg, color-mix(in srgb, var(--c) 8%, transparent), color-mix(in srgb, var(--c) 85%, transparent));
      box-shadow: inset 0 0 0 1px var(--dot); /* opaque: the outline alone must reach 3:1 against the bar (it was 1.97:1 in the light theme at 55 %) */
    }
    .lead.on { background: linear-gradient(90deg, color-mix(in srgb, var(--c) 20%, transparent), var(--c)); box-shadow: inset 0 0 0 1.5px var(--dot); }
    .lead.est {
      background: linear-gradient(90deg, transparent, color-mix(in srgb, var(--c) 40%, transparent));
      box-shadow: none; border: 1.5px dashed var(--dot); border-right: 0;
    }
    /* no lead needed (IHP: the room is already warm enough): a small rounded notch at the normal start, in the card colour with a
       coloured outline; dashed outline when it is an estimate. */
    .nolead {
      position: absolute; top: 5px; bottom: 5px; width: 6px; margin-left: -3px; pointer-events: none; box-sizing: border-box;
      border-radius: 3px; background: var(--card-background-color, #fff);
      border: 2px solid color-mix(in srgb, var(--c) 55%, var(--primary-text-color, #000));
    }
    .nolead.est { background: transparent; border: 1.5px dashed var(--primary-text-color, #000); }
    .schedule-boundary {
      position: absolute; top: 4px; bottom: 4px; width: 2px; margin-left: -1px;
      background: var(--c); pointer-events: none;
    }
    /* skipped by its conditions: still on the bar, greyed (colour drained, paler) with a dotted inset frame and a struck-through name: not the
       stripes of "ignored" or "paused", and nothing like the text line of "skip next" */
    .span.skipped {
      /* only the background is dimmed: the name keeps its full contrast */
      background: color-mix(in srgb, color-mix(in srgb, var(--c) 40%, gray) 45%, var(--card-background-color, #fff));
      outline: 2px dotted var(--primary-text-color); outline-offset: -3px;
    }
    /* the colour chosen for the full slot does not read on the dimmed one: the theme's text colour does */
    .span.skipped .name { text-decoration: line-through; color: var(--primary-text-color); text-shadow: none; }
    .lightic, .lighttip { position: absolute; top: 50%; transform: translate(-50%, -50%); }
    /* halo: a white ring then a black ring around the shape (clip-path included), so the light stands out (>= 3:1) from any slot colour */
    .lightic {
      min-width: 24px; min-height: 24px; display: inline-flex; align-items: center; justify-content: center;
      filter: drop-shadow(1px 0 0 #fff) drop-shadow(-1px 0 0 #fff) drop-shadow(0 1px 0 #fff) drop-shadow(0 -1px 0 #fff)
        drop-shadow(1px 0 0 #000) drop-shadow(-1px 0 0 #000) drop-shadow(0 1px 0 #000) drop-shadow(0 -1px 0 #000);
    }
    @media (forced-colors: active) {
      .lightic { filter: none; }
      .light { forced-color-adjust: none; border: 2px solid CanvasText; color: CanvasText; background: Canvas; }
      .light.cross-warning { border: 0; background: CanvasText; color: Canvas; }
    }
    .lighttip { width: 24px; height: 28px; }
    /* the light: a round mark whose SHAPE (ring / disc / triangle) says the state; the colour only repeats it */
    .light {
      box-sizing: border-box; width: 18px; height: 18px; border-radius: 50%; display: flex; align-items: center; justify-content: center;
      font-size: 0.75rem; font-weight: 700; line-height: 1; color: var(--lc); background: var(--card-background-color, #fff);
      border: 2px solid var(--lc);
    }
    .light.check-solid, .light.cross-solid { background: var(--lc); color: var(--card-background-color, #fff); }
    .light.cross-outline { border-style: dashed; }
    .light.cross-warning { border: 0; border-radius: 2px; background: var(--lc); color: var(--card-background-color, #fff);
      clip-path: polygon(50% 0, 100% 100%, 0 100%); align-items: flex-end; padding-bottom: 1px; }
    .span.ignored {
      background: repeating-linear-gradient(135deg, var(--c) 0 4px, transparent 4px 8px);
      opacity: 0.5;
    }
    /* paused: planned, not applied. 45° stripes of the setting's colour on a pale ground: the pattern, not the colour, says "paused" */
    .span.paused {
      background: repeating-linear-gradient(45deg, var(--c) 0 5px, color-mix(in srgb, var(--c) 18%, var(--card-background-color, #fff)) 5px 10px);
    }
    .span span {
      display: inline-flex; align-items: center; gap: 4px; --mdc-icon-size: 14px;
      color: var(--fg, #fff); font-size: 0.6875rem; font-weight: 600; white-space: nowrap;
      text-shadow: 0 0 2px var(--sh, rgba(0, 0, 0, 0.6)); padding: 0 6px; max-width: 100%; overflow: hidden; text-overflow: ellipsis;
    }
    .span .name { position: absolute; top: 0; bottom: 0; justify-content: center; box-sizing: border-box; }
    /* Hour lines at 6, 12 and 18 h, drawn behind the slots. */
    .tick {
      position: absolute; top: 0; bottom: 0; width: 1px; margin-left: -0.5px; pointer-events: none;
      background: var(--secondary-text-color); opacity: 0.35;
    }
    .icons { position: absolute; inset: 0; pointer-events: none; z-index: 6; } /* above the now line (5): a tip is never crossed by it */
    .sunic { position: absolute; top: 50%; transform: translate(-50%, -50%); }
    .mktip { position: absolute; top: 50%; transform: translate(-50%, -50%); width: 24px; height: 28px; }
    .sunc {
      width: 18px; height: 18px; border-radius: 9px;
      display: flex; align-items: center; justify-content: center; --mdc-icon-size: 14px;
      background: var(--card-background-color, #fff); color: var(--primary-text-color);
      box-shadow: 0 0 0 1px var(--divider-color, rgba(127, 127, 127, 0.5));
    }
    slot { display: contents; }
    /* the "now" line is drawn over everything, outside the clipped bar; the clock sits just above the bar */
    .nowline {
      position: absolute; top: -2px; bottom: -2px; width: 2px; margin-left: -1px; z-index: 5; pointer-events: none;
      background: var(--primary-text-color); box-shadow: 0 0 0 1px var(--card-background-color);
    }
    .nowic {
      position: absolute; left: 50%; bottom: 100%; transform: translateX(-50%); --mdc-icon-size: 13px;
      color: var(--primary-text-color); margin-bottom: 0; align-items: flex-end;
    }
    .nowic::part(hit) { align-items: flex-end; }
    .hours { position: relative; height: 20px; font-size: 0.75rem; color: var(--secondary-text-color); }
    .hours span { position: absolute; transform: translateX(-50%); top: 2px; white-space: nowrap; }
    /* zoomed axis: the first / last label is not necessarily at the edge, so the edge is decided per label */
    .hours span.zl { transform: none; }
    .hours span.zm { transform: translateX(-50%); }
    .hours span.zr { transform: translateX(-100%); }
    /* the end of a span cut by the window is not its end: no end bar */
    .span.pair.cut::after { display: none; }
  `;
}
