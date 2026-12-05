// Program settings: General / Devices tabs. Works on a copy and only saves on "Save".
// The slots themselves are edited in the schedule screen.

import { LitElement, css, html, nothing, unsafeCSS } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { syncSelectValues } from "../select-value";
import { DraftHistory } from "../draft-history";
import { defaultEntityIcon } from "../icons";
import { mergeProgramSettings } from "../program-settings";
import { roomChoices, roomKey } from "../program-areas";
import { domainOf, typeName } from "../type-names";
import { commonSlotCount, devicesOf, editForDevice, ownSlotCount, removeDeviceFromSlots } from "../device-edits";
import { appliedAction, labelOf } from "../labels";
import { applies } from "../slots";
import { keyed } from "lit/directives/keyed.js";
import "../components/dialog";
import "../components/conditions-field";
import { conditionError } from "../conditions";
import "../components/yaml-edit";
import { yamlEdited, yamlSession } from "../components/yaml-edit";
import type { YamlChange, YamlState } from "../components/yaml-edit";
import { programFromObject, programRemovals, programToObject, removalText, removesSomething } from "../yaml-forms";
import type { Converted, Removals } from "../yaml-forms";
import { refusalText } from "../yaml-refusal";
import { serverRefusal } from "../yaml-server-errors";
import { stable } from "../actions";
import "../components/priority-list";
import "../components/publish-section";
import "../components/anticipation-section";
import { hasThermostat } from "../anticipation";
import { NEW_ID, applyOrder, byRank, placeSaved } from "../priority-groups";
import { confirmAction } from "../components/confirm";
import { allSlots, holidayOwnSlots } from "../holiday";
import { displayName, scrollHintCss, trackScrollHints } from "../components/gestures";
import { errorText, ordinal, slotDeviceError, t } from "../i18n";
import { ensureHaSelector, newId } from "../planner";
import { loadServiceNames, serviceDomains, serviceDescription, serviceLabel, servicesFor } from "../services";
import type { HaCondition, HomeAssistant, PlannerData, Program, ProgramEntity, Slot } from "../types";
import "./shared";
import { editorStyles, langOf } from "./shared";
import { callout, collapse } from "../styles";
import { ariaDisabled, describedBy, whyNote, whyStyles } from "../reason";
import type { K } from "./shared";

const NEW_AREA = "__new_area__"; // the value of the "Another room…" choice: never stored

type Tab = "general" | "entities";
interface EditorSnapshot {
  program: Program;
  origin?: Program;
  isNew: boolean;
  iconCustomized: boolean;
}
type Closable = HTMLElement & { close(): void };

const EMPTY_DAYS = (): Slot[][] => [[], [], [], [], [], [], []];

@customElement("wp-program-editor")
export class WpProgramEditor extends LitElement {
  @property({ attribute: false }) hass!: HomeAssistant;
  @property({ attribute: false }) data!: PlannerData;
  @property({ attribute: false }) program?: Program;
  @property({ type: Boolean }) embedded = false;
  private _origin?: Program;
  private _iconCustomized = false;
  @state() private _applied = false;
  /** Names of the device types ("Volet"), loaded once per set of domains. */
  @state() private _typeNames?: (key: string) => string;
  private _typeNamesKey = "";
  @property({ attribute: false }) defaultTypes: string[] = [];

  @state() private _p!: Program;
  @state() private _isNew = true;
  @state() private _tab: Tab = "general";
  @state() private _error = "";
  /** What the server refused in the program's conditions (shown under that field, not above the buttons). */
  @state() private _conditionsError = "";
  /** Field errors sit beside the field they are about; `_error` is the global one, above the action buttons. */
  @state() private _nameError = "";
  @state() private _entitiesError = "";
  @state() private _saving = false;
  /** Order of the competing group chosen here (ids, "new" for this unsaved program); sent with Save, dropped by Cancel (#60). */
  @state() private _order?: string[];
  /** The competition block, open or closed by the person; undefined = open only as a warning for a new competition. */
  @state() private _compOpen?: boolean;
  @state() private _areaNew = false;
  /** Text of the permanent live region: the warning that a device just added creates a competition. */
  @state() private _compSaid = "";
  @state() private _picker = Boolean(customElements.get("ha-selector"));

  connectedCallback(): void {
    super.connectedCallback();
    this.addEventListener("keydown", this._historyKey);
    if (!this._picker) void ensureHaSelector().then((ok) => (this._picker = ok));
  }
  /** "Edit in YAML" (#132) of the whole program (null: the form). */
  @state() private _yaml: YamlState | null = null;
  /** The draft as the text opened: the text is converted against it, and saved with its revision. */
  private _yamlBase?: Program;
  /** The form holds a taken-over text: what it removes is asked about before the form saves. */
  private _yamlTaken = false;

  /** A typed YAML text would be lost (asked before the screen is left). */
  get yamlDirty(): boolean { return Boolean(this._yaml?.modified); }

  /** Something not saved would be lost: a typed text, a changed form, or the start of a new program. */
  get dirty(): boolean {
    if (this.yamlDirty) return true;
    if (!this._p) return false;
    return this._origin
      ? JSON.stringify(this._p) !== JSON.stringify(this._origin) || this._order !== undefined
      : Boolean(this._p.name || this._p.entities.length);
  }

