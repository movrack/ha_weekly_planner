// Reusable editing pieces: styles and entity picker.

import { LitElement, css, html, nothing } from "lit";
import { customElement, property } from "lit/decorators.js";
import { t } from "../i18n";
import { calloutStyles, collapse } from "../styles";
import { entityDomain, friendlyName } from "../planner";
import type { HassEntity, HomeAssistant } from "../types";

export type K = Parameters<typeof t>[1];

export const langOf = (hass?: HomeAssistant): string => hass?.locale?.language ?? hass?.language ?? "en";

/** The "Advanced options" fold: a button (chevron, aria-expanded) and its body, closed unless `open`. */
export function foldSection(lang: string, open: boolean, toggle: () => void, body: unknown) {
  return html`<button class="row opts" aria-expanded=${open} @click=${toggle}>
      <ha-icon icon=${open ? "mdi:chevron-up" : "mdi:chevron-down"}></ha-icon>
      <span class="txt">${t(lang, "advanced_options")}</span></button>
    ${collapse(open, html`<div class="opts-body">${body}</div>`)}`;
}

export const editorStyles = css`
  ${calloutStyles}
  .row.opts { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 48px; margin: 0 0 8px; padding: 0 12px; border-radius: 12px;
    border: 1px solid var(--wp-field-border); background: none; color: var(--primary-text-color); font: inherit; font-size: 0.9375rem; cursor: pointer; text-align: left; }
  .row.opts .txt { flex: 1; }
  .opts-body { margin: 0 0 12px; padding: 8px 0 0 12px; border-left: 3px solid var(--divider-color); }
  :host { display: block; color: var(--primary-text-color); font-size: 0.875rem; }
  * { box-sizing: border-box; }
  .field { display: flex; flex-direction: column; gap: 4px; margin: 16px 0 0; min-width: 0; }
  /* one size for every form label and help text (owner, 2026-11-14): 14 px. A label is told from its help text by weight and
     colour (600, primary text) against (400, secondary text), and by its place: 4 px above its field, the help 4 px below it. */
  .field > label, .label, fieldset.group > legend { font-size: 0.875rem; font-weight: 600; line-height: 1.3; color: var(--primary-text-color); }
  fieldset.group { border: 0; margin: 16px 0 0; padding: 0; min-width: 0; }
  fieldset.group > legend { padding: 0; margin-bottom: 4px; }
  .field > .hint { margin: 0; }
  .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .row > .field { flex: 1 1 140px; }
  input[type="text"], input[type="number"], input[type="time"], input[type="date"], input:not([type]),
  select, textarea {
    width: 100%; min-height: 48px; padding: 8px 10px; font: inherit; color: var(--primary-text-color);
    background: var(--card-background-color, #fff); border: 1px solid var(--wp-field-border);
    border-radius: 8px;
  }
  textarea { min-height: 72px; font-family: monospace; }
  input[type="color"] { width: 56px; height: 48px; padding: 2px; border: 1px solid var(--wp-field-border);
    border-radius: 8px; background: none; }
  input[type="checkbox"], input[type="radio"] { width: 20px; height: 20px; min-width: 20px; flex: none; margin: 0; accent-color: var(--primary-color); }
  /* a radio drawn with the field border colour, so that an unselected one stays visible on a dark surface (WCAG 1.4.11) */
  input[type="radio"] { appearance: none; -webkit-appearance: none; width: 24px; height: 24px; min-width: 24px; border: 2px solid var(--wp-field-border); border-radius: 50%; background: none; }
  input[type="radio"]:checked { border-color: var(--wp-primary-text); background: radial-gradient(circle, var(--wp-primary-text) 0 45%, transparent 50%); }
  input[type="radio"]:focus-visible, input[type="checkbox"]:focus-visible, ha-switch:focus-within { outline: 2px solid var(--wp-primary-text); outline-offset: 2px; }
  label.check { display: flex; align-items: center; gap: 10px; min-height: 48px; cursor: pointer; }
  button { font: inherit; }
  .btn {
    display: inline-flex; align-items: center; justify-content: center; gap: 4px; --mdc-icon-size: 20px;
    min-height: 48px; padding: 0 16px; border-radius: 24px; border: 1px solid var(--divider-color);
    background: none; color: var(--primary-text-color); cursor: pointer;
  }
  .btn:hover:not(:disabled) { background: var(--secondary-background-color); }
  .btn.primary { background: var(--wp-primary-fill); border-color: var(--wp-primary-fill); color: #fff; }
  .btn.danger { color: var(--wp-danger-text); border-color: var(--wp-danger-text); }
  .btn:disabled { opacity: 0.45; cursor: default; }
  .ibtn {
    min-width: 48px; min-height: 48px; border-radius: 24px; border: none; background: none; --mdc-icon-size: 20px;
    color: inherit; cursor: pointer; font-size: 1rem; display: inline-flex; align-items: center; justify-content: center;
  }
  .ibtn:hover:not(:disabled) { background: var(--secondary-background-color); }
  .ibtn:disabled { opacity: 0.35; cursor: default; }
  .error { color: var(--wp-danger-text);
    font-size: 1rem; font-weight: 500; margin: 8px 0; }
  .field-error { margin: 2px 0 4px; }
  input[aria-invalid="true"] { border-color: var(--wp-danger-text); border-width: 2px; }
  .hint { display: flex; align-items: center; gap: 4px; --mdc-icon-size: 16px; color: var(--secondary-text-color); font-size: 0.875rem; margin: 4px 0; }
  .card {
    border: 1px solid var(--divider-color); border-radius: 12px; padding: 8px 12px; margin: 8px 0;
  }
  .dot { display: inline-block; width: 12px; height: 12px; border-radius: 6px; flex: none; }
  .muted { color: var(--secondary-text-color); }
  .grow { flex: 1; min-width: 0; }
`;

