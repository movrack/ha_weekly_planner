import { TIMELINE } from "./timeline-geometry";
// The card: a planner. One compact line per device (or per schedule) with its day bar; every
// change of the schedule happens in the schedule screen. No immediate controls.

import { LitElement, css, html, nothing } from "lit";
import { callout, calloutStyles } from "./styles";
import { ariaDisabled, describedBy, whyNote, whyStyles } from "./reason";
import { keyed } from "lit/directives/keyed.js";
import { customElement, property, state } from "lit/decorators.js";
import "./components/bar-editor";
import "./components/day-bar";
import "./components/radial-day";
import "./components/zoom-tools";
import { axisTicks, clampWindow, minutePct, type BarWindow } from "./bar-zoom";
import { pauseChoice } from "./components/confirm";
import { sunDir } from "./components/day-bar";
import { leadZone, legendKeys, noLeadMark } from "./anticipation";
import "./components/dialog";
import "./components/mode-notice";
import "./components/schedule-dialog";
import type { BarSpan } from "./components/day-bar";
import { scopeKey } from "./components/schedule-dialog";
import type { Scope } from "./components/schedule-dialog";
import { nb } from "./actions";
import { cardIdentity, chartKey, isChartOpen, loadChartChoices, openHistory, saveChartChoices, WEEK_KEY } from "./chart-state";
import { actionText, appliedAction, labelDomains, labelName, labelOf, startStopSpan } from "./labels";
import { errorText, strings, t } from "./i18n";
import { loadServiceNames, onServiceNames, serviceNamesVersion } from "./services";
import { reloadIfOutdated } from "./update";
import { deviceDays, fetchPreviewResponse } from "./preview-cache";
import { applies } from "./slots";
import { timesRows } from "./times-list";
import { HoldPress } from "./hold-hint";
import { configDefaults, normalizeConfig } from "./config";
import { roomKey, roomLabel } from "./program-areas";
import { activeFollow, activeProfile, entityDomain, filterPrograms, friendlyName, subscribePlanner } from "./planner";
import { lightOf, lightSpeech, subscribeConditionLights } from "./conditions";
import { groupItems, sortMode } from "./list-order";
import { allSlots, dayInText, holidayApplies, holidayChoice, holidayDayToday, holidayLine, holidayOwnSlots, holidayReplaces } from "./holiday";
import { passesMidnight } from "./components/holiday-section";
import { specMinutes } from "./slots";
import type { DomainLocalize } from "./domains";
import { dayBounds, addDaysIso } from "./components/chart";
import { currentTimeFormat, fmtClock, fmtDayEnd, formatPauseEnd, formatWhen, setTimeFormat, localDateIso, localMinutes, localWeekday, nominal, pauseEnd, spillover, DAY } from "./time";
import type { CardConfig, ConditionLightsPayload, HomeAssistant, PlannerData, PreviewResponse, Program, Slot } from "./types";

/** How long a confirmation message stays (ms), counted from the end of any hover or focus on it. */
const INFO_MS = 8000;
const SNACK_MS = 20_000;

type Dialog =
  | { kind: "schedule"; scope: Scope; day?: { weekday: number; offset: number }; create?: boolean; slotId?: string }
  | { kind: "pick"; programs: Program[] }
  | null;

/**
 * The names without the words they all start with, when that leaves every name non-empty and different from the others
 * (`["Volet bureau", "Volet cuisine"]` → "bureau", "cuisine"). Otherwise the names stay whole.
 */
