// The conditions of a program or a schedule (#62 T18): one sentence per condition and a button that opens Home Assistant's
// own condition editor (`ha-selector` with `{ condition: {} }`) in our dialog. Apply emits `conditions-change`; Cancel
// (or Escape, or the close button) leaves the list untouched. Never disappears: when the editor cannot be used (not an
// administrator, read-only form, editor not available) the button stays, greyed (aria-disabled, still focusable), with a short reason.

import { LitElement, css, html, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import "./dialog";
import { describeCondition } from "../condition-text";
import { editorStyles, langOf } from "../editors/shared";
import { t } from "../i18n";
import { ensureHaConditionEditor } from "../planner";
import { ariaDisabled, describedBy, whyStyles } from "../reason";
import { callout } from "../styles";
import type { HaCondition, HomeAssistant } from "../types";

@customElement("wp-conditions-field")
export class WpConditionsField extends LitElement {
  @property({ attribute: false }) hass!: HomeAssistant;
  @property({ attribute: false }) conditions: HaCondition[] = [];
  /** Home Assistant lets this user write conditions (`can_edit_conditions` of the snapshot; an administrator). */
  @property({ type: Boolean, attribute: "can-edit" }) canEdit = true;
  /** The whole form is read-only; `reason` says why (shown instead of the administrator reason). */
  @property({ type: Boolean }) disabled = false;
  @property() reason = "";
  /** What the server refused (shown under the field). */
  @property() error = "";
  /** Prefix of the ids inside this field (two fields may live in one page). */
  @property() uid = "cf";

  @state() private _open = false;
  @state() private _draft: HaCondition[] = [];
  /** undefined while unknown, false when Home Assistant's editor cannot be loaded. */
  @state() private _ready: boolean | undefined;

  private get _lang(): string { return langOf(this.hass); }

  connectedCallback(): void {
    super.connectedCallback();
    void this._probe();
  }

  /** Loads the editor in the background so that the button can say at once when it is not available. */
  async _probe(): Promise<void> {
    if (!this.hass) return;
    this._ready = await ensureHaConditionEditor(this.hass);
  }

  /** The reason the button is greyed, or "" when it can be used. */
  private _why(): string {
    if (this.disabled) return this.reason || t(this._lang, "cf_need_admin");
    if (!this.canEdit) return t(this._lang, "cf_need_admin");
    if (this._ready === false) return t(this._lang, "cf_unavailable");
    return "";
  }

  async _edit(): Promise<void> {
    if (this._why() && this._ready !== undefined) return;
    this._ready = await ensureHaConditionEditor(this.hass);
    if (!this._ready || this._why()) return;
    this._draft = structuredClone(this.conditions ?? []);
    this._open = true;
  }

  private _apply(): void {
    this._open = false;
    this.dispatchEvent(new CustomEvent("conditions-change", { detail: this._draft, bubbles: true, composed: true }));
  }

  private _cancel(): void {
    this._open = false;
  }

  private _selected(e: CustomEvent<{ value?: unknown }>): void {
    e.stopPropagation();
    const value = e.detail?.value;
    this._draft = Array.isArray(value) ? (value as HaCondition[]) : [];
  }

  render() {
    const lang = this._lang;
    const list = this.conditions ?? [];
    const why = this._why();
    const whyId = `${this.uid}-why`;
    return html`
      ${list.length
        ? html`<ul class="cf-list">${list.map((c) => html`<li>${describeCondition(c, this.hass, lang)}</li>`)}</ul>`
        : html`<p class="hint cf-none">${t(lang, "cf_none")}</p>`}
      <button class="btn" ?inert=${this._open} aria-disabled=${ariaDisabled(Boolean(why))} aria-describedby=${describedBy(Boolean(why), whyId)}
        @click=${() => void this._edit()}><ha-icon icon="mdi:pencil"></ha-icon>${t(lang, "cf_edit")}</button>
      <p class="why" id=${whyId} role="status">${why}</p>
      ${this.error ? callout("error", "", this.error, { role: "alert" }) : nothing}
      ${this._open ? this._dialog(lang) : nothing}`;
  }

  /** While the dialog is open the button behind it is out of the Tab order, whatever happens to the dialog's own inert marks. */
  private _dialog(lang: string) {
    return html`<wp-dialog open wide heading=${t(lang, "cf_dialog_title")} @closed=${(e: Event) => { e.stopPropagation(); this._cancel(); }}>
      <ha-selector .hass=${this.hass} .selector=${{ condition: {} }} .value=${this._draft} .label=${""} .required=${false}
        @value-changed=${(e: CustomEvent<{ value?: unknown }>) => this._selected(e)}></ha-selector>
      <div slot="footer" class="cf-actions">
        <button class="btn" @click=${() => this._cancel()}>${t(lang, "cancel")}</button>
        <button class="btn primary" @click=${() => this._apply()}>${t(lang, "cf_apply")}</button>
      </div>
    </wp-dialog>`;
  }

  static styles = [editorStyles, whyStyles, css`
    :host { display: block; }
    .cf-list { margin: 0 0 8px; padding-inline-start: 20px; font-size: 0.875rem; }
    .cf-list li { margin: 2px 0; overflow-wrap: anywhere; }
    .why:empty { margin: 0; } /* the live region stays in the page so that its text is read when it appears */
    .cf-none { margin: 0 0 8px; }
    .cf-actions { display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-end; }
    .btn[aria-disabled="true"] { opacity: 0.5; cursor: default; }
  `];
}
