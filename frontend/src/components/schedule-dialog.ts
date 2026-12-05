import { TIMELINE } from "../timeline-geometry";
// The one screen of a device or a schedule: its slots (one per row, expanded in place), the rest of
// the time, the chart of the day, the pause switch and the delete button.

import { LitElement, css, html, nothing } from "lit";
import { ariaDisabled, describedBy, whyNote, whyStyles } from "../reason";
import { customElement, property, state } from "lit/decorators.js";
import "./chart";
import "./chart-options";
import type { SourcePoint } from "../chart-sources";
import "./day-bar";
import "./zoom-tools";
import { clampWindow, type BarWindow } from "../bar-zoom";
import { sunDir, type BarSpan } from "./day-bar";
import { collectFocusable } from "./dialog";
import "./label-picker";
import "./mode-notice";
import "./slot-form";
import "./yaml-edit";
import { yamlEdited, yamlSession } from "./yaml-edit";
import type { YamlChange, YamlState } from "./yaml-edit";
import { passesMidnight } from "./holiday-section";
import { daysText, groupSlots, slotKey, specText, ALL_DAYS } from "../actions";
import type { SlotGroup } from "../actions";
import { applyEdit, compareOrigin, dayView, findGroup, freshGroup, groupId, nextTimes, overlapPair, splitBusyDays } from "../edits";
import { devicesOf, dropDeviceSlots, editForDevice, isShared, remergeIdentical } from "../device-edits";
import type { SlotPatch } from "../device-edits";
import type { RowEdit } from "../edits";
import { appliedAction, labelDomains, labelName, labelOf, labelsFor, startStopSpan } from "../labels";
import { addDaysIso } from "./chart";
import { chooseAction, confirmAction, pauseChoice } from "./confirm";
import { errorText, slotDeviceError, strings, t } from "../i18n";
import { loadServiceNames, onServiceNames } from "../services";
import { cloneSlots, effectiveProfile, friendlyName, newId } from "../planner";
import { deviceDays, fetchPreviewResponse } from "../preview-cache";
import { DAY, formatPauseEnd, localDateIso, localWeekday, minutesToClock, pauseEnd } from "../time";
import { dayInText, holidayApplies, holidayChoice, holidayDayToday, holidayOwnSlots, holidayReplaces } from "../holiday";
import { applicable, applies, normaliseEntities, sameTimes, shiftTimeSpec, specMinutes, sunBoundsInvalid } from "../slots";
import { editorStyles, langOf } from "../editors/shared";
import { conditionError } from "../conditions";
import { removalText, removesSomething, scheduleFromObject, scheduleToObject, withDaySeeds } from "../yaml-forms";
import type { Converted, ScheduleDraft, ScheduleOrigin } from "../yaml-forms";
import { scopeFromObject, scopeSnapshot, scopeToObject } from "../yaml-scope";
import { isMapping } from "../yaml-read";
import { refusalText } from "../yaml-refusal";
import { serverRefusal } from "../yaml-server-errors";
import { callout, collapse } from "../styles";
import type { HomeAssistant, PlannerData, PreviewResponse, PreviewSlot, Profile, Program, Slot, TimeSpec } from "../types";

/** The profiles with `next` in place of the one with its id, added at the end when it is new. */
const putProfile = (profiles: Profile[], next: Profile): Profile[] =>
  profiles.some((p) => p.id === next.id) ? profiles.map((p) => (p.id === next.id ? next : p)) : [...profiles, next];

/** A program screen opened from one device row carries that device (`entityId`): its schedules are shown first. */
export type Scope = { kind: "device"; entityId: string } | { kind: "program"; programId: string; entityId?: string };

export const scopeKey = (scope: Scope): string => (scope.kind === "device" ? `d:${scope.entityId}` : `p:${scope.programId}`);

/** What the day or mode text was opened on ("Edit in YAML"); `weekday` null: the whole mode. */
interface TextScope {
  programId: string;
  weekday: number | null;
  /** The mode opened (null: no mode selector) and the profile shown then, `added` when the program had none yet. */
  mode: string | null;
  opened: Profile;
  added: boolean;
  /** The device whose schedules the text shows. */
  entityId: string;
}

const emptyProfile = (id: string, name: string): Profile => ({ id, name, days: [[], [], [], [], [], [], []] });

/** The panels of the window's accordion, in their order (Mode only with a mode selector). */
type Panel = "mode" | "settings" | "schedules";

const BACK = 14;
const AHEAD = 7;

@customElement("wp-schedule")
export class WpSchedule extends LitElement {
  @property({ attribute: false }) hass!: HomeAssistant;
  @property({ attribute: false }) data!: PlannerData;
  @property({ attribute: false }) scope!: Scope;
  @property({ type: Boolean }) chart = true;
  /** Mode opened with the mode choice (null: the active mode). */
  @state() private _viewMode: string | null = null;
  @state() private _copyOpen = false;
  @state() private _optsOpen = false;
  /**
   * The open panel of the Mode / Settings / Schedules accordion (owner, 2026-11-21): exactly one is open and only the
   * open one is editable; Schedules is open when the window opens.
   */
  @state() private _panel: Panel = "schedules";
  /** The setting the Settings panel shows the details of. */
  @state() private _settingId: string | null = null;
  private _editProfileId: string | null = null;
  /** Mode of the row being edited (null: no mode, the first schedules). */
  private _editMode: string | null = null;
  /** Opened from a day of the card's week (0 = Monday, `offset` days from today): edit that day. */
  @property({ attribute: false }) day: { weekday: number; offset: number } | null = null;
  /** Opened from the card's "Create a setting" button: straight to the first slot when there is none. */
  @property({ type: Boolean }) create = false;
  /** Opened from a row of the card's Schedules list: open the editor of that slot (with `day`). */
  @property({ attribute: false }) slotId: string | null = null;

  @state() private _chartContext: { programId: string; entityId: string; mainUnit: string | null; histories: Record<string, SourcePoint[]> } | null = null;
  @state() private _chartProgram: Program | null = null;
  private _chartOwner(): Program | undefined {
    const owner = this._programs[0];
    return owner && this._chartProgram?.id === owner.id && this._chartProgram.revision > owner.revision ? this._chartProgram : owner;
  }
  private _renderChartOptions() {
    const owner = this._chartOwner();
    if (!this.chart || !owner || !this._eid || this._modeOnly) return nothing;
    const context = this._chartContext?.programId === owner.id && this._chartContext.entityId === this._eid ? this._chartContext : null;
    return html`<wp-chart-options .hass=${this.hass} .data=${this.data} .program=${owner} .entityId=${this._eid}
      .mainUnit=${context?.mainUnit ?? null} .histories=${context?.histories ?? {}}
      @chart-sources-saved=${(e: CustomEvent<Program>) => { this._chartProgram = e.detail; }}></wp-chart-options>`;
  }

  /** Row being edited: its key, "new", or "rest:<entity>". */
  @state() private _open: string | null = null;
  @state() private _group: SlotGroup | null = null;
  /** Editing one day of a group: that day, and the rest of the group kept as it is. */
  @state() private _dayOnly: number | null = null;
  private _rest: SlotGroup | null = null;
  /** Id of the group being edited (null: a new slot). */
  private _openId: string | null = null;
  /** Duplicate: the edited original, written together with its copy. */
  private _base: RowEdit | null = null;
  /** New slot from the full screen: days that overlap another slot are dropped, not refused. */
  private _dropBusy = false;
  /** Day the screen is focused on (opened from the week list), null for the whole week. */
  @state() private _focus: number | null = null;
  @state() private _note = "";
  /** The open schedule was changed or deleted elsewhere since its form opened: Save is greyed with this reason, the input
   * stays (decision 9, as Home Assistant's automation editor never reloads over an edit). */
  @state() private _stale: "" | "slot_changed_kept" | "slot_gone_kept" = "";
  /** "Edit in YAML" of the open schedule, day or mode (null: the form or the list). */
  @state() private _yaml: YamlState | null = null;
  /** The day or mode whose text is open (`_open` is "scope"); null for the text of one schedule. */
  @state() private _scope: TextScope | null = null;
  /** The form's draft as the text opened: the text is converted against it. */
  private _yamlOrigin: ScheduleOrigin | null = null;
  /** Random-delay seed of each day, from a text taken over by the form (writing a row copies one day's seed). */
  private _yamlSeeds: ScheduleDraft["seeds"] | null = null;
  /** The group as it was when opened: a change of it meanwhile is a real conflict. */
  private _origin: SlotGroup | null = null;
  /** The form's group as opened (JSON), to tell unsaved changes from none. */
  private _initialGroup = "";
  /** The setting of "the rest of the time" as its form opened, to tell unsaved changes from none. */
  private _initialRest: string | null = null;
  /** Last program saved from here: newer than the pushed data until the push arrives. */
  private _saved: Record<string, Program> = {};
  @state() private _restLabel: string | null = null;
  @state() private _programId = "";
  @state() private _error = "";
  @state() private _saving = false;
  @state() private _toggling = false;
  @state() private _offset = 0;
  /** Preview answers of the day before and of the day shown (null: none or failed). */
  @state() private _resp: [PreviewResponse, PreviewResponse] | null = null;
  /** Device chosen with the device chips ("" : the one the screen was opened from, else the first). */
  @state() private _pick = "";
  /** Editing a slot shared with other devices from this device: "one" (this device) or "all" (D1); null: not chosen. */
  @state() private _who: "one" | "all" | null = null;
  /** The opened slot runs for more than one device. */
  @state() private _shared = false;
  private _token = 0;
  private _loaded = "";

  private get _lang(): string { return langOf(this.hass); }
  private get _tz(): string { return this.hass.config.time_zone; }

  /* ---- scope ---- */