export function commonWordPrefix(names: string[]): (name: string) => string {
  const unique = [...new Set(names)];
  const words = unique.map((n) => n.split(/\s+/));
  let n = 0;
  while (unique.length > 1 && words.every((w) => w.length > n + 1 && w[n].toLowerCase() === words[0][n].toLowerCase())) n++;
  if (!n) return (name) => name;
  const cut = (name: string) => name.split(/\s+/).slice(n).join(" ");
  const dangling = (name: string) => /^(de|du|des|d[’']|à|au|aux|la|le|les|l[’']|of|the)(\s|$|(?<=[’']))/i.test(cut(name));
  return new Set(unique.map(cut)).size === unique.length && !unique.some(dangling) ? cut : (name) => name;
}

@customElement("weekly-planner-card")
export class WeeklyPlannerCard extends LitElement {
  @property({ attribute: false }) hass!: HomeAssistant;
  @state() private _config!: CardConfig;
  @state() private _data?: PlannerData;
  @state() private _error?: string;
  @state() private _info?: string;
  private _infoTimer?: ReturnType<typeof setTimeout>;
  @state() private _dialog: Dialog = null;
  // Resolved slots (sun times) per local date, then per program: today and the next 6 days (`by_entity` per device).
  @state() private _preview: Record<string, Record<string, PreviewResponse>> = {};
  @state() private _now = new Date();
  /** Week folds toggled on the card (key: scope|entity). Remembered per card and device like the charts; without a choice, `week_collapsed` (default folded) decides. */
  @state() private _week = loadChartChoices(WEEK_KEY);
  /** Day shown by the comparison: 0 to 6 (Monday to Sunday), 7 for the day off, null for today. */
  @state() private _cmpDay: number | null = null;
  /** Long press, keyboard and hint of the rows of the comparison. */
  private readonly _hold = new HoldPress(this);
  @state() private _expandedProgram: string | null = null;
  /** Device shown for each program that has several (program id -> entity id); lives as long as the card. */
  @state() private _deviceOf = new Map<string, string>();
  /** Day charts shown on the card (key: card|scope|entity). Initial state from `chart_collapsed` (default collapsed); the choice is remembered per device. */
  @state() private _charts = loadChartChoices();
  /** Bar being edited in place (null: none), and the "Changed · Undo" bar. */
  @state() private _edit: string | null = null;
  @state() private _snack: { undo: () => Promise<boolean>; what: "edited" | "edited_added" | "edited_deleted" | "edited_changed"; key?: string } | null = null;
  private _snackTimer?: number;
  private _ticks = 0;
  private _unsub?: () => void;
  private _clock?: number;
  private _previewKey = "";
  @state() private _toggling = new Set<string>();

  static getConfigElement() {
    return document.createElement("weekly-planner-card-editor");
  }

  static getStubConfig() {
    return { filter: {}, ...configDefaults() };
  }

  /* ---- zoom of the bars (issue #126): one window per view, never saved; a view is Today / Week of one device, or the Comparison ---- */

  private readonly _wins = new Map<string, BarWindow>();
  private _winFor = "";

  private _win(key: string): BarWindow {
    return this._wins.get(key) ?? null;
  }

  /** `window-change` of a bar or of the zoom tools of the view `key`: the window is kept for the view (and only for it). */
  private _onWindow(key: string, e: Event): void {
    e.stopPropagation();
    const w = clampWindow((e as CustomEvent<{ window: BarWindow }>).detail?.window);
    if (w) this._wins.set(key, w);
    else this._wins.delete(key);
    this.requestUpdate();
  }

  /** A view of a device (Today, Week): its bars share one window and one set of zoom tools. */
  private _zoomView(kind: "today" | "week", program: Program, entityId: string, inner: unknown, cls = "zview") {
    const key = `${kind}|${program.id}|${entityId}`;
    return html`<div class=${cls} @window-change=${(e: Event) => this._onWindow(key, e)}>${inner}${this._zoomTools(key)}</div>`;
  }

  private _zoomTools(key: string, heading = "") {
    return html`<wp-zoom-tools class="ztools" lang=${this._lang} heading=${heading} .window=${this._win(key)}></wp-zoom-tools>`;
  }

  /** A new day or another way of showing the schedules: every view starts again on the whole day. */
  private _resetWindows(): void {
    const id = `${this._config?.schedule_view ?? ""}|${this._data ? localDateIso(this._now, this._tz) : ""}`;
    if (id !== this._winFor) { this._winFor = id; this._wins.clear(); }
  }

  setConfig(config: CardConfig): void {
    this._config = { show_chart: true, ...normalizeConfig(config) };
    if (this._data) void this._loadPreviews();
  }

  getCardSize(): number {
    return 2 + (this._data?.programs.length ?? 1) * 2;
  }

  getGridOptions() {
    return { columns: 12, min_columns: 6, rows: "auto" };
  }

  private _offNames?: () => void;
  private _domainLocalize?: DomainLocalize;
  private _domainKey = "";

  /** HA's own domain names (type headings), loaded once per language and set of domains. */
  private _loadDomainNames(): void {
    if (!this._data || !this.hass?.loadBackendTranslation) return;
    const domains = [...new Set(this._data.programs.map((p) => entityDomain(p.entities[0]?.entity_id ?? "")).filter(Boolean))].sort();
    const key = `${this._lang}|${domains.join(",")}`;
    if (key === this._domainKey || !domains.length) return;
    this._domainKey = key;
    void this.hass.loadBackendTranslation("title", domains).then((localize) => {
      if (key !== this._domainKey) return;
      this._domainLocalize = localize;
      this.requestUpdate();
    }).catch(() => { if (key === this._domainKey) this._domainKey = ""; });
  }

  private _typeLabel = (type: string): string =>
    this.hass?.localize?.(`component.${type}.title`) || this._domainLocalize?.(`component.${type}.title`) || type;

  /** The programs in the order of the `sort` option, with a small heading above each type or room (not with name / custom). */
  private _list(programs: Program[]) {
    const mode = sortMode(this._config.sort);
    const items = programs.map((p) => ({ id: p.id, name: p.name, type: entityDomain(p.entities[0]?.entity_id ?? ""), area: roomKey(this.hass, p.area), p }));
    const grouped = mode === "type" || mode === "area";
    if (this._config.schedule_view === "compare") {
      // sorted by type, a program with devices of several types is listed under each type, with the devices of that type
      const split = mode === "type"
        ? programs.flatMap((p) => {
          const types = [...new Set(p.entities.map((e) => entityDomain(e.entity_id)))];
          return (types.length > 1 ? types : [entityDomain(p.entities[0]?.entity_id ?? "")]).map((type) => ({
            id: p.id, name: p.name, type, area: roomKey(this.hass, p.area),
            p: types.length > 1 ? { ...p, entities: p.entities.filter((e) => entityDomain(e.entity_id) === type) } : p }));
        })
        : items;
      const gs = groupItems(split, mode, { order: this._config.order, typeLabel: this._typeLabel, lang: this._lang });
      // a heading per type or room, only when there are several and the card setting allows it
      const heads = this._config.show_group_labels !== false && gs.length > 1
        ? gs.map((g) => (g.key === "" ? t(this._lang, "sort_other") : mode === "type" ? this._typeLabel(g.key) : roomLabel(this.hass, g.key, g.items.map((i) => i.p.area))))
        : [];
      return this._compare(gs.map((g) => g.items.map((i) => i.p)), grouped, heads);
    }
    const view = (ps: Program[]) => (this._config.schedule_view === "list" ? this._compactList(ps) : this._bySchedule(ps, grouped));
    return groupItems(items, mode, { order: this._config.order, typeLabel: this._typeLabel, lang: this._lang }).map((g) => {
      const label = g.key === "" ? t(this._lang, "sort_other") : mode === "type" ? this._typeLabel(g.key) : roomLabel(this.hass, g.key, g.items.map((i) => i.p.area));
      return html`${g.header ? html`<h2 class="group">${label}</h2>` : nothing}${view(g.items.map((i) => i.p))}`;
    });
  }

  connectedCallback(): void {
    super.connectedCallback();
    this._offNames = onServiceNames(() => this.requestUpdate());
    // HA can reattach a cached view without assigning a new hass object.
    this.requestUpdate();
    this._clock = window.setInterval(() => {
      this._now = new Date();
      void this._loadPreviews();
      this._checkVersion();
      if (++this._ticks % 5 === 0) void this._pollVersion();
    }, 60_000);
    document.addEventListener("visibilitychange", this._visible);
  }

  private _visible = (): void => {
    if (!document.hidden) void this._pollVersion();
  };

  /** Page at rest: nothing open and no edit in progress. */
  private get _idle(): boolean {
    return !this._dialog && this._edit === null && !this._snack;
  }

  /** The integration serves a newer card: reload by itself once the page is idle (never in a loop). */
  private _checkVersion(): void {
    reloadIfOutdated(this._data?.card_version, this._idle);
  }

  /** Asks the server for the served version (a reload of the integration does not push new data to old subscriptions). */
  private async _pollVersion(): Promise<void> {
    try {
      const fresh = await this.hass.callWS<PlannerData>({ type: "weekly_planner/get" });
      reloadIfOutdated(fresh.card_version, this._idle);
    } catch {
      /* offline: the next tick tries again */
    }
  }

  /** The undo bar stays at least 20 s (WCAG 2.2.1) and is paused while the pointer or the focus is on it. `key` is the edited
   *  bar: the bar is rendered right after it, so the next Tab stop of a keyboard user is the Undo button. */
  private _showSnack(undo: () => Promise<boolean>, what: "edited" | "edited_added" | "edited_deleted" | "edited_changed" = "edited", key?: string): void {
    this._snack = { undo, what, key };
    this._armSnack();
  }

  /** The undo bar sits in the DOM right after the bar being edited (the bar exists while `_edit` is its key). */
  private _snackInBar(): boolean {
    return this._snack?.key !== undefined && this._edit === this._snack.key;
  }

  private _armSnack(): void {
    window.clearTimeout(this._snackTimer);
    this._snackTimer = window.setTimeout(() => (this._snack = null), SNACK_MS);
  }

  /** Hover or focus on the undo bar pauses its timer; leaving it starts a fresh one. */
  private _holdSnack(hold: boolean): void {
    if (!this._snack) return;
    if (hold) window.clearTimeout(this._snackTimer);
    else this._armSnack();
  }

  private _snackView(lang: string) {
    const snack = this._snack!;
    return html`<div class="snack" role="status" @pointerenter=${() => this._holdSnack(true)} @pointerleave=${() => this._holdSnack(false)}
      @focusin=${() => this._holdSnack(true)} @focusout=${() => this._holdSnack(false)}><span>${t(lang, snack.what)} ·</span>
      <button @click=${() => void this._undo()}>${t(lang, "undo")}</button></div>`;
  }

  private async _undo(): Promise<void> {
    const snack = this._snack;
    window.clearTimeout(this._snackTimer);
    this._snack = null;
    await snack?.undo();
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this._offNames?.();
    window.clearTimeout(this._snackTimer);
    document.removeEventListener("visibilitychange", this._visible);
    this._unsub?.();
    this._unsub = undefined;
    this._unsubLights?.();
    this._unsubLights = undefined;
    window.clearInterval(this._clock);
    this._hold.dispose();
  }

  willUpdate(): void {
    setTimeFormat(this.hass);
    this._resetWindows();
  }

  updated(): void {
    this._loadDomainNames();
    if (this._idle && this._data?.card_version) this._checkVersion();
    if (this.isConnected && this.hass && !this._unsub) {
      this._unsub = subscribePlanner(this.hass, (data) => {
        this._data = data;
        this._error = undefined;
        void this._loadNames(data);
        void this._loadPreviews();
      });
    }
    if (this.isConnected && this.hass && !this._unsubLights) {
      this._unsubLights = subscribeConditionLights(this.hass, (payload) => { this._lights = payload; });
    }
  }

  /** Lights of today's conditional slots (spec § 5.6); the server pushes when one changes. */
  @state() private _lights?: ConditionLightsPayload;
  private _unsubLights?: () => void;

  private get _lang(): string {
    return this.hass?.locale?.language ?? this.hass?.language ?? "en";
  }

  private get _tz(): string {
    return this.hass.config.time_zone;
  }

  /** The moment `offset` days from now (only its local date and weekday are used). */
  private _dateAt(offset: number): Date {
    return new Date(dayBounds(addDaysIso(localDateIso(this._now, this._tz), offset), this._tz).startMs + 12 * 3_600_000);
  }

  /** Translated names of the services used by the labels. */
  private async _loadNames(data: PlannerData): Promise<void> {
    if (await loadServiceNames(this.hass, labelDomains(data.labels))) this.requestUpdate();
  }

  /** Resolved slots of the coming 7 days (sun times), reloaded only when a program changes. */
  private _failedPreviewKey = "";
  private _previewRetryAt = 0;

  private async _loadPreviews(): Promise<void> {
    if (!this._data) return;
    const dates = [-1, 0, 1, 2, 3, 4, 5, 6].map((o) => localDateIso(this._dateAt(o), this._tz));
    const programs = filterPrograms(this._data, this._config, this.hass);
    const key = `${dates[0]}|${this._data.holiday_today ? "off" : ""}|${programs.map((p) => `${p.id}:${p.revision}:${activeProfile(p, this._data!).id}`).join(",")}`;
    if (key === this._previewKey || (key === this._failedPreviewKey && Date.now() < this._previewRetryAt)) return;
    this._previewKey = key;
    let failed = false;
    const previews: Record<string, Record<string, PreviewResponse>> = {};
    await Promise.all(dates.flatMap((date) => programs.map((p) =>
      fetchPreviewResponse(this.hass, p.id, p.revision, date, activeProfile(p, this._data!).id, false)
        .then((res) => { (previews[date] ??= {})[p.id] = res; })
        .catch(() => { failed = true; }))));
    // a newer edit started its own loading meanwhile: these previews are stale
    if (key === this._previewKey) {
      this._preview = previews;
      if (failed) {
        this._previewKey = "";
        this._failedPreviewKey = key;
        this._previewRetryAt = Date.now() + 5000;
      } else this._failedPreviewKey = "";
    }
  }

  /** "Try again" of a failed preview: lifts the wait and runs the same loading as any other reload. */
  private _retryPreviews(): void {
    this._previewRetryAt = 0;
    this._failedPreviewKey = ""; // back to "loading" until the answer
    this.requestUpdate();
    void this._loadPreviews();
  }

  /* ---- comparison view (`schedule_view: compare`): one day at a time (a row of day chips), every device; a long press or the keyboard opens the day ---- */

  /** A program that does not run: switched off or paused (same test as the "Paused" badge), or all programs suspended. */
  private _notRunning(program: Program): boolean {
    return !program.enabled || Boolean(this._data?.vacation);
  }

  /** One comparison for the whole card: a chip per day (and the day off), a bar per device for the chosen day. */
  private _compare(groups: Program[][], grouped: boolean, heads: string[] = []) {
    const lang = this._lang;
    const rows = groups.flatMap((ps, gi) => ps.flatMap((program) => program.entities.map((e, ei) => ({
      program, entityId: e.entity_id, gap: grouped && gi > 0 && ei === 0 && program === ps[0] && !heads[gi],
      head: ei === 0 && program === ps[0] ? heads[gi] ?? "" : "" }))));
    if (!rows.length) return nothing;
    const days = strings(lang).days;
    const todayDay = localWeekday(this._now, this._tz);
    const nowMin = localMinutes(this._now, this._tz);
    const name = (r: { program: Program; entityId: string }) => this._deviceLabel(r.program, r.entityId);
    const paused = t(lang, "compare_paused");
    // words every name begins with ("Volet" in "Volet bureau", "Volet cuisine"…) are dropped from the short name: the column is narrow
    const shortOf = commonWordPrefix(rows.map(name));
    const label = (r: { program: Program; entityId: string }) => html`<span class="cname" aria-hidden="true" title=${name(r)}>
      <span class="cn">${shortOf(name(r))}</span>${this._notRunning(r.program) ? html`<span class="cp">${paused}</span>` : nothing}</span>`;
    // what a bar shows, for a screen reader: each stretch with its action and times
    const spoken = (spans: BarSpan[]) => spans.filter((s) => !s.ignored).map((s) =>
      `${s.marker ? `${s.label} ${fmtClock(lang, s.start)}` : `${s.label} ${fmtClock(lang, s.start)}–${s.end >= DAY ? fmtDayEnd(lang) : fmtClock(lang, s.end)}`}${s.light ? ` (${lightSpeech(lang, s.light)})` : ""}`).join(", ");
    const said = (r: { program: Program; entityId: string }, what: string) =>
      `${name(r)}${this._notRunning(r.program) ? ` ${paused}` : ""}, ${what}`;
    const head = (r: { head: string }) => (r.head ? html`<h3 class="chead">${r.head}</h3>` : nothing);
    const rowClass = (r: { program: Program; gap: boolean }) => ["crow", r.gap ? "gap" : "", this._notRunning(r.program) ? "off" : ""].filter(Boolean).join(" ");
    // a row (and a day title) opens by a long press or Enter / Space, never by a plain click; inert when editing is not allowed
    const hold = this._hold;
    const cmpWin = this._win("cmp");
    const press = (cls: string, aria: string, go: (() => void) | null, inner: unknown, off = false) => go
      ? html`<div class="${cls} press" role="button" tabindex="0" aria-label=${aria} aria-description=${cls === "cbar" ? `${t(lang, "compare_row_action")}. ${t(lang, "bar_zoom_keys")}` : t(lang, "compare_row_action")} aria-keyshortcuts=${cls === "cbar" ? "+ - 0 ArrowLeft ArrowRight" : nothing}
        @keydown=${(e: KeyboardEvent) => hold.key(e, go)} @click=${(e: MouseEvent) => hold.click(e, go)}
        @pointerdown=${(e: PointerEvent) => hold.down(e, go, aria)} @pointermove=${(e: PointerEvent) => hold.move(e)}
        @pointerup=${(e: PointerEvent) => hold.up(e)} @pointercancel=${() => hold.cancel()} @zoom-gesture=${() => hold.cancel()}
        @contextmenu=${(e: Event) => { if (hold.active) e.preventDefault(); }}>${inner}${hold.hint && hold.hintAt === aria ? html`<div class="hold-hint" aria-hidden="true">${t(lang, "hold_hint")}</div>` : nothing}</div>`
      : off ? html`<div class="${cls}">${inner}</div>` : html`<div class="${cls}" role="img" aria-label=${aria}>${inner}</div>`;
    const opener = (r: { program: Program; entityId: string }, day?: { weekday: number; offset: number }): (() => void) | null =>
      this._barEditable(r.program, day?.offset ?? 1)
        ? () => this._open({ kind: "program", programId: r.program.id, entityId: r.entityId }, day) : null;
    let anyHold = false;
    const reach = (go: (() => void) | null) => { if (go) anyHold = true; return go; };
    const dayView = (weekday: number) => {
      const o = (weekday - todayDay + 7) % 7;
      const day = { weekday, offset: o };
      const first = rows.find((r) => opener(r, day));
      return html`<div class="cday ${o === 0 ? "is-today" : ""}" role="group" aria-label=${days[weekday]}>
        ${press("ctitle", days[weekday], reach(first ? opener(first, day) : null), days[weekday], true)}
        ${this._zoomTools("cmp")}
        ${rows.map((r, ri) => { const spans = this._spans(r.entityId, [r.program], o); return html`${head(r)}<div class=${rowClass(r)}>
          ${label(r)}
          ${press("cbar", said(r, [days[weekday], spoken(spans)].filter(Boolean).join(": ")), reach(opener(r, day)),
            html`<wp-day-bar lang=${lang} notches no-tab ?no-clock=${ri > 0} device-name=${name(r)} .now=${o === 0 ? nowMin : null}
              .window=${cmpWin} zoomable .spans=${spans}></wp-day-bar>`)}</div>`; })}
      </div>`;
    };
    const off = rows.map((r) => ({ r, spans: this._holidaySpans(r.entityId, r.program), copy: this._holidayCopy(r.program) }));
    const holiday = () => html`<div class="cday cday-off" role="group" aria-label=${t(lang, "holiday_title")}>
      ${press("ctitle", t(lang, "holiday_title"), reach(opener(off[0].r)), t(lang, "holiday_title"), true)}
      ${this._zoomTools("cmp")}
      ${off.map(({ r, spans, copy }) => {
        // a copied weekday: its bar and "like <day>"; an own day: the bar alone; no day off: "not configured"
        const note = copy !== null ? t(lang, "holiday_what_copy", { day: dayInText(lang, copy) }) : "";
        const what = spans ? [t(lang, "holiday_title"), note, spoken(spans)].filter(Boolean).join(", ") : `${t(lang, "holiday_title")}, ${t(lang, "compare_not_set")}`;
        return html`${head(r)}<div class="${rowClass(r)} ${note ? "note" : ""}">
          ${label(r)}
          ${press("cbar", said(r, what), reach(opener(r)), html`<wp-day-bar lang=${lang} notches no-tab device-name=${name(r)} .window=${cmpWin} zoomable .spans=${spans ?? []}></wp-day-bar>
            ${spans ? nothing : html`<span class="cnone">${t(lang, "compare_not_set")}</span>`}
            ${note ? html`<span class="ccopy">${note}</span>` : nothing}`)}</div>`;
      })}
    </div>`;
    const programs = [...new Map(groups.flat().map((p) => [p.id, this._data?.programs.find((x) => x.id === p.id) ?? p] as const)).values()]; // once each, whole
    // one day at a time: a chip per day and one for the day off (greyed with its reason when there is none), a single choice
    const holidayOn = Boolean(this._data?.holiday_entity && off.some((x) => x.spans));
    const ids = [0, 1, 2, 3, 4, 5, 6, 7];
    const usable = (d: number) => d !== 7 || holidayOn;
    const shown = this._cmpDay !== null && usable(this._cmpDay) ? this._cmpDay : todayDay;
    const pickDay = (d: number) => { if (usable(d)) { this._cmpDay = d; this._wins.delete("cmp"); } };
    const dayKey = (e: KeyboardEvent) => {
      const open = ids.filter(usable);
      const at = open.indexOf(shown);
      const next = e.key === "ArrowRight" || e.key === "ArrowDown" ? (at + 1) % open.length
        : e.key === "ArrowLeft" || e.key === "ArrowUp" ? (at + open.length - 1) % open.length
        : e.key === "Home" ? 0 : e.key === "End" ? open.length - 1 : -1;
      if (next < 0) return;
      e.preventDefault();
      pickDay(open[next]);
      void this.updateComplete.then(() => this.renderRoot.querySelector<HTMLElement>('.cdchip[aria-checked="true"]')?.focus());
    };
    const short = strings(lang).days_short;
    const none = t(lang, "compare_day_off_none");
    const chips = html`<div class="cdays" role="radiogroup" aria-label=${t(lang, "compare_day")} @keydown=${dayKey}>
      ${ids.map((d) => { const ok = usable(d); const label = d === 7 ? t(lang, "holiday_title") : days[d];
        return html`<button class="cdchip${d === todayDay ? " is-today" : ""}${ok ? "" : " off"}" role="radio" aria-checked=${d === shown}
          aria-disabled=${ok ? nothing : "true"} aria-describedby=${ok ? nothing : "cdnote"} tabindex=${d === shown ? 0 : -1} aria-label=${label}
          @click=${() => pickDay(d)}>${d === 7 ? label : short[d]}</button>`; })}
    </div>${holidayOn ? nothing : html`<p class="cdnote" id="cdnote">${none}</p>`}`;
    const week = shown === 7 ? nothing : dayView(shown);
    const holidayShown = shown === 7 ? holiday() : nothing;
    return html`<div class="compare" @window-change=${(e: Event) => this._onWindow("cmp", e)}>
      <div class="cedit"><button class="hours" aria-label=${programs.length === 1 ? t(lang, "hours_of", { name: programs[0].name }) : t(lang, "compare_edit")} title=${t(lang, "compare_edit")}
        @click=${() => { this._dialog = programs.length === 1 ? { kind: "schedule", scope: { kind: "program", programId: programs[0].id } } : { kind: "pick", programs }; }}><ha-icon icon="mdi:calendar-edit"></ha-icon><span class="hl">${t(lang, "compare_edit")}</span></button></div>
      ${chips}
      ${anyHold ? html`<p class="chint" role="status">${hold.hint ? t(lang, "hold_hint") : nothing}</p>` : nothing}
      ${week}${holidayShown}
      <div class="caxis" aria-hidden="true">${cmpWin
        ? axisTicks(cmpWin).ticks.map((m) => { const p = minutePct(cmpWin, m, true)!; return html`<span class=${p <= 0 ? "h0" : p >= 100 ? "h24" : ""} style="left:${p}%">${m >= DAY ? fmtDayEnd(lang) : fmtClock(lang, m)}</span>`; })
        : [0, 6, 12, 18, 24].map((h) => html`<span class="h${h}" style="left:${(h / 24) * 100}%">${h === 24 ? fmtDayEnd(lang) : fmtClock(lang, h * 60)}</span>`)}</div>
      ${this._antLegend(lang, programs)}
    </div>`;
  }

  /* ---- blocks ---- */

  private _spanCache = new Map<string, BarSpan[]>();
  private _spanInputs: unknown[] = [];

  /** Spans of a day (`offset` days from today) for a device, from every program that schedules it (memoized until an input is replaced). */
  private _spans(entityId: string, programs: Program[], offset = 0): BarSpan[] {
    const inputs = [this._data, this._preview, this._now, this._config, serviceNamesVersion()];
    if (inputs.some((x, i) => x !== this._spanInputs[i])) {
      this._spanCache.clear();
      this._spanInputs = inputs;
    }
    const key = `${entityId}|${offset}|${programs.map((p) => p.id).join(",")}`;
    let spans = this._spanCache.get(key);
    if (!spans) this._spanCache.set(key, (spans = this._computeSpans(entityId, programs, offset)));
    return spans;
  }

  private _computeSpans(entityId: string, programs: Program[], offset: number): BarSpan[] {
    const data = this._data!;
    const at = this._dateAt(offset);
    const today = localWeekday(at, this._tz);
    const spans: BarSpan[] = [];
    for (const program of [...programs].reverse()) {
      // a paused program is drawn too (hatched), the engine applies nothing while it is paused
      const profile = activeProfile(program, data);
      // only the slots of this device with an action it can take (`applies` + compatibility, never a domain test)
      const of = (slot: Slot) => appliedAction(this.hass, program, entityId, labelOf(data, slot.label), slot);
      const mk = (slot: Slot, start: number, end: number, extra: Partial<BarSpan> = {}): BarSpan => {
        const label = labelOf(data, slot.label)!;
        return { start, end, color: label.color, label: labelName(this.hass, label), labelId: label.id, slotId: slot.id, startSun: sunDir(slot.start),
          endSun: slot.end ? sunDir(slot.end) : null, startSpec: slot.start, endSpec: slot.end ?? null, marker: !slot.end,
          startBase: slot.start.random_minutes ? specMinutes(this.hass, { ...slot.start, random_minutes: 0 }) : null,
          endBase: slot.end?.random_minutes ? specMinutes(this.hass, { ...slot.end, random_minutes: 0 }) : null,
          ...startStopSpan(this.hass, data, slot, label), ...(program.enabled ? {} : { paused: true }),
          ...(extra.spill ? {} : this._lightExtra(program, slot, offset)), ...extra };
      };
      const date = localDateIso(at, this._tz);
      const { today: resolved, previous } = this._deviceDays(program.id, date, entityId);
      const byId = new Map(allSlots(profile).map((slot) => [slot.id, slot]));
      const bounds = dayBounds(date, this._tz);
      const seen = new Set<string>();
      for (const r of [...(previous ?? []), ...(resolved ?? [])]) {
        const slot = byId.get(r.slot_id);
        if (seen.has(`${r.slot_id}|${r.start}`)) continue;
        seen.add(`${r.slot_id}|${r.start}`);
        if (!slot || !of(slot)) continue;
        const startMs = Date.parse(r.start), endMs = r.end ? Date.parse(r.end) : null;
        if (startMs >= bounds.endMs || (endMs === null ? startMs < bounds.startMs : endMs <= bounds.startMs)) continue;
        const spill = startMs < bounds.startMs;
        const start = spill ? 0 : localMinutes(r.start, this._tz);
        const end = endMs === null ? null : endMs >= bounds.endMs ? DAY : localMinutes(r.end!, this._tz);
        spans.push(mk(slot, start, end === null ? Math.min(DAY, start + 10) : end, {
          spill, startSun: spill ? null : sunDir(slot.start), ignored: r.ignored ?? null,
          ...(r.start_base ? { startBase: localMinutes(r.start_base, this._tz) } : {}),
          ...(r.end_base && endMs !== null && endMs < bounds.endMs ? { endBase: localMinutes(r.end_base, this._tz) } : {}),
          sun: "sun" in slot.start || Boolean(slot.end && "sun" in slot.end), startMs, endMs,
          ...(spill ? {} : this._lead(entityId, slot.id, startMs, bounds.startMs)),
        }));
      }
      // Until a preview arrives, only exact fixed schedules have an honest fallback.
      if (!previous) for (const { slot, end } of spillover(profile.days[(today + 6) % 7])) {
        if (!slot.start.random_minutes && !slot.end?.random_minutes && of(slot)) spans.push(mk(slot, 0, end, { spill: true, startSun: null }));
      }
      // a day off: the server says so (`holiday_today` and the program's status), the day that runs is the setting's
      const dayOff = offset === 0 ? holidayDayToday(profile, data, holidayApplies(data, program.id)) : null;
      if (!resolved) for (const slot of dayOff ?? profile.days[today]) {
        if (!of(slot) || slot.start.random_minutes || slot.end?.random_minutes) continue;
        const start = nominal(slot.start), end = nominal(slot.end ?? null);
        if (start !== null) spans.push(mk(slot, start, end === null ? start + 10 : end > start ? end : DAY));
      }
      if (offset === 0) spans.push(...this._committedEnds(program, entityId, bounds, spans));
    }
    return spans;
  }

  /** Light (and skipped state) of a slot of today; lights only describe the day the server computed them for. */
  private _lightExtra(program: Program, slot: Slot, offset: number): Partial<BarSpan> {
    if (offset !== 0 || this._lights?.date !== localDateIso(this._now, this._tz)) return {};
    const light = lightOf(program, slot, this._lights);
    return light ? { light, ...(light.state === "skipped" ? { skipped: true } : {}) } : {};
  }

  /** Legend under the bars: one line per kind of dots drawn (firm, estimated). */
  private _antLegend(lang: string, programs: readonly Program[]) {
    // only for the devices shown: a shutter or a switch has no heating anticipation to explain
    const shown = new Set(programs.flatMap((p) => p.entities.map((e) => e.entity_id)));
    const keys = legendKeys(this._data?.anticipation?.predictions?.filter((p) => shown.has(p.entity_id)));
    return keys.length ? html`<p class="clegend">${keys.map((k, i) => html`${i ? html`<br />` : nothing}${t(lang, k)}`)}</p>` : nothing;
  }

  /** Dotted zone of a start the server anticipates (#95): from the early start to the normal one. Nothing without a prediction. */
  private _lead(entityId: string, slotId: string, startMs: number, dayStartMs: number): Pick<BarSpan, "lead" | "leadActive" | "leadEstimate" | "noLead" | "noLeadEstimate"> {
    const predictions = this._data?.anticipation?.predictions;
    const zone = leadZone(predictions, entityId, slotId, startMs, dayStartMs);
    if (zone) return { lead: zone.lead, leadActive: zone.active, leadEstimate: zone.estimate };
    const none = noLeadMark(predictions, entityId, slotId, startMs);
    return none ? { noLead: true, noLeadEstimate: none.estimate } : {};
  }

  /**
   * Ends committed by a start that went out (issue #93) and not drawn by today's schedule (the mode changed, or the
   * schedule was edited): a marker at their time, in the colour of their setting, since they still go out.
   */
  private _committedEnds(program: Program, entityId: string, bounds: { startMs: number; endMs: number }, drawn: BarSpan[]): BarSpan[] {
    const out: BarSpan[] = [];
    for (const end of this._data!.status?.[program.id]?.committed_ends ?? []) {
      const at = Date.parse(end.at);
      const label = labelOf(this._data!, end.label);
      if (end.entity_id !== entityId || !label || at < bounds.startMs || at >= bounds.endMs) continue;
      if (drawn.some((s) => s.slotId === end.slot_id && s.endMs === at)) continue;
      const start = localMinutes(end.at, this._tz);
      out.push({ start, end: Math.min(DAY, start + 10), color: label.color, label: labelName(this.hass, label), labelId: label.id,
        slotId: end.slot_id, marker: true, startMs: at, endMs: null });
    }
    return out;
  }

  /**
   * The day-off row under Sunday in the week: the mode's day-off schedule, display only, cut at 24:00 (nothing carried over
   * from the day before). Empty without a day-off entity or when the shown mode has no day off that applies.
   */
  /** Spans of the day-off schedule of a device (null when the shown mode of its program has no day off, or no day-off entity). */
  private _holidaySpans(entityId: string, program: Program): BarSpan[] | null {
    const data = this._data;
    if (!data?.holiday_entity) return null;
    const profile = activeProfile(program, data);
    if (holidayChoice(profile) === "none" || !profile.holiday) return null;
    const slots = "copy" in profile.holiday ? profile.days[profile.holiday.copy] ?? [] : holidayOwnSlots(profile);
    const spans: BarSpan[] = [];
    for (const slot of slots) {
      const label = labelOf(data, slot.label);
      if (!label || !appliedAction(this.hass, program, entityId, label, slot)) continue;
      const start = specMinutes(this.hass, slot.start);
      const cut = passesMidnight(this.hass, slot);
      const end = slot.end ? (cut ? DAY : specMinutes(this.hass, slot.end)) : null;
      spans.push({ start, end: end ?? Math.min(DAY, start + 10), color: label.color, label: labelName(this.hass, label), labelId: label.id, slotId: slot.id,
        startSun: sunDir(slot.start), endSun: cut ? null : sunDir(slot.end), startSpec: slot.start, endSpec: slot.end ?? null, marker: !slot.end,
        ...startStopSpan(this.hass, data, slot, label), ...(program.enabled ? {} : { paused: true }) });
    }
    return spans;
  }

  /** The weekday a day off copies (0 = Monday), or null for an own day or when no day off is switched on. */
  private _holidayCopy(program: Program): number | null {
    const profile = activeProfile(program, this._data!);
    return holidayChoice(profile) !== "none" && profile.holiday && "copy" in profile.holiday ? profile.holiday.copy : null;
  }

  private _holidayRow(entityId: string, program: Program) {
    if (!this._data?.holiday_entity) return nothing;
    const spans = this._holidaySpans(entityId, program);
    if (!spans) return nothing; // no day-off setting for this device: nothing to show
    const copy = this._holidayCopy(program);
    const lang = this._lang;
    // a copied weekday: its bar and "like <day>"; an own day: the bar alone; no day off: "not configured"
    const note = copy !== null ? t(lang, "holiday_what_copy", { day: dayInText(lang, copy) }) : "";
    return html`<div class="wday wday-off ${note ? "note" : ""}" role="group" aria-label=${t(lang, "holiday_title")}>
      <span class="wname">${t(lang, "holiday_row")}</span>
      <div class="woff">
        <wp-day-bar lang=${lang} notches .window=${this._win(`week|${program.id}|${entityId}`)} zoomable .spans=${spans}></wp-day-bar>
        ${note ? html`<span class="ccopy">${note}</span>` : nothing}</div></div>`;
  }

  /** Resolved occurrences of one device for a date and the day before (see `deviceDays`). */
  private _deviceDays(programId: string, date: string, entityId: string) {
    return deviceDays(this._preview[date]?.[programId], this._preview[addDaysIso(date, -1)]?.[programId], entityId);
  }

  /** "Skipped: Close · 07:00" when the next change of this device is skipped (`skip_next_targets` names it). */
  private _skipped(entityId: string, programs: Program[]) {
    const data = this._data!;
    for (const p of programs) {
      const status = data.status[p.id];
      const target = status?.skip_next ? status.skip_next_targets?.find((x) => x.entity_id === entityId) : undefined;
      if (!target || !status?.skip_next) continue;
      const label = labelOf(data, target.label);
      const what = label ? labelName(this.hass, label) : target.action ? actionText(this.hass, this._lang, target.action) : t(this._lang, "rest_none_short");
      return html`<span class="skip"><ha-icon icon="mdi:skip-next"></ha-icon>${t(this._lang, "skip_named", { what, when: nb(formatWhen(status.skip_next, this._tz, this._lang, this._now)) })}</span>`;
    }
    return nothing;
  }

  private _next(entityId: string, programs: Program[]) {
    const data = this._data!;
    for (const p of programs) {
      if (!p.enabled) continue;
      const n = data.status[p.id]?.next_actions?.[entityId];
      if (n) return n;
    }
    return undefined;
  }

  /* ---- actions ---- */

  private _open(scope: Scope, day?: { weekday: number; offset: number }, create = false, slotId?: string): void {
    this._dialog = { kind: "schedule", scope, day, create, slotId };
  }

  /** The device has no slot at all in the active mode of its program: nothing to show or tap on its bars. */
  private _noSlots(program: Program, entityId: string): boolean {
    const mode = this._data ? activeProfile(program, this._data) : undefined;
    // a slot whose setting does nothing to this device (e.g. a temperature on a cover) does not count
    const acts = (s: Slot): boolean => {
      const label = labelOf(this._data!, s.label);
      return !label || Boolean(appliedAction(this.hass, program, entityId, label, s)); // an unknown setting still shows
    };
    return Boolean(mode) && mode!.days.every((d) => !d.some((s) => applies(s, entityId) && acts(s)));
  }

  /** Device without any slot, and the user may edit: its bars give way to its own "Create a setting" button (D4). */
  private _needsCreate(program: Program, entityId: string): boolean {
    return Boolean(this._data?.can_edit) && !this._data?.read_only && this._noSlots(program, entityId);
  }

  /** Opens the schedule screen straight on a new slot. */
  private _createButton(scope: Scope) {
    return html`<button class="create" @click=${() => this._open(scope, undefined, true)}>
      <ha-icon icon="mdi:plus"></ha-icon>${t(this._lang, "create_setting")}</button>`;
  }

  /** A short confirmation shown for a few seconds (role=status). */
  private _say(text: string): void {
    this._info = text;
    clearTimeout(this._infoTimer);
    this._infoTimer = setTimeout(() => { this._info = undefined; }, INFO_MS);
  }

  /** The message stays while the pointer or the focus is on it, then disappears INFO_MS later. */
  private _holdInfo(held: boolean): void {
    if (!this._info) return;
    clearTimeout(this._infoTimer);
    if (!held) this._infoTimer = setTimeout(() => { this._info = undefined; }, INFO_MS);
  }

  private async _toggleProgram(program: Program): Promise<void> {
    if (this._toggling.has(program.id)) return;
    this._toggling = new Set(this._toggling).add(program.id);
    const enabled = !program.enabled;
    try {
      if (enabled) {
        await this.hass.callWS({ type: "weekly_planner/program/set_enabled", program_id: program.id, enabled });
        this._say(t(this._lang, "program_resumed", { name: program.name }));  // tell that it worked
      } else {
        const choice = await pauseChoice(this, program.name);
        if (choice === null) return;
        if (choice === "none") await this.hass.callWS({ type: "weekly_planner/program/set_enabled", program_id: program.id, enabled });
        else await this.hass.callWS({ type: "weekly_planner/program/pause", program_id: program.id, hours: choice });
      }
    } catch (err) {
      this._error = errorText(this._lang, err);
    } finally {
      const pending = new Set(this._toggling);
      pending.delete(program.id);
      this._toggling = pending;
      // the switch is disabled while the call (and its dialog) runs: give the focus back to it
      void this.updateComplete.then(() => this._focusSwitch(program.id));
    }
  }

  private _focusSwitch(programId: string): void {
    Array.from(this.renderRoot.querySelectorAll<HTMLElement>("button.hours[role=switch]")).find((el) => el.dataset.program === programId)?.focus({ preventScroll: true });
  }

  private _programToggle(program: Program) {
    return html`<button class="hours" role="switch" aria-checked=${program.enabled} data-program=${program.id}
      aria-label=${program.name}
      ?disabled=${this._data?.read_only || this._toggling.has(program.id)} aria-disabled=${ariaDisabled(Boolean(this._data?.read_only || this._toggling.has(program.id)))}
      aria-describedby=${describedBy(Boolean(this._data?.read_only), "why-readonly")}
      @click=${() => void this._toggleProgram(program)}>
      <ha-icon icon=${program.enabled ? "mdi:toggle-switch" : "mdi:toggle-switch-off-outline"}></ha-icon></button>`;
  }

  /** The active mode, once, as plain text above the programs; nothing when there is a single mode. */
  /** "Day off today: Sunday’s schedule": only when today is a day off that changes a shown program's day. */
  private _holidayLine(programs: Program[]) {
    const data = this._data;
    if (!data?.holiday_today) return nothing;
    const real = localWeekday(this._now, this._tz);
    const lines = programs.flatMap((p) => {
      const h = data.status[p.id]?.holiday;
      const text = h ? holidayLine(this._lang, h, real) : null;
      return text ? [{ name: p.name, text }] : [];
    });
    if (!lines.length) return nothing;
    const same = lines.every((l) => l.text === lines[0].text);
    return html`<div class="mode-line holiday-line">${same ? html`<p>${lines[0].text}</p>` : lines.map((l) => html`<p>${l.name} · ${l.text}</p>`)}</div>`;
  }

  /** Why today's bar cannot be edited in place on a day off (shown under the bar, and on a tap of the bar). */
  /** Why today's bar is not edited in place; "" when today's schedule is not really replaced (a copy of the real weekday). */
  private _lockedText(program: Program): string {
    const real = localWeekday(this._now, this._tz);
    if (!holidayReplaces(this._data, program.id, real)) return "";
    const h = this._data?.status[program.id]?.holiday;
    return h && "copy" in h ? t(this._lang, "holiday_locked_copy", { day: dayInText(this._lang, h.copy) }) : t(this._lang, "holiday_locked");
  }

  private _lockedNote(program: Program) {
    const text = this._lockedText(program);
    return text ? html`<p class="locked-note">${text}</p>` : nothing;
  }

  private _modeLine(programs: Program[] = []) {
    const mode = this._data?.mode;
    if (!(mode?.selector && mode.options.length && mode.active)) return nothing;
    // the active mode may reuse the schedules of another one: say so when every program of the view agrees
    const sources = new Set(programs.map((p) => p.profiles.find((x) => x.name === mode.active)?.follows ?? ""));
    const source = sources.size === 1 ? [...sources][0] : "";
    const text = source ? t(this._lang, "mode_shown_follows", { name: mode.active, source }) : t(this._lang, "mode_shown", { name: mode.active });
    return html`<p class="mode-line">${text}</p>`;
  }

  /** A program with no schedule for the active mode: only "the rest of the time" applies to its devices. */
  private _noSchedule(program: Program) {
    return this._data?.status[program.id]?.no_schedule_for_mode
      ? html`<span class="no-schedule">${t(this._lang, "no_schedule_for_mode")}</span>` : nothing;
  }

  /** The device a program with several devices shows now: the chosen one, else the first. */
  private _shownDevice(program: Program): string {
    const chosen = this._deviceOf.get(program.id);
    return program.entities.some((e) => e.entity_id === chosen) ? chosen! : program.entities[0].entity_id;
  }

  private _pickDevice(program: Program, entityId: string): void {
    this._deviceOf = new Map(this._deviceOf).set(program.id, entityId);
  }

  /** One tab per device, the chosen one marked; nothing for a program with a single device. */
  private _deviceTabs(program: Program) {
    if (program.entities.length < 2) return nothing;
    const shown = this._shownDevice(program);
    const ids = program.entities.map((e) => e.entity_id);
    const key = (e: KeyboardEvent) => {
      const at = ids.indexOf(shown);
      const next = e.key === "ArrowRight" || e.key === "ArrowDown" ? (at + 1) % ids.length
        : e.key === "ArrowLeft" || e.key === "ArrowUp" ? (at + ids.length - 1) % ids.length
        : e.key === "Home" ? 0 : e.key === "End" ? ids.length - 1 : -1;
      if (next < 0) return;
      e.preventDefault();
      this._pickDevice(program, ids[next]);
      void this.updateComplete.then(() => Array.from(this.renderRoot.querySelectorAll<HTMLElement>('.devtab[aria-selected="true"]')).find((el) => el.dataset.tab === program.id)?.focus());
    };
    return html`<div class="devtabs" role="tablist" aria-label=${t(this._lang, "devices_of", { name: program.name })} @keydown=${key}>
      ${ids.map((id) => html`<button class="devtab" role="tab" data-tab=${program.id} aria-selected=${id === shown}
        tabindex=${id === shown ? 0 : -1} @click=${() => this._pickDevice(program, id)}>
        ${id === shown ? html`<ha-icon icon="mdi:check"></ha-icon>` : nothing}<span>${friendlyName(this.hass, id)}</span></button>`)}
    </div>`;
  }

  private _disabledBadge(disabled: boolean, programs: Program[] = []) {
    const until = pauseEnd(programs);
    const text = until ? t(this._lang, "paused_until", { when: nb(formatPauseEnd(until, this._tz, this._lang)) }) : t(this._lang, "program_disabled");
    return disabled ? html`<span class="badge-row"><span class="disabled-badge" role="status">${text}</span></span>` : nothing;
  }

  /* ---- render ---- */

  /** A bar that can be edited in place: today's (`kind` "today") or one of the week's. */
  /** Program name, plus the device when the program has several: what names a block's buttons. */
  /** Device first: the narrow compare column cuts the end, and programs sharing a name differ by their device. */
  private _deviceLabel(program: Program, entityId: string): string {
    return program.entities.length > 1 ? `${friendlyName(this.hass, entityId)}, ${program.name}` : program.name;
  }

  private _bar(entityId: string, program: Program, offset: number, kind: "today" | "week") {
    const at = this._dateAt(offset);
    const weekday = localWeekday(at, this._tz);
    const date = localDateIso(at, this._tz);
    const key = `${program.id}|${entityId}|${kind}|${weekday}`;
    const programs = [program];
    const win = this._win(`${kind}|${program.id}|${entityId}`);
    return html`<wp-bar-editor .hass=${this.hass} .data=${this._data} .program=${program} entity-id=${entityId}
      weekday=${weekday} .spans=${this._spans(entityId, programs, offset)} .preview=${this._deviceDays(program.id, date, entityId).today}
      .now=${offset === 0 ? localMinutes(this._now, this._tz) : null} ?hours=${kind === "today"} .window=${win} zoomable
      ?editing=${this._edit === key} ?editable=${this._barEditable(program, offset)}
      device-name=${this._deviceLabel(program, entityId)} lang=${this._lang} tz=${this._tz} view=${kind === "today" ? this._config.schedule_view ?? "bar" : "bar"}
      .rest=${(() => { const l = labelOf(this._data!, program.entities.find((e) => e.entity_id === entityId)?.default_label); return l ? labelName(this.hass, l) : t(this._lang, "rest_none"); })()}
      @edit-request=${() => (this._edit = key)} @edit-exit=${() => { if (this._edit === key) this._edit = null; }}
      locked-reason=${offset === 0 ? this._lockedText(program) : ""}
      @locked-request=${() => this._say(this._lockedText(program))}
      @edited=${(e: CustomEvent<{ undo: () => Promise<boolean>; what?: "edited_added" | "edited_deleted" | "edited_changed" }>) => this._showSnack(e.detail.undo, e.detail.what, key)}></wp-bar-editor>
      ${this._snack?.key === key && this._snackInBar() ? this._snackView(this._lang) : nothing}`;
  }

  /** A bar is edited in place when editing is allowed, the mode is not followed, and no day off replaces today's schedule. */
  private _barEditable(program: Program, offset: number): boolean {
    return Boolean(this._data?.can_edit) && !this._data?.read_only && !activeFollow(program, this._data!) && !(offset === 0 && this._lockedText(program) !== "");
  }

  /** Where today's preview stands for a device: "ready" once it arrived (only then may the day be called empty), "failed" after an error. */
  private _previewState(program: Program, entityId: string): "ready" | "failed" | "loading" {
    const date = localDateIso(this._now, this._tz);
    if (this._deviceDays(program.id, date, entityId).today !== undefined) return "ready";
    return this._failedPreviewKey ? "failed" : "loading";
  }

  /** Today as "daily times" (`schedule_view: times`): a reading list; a row opens the editor on today only when editing is allowed. */
  private _todayBlock(entityId: string, program: Program, open: (e?: Event) => void, hold = false) {
    const state = this._previewState(program, entityId);
    const editable = Boolean(this._data?.can_edit) && !this._data?.read_only && !activeFollow(program, this._data!);
    const rows = state === "ready" ? timesRows(this._spans(entityId, [program], 0), {
      tz: this._tz, nowMin: localMinutes(this._now, this._tz), nowMs: this._now.getTime() }) : [];
    const rest = labelOf(this._data!, program.entities.find((e) => e.entity_id === entityId)?.default_label);
    return html`<wp-times-day .rows=${rows} state=${state} ?paused=${!program.enabled} .rest=${rest ? labelName(this.hass, rest) : t(this._lang, "rest_none")}
      ?editable=${editable} ?hold=${hold} ?locked=${this._lockedText(program) !== ""} lang=${this._lang} device-name=${this._deviceLabel(program, entityId)}
      @open-day=${open} @retry=${() => this._retryPreviews()}></wp-times-day>`;
  }

  /**
   * Optional "Schedules" list (`show_schedule_list`) between the main graphic and the Week / Day chart buttons:
   * the rows of Daily times under a label. Not on the Daily times view (it is that list) nor on the compact list.
   */
  private _scheduleList(entityId: string, program: Program, scope: Scope) {
    const view = this._config.schedule_view;
    if (this._config.show_schedule_list !== true || view === "times" || view === "list") return nothing;
    const title = t(this._lang, "schedules_title");
    const id = `sl-${scopeKey(scope)}-${entityId}`.replace(/[^\w-]/g, "_");
    return html`<section class="schedule-list" aria-labelledby=${id}>
      <h3 id=${id} class="sl-title">${title}</h3>${this._todayBlock(entityId, program, (e?: Event) =>
        this._open(scope, { weekday: localWeekday(this._now, this._tz), offset: 0 }, false, (e as CustomEvent<{ slotId?: string }> | undefined)?.detail?.slotId), true)}</section>`;
  }

  /** "7 am"; "at 7 am" in 12 h for today (the label before it has no separator otherwise). */
  private _whenText(iso: string): string {
    const when = formatWhen(iso, this._tz, this._lang, this._now);
    const today = localDateIso(new Date(iso), this._tz) === localDateIso(this._now, this._tz);
    return today ? t(this._lang, "at_time", { time: when }) : when;
  }

  private _line(entityId: string, programs: Program[], opts: { name: string | null; icon?: string; button: Scope | null; open: Scope }) {
    const lang = this._lang;
    const data = this._data!;
    const next = this._next(entityId, programs);
    const nextLabel = labelOf(data, next?.label);
    const paused = programs.length > 0 && programs.every((p) => !p.enabled);
    const stateObj = this.hass.states[entityId];
    const icon = opts.icon ?? stateObj?.attributes.icon ?? "mdi:calendar-clock";
    const open = () => this._open(opts.open);
    const create = this._needsCreate(programs[0], entityId);
    return html`
      <div class="block">
        <div class="line">
          ${!opts.icon && !stateObj?.attributes.icon && stateObj
            ? html`<ha-state-icon class="dev" .hass=${this.hass} .stateObj=${stateObj}></ha-state-icon>`
            : html`<ha-icon class="dev" icon=${icon}></ha-icon>`}
          <div class="info">
            ${opts.name ? html`<span class="name">${opts.name}</span>` : nothing}
            ${opts.button && programs.length === 1 ? this._noSchedule(programs[0]) : nothing}
            ${opts.button ? this._disabledBadge(paused, programs) : nothing}
            <span class="now">
              <span class="state">${stateObj ? (this.hass.formatEntityState?.(stateObj) ?? stateObj.state) : "—"}</span>
              ${next ? html`<span class="next"><span class="arrow">${t(lang, "next_then")}</span> <span class="lbl">${nextLabel ? labelName(this.hass, nextLabel) : actionText(this.hass, lang, next.action)}</span>
                <span class="when nw">${nb(this._whenText(next.at))}</span></span>` : nothing}
            </span>
            ${this._skipped(entityId, programs)}
          </div>
          ${opts.button ? html`<div class="header-actions"><div class="header-icons">
            ${programs.length === 1 ? this._programToggle(programs[0]) : nothing}
            <button class="hours" aria-label=${t(lang, "hours_of", { name: opts.name ?? friendlyName(this.hass, entityId) })} title=${t(lang, "hours")} @click=${open}><ha-icon icon="mdi:calendar-edit"></ha-icon><span class="hl">${t(lang, "edit_word")}</span></button>
          </div></div>` : nothing}
        </div>
        ${create ? this._createButton(opts.open) : this._config.schedule_view === "times" ? this._todayBlock(entityId, programs[0], open) : (this._config.schedule_view === "radial" || this._config.schedule_view === "radial_12h") ? this._zoomView("today", programs[0], entityId, this._bar(entityId, programs[0], 0, "today")) : this._zoomView("today", programs[0], entityId, html`<div class="today">
          <span class="wname" title=${t(lang, "today")}>${t(lang, "today_short")}</span>
          ${this._bar(entityId, programs[0], 0, "today")}
        </div>`)}
        ${create ? nothing : this._lockedNote(programs[0])}
        ${create ? nothing : this._scheduleList(entityId, programs[0], opts.open)}
        ${create ? nothing : this._extras(opts.open, entityId, programs)}
      </div>`;
  }

  /**
   * The two collapsible parts under today's bar: the next 6 days (one thin bar each; unless `show_week_button` is off) and, unless `show_chart` is off,
   * the chart of today (same component as the schedule screen; no history is fetched while it is collapsed).
   * Stacked at every width: each button is immediately followed by its own panel (Week, week bars, Today's chart,
   * chart). The chart choice is remembered per card and device.
   */
  private _extras(scope: Scope, entityId: string, programs: Program[]) {
    const lang = this._lang;
    const weekId = chartKey(cardIdentity(this._config, "week_epoch"), scopeKey(scope), entityId);
    const weekOpen = isChartOpen(this._week, weekId, this._config.week_collapsed !== false);
    const toggleWeek = () => {
      const next = new Map(this._week).set(weekId, !weekOpen);
      this._week = next;
      this._wins.delete(`week|${programs[0].id}|${entityId}`); // another view: back to the whole day
      saveChartChoices(next, WEEK_KEY);
    };
    const days = strings(lang).days_short;
    const showChart = this._config.show_chart !== false && Boolean(this._data);
    const chartId = chartKey(cardIdentity(this._config), scopeKey(scope), entityId);
    const chartOpen = showChart && isChartOpen(this._charts, chartId, this._config.chart_collapsed !== false);
    const toggleChart = () => {
      const next = new Map(this._charts);
      next.set(chartId, !chartOpen);
      this._charts = next;
      saveChartChoices(next);
    };
    const program = programs[0];
    const who = this._deviceLabel(program, entityId);
    const date = localDateIso(this._now, this._tz);
    const { today: slots, previous } = this._deviceDays(program.id, date, entityId);
    const showWeek = this._config.show_week_button !== false;
    return html`
      ${showWeek ? html`<button class="weekbtn" aria-label=${t(lang, "week_of", { name: who })} aria-expanded=${weekOpen} @click=${toggleWeek}>
        <ha-icon icon="mdi:calendar-week"></ha-icon>${t(lang, "week")}<ha-icon class="after" icon=${weekOpen ? "mdi:chevron-up" : "mdi:chevron-down"}></ha-icon></button>` : nothing}
      ${showWeek && weekOpen ? html`<div class="week wp-appear" @window-change=${(e: Event) => this._onWindow(`week|${program.id}|${entityId}`, e)}>
        ${this._zoomTools(`week|${program.id}|${entityId}`, t(lang, "bar_zoom_week"))}
        ${[0, 1, 2, 3, 4, 5, 6].map((weekday) => {
          // the whole week, Monday to Sunday, each day at its next occurrence (today included)
          const o = (weekday - localWeekday(this._now, this._tz) + 7) % 7;
          const openDay = () => this._open(scope, { weekday, offset: o });
          return html`<div class="wday">
            <button class="wnamebtn" aria-label=${days[weekday]} @click=${openDay}>
              <span class="wname ${o === 0 ? "today" : ""}">${days[weekday]}</span></button>
            ${this._bar(entityId, program, o, "week")}</div>`;
        })}
        ${this._holidayRow(entityId, program)}
      </div>` : nothing}
      ${showChart ? html`<button class="weekbtn chartbtn" aria-label=${t(lang, "chart_day_of", { name: who })} aria-expanded=${chartOpen} @click=${toggleChart}>
        <ha-icon icon="mdi:chart-line"></ha-icon>${t(lang, "chart_day")}<ha-icon class="after" icon=${chartOpen ? "mdi:chevron-up" : "mdi:chevron-down"}></ha-icon></button>` : nothing}
      ${chartOpen ? html`<div class="chartbox wp-appear"><wp-chart .hass=${this.hass} .data=${this._data} .program=${program}
        entity-id=${entityId} date=${date} .slots=${slots ? [...(previous ?? []), ...slots] : null}
        @open-history=${(e: CustomEvent<string>) => openHistory(e.detail)}></wp-chart></div>` : nothing}`;
  }

  private _bySchedule(programs: Program[], grouped = false) {
    const lang = this._lang;
    return programs.map((p) => {
      const scope: Scope = { kind: "program", programId: p.id };
      // One device: one line named after the schedule (the name set in its settings).
      if (p.entities.length === 1) {
        return this._line(p.entities[0].entity_id, [p], { name: p.name, icon: p.icon ?? undefined, button: scope, open: scope });
      }
      return html`
      <section class="prog">
        <div class="phead">
          <ha-icon icon=${p.icon ?? "mdi:calendar-clock"}></ha-icon>
          ${grouped ? html`<h3>${p.name}${this._noSchedule(p)}${this._disabledBadge(!p.enabled, [p])}</h3>` : html`<h2>${p.name}${this._noSchedule(p)}${this._disabledBadge(!p.enabled, [p])}</h2>`}
          <div class="header-actions"><div class="header-icons">${this._programToggle(p)}
            <button class="hours" aria-label=${t(lang, "hours_of", { name: p.name })} title=${t(lang, "hours")} @click=${() => this._open(scope)}><ha-icon icon="mdi:calendar-edit"></ha-icon><span class="hl">${t(lang, "edit_word")}</span></button>
          </div></div>
        </div>
        ${this._deviceTabs(p)}
        ${this._line(this._shownDevice(p), [p], { name: null, button: null, open: { ...scope, entityId: this._shownDevice(p) } })}
      </section>`;
    });
  }

  private _compactList(programs: Program[]) {
    // the shared leading word of the group ("Volet …") is dropped from the lines; the full name stays in the title and the label
    const shortOf = commonWordPrefix(programs.map((p) => p.name));
    return programs.map((p) => {
      const scope: Scope = { kind: "program", programId: p.id };
      const next = p.entities.map((e) => ({ entity: e.entity_id, next: this._next(e.entity_id, [p]) }))
        .filter((item) => item.next).sort((a, b) => Date.parse(a.next!.at) - Date.parse(b.next!.at));
      const expanded = this._expandedProgram === p.id;
      const nextLabel = next.length ? (() => { const l = labelOf(this._data!, next[0].next!.label); return l ? labelName(this.hass, l) : actionText(this.hass, this._lang, next[0].next!.action); })() : "";
      const nextAt = next.length ? next[0].next!.at : "";
      const sameDay = next.length > 0 && localDateIso(new Date(nextAt), this._tz) === localDateIso(this._now, this._tz);
      const nextWhen = next.length ? formatWhen(nextAt, this._tz, this._lang, this._now) : "";
      // "Close at 4:55 pm" today, "Close · tomorrow 8:00 am" later
      const nextText = !next.length ? "" : sameDay ? t(this._lang, "next_at", { action: nextLabel, time: nextWhen }) : t(this._lang, "next_on", { action: nextLabel, when: nextWhen });
      return html`<section class="compact-program"><div class="compact-row">
        <ha-icon icon=${p.icon ?? "mdi:calendar-clock"}></ha-icon>
        <button class="summary" aria-expanded=${expanded} aria-controls=${`compact-${p.id}`} title=${p.name} aria-label=${next.length ? `${p.name}, ${nextText}` : p.name}
          @click=${() => { this._expandedProgram = expanded ? null : p.id; this._edit = null; }}>
          <strong><span class="sname">${shortOf(p.name)}</span><ha-icon icon=${expanded ? "mdi:chevron-up" : "mdi:chevron-down"}></ha-icon></strong>${this._noSchedule(p)}${this._disabledBadge(!p.enabled, [p])}
          ${next.length ? html`<span class="sinfo" title=${nextText}><span class="sl">${nb(nextText)}</span></span>` : html`${p.enabled ? html`<span class="sinfo">${t(this._lang, "hours")}</span>` : nothing}`}
        </button><div class="header-actions"><div class="header-icons">${this._programToggle(p)}
        <button class="hours" aria-label=${t(this._lang, "hours_of", { name: p.name })} title=${t(this._lang, "hours")}
          @click=${() => this._open(scope)}><ha-icon icon="mdi:calendar-edit"></ha-icon><span class="hl">${t(this._lang, "edit_word")}</span></button></div></div></div>
        ${expanded ? html`<div id=${`compact-${p.id}`} class="compact-details wp-appear" role="region" aria-label=${p.name}>
          ${this._deviceTabs(p)}
          ${p.entities.filter((e) => p.entities.length < 2 || e.entity_id === this._shownDevice(p)).map((e) => {
            const own: Scope = p.entities.length > 1 ? { ...scope, entityId: e.entity_id } : scope;
            return html`
            ${this._needsCreate(p, e.entity_id) ? this._createButton(own) : this._config.schedule_view === "times"
              ? html`${this._todayBlock(e.entity_id, p, () => this._open(own))}${this._extras(own, e.entity_id, [p])}` : html`${this._zoomView("today", p, e.entity_id, html`<div class="today"><span class="wname" title=${t(this._lang, "today")}>${t(this._lang, "today_short")}</span>
              ${this._bar(e.entity_id, p, 0, "today")}</div>`)}
            ${this._extras(own, e.entity_id, [p])}`}`;
          })}
        </div>` : nothing}</section>`;
    });
  }

  render() {
    if (!this._config || !this.hass) return nothing;
    const lang = this._lang;
    const data = this._data;
    const programs = data ? filterPrograms(data, this._config, this.hass) : [];
    const showTitle = this._config.title !== undefined && this._config.title !== "";
    return html`
      <ha-card>
        ${showTitle || data?.vacation
          ? html`<div class="head">
              <h1>${this._config.title ?? ""}</h1>
              ${data?.vacation ? html`<span class="chip"><ha-icon icon="mdi:pause-circle-outline"></ha-icon> ${t(lang, "vacation")}</span>` : nothing}
            </div>`
          : nothing}
        ${this._modeLine(programs)}
        ${this._holidayLine(programs)}
        ${this._info ? html`<div class="info" @pointerenter=${() => this._holdInfo(true)} @pointerleave=${() => this._holdInfo(false)}
          @focusin=${() => this._holdInfo(true)} @focusout=${() => this._holdInfo(false)}>${callout("success", "", this._info, { role: "status" })}</div>` : nothing}
        ${this._error ? html`${callout("error", "", this._error, { role: "alert" })}` : nothing}
        ${data?.read_only ? html`${callout("error", "", t(lang, "read_only"), { id: "why-readonly" })}` : nothing}
        ${!data ? html`<div class="empty">…</div>` : nothing}
        ${data && !programs.length ? html`<div class="empty" role="status">${t(lang, data.programs.length && this._config.program === undefined ? "no_matching_program" : "no_program")}</div>` : nothing}
        ${data && !programs.length ? (data.can_edit && !data.read_only
          ? html`<a class="manage-programs" href="/weekly-planner"><ha-icon icon="mdi:calendar-edit"></ha-icon>${t(lang, "ce_manage_programs")}</a>`
          // an anchor cannot be disabled: a greyed button with its reason keeps the entry on screen
          : html`<button class="manage-programs" disabled aria-disabled="true" aria-describedby="why-manage"><ha-icon icon="mdi:calendar-edit"></ha-icon>${t(lang, "ce_manage_programs")}</button>
            ${whyNote("why-manage", t(lang, "read_only"))}`) : nothing}
        ${data ? this._list(programs) : nothing}
      </ha-card>
      ${this._snack && !this._snackInBar() ? this._snackView(lang) : nothing}
      ${this._renderDialog()}`;
  }

  private _renderDialog() {
    const d = this._dialog;
    if (!d || !this._data) return nothing;
    const close = () => (this._dialog = null);
    switch (d.kind) {
      case "schedule":
        return keyed(`${scopeKey(d.scope)}|${d.scope.kind === "program" ? d.scope.entityId ?? "" : ""}`, html`<wp-schedule .hass=${this.hass} .data=${this._data} .scope=${d.scope} .day=${d.day ?? null} ?create=${Boolean(d.create)} .slotId=${d.slotId ?? null}
          .chart=${this._config.show_chart !== false} @closed=${close}></wp-schedule>`);
      case "pick":
        return html`<wp-dialog open compact heading=${t(this._lang, "compare_edit")} description=${t(this._lang, "compare_pick")} @closed=${close}>
          <p class="pickhint">${t(this._lang, "compare_pick")}</p>
          <ul class="picklist">${d.programs.map((p) => html`<li><button class="pick" @click=${() => this._open({ kind: "program", programId: p.id })}>
            <ha-icon icon=${p.icon ?? "mdi:calendar-clock"}></ha-icon><span>${p.name}</span></button></li>`)}</ul>
        </wp-dialog>`;
    }
  }

  static styles = [calloutStyles, whyStyles, css`
    button.manage-programs[disabled] { opacity: .5; cursor: default; margin-bottom: 0; }
    .why { margin: 4px 16px 16px; text-align: center; }
    .manage-programs { display: flex; font: inherit; background: none; border: 0; width: calc(100% - 32px); box-sizing: border-box; align-items: center; justify-content: center; gap: 8px; min-height: 48px; margin: 0 16px 16px; color: var(--wp-primary-text); text-decoration: none; }
    .compact-row { display: flex; align-items: center; gap: 8px; min-height: 52px; }
    .summary strong { display: flex; align-items: center; gap: 4px; }
    .compact-details { padding-bottom: 8px; }
    .devtabs { display: flex; flex-wrap: wrap; gap: 8px; padding: 4px 0 8px; }
    .devtab {
      display: flex; align-items: center; gap: 4px; min-height: 48px; max-width: 100%; padding: 0 16px; border-radius: 24px;
      border: 1px solid var(--wp-field-border); background: none; color: var(--primary-text-color); font: inherit; font-size: 0.9375rem;
      text-align: left; cursor: pointer; --mdc-icon-size: 20px;
    }
    .devtab span { min-width: 0; overflow-wrap: anywhere; }
    .devtab[aria-selected="true"] { background: var(--wp-primary-fill); border-color: var(--wp-primary-fill); color: #fff; font-weight: 600; }
    .devtab:focus-visible { outline: 2px solid var(--wp-primary-text); outline-offset: 2px; }
    /* two lines per program: the name, then in small type the next action and its time; the action gives way first (ellipsis) */
    .summary { flex: 1; min-width: 0; min-height: 48px; display: flex; flex-direction: column; justify-content: center; gap: 0; padding: 0; text-align: left; background: none; border: 0; color: inherit; font: inherit; cursor: pointer; }
    .summary strong { min-width: 0; display: flex; align-items: center; gap: 2px; line-height: 1.3; }
    .summary .sname { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .summary .no-schedule, .summary .disabled-badge { align-self: flex-start; flex: none; width: auto; white-space: nowrap; }
    .summary .sinfo { min-width: 0; display: flex; font-size: 0.8125rem; line-height: 1.3; color: var(--secondary-text-color); white-space: nowrap; font-variant-numeric: tabular-nums; }
    .summary .sl { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
    .summary .st { flex: none; }
    .summary ha-icon { --mdc-icon-size: 18px; flex: none; }
    button:disabled { opacity: .5; cursor: default; }
    ha-card { padding: 8px 16px 12px; }
    .head { display: flex; align-items: center; gap: 8px; min-height: 48px; }
    h1 { flex: 1; min-width: 0; margin: 0; font-size: 1.25rem; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .chip { display: inline-flex; align-items: center; gap: 4px; --mdc-icon-size: 14px; font-size: 0.875rem; padding: 2px 10px; border-radius: 12px; background: var(--warning-color, #ff9800); color: #000; }
    .block { padding: 8px 0; border-top: 1px solid var(--divider-color); }
    .block:first-of-type, .head + .block { border-top: none; }
    .line { display: flex; align-items: flex-start; gap: 10px; min-height: 28px; }
    .dev { --mdc-icon-size: 26px; flex: none; color: var(--secondary-text-color); margin-top: -1px; }
    .info { flex: 1; min-width: 0; display: flex; flex-wrap: wrap; align-items: baseline; column-gap: 8px; row-gap: 0; }
    .locked-note { margin: 0; padding: 4px 0; font-size: 1rem; line-height: 1.4; color: var(--secondary-text-color); }
    .holiday-line p { margin: 0; color: var(--primary-text-color); }
    .mode-line { margin: 0; padding: 4px 0 8px; font-size: 1rem; line-height: 22px; color: var(--secondary-text-color); }
    .no-schedule { display: block; flex-basis: 100%; font-size: 0.8125rem; font-weight: 400; color: var(--secondary-text-color); line-height: 20px; }
    .name { font-size: 1.0625rem; font-weight: 600; }
    .skip { flex-basis: 100%; display: inline-flex; align-items: center; gap: 4px; font-size: 0.8125rem; color: var(--secondary-text-color); --mdc-icon-size: 16px; }
    .now { font-size: 0.9375rem; display: flex; flex-wrap: wrap; min-width: 0; max-width: 100%; align-items: baseline; column-gap: 6px; color: var(--primary-text-color); }
    .nw { white-space: nowrap; }
    .state { min-width: 0; overflow-wrap: anywhere; }
    .next { min-width: 0; max-width: 100%; display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 4px; }
    .next .lbl { min-width: 0; overflow-wrap: anywhere; }
    .when { opacity: 0.8; }
    .header-actions { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; flex: none; }
    .header-icons { display: flex; align-items: center; }
    .badge-row { display: block; flex-basis: 100%; min-width: 0; margin-top: 2px; }
    .disabled-badge { display: inline-block; max-width: 100%; padding: 0 8px; border-radius: 10px; background: #b3261e; color: #fff; font-size: 0.75rem; font-weight: 600; line-height: 20px; }
    .line .header-actions { margin-top: -12px; }
    .name, .now { line-height: 24px; }
    button.hours {
      flex: none; min-width: 48px; min-height: 48px; padding: 0 4px; border-radius: 24px; border: none;
      background: none; color: var(--primary-text-color); cursor: pointer; --mdc-icon-size: 24px;
      display: inline-flex; flex-direction: column; align-items: center; justify-content: center;
    }
    button.hours .hl { font-size: 0.75rem; line-height: 1.1; }
    button.create {
      display: flex; align-items: center; justify-content: center; gap: 8px; width: 100%; min-height: 48px; margin-top: 8px;
      padding: 0 16px; border: none; border-radius: 24px; font: inherit; font-size: 1rem; font-weight: 500; cursor: pointer;
      background: var(--wp-primary-fill); color: #fff; --mdc-icon-size: 22px;
    }
    button.create:focus-visible { outline: 2px solid var(--wp-primary-text); outline-offset: 2px; }
    button.hours:hover { background: var(--secondary-background-color); }
    button.hours:disabled { opacity: 0.4; cursor: default; }
    button.hours:disabled:hover { background: none; }
    wp-bar-editor { margin-top: 2px; }
    .schedule-list { margin: 8px 0 0; }
    .sl-title { margin: 0 0 4px; font-size: 1rem; font-weight: 700; color: var(--primary-text-color); }
    .weekbtn {
      display: flex; align-items: center; gap: 4px; min-height: 48px; min-width: 48px; padding: 0 8px 0 0; border: none;
      background: none; color: var(--wp-primary-text); font: inherit; font-size: 1rem; cursor: pointer; --mdc-icon-size: 22px;
    }
    .weekbtn .after { --mdc-icon-size: 20px; }
    .chartbox { padding: 4px 0 8px; }
    .week { display: flex; flex-direction: column; gap: 0; padding-bottom: 4px; }
    .wday { display: flex; align-items: flex-start; gap: ${TIMELINE.gap}px; min-height: 48px; width: 100%; }
    .wnamebtn {
      flex: none; width: ${TIMELINE.label + TIMELINE.gap}px; margin-right: -${TIMELINE.gap}px; height: 48px; padding: 0; border: none; border-radius: 8px; background: none; color: inherit;
      font: inherit; cursor: pointer; text-align: left; display: flex; align-items: center;
    }
    .wnamebtn:hover .wname { text-decoration: underline; }
    /* one row = 48 px, the touch target: the bar fills it (44 px) and only 4 px separate two bars (owner, 2026-11-14:
       small gaps, a taller bar for the finger); the day name is level with the bar; the weekend stands a little apart */
    .wday wp-bar-editor, .wday wp-day-bar { --wp-bar-height: 44px; --wp-bar-radius: 12px; margin: 2px 0; }
    .wday:has(.wname.today) { margin-top: 18px; } /* room for the "now" clock above today's bar */
    .week > .wday:nth-child(6), .wday-off { margin-top: 6px; }
    .week > .wday:nth-child(6):has(.wname.today) { margin-top: 18px; }
    .wday-off { align-items: center; }
    .wday-off.note { margin-bottom: 18px; }
    .woff { position: relative; flex: 1; min-width: 0; }
    .wday-off .wname { line-height: 1.2; }
    .wname { flex: none; width: ${TIMELINE.label}px; font-size: 0.875rem; color: var(--secondary-text-color); }
    .wday wp-bar-editor, .wday wp-day-bar, .today wp-bar-editor { flex: 1; min-width: 0; }
    .wname.today { color: var(--primary-text-color); font-weight: 600; }
    .today { display: flex; align-items: flex-start; gap: ${TIMELINE.gap}px; padding-top: 20px; } /* room for the "now" clock above the bar */
    .today .wname { line-height: 28px; margin-top: 2px; }
    .wname.today { display: block; padding-top: 0; } /* the name of today in the week is not the "today" row above */
    .prog { padding: 8px 0 4px; border-top: 1px solid var(--divider-color); }
    .prog:first-of-type, .head + .prog { border-top: none; }
    .prog .block { border-top: none; padding: 2px 0 4px; }
    .phead { display: flex; align-items: center; gap: 10px; min-height: 48px; --mdc-icon-size: 24px; }
    .phead h2, .phead h3 { flex: 1; min-width: 0; margin: 0; font-size: 1.125rem; font-weight: 600; overflow-wrap: anywhere; }
    .snack {
      position: fixed; left: 50%; bottom: 16px; transform: translateX(-50%); z-index: 8; display: flex; align-items: center; gap: 12px;
      min-height: 48px; padding: 0 8px 0 16px; border-radius: 24px; font-size: 0.9375rem; white-space: nowrap;
      background: var(--primary-text-color); color: var(--card-background-color, #fff); box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
    }
    .snack button {
      min-height: 48px; padding: 0 12px; border: none; background: none; font: inherit; font-weight: 600; cursor: pointer;
      color: inherit; text-decoration: underline; border-radius: 24px;
    }
    /* comparison view: a group per day, a 28 px read-only bar per device (32 px rows, 4 px apart); the bar is the 44 px touch target */
    .compare { padding-bottom: 4px; }
    .ztools { margin: 8px 0 0; } /* the zoom tools of a view: under its bars (above them in the comparison), 8 px apart */
    .zview { min-width: 0; }
    .cday { display: flex; flex-direction: column; gap: 4px; padding-top: 8px; }
    /* "is-today", not "today": the plain today rule of the day row (flex, align-items: flex-start) shrank the rows of today to nothing */
    .cday.is-today .ctitle + .crow, .cday.is-today .ztools + .chead, .cday.is-today .ztools + .crow { margin-top: 14px; } /* room for the "now" clock above the first bar */
    .crow { display: flex; align-items: center; gap: ${TIMELINE.gap}px; min-height: 28px; } /* 28 px bars, 4 px apart (a two-line name makes its row taller) */
    .crow.gap { margin-top: 8px; }
    .chead { margin: 8px 0 0; font-size: 0.8125rem; font-weight: 700; color: var(--primary-text-color); overflow-wrap: anywhere; }
    .crow.off wp-day-bar { opacity: 0.7; }
    .cname { flex: none; width: 5.5rem; min-width: 76px; min-width: 0; display: flex; flex-direction: column; justify-content: center; font-size: 0.8125rem; line-height: 1.25; color: var(--secondary-text-color); }
    .cn, .cp { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .cn { white-space: normal; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; } /* two lines before the ellipsis */
    .cp { font-size: 0.75rem; line-height: 1.25; }
    .cbar { position: relative; flex: 1; min-width: 0; padding: 0; border: none; background: none; color: inherit; font: inherit; cursor: default; display: block; text-align: left; }
    .cbar wp-day-bar { --wp-bar-height: 28px; }
    .crow.note { padding-bottom: 1.5rem; }
    .ctitle { margin: 0; padding: 0; font-size: 1rem; font-weight: 600; color: var(--primary-text-color); }
    .cday.is-today .ctitle { font-weight: 700; }
    .ctitle.press { position: relative; display: flex; align-items: center; min-height: 44px; }
    .cbar.press { margin: -2px 0; padding: 2px 0; cursor: pointer; touch-action: manipulation; } /* the target runs to the middle of the 4 px gap: 32 px, no overlap */
    .cbar.press .ccopy { top: calc(100% - 2px); }
    .press:focus-visible { outline: 2px solid var(--wp-primary-text); outline-offset: 2px; }
    /* the hint bubble sits on the row touched, like the bars (bar-editor.ts), above the "now" line; .chint only tells screen readers */
    .hold-hint {
      position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); z-index: 6; max-width: 96%;
      padding: 6px 12px; border-radius: 16px; font-size: 0.8125rem; line-height: 1.3; text-align: center; pointer-events: none;
      background: var(--primary-text-color); color: var(--card-background-color, #fff);
    }
    .clegend { margin: 4px 0 0; font-size: 0.75rem; color: var(--secondary-text-color); }
    .chint { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    .cdays { display: flex; flex-wrap: wrap; gap: 6px; padding: 4px 0; }
    .cdchip {
      display: inline-flex; align-items: center; justify-content: center; min-width: 44px; min-height: 44px; padding: 0 10px; border-radius: 22px;
      border: 1px solid var(--wp-field-border); background: none; color: var(--primary-text-color); font: inherit; font-size: 0.9375rem; cursor: pointer;
    }
    .cdchip.is-today { font-weight: 700; }
    .cdchip[aria-checked="true"] { background: var(--wp-primary-fill); border-color: var(--wp-primary-fill); color: #fff; font-weight: 600; }
    .cdnote { margin: 0; padding: 0 0 4px; font-size: 0.875rem; color: var(--primary-text-color); }
    .cdchip.off { opacity: 0.5; cursor: default; }
    .cdchip:focus-visible { outline: 2px solid var(--wp-primary-text); outline-offset: 2px; }
    .cedit { display: flex; justify-content: flex-end; margin-bottom: -8px; }
    /* the mode line and the edit button share one row: the line on the left, the button on the right (no empty band between them) */
    .mode-line + .compare .cedit { margin-top: -26px; }
    .mode-line:has(+ .compare) { padding-bottom: 0; padding-right: 76px; }
    .pickhint { margin: 8px 0 12px; font-size: 1rem; line-height: 1.4; color: var(--secondary-text-color); }
    .picklist { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
    button.pick {
      display: flex; align-items: center; gap: 12px; width: 100%; min-height: 56px; padding: 8px 16px; border-radius: 28px; text-align: left;
      border: 1px solid var(--wp-field-border); background: none; color: var(--primary-text-color); font: inherit; font-size: 1rem; cursor: pointer;
    }
    button.pick span { min-width: 0; overflow-wrap: anywhere; }
    button.pick:focus-visible { outline: 2px solid var(--wp-primary-text); outline-offset: 2px; }
    .ccopy { position: absolute; left: 0; top: calc(100% + 2px); font-size: 0.8125rem; line-height: 1.25; color: var(--secondary-text-color); white-space: normal; right: 0; }
    .cnone { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-size: 0.75rem; color: var(--secondary-text-color); pointer-events: none; }
    .caxis { position: relative; height: 20px; margin-left: calc(max(76px, 5.5rem) + ${TIMELINE.gap}px); font-size: 0.75rem; color: var(--secondary-text-color); }
    .caxis span { position: absolute; top: 2px; transform: translateX(-50%); white-space: nowrap; }
    .caxis .h0 { transform: none; }
    .caxis .h24 { transform: translateX(-100%); }
    .group { margin: 12px 0 0; padding: 0 0 4px; font-size: 1rem; font-weight: 700; color: var(--primary-text-color); overflow-wrap: anywhere; }
    .empty { color: var(--primary-text-color); opacity: 0.8; padding: 16px 0; text-align: center; }
  `];
}