  private _ready = false;
  private _history = new DraftHistory<EditorSnapshot>();
  private _editingHistory = false;
  private _iconEpoch = 0;

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.removeEventListener("keydown", this._historyKey);
    this._applied = false; // leaving the screen (other program or tab) drops the leftover notice
  }

  private _snapshot(): EditorSnapshot {
    return structuredClone({ program: this._p, origin: this._origin, isNew: this._isNew,
      iconCustomized: this._iconCustomized });
  }

  /** One semantic edit can update several fields without creating partial undo steps. */
  private _edit(change: () => void, group?: string): void {
    if (this._editingHistory) { change(); return; }
    const before = this._snapshot();
    this._editingHistory = true;
    try { change(); } finally { this._editingHistory = false; }
    this._history.record(before, this._snapshot(), group);
    this.requestUpdate();
  }

  private _restore(snapshot: EditorSnapshot): void {
    this._p = snapshot.program;
    this._origin = snapshot.origin;
    this._isNew = snapshot.isNew;
    this._iconCustomized = snapshot.iconCustomized;
    this._error = ""; this._nameError = ""; this._entitiesError = "";
    this._applied = false;
    this._refreshIcon();
  }

  private _undoDraft(): void {
    if (!this._canEdit() || this._saving) return;
    const snapshot = this._history.undo(this._snapshot());
    if (snapshot) this._restore(snapshot);
  }

  private _redoDraft(): void {
    if (!this._canEdit() || this._saving) return;
    const snapshot = this._history.redo(this._snapshot());
    if (snapshot) this._restore(snapshot);
  }

  private _historyKey = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || event.altKey || !(event.ctrlKey || event.metaKey) || !this._p || this._yaml || this._saving || !this._canEdit()) return;
    // Text fields keep the browser's native typing undo, including inputs inside HA selectors.
    if (event.composedPath().some((node) => node instanceof HTMLElement
      && (node.tagName === "INPUT" || node.tagName === "TEXTAREA" || node.isContentEditable))) return;
    const key = event.key.toLowerCase();
    const redo = (key === "z" && event.shiftKey) || key === "y";
    if (!(key === "z" || key === "y")) return;
    event.preventDefault();
    event.stopPropagation();
    if (redo) this._redoDraft(); else this._undoDraft();
  };

  private _refreshIcon(): void {
    const epoch = ++this._iconEpoch;
    const entityId = this._p.entities[0]?.entity_id;
    if (this._iconCustomized || !entityId) return;
    void defaultEntityIcon(this.hass, entityId).then((icon) => {
      if (epoch !== this._iconEpoch || this._iconCustomized || this._p.entities[0]?.entity_id !== entityId) return;
      // Derived metadata is part of the device edit, never a separate history step.
      this._p = { ...this._p, icon };
    });
  }

  private get _lang() { return langOf(this.hass); }
  private _tr(key: K, vars?: Record<string, string>) { return t(this._lang, key, vars); }

  /* ---- initial state ---- */

  willUpdate(): void {
    if (this._ready) return;
    if (!this.hass || !this.data) return;
    this._ready = true;
    this._origin = this.program ? structuredClone(this.program) : undefined;
    if (this.program) {
      this._p = structuredClone(this.program);
      this._isNew = false;
    } else {
      const pid = newId();
      this._p = {
        id: "", revision: 0, name: "", icon: "mdi:calendar-clock", priority: this.data.defaults?.priority ?? 10, enabled: true,
        reapply: this.data.defaults?.reapply ?? true,
        conditions: [], entities: [],
        profiles: [{ id: pid, name: this.data.mode?.selector ? this.data.mode.default ?? this.data.mode.active ?? this._tr("profile_default") : this._tr("profile_default"), days: EMPTY_DAYS() }],
      };
      this._isNew = true;
    }
    this._iconCustomized = Boolean(this.program?.icon && this.program.icon !== this._deviceIcon(this.program.entities[0]?.entity_id));
    this._tab = "general";
  }

  private _deviceIcon(entityId?: string): string {
    const icon: unknown = entityId ? this.hass.states[entityId]?.attributes.icon : undefined;
    return typeof icon === "string" && icon.startsWith("mdi:") ? icon : "mdi:calendar-clock";
  }

  private _setIcon(icon: string | null): void {
    this._edit(() => {
      this._iconCustomized = Boolean(icon);
      this._patch({ icon: icon || this._deviceIcon(this._p.entities[0]?.entity_id) });
    }, "icon");
    this._refreshIcon();
  }

  private _patch(patch: Partial<Program>, group?: string): void {
    this._edit(() => {
      if (patch.entities && !this._iconCustomized) patch = { ...patch, icon: this._deviceIcon(patch.entities[0]?.entity_id) };
      this._p = { ...this._p, ...patch };
      this._error = "";
      if ("name" in patch) this._nameError = "";
      if (patch.entities) this._entitiesError = "";
      this._applied = false;
    }, group);
    if (patch.entities) this._refreshIcon();
  }

  private _canEdit(): boolean {
    return this.data.can_edit && !this.data.read_only;
  }

  /* ---- competition (#60) ---- */

  /** The group this program competes in, with the program as drafted now (unsaved devices count), in the order shown. */
  private _competition(program: Program = this._p): { group: Program[]; isNew: boolean; rank: number; unsaved: string[] } | undefined {
    const draft: Program = { ...program, id: program.id || NEW_ID, name: program.name.trim() || this._tr("new_program") };
    const all = [...this.data.programs.filter((p) => p.id !== draft.id), draft];
    const placed = placeSaved(all, draft, this._origin ? devicesOf(this._origin) : []);
    if (!placed.group.length) return undefined;
    const group = this._order ? applyOrder(placed.group, this._order) : placed.group;
    // rows whose rank was changed here and is not saved yet
    return { group, isNew: placed.renumber, rank: group.findIndex((p) => p.id === draft.id) + 1,
      unsaved: this._order ? group.filter((p, i) => p.id !== placed.group[i]?.id).map((p) => p.id) : [] };
  }

  private _showCompetition(): void {
    this._tab = "general";
    this._compOpen = true;
    void this.updateComplete.then(() => {
      const block = this.renderRoot.querySelector<HTMLElement>("#pe-comp");
      // the whole block must show above the sticky Save bar (its height is the block's scroll-margin-bottom)
      block?.scrollIntoView?.({ block: "nearest" });
      this.renderRoot.querySelector<HTMLElement>("#pe-comp-head")?.focus({ preventScroll: true });
    });
  }

  /** The room of the program: a choice among the Home Assistant rooms and the rooms already used, or a new name. */
  private _areaField() {
    const p = this._p;
    const choices = roomChoices(this.hass, this.data.programs, p.area ?? undefined);
    const current = roomKey(this.hass, p.area);
    const adding = this._areaNew;
    return html`<div class="field"><label for="f-area">${this._tr("pe_area")}</label>
      <select id="f-area" aria-describedby="program-area-help" @change=${(e: Event) => this._pickArea((e.target as HTMLSelectElement).value)}>
        <option value="" ?selected=${!adding && !current}>${this._tr("pe_area_none")}</option>
        ${choices.map((o) => html`<option value=${o.value} ?selected=${!adding && o.key === current}>${o.label}</option>`)}
        <option value=${NEW_AREA} ?selected=${adding}>${this._tr("pe_area_new")}</option>
      </select>
      ${adding ? html`<input id="f-area-new" type="text" aria-label=${this._tr("pe_area_new_name")} .value=${p.area ?? ""}
        @change=${(e: Event) => this._patch({ area: (e.target as HTMLInputElement).value.trim() || null })} />` : nothing}
      <p id="program-area-help" class="hint">${this._tr("pe_area_hint")}</p></div>`;
  }

  private _pickArea(value: string): void {
    this._areaNew = value === NEW_AREA;
    if (this._areaNew) {
      void this.updateComplete.then(() => this.renderRoot.querySelector<HTMLInputElement>("#f-area-new")?.focus());
      return;
    }
    this._patch({ area: value || null });
  }

  private _renderCompetition() {
    const c = this._competition();
    if (!c) return html`<div class="label sec" id="pe-prio-label">${this._tr("pe_priority")}</div>
    <div id="pe-comp" class="comp" role="group" aria-labelledby="pe-prio-label">
      <button id="pe-comp-head" class="link" disabled aria-disabled="true" aria-describedby="pe-comp-none">
        <ha-icon icon="mdi:swap-vertical"></ha-icon><span class="ctitle">${this._tr("pe_priority")}</span></button>
      <p class="hint" id="pe-comp-none">${this._tr("pe_competes_none")}</p>
    </div>`;
    const open = this._compOpen ?? c.isNew;
    const n = c.group.length - 1;
    const title = this._tr(n === 1 ? "pe_competes_one" : "pe_competes", { n: String(n), rank: ordinal(this._lang, c.rank) });
    return html`<div class="label sec" id="pe-prio-label">${this._tr("pe_priority")}</div>
    <div id="pe-comp" class="comp ${c.isNew ? "warn" : ""}" role="group" aria-labelledby="pe-prio-label">
      <button id="pe-comp-head" class="link" aria-expanded=${open} aria-controls="pe-comp-body" @click=${() => (this._compOpen = !open)}>
        <ha-icon icon=${c.isNew ? "mdi:information-outline" : "mdi:swap-vertical"}></ha-icon><span class="ctitle">${title}</span>
        <ha-icon icon=${open ? "mdi:chevron-up" : "mdi:chevron-down"}></ha-icon></button>
      ${collapse(open, html`
        ${c.isNew ? html`<p class="hint">${this._tr("pe_competes_new")}</p>` : nothing}
        <p class="hint">${this._tr("pe_competes_hint")}</p>
        <wp-priority-list .hass=${this.hass} .programs=${c.group} .unsaved=${c.unsaved} .currentId=${this._p.id || NEW_ID} ?disabled=${!this._canEdit() || this._saving}
          @priority-change=${(e: CustomEvent<string[]>) => { e.stopPropagation(); this._order = e.detail; this._applied = false; }}></wp-priority-list>
      `, "pe-comp-body")}
    </div>`;
  }

  /* ---- entities ---- */

  private _setEntity(index: number, patch: Partial<ProgramEntity>): void {
    this._patch({ entities: this._p.entities.map((e, i) => (i === index ? { ...e, ...patch } : e)) });
  }

  private _addEntity(entityId: string): void {
    if (!entityId || this._p.entities.some((e) => e.entity_id === entityId)) return;
    this._pickerKey += 1;
    this._servicesOpen = entityId;
    this._patch({ entities: [...this._p.entities, { entity_id: entityId, default_label: null, label_overrides: {}, allowed_services: [], restrict_services: true }] });
    // the warning may appear on the other tab: a permanent live region tells it
    this._compSaid = this._competition()?.isNew ? this._tr("pe_competes_new") : "";
  }

  /* ---- save / delete ---- */

  /** First problem with the draft, and the field it belongs to (`form` = no single field). */
  private _problem(p: Program = this._p): { field: "name" | "entities" | "form"; message: string } | undefined {
    if (!p.name.trim()) return { field: "name", message: this._tr("err_name") };
    if (!p.entities.length) return { field: "entities", message: this._tr("err_no_entity") };
    const rest = this._validateRest(p);
    return rest ? { field: "form", message: rest } : undefined;
  }

  private _validateRest(p: Program): string {
    const names = p.profiles.map((x) => x.name.trim());
    if (new Set(names).size !== names.length) return this._tr("err_profile_name");
    return "";
  }

  private _payload(program: Program = this._p): Program {
    const p = structuredClone(program);
    const ids = new Set(p.entities.map((e) => e.entity_id));
    p.name = p.name.trim();
    p.entities = p.entities.filter((e) => ids.has(e.entity_id));
    if (this._isNew) delete (p as Partial<Program>).id;
    return p;
  }

  private _errorText(err: unknown): string {
    const e = err as { code?: string; message?: string };
    const message = e?.message ?? String(err);
    if (e?.code === "conflict") return `${this._tr("conflict")} — ${this._tr("modified_elsewhere")}`;
    if (e?.code === "unauthorized") return this._tr("err_unauthorized");
    if (message.includes("random_window_too_short")) return this._tr("random_too_short");
    const device = slotDeviceError(this._lang, message, (eid) => displayName(this.hass, eid));
    if (device) return device;
    if (message.includes("overlapping_slots")) return this._tr("err_overlap_server");
    if (message.includes("duplicate_profile_name")) return this._tr("err_profile_name");
    return errorText(this._lang, err);
  }

  /** Brings the field a refused save is about into view and focuses it. */
  private _showField(field: "name" | "entities"): void {
    if (!this._isNew) this._tab = field === "name" ? "general" : "entities";
    void this.updateComplete.then(() => {
      const target = this.renderRoot?.querySelector<HTMLElement>(field === "name" ? "#f-name" : "#pe-entity-add");
      if (!target) return;
      target.scrollIntoView?.({ block: "center", behavior: globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      target.focus?.();
    });
  }

  private _nameField() {
    const bad = Boolean(this._nameError);
    return html`<div class="field"><label for="f-name">${this._tr("pe_name")}</label>
      <input id="f-name" type="text" maxlength="60" .value=${this._p.name} aria-invalid=${bad ? "true" : "false"}
        aria-describedby=${bad ? "f-name-error" : nothing}
        @input=${(e: Event) => this._patch({ name: (e.target as HTMLInputElement).value }, "name")} />
      ${bad ? html`<p id="f-name-error" class="error field-error" role="alert">${this._nameError}</p>` : nothing}</div>`;
  }

  private async _save(): Promise<void> {
    if (this._yaml) return this._saveYaml();
    if (!this._canEdit() || this._saving) return;
    const problem = this._problem();
    if (problem) {
      this._error = ""; this._nameError = ""; this._entitiesError = "";
      if (problem.field === "name") this._nameError = problem.message;
      else if (problem.field === "entities") this._entitiesError = problem.message;
      else this._error = problem.message;
      if (problem.field !== "form") this._showField(problem.field);
      return;
    }
    this._error = ""; this._conditionsError = "";
    const draft = this._payload();
    if (this._yamlTaken && this._origin) {
      const removed = programRemovals(this._origin, draft);
      if (removesSomething(removed) && !(await this._confirmRemoval(removed))) return;
    }
    this._saving = true;
    try {
      const order = this._order ? this._competition()?.group.map((x) => x.id) : undefined;
      let saved: Program | undefined;
      for (let attempt = 0; attempt < 2; attempt++) {
        const fresh = await this.hass.callWS<PlannerData>({ type: "weekly_planner/get" });
        const live = fresh.programs.find((p) => p.id === draft.id);
        if (this._origin && !live) throw { code: "conflict" };
        let payload = draft;
        if (this._origin && live) {
          try { payload = mergeProgramSettings(this._origin, draft, live); }
          catch { throw { code: "conflict" }; }
          // a removed device leaves every slot list, also those added elsewhere meanwhile (D5)
          for (const eid of devicesOf(this._origin)) {
            if (!payload.entities.some((e) => e.entity_id === eid)) payload = removeDeviceFromSlots(payload, eid);
          }
        }
        try {
          const result = await this.hass.callWS<{ program: Program }>({ type: "weekly_planner/program/save", program: payload, ...(order ? { group_order: order } : {}) });
          saved = result.program;
          break;
        } catch (err) {
          if (attempt || (err as { code?: string }).code !== "conflict") throw err;
        }
      }
      if (saved) this._saved(saved);
      if (!this.embedded) this._close();
    } catch (err) {
      const refused = conditionError(err);
      this._conditionsError = refused;
      this._error = refused ? "" : this._errorText(err);
    } finally {
      this._saving = false;
    }
  }

  private _saved(saved: Program): void {
    this._p = structuredClone(saved);
    this._origin = structuredClone(saved);
    this._order = undefined;
    this._compOpen = undefined;
    this._yamlTaken = false;
    // The "updated on all cards" notice only follows an update of an existing program, never a creation.
    this._applied = !this._isNew;
    this._isNew = false;
    ++this._iconEpoch;
    this._history.clear();
    this.dispatchEvent(new CustomEvent("program-saved", { detail: saved, bubbles: true, composed: true }));
  }

  private _confirmRemoval(removed: Removals): Promise<boolean> {
    return confirmAction(this, removalText(this._lang, removed, (id) => displayName(this.hass, id)), this._tr("save"), this._tr("cancel"));
  }

  /* ---- "Edit in YAML" (#132) ---- */

  /** What changed elsewhere before the text opens joins the draft; a draft that cannot take it keeps its revision. */
  private _catchUp(): void {
    const origin = this._origin;
    const live = origin && this.data.programs.find((x) => x.id === origin.id);
    if (!origin || !live || live.revision <= origin.revision) return;
    try {
      let merged = mergeProgramSettings(origin, this._p, live);
      for (const eid of devicesOf(origin)) {
        if (!this._p.entities.some((e) => e.entity_id === eid)) merged = removeDeviceFromSlots(merged, eid);
      }
      this._p = merged;
      this._origin = structuredClone(live);
      this._history.clear();
    } catch { /* both changed the same thing: the save will say it */ }
  }

  /** The menu: from the form to the text, and back when the text can be taken over (one step to undo, nothing saved). */
  private _toggleYaml(): void {
    if (!this._yaml) {
      this._catchUp();
      this._yamlBase = structuredClone(this._p);
      this._yaml = yamlSession(programToObject(this._p));
    } else {
      const result = this._yamlResult();
      if (!this._yaml.valid || !result?.ok) return;
      this._yaml = null;
      if (result.changed) {
        const value = result.value;
        this._edit(() => {
          if (value.icon !== this._yamlBase?.icon) this._iconCustomized = Boolean(value.icon);
          this._p = value;
        });
        this._yamlTaken = true;
        this._applied = false;
      }
    }
    this._error = ""; this._nameError = ""; this._entitiesError = ""; this._conditionsError = "";
  }

  private _yamlChange(e: CustomEvent<YamlChange>): void {
    e.stopPropagation();
    if (!this._yaml) return;
    const next = yamlEdited(this._yaml, e.detail);
    if (next !== this._yaml) this._error = "";
    this._yaml = next;
  }

  private _yamlResult(): Converted<Program> | null {
    if (!this._yaml || !this._yamlBase) return null;
    return programFromObject(this._yaml.value, { hass: this.hass, labels: this.data.labels, newId, defaults: this.data.defaults,
      canEditConditions: this.data.can_edit_conditions !== false }, this._yamlBase);
  }

  /** The draft is the stored program: nothing of the form waits to be saved. */
  private _draftSaved(): boolean {
    return Boolean(this._origin) && stable(this._p) === stable(this._origin) && !this._order;
  }

  /** Saves the text with the revision seen at the opening: never rebuilt on fresh data, never retried. */
  private async _saveYaml(): Promise<void> {
    const yaml = this._yaml;
    const result = this._yamlResult();
    if (!this._canEdit() || this._saving || !yaml?.valid || !result?.ok) return;
    // nothing changed: no save (a save may run the actions again)
    if (!result.changed && this._draftSaved()) { this._yaml = null; return; }
    const value = result.changed ? result.value : this._yamlBase!;
    const problem = this._problem(value);
    if (problem) { this._error = problem.message; return; }
    if (result.changed && removesSomething(result.removed) && !(await this._confirmRemoval(result.removed))) return;
    if (this._yaml !== yaml) return;
    const payload = this._payload(value);
    const order = this._order ? this._competition(value)?.group.map((x) => x.id) : undefined;
    this._error = "";
    this._saving = true;
    try {
      const res = await this.hass.callWS<{ program: Program }>({ type: "weekly_planner/program/save", program: payload, ...(order ? { group_order: order } : {}) });
      this._yaml = null;
      this._saved(res.program);
      if (!this.embedded) this._close();
    } catch (err) {
      this._error = this._yamlError(err, payload);
    } finally {
      this._saving = false;
    }
  }

  private _yamlError(err: unknown, program: Program): string {
    const { code, message } = (err ?? {}) as { code?: string; message?: string };
    if (code === "conflict" || code === "not_found") return this._tr("yaml_program_changed");
    if (code === "unauthorized") return conditionError(err) || this._tr("err_unauthorized");
    const refusal = message ? serverRefusal(message, { lang: this._lang, program, labels: this.data.labels, name: (id) => displayName(this.hass, id) }) : null;
    return refusal ? refusalText(this._lang, refusal) : conditionError(err) || this._errorText(err);
  }

  private async _askDelete(): Promise<void> {
    if (await confirmAction(this, this._tr("confirm_delete", { name: this._p.name }), this._tr("slot_delete_yes"), this._tr("slot_delete_no"))) await this._delete();
  }

  private async _askDeleteEntity(index: number): Promise<void> {
    const id = this._p.entities[index]?.entity_id;
    if (!id) return;
    // the slots of this device alone go with it (every mode); the shared ones simply stop listing it (D5)
    const own = this._p.entities.length > 1 ? ownSlotCount(this._p, id) : 0;
    const text = own
      ? this._tr("confirm_remove_device_own", { name: displayName(this.hass, id), n: String(own) })
      : this._tr("confirm_delete", { name: displayName(this.hass, id) });
    if (await confirmAction(this, text, this._tr("slot_delete_yes"), this._tr("slot_delete_no"))) {
      const cleaned = removeDeviceFromSlots(this._p, id);
      this._patch({ entities: this._p.entities.filter((_, j) => j !== index), profiles: cleaned.profiles });
    }
  }

  /** Slots (every mode) of a device whose setting it can no longer take (its commands changed). */
  private _incompatible(entityId: string): { profileId: string; slotId: string }[] {
    const out: { profileId: string; slotId: string }[] = [];
    for (const profile of this._p.profiles) {
      for (const slot of allSlots(profile)) {
        const label = labelOf(this.data, slot.label);
        // only slots this change broke: a setting the device could never take (e.g. a temperature on a cover) is left alone
        const before = this._origin?.entities.some((e) => e.entity_id === entityId) ? this._origin : null;
        if (label && applies(slot, entityId) && !appliedAction(this.hass, this._p, entityId, label, slot)
          && (!before || appliedAction(this.hass, before, entityId, label, slot))) {
          out.push({ profileId: profile.id, slotId: slot.id });
        }
      }
    }
    return out;
  }

  /** Those slots stop running for this device (deleted when it was the only one), the other devices keep them. */
  private _dropIncompatible(entityId: string): void {
    const found = this._incompatible(entityId);
    const devices = devicesOf(this._p);
    this._patch({
      profiles: this._p.profiles.map((profile) => {
        // the own day of a day off is a list like the weekdays (the eighth)
        let lists = [...profile.days, holidayOwnSlots(profile)];
        for (const x of found.filter((f) => f.profileId === profile.id)) lists = editForDevice(lists, x.slotId, entityId, null, { devices })?.days ?? lists;
        const holiday = profile.holiday && "day" in profile.holiday && profile.holiday.day ? { ...profile.holiday, day: lists[7] } : profile.holiday;
        return { ...profile, days: lists.slice(0, 7), ...(holiday === undefined ? {} : { holiday }) };
      }),
    });
  }

  private async _delete(): Promise<void> {
    try {
      await this.hass.callWS({ type: "weekly_planner/program/delete", program_id: this._p.id });
      this.dispatchEvent(new CustomEvent("program-deleted", { detail: this._p.id, bubbles: true, composed: true }));
      this._close();
    } catch (err) {
      this._error = this._errorText(err);
    }
  }

  /** Embedded editor: drop the changes not saved yet and show the saved program again. */
  private _revert(): void {
    this._yaml = null;
    this._yamlTaken = false;
    this._error = "";
    if (!this._origin) return;
    this._p = structuredClone(this._origin);
    this._history.clear();
    this._order = undefined;
    this._compOpen = undefined;
    this._error = "";
  }

  private _close(): void {
    this.renderRoot.querySelector<Closable>("#main")?.close();
  }

  /* ---- render: tabs ---- */

  private _renderGeneral() {
    const p = this._p;
    return html`
      ${this._nameField()}
      ${this._areaField()}
      <div class="row">
        <div class="field"><label for="f-icon">${this._tr("pe_icon")}</label>
          ${this._picker
            ? html`<ha-selector id="f-icon" .hass=${this.hass} .selector=${{ icon: {} }} .label=${this._tr("pe_icon")} .required=${false} .value=${p.icon ?? ""}
                @value-changed=${(e: CustomEvent<{ value?: string }>) => this._setIcon(e.detail.value || null)}></ha-selector>`
            : html`<div class="row" style="flex-wrap:nowrap">
                ${p.icon && customElements.get("ha-icon") ? html`<ha-icon .icon=${p.icon}></ha-icon>` : nothing}
                <input id="f-icon" type="text" aria-describedby="icon-name-hint" .value=${p.icon ?? ""}
                  @input=${(e: Event) => this._setIcon((e.target as HTMLInputElement).value.trim() || null)} />
              </div>`}</div>
      </div>
      <p class="hint">${this._tr("pe_icon_hint")}</p>
      ${this._picker ? nothing : html`<p id="icon-name-hint" class="hint">${this._tr("pe_icon_name_hint")}</p>`}
      ${this._renderCompetition()}
      <div class="label sec" id="pe-other-settings">${this._tr("pe_other_settings")}</div>
      <label class="check"><input type="checkbox" .checked=${p.reapply}
        @change=${(e: Event) => this._patch({ reapply: (e.target as HTMLInputElement).checked })} /> ${this._tr("pe_reapply")}</label>
      <p class="hint">${this._tr("pe_reapply_hint")}</p>
      ${hasThermostat(devicesOf(p)) ? html`<wp-anticipation-choice uid="ant-program" inherit="global" .hass=${this.hass} .view=${this.data.anticipation} ?disabled=${!this._canEdit()} .reason=${this._canEdit() ? "" : this._tr("ant_need_manager")}
        .value=${p.anticipation} @anticipation-change=${(e: CustomEvent<Program["anticipation"] | null>) => { e.stopPropagation(); this._patch({ anticipation: e.detail ?? undefined }); }}></wp-anticipation-choice>` : nothing}
      <h3>${this._tr("pe_conditions")}</h3>
      <p class="hint">${this._tr("pe_conditions_hint")}</p>
      <wp-conditions-field uid="cf-program" .hass=${this.hass} .conditions=${p.conditions} .error=${this._conditionsError}
        .canEdit=${this.data.can_edit_conditions !== false} ?disabled=${!this._canEdit()} .reason=${this._canEdit() ? "" : this._tr("ant_need_manager")}
        @conditions-change=${(e: CustomEvent<HaCondition[]>) => { e.stopPropagation(); this._conditionsError = ""; this._patch({ conditions: e.detail }); }}></wp-conditions-field>
    `;
  }

  private _pickerKey = 0;

  updated(): void {
    syncSelectValues(this.renderRoot);
    trackScrollHints(this.renderRoot.querySelector<HTMLElement>(".tabs"));
  }

  private _renderEntities() {
    const p = this._p;
    return html`
      ${p.entities.length === 0 ? html`<p class="muted">${this._tr("pe_no_entity")}</p>` : nothing}
      ${p.entities.map((e, i) => this._renderEntity(e, i))}
      ${keyed(this._pickerKey, html`<wp-entity-picker id="pe-entity-add" aria-describedby=${this._entitiesError ? "pe-entities-error" : nothing} .hass=${this.hass} .value=${""} .label=${this._tr(p.entities.length ? "pe_add_another_entity" : "pe_add_entity")} .placeholder=${this._tr("choose_device")} .required=${!p.entities.length}
        .exclude=${p.entities.map((x) => x.entity_id)}
        @wp-change=${(ev: CustomEvent) => { ev.stopPropagation(); this._addEntity(ev.detail); }}></wp-entity-picker>`)}
      ${this._entitiesError ? html`<p id="pe-entities-error" class="error field-error" role="alert">${this._entitiesError}</p>` : nothing}
    `;
  }

  @state() private _servicesOpen = "";

  /** New devices require an explicit choice; legacy unrestricted devices keep their existing behavior. */
  private _renderServices(e: ProgramEntity, index: number) {
    const choices = new Map(servicesFor(this.hass, e.entity_id).map((s) => [s.id, s]));
    // Retain configured choices even when their target/service disappears, including explicit label targets.
    const configured = [...this.data.labels.map((label) => label.action), ...Object.values(e.label_overrides ?? {})];
    const extra = [...(e.allowed_services ?? []), ...configured.flatMap((action) => action.kind === "service" && action.target_entity_id ? [action.service] : [])];
    for (const id of extra) if (!choices.has(id)) {
      const [domain, service] = id.split(".");
      choices.set(id, { id, domain, service, label: serviceLabel(this.hass, id) });
    }
    const all = [...choices.values()].sort((a, b) => a.label.localeCompare(b.label));
    if (!all.length) return html`<p class="hint">${this._tr("pe_no_services")}</p>`;
    const allowed = e.allowed_services ?? [];
    const unrestricted = !e.restrict_services && !allowed.length;
    const on = (id: string) => unrestricted || allowed.includes(id);
    const count = all.filter((s) => on(s.id)).length;
    const open = this._isNew || this._servicesOpen === e.entity_id;
    const toggle = (id: string, checked: boolean) => {
      const next = new Set(unrestricted ? all.map((s) => s.id) : allowed);
      if (checked) next.add(id); else next.delete(id);
      this._setEntity(index, { allowed_services: [...next], restrict_services: true });
    };
    return html`
      ${this._isNew ? html`<h3>${this._tr("pe_services")} · ${count}/${all.length}</h3>` : html`
        <button class="link" aria-expanded=${open} @click=${() => (this._servicesOpen = open ? "" : e.entity_id)}>
          <ha-icon icon=${open ? "mdi:chevron-up" : "mdi:chevron-down"}></ha-icon>${this._tr("pe_services")} · ${count === all.length ? this._tr("pe_services_all") : `${count}/${all.length}`}</button>`}
      ${count === 0 && e.restrict_services ? html`<p class="hint" role="status">${this._tr("pe_zero_services")}</p>` : nothing}
      ${collapse(open, html`<p class="hint">${this._tr("pe_choose_services")}</p><div class="svc">${all.map((s) => {
        const description = serviceDescription(this.hass, s.id);
        const nameId = `svc-name-${index}-${s.id}`;
        const descId = `svc-description-${index}-${s.id}`;
        return html`<label class="check svc-choice"><input type="checkbox" .checked=${on(s.id)}
          aria-labelledby=${nameId} aria-describedby=${description ? descId : nothing}
          @change=${(ev: Event) => toggle(s.id, (ev.target as HTMLInputElement).checked)} />
          <span class="svc-copy" title=${description || nothing}><span id=${nameId}>${s.label}</span>
            ${description ? html`<span id=${descId} class="sr-only">${description}</span>` : nothing}
          </span></label>`;
      })}</div>`)}`;
  }

  /** The device type in the user's language ("Volet" for cover), or "" when Home Assistant does not know it. */
  private _typeName(entityId: string): string {
    return typeName(this.hass, this._typeNames, domainOf(entityId));
  }

  /** The Home Assistant device the entity belongs to ("Volet salle de bain"), "" when it has none. */
  private _deviceName(entityId: string): string {
    const deviceId = this.hass.entities?.[entityId]?.device_id;
    const device = deviceId ? this.hass.devices?.[deviceId] : undefined;
    return device?.name_by_user || device?.name || "";
  }

  private _loadTypeNames(): void {
    const domains = [...new Set(this._p.entities.map((e) => domainOf(e.entity_id)))].sort();
    const key = domains.join(",");
    if (!this.hass.loadBackendTranslation || !domains.length || key === this._typeNamesKey) return;
    this._typeNamesKey = key;
    void this.hass.loadBackendTranslation("title", domains).then((localize) => {
      if (key === this._typeNamesKey) this._typeNames = localize;
    }).catch(() => { if (key === this._typeNamesKey) this._typeNamesKey = ""; });
  }

  private _renderEntity(e: ProgramEntity, index: number) {
    this._loadTypeNames();
    const type = this._typeName(e.entity_id);
    const entityName = displayName(this.hass, e.entity_id);
    const device = this._deviceName(e.entity_id);
    const title = device || entityName;
    void loadServiceNames(this.hass, serviceDomains(this.hass, e.entity_id)).then((ok) => ok && this.requestUpdate());
    const otherPrograms = this.data.programs
      .filter((program) => program.id !== this._p.id && program.entities.some((entity) => entity.entity_id === e.entity_id))
      .sort((a, b) => byRank(a, b) || a.name.localeCompare(b.name))
      .map((program) => program.name);
    return html`
      <div class="card">
        <div class="row" style="flex-wrap:nowrap">
          <div class="grow"><strong>${title}</strong>${type ? html` <span class="muted">(${type})</span>` : nothing}
            ${device && device !== entityName ? html`<div class="muted small">${entityName}</div>` : nothing}
            ${this.hass.states[e.entity_id] ? nothing : html`<div class="muted small">${this._tr("pe_unknown_entity")}</div>`}</div>
          <button class="ibtn" aria-label=${`${this._tr("delete")} ${displayName(this.hass, e.entity_id)}`}
            @click=${() => void this._askDeleteEntity(index)}><ha-icon icon="mdi:delete"></ha-icon></button>
        </div>
        ${otherPrograms.length ? html`<p class="hint">${this._tr("pe_other_programs", { programs: otherPrograms.join(", ") })}
          <button class="link" @click=${() => this._showCompetition()}>${this._tr("pe_see_priority")}</button></p>` : nothing}
        ${this._renderInherit(e)}
        ${this._renderServices(e, index)}
        ${this._renderIncompatible(e)}
        <wp-publish .hass=${this.hass} .data=${this.data} .entityId=${e.entity_id} ?unsaved=${this._isNew || !this._origin?.entities.some((x) => x.entity_id === e.entity_id)}></wp-publish>
      </div>`;
  }

  /** A device just added follows the slots shared by every device (those without list), never the others' own. */
  private _renderInherit(e: ProgramEntity) {
    const origin = this._origin;
    if (!origin || origin.entities.some((x) => x.entity_id === e.entity_id) || this._p.entities.length < 2) return nothing;
    const n = commonSlotCount(this._p);
    return n ? html`<p class="hint" role="status">${this._tr("pe_inherits", { n: String(n) })}</p>` : nothing;
  }

  /** Commands of a device changed: its slots whose setting it can no longer take can be taken off it. */
  private _renderIncompatible(e: ProgramEntity) {
    const before = this._origin?.entities.find((x) => x.entity_id === e.entity_id);
    if (!before || (JSON.stringify(before.allowed_services ?? []) === JSON.stringify(e.allowed_services ?? []) && Boolean(before.restrict_services) === Boolean(e.restrict_services))) return nothing;
    const n = this._incompatible(e.entity_id).length;
    if (!n) return nothing;
    return html`<div class="notice" role="status"><p class="hint">${this._tr("pe_incompatible", { n: String(n) })}</p>
      <button class="btn" ?disabled=${!this._canEdit()} @click=${() => this._dropIncompatible(e.entity_id)}>
        <ha-icon icon="mdi:link-off"></ha-icon>${this._tr("pe_incompatible_remove")}</button></div>`;
  }

  private _tabKey(event: KeyboardEvent, tabs: [Tab, K][]): void {
    const index = tabs.findIndex(([id]) => id === this._tab);
    const next = event.key === "ArrowRight" ? (index + 1) % tabs.length
      : event.key === "ArrowLeft" ? (index + tabs.length - 1) % tabs.length
      : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault();
    this._tab = tabs[next][0];
    void this.updateComplete.then(() => this.renderRoot.querySelector<HTMLElement>(`#pe-tab-${this._tab}`)?.focus());
  }

  render() {
    if (!this._p) return nothing;
    const tabs: [Tab, K][] = [["general", "tab_general"], ["entities", "tab_entities"]];
    const editable = this._canEdit();
    const yaml = this._yaml;
    const result = yaml?.valid ? this._yamlResult() : null;
    const refused = result && !result.ok ? refusalText(this._lang, result.error) : "";
    const blocked = yaml && (!yaml.valid || refused) ? this._tr("yaml_fix") : "";
    const noUndo = !this._history.canUndo || Boolean(yaml);
    const noRedo = !this._history.canRedo || Boolean(yaml);
    const content = html`
      <span class="sr" role="status" aria-live="polite">${this._compSaid}</span>
      <div class="top"><wp-yaml-menu class="pmenu" .hass=${this.hass} .yaml=${Boolean(yaml)} .blocked=${blocked} .context=${this._p.name || this._tr("new_program")}
        @yaml-toggle=${(e: Event) => { e.stopPropagation(); this._toggleYaml(); }}></wp-yaml-menu>
      <fieldset ?disabled=${!editable || this._saving}>
        <div class="history" role="group" aria-label=${this._tr("pe_history")}>
          <button class="btn" aria-label=${this._tr("pe_undo")} title=${this._tr("pe_undo")} ?disabled=${noUndo} aria-disabled=${ariaDisabled(noUndo)} aria-describedby=${describedBy(noUndo, editable ? "why-history" : "why-readonly")} @click=${() => this._undoDraft()}>
            <ha-icon icon="mdi:undo"></ha-icon>${this._isNew ? nothing : this._tr("pe_undo")}</button>
          <button class="btn" aria-label=${this._tr("pe_redo")} title=${this._tr("pe_redo")} ?disabled=${noRedo} aria-disabled=${ariaDisabled(noRedo)} aria-describedby=${describedBy(noRedo, editable ? "why-history" : "why-readonly")} @click=${() => this._redoDraft()}>
            <ha-icon icon="mdi:redo"></ha-icon>${this._isNew ? nothing : this._tr("pe_redo")}</button>
        </div>
        ${editable ? whyNote("why-history", this._tr(yaml ? "yaml_history" : !this._history.canUndo && !this._history.canRedo ? "pe_nothing_both" : this._history.canUndo ? "pe_nothing_redo" : "pe_nothing_undo"), noUndo || noRedo) : nothing}
        ${yaml ? nothing : this._isNew ? html`<p class="hint">${this._tr("pe_create_hint")}</p>
          ${this._nameField()}
          <h3>${this._tr("tab_entities")}</h3>${this._renderEntities()}${this._renderCompetition()}` : html`
        <div class="tabs" role="tablist" aria-label=${this._tr("tab_scroll")}>
          ${tabs.map(([id, label]) => html`<button id=${`pe-tab-${id}`} role="tab" aria-controls="pe-panel" tabindex=${this._tab === id ? 0 : -1} aria-selected=${this._tab === id} class="tab ${this._tab === id ? "on" : ""}"
            @keydown=${(event: KeyboardEvent) => this._tabKey(event, tabs)} @click=${() => (this._tab = id)}>${this._tr(label)}</button>`)}
        </div>
        <div id="pe-panel" role="tabpanel" aria-labelledby=${`pe-tab-${this._tab}`}>
          ${this._tab === "general" ? this._renderGeneral() : this._renderEntities()}
        </div>`}
      </fieldset></div>
      ${yaml ? html`<wp-yaml-editor .hass=${this.hass} .state=${yaml} .readOnly=${!editable} .label=${this._p.name || this._tr("new_program")}
        @yaml-change=${(e: CustomEvent<YamlChange>) => this._yamlChange(e)}></wp-yaml-editor>` : nothing}`;
    const globalError = this._error && !yaml ? callout("error", "", this._error, { role: "alert" }) : nothing;
    const changed = Boolean(this._origin) && (JSON.stringify(this._p) !== JSON.stringify(this._origin) || this._order !== undefined);
    const cantCancel = this._saving || (!yaml && (this._isNew || !changed));
    const noSave = !editable || this._saving || Boolean(blocked);
    // a program's text is long: what refuses it is said just above the buttons (outside their sticky bar), politely while
    // typing; a refused save is an alert. The one reason of a reader is said there too.
    const readOnlyWhy = this.data.read_only ? this._tr("read_only") : this._tr("ant_need_manager");
    const notes = html`
      ${yaml ? html`<div class="yaml-error" aria-live="polite">${refused ? callout("error", "", refused) : nothing}</div>` : nothing}
      ${yaml && this._error ? html`<div class="yaml-error">${callout("error", "", this._error, { role: "alert" })}</div>` : nothing}
      ${whyNote("why-yaml-program", blocked, editable && Boolean(blocked))}
      ${whyNote("why-readonly", readOnlyWhy, !editable)}`;
    const primaryActions = html`
      <button class="btn primary" ?disabled=${noSave} aria-disabled=${ariaDisabled(noSave)} aria-describedby=${describedBy(!editable || Boolean(blocked), editable ? "why-yaml-program" : "why-readonly")} @click=${() => void this._save()}>
        ${this._tr(this._isNew ? "pe_create" : "save")}</button>
      ${!this.embedded ? html`<button class="btn" @click=${() => this._close()}>${this._tr("pe_close_nosave")}</button>`
        : html`<button class="btn" ?disabled=${cantCancel} aria-disabled=${ariaDisabled(cantCancel)} aria-describedby=${describedBy(cantCancel && !this._saving, !editable ? "why-readonly" : this._history.canUndo ? "why-cancel" : "why-history")} @click=${() => this._revert()}>${this._tr(yaml && !editable ? "close" : "pe_discard")}</button>
          ${whyNote("why-cancel", this._tr("pe_no_changes"), editable && cantCancel && !this._saving && this._history.canUndo)}`}`;
    const secondaryActions = html`
      <button class="btn danger" ?disabled=${this._isNew || !editable || this._saving} aria-disabled=${ariaDisabled(this._isNew || !editable || this._saving)}
        aria-describedby=${describedBy(this._isNew || !editable, this._isNew ? "why-delete" : "why-readonly")}
        @click=${() => void this._askDelete()}><ha-icon icon="mdi:delete"></ha-icon>${this._tr("delete_schedule")}</button>
      ${whyNote("why-delete", this._tr("pe_save_first"), this._isNew)}`;
    const unapplied = this.dirty;
    if (this.embedded) return html`<section class="embedded">${content}
      ${unapplied && !this._isNew ? html`<p role="status" class="hint">${this._tr("pe_unapplied")}</p>` : nothing}
      ${this._isNew || !editable ? nothing : html`<p class="hint">${this._tr("pe_shared_save_hint")}</p>`}
      ${globalError}
      ${notes}
      <div class="actions apply-bar">${primaryActions}</div><div class="actions secondary-actions">${secondaryActions}</div>
      ${this._applied ? html`<p role="status" class="hint">${this._tr("ce_program_applied")}</p>` : nothing}
    </section>`;
    return html`<wp-dialog id="main" open wide heading=${this._isNew ? this._tr("new_program") : this._p.name || this._tr("title")}>
      ${content}${globalError}${notes}<div slot="footer" class="actions">${primaryActions}${secondaryActions}</div>
    </wp-dialog>`;
  }

  static styles = [
    editorStyles,
    whyStyles,
    css`
      .actions .why, .actions .yaml-error { flex-basis: 100%; margin: 0; }
      .actions .danger ~ .why { text-align: end; }
      :host { display: block; }
      fieldset { border: 0; margin: 0; padding: 0; min-width: 0; }
      .history { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; padding-inline-end: 56px; }
      /* the menu sits at the end of the undo row, outside the fieldset: a read-only screen still shows its text */
      .top { position: relative; }
      .pmenu { position: absolute; inset-inline-end: 0; top: 0; z-index: 3; }
      .history .btn { font-size: 0.875rem; }
      .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; }
      .apply-bar { position: sticky; bottom: 0; z-index: 2; background: var(--card-background-color, #fff); padding: 8px 0; border-top: 1px solid var(--divider-color); }
      .embedded { padding-bottom: 72px; } /* room for the sticky bar (48 px button + 2 x 8 px padding + border) so it never covers text */
      .apply-bar .primary { flex: 1; }
      .mode-associations { margin: 8px 0 12px; }
      .mode-associations summary { min-height: 44px; display: list-item; align-content: center; cursor: pointer; color: var(--wp-primary-text); }
      .actions .danger { margin-left: auto; }
      h3 { margin: 16px 0 4px; font-size: 0.9375rem; font-weight: 500; }
      .sec { margin: 16px 0 4px; } /* a bold white label above a block that is not a form field */
      .small { font-size: 0.875rem; }
      .svc-choice { align-items: flex-start; padding: 8px 0; }
      .svc-choice input { margin-top: 2px; }
      .svc-copy { display: flex; flex-direction: column; min-width: 0; overflow-wrap: anywhere; }
      .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
      .tabs { display: flex; gap: 4px; border-bottom: 1px solid var(--divider-color); margin-bottom: 8px; overflow-x: auto; }
      .tab {
        min-height: 48px; padding: 0 16px; border: none; background: none; color: var(--secondary-text-color);
        border-bottom: 3px solid transparent; cursor: pointer; white-space: nowrap;
      }
      .tab.on { color: var(--wp-primary-text); border-bottom-color: var(--wp-primary-text); font-weight: 600; }
      ${unsafeCSS(scrollHintCss)}
      .link {
        display: inline-flex; align-items: center; gap: 4px; min-height: 48px; padding: 0; border: none; background: none;
        color: var(--wp-primary-text); font: inherit; font-size: 0.875rem; cursor: pointer; --mdc-icon-size: 20px;
      }
      .comp { margin: 8px 0 12px; scroll-margin-bottom: 72px; } /* the height of the sticky Save bar */
      .comp .link { width: 100%; justify-content: flex-start; text-align: left; }
      .comp .ctitle { flex: 1; min-width: 0; }
      .comp .link:disabled { opacity: .5; cursor: default; }
      .comp .link:focus-visible { outline: 2px solid var(--wp-primary-text); outline-offset: 2px; border-radius: 8px; }
      .comp.warn { padding: 4px 8px; border-radius: 12px; border: 1px solid var(--divider-color); background: var(--secondary-background-color); }
      .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
      .svc { display: flex; flex-direction: column; padding-left: 8px; }
      @media (max-width: 480px) { .btn { padding: 0 12px; } }
    `,
  ];
}