  private get _programs(): Program[] {
    const all = this.data.programs;
    const list = this.scope.kind === "device"
      ? all.filter((p) => p.entities.some((e) => e.entity_id === (this.scope as { entityId: string }).entityId))
      : all.filter((p) => p.id === (this.scope as { programId: string }).programId);
    return [...list].sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name));
  }

  /**
   * The modes of the choice: the selector's options, then the modes of this screen's programs that the selector
   * no longer offers (marked "no option"). Empty without a selector (a single mode).
   */
  private _modes(): { name: string; orphan: boolean }[] {
    const mode = this.data.mode;
    if (!mode?.selector) return [];
    const out = mode.options.map((name) => ({ name, orphan: false }));
    for (const program of this._programs) {
      for (const p of program.profiles) if (!out.some((m) => m.name === p.name)) out.push({ name: p.name, orphan: true });
    }
    return out;
  }

  /** The mode whose schedules are shown and edited (null without a selector: the program's first schedules). */
  private get _openMode(): string | null {
    const mode = this.data.mode;
    if (!mode?.selector) return null;
    if (this._viewMode !== null && this._modes().some((m) => m.name === this._viewMode)) return this._viewMode;
    return mode.active ?? mode.default ?? mode.options[0] ?? null;
  }

  /** The schedules named after the opened mode in a program, whatever they follow. */
  private _ownProfile(program: Program): Profile | undefined {
    const mode = this._openMode;
    return mode === null ? program.profiles[0] : program.profiles.find((p) => p.name === mode);
  }

  /**
   * The schedules shown and edited for the opened mode in a program (none yet: undefined; they are created on the
   * first save). A mode that follows another one shows, and edits, the schedules of its source.
   */
  private _modeProfile(program: Program): Profile | undefined {
    const own = this._ownProfile(program);
    return own ? effectiveProfile(program, own) : undefined;
  }

  /** The mode the opened mode follows in a program; null when it follows none. */
  private _followOf(program: Program): string | null {
    const own = this._ownProfile(program);
    return own && effectiveProfile(program, own) !== own ? own.follows ?? null : null;
  }

  /** The opened mode is not the active one: its schedules are edited, nothing else of the program. */
  private get _modeOnly(): boolean {
    const mode = this.data.mode;
    return Boolean(mode?.selector) && this._openMode !== null && this._openMode !== mode!.active;
  }

  /** The schedules being edited; for a mode with none yet, an empty week that the first save creates. */
  private _editProfile(program: Program): Profile | undefined {
    if (this._editProfileId === null) return undefined;
    const found = program.profiles.find((p) => p.id === this._editProfileId);
    if (found || this._editMode === null) return found;
    return program.profiles.find((p) => p.name === this._editMode)
      ?? { id: this._editProfileId, name: this._editMode, days: [[], [], [], [], [], [], []] };
  }

  /** Every device of the screen (the program's devices, or the one device of a device scope). */
  private get _entities(): string[] {
    if (this.scope.kind === "device") return [this.scope.entityId];
    const program = this._programs[0];
    return program ? program.entities.map((e) => e.entity_id) : [];
  }

  /** Device whose schedules are shown and edited (per-device screen, #34). */
  private get _eid(): string {
    const list = this._entities;
    if (this._pick && list.includes(this._pick)) return this._pick;
    const wanted = this.scope?.entityId;
    return wanted && list.includes(wanted) ? wanted : list[0] ?? "";
  }

  /** Devices of the program being edited (program order). */
  private _devices(program: Program | undefined = this._programs.find((p) => p.id === this._programId) ?? this._programs[0]): string[] {
    return program ? devicesOf(program) : [];
  }

  /** Resolved slots of the shown device for the chart (previous-day spill included, no duplicate). */
  private get _slots(): PreviewSlot[] | null {
    if (!this._resp) return null;
    const { today, previous } = deviceDays(this._resp[1], this._resp[0], this._eid);
    return [...(previous ?? []), ...(today ?? [])];
  }

  private get _title(): string {
    if (this.scope.kind === "device") return friendlyName(this.hass, this.scope.entityId);
    return this._programs[0]?.name ?? "";
  }

  /**
   * The screen shows and edits the slots of the chosen device only: those that target it (`applies`) and whose
   * setting it can take (a slot of an unknown setting stays visible, to be fixed).
   */
  private _include = (slot: Slot): boolean =>
    this._shows(slot, this._eid, this._programs.find((p) => p.id === this._programId) ?? this._programs[0]);

  private _shows(slot: Slot, eid: string, program: Program | undefined): boolean {
    if (!eid) return true;
    if (!applies(slot, eid)) return false;
    const label = labelOf(this.data, slot.label);
    return !label?.action || !program || Boolean(appliedAction(this.hass, program, eid, label, slot));
  }

  private _minutes = (spec: TimeSpec): number => specMinutes(this.hass, spec);

  private _rows(): { program: Program; group: SlotGroup; key: string }[] {
    const out: { program: Program; group: SlotGroup; key: string }[] = [];
    for (const program of this._programs) {
      const profile = this._editProfileId !== null && program.id === this._programId ? this._editProfile(program) : this._modeProfile(program);
      if (!profile) continue;
      for (const group of groupSlots(profile, this._include, this._minutes)) {
        if (this._focus !== null && !group.days.includes(this._focus)) continue;
        out.push({ program, group, key: `${program.id}|${group.ids[group.days[0]]}` });
      }
    }
    return out;
  }

  /* ---- lifecycle / chart ---- */

  /** Two-column layout on (the grid of `.cols`): the week and the chart then stay beside every panel of the accordion. */
  @state() private _wide = false;
  private _colsRo?: ResizeObserver;
  private _colsEl?: Element;

  protected updated(): void {
    const cols = this.renderRoot.querySelector(".cols");
    if (!cols || cols === this._colsEl) return;
    this._colsEl = cols;
    const measure = () => { this._wide = getComputedStyle(cols).display === "grid"; };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    this._colsRo?.disconnect();
    this._colsRo = new ResizeObserver(measure);
    this._colsRo.observe(cols);
  }

  /** A setting exists for the shown devices. */
  private get _hasSettings(): boolean {
    return labelsFor(this.hass, this.data, this._entities, this._programs[0]).length > 0;
  }

  firstUpdated(): void {
    this._loadNames();
    if (this.create && !this.day) {
      // the empty screen's button: straight to a new schedule; without any setting yet, to the creation of one
      if (!this._rows().length && this._canEdit) {
        if (this._hasSettings) this._add();
        else this._panel = "settings";
      }
      return;
    }
    // no setting yet: the first one has to be created in the Settings panel
    if (!this.day && this._canEdit && !this._hasSettings) this._panel = "settings";
    if (!this.day) return;
    const { weekday, offset } = this.day;
    if (offset >= -BACK && offset <= AHEAD) this._offset = offset;
    this._focus = weekday;
    const wanted = this.slotId;
    const row = wanted ? this._rows().find((r) => Object.values(r.group.ids).includes(wanted)) : undefined;
    if (row) { this._openRow(row.key, row.program, row.group); return; }
    // a day without a slot: straight to a new one
    if (!this._rows().length && this._canEdit) this._add([weekday]);
  }

  /** Translated service names of the actions of the labels. */
  private _loadNames(): void {
    void loadServiceNames(this.hass, labelDomains(this.data.labels)).then((ok) => ok && this.requestUpdate());
  }

  willUpdate(changed: Map<string, unknown>): void {
    if (changed.has("scope") && changed.get("scope") !== undefined) this._pick = "";
    const owner = this._programs[0];
    if (this.chart && owner && this.hass && !this._modeOnly) {
      const key = `${owner.id}|${owner.revision}|${this._modeProfile(owner)?.id}|${this._date}|${this.data.holiday_today ? "off" : ""}`;
      if (key !== this._loaded) {
        this._loaded = key;
        void this._loadPreview(owner.id, owner.revision, this._date, key, this._modeProfile(owner)?.id);
      }
    }
  }

  private get _today(): string { return localDateIso(new Date(), this._tz); }
  private get _date(): string { return addDaysIso(this._today, this._offset); }

  private async _loadPreview(programId: string, revision: number, date: string, key: string, profileId?: string): Promise<void> {
    const token = ++this._token;
    try {
      const results = await Promise.all([addDaysIso(date, -1), date].map((day) => fetchPreviewResponse(this.hass, programId, revision, day, profileId)));
      if (token === this._token && key === this._loaded) this._resp = [results[0], results[1]];
    } catch {
      if (token === this._token) this._resp = null;
    }
  }

  private _go(delta: number): void {
    const next = this._offset + delta;
    if (next < -BACK || next > AHEAD) return;
    this._resp = null;
    this._offset = next;
  }

  /* ---- editing state ---- */

  private get _canEdit(): boolean {
    return this.data.can_edit && !this.data.read_only;
  }

  /** A typed YAML text is never dropped without a question (another row, the rest of the time, a new schedule…). */
  private _keepText(): true | Promise<boolean> {
    if (!this._yaml?.modified) return true;
    const lang = this._lang;
    return confirmAction(this, t(lang, "edit_discard"), t(lang, "edit_discard_yes"), t(lang, "edit_discard_no"));
  }

  private _expand(
    key: string, program: Program, group: SlotGroup | null,
    opts: { restLabel?: string | null; rest?: SlotGroup | null; dayOnly?: number | null; openId?: string | null; origin?: SlotGroup | null } = {},
  ): void {
    const left = this._keepText();
    if (left === true) this._expandNow(key, program, group, opts);
    else void left.then((yes) => { if (yes) this._expandNow(key, program, group, opts); });
  }

  /** Cancel of a form or a text: a typed text is asked about first. */
  private _cancelAsk(): void {
    const left = this._keepText();
    if (left === true) this._cancel();
    else void left.then((yes) => { if (yes) this._cancel(); });
  }

  private _expandNow(
    key: string, program: Program, group: SlotGroup | null,
    opts: { restLabel?: string | null; rest?: SlotGroup | null; dayOnly?: number | null; openId?: string | null; origin?: SlotGroup | null } = {},
  ): void {
    this._editMode = this._openMode;
    this._editProfileId = this._modeProfile(program)?.id ?? newId();
    this._setPanel("schedules");  // a schedule form lives in the Schedules panel
    this._open = key;
    this._programId = program.id;
    this._group = group ? structuredClone(group) : null;
    this._initialGroup = JSON.stringify(this._group);
    this._restLabel = opts.restLabel ?? null;
    this._initialRest = this._restLabel;
    this._rest = opts.rest ?? null;
    this._dayOnly = opts.dayOnly ?? null;
    this._openId = opts.openId ?? null;
    this._base = null;
    this._origin = opts.origin ? structuredClone(opts.origin) : null;
    this._dropBusy = false;
    this._who = null;
    this._shared = Boolean(group && opts.openId && this._eid && isShared(group.slot, devicesOf(program)));
    this._stale = "";
    this._dropYaml();
    this._error = "";
    this._note = "";
    // Show the top of the opened row, not the bottom of its form.
    void this.updateComplete.then(() => requestAnimationFrame(() => { this._revealEditor(); this._focusEditor(); }));
  }

  /** The focus follows the row that turned into an editor: it goes to the editor's first control. */
  private _focusEditor(): void {
    // a day or mode text: its title, at the top, rather than the end of Home Assistant's editor
    const title = this._scope ? this.renderRoot.querySelector<HTMLElement>(".editor h4") : null;
    if (title) { title.focus({ preventScroll: true }); return; }
    const editor = this.renderRoot.querySelector<HTMLElement>(".editor");
    // the three-dot menu comes first but is not where editing starts
    if (editor) (collectFocusable(editor).find((el) => !el.classList.contains("yaml-more")) ?? editor).focus({ preventScroll: true });
  }

  /** The editor closed: the focus goes back to the row it replaced (or to "add" for a new one). */
  private _focusRow(key: string | null): void {
    void this.updateComplete.then(() => requestAnimationFrame(() => {
      const root = this.renderRoot;
      const row = key && key !== "new" ? Array.from(root.querySelectorAll<HTMLElement>("button.row[data-key]")).find((el) => el.dataset.key === key) : undefined;
      (row ?? root.querySelector<HTMLElement>("button.row.add"))?.focus({ preventScroll: true });
    }));
  }

  /** A day or mode text closed: the focus goes back to its menu. */
  private _focusMenu(weekday: number | null): void {
    void this.updateComplete.then(() => requestAnimationFrame(() => {
      const menu = this.renderRoot.querySelector<HTMLElement>(`wp-yaml-menu[data-level="${weekday === null ? "mode" : "day"}"]`);
      menu?.shadowRoot?.querySelector<HTMLElement>(".yaml-more")?.focus({ preventScroll: true });
    }));
  }

  /** Brings the opened editor into view. In two columns the schematic sits beside it: scroll only if the editor's top is out of view. */
  private _revealEditor(): void {
    const editor = this.renderRoot.querySelector<HTMLElement>(".editor");
    if (!editor) return;
    const dialogRoot = this.renderRoot.querySelector("wp-dialog")?.shadowRoot;
    const twoColumns = (dialogRoot?.querySelector<HTMLElement>(".panel")?.getBoundingClientRect().width ?? 0) >= 736;
    const content = dialogRoot?.querySelector<HTMLElement>(".content");
    if (!twoColumns || !content) { editor.scrollIntoView({ block: "start" }); return; }
    const e = editor.getBoundingClientRect();
    const c = content.getBoundingClientRect();
    if (e.top >= c.top && e.top < c.bottom) return; // already in view: do not push the schematic out of sight
    content.scrollTop += e.top - c.top;
  }

  /** Opens a slot row: the whole group, or only the focused day of it. */
  private _openRow(key: string, program: Program, group: SlotGroup): void {
    if (this._followOf(program)) { void this._askFollow(program, () => this._openRowNow(key, program, group)); return; }
    this._openRowNow(key, program, group);
  }

  private _openRowNow(key: string, program: Program, group: SlotGroup): void {
    const openId = groupId(group) ?? null;
    if (this._focus !== null && group.days.includes(this._focus)) {
      const { draft, rest } = dayView(group, this._focus);
      this._expand(key, program, draft, { rest, dayOnly: this._focus, openId, origin: group });
    } else {
      this._expand(key, program, group, { openId, origin: group });
    }
  }

  /** Escape with a row editor open closes only that editor (its edit is discarded, the focus goes back to its row). */
  private _onEscape(e: Event): void {
    if (this._open === null) return;
    e.preventDefault();
    void this._guardClose().then((ok) => { if (ok) this._cancel(); });
  }

  /** Closes the open schedule form without saving; `refocus`: the focus goes back to its row. */
  private _cancel(refocus = true): void {
    const closed = this._open;
    if (closed !== null && refocus) {
      if (this._scope) this._focusMenu(this._scope.weekday);
      else this._focusRow(closed);
    }
    this._editProfileId = null;
    this._editMode = null;
    this._open = null;
    this._group = null;
    this._dayOnly = null;
    this._rest = null;
    this._openId = null;
    this._base = null;
    this._origin = null;
    this._dropBusy = false;
    this._who = null;
    this._shared = false;
    this._restLabel = null;
    this._error = "";
    this._stale = "";
    this._dropYaml();
  }

  /** A new slot: all days from the full screen, one day when focused (starting after that day's last slot). */
  private _add(days: number[] = this._focus === null ? ALL_DAYS : [this._focus]): void {
    const owner = this._programs[0];
    if (owner && this._followOf(owner)) { void this._askFollow(owner, () => this._addNow(days)); return; }
    this._addNow(days);
  }

  private _addNow(days: number[]): void {
    const program = this._programs[0];
    const eid = this._eid;
    if (!program || !eid) return;
    const first = labelsFor(this.hass, this.data, [eid], program)[0];
    const day = days.length === 1 ? days[0] : null;
    const times = day === null ? undefined : nextTimes(this._modeProfile(program)?.days[day] ?? [], this._minutes, eid);
    // the new slot starts after the last one of the day and has no end (“One-time” is the default)
    const group = freshGroup(first?.id ?? "", days, times && { start: times.start });
    // a new slot belongs to the device it is created from ("Also for" adds others); absent for a single device (D5)
    const entities = normaliseEntities([eid], devicesOf(program));
    if (entities) group.slot.entities = entities;
    this._expand("new", program, group, { dayOnly: day });
    this._dropBusy = day === null;
  }

  /** A new slot like the open one (as edited), right after it: same length, same days and action. */
  private _duplicate(): void {
    const program = this._programs.find((p) => p.id === this._programId);
    const g = this._group;
    if (!program || !g) return;
    const problem = this._problem();
    if (problem) {
      this._error = problem;
      return;
    }
    const { start, end } = g.slot;
    const from = specMinutes(this.hass, start);
    const length = end ? Math.max(15, specMinutes(this.hass, end) - from) : 60;
    const base: RowEdit = { openId: this._openId, rest: this._rest, draft: structuredClone(g) };
    const dayOnly = this._dayOnly;
    const copy = freshGroup(g.slot.label, g.days);
    copy.slot = {
      ...structuredClone(g.slot), id: copy.slot.id,
      start: shiftTimeSpec(this.hass, start, length),
      end: end ? shiftTimeSpec(this.hass, end, length) : null,
    };
    // a copy pushed past midnight would be empty: keep its length and end it at 24:00 instead
    if (copy.slot.end && specMinutes(this.hass, copy.slot.start) >= specMinutes(this.hass, copy.slot.end)) {
      copy.slot.start = { time: minutesToClock(Math.max(0, DAY - length)) };
      copy.slot.end = { time: minutesToClock(DAY) };
    }
    const origin = this._origin;
    const profileId = this._editProfileId;
    this._expand("new", program, copy, { dayOnly });
    this._editProfileId = profileId;
    this._base = base;
    this._origin = origin;
  }

  /* ---- saving ---- */

  /** The newest known version of a program: the pushed data, or what this screen saved last. */
  private _live(programId: string): Program | undefined {
    const pushed = this.data.programs.find((p) => p.id === programId);
    const saved = this._saved[programId];
    return saved && (!pushed || saved.revision > pushed.revision) ? saved : pushed;
  }

  private async _saveProgram(program: Program): Promise<"ok" | "conflict" | "error"> {
    this._saving = true;
    try {
      const res = await this.hass.callWS<{ program?: Program }>({ type: "weekly_planner/program/save", program: structuredClone(program) });
      if (res?.program) {
        this._saved[program.id] = res.program;
        this.dispatchEvent(new CustomEvent("schedule-program-saved", { detail: res.program, bubbles: true, composed: true }));
      }
      return "ok";
    } catch (err) {
      const e = err as { code?: string; message?: string };
      if (e?.code === "conflict") return "conflict";
      const said = this._yaml ? this._yamlServerText(err, program) : "";
      if (e?.code === "unauthorized") this._error = t(this._lang, "err_unauthorized");
      else if (said) this._error = said;
      else if (e?.message?.includes("unknown_label")) this._error = t(this._lang, "err_label");
      else if (e?.message?.includes("earliest_after_latest")) this._error = t(this._lang, "err_sun_bounds");
      else if (e?.message?.includes("random_window_too_short")) this._error = t(this._lang, "random_too_short");
      else if (slotDeviceError(this._lang, e?.message, (eid) => friendlyName(this.hass, eid))) this._error = slotDeviceError(this._lang, e?.message, (eid) => friendlyName(this.hass, eid))!;
      else if (e?.message?.includes("overlapping_slots")) this._error = t(this._lang, "w_err_overlap");
      else if (/offset|invalid_random_minutes|at most|at least|out of range|invalid_time|invalid_clock/i.test(e?.message ?? "")) this._error = t(this._lang, "err_time_range");
      else this._error = t(this._lang, "ss_err_save");
      return "error";
    } finally {
      this._saving = false;
    }
  }

  /**
   * Builds the change on the CURRENT program and saves it. A revision mismatch is retried once on top of
   * the fresh data, then reported. `build` returns the program to save, or a message / a changed group.
   */
  private async _commit(
    programId: string,
    build: (live: Program) => { program: Program } | { error: string } | { changed: true },
  ): Promise<boolean> {
    let live = this._live(programId);
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!live) return false;
      const built = build(live);
      if ("error" in built) {
        this._error = built.error;
        return false;
      }
      if ("changed" in built) return false;
      const result = await this._saveProgram(built.program);
      if (result === "ok") return true;
      if (result === "error") return false;
      try {
        const fresh = await this.hass.callWS<PlannerData>({ type: "weekly_planner/get" });
        live = fresh.programs.find((p) => p.id === programId);
        if (live) this._saved[programId] = live;
      } catch {
        break;
      }
    }
    this._error = t(this._lang, "ss_err_save");
    return false;
  }

  /** Names the two colliding slots, the day and their times (the generic sentence when nothing is found). */
  private _overlapText(profile: Profile): string {
    const lang = this._lang;
    const pair = overlapPair(profile);
    if (!pair) return t(lang, "w_err_overlap");
    const name = (slot: Slot) => {
      const label = labelOf(this.data, slot.label);
      return label ? labelName(this.hass, label) : t(lang, "w_err_overlap_slot");
    };
    const time = (slot: Slot) => `${specText(lang, slot.start)}${slot.end ? ` → ${specText(lang, slot.end)}` : ""}`;
    return t(lang, "w_err_overlap_detail", {
      day: strings(lang).days_short[pair.day],
      a: name(pair.a), a_time: time(pair.a), b: name(pair.b), b_time: time(pair.b),
    });
  }

  private _problem(): string {
    return this._problemOf(this._group);
  }

  private _problemOf(g: SlotGroup | null): string {
    const lang = this._lang;
    if (!g) return "";
    if (!g.days.length) return t(lang, "err_days");
    if (sunBoundsInvalid(g.slot.start) || sunBoundsInvalid(g.slot.end)) return t(lang, "err_sun_bounds");
    if (sameTimes(g.slot)) return t(lang, "w_err_same");
    if (!labelOf(this.data, g.slot.label)) return t(lang, "err_action");
    if (g.slot.end_label != null && !labelOf(this.data, g.slot.end_label)) return t(lang, "err_end_action");
    if (this._shared && this._who === null && this._contentChanged(g)) return t(lang, "who_pick");
    return "";
  }

  /** Something other than the devices changed in the open slot (times, days, setting): D1 asks for whom. */
  private _contentChanged(g: SlotGroup | null = this._group): boolean {
    const origin = this._origin;
    if (!origin || !g) return false;
    const strip = (slot: Slot): string => slotKey({ ...slot, entities: undefined, seed: undefined });
    const days = [...(this._dayOnly !== null ? [this._dayOnly] : origin.days)].sort();
    return strip(g.slot) !== strip(origin.slot) || JSON.stringify([...g.days].sort()) !== JSON.stringify(days);
  }

  /** "This device" / "All (N)" for a shared slot (D1). "This device" keeps the slot's devices as they were. */
  private _pickWho(who: "one" | "all"): void {
    this._who = who;
    this._error = "";
    const g = this._group;
    const origin = this._origin;
    if (who === "one" && g && origin) {
      const { entities: _e, ...slot } = g.slot;
      this._group = { ...g, slot: origin.slot.entities ? { ...slot, entities: [...origin.slot.entities] } : slot };
    }
  }

  /**
   * The values of the open slot that an edit for one device changes (never its id, devices or seed). An absent
   * field stays undefined: `editForDevice` drops undefined fields, so it keeps the slot's own value.
   */
  private _patch(slot: Slot): SlotPatch {
    return { start: slot.start, end: slot.end ?? null, label: slot.label, end_label: slot.end_label ?? null, conditions: slot.conditions, color: slot.color,
      anticipation: slot.anticipation ?? null };
  }

  /**
   * Days of the open group edited for this device only (D1 "This device"), rebuilt on the fresh program. On each edited
   * day the shared slot is split (copy-on-write, `editForDevice`: the kept part keeps its id, the copy gets the seed);
   * a day the slot did not have gets a copy for this device; a day taken off stops the slot for this device only.
   * Null: the slot no longer runs for the device (someone else changed it meanwhile).
   */
  private _forDevice(days: Slot[][], origin: SlotGroup, draft: SlotGroup | null, devices: string[]): Slot[][] | null {
    const eid = this._eid;
    const edited = this._dayOnly !== null ? [this._dayOnly] : origin.days;
    const wanted = draft?.days ?? [];
    for (const d of new Set([...edited, ...wanted])) {
      const id = origin.ids[d];
      if (id) {
        const res = editForDevice(days, id, eid, draft && wanted.includes(d) ? this._patch(draft.slot) : null, { devices });
        if (!res) return null;
        days = res.days;
      } else if (draft && wanted.includes(d)) {
        const { seed: _s, ...slot } = structuredClone(draft.slot);
        days = days.map((x, i) => (i === d ? [...x, { ...slot, id: newId(), entities: [eid] }] : x));
      }
    }
    return days.map((x) => [...x].sort((a, b) => this._minutes(a.start) - this._minutes(b.start)));
  }

  /**
   * The group being edited against the current profile. False: unchanged, or merged when only its other days moved.
   * True: changed meanwhile (then the editor shows the new version, or closes if it is gone).
   */
  private _originChanged(profile: Profile, _program: Program): boolean {
    const origin = this._origin;
    if (!origin || !this._openId) return false;
    const fresh = findGroup(profile, this._include, this._minutes, this._openId);
    const state = compareOrigin(fresh, origin);
    if (state === "same") return false;
    if (state === "days" && fresh && this._dayOnly !== null && fresh.days.includes(this._dayOnly)) {
      this._rest = dayView(fresh, this._dayOnly).rest;
      this._origin = structuredClone(fresh);
      return false;
    }
    // what was typed is never replaced nor closed: the save is refused and the input stays (decision 9)
    if (this._yaml) {
      this._error = t(this._lang, fresh ? "yaml_slot_changed" : "yaml_slot_gone");
      return true;
    }
    this._stale = fresh ? "slot_changed_kept" : "slot_gone_kept";
    return true;
  }

  /** The open form's schedule as it now is elsewhere ("" while it is the one the form opened); no side effect. */
  private _staleNow(live: Program | undefined): "" | "slot_changed_kept" | "slot_gone_kept" {
    if (this._stale) return this._stale;
    if (!live || this._scope || this._yaml || this._open === null || this._open.startsWith("rest:")) return "";
    const profile = this._editProfile(live);
    if (!profile) return this._open === "new" ? "" : "slot_gone_kept";
    const origin = this._origin;
    if (!origin || !this._openId) return "";
    const fresh = findGroup(profile, this._include, this._minutes, this._openId);
    const state = compareOrigin(fresh, origin);
    if (state === "same" || (state === "days" && fresh && this._dayOnly !== null && fresh.days.includes(this._dayOnly))) return "";
    return fresh ? "slot_changed_kept" : "slot_gone_kept";
  }

  /** A save built on fresh data finds the schedule's mode gone: refused, the input stays. */
  private _goneOnSave(): { changed: true } {
    this._stale = "slot_gone_kept";
    return { changed: true };
  }

  private async _saveRow(): Promise<void> {
    if (this._scope) return this._saveScope();
    if (this._yaml) return this._saveYaml();
    await this._writeRow(this._group, this._yamlSeeds);
  }

  /** Saves a draft of the open schedule; `seeds`: the seed of each day of a draft that came from a text. */
  private async _writeRow(draft: SlotGroup | null, seeds: ScheduleDraft["seeds"] | null): Promise<void> {
    const live = this._live(this._programId);
    if (!live || !this._editProfile(live)) {
      if (this._yaml) this._error = t(this._lang, "yaml_slot_gone");
      else this._stale = "slot_gone_kept";
      return;
    }
    const program = this._live(this._programId);
    if (!program || !draft) return;
    const problem = this._problemOf(draft);
    if (problem) {
      this._error = problem;
      return;
    }
    if (this._shared && this._who === "one" && this._contentChanged(draft)) {
      let stale = false;
      const ok = await this._commit(program.id, (live) => {
        const profile = this._editProfile(live);
        if (!profile) { stale = true; return this._goneOnSave(); }
        if (this._originChanged(profile, live) || !this._origin) { stale = true; return { changed: true }; }
        const days = this._forDevice(profile.days, this._origin, draft, devicesOf(live));
        if (!days) { stale = true; this._stale = "slot_changed_kept"; return { changed: true }; }
        const next = { ...profile, days };
        if (overlapPair(next)) return { error: this._overlapText(next) };
        return { program: { ...live, profiles: putProfile(live.profiles, next) } };
      });
      if (ok && !stale) this._cancel();
      return;
    }
    const include = this._include;
    let dropped: number[] = [];
    let changed = false;
    const saved = await this._commit(program.id, (live) => {
      const profile = this._editProfile(live);
      if (!profile) { changed = true; return this._goneOnSave(); }
      if (this._originChanged(profile, live)) {
        changed = true;
        return { changed: true };
      }
      let current = profile;
      if (this._base) current = applyEdit(current, include, this._minutes, this._base);
      let group = draft;
      dropped = [];
      if (this._dropBusy) {
        const { free, busy } = splitBusyDays(current, include, draft.slot, draft.days);
        if (!free.length) return { error: this._overlapText(applyEdit(current, include, this._minutes, { openId: this._openId, rest: this._rest, draft })) };
        group = { ...draft, days: free };
        dropped = busy;
      }
      const applied = applyEdit(current, include, this._minutes, { openId: this._openId, rest: this._rest, draft: group });
      const edited = seeds ? withDaySeeds(applied, seeds) : applied;
      // copies that became identical again (other devices) are merged back into one slot (D1)
      const next = { ...edited, days: edited.days.map((d) => remergeIdentical(d, devicesOf(live)).day) };
      if (overlapPair(next)) return { error: this._overlapText(next) };
      return { program: { ...live, profiles: putProfile(live.profiles, next) } };
    });
    if (saved && !changed) {
      this._cancel();
      if (dropped.length) this._note = t(this._lang, "w_dropped", { days: dropped.map((d) => strings(this._lang).days_short[d]).join(" ") });
    }
  }

  /* ---- "Edit in YAML" (#132) ---- */

  private _dropYaml(): void {
    this._scope = null;
    this._yaml = null;
    this._yamlOrigin = null;
    this._yamlSeeds = null;
  }

  private _openYaml(): void {
    const program = this._live(this._programId);
    const profile = program && this._editProfile(program);
    if (!profile || !this._group) return;
    this._yamlOrigin = { group: structuredClone(this._group), profile };
    this._yaml = yamlSession(scheduleToObject(this._group));
    this._error = "";
  }

  /** The menu: from the form to the text, and back when the text can be taken over (nothing is saved). */
  private _toggleYaml(): void {
    if (!this._yaml) { this._openYaml(); return; }
    const draft = this._yamlDraft();
    if (!draft || "error" in draft) return;
    this._group = draft.group;
    if (draft.seeds) this._yamlSeeds = draft.seeds;
    this._yaml = null;
    this._error = "";
  }

  private _yamlChange(e: CustomEvent<YamlChange>): void {
    e.stopPropagation();
    if (!this._yaml) return;
    const next = yamlEdited(this._yaml, e.detail);
    if (next !== this._yaml) this._error = "";
    this._yaml = next;
  }

  /** The form's draft as the text says it, or what is refused ("": the text is invalid, the editor says why). */
  private _yamlDraft(): { group: SlotGroup; seeds: ScheduleDraft["seeds"] | null } | { error: string } | null {
    const yaml = this._yaml;
    let origin = this._yamlOrigin;
    const program = this._live(this._programId);
    if (!yaml || !origin || !program || !this._group) return null;
    if (!yaml.valid) return { error: "" };
    let found = yaml.value;
    // a new schedule belongs to the device it is created from: deleting its `entities` line does not give it to all
    if (this._open === "new" && origin.group.slot.entities && isMapping(found) && found.entities === undefined) {
      const entities = normaliseEntities([this._eid], devicesOf(program));
      if (entities) found = { ...found, entities };
    }
    // "This device": the devices must stay those of the stored schedule
    if (this._who === "one" && this._origin) {
      const { entities: _shown, ...slot } = origin.group.slot;
      const stored = this._origin.slot.entities;
      origin = { ...origin, group: { ...origin.group, slot: stored ? { ...slot, entities: stored } : slot } };
    }
    const result = scheduleFromObject(found, this._yamlContext(program), origin, { thisDevice: this._who === "one" });
    if (!result.ok) return { error: refusalText(this._lang, result.error) };
    return result.changed ? result.value : { group: this._group, seeds: null };
  }

  private _yamlContext(program: Program) {
    return { hass: this.hass, labels: this.data.labels, newId, program, canEditConditions: this.data.can_edit_conditions !== false };
  }

  /** The draft is the schedule as the form opened it. */
  private _asOpened(group: SlotGroup): boolean {
    const opened = JSON.parse(this._initialGroup) as SlotGroup;
    return slotKey(group.slot) === slotKey(opened.slot) && String([...group.days].sort()) === String([...opened.days].sort());
  }

  private async _saveYaml(): Promise<void> {
    if (!this._canEdit || this._saving) return;
    const draft = this._yamlDraft();
    if (!draft || "error" in draft) return;
    const { group } = draft;
    const isNew = this._open === "new";
    // nothing changed: no save (a save may run the actions again)
    if (!isNew && this._asOpened(group)) { this._cancel(); return; }
    // changed elsewhere meanwhile: said before any question
    const live = this._live(this._programId);
    const profile = live && this._editProfile(live);
    if (!isNew && live && profile && this._originChanged(profile, live)) return;
    const problem = this._problemOf(group);
    if (problem) {
      this._error = problem;
      return;
    }
    if (!isNew && this._origin) {
      const before = this._dayOnly !== null ? [this._dayOnly] : this._origin.days;
      const gone = before.filter((d) => !group.days.includes(d)).length;
      if (gone && !(await this._confirmRemoval({ schedules: gone, devices: [], dayOff: [] }))) return;
    }
    await this._writeRow(group, draft.seeds ?? this._yamlSeeds);
  }

  private _confirmRemoval(removed: Parameters<typeof removalText>[1]): Promise<boolean> {
    const lang = this._lang;
    return confirmAction(this, removalText(lang, removed, (eid) => friendlyName(this.hass, eid)), t(lang, "save"), t(lang, "cancel"));
  }

  /* ---- the day and the mode in YAML (#132) ---- */

  /** The menu of a day (`weekday`) or of the mode (null) asks for its text. */
  private async _openScope(weekday: number | null): Promise<void> {
    if (this._open !== null) return;
    if (this._panel !== "schedules") await this._showPanel("schedules");
    const program = this._programs[0];
    if (this._panel !== "schedules" || !program) return;
    // a day of a mode that follows another is its source's: asked as for a row. The mode text shows `follows` itself.
    if (weekday !== null && this._followOf(program) && this._canEdit) await this._askFollow(program, () => this._openScopeNow(weekday));
    else this._openScopeNow(weekday);
  }

  private _openScopeNow(weekday: number | null): void {
    const program = this._programs[0];
    const live = program && this._live(program.id);
    if (!program || !live) return;
    const mode = this._openMode;
    const found = this._scopeProfile(live, mode, weekday);
    const opened = structuredClone(found ?? emptyProfile(newId(), mode ?? ""));
    const entityId = this._eid;
    this._expandNow("scope", program, null);
    this._editProfileId = null;
    this._editMode = null;
    this._scope = { programId: program.id, weekday, mode, opened, added: !found, entityId };
    this._yaml = yamlSession(scopeToObject(opened, weekday, (s) => this._shows(s, entityId, live)));
  }

  /** The stored mode a text is about: the mode itself, or for a day the one whose schedules it shows. */
  private _scopeProfile(program: Program, mode: string | null, weekday: number | null): Profile | undefined {
    const own = mode === null ? program.profiles[0] : program.profiles.find((p) => p.name === mode);
    return own && weekday !== null ? effectiveProfile(program, own) : own;
  }

  /** The fresh mode behind the open text; null once what the text shows was changed elsewhere. */
  private _scopeCurrent(live: Program): Profile | null {
    const scope = this._scope;
    if (!scope) return null;
    const found = this._scopeProfile(live, scope.mode, scope.weekday);
    if (!found) return scope.added ? scope.opened : null;
    const include = (s: Slot) => this._shows(s, scope.entityId, live);
    return found.id === scope.opened.id && scopeSnapshot(found, scope.weekday, include) === scopeSnapshot(scope.opened, scope.weekday, include)
      ? found : null;
  }

  /** The text applied to the fresh program (to the mode as opened once it changed elsewhere: only to say what is wrong). */
  private _scopeResult(live: Program): Converted<Profile> | null {
    const scope = this._scope;
    if (!scope || !this._yaml) return null;
    const current = this._scopeCurrent(live);
    const profile = current ?? scope.opened;
    const program = current ? live : { ...live, profiles: putProfile(live.profiles, profile) };
    // decision 6: a new schedule written without `entities` is for the device shown, as one added with the form
    return scopeFromObject(this._yaml.value, { ...this._yamlContext(program), device: scope.entityId }, profile, scope.weekday,
      (s) => this._shows(s, scope.entityId, program));
  }

  /** Replaces the shown day or mode in the fresh program; refused, with the text kept, once it changed elsewhere. */
  private async _saveScope(): Promise<void> {
    const scope = this._scope;
    if (!scope || !this._yaml?.valid || !this._canEdit || this._saving) return;
    if (!this._yaml.modified) { this._cancel(); return; }
    const live = this._live(scope.programId);
    if (!live || !this._scopeCurrent(live)) { this._error = t(this._lang, "yaml_scope_changed"); return; }
    const result = this._scopeResult(live);
    if (!result?.ok) return;
    if (!result.changed) { this._cancel(); return; }
    if (removesSomething(result.removed) && !(await this._confirmRemoval(result.removed))) return;
    let saved = false;
    const ok = await this._commit(scope.programId, (now) => {
      if (this._scope !== scope || !this._scopeCurrent(now)) return { error: t(this._lang, "yaml_scope_changed") };
      const built = this._scopeResult(now);
      if (!built?.ok) return { error: built ? refusalText(this._lang, built.error) : "" };
      if (!built.changed) { saved = true; return { changed: true }; }
      return { program: { ...now, profiles: putProfile(now.profiles, built.value) } };
    });
    if ((ok || saved) && this._scope === scope) this._cancel();
  }

  /** What to do before another part of the window can be used. */
  private get _finishFirst(): "yaml_save_first" | "finish_schedule_first" {
    return this._scope ? "yaml_save_first" : "finish_schedule_first";
  }

  /** The three-dot menu of a day or of the mode: it opens its text, and leads back while the text is untouched. */
  private _renderScopeMenu(weekday: number | null) {
    const lang = this._lang;
    const mine = this._scope !== null && this._scope.weekday === weekday;
    return html`<wp-yaml-menu data-level=${weekday === null ? "mode" : "day"} .hass=${this.hass} .yaml=${mine}
      .context=${[weekday === null ? t(lang, "schedules_legend") : strings(lang).days[weekday], this._openMode].filter(Boolean).join(" · ")}
      .blocked=${mine && this._yaml?.modified ? t(lang, "yaml_save_first") : ""}
      .unusable=${!mine && this._open !== null ? t(lang, this._finishFirst) : ""}
      @yaml-toggle=${(e: Event) => { e.stopPropagation(); if (mine) this._cancel(); else void this._openScope(weekday); }}></wp-yaml-menu>`;
  }

  /** The text of a day or of the mode, in place of its list. */
  private _renderScope(scope: TextScope) {
    const lang = this._lang;
    const live = this._live(scope.programId);
    const result = live && this._yaml?.valid ? this._scopeResult(live) : null;
    const refused = result && !result.ok ? refusalText(lang, result.error) : "";
    // the precise reason, in the sticky bar beside Save (a long text pushes the editor's own message off screen)
    const why = !this._canEdit ? t(lang, "ant_need_manager")
      : !this._yaml?.valid ? this._yaml?.errorMsg || t(lang, "yaml_fix") : refused || this._error;
    const title = [scope.weekday === null ? t(lang, "schedules_legend") : strings(lang).days[scope.weekday], scope.mode].filter(Boolean).join(" · ");
    return html`<div class="editor"><h4 tabindex="-1">${title}</h4>
      <wp-yaml-editor .hass=${this.hass} .state=${this._yaml!} .readOnly=${!this._canEdit} .error=${refused} .alert=${this._error} .label=${title}
        @yaml-change=${(e: CustomEvent<YamlChange>) => this._yamlChange(e)}></wp-yaml-editor>
      <!-- a long text: Save, Cancel and the short reason of a greyed Save stay in sight -->
      <div class="btns sticky">
        <!-- the editor already says it (politely, or as an alert after a save): this visible copy is not read twice -->
        ${why ? html`<p class="why barwhy ${this._canEdit ? "bad" : ""}" id="why-yaml-save" aria-hidden="true">${why}</p>` : nothing}
        <button class="btn primary" ?disabled=${this._saving || Boolean(why)} aria-disabled=${ariaDisabled(Boolean(why))}
          aria-describedby=${describedBy(Boolean(why), "why-yaml-save")} @click=${() => void this._saveRow()}>${t(lang, "save")}</button>
        <button class="btn" @click=${() => this._cancelAsk()}>${t(lang, this._canEdit ? "cancel" : "close")}</button>
      </div></div>`;
  }

  /** A save of the text the server refused: the day, the schedule and the field, or its translated condition message. */
  private _yamlServerText(err: unknown, program: Program): string {
    const message = (err as { message?: string })?.message;
    if (!message) return "";
    const refusal = serverRefusal(message, { lang: this._lang, program, labels: this.data.labels, name: (eid) => friendlyName(this.hass, eid) });
    return refusal ? refusalText(this._lang, refusal) : conditionError(err);
  }

  private async _deleteRow(): Promise<void> {
    if (!this._canEdit || this._saving) return;
    if (this._open === "new") {
      this._cancel();
      return;
    }
    const program = this._live(this._programId);
    if (!program || !this._openId) return;
    if (this._shared && this._who === null) { this._error = t(this._lang, "who_pick"); return; }
    const what = this._group ? this._rowText(this._group).text : "";  // say which schedule goes away
    if (!(await confirmAction(this, `${t(this._lang, "w_confirm_slot")}${what ? ` ${what}` : ""}`, t(this._lang, "slot_delete_yes"), t(this._lang, "slot_delete_no")))) return;
    const one = this._shared && this._who === "one";
    let refused = false;
    const ok = await this._commit(program.id, (live) => {
      const profile = this._editProfile(live);
      if (!profile) { refused = true; return this._goneOnSave(); }
      if (this._originChanged(profile, live)) return { changed: true };
      if (one && this._origin) {
        // "This device": the slot stops for this device only, the other devices keep it (D1)
        const days = this._forDevice(profile.days, this._origin, null, devicesOf(live));
        if (!days) { this._stale = "slot_changed_kept"; return { changed: true }; }
        return { program: { ...live, profiles: putProfile(live.profiles, { ...profile, days }) } };
      }
      const next = applyEdit(profile, this._include, this._minutes, { openId: this._openId, rest: this._rest, draft: null });
      return { program: { ...live, profiles: putProfile(live.profiles, next) } };
    });
    if (ok && !refused) this._cancel();
  }

  private async _saveRest(eid: string): Promise<void> {
    const program = this._live(this._programId) ?? this._programs[0];
    if (!program) return;
    const ok = await this._commit(program.id, (live) => ({
      program: {
        ...live,
        entities: live.entities.map((e) => (e.entity_id === eid ? { ...e, default_label: this._restLabel } : e)),
      },
    }));
    if (ok) this._cancel();
  }

  /* ---- pause / delete ---- */

  private get _enabled(): boolean {
    return this._programs.some((p) => p.enabled);
  }

  private _stateText(): string {
    if (this._enabled) return t(this._lang, "running");
    const until = pauseEnd(this._programs);
    return until ? t(this._lang, "paused_until", { when: formatPauseEnd(until, this._tz, this._lang) }) : t(this._lang, "stopped");
  }

  private async _setEnabled(enabled: boolean, input: HTMLInputElement): Promise<void> {
    if (this._toggling) { input.checked = this._enabled; return; }
    this._toggling = true;
    try {
      const choice = enabled ? "none" : await pauseChoice(this, this._title);
      if (choice === null) {
        input.checked = true;
        return;
      }
      for (const p of this._programs) {
        if (typeof choice === "number") await this.hass.callWS({ type: "weekly_planner/program/pause", program_id: p.id, hours: choice });
        else await this.hass.callWS({ type: "weekly_planner/program/set_enabled", program_id: p.id, enabled });
      }
    } catch (err) {
      this._error = errorText(this._lang, err);
    } finally {
      this._toggling = false;
      input.checked = this._enabled;
      // the switch was disabled while its dialog was open: give the focus back to it once it is enabled again
      void this.updateComplete.then(() => { if (input.isConnected) input.focus({ preventScroll: true }); });
    }
  }

  /** One device of a program that has several: deleting then removes only that device's schedules, not the program. */
  private get _deletesOnlyDevice(): boolean {
    const owner = this._programs[0];
    return this.scope.kind === "program" && Boolean(owner) && owner.entities.length > 1 && Boolean(this._eid);
  }

  private async _deleteAll(): Promise<void> {
    const owner = this._programs[0];
    if (this._deletesOnlyDevice && owner) {
      // one device of several: only its schedules go (every mode); the program and the other devices stay
      const eid = this._eid;
      if (!(await confirmAction(this, t(this._lang, "confirm_delete_device", { name: friendlyName(this.hass, eid) }), t(this._lang, "slot_delete_yes"), t(this._lang, "slot_delete_no")))) return;
      if (await this._commit(owner.id, (live) => ({ program: dropDeviceSlots(live, eid) }))) this._closeDialog();
      return;
    }
    if (!(await confirmAction(this, t(this._lang, "confirm_delete_schedule", { name: this._title }), t(this._lang, "slot_delete_yes"), t(this._lang, "slot_delete_no")))) return;
    try {
      for (const program of this._programs) {
        const eid = this.scope.kind === "device" ? this.scope.entityId : null;
        if (!eid || program.entities.length <= 1) {
          await this.hass.callWS({ type: "weekly_planner/program/delete", program_id: program.id });
          continue;
        }
        const clean = structuredClone(program);
        clean.entities = clean.entities.filter((e) => e.entity_id !== eid);
        await this.hass.callWS({ type: "weekly_planner/program/save", program: clean });
      }
      this._closeDialog();
    } catch (err) {
      this._error = errorText(this._lang, err);
    }
  }

  /** Leave the screen and open the Home Assistant history of the device (navigate: pushState + location-changed). */
  private _openHistory(path: string): void {
    this._closeDialog();
    window.history.pushState(null, "", path);
    window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
  }

  /**
   * Closing (or leaving the open editor with Escape) while the schedule form or the setting form holds changes asks once
   * (same buttons as when the mode selector abandons an edit); "modified" is `_editDirty` for the schedule.
   */
  private readonly _guardClose = async (): Promise<boolean> => {
    const lang = this._lang;
    const slot = this._editDirty || this._holidayDirty;
    if (!slot && !this._settingsPicker()?.dirty) return true;
    return confirmAction(this, t(lang, slot ? "edit_discard" : "setting_discard"), t(lang, "edit_discard_yes"), t(lang, "edit_discard_no"));
  };

  /** The picker of the Settings panel (the one that manages the settings; "the rest of the time" only chooses one). */
  private _settingsPicker(): (HTMLElement & { dirty: boolean; discard(): void }) | null {
    return this.renderRoot.querySelector("wp-label-picker:not([readonly-settings])");
  }

  /** The day-off sections of the window. */
  private _holidayForms(): (HTMLElement & { dirty: boolean; discard(): void })[] {
    return Array.from(this.renderRoot?.querySelectorAll?.<HTMLElement & { dirty: boolean; discard(): void }>("wp-holiday") ?? []);
  }

  /** A day-off schedule typed in YAML and not saved. */
  private get _holidayDirty(): boolean {
    return this._holidayForms().some((form) => form.dirty);
  }

  /** The question asked before the open panel's form is left (null: it holds no unsaved change). */
  private _leaveQuestion(): "edit_discard" | "setting_discard" | null {
    if (this._panel === "schedules") return this._editDirty || this._holidayDirty ? "edit_discard" : null;
    if (this._panel === "mode") return null;   // its choices apply at once: nothing is left unsaved
    return this._settingsPicker()?.dirty ? "setting_discard" : null;
  }

  /** Closes the forms of the window without saving (the schedule form, the setting form and its delete question). */
  private _closeForms(): void {
    if (this._open !== null) this._cancel(false);
    this._settingsPicker()?.discard();
    for (const form of this._holidayForms()) if (form.dirty) form.discard();
  }

  /**
   * Leaves the open panel: its form with unsaved changes asks first (one question, same buttons as when the window
   * closes); "No" keeps the panel and what was typed (false), "Yes" or no change closes its form without saving (true).
   * Without a change nothing is awaited: the switch is immediate.
   */
  private _leavePanel(): boolean | Promise<boolean> {
    const question = this._leaveQuestion();
    if (question === null) { this._closeForms(); return true; }
    const lang = this._lang;
    return confirmAction(this, t(lang, question), t(lang, "edit_discard_yes"), t(lang, "edit_discard_no"))
      .then((yes) => { if (yes) this._closeForms(); return yes; });
  }

  /** Opens a panel of the accordion (the other one closes); the open panel's header does nothing. */
  private async _showPanel(panel: Panel): Promise<void> {
    if (panel === this._panel) return;
    const left = this._leavePanel();
    if (left === true || (await left)) this._setPanel(panel);
  }

  /** What a panel opens and folds (Schedules also holds the week, the chart and its sources, in their own grid cells). */
  private _panelParts(panel: Panel): string[] {
    return panel === "schedules" ? ["acc-schedules", "acc-week", "acc-chart", "acc-options"] : [`acc-${panel}`];
  }

  /**
   * Opens a panel and folds the open one. When the focus is inside the panel that folds (a mode just picked in its
   * select, a form closed under the cursor), it moves to that panel's header instead of falling to the page.
   */
  private _setPanel(panel: Panel): void {
    const from = this._panel;
    if (panel === from) return;
    const active = (this.renderRoot as ShadowRoot).activeElement;
    const inside = Boolean(active) && this._panelParts(from).some((id) => this.renderRoot.querySelector(`#${id}`)?.contains(active));
    this._panel = panel;
    if (inside) void this.updateComplete.then(() => this.renderRoot.querySelector<HTMLElement>(`#acc-${from}-btn`)?.focus());
  }

  /**
   * Id of the reason shown for what is not usable right now (null: everything is usable): a schedule form is open, or
   * the opened mode is not the active one.
   */
  private get _lockId(): string | null {
    return this._open !== null || this._modeOnly ? "why-top" : null;
  }

  /** Content shown but inert and greyed while a schedule form is open. */
  private _dim(off: boolean, content: unknown) {
    return html`<div class="dim" ?inert=${off}>${content}</div>`;
  }

  private _closeDialog(): void {
    this.renderRoot.querySelector<HTMLElement & { close(): void }>("wp-dialog")?.close();
  }

  /* ---- render ---- */

  private _when(slot: Slot): string {
    const lang = this._lang;
    const start = specText(lang, slot.start);
    return slot.end ? `${start}–${specText(lang, slot.end)}` : start;
  }

  private _rowText(group: SlotGroup, program?: Program): { text: string; days: string; color: string; also: string } {
    const lang = this._lang;
    const label = labelOf(this.data, group.slot.label);
    const days = daysText(lang, strings(lang).days_short, group.days);
    // the other devices this slot also runs for (names from Home Assistant)
    const others = program ? applicable(group.slot, devicesOf(program)).filter((d) => d !== this._eid) : [];
    return {
      text: [label ? startStopSpan(this.hass, this.data, group.slot, label).label ?? labelName(this.hass, label) : "", this._when(group.slot)].filter(Boolean).join(" · "),
      days,
      color: label?.color ?? "var(--disabled-text-color)",
      also: others.length ? t(lang, "also_short", { names: others.map((d) => friendlyName(this.hass, d)).join(", ") }) : "",
    };
  }

  private _renderRow(row: { program: Program; group: SlotGroup; key: string }) {
    const { program, group, key } = row;
    const { text, days, color, also } = this._rowText(group, program);
    return html`<button class="row" data-key=${key} aria-expanded="false" @click=${() => this._openRow(key, program, group)}>
      <span class="dot" style="background:${color}"></span>
      <span class="txt"><span class="l1">${text}</span>${this._focus === null ? html`<span class="l2">${days}</span>` : nothing}${also ? html`<small>${also}</small>` : nothing}${this._programs.length > 1 ? html`<small>${program.name}</small>` : nothing}</span>
      <ha-icon icon="mdi:chevron-down"></ha-icon></button>`;
  }

  /** "All devices (N)", or "With <the other devices>" when the slot runs for some of them only. */
  private _whoAll(count: number, devices: string[]): string {
    if (count >= devices.length) return t(this._lang, "who_all", { n: String(count) });
    const others = this._origin ? applicable(this._origin.slot, devices).filter((d) => d !== this._eid) : [];
    return t(this._lang, "who_some", { me: friendlyName(this.hass, this._eid), names: others.map((d) => friendlyName(this.hass, d)).join(", ") });
  }

  private _renderEditor(program: Program, key: string) {
    const lang = this._lang;
    const isNew = key === "new";
    const devices = this._devices(program);
    const count = this._origin ? applicable(this._origin.slot, devices).length : devices.length;
    const yaml = this._yaml;
    const draft = yaml ? this._yamlDraft() : null;
    const refused = draft && "error" in draft ? draft.error : "";
    const blocked = draft && "error" in draft ? t(lang, "yaml_fix") : "";
    const stale = this._staleNow(this._live(this._programId));
    const why = !this._canEdit ? t(lang, "ant_need_manager") : yaml ? blocked : stale ? t(lang, stale) : "";
    const noDup = isNew || Boolean(yaml);
    const title = isNew ? t(lang, "w_add") : this._group ? this._rowText(this._group).text : "";
    return html`<div class="editor">
      <div class="ehead"><h4 class="etitle">${title}</h4><wp-yaml-menu .hass=${this.hass} .yaml=${Boolean(yaml)} .blocked=${blocked} .context=${title}
        @yaml-toggle=${(e: Event) => { e.stopPropagation(); this._toggleYaml(); }}></wp-yaml-menu></div>
      ${yaml ? html`<wp-yaml-editor .hass=${this.hass} .state=${yaml} .readOnly=${!this._canEdit} .error=${refused} .label=${title}
          @yaml-change=${(e: CustomEvent<YamlChange>) => this._yamlChange(e)}></wp-yaml-editor>`
      : html`<wp-slot-form .hass=${this.hass} .data=${this.data} .program=${program} .group=${this._group!} .entityIds=${[this._eid]}
        .device=${this._eid} .also=${!this._shared}
        .dayOnly=${this._dayOnly} ?disabled=${!this._canEdit} .reason=${this._canEdit ? "" : t(lang, "ant_need_manager")}
        @group-change=${(e: CustomEvent<SlotGroup>) => { e.stopPropagation(); this._group = e.detail; this._error = ""; }}></wp-slot-form>`}
      ${this._shared && !isNew ? html`<div class="who" role="radiogroup" aria-label=${t(lang, "who_title")}>
        <span>${t(lang, "who_title")}</span>
        <div class="seg">
          <button role="radio" aria-checked=${this._who === "one"} class=${this._who === "one" ? "on" : ""} ?disabled=${!this._canEdit}
            @click=${() => this._pickWho("one")}><ha-icon icon="mdi:numeric-1-circle-outline"></ha-icon>${t(lang, "who_one", { name: friendlyName(this.hass, this._eid) })}</button>
          <button role="radio" aria-checked=${this._who === "all"} class=${this._who === "all" ? "on" : ""} ?disabled=${!this._canEdit}
            @click=${() => this._pickWho("all")}><ha-icon icon="mdi:select-all"></ha-icon>${this._whoAll(count, devices)}</button>
        </div></div>` : nothing}
      ${this._error ? html`${callout("error", "", this._error, { role: "alert" })}` : nothing}
      ${whyNote("why-yaml-save", why, Boolean(why))}
      <div class="btns">
        <button class="btn primary" ?disabled=${this._saving || !this._canEdit || Boolean(why)} aria-disabled=${ariaDisabled(Boolean(why))}
          aria-describedby=${describedBy(Boolean(why), "why-yaml-save")} @click=${() => void this._saveRow()}>${t(lang, "save")}</button>
        <button class="btn" @click=${() => this._cancelAsk()}>${t(lang, this._canEdit ? "cancel" : "close")}</button>
      </div>
      <button class="btn dup" ?disabled=${!this._canEdit || noDup} aria-disabled=${ariaDisabled(noDup)} aria-describedby=${describedBy(noDup, "why-dup")} @click=${() => this._duplicate()}>
        <ha-icon icon="mdi:content-copy"></ha-icon>${t(lang, "duplicate")}</button>
      ${whyNote("why-dup", t(lang, isNew ? "dup_save_first" : "yaml_dup"), noDup)}
      <button class="btn danger-line alone" ?disabled=${this._saving || !this._canEdit} @click=${() => void this._deleteRow()}>
        <ha-icon icon="mdi:delete-outline"></ha-icon>${t(lang, "delete")}</button>
    </div>`;
  }

  private _renderRest() {
    const lang = this._lang;
    const program = this._programs[0];  // render() shows this list only when the device has a program
    return [this._eid].filter((e) => program.entities.some((x) => x.entity_id === e)).map((eid) => {
      const entity = program.entities.find((x) => x.entity_id === eid)!;
      const key = `rest:${eid}`;
      const title = t(lang, "rest_of_time");
      if (this._open === key) {
        return html`<div class="editor"><h4>${title}</h4>
          <wp-label-picker readonly-settings allow-none .hass=${this.hass} .data=${this.data} .program=${program} .entityIds=${[eid]}
            .value=${this._restLabel} ?disabled=${!this._canEdit}
            @label-change=${(e: CustomEvent<string | null>) => { e.stopPropagation(); this._restLabel = e.detail; }}></wp-label-picker>
          ${this._error ? html`${callout("error", "", this._error, { role: "alert" })}` : nothing}
          <div class="btns">
            <button class="btn primary" ?disabled=${this._saving || !this._canEdit} @click=${() => void this._saveRest(eid)}>${t(lang, "save")}</button>
            <button class="btn" @click=${() => this._cancel()}>${t(lang, "cancel")}</button>
          </div></div>`;
      }
      const label = labelOf(this.data, entity.default_label);
      return html`<button class="row rest" data-key=${key} aria-expanded="false" ?disabled=${this._modeOnly} aria-disabled=${ariaDisabled(this._modeOnly)} aria-describedby=${describedBy(this._modeOnly, "why-top")} @click=${() => this._expand(key, program, null, { restLabel: entity.default_label ?? null })}>
        ${label ? html`<span class="dot" style="background:${label.color}"></span>` : html`<ha-icon icon="mdi:update"></ha-icon>`}
        <span class="txt">${title}${t(lang, "colon")}<b>${label ? labelName(this.hass, label) : t(lang, "rest_untouched")}</b></span><ha-icon icon="mdi:chevron-down"></ha-icon></button>`;
    });
  }

  /** One chip per device of the program (icon and name from Home Assistant): the screen shows that device's schedules. */
  private _renderDevices() {
    if (this._entities.length < 2) return nothing;
    return html`<div class="label" id="devices-label">${t(this._lang, "device_label")}</div><div class="devices" role="radiogroup" aria-labelledby="devices-label">
      ${this._entities.map((eid) => {
        const on = eid === this._eid;
        return html`<button class="devchip ${on ? "on" : ""}" role="radio" aria-checked=${on} ?disabled=${this._open !== null} aria-disabled=${ariaDisabled(this._open !== null)} aria-describedby=${describedBy(this._open !== null, "why-top")}
          @click=${() => { this._pick = eid; this._error = ""; this._note = ""; }}>
          <ha-state-icon .hass=${this.hass} .stateObj=${this.hass.states[eid]}></ha-state-icon><span>${friendlyName(this.hass, eid)}</span></button>`;
      })}
    </div>`;
  }

  /* ---- modes ---- */

  /**
   * The opened mode follows another one: nothing is changed silently. Edit the source (it applies to this mode too:
   * `go` runs), or stop following (this mode gets a copy of the schedules and the user taps again to edit them).
   */
  private async _askFollow(program: Program, go: () => void): Promise<void> {
    const source = this._followOf(program);
    const mode = this._openMode;
    if (!source || mode === null) { go(); return; }
    const lang = this._lang;
    const choice = await chooseAction(this, t(lang, "mode_follows_edit_ask", { mode, source }), [
      { id: "source", label: t(lang, "mode_follows_edit", { source }) },
      { id: "stop", label: t(lang, "mode_follows_stop") },
    ]);
    if (choice === "source") go();
    else if (choice === "stop" && (await this._setFollow(program, mode, null))) this._note = t(lang, "mode_follows_stopped", { mode, source });
  }

  /** Makes `mode` follow `follows` in a program, or (null) stop following with a copy of the schedules of the source. */
  private async _setFollow(program: Program, mode: string, follows: string | null): Promise<boolean> {
    if (this._saving) return false;
    this._saving = true;
    try {
      const res = await this.hass.callWS<{ program?: Program }>({ type: "weekly_planner/program/mode_follow", program_id: program.id, mode, follows });
      if (res?.program) this._saved[program.id] = res.program;
      this._error = "";
      return true;
    } catch (err) {
      this._error = errorText(this._lang, err);
      return false;
    } finally {
      this._saving = false;
    }
  }

  /** Modes the opened mode may follow in a program: offered by the selector, with schedules of their own (they follow nobody). */
  private _followSources(program: Program): string[] {
    const open = this._openMode;
    if (open === null || program.profiles.some((p) => p.follows === open)) return [];
    return this._modes().filter((m) => !m.orphan && m.name !== open && program.profiles.some((p) => p.name === m.name && !p.follows)).map((m) => m.name);
  }

  private async _onFollowChange(program: Program, event: Event): Promise<void> {
    const select = event.target as HTMLSelectElement;
    const mode = this._openMode;
    const own = this._ownProfile(program);
    const current = own?.follows ?? "";
    const value = select.value;
    if (mode === null || value === current) return;
    const lang = this._lang;
    if (value === "") {
      if (await this._setFollow(program, mode, null)) this._note = t(lang, "mode_follows_stopped", { mode, source: current });
      else select.value = current;
      return;
    }
    if (own?.days.some((d) => d.length)
      && !(await confirmAction(this, t(lang, "mode_follows_confirm", { mode, source: value }), t(lang, "mode_follows_yes", { source: value }), t(lang, "no")))) {
      select.value = current;
      return;
    }
    if (await this._setFollow(program, mode, value)) this._note = "";
    else select.value = current;
  }

  /** "Day off" section per program, at the end of the Schedules box, after the list of schedules (a day off can hold several schedules, so it is never shown inside the form of one
   * schedule); hidden without a day-off entity; a mode that follows another shows the source's, read-only. */
  private _renderHoliday(blocked = "") {
    if (!this.data.holiday_entity) return nothing;
    return this._programs.map((p) => {
      const base = this._ownProfile(p);
      if (!base) return nothing;
      const live = this._live(p.id) ?? p;
      const pick = (x: Profile) => live.profiles.find((y) => y.id === x.id) ?? x;
      const own = pick(base);
      const eff = this._modeProfile(p);
      return html`<wp-holiday .hass=${this.hass} .data=${this.data} .program=${live} .profile=${own} .source=${eff && eff !== base ? pick(eff) : null} ?canEdit=${this._canEdit} .lockReason=${blocked}
        .entityId=${devicesOf(live).length > 1 ? this._eid : ""} .include=${(slot: Slot) => this._shows(slot, this._eid, live)}
        @holiday-saved=${(e: CustomEvent<Program>) => { e.stopPropagation(); this._saved[p.id] = e.detail; this.requestUpdate();
          this.dispatchEvent(new CustomEvent("schedule-program-saved", { detail: e.detail, bubbles: true, composed: true })); }}></wp-holiday>`;
    });
  }

  /** "This mode follows: (none / a mode)" for each program of the screen; the list of followers when others follow this mode. */
  private _renderFollow() {
    const open = this._openMode;
    if (open === null) return nothing;
    const lang = this._lang;
    const many = this._programs.length > 1;
    return this._programs.map((program) => {
      const current = this._ownProfile(program)?.follows ?? "";
      const followers = program.profiles.filter((p) => p.follows === open).map((p) => p.name);
      const name = many ? ` (${program.name})` : "";
      if (followers.length) return html`<p class="muted note">${t(lang, followers.length > 1 ? "mode_followed_by_many" : "mode_followed_by", { modes: followers.join(", ") })}${name}</p>`;
      const sources = this._followSources(program);
      if (!this._canEdit && current) return html`<p class="muted note">${t(lang, "mode_follows_info", { source: current })}${name}</p>`;
      if (!this._canEdit || (!sources.length && !current)) {
        // nothing to choose: the select stays, disabled, with the reason
        return html`<label class="follow"><span>${t(lang, "mode_follows_label")}${name}</span>
          <select disabled aria-disabled="true" aria-describedby="why-follow"><option>${t(lang, "mode_follows_none")}</option></select></label>
          ${whyNote("why-follow", t(lang, this._canEdit ? "follow_no_source" : "read_only"))}`;
      }
      const list = current && !sources.includes(current) ? [current, ...sources] : sources;
      return html`<label class="follow"><span>${t(lang, "mode_follows_label")}${name}</span>
        <select ?disabled=${this._saving} @change=${(e: Event) => void this._onFollowChange(program, e)}>
          <option value="" ?selected=${current === ""}>${t(lang, "mode_follows_none")}</option>
          ${list.map((m) => html`<option value=${m} ?selected=${m === current}>${m}</option>`)}
        </select></label>`;
    });
  }

  /** "Mode options": what belongs to the opened mode only (the mode it follows, copying from another one), folded by default. */
  private _renderModeOptions() {
    if (!this._modes().length || this._openMode === null) return nothing;
    const lang = this._lang;
    const busy = this._open !== null;
    const follow = this._programs.map((p) => this._followOf(p)).find(Boolean);
    return html`<button class="row opts" aria-expanded=${this._optsOpen && !busy} ?disabled=${busy} aria-disabled=${ariaDisabled(busy)} aria-describedby=${describedBy(busy, "why-top")}
        @click=${() => { this._optsOpen = !this._optsOpen; }}>
        <ha-icon icon=${this._optsOpen && !busy ? "mdi:chevron-up" : "mdi:chevron-down"}></ha-icon>
        <span class="txt">${t(lang, "advanced_options")}</span>
        ${follow ? html`<small>${t(lang, "mode_follows_short", { source: follow })}</small>` : nothing}</button>
      ${collapse(this._optsOpen && !busy, html`<div class="opts-body">${this._renderFollow()}${this._renderCopy()}</div>`)}`;
  }

  /**
   * Header of a panel of the accordion (the same for all three): a button (Enter / Space) with the title, the chevron and
   * a short summary on one line, cut with an ellipsis, open or folded; its full text (`text`) is in the accessible name.
   * Never hidden, same height open or closed. `controls`: the ids of what the panel opens.
   */
  private _panelHeader(panel: Panel, title: string, summary: unknown, controls: string, text = "") {
    const open = this._panel === panel;
    return html`<h3 class="acc-h"><button class="acc-btn" id=${`acc-${panel}-btn`} aria-expanded=${open} aria-controls=${controls}
        aria-label=${text ? `${title}${this._lang === "fr" ? " :" : ":"} ${text}` : title} @click=${() => void this._showPanel(panel)}>
        <span class="acc-t"><span>${title}</span><span class="acc-sum">${summary}</span></span>
        <ha-icon icon=${open ? "mdi:chevron-up" : "mdi:chevron-down"}></ha-icon></button></h3>`;
  }

  /**
   * Mode panel of the accordion (only with a mode selector): the mode choice, the inactive-mode warning and the mode's
   * own options. Its header always tells the opened mode and whether it is the active one: the context of the schedules
   * stays in sight while the panel is folded.
   */
  private _renderModePanel() {
    const lang = this._lang;
    const open = this._panel === "mode";
    const name = this._openMode ?? "";
    const summary = this._modeOnly ? `${name} · ${t(lang, "mode_inactive_short")}` : name;
    return html`<section class="acc modebox ${open ? "on" : ""}">
      ${this._panelHeader("mode", t(lang, "profile"), summary, "acc-mode", summary)}
      ${collapse(open, html`<div class="acc-body" role="region" aria-labelledby="acc-mode-btn">
        ${this._renderModes()}
        ${this._modeOnly ? this._renderInactive() : nothing}
        ${this._renderModeOptions()}</div>`, "acc-mode")}
    </section>`;
  }

  /**
   * Settings panel of the accordion (all management of the settings: add, edit, delete, replace and delete). Closed, its
   * header lists the settings that exist; open, the picker and its own Save / Cancel. In an inactive mode or read-only
   * the controls stay shown, greyed, with the reason.
   */
  private _renderSettings() {
    const lang = this._lang;
    const program = this._programs[0];
    const labels = labelsFor(this.hass, this.data, this._entities, program)
      .sort((a, b) => labelName(this.hass, a).localeCompare(labelName(this.hass, b), lang, { numeric: true, sensitivity: "base" }));
    const open = this._panel === "settings";
    const locked = this._modeOnly;
    const names = labels.map((l) => labelName(this.hass, l, this._eid));
    const summary = labels.length
      ? html`<span class="tags">${labels.map((l, i) => html`<span class="tag"><i class="dot" style="background:${l.color}"></i>${names[i]}</span>`)}</span>`
      : t(lang, "settings_none");
    return html`<section class="acc ${open ? "on" : ""}">
      ${this._panelHeader("settings", t(lang, "settings_legend"), summary, "acc-settings", labels.length ? names.join(", ") : t(lang, "settings_none"))}
      ${collapse(open, html`<div class="acc-body" role="region" aria-labelledby="acc-settings-btn">
        <wp-label-picker .hass=${this.hass} .data=${this.data} .program=${program} .entityIds=${this._entities}
        ?start-new=${this.create && !this.day && !this._rows().length && this._canEdit && !this._hasSettings}
        .value=${this._settingId} ?disabled=${!this._canEdit || locked} .reason=${locked ? t(lang, "mode_off_why") : ""} aria-disabled=${ariaDisabled(locked)} aria-describedby=${describedBy(locked, "why-top")}
        @label-change=${(e: CustomEvent<string | null>) => { e.stopPropagation(); this._settingId = e.detail; }}></wp-label-picker></div>`, "acc-settings")}
    </section>`;
  }

  /** Schedules panel of the accordion: devices, the rest of the time, the list of schedules and the day off. */
  private _renderSchedules(rows: { program: Program; group: SlotGroup; key: string }[], controls: string) {
    const lang = this._lang;
    const open = this._panel === "schedules";
    const editing = this._open !== null;
    // the open editor has its own place in the template: schedules arriving above it never rebuild it (a typed text lives in it)
    const at = rows.findIndex((r) => r.key === this._open);
    const above = at < 0 ? rows : rows.slice(0, at);
    const below = at < 0 ? [] : rows.slice(at + 1);
    const first = !rows.length && this._focus === null && !this._modeOnly;
    const summary = rows.length
      ? t(lang, rows.length === 1 ? "sched_count_one" : "sched_count", { n: String(rows.length) })
      : t(lang, "w_none");
    return html`<section class="acc ${open ? "on" : ""}">
      <div class="acc-head">${this._panelHeader("schedules", t(lang, "schedules_legend"), summary, controls, summary)}${this._renderScopeMenu(null)}</div>
      ${collapse(open, html`<div class="acc-body" role="region" aria-labelledby="acc-schedules-btn">
        ${this._renderDevices()}
        <div class="rests">${this._renderRest()}</div>
        ${this._focus !== null ? html`<div class="focus">
          <button class="chip back" ?disabled=${editing} aria-disabled=${ariaDisabled(editing)} aria-describedby=${describedBy(editing, "why-top")} @click=${() => { this._focus = null; this._note = ""; }}>
            <ha-icon icon="mdi:arrow-left"></ha-icon>${t(lang, "w_whole_week")}</button>
          <h3>${strings(lang).days[this._focus]}</h3>${this._renderScopeMenu(this._focus)}</div>` : nothing}
        ${this._note ? html`<p class="muted note">${this._note}</p>` : nothing}
        <div class="list">
          ${this._scope ? this._renderScope(this._scope) : html`
          ${rows.length || this._open === "new" ? above.map((r) => this._renderRow(r)) : html`<p class="muted">${t(lang, "w_none")}</p>`}
          ${this._group && this._open !== null ? this._renderEditor(this._programs.find((p) => p.id === this._programId) ?? this._programs[0], this._open) : nothing}
          ${below.map((r) => this._renderRow(r))}`}
          <button class="row add ${first ? "first" : ""}" ?disabled=${!this._canEdit || editing} aria-disabled=${ariaDisabled(editing)} aria-describedby=${describedBy(editing, "why-top")} @click=${() => this._add()}>
            <ha-icon icon="mdi:plus"></ha-icon><span class="txt">${this._focus === null ? t(lang, "w_add") : t(lang, "w_add_day", { day: strings(lang).days[this._focus].toLocaleLowerCase(lang) })}</span></button>
        </div>
        <div class="holiday-wrap">${this._renderHoliday(editing ? t(lang, this._finishFirst) : "")}</div>
      </div>`, "acc-schedules")}
    </section>`;
  }

  /** Warning shown when the opened mode is not the active one: what it means and when it will apply. */
  private _renderInactive() {
    const lang = this._lang;
    const mode = this.data.mode!;
    const open = this._openMode ?? "";
    const why = mode.active
      ? t(lang, "mode_not_active_why", { active: mode.active, selector: friendlyName(this.hass, mode.selector ?? ""), mode: open })
      : t(lang, "mode_not_active_why_none", { selector: friendlyName(this.hass, mode.selector ?? ""), mode: open });
    return callout("info", t(lang, "mode_not_active"), why, { role: "status" });
  }

  /** True when the open schedule form (or the rest-of-the-time form) differs from what it was opened with. */
  private get _editDirty(): boolean {
    if (this._open === null) return false;
    if (this._open.startsWith("rest:")) return this._restLabel !== this._initialRest;
    return Boolean(this._yaml?.modified) || JSON.stringify(this._group) !== this._initialGroup;
  }

  /**
   * Picking another mode abandons the open form (asked first when it holds unsaved changes; on "No" the select goes
   * back) and opens the Schedules panel again: the mode is about its schedules.
   */
  private async _pickMode(name: string, select?: HTMLSelectElement): Promise<void> {
    if (name === this._openMode) return;
    const left = this._leavePanel();
    if (!(left === true || (await left))) {
      if (select) select.value = this._openMode ?? "";
      return;
    }
    this._setPanel("schedules");
    this._viewMode = name;
    this._copyOpen = false;
    this._resp = null;
    this._error = "";
    this._note = "";
    this._focus = null;
  }

  /** Select of the modes (the active one marked) in the Mode panel, opening on the active mode; only with a selector. */
  private _renderModes() {
    const modes = this._modes();
    if (!modes.length) return nothing;
    const lang = this._lang;
    const open = this._openMode;
    return html`<select class="modesel" aria-label=${t(lang, "profile")}
        @change=${(e: Event) => { const el = e.target as HTMLSelectElement; void this._pickMode(el.value, el); }}>
        ${modes.map((m) => {
          const follows = this._programs.map((p) => p.profiles.find((x) => x.name === m.name)?.follows).find(Boolean);
          const notes = [m.name === this.data.mode?.active ? t(lang, "mode_active_badge") : "", m.orphan ? t(lang, "mode_no_option") : "",
            follows ? t(lang, "mode_follows_opt", { source: follows }) : ""].filter(Boolean);
          const text = notes.length ? `${m.name} (${notes.join(", ")})` : m.name;
          return html`<option value=${m.name} ?selected=${m.name === open}>${text}</option>`;
        })}
      </select>`;
  }

  /** Other modes of the screen's programs that have schedules (sources of a copy). */
  private _copySources(): string[] {
    const open = this._openMode;
    if (open === null) return [];
    return this._modes().map((m) => m.name)
      .filter((name) => name !== open && this._programs.some((p) => p.profiles.some((x) => x.name === name && x.days.some((d) => d.length))));
  }

  private _renderCopy() {
    const sources = this._copySources();
    const lang = this._lang;
    const follows = this._programs.some((p) => this._followOf(p));
    // not usable: the button stays, disabled, with the reason
    const why = !this._canEdit ? "read_only" : follows ? "copy_follows" : !sources.length ? "copy_no_source" : "";
    if (why) {
      return html`<button class="row copy" aria-expanded="false" disabled aria-disabled="true" aria-describedby="why-copy">
        <ha-icon icon="mdi:content-copy"></ha-icon><span class="txt">${t(lang, "mode_copy_from")}</span></button>
        ${whyNote("why-copy", t(lang, why))}`;
    }
    return html`<button class="row copy" aria-expanded=${this._copyOpen} ?disabled=${this._saving}
        @click=${() => { this._copyOpen = !this._copyOpen; }}>
        <ha-icon icon="mdi:content-copy"></ha-icon><span class="txt">${t(lang, "mode_copy_from")}</span></button>
      ${collapse(this._copyOpen, html`<div class="copy-from" role="group" aria-label=${t(lang, "mode_copy_pick")}>
        <span>${t(lang, "mode_copy_pick")}</span>
        ${sources.map((name) => html`<button class="modechip" ?disabled=${this._saving} @click=${() => void this._copyFrom(name)}>${name}</button>`)}
      </div>`)}`;
  }

  /** Puts a copy of the seven days of another mode in the opened one (new slots), after confirming a replacement. */
  private async _copyFrom(source: string): Promise<void> {
    const target = this._openMode;
    if (target === null || target === source || !this._canEdit || this._saving) return;
    const lang = this._lang;
    if (this._programs.some((p) => this._modeProfile(p)?.days.some((d) => d.length))
      && !(await confirmAction(this, t(lang, "mode_copy_confirm", { to: target, from: source }), t(lang, "mode_copy_replace"), t(lang, "no")))) return;
    let ok = true;
    for (const program of this._programs) {
      if (!program.profiles.some((p) => p.name === source)) continue;
      ok = (await this._commit(program.id, (live) => {
        const from = live.profiles.find((p) => p.name === source);
        if (!from) return { error: t(lang, "copy_source_gone") };
        const own = live.profiles.find((p) => p.name === target);
        return { program: { ...live, profiles: putProfile(live.profiles, { id: own?.id ?? newId(), name: target, days: from.days.map(cloneSlots) }) } };
      })) && ok;
    }
    this._copyOpen = false;
    this._resp = null;
    if (ok) { this._error = ""; this._note = t(lang, "mode_copy_done", { from: source }); }
  }

  /** Keep the whole week visible, including the unsaved slot being edited. */
  /** One line under the week when today's row shows a day off (same condition as `offDay` in `_renderWeek`). */
  private _renderWeekNote() {
    // the server status is about the active mode: nothing to say for another mode
    if (this._open !== null || this._modeOnly) return nothing;
    const real = localWeekday(new Date(), this._tz);
    const applies = this._programs.some((original) => {
      const program = this._live(original.id) ?? original;
      if (!program.entities.some((e) => e.entity_id === this._eid)) return false;
      const profile = this._modeProfile(program);
      return Boolean(profile && holidayReplaces(this.data, program.id, real) && holidayDayToday(profile, this.data, holidayApplies(this.data, program.id)));
    });
    return applies ? html`<p class="muted note">${t(this._lang, "holiday_week_note", { day: dayInText(this._lang, real) })}</p>` : nothing;
  }

  /** The profile a program shows in the week schematic (its unsaved edit included); undefined when it has none. */
  private _weekProfile(program: Program): Profile | undefined {
    let profile = program.id === this._programId && this._editProfileId !== null ? this._editProfile(program) : this._modeProfile(program);
    if (!profile) return undefined;
    if (program.id === this._programId && this._group) {
      if (this._base) profile = applyEdit(profile, this._include, this._minutes, this._base);
      profile = applyEdit(profile, this._include, this._minutes, {
        openId: this._openId, rest: this._rest, draft: this._group,
      });
    }
    return profile;
  }

  /** The day-off row of the week: shown when a day-off entity exists and a program of this device has a day off that applies. */
  private _weekHasOff(eid: string): boolean {
    if (!this.data.holiday_entity) return false;
    return this._programs.some((original) => {
      const program = this._live(original.id) ?? original;
      return program.entities.some((e) => e.entity_id === eid) && holidayChoice(this._weekProfile(program)) !== "none";
    });
  }

  /** Bar spans of one row of the week: a weekday (0..6), or the day off (`null`: cut at 24:00, nothing carried over from the day before). */
  private _weekSpans(eid: string, day: number | null): BarSpan[] {
    const spans: BarSpan[] = [];
    for (const original of [...this._programs].reverse()) {
      const program = this._live(original.id) ?? original;
      if (!program.entities.some((e) => e.entity_id === eid)) continue;
      const profile = this._weekProfile(program);
      if (!profile) continue;
      if (day === null) {
        const choice = holidayChoice(profile);
        if (choice === "none") continue;
        const off = profile.holiday && "copy" in profile.holiday ? profile.days[profile.holiday.copy] ?? [] : holidayOwnSlots(profile);
        for (const slot of off) {
          const label = labelOf(this.data, slot.label);
          if (!label || !appliedAction(this.hass, program, eid, label, slot)) continue;
          const start = this._minutes(slot.start);
          const cut = passesMidnight(this.hass, slot);
          const end = slot.end ? (cut ? DAY : this._minutes(slot.end)) : null;
          spans.push({
            start, end: end ?? start + 10,
            color: label.color, label: labelName(this.hass, label), marker: end === null, ...startStopSpan(this.hass, this.data, slot, label),
            startSun: sunDir(slot.start), endSun: cut ? null : sunDir(slot.end),
            startSpec: slot.start, endSpec: slot.end, ...(program.enabled ? {} : { paused: true }),
          });
        }
        continue;
      }
      // a day off today: its schedule is what runs; yesterday's tail and this day's tail never cross midnight into/out of it
      const real = localWeekday(new Date(), this._tz);
      // the status is about the active mode; a copy of the real weekday replaces nothing
      const offDay = this._open === null && !this._modeOnly && day === real && holidayReplaces(this.data, program.id, real)
        ? holidayDayToday(profile, this.data, holidayApplies(this.data, program.id)) : null;
      const afterOff = this._open === null && (day + 6) % 7 === real && !this._modeOnly && this.data.holiday_today && holidayApplies(this.data, program.id);
      for (const d of [(day + 6) % 7, day]) {
        if (offDay && d !== day) continue;
        if (afterOff && d !== day) continue;
        for (const slot of (offDay && d === day ? offDay : profile.days[d])) {
          const label = labelOf(this.data, slot.label);
          // only this device's slots with an action it can take (bar, dialog and chart agree)
          if (!label || !appliedAction(this.hass, program, eid, label, slot)) continue;
          const start = this._minutes(slot.start);
          const end = slot.end ? this._minutes(slot.end) : null;
          const overnight = end !== null && end < start && end < DAY / 2;
          if (d !== day && !overnight) continue;
          if (end !== null && end <= start && !overnight) continue;
          spans.push({
            start: d === day ? start : 0,
            end: d !== day ? end! : overnight ? DAY : end ?? start + 10,
            color: label.color, label: labelName(this.hass, label), marker: end === null, ...startStopSpan(this.hass, this.data, slot, label),
            startSun: d === day ? sunDir(slot.start) : null,
            endSun: overnight && d === day ? null : sunDir(slot.end),
            startSpec: slot.start, endSpec: slot.end, ...(program.enabled ? {} : { paused: true }),
          });
        }
      }
    }
    return spans;
  }

  /** Zoom of the week bars (shared by the seven days and the day off; never saved; whole day again for another device or program). */
  private _weekWin: BarWindow = null;
  private _weekWinFor = "";

  private _renderWeek() {
    const lang = this._lang;
    const eid = this._eid;
    const off = this._weekHasOff(eid);
    const own = `${this._programId}|${eid}`;
    if (own !== this._weekWinFor) { this._weekWinFor = own; this._weekWin = null; }
    const win = this._weekWin;
    return html`<section class="schematic" aria-label=${t(lang, "week")} @window-change=${(e: CustomEvent<{ window: BarWindow }>) => { e.stopPropagation(); this._weekWin = clampWindow(e.detail?.window); this.requestUpdate(); }}>
      ${strings(lang).days_short.map((name, day) => html`<div class="schema-day ${day === 5 ? "schema-sat" : ""}"><span>${name}</span>
        <wp-day-bar lang=${lang} notches no-tab ?show-hours=${!off && day === 6} .window=${win} zoomable .spans=${this._weekSpans(eid, day)}></wp-day-bar>
      </div>`)}
      ${off ? html`<div class="schema-day schema-off" role="group" aria-label=${t(lang, "holiday_title")}><span>${t(lang, "holiday_row")}</span>
        <wp-day-bar lang=${lang} notches no-tab show-hours .window=${win} zoomable .spans=${this._weekSpans(eid, null)}></wp-day-bar>
      </div>` : nothing}
      <wp-zoom-tools lang=${lang} .window=${win}></wp-zoom-tools>
    </section>`;
  }

  private _renderChart() {
    const lang = this._lang;
    const owner = this._chartOwner();
    if (!this.chart || !owner || !this._eid || this._modeOnly) return nothing;
    const date = this._date;
    const label = new Intl.DateTimeFormat(lang, { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" })
      .format(new Date(`${date}T12:00:00Z`));
    return html`<section class="chart">
      <div class="nav">
        <button class="ibtn" ?disabled=${this._offset <= -BACK} aria-label=${t(lang, "previous_day")} @click=${() => this._go(-1)}><ha-icon icon="mdi:chevron-left"></ha-icon></button>
        <span>${this._offset === 0 ? t(lang, "today") : label}</span>
        <button class="ibtn" ?disabled=${this._offset >= AHEAD} aria-label=${t(lang, "next_day")} @click=${() => this._go(1)}><ha-icon icon="mdi:chevron-right"></ha-icon></button>
      </div>
      <wp-chart .hass=${this.hass} .data=${this.data} .program=${owner} entity-id=${this._eid} date=${date}
        .slots=${this._slots} @chart-context=${(e: CustomEvent) => { this._chartContext = e.detail; }} @open-history=${(e: CustomEvent<string>) => this._openHistory(e.detail)}></wp-chart>
    </section>`;
  }

  private _offNames?: () => void;

  connectedCallback(): void {
    super.connectedCallback();
    this._offNames = onServiceNames(() => this.requestUpdate());
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this._offNames?.();
    this._colsRo?.disconnect();
    this._colsEl = undefined;
  }

  render() {
    if (!this.hass || !this.data || !this.scope) return nothing;
    const lang = this._lang;
    if (!this._programs.length) {
      return html`<wp-dialog open heading=${this._title}><p class="muted">${t(lang, "no_program")}</p></wp-dialog>`;
    }
    const rows = this._rows();
    const editing = this._open !== null;
    // the week, the chart and its sources belong to the Schedules panel: they fold with it (in their own grid cells)
    // (on a two-column screen the right column would stay empty for the other panels: they stay, as the context)
    const scheduled = this._panel === "schedules" || this._wide;
    const chart = this._renderChart();
    const options = this._renderChartOptions();
    const controls = ["acc-schedules", "acc-week", chart === nothing ? "" : "acc-chart", options === nothing ? "" : "acc-options"].filter(Boolean).join(" ");
    // With a mode selector, everything about the mode is the first panel of the accordion.
    const modes = this._modes().length > 0;
    return html`
      <wp-dialog open columns heading=${this._title} .beforeClose=${this._guardClose} @escape=${(e: Event) => this._onEscape(e)}>
        <div class="cols">
        <div class="params">
        ${whyNote("why-top", t(lang, editing ? this._finishFirst : "mode_off_why"), editing || this._modeOnly)}
        <label class="switch">
          <span class="grow">${t(lang, "schedule_on")}</span>
          ${this._enabled ? nothing : html`<span class="state">${this._stateText()}</span>`}
          <input type="checkbox" .checked=${this._enabled} ?disabled=${!this._canEdit || this._toggling || editing || this._modeOnly}
            aria-disabled=${ariaDisabled(!this._canEdit || editing || this._modeOnly)}
            aria-describedby=${describedBy(!this._canEdit || editing || this._modeOnly, this._lockId ?? "why-ro")}
            @change=${(e: Event) => void this._setEnabled((e.target as HTMLInputElement).checked, e.target as HTMLInputElement)} />
          <span class="track"></span>
        </label>
        <wp-mode-notice .hass=${this.hass} .data=${this.data}></wp-mode-notice>
        ${!this._canEdit ? html`<div id="why-ro">${callout("error", "", t(lang, "read_only"), { role: "alert" })}</div>` : nothing}
        ${this._error && !this._open ? html`${callout("error", "", this._error, { role: "alert" })}` : nothing}
        <div class="accordion">
          ${modes ? this._renderModePanel() : nothing}
          ${this._renderSettings()}
          ${this._renderSchedules(rows, controls)}
        </div>
        </div>
        <div class="area-week">${collapse(scheduled, html`${this._renderWeek()}${this._renderWeekNote()}`, "acc-week")}</div>
        <div class="area-chart" aria-disabled=${ariaDisabled(editing)} aria-describedby=${describedBy(editing, "why-top")}>${chart === nothing ? nothing : collapse(scheduled, this._dim(editing, chart), "acc-chart")}</div>
        <div class="area-options" aria-disabled=${ariaDisabled(editing)} aria-describedby=${describedBy(editing, "why-top")}>${options === nothing ? nothing : collapse(scheduled, this._dim(editing, options), "acc-options")}</div>
        <div class="area-delete"><button class="btn danger-line alone" ?disabled=${!this._canEdit || editing || this._modeOnly} aria-disabled=${ariaDisabled(editing || this._modeOnly)} aria-describedby=${describedBy(editing || this._modeOnly, this._lockId ?? "")} @click=${() => void this._deleteAll()}>
          <ha-icon icon="mdi:delete-outline"></ha-icon>${t(lang, this._deletesOnlyDevice ? "delete_device_schedules" : "delete_schedule")}</button></div>
        </div>
      </wp-dialog>`;
  }

  static styles = [editorStyles, whyStyles, css`
    :host { display: contents; }
    /* One DOM order (the phone order of section 24.2 = keyboard order). From 768 px the same order is laid out in two
       columns by the grid alone: parameters (and Delete) on the left, the 7-day schematic then the day chart on the right. */
    .cols, .params { display: block; }
    @container wpdlg (min-width: 736px) {
      .cols {
        display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); column-gap: 24px; row-gap: 0; align-items: start;
        grid-template-rows: auto auto 1fr auto;
        grid-template-areas: "params week" "params chart" "options chart" "delete chart";
      }
      .params { grid-area: params; min-width: 0; }
      .area-week { grid-area: week; min-width: 0; }
      .area-chart { grid-area: chart; min-width: 0; }
      .area-options { grid-area: options; min-width: 0; }
      .area-delete { grid-area: delete; min-width: 0; }
      .area-delete .btn.alone { margin-top: 0; }
      /* Nothing rendered (no chart, an inactive mode): no empty grid cell. */
      .area-chart:empty, .area-options:empty, .area-delete:empty { display: none; }
    }
    .devices { display: flex; flex-wrap: wrap; gap: 8px; margin: 4px 0 12px; }
    .devchip {
      display: inline-flex; align-items: center; gap: 8px; min-height: 48px; max-width: 100%; padding: 0 16px; border-radius: 24px;
      border: 1px solid var(--wp-field-border); background: none; color: var(--primary-text-color); font: inherit; font-size: 0.9375rem; cursor: pointer;
      --mdc-icon-size: 20px;
    }
    .devchip span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .devchip.on { border: 2px solid var(--wp-primary-text); font-weight: 600; }
    .devchip:disabled:not(.on) { opacity: 0.5; cursor: default; }
    .who { margin-top: 8px; }
    .who > span { display: block; font-size: 0.875rem; font-weight: 600; color: var(--secondary-text-color); margin-bottom: 6px; }
    .who .seg { display: flex; flex-wrap: wrap; gap: 8px; }
    .who button {
      flex: 1 1 200px; display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 48px; padding: 4px 12px;
      text-align: left;
      border-radius: 24px; border: 1px solid var(--wp-field-border); background: none; color: var(--primary-text-color); font: inherit;
      font-size: 0.9375rem; cursor: pointer; --mdc-icon-size: 20px;
    }
    .who button.on { border: 2px solid var(--wp-primary-text); font-weight: 600; }
    .modesel { display: block; margin: 0 0 10px; width: 100%; min-height: 48px; box-sizing: border-box; padding: 0 12px; border-radius: 24px; border: 1px solid var(--wp-field-border); background: none; color: var(--primary-text-color); font: inherit; font-size: 1rem; }
    .copy-from { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
    .row.opts { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 48px; margin: 0 0 8px; padding: 0 12px; border-radius: 12px;
      border: 1px solid var(--wp-field-border); background: none; color: var(--primary-text-color); font: inherit; font-size: 0.9375rem; cursor: pointer; text-align: left; }
    .row.opts .txt { flex: 1; }
    /* The Mode / Settings / Schedules accordion: one panel open at a time, a closed one keeps its header and a summary. */
    .acc { border: 1px solid var(--divider-color); border-radius: 12px; margin: 0 0 12px; min-width: 0; }
    .acc-h { margin: 0; font-size: 0.9375rem; }
    .acc-head { display: flex; align-items: center; }
    .acc-head .acc-h { flex: 1; min-width: 0; }
    .acc-head wp-yaml-menu { flex: none; margin-inline-end: 4px; }
    .acc-btn {
      display: flex; align-items: center; gap: 8px; width: 100%; min-height: 56px; padding: 4px 12px; border: none; border-radius: 12px;
      background: none; color: var(--primary-text-color); font: inherit; font-weight: 600; cursor: pointer; text-align: left;
    }
    .acc.on .acc-btn { cursor: default; }
    .acc-btn:focus-visible { outline: 2px solid var(--wp-primary-text); outline-offset: 2px; }
    .acc-t { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
    /* one line, cut with an ellipsis: every header keeps the same height (the full text is the button's accessible name) */
    .acc-sum { font-weight: normal; font-size: 0.875rem; color: var(--secondary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .acc-body { padding: 4px 12px 12px; min-width: 0; overflow-wrap: anywhere; }
    .tags, .tag { display: inline; }
    .tag + .tag { margin-inline-start: 12px; }
    .tags .dot { display: inline-block; width: 10px; height: 10px; border-radius: 5px; margin-inline-end: 6px; vertical-align: -1px; }
    .row.opts small { color: var(--secondary-text-color); font-size: 0.875rem; text-align: end; }
    .opts-body { margin: 0 0 12px; padding: 8px 0 0 12px; border-left: 3px solid var(--divider-color); }
    .modechip {
      display: inline-flex; align-items: center; gap: 6px; min-height: 48px; max-width: 100%; padding: 0 16px; border-radius: 24px;
      border: 1px solid var(--wp-field-border); background: none; color: var(--primary-text-color); font: inherit; font-size: 0.9375rem; cursor: pointer;
      --mdc-icon-size: 20px;
    }
    .modechip span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .follow { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 0 0 12px; font-size: 0.9375rem; }
    .follow select {
      min-height: 48px; max-width: 100%; padding: 0 12px; border-radius: 24px; font: inherit; font-size: 0.9375rem;
      border: 1px solid var(--wp-field-border); background: var(--card-background-color, transparent); color: var(--primary-text-color);
    }
    .follow select:focus-visible { outline: 2px solid var(--wp-primary-text); outline-offset: 2px; }
    .modechip:disabled:not(.on) { opacity: 0.5; cursor: default; }
    .modechip:focus-visible { outline: 2px solid var(--wp-primary-text); outline-offset: 2px; }
    .copy-from { align-items: center; margin: 0; }
    .copy-from > span { flex-basis: 100%; font-size: 0.875rem; color: var(--secondary-text-color); }
    .row.copy { border-style: dashed; color: var(--wp-primary-text); font-weight: 500; }
    .schematic { margin-bottom: 16px; }
    .schematic h4 { margin: 8px 0; }
    .schema-day { display: grid; grid-template-columns: ${TIMELINE.label}px minmax(0, 1fr); gap: ${TIMELINE.gap}px; align-items: start; min-height: 32px; }
    .schema-day > span { font-size: 0.75rem; line-height: 28px; color: var(--secondary-text-color); } /* level with the 28 px bar, also on the row that carries the hours */
    .schema-day wp-day-bar { min-width: 0; }
    .schema-sat, .schema-off { margin-top: 6px; } /* the weekend stands a little apart, the day off too */
    .list { display: flex; flex-direction: column; gap: 8px; margin-bottom: 16px; }
    .rests { display: flex; flex-direction: column; gap: 8px; margin-bottom: 16px; }
    .rests:empty { display: none; }
    .row {
      display: flex; align-items: center; gap: 12px; min-height: 56px; padding: 8px 12px; border-radius: 12px; text-align: left;
      border: 1px solid var(--wp-field-border); background: none; color: var(--primary-text-color); font: inherit; font-size: 1rem;
      cursor: pointer; width: 100%; --mdc-icon-size: 22px;
    }
    .row .txt { flex: 1; min-width: 0; overflow-wrap: anywhere; line-height: 1.3; }
    .row .txt .l1, .row .txt .l2 { display: block; }
    .row .txt .l2 { color: var(--secondary-text-color); font-size: 0.875rem; }
    .row.rest .txt { font-size: 0.9375rem; }
    .row .txt small { display: block; color: var(--secondary-text-color); font-size: 0.75rem; }
    .row.add { border-style: dashed; color: var(--wp-primary-text); font-weight: 500; }
    .row.add.first:not(:disabled) { border-style: solid; background: var(--wp-primary-fill); color: #fff; }
    .row.rest { background: var(--secondary-background-color); }
    .row:disabled { opacity: 0.5; cursor: default; }
    .dot { width: 14px; height: 14px; border-radius: 7px; flex: none; }
    .editor { border: 2px solid var(--wp-primary-text); border-radius: 12px; padding: 12px; }
    .editor h4 { margin: 0 0 8px; font-size: 0.9375rem; }
    .btns { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
    .btns .btn { flex: 1 1 120px; }
    .btn.alone { width: 100%; margin-top: 32px; }
    .btn.dup { width: 100%; margin-top: 8px; display: inline-flex; align-items: center; justify-content: center; gap: 8px; --mdc-icon-size: 20px; }
    .editor { scroll-margin-top: 8px; }
    .ehead { display: flex; align-items: center; gap: 8px; margin: -8px -8px 0 0; }
    .ehead .etitle { flex: 1; min-width: 0; margin: 0; overflow-wrap: anywhere; }
    .editor h4:focus-visible { outline: 2px solid var(--wp-primary-text); outline-offset: 2px; border-radius: 4px; }
    .btns.sticky .why { flex-basis: 100%; margin: 0; }
    /* a long reason wraps and scrolls inside a bounded height, so the bar never covers much of the text */
    .btns.sticky .barwhy { max-height: 4.5em; overflow-y: auto; overflow-wrap: anywhere; }
    .btns.sticky .barwhy.bad { color: var(--wp-danger-text, var(--error-color)); }
    .btns.sticky { position: sticky; bottom: -16px; z-index: 2; margin: 8px -12px -12px; padding: 8px 12px 28px; background: var(--card-background-color, #fff); border-top: 1px solid var(--divider-color); border-radius: 0 0 10px 10px; }
    .btn.danger-line { color: var(--wp-danger-text); border-color: var(--wp-danger-text); }
    .btn.danger { background: var(--wp-danger-fill); border-color: var(--wp-danger-border); color: #fff; }
    .muted { color: var(--secondary-text-color); }
    .dim[inert], .holiday-gate[inert] { opacity: 0.5; pointer-events: none; }
    .switch:has(input:disabled) { opacity: 0.6; cursor: default; flex-wrap: wrap; }
    .note { margin: 0 0 8px; font-size: 0.875rem; }
    .focus { display: flex; align-items: center; gap: 12px; margin-bottom: 8px; }
    .focus h3 { margin: 0; font-size: 1.25rem; font-weight: 600; min-width: 0; overflow-wrap: anywhere; }
    .focus wp-yaml-menu { margin-inline-start: auto; }
    .chip.back {
      display: inline-flex; align-items: center; gap: 6px; min-height: 48px; padding: 0 16px; border-radius: 24px; font: inherit; font-size: 0.9375rem;
      border: 1px solid var(--wp-field-border); background: none; color: var(--primary-text-color); cursor: pointer; --mdc-icon-size: 20px;
    }
    .chart { margin-top: 16px; }
    .chart .nav { display: flex; align-items: center; justify-content: space-between; font-size: 0.9375rem; font-weight: 500; }
    .chart select { margin-bottom: 4px; }
    .switch { position: relative; min-height: 56px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; cursor: pointer; margin-bottom: 8px; font-size: 1rem; }
    .switch .grow { flex: 0 1 auto; min-width: 0; overflow-wrap: anywhere; margin-right: auto; }
    .switch .state { flex: 0 1 auto; min-width: 0; text-align: right; overflow-wrap: anywhere; font-size: 0.875rem; color: var(--secondary-text-color); }
    .switch input { opacity: 0; width: 0; height: 0; position: absolute; }
    .switch .track { position: relative; width: 44px; height: 24px; border-radius: 12px; background: var(--disabled-color, #bdbdbd); transition: background 0.2s; flex: none; }
    .switch .track::before { content: ""; position: absolute; width: 20px; height: 20px; left: 2px; top: 2px; border-radius: 50%; background: #fff; transition: transform 0.2s; }
    .switch input:checked + .track { background: var(--wp-primary-fill); }
    .switch input:checked + .track::before { transform: translateX(20px); }
    .switch input:focus-visible + .track { outline: 2px solid var(--wp-primary-text); outline-offset: 2px; }
  `];
}

declare global {
  interface HTMLElementTagNameMap {
    "wp-schedule": WpSchedule;
  }
}