function fire(el: HTMLElement, name: string, detail?: unknown): void {
  el.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true }));
}

/* ------------------------------------------------------------------ entity picker */

@customElement("wp-entity-picker")
export class WpEntityPicker extends LitElement {
  @property({ attribute: false }) hass!: HomeAssistant;
  @property() value = "";
  @property() label = "";
  @property() placeholder = "";
  @property({ type: Boolean }) disabled = false;
  @property({ type: Boolean }) required = false;
  @property({ attribute: false }) domains: string[] = [];
  @property({ attribute: false }) exclude: string[] = [];
  @property({ attribute: false }) filter?: (entityId: string) => boolean;
  private _listId = `wp-list-${Math.random().toString(16).slice(2, 8)}`;

  private _ids(): string[] {
    return Object.keys(this.hass?.states ?? {})
      .filter((id) => !this.domains.length || this.domains.includes(entityDomain(id)))
      .filter((id) => !this.exclude.includes(id))
      .filter((id) => !this.filter || this.filter(id))
      .sort();
  }

  private _emit(value: string): void {
    fire(this, "wp-change", value);
  }

  render() {
    if (customElements.get("ha-entity-picker")) {
      const filter = this.filter;
      return html`<ha-entity-picker
        .hass=${this.hass} .value=${this.value} .label=${this.label} .placeholder=${this.placeholder || undefined} .disabled=${this.disabled} .required=${this.required}
        .includeDomains=${this.domains.length ? this.domains : undefined}
        .excludeEntities=${this.exclude}
        .entityFilter=${filter ? (e: HassEntity) => filter(e.entity_id) : undefined}
        @value-changed=${(ev: CustomEvent) => {
          ev.stopPropagation();
          this._emit(ev.detail.value ?? "");
        }}></ha-entity-picker>`;
    }
    const ids = this._ids().slice(0, 600);
    return html`
      <div class="field">
        ${this.label ? html`<label>${this.label}</label>` : nothing}
        <input type="text" ?disabled=${this.disabled} ?required=${this.required} list=${this._listId} .value=${this.value} autocomplete="off"
          aria-label=${this.label || "entity"} placeholder=${this.placeholder || "domain.entity"}
          @change=${(ev: Event) => {
            const v = (ev.target as HTMLInputElement).value.trim();
            if (v === "" || this.hass.states[v]) this._emit(v);
          }}
          @input=${(ev: Event) => {
            const v = (ev.target as HTMLInputElement).value.trim();
            if (this.hass.states[v] && v !== this.value) this._emit(v);
          }} />
        <datalist id=${this._listId}>
          ${ids.map((id) => html`<option value=${id}>${friendlyName(this.hass, id)}</option>`)}
        </datalist>
      </div>`;
  }

  /* The placeholder of the HA picker is drawn in --secondary-text-color (4.35:1 on the dark picker surface): HA's own secondary text token is 7.5:1 there. */
  static styles = [editorStyles, css`:host { display: block; width: 100%; min-width: 0; contain: inline-size; --wp-picker-secondary: var(--ha-color-text-secondary, var(--secondary-text-color)); }
    ha-entity-picker { display: block; --secondary-text-color: var(--wp-picker-secondary); }`];
}
