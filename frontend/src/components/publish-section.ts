// "Home Assistant schedule" block of one device (#95): publish the device's plan as a schedule that other integrations
// can read, and optionally include the rest of the time. Settings are global per device (not part of a program draft):
// each change is saved at once with `weekly_planner/published_schedules/save`; the server writes the schedule.

import { LitElement, css, html, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { errorText, t } from "../i18n";
import { nextSettings, publishView } from "../publish";
import type { PublishSettings } from "../publish";
import { ariaDisabled, whyNote, whyStyles } from "../reason";
import { editorStyles, langOf } from "../editors/shared";
import type { HomeAssistant, PlannerData } from "../types";

@customElement("wp-publish")
export class WpPublish extends LitElement {
  @property({ attribute: false }) hass!: HomeAssistant;
  @property({ attribute: false }) data!: PlannerData;
  @property({ attribute: false }) entityId!: string;
  /** The program is not saved yet: its devices are not known to the server. */
  @property({ type: Boolean }) unsaved = false;
  @state() private _error = "";
  @state() private _busy = false;
  @state() private _status = "";
  /** What was just saved, until the live data (subscription) says the same. `null`: removed. */
  @state() private _local: PublishSettings | null | undefined;
  private _statusTimer?: ReturnType<typeof setTimeout>;

  private get _lang(): string { return langOf(this.hass); }

  private get _saved(): PublishSettings | null | undefined {
    return this._local !== undefined ? this._local : this.data.published_schedules?.[this.entityId];
  }

  willUpdate(changed: Map<string, unknown>): void {
    if (changed.has("data") && this._local !== undefined && JSON.stringify(this.data.published_schedules?.[this.entityId] ?? null) === JSON.stringify(this._local)) this._local = undefined;
  }

  /** Saves the device's settings; after a refusal the controls show the saved state again. */
  async _save(settings: PublishSettings | null): Promise<void> {
    if (this._busy) return;
    this._busy = true;
    try {
      const res = await this.hass.callWS<{ published_schedules?: Record<string, PublishSettings> }>({
        type: "weekly_planner/published_schedules/save", entity_id: this.entityId, settings,
      });
      this._local = res?.published_schedules ? (res.published_schedules[this.entityId] ?? null) : settings;
      this._error = "";
      this._status = t(this._lang, "pub_saved");
      clearTimeout(this._statusTimer);
      this._statusTimer = setTimeout(() => { this._status = ""; }, 3000);
    } catch (err) {
      this._error = errorText(this._lang, err);
    } finally {
      this._busy = false;
    }
  }

  render() {
    if (!this.data || !this.entityId) return nothing;
    const lang = this._lang;
    const v = publishView(this.data, this.entityId, this._saved, this.hass.states, this.unsaved);
    const locked = v.lock !== null;
    const off = locked || this._busy;
    const why = v.lock === "admin" ? "pub_why_admin" : v.lock === "unsaved" ? "pe_save_first" : "read_only";
    const uid = this.entityId.replace(/\W/g, "-");
    return html`
      <div class="pub">
        <h3>${t(lang, "pub_title")}</h3>
        <label class="sw"><input type="checkbox" role="switch" .checked=${v.published} ?disabled=${off}
          aria-disabled=${ariaDisabled(off)} aria-describedby=${locked ? `pub-why-${uid}` : `pub-help-${uid}`}
          @change=${(e: Event) => void this._save(nextSettings((e.target as HTMLInputElement).checked, v.includeRest))} />
          <span class="track" aria-hidden="true"><span class="knob"></span></span><span class="txt">${t(lang, "pub_switch")}</span></label>
        <p class="hint" id=${`pub-help-${uid}`}>${t(lang, "pub_help")}</p>
        ${whyNote(`pub-why-${uid}`, t(lang, why), locked)}
        ${v.published ? html`
          <label class="sw"><input type="checkbox" role="switch" .checked=${v.includeRest} ?disabled=${off}
            aria-disabled=${ariaDisabled(off)} aria-describedby=${`pub-rest-${uid}`}
            @change=${(e: Event) => void this._save(nextSettings(true, (e.target as HTMLInputElement).checked))} />
            <span class="track" aria-hidden="true"><span class="knob"></span></span><span class="txt">${t(lang, "pub_rest")}</span></label>
          <p class="hint" id=${`pub-rest-${uid}`}>${t(lang, "pub_rest_help")}</p>
          <p class="hint">${t(lang, "pub_limit")}</p>` : nothing}
        ${v.entityId ? html`<p class="state" role="status">
          ${v.state === "visible" ? html`<ha-icon icon="mdi:calendar-check"></ha-icon>${t(lang, "pub_state_visible")}`
            : html`<ha-icon icon="mdi:calendar-sync"></ha-icon>${t(lang, v.state === "waiting" ? "pub_state_waiting" : "pub_state_removing")}`}
          </p>
        <details class="tech"><summary>${t(lang, "pub_details")}</summary><p class="hint"><code>${t(lang, "pub_id", { id: v.entityId })}</code>${v.revision !== null ? ` · ${t(lang, "pub_revision", { n: String(v.revision) })}` : ""}</p></details>` : nothing}
        ${this._error ? html`<p class="error" role="alert">${this._error}</p>` : nothing}
        <p class="sr-only" role="status" aria-live="polite">${this._status}</p>
      </div>`;
  }

  static styles = [editorStyles, whyStyles, css`
    :host { display: block; }
    .pub { margin: 12px 0; }
    h3 { margin: 16px 0 4px; font-size: 0.9375rem; font-weight: 500; }
    .sw { display: flex; align-items: center; gap: 12px; min-height: 48px; cursor: pointer; position: relative; }
    .sw input { position: absolute; width: 48px; height: 48px; margin: 0; opacity: 0; cursor: pointer; }
    .sw input:disabled { cursor: not-allowed; }
    .sw input:disabled + .track { opacity: 0.5; }
    .track { flex: none; position: relative; width: 44px; height: 24px; border-radius: 12px; background: var(--secondary-text-color); transition: background 0.15s; }
    .knob { position: absolute; top: 3px; left: 3px; width: 18px; height: 18px; border-radius: 9px; background: var(--card-background-color, #fff); transition: transform 0.15s; }
    .sw input:checked + .track { background: var(--primary-color); }
    .sw input:checked + .track .knob { transform: translateX(20px); }
    .sw input:focus-visible + .track { outline: 2px solid var(--primary-text-color); outline-offset: 2px; }
    .state { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; margin: 8px 0; --mdc-icon-size: 18px; }
    .state code { overflow-wrap: anywhere; color: var(--secondary-text-color); }
    .error { color: var(--error-color); margin: 4px 0; }
    .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  `];
}
