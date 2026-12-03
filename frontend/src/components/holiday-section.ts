// "Jour férié" section of the schedules window (#54): what a mode does on a day off. A collapsible block, closed by
// default: one switch "Different schedule on days off" (off = no setting); on, two choices: the same schedules as a weekday
// (live reference) or an own day.
// The server decides what runs; this only writes the setting (`weekly_planner/program/holiday`).

import { LitElement, css, html, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import "./slot-form";
import "./yaml-edit";
import { yamlEdited, yamlSession } from "./yaml-edit";
import type { YamlChange, YamlState } from "./yaml-edit";
import { specText, stable } from "../actions";
import type { SlotGroup } from "../actions";
import { freshGroup } from "../edits";
import { dayInText, holidayChoice, holidayOwnSlots } from "../holiday";
import { conditionError } from "../conditions";
import { editForDevice } from "../device-edits";
import type { SlotPatch } from "../device-edits";
import { isMapping } from "../yaml-read";
import { errorText, strings, t } from "../i18n";
import { labelName, labelOf } from "../labels";
import { friendlyName, newId } from "../planner";
import { ariaDisabled, describedBy, whyNote, whyStyles } from "../reason";
import { applicable, applies, normaliseEntities, specMinutes } from "../slots";
import { collapse } from "../styles";
import { editorStyles, langOf } from "../editors/shared";
import { chooseAction, confirmAction } from "./confirm";
import { scheduleFromObject, scheduleToObject } from "../yaml-forms";
import type { ScheduleOrigin } from "../yaml-forms";
import { refusalText } from "../yaml-refusal";
import { serverRefusal } from "../yaml-server-errors";
import type { HolidaySetting, HomeAssistant, PlannerData, Profile, Program, Slot } from "../types";

/** The slot passes midnight (its end is not after its start): cut at 24:00 on a day off. */
export const passesMidnight = (hass: HomeAssistant, slot: Slot): boolean =>
  Boolean(slot.end) && specMinutes(hass, slot.end!) <= specMinutes(hass, slot.start);

@customElement("wp-holiday")
export class WpHoliday extends LitElement {
  @property({ attribute: false }) hass!: HomeAssistant;
  @property({ attribute: false }) data!: PlannerData;
  @property({ attribute: false }) program!: Program;
  /** The mode's own profile (the one written). */
  @property({ attribute: false }) profile!: Profile;
  /** The mode followed, when this one follows another: its day-off setting is shown, read-only. */
  @property({ attribute: false }) source: Profile | null = null;
  @property({ type: Boolean }) canEdit = false;
  /** The device the window shows ("": every device): its day-off schedules only, a new one is its (decision 8). */
  @property() entityId = "";
  /** Which schedules the window shows for that device (default: those that run for it). */
  @property({ attribute: false }) include: ((slot: Slot) => boolean) | null = null;
  /** Why the section cannot be used now (another form of the window is open), or "": greyed with this reason. */
  @property({ attribute: false }) lockReason = "";
  @state() private _open = false;
  @state() private _error = "";
  @state() private _busy = false;
  /** Spoken confirmation ("Saved" / "Deleted") in an always-present status region. */
  @state() private _status = "";
  private _statusTimer?: ReturnType<typeof setTimeout>;

  private _say(key: "holiday_saved" | "holiday_deleted"): void {
    this._status = t(this._lang, key);
    clearTimeout(this._statusTimer);
    this._statusTimer = setTimeout(() => { this._status = ""; }, 3000);
  }

  /** Puts the focus back on a control after the screen changed under it (never lets it fall to the page). */
  private async _focus(selector: string): Promise<void> {
    await this.updateComplete;
    (this.renderRoot?.querySelector<HTMLElement>(selector) ?? this.renderRoot?.querySelector<HTMLElement>(".head"))?.focus();
  }
  /** The own-day slot being edited (id, or "new"), and its draft. */
  @state() private _editing: string | null = null;
  @state() private _group: SlotGroup | null = null;
  /** "Edit in YAML" (#132) of the schedule being edited (null: the form). */
  @state() private _yaml: YamlState | null = null;
  private _yamlOrigin: ScheduleOrigin | null = null;
  /** The stored schedule as its form opened (null: a new one) and the mode it belongs to. */
  private _opened: Slot | null = null;
  private _openedProfile = "";

  /** A typed YAML text would be lost (asked before the window closes). */
  get dirty(): boolean { return Boolean(this._yaml?.modified); }

  /** Closes the schedule form without saving. */
  discard(): void {
    this._editing = null;
    this._group = null;
    this._yaml = null;
  }

  /** Before the form is left: a typed YAML text is asked about; without one nothing is awaited. */
  private _leaveText(): true | Promise<boolean> {
    if (!this.dirty) return true;
    const lang = this._lang;
    return confirmAction(this, t(lang, "edit_discard"), t(lang, "edit_discard_yes"), t(lang, "edit_discard_no"));
  }

  private get _lang(): string { return langOf(this.hass); }
  private get _shown(): Profile { return this.source ?? this.profile; }
  private get _readOnly(): boolean { return !this.canEdit || this.source !== null || Boolean(this.lockReason); }

  /** Why a schedule of the own day can be read but not saved here, or "" (decision 4 of #132: read and copy). */
  private _lockedWhy(): string {
    if (this.lockReason) return this.lockReason;
    if (!this.canEdit) return t(this._lang, "ant_need_manager");
    return this.source ? t(this._lang, "holiday_follows_note", { mode: this.source.name }) : "";
  }

  /** `aria-describedby` of a control greyed for want of the right to manage (its reason is shown once, above). */
  private get _noRight() { return describedBy(Boolean(this._sectionWhy), "why-holiday-ro"); }

  /** The switch is common to every device of the mode: said under it in one device's view, with the grey reason if any. */
  private get _switchNotes() {
    const ids = [this.entityId ? "why-holiday-all" : "", this._sectionWhy ? "why-holiday-ro" : ""].filter(Boolean);
    return ids.length ? ids.join(" ") : nothing;
  }

  /** The reason shown once for the whole section: another form is open, or the user may not manage. */
  private get _sectionWhy(): string {
    return this.lockReason || (this.canEdit ? "" : t(this._lang, "ant_need_manager"));
  }

  private async _write(holiday: HolidaySetting | null): Promise<boolean> {
    if (this._busy) return false;
    this._busy = true;
    try {
      const res = await this.hass.callWS<{ program?: Program }>({
        type: "weekly_planner/program/holiday", program_id: this.program.id, profile_id: this.profile.id, holiday, revision: this.program.revision,
      });
      this._error = "";
      if (res?.program) this.dispatchEvent(new CustomEvent("holiday-saved", { detail: res.program, bubbles: true, composed: true }));
      return true;
    } catch (err) {
      this._error = (this._yaml && this._textError(err, holiday)) || errorText(this._lang, err);
      return false;
    } finally {
      this._busy = false;
    }
  }

  /** Writes a setting; after a failed write the controls show the saved state again and a draft is kept. */
  private async _apply(setting: HolidaySetting, focus: string): Promise<void> {
    const left = this._leaveText();
    if (!(left === true || (await left))) { this._syncControls(); return; }
    if (await this._write(setting)) {
      this.discard();
      this._say("holiday_saved");
    } else this._syncControls();
    void this._focus(focus);
  }

  /** The switch: off keeps the setting in memory (`off`), on gives back the same choice (or the copy of Sunday at first). */
  private async _toggle(on: boolean): Promise<void> {
    if (this._readOnly) return;
    const setting = this._shown.holiday;
    if (on === (holidayChoice(this._shown) !== "none")) return;
    let next: HolidaySetting;
    if (!on) next = { ...setting!, off: true };
    else if (setting) { const { off: _off, ...rest } = setting; next = rest as HolidaySetting; }
    else next = { copy: 6 };
    await this._apply(next, 'input[role="switch"]');
  }

  /** The radios: the other choice is kept in memory (own schedules beside a copy), so nothing is lost and nothing is asked. */
  private async _choose(choice: "copy" | "own"): Promise<void> {
    if (this._readOnly || choice === holidayChoice(this._shown)) return;
    const kept = holidayOwnSlots(this._shown);
    const next: HolidaySetting = choice === "copy" ? { copy: 6, ...(kept.length ? { day: kept } : {}) } : { day: kept };
    await this._apply(next, `input[data-v="${choice}"]`);
  }

  private async _pickDay(copy: number): Promise<void> {
    const setting = this._shown.holiday;
    if (this._busy || !setting) return;
    await this._apply({ ...setting, copy }, ".day");
  }

  /** Puts the switch, the radios and the day select back on the saved setting (a failed write leaves them as clicked). */
  private _syncControls(): void {
    const kind = holidayChoice(this._shown);
    this.renderRoot?.querySelectorAll<HTMLInputElement>('input[type="radio"]').forEach((r) => { r.checked = r.dataset.v === kind; });
    const sw = this.renderRoot?.querySelector<HTMLInputElement>('input[role="switch"]');
    if (sw) sw.checked = kind !== "none";
    const day = this.renderRoot?.querySelector<HTMLSelectElement>(".day");
    const h = this._shown.holiday;
    if (day && h && "copy" in h) day.value = String(h.copy);
  }

  private _own(): Slot[] { return holidayOwnSlots(this.profile); }

  private get _devices(): string[] { return this.program.entities.map((e) => e.entity_id); }

  /** The schedules the screen shows: every one, or those of the device shown (shared ones included). */
  private _visible(slots: Slot[]): Slot[] {
    const eid = this.entityId;
    if (!eid) return slots;
    return slots.filter((s) => (this.include ? this.include(s) : applies(s, eid)));
  }

  /** A schedule of the device shown that also runs for other devices: a change asks "This device" / "All" (D1). */
  private _isShared(slot: Slot): boolean {
    return Boolean(this.entityId) && applicable(slot, this._devices).length > 1;
  }

  /** "Only {device}" / "All devices (n)" chosen for a shared schedule (null: not chosen yet). */
  @state() private _who: "one" | "all" | null = null;

  private _pickWho(who: "one" | "all"): void {
    this._who = who;
    const g = this._group;
    const opened = this._opened;
    // "This device" keeps the devices of the schedule as they were: only the copy for this device changes
    if (who === "one" && g && opened) {
      const { entities: _e, ...slot } = g.slot;
      this._group = { ...g, slot: opened.entities ? { ...slot, entities: [...opened.entities] } : slot };
    }
  }

  private _edit(slot: Slot): void {
    const open = () => this._start(slot.id, { slot: structuredClone(slot), days: [0], ids: { 0: slot.id } }, structuredClone(slot));
    const left = this._leaveText();
    if (left === true) open();
    else void left.then((yes) => { if (yes) open(); });
  }

  private _start(editing: string, group: SlotGroup, opened: Slot | null): void {
    this.discard();
    this._error = "";
    this._editing = editing;
    this._group = group;
    this._opened = opened;
    this._openedProfile = this.profile.id;
    this._who = null;
  }

  private _add(): void {
    if (this._readOnly) return;
    const open = () => {
      const group = freshGroup(this.data.labels[0]?.id ?? "", [0]);
      // a new schedule belongs to the device it is created from (absent for a single device, D5)
      const entities = this.entityId ? normaliseEntities([this.entityId], this._devices) : undefined;
      if (entities) group.slot.entities = entities;
      this._start("new", group, null);
    };
    const left = this._leaveText();
    if (left === true) open();
    else void left.then((yes) => { if (yes) open(); });
  }

  private async _save(): Promise<void> {
    if (this._yaml) return this._saveYaml();
    if (this._group) await this._writeSlot(this._group.slot);
  }

  private _dayWith(slot: Slot): Slot[] {
    const own = this._own();
    return own.some((s) => s.id === slot.id) ? own.map((s) => (s.id === slot.id ? slot : s)) : [...own, slot];
  }

  /** The content of the draft as a patch, for the copy of one device (D1). */
  private _patch(slot: Slot): SlotPatch {
    return { start: slot.start, end: slot.end ?? null, label: slot.label, end_label: slot.end_label ?? null, conditions: slot.conditions,
      color: slot.color, anticipation: slot.anticipation ?? null };
  }

  /** The own day with `change` for the device shown only: a shared schedule is split, the others keep it (D1, D7). */
  private _dayForDevice(id: string, change: SlotPatch | null): Slot[] | null {
    return editForDevice([this._own()], id, this.entityId, change, { devices: this._devices, newId })?.days[0] ?? null;
  }

  /** A shared schedule whose content changed waits for "This device" / "All devices". */
  private _whoMissing(slot: Slot): boolean {
    const opened = this._opened;
    if (!opened || !this._isShared(opened) || this._who !== null) return false;
    const strip = (x: Slot): string => JSON.stringify({ ...x, entities: undefined, seed: undefined });
    return strip(slot) !== strip(opened);
  }

  private async _writeSlot(slot: Slot): Promise<void> {
    // changed elsewhere since the form opened: refused, what was typed stays (as the text and the other forms)
    const changed = this._changedElsewhere();
    if (changed) { this._error = t(this._lang, changed); return; }
    if (this._whoMissing(slot)) { this._error = t(this._lang, "who_pick"); return; }
    const opened = this._opened;
    const day = opened && this._who === "one" ? this._dayForDevice(opened.id, this._patch(slot)) : this._dayWith(slot);
    if (!day) { this._error = t(this._lang, "slot_changed_kept"); return; }
    if (await this._write({ day })) { this.discard(); this._say("holiday_saved"); void this._focus(`.open[data-slot="${slot.id}"]`); }
  }

  /* ---- "Edit in YAML" (#132) ---- */

  /** The menu: from the form to the text, and back when the text can be taken over (nothing is saved). */
  private _toggleYaml(): void {
    if (!this._group) return;
    if (!this._yaml) {
      this._yamlOrigin = { group: structuredClone(this._group), profile: this.profile };
      this._yaml = yamlSession(scheduleToObject(this._group, { noDays: true }));
    } else {
      const draft = this._yamlDraft();
      if (!draft || "error" in draft) return;
      this._group = draft.group;
      this._yaml = null;
    }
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
  private _yamlDraft(): { group: SlotGroup } | { error: string } | null {
    const origin = this._yamlOrigin;
    if (!this._yaml || !origin || !this._group) return null;
    if (!this._yaml.valid) return { error: "" };
    let found = this._yaml.value;
    // a new schedule belongs to the device shown: deleting its `entities` line does not give it to every device (decision 6)
    if (this._editing === "new" && origin.group.slot.entities && isMapping(found) && found.entities === undefined) {
      found = { ...found, entities: origin.group.slot.entities };
    }
    const result = scheduleFromObject(found, { hass: this.hass, labels: this.data.labels, newId, program: this.program,
      canEditConditions: this.data.can_edit_conditions !== false }, origin, { noDays: true, thisDevice: this._who === "one" });
    if (!result.ok) return { error: refusalText(this._lang, result.error) };
    return { group: result.changed ? result.value.group : this._group };
  }

  /** Why the stored schedule is no longer the one the form opened, or "". */
  private _changedElsewhere(): "" | "slot_changed_kept" | "slot_gone_kept" {
    if (this.profile.id !== this._openedProfile || this.source) return "slot_changed_kept";
    if (!this._opened) return "";
    const now = this._own().find((s) => s.id === this._opened!.id);
    return !now ? "slot_gone_kept" : stable(now) !== stable(this._opened) ? "slot_changed_kept" : "";
  }

  private async _saveYaml(): Promise<void> {
    if (!this.canEdit || this._busy) return;
    const draft = this._yamlDraft();
    if (!draft || "error" in draft) return;
    const slot = draft.group.slot;
    // nothing changed: no save (a save may run the actions again)
    if (this._opened && stable(slot) === stable(this._opened)) { this._closeForm(); return; }
    await this._writeSlot(slot);
  }

  /** What the server refused in a saved text: the schedule and the field, or its translated condition message. */
  private _textError(err: unknown, holiday: HolidaySetting | null): string {
    const message = (err as { message?: string })?.message;
    if (!message) return "";
    const program = { ...this.program, profiles: this.program.profiles.map((p) => (p.id === this.profile.id ? { ...p, holiday } : p)) };
    const refusal = serverRefusal(message, { lang: this._lang, program, labels: this.data.labels, name: (eid) => friendlyName(this.hass, eid) });
    return refusal ? refusalText(this._lang, refusal) : conditionError(err);
  }

  /** Cancel or Close: a typed text is asked about first. */
  private _closeAsk(): void {
    const left = this._leaveText();
    if (left === true) this._closeForm();
    else void left.then((yes) => { if (yes) this._closeForm(); });
  }

  private _closeForm(): void {
    const id = this._editing;
    this.discard();
    this._error = "";
    void this._focus(id && id !== "new" ? `.open[data-slot="${id}"]` : ".add");
  }

  private async _delete(slot: Slot): Promise<void> {
    const lang = this._lang;
    const when = `${specText(lang, slot.start)}${slot.end ? `–${specText(lang, slot.end)}` : ""}`;
    let day: Slot[] | null;
    if (this._isShared(slot)) {
      // shared with other devices: for this device only, or for all, as a shared schedule elsewhere in the window (D1)
      const count = applicable(slot, this._devices).length;
      const who = await chooseAction(this, `${t(lang, "w_confirm_slot")} ${when}`, [
        { id: "one", label: t(lang, "who_one", { name: friendlyName(this.hass, this.entityId) }) },
        { id: "all", label: t(lang, "who_all", { n: String(count) }) },
      ]);
      if (who !== "one" && who !== "all") { void this._focus(`.del[data-slot="${slot.id}"]`); return; }
      day = who === "one" ? this._dayForDevice(slot.id, null) : this._own().filter((s) => s.id !== slot.id);
      if (!day) { this._error = t(lang, "slot_changed_kept"); return; }
    } else {
      if (!(await confirmAction(this, `${t(lang, "w_confirm_slot")} ${when}`, t(lang, "slot_delete_yes"), t(lang, "slot_delete_no")))) {
        void this._focus(`.del[data-slot="${slot.id}"]`);
        return;
      }
      day = this._own().filter((s) => s.id !== slot.id);
    }
    if (await this._write({ day })) this._say("holiday_deleted");
    void this._focus(".add");
  }

  private _row(slot: Slot) {
    const lang = this._lang;
    const label = labelOf(this.data, slot.label);
    const name = label ? labelName(this.hass, label) : slot.label;
    const when = `${specText(lang, slot.start)}${slot.end ? `–${specText(lang, slot.end)}` : ""}`;
    return html`<li class="hrow">
      <button class="open" data-slot=${slot.id} ?disabled=${this._busy || Boolean(this.lockReason)} aria-describedby=${describedBy(Boolean(this.lockReason), "why-holiday-ro")} @click=${() => this._edit(slot)}>
        <span class="dot" style="background:${label?.color ?? "transparent"}" aria-hidden="true"></span><span class="txt">${when} · ${name}</span></button>
      <button class="del" data-slot=${slot.id} ?disabled=${this._readOnly || this._busy} aria-disabled=${ariaDisabled(this._readOnly)} aria-describedby=${this._noRight} aria-label=${`${t(lang, "delete")} ${when}`} title=${t(lang, "delete")}
        @click=${() => void this._delete(slot)}><ha-icon icon="mdi:delete-outline"></ha-icon></button></li>`;
  }

  private _form(group: SlotGroup, entityIds: string[]) {
    const lang = this._lang;
    const yaml = this._yaml;
    const draft = yaml ? this._yamlDraft() : null;
    const refused = draft && "error" in draft ? draft.error : "";
    const blocked = draft && "error" in draft ? t(lang, "yaml_fix") : "";
    const locked = this._lockedWhy();
    // changed elsewhere since the form opened: Save is greyed, what was typed stays, the reason says how to go on
    const changed = locked ? "" : this._changedElsewhere();
    const shared = Boolean(this._opened && this._isShared(this._opened));
    const who = !yaml && this._whoMissing(group.slot) ? t(lang, "who_pick") : "";
    const why = locked || (changed ? t(lang, changed) : "") || blocked || who;
    const opened = this._opened;
    const title = opened ? `${t(lang, "holiday_form_title")} · ${specText(lang, opened.start)}${opened.end ? `–${specText(lang, opened.end)}` : ""}` : t(lang, "holiday_form_title");
    return html`<div class="form">
      <div class="fhead"><h4 class="ftitle">${title}</h4>
        <wp-yaml-menu .hass=${this.hass} .yaml=${Boolean(yaml)} .blocked=${blocked} .context=${title}
          @yaml-toggle=${(e: Event) => { e.stopPropagation(); this._toggleYaml(); }}></wp-yaml-menu></div>
      ${yaml ? html`<wp-yaml-editor .hass=${this.hass} .state=${yaml} .readOnly=${this._readOnly} .error=${refused} .alert=${this._error} .label=${title}
          @yaml-change=${(e: CustomEvent<YamlChange>) => this._yamlChange(e)}></wp-yaml-editor>`
      : html`<wp-slot-form .noDays=${true} .hass=${this.hass} .data=${this.data} .program=${this.program} .group=${group} .entityIds=${entityIds}
          .device=${this.entityId || (entityIds[0] ?? "")} .also=${!shared} ?disabled=${this._busy || Boolean(locked)} .reason=${locked}
          @group-change=${(e: CustomEvent<SlotGroup>) => { e.stopPropagation(); this._group = e.detail; this._error = ""; }}></wp-slot-form>`}
      ${shared ? html`<div class="who" role="radiogroup" aria-label=${t(lang, "who_title")}><span>${t(lang, "who_title")}</span>
        ${(["one", "all"] as const).map((w) => html`<label class="opt"><input type="radio" name=${`who-${this.program.id}`} .checked=${this._who === w}
          ?disabled=${Boolean(locked)} @change=${() => this._pickWho(w)} />${w === "one" ? t(lang, "who_one", { name: friendlyName(this.hass, this.entityId) })
          : t(lang, "who_all", { n: String(applicable(this._opened!, this._devices).length) })}</label>`)}</div>` : nothing}
      <div class="warn" role="status">${passesMidnight(this.hass, group.slot) ? t(lang, "holiday_midnight") : ""}</div>
      ${whyNote("why-yaml-holiday", why, Boolean(why))}
      <div class="btns">
        <button class="btn primary" ?disabled=${this._busy || Boolean(why)} aria-disabled=${ariaDisabled(Boolean(why))}
          aria-describedby=${describedBy(Boolean(why), "why-yaml-holiday")} @click=${() => void this._save()}>${t(lang, "save")}</button>
        <button class="btn" @click=${() => this._closeAsk()}>${t(lang, locked ? "close" : "cancel")}</button></div></div>`;
  }

  private _ownDay() {
    const lang = this._lang;
    const slots = this._visible(holidayOwnSlots(this._shown));
    const entityIds = this.entityId ? [this.entityId] : this._devices;
    const form = this._group ? this._form(this._group, entityIds) : nothing;
    return html`<ul class="hlist">${slots.map((s) => this._row(s))}</ul>${form}
      ${!this._group && this.source === null ? html`<button class="btn add" ?disabled=${this._busy || this._readOnly} aria-disabled=${ariaDisabled(this._readOnly)} aria-describedby=${this._noRight} @click=${() => this._add()}>
        <ha-icon icon="mdi:plus"></ha-icon>${t(lang, "w_add")}</button>` : nothing}
      ${slots.length === 0 && !this._group ? html`<p class="muted">${t(lang, "w_none")}</p>` : nothing}`;
  }

  private _summary(setting: Profile["holiday"]): string {
    const lang = this._lang;
    return !setting || setting.off ? t(lang, "holiday_what_none")
      : "copy" in setting ? t(lang, "holiday_what_copy", { day: dayInText(lang, setting.copy) }) : t(lang, "holiday_what_own");
  }

  render() {
    const lang = this._lang;
    const shown = this._shown;
    const choice = holidayChoice(shown);
    const id = `holiday-${this.program.id}`;
    const radio = (value: "copy" | "own", text: string) => html`<label class="opt"><input type="radio" name=${id} data-v=${value} .checked=${choice === value}
      ?disabled=${this._readOnly} aria-describedby=${this._noRight} @change=${() => void this._choose(value)} />${text}</label>`;
    return html`<section class="holiday">
      <button class="head" aria-expanded=${this._open} aria-controls=${id} @click=${() => { this._open = !this._open; }}>
        <span class="grow">${t(lang, "holiday_title")}</span>
        <span class="state">${this._summary(shown.holiday)}</span>
        <ha-icon icon=${this._open ? "mdi:chevron-up" : "mdi:chevron-down"}></ha-icon></button>
      <p class="sr-only" role="status">${this._status}</p>
      ${collapse(this._open, html`
        ${this.source ? html`<p class="muted">${t(lang, "holiday_follows_note", { mode: this.source.name })}</p>` : nothing}
        ${whyNote("why-holiday-ro", this._sectionWhy, Boolean(this._sectionWhy))}
        ${this.source && !this._yaml ? nothing : html`
          <label class="sw"><input type="checkbox" role="switch" .checked=${choice !== "none"} ?disabled=${this._readOnly} aria-describedby=${this._switchNotes}
            @change=${(e: Event) => void this._toggle((e.target as HTMLInputElement).checked)} />
            <span class="track" aria-hidden="true"><span class="knob"></span></span><span class="txt">${t(lang, "holiday_switch")}</span></label>
          ${this.entityId ? html`<p class="muted" id="why-holiday-all">${t(lang, "holiday_switch_all")}</p>` : nothing}
          ${choice !== "none" ? html`<fieldset class="opts"><legend class="sr-only">${t(lang, "holiday_title")}</legend>
          ${radio("copy", t(lang, "holiday_copy"))}
          ${choice === "copy" ? html`<select class="day" aria-label=${t(lang, "holiday_copy").replace(/\s*:$/, "")} ?disabled=${this._readOnly} aria-describedby=${this._noRight}
            @change=${(e: Event) => void this._pickDay(Number((e.target as HTMLSelectElement).value))}>
            ${strings(lang).days.map((d, i) => html`<option value=${i} ?selected=${shown.holiday && "copy" in shown.holiday && shown.holiday.copy === i}>${d}</option>`)}</select>` : nothing}
          ${radio("own", t(lang, "holiday_own"))}
        </fieldset>` : nothing}
        ${choice === "own" || this._yaml ? this._ownDay() : nothing}`}
        ${this._error && !this._yaml ? html`<p class="err" role="alert">${this._error}</p>` : nothing}
      `, id)}
    </section>`;
  }

  static styles = [editorStyles, whyStyles, css`
    :host { display: block; }
    .holiday { border: 1px solid var(--divider-color); border-radius: 12px; padding: 0 12px; margin: 12px 0; }
    .head { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 48px; border: 0; background: none; color: var(--primary-text-color);
      font: inherit; font-weight: 600; text-align: left; cursor: pointer; }
    .head .grow { flex: 1; }
    .head .state { font-weight: 400; font-size: 1rem; color: var(--secondary-text-color); }
    [hidden] { display: none; }
    .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    fieldset.opts { border: 0; margin: 0; padding: 0; min-width: 0; }
    .opts { display: flex; flex-direction: column; gap: 0; }
    .sw { display: flex; align-items: center; gap: 12px; min-height: 48px; cursor: pointer; }
    .sw input { position: absolute; width: 48px; height: 48px; margin: 0; opacity: 0; cursor: pointer; }
    .track { flex: none; position: relative; width: 44px; height: 24px; border-radius: 12px; background: var(--secondary-text-color); transition: background 0.15s; }
    .knob { position: absolute; top: 3px; left: 3px; width: 18px; height: 18px; border-radius: 9px; background: var(--card-background-color, #fff); transition: transform 0.15s; }
    .sw input:checked + .track { background: var(--primary-color); }
    .sw input:checked + .track .knob { transform: translateX(20px); }
    .sw input:focus-visible + .track { outline: 2px solid var(--primary-text-color); outline-offset: 2px; }
    .opt { display: flex; align-items: center; gap: 10px; min-height: 48px; cursor: pointer; }
    .day { min-height: 48px; margin: 0 0 8px 34px; max-width: calc(100% - 34px); }
    .hlist { list-style: none; margin: 8px 0; padding: 0; }
    .hrow { display: flex; align-items: center; gap: 4px; border-top: 1px solid var(--divider-color); }
    .hrow .open { flex: 1; display: flex; align-items: center; gap: 8px; min-height: 48px; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
    .hrow .del { flex: none; width: 48px; height: 48px; border: 0; background: none; color: var(--secondary-text-color); cursor: pointer; }
    .dot { flex: none; width: 14px; height: 14px; border-radius: 7px; box-shadow: 0 0 0 1px var(--divider-color); }
    .warn, .err, .muted { margin: 8px 0; font-size: 1rem; }
    .err { color: var(--wp-danger-text); }
    .muted { color: var(--secondary-text-color); }
    .fhead { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .ftitle { margin: 8px 0 6px; font-size: 0.875rem; font-weight: 600; color: var(--secondary-text-color); }
    .btns { display: flex; flex-wrap: wrap; gap: 8px; margin: 8px 0; }
    .add { margin: 4px 0 12px; }
    .who { display: flex; flex-direction: column; margin: 8px 0; }
    /* what cannot be used looks so; the values stay readable */
    .sw:has(input:disabled), .opt:has(input:disabled) { cursor: default; }
    .sw input:disabled + .track { opacity: 0.4; }
    .opt input:disabled { opacity: 0.5; }
    .hrow .del:disabled, .btn.add:disabled, .day:disabled { opacity: 0.45; cursor: default; }
    .hrow .open:disabled { cursor: default; }
  `];
}

declare global {
  interface HTMLElementTagNameMap {
    "wp-holiday": WpHoliday;
  }
}
