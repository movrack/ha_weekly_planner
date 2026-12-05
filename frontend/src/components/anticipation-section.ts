// Heating anticipation controls (#95): the choice of a program or a slot (`wp-anticipation-choice`) and the global options
// (`wp-anticipation`, saved by `weekly_planner/anticipation`). "Automatic" is never hidden: without IHP it stays on screen,
// greyed, with the reason beside it.

import { LitElement, css, html, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { NO_DEVICE, automaticReason, deviceChoice, effectiveAnticipation, hasThermostat, leadMinutes, leadText, normalizeChoice, withDevice } from "../anticipation";
import { errorText, t } from "../i18n";
import { friendlyName } from "../planner";
import { collapse } from "../styles";
import { editorStyles, langOf } from "../editors/shared";
import type { Anticipation, AnticipationView, HomeAssistant, PlannerData, Program } from "../types";

type Mode = Anticipation["mode"] | "";

/** Choice of one program or one slot: Inherited (with the value it gives) / Automatic / Fixed anticipation / Off, and the lead when it applies. */
@customElement("wp-anticipation-choice")
export class WpAnticipationChoice extends LitElement {
  @property({ attribute: false }) hass!: HomeAssistant;
  @property({ attribute: false }) view?: AnticipationView;
  @property({ attribute: false }) value?: Anticipation;
  /** What an absent choice follows: the program (for a slot) or the general setting (for a program). */
  @property() inherit: "program" | "global" = "global";
  /** The program of a slot, to show the value the slot inherits. */
  @property({ attribute: false }) program?: Pick<Program, "anticipation">;
  @property({ type: Boolean }) disabled = false;
  /** Why the controls are greyed ("Reserved for managers"), shown beside them. */
  @property() reason = "";
  /** Unique prefix of the ids (several choices can be on screen). */
  @property() uid = "ant";

  /** The text typed in the lead field while it is refused: kept on screen with the error, never silently reset. */
  @state() private _typed: string | null = null;

  private get _lang(): string { return langOf(this.hass); }

  /** `null`: follow the parent again (a CustomEvent turns undefined into null anyway). */
  private _emit(choice: Anticipation | null): void {
    this.dispatchEvent(new CustomEvent("anticipation-change", { detail: choice, bubbles: true, composed: true }));
  }

  /** The inherited option names where the value comes from and what it is. */
  private _inherited(): string {
    const lang = this._lang;
    const { choice } = effectiveAnticipation(this.program ?? {}, null, this.view);
    const value = choice.mode === "fixed" ? t(lang, "ant_value_fixed", { time: leadText(choice.minutes ?? 30) })
      : t(lang, choice.mode === "automatic" ? "ant_value_automatic" : "ant_value_disabled");
    return t(lang, this.inherit === "program" ? "ant_inherit_program" : "ant_inherit_global", { value });
  }

  private _mode(mode: Mode): void {
    if (mode === "") return this._emit(null);
    this._emit(normalizeChoice(mode, this.value?.minutes));
  }

  private _minutes(input: HTMLInputElement): void {
    const mode = this.value?.mode;
    if (!mode || mode === "disabled") return;
    const text = input.value.trim();
    if (text === "" && mode === "automatic") { this._typed = null; this._emit(normalizeChoice(mode, undefined)); return; }
    const n = leadMinutes(text);
    if (n === null) { this._typed = input.value; return; }
    this._typed = null;
    this._emit({ mode, minutes: n });
  }

  render() {
    const lang = this._lang;
    const mode: Mode = this.value?.mode ?? "";
    const reason = automaticReason(this.view);
    const why = `${this.uid}-why`;
    const showMinutes = mode === "fixed" || mode === "automatic";
    const bad = this._typed !== null;
    const minutesText = bad ? this._typed! : this.value?.minutes === undefined ? "" : leadText(this.value.minutes);
    const showWhy = Boolean(reason) && mode === "automatic";
    const ro = `${this.uid}-ro`;
    const modeDesc = [showWhy ? why : "", this.disabled && this.reason ? ro : ""].filter(Boolean).join(" ");
    const option = (value: Mode, text: string, off = false) => html`<option value=${value} ?selected=${mode === value} ?disabled=${off}>${text}</option>`;
    return html`<div class="field">
      <label for=${`${this.uid}-mode`}>${t(lang, "ant_mode")}</label>
      <select id=${`${this.uid}-mode`} ?disabled=${this.disabled} aria-describedby=${modeDesc || nothing}
        @change=${(e: Event) => this._mode((e.target as HTMLSelectElement).value as Mode)}>
        ${option("", this._inherited())}
        ${option("automatic", reason ? t(lang, reason) : t(lang, "ant_automatic"), Boolean(reason))}
        ${option("fixed", t(lang, "ant_fixed"))}
        ${option("disabled", t(lang, "ant_disabled"))}
      </select>
      ${showWhy ? html`<p class="hint why" id=${why}><ha-icon icon="mdi:information-outline" aria-hidden="true"></ha-icon>${t(lang, reason!)}</p>` : nothing}
      ${this.disabled && this.reason ? html`<p class="hint why" id=${ro}><ha-icon icon="mdi:information-outline" aria-hidden="true"></ha-icon>${this.reason}</p>` : nothing}
      <p class="hint">${t(lang, "ant_mode_help")}</p>
    </div>
    ${showMinutes ? html`<div class="field">
      <label for=${`${this.uid}-min`}>${t(lang, mode === "fixed" ? "ant_minutes" : "ant_fallback")}</label>
      <input id=${`${this.uid}-min`} type="text" inputmode="text" autocomplete="off" placeholder="0 h 30" ?disabled=${this.disabled}
        aria-invalid=${bad ? "true" : "false"} aria-describedby=${bad ? `${this.uid}-min-err ${this.uid}-min-help` : `${this.uid}-min-help`}
        .value=${minutesText} @change=${(e: Event) => this._minutes(e.target as HTMLInputElement)} />
      ${bad ? html`<p class="err" id=${`${this.uid}-min-err`} role="alert">${t(lang, "ant_bad_time")}</p>` : nothing}
      <p class="hint" id=${`${this.uid}-min-help`}>${t(lang, mode === "fixed" ? "ant_minutes_help" : "ant_fallback_help")}</p>
    </div>` : nothing}`;
  }

  static styles = [editorStyles, css`
    :host { display: block; }
    .why { display: flex; align-items: center; gap: 6px; --mdc-icon-size: 18px; color: var(--primary-text-color); }
    option:disabled { color: var(--disabled-text-color, #9e9e9e); }
    .err { color: var(--wp-danger-text); margin: 4px 0; font-size: 0.875rem; }
  `];
}

/** Global options: switch, longest automatic lead, and the IHP device of each thermostat. */
@customElement("wp-anticipation")
export class WpAnticipation extends LitElement {
  @property({ attribute: false }) hass!: HomeAssistant;
  @property({ attribute: false }) data!: PlannerData;
  @property({ type: Boolean }) canEdit = false;
  @state() private _open = false;
  @state() private _busy = false;
  @state() private _error = "";
  @state() private _status = "";
  /** The text typed in the maximum field while it is refused. */
  @state() private _typedMax: string | null = null;
  private _timer?: ReturnType<typeof setTimeout>;

  private get _lang(): string { return langOf(this.hass); }

  /** Thermostats of the programs, in program order, once each. */
  private _thermostats(): string[] {
    const ids = (this.data?.programs ?? []).flatMap((p) => p.entities.map((e) => e.entity_id)).filter((id) => hasThermostat([id]));
    return [...new Set(ids)];
  }

  private async _save(patch: Partial<NonNullable<AnticipationView["config"]>>): Promise<void> {
    const view = this.data.anticipation;
    if (!view || this._busy) return;
    this._busy = true;
    try {
      const c = view.config;
      await this.hass.callWS({ type: "weekly_planner/anticipation", config: {
        enabled: Boolean(c.enabled), max_lead_minutes: c.max_lead_minutes ?? 60, ihp_devices: c.ihp_devices ?? {}, ...patch } });
      this._error = "";
      this._status = t(this._lang, "ant_saved");
      clearTimeout(this._timer);
      this._timer = setTimeout(() => { this._status = ""; }, 3000);
    } catch (err) {
      this._error = `${t(this._lang, "ant_not_saved")} · ${errorText(this._lang, err)}`;
    } finally {
      this._busy = false;
      this.requestUpdate(); // a failed save puts the controls back on the saved values
    }
  }

  private _max(input: HTMLInputElement): void {
    const n = leadMinutes(input.value);
    if (n === null || n < 1) { this._typedMax = input.value; return; }
    this._typedMax = null;
    void this._save({ max_lead_minutes: n });
  }

  private _device(thermostat: string, off: boolean, describedBy: string) {
    const lang = this._lang;
    const view = this.data.anticipation!;
    const choice = deviceChoice(view.config, thermostat);
    const mine = view.devices.filter((d) => d.thermostat === thermostat);
    const unknown = choice && choice !== NO_DEVICE && !mine.some((d) => d.entity_id === choice);
    const id = `ant-dev-${thermostat.replace(/\W/g, "-")}`;
    return html`<div class="field">
      <label for=${id}>${friendlyName(this.hass, thermostat)}</label>
      <select id=${id} ?disabled=${off} aria-describedby=${describedBy || nothing}
        @change=${(e: Event) => void this._save({ ihp_devices: withDevice(view.config.ihp_devices, thermostat, (e.target as HTMLSelectElement).value) })}>
        <option value="" ?selected=${choice === ""}>${t(lang, !view.ihp_available || !mine.length ? "ant_device_no_ihp" : "ant_device_auto")}</option>
        <option value=${NO_DEVICE} ?selected=${choice === NO_DEVICE}>${t(lang, "ant_device_none")}</option>
        ${mine.map((d) => html`<option value=${d.entity_id} ?selected=${choice === d.entity_id}>${d.name || d.entity_id}</option>`)}
        ${unknown ? html`<option value=${choice} selected>${choice}</option>` : nothing}
      </select></div>`;
  }

  render() {
    const view = this.data?.anticipation;
    const thermostats = this._thermostats();
    if (!view || !thermostats.length) return nothing; // never offered: no thermostat, or an older integration
    const lang = this._lang;
    const off = !this.canEdit || this._busy;
    const reason = automaticReason(view);
    const enabled = Boolean(view.config.enabled);
    const sub = off || !enabled; // maximum and devices follow the switch: greyed while it is off
    const badMax = this._typedMax !== null;
    const subDesc = [!enabled ? "ant-global-off" : "", !this.canEdit ? "ant-global-ro" : ""].filter(Boolean).join(" ");
    const switchDesc = ["ant-global-help", reason && enabled ? "ant-global-why" : "", !this.canEdit ? "ant-global-ro" : ""].filter(Boolean).join(" ");
    const id = "ant-global";
    return html`<section class="ant">
      <button class="head" aria-expanded=${this._open} aria-controls=${id} @click=${() => { this._open = !this._open; }}>
        <span class="grow">${t(lang, "ant_title")}</span>
        <ha-icon icon=${this._open ? "mdi:chevron-up" : "mdi:chevron-down"} aria-hidden="true"></ha-icon></button>
      <p class="sr-only" role="status">${this._status}</p>
      ${collapse(this._open, html`
        <label class="check"><input type="checkbox" role="switch" .checked=${enabled} ?disabled=${off} aria-describedby=${switchDesc}
          @change=${(e: Event) => void this._save({ enabled: (e.target as HTMLInputElement).checked })} />${t(lang, "ant_global_enable")}</label>
        <p class="hint" id="ant-global-help">${t(lang, "ant_global_enable_help")}</p>
        ${!this.canEdit ? html`<p class="hint why" id="ant-global-ro"><ha-icon icon="mdi:information-outline" aria-hidden="true"></ha-icon>${t(lang, "ant_need_manager")}</p>` : nothing}
        ${reason && enabled ? html`<p class="hint why" id="ant-global-why"><ha-icon icon="mdi:information-outline" aria-hidden="true"></ha-icon>${t(lang, reason)}</p>` : nothing}
        ${!enabled ? html`<p class="hint why" id="ant-global-off"><ha-icon icon="mdi:information-outline" aria-hidden="true"></ha-icon>${t(lang, "ant_global_off_reason")}</p>` : nothing}
        <div class="field">
          <label for="ant-max">${t(lang, "ant_max")}</label>
          <input id="ant-max" type="text" inputmode="text" autocomplete="off" placeholder="1 h 00" ?disabled=${sub} aria-disabled=${sub ? "true" : "false"}
            aria-invalid=${badMax ? "true" : "false"} aria-describedby=${[badMax ? "ant-max-err" : "", "ant-max-help", subDesc].filter(Boolean).join(" ")}
            .value=${badMax ? this._typedMax! : leadText(view.config.max_lead_minutes ?? 60)} @change=${(e: Event) => this._max(e.target as HTMLInputElement)} />
          ${badMax ? html`<p class="err" id="ant-max-err" role="alert">${t(lang, "ant_bad_max")}</p>` : nothing}
          <p class="hint" id="ant-max-help">${t(lang, "ant_max_help")}</p></div>
        <div class="label sec">${t(lang, "ant_devices")}</div>
        <p class="hint">${t(lang, "ant_devices_help")}</p>
        ${thermostats.map((th) => this._device(th, sub, subDesc))}
        ${this._error ? html`<p class="err" role="alert">${this._error}</p>` : nothing}
      `, id)}
    </section>`;
  }

  static styles = [editorStyles, css`
    :host { display: block; }
    .ant { border: 1px solid var(--divider-color); border-radius: 12px; padding: 0 12px 4px; margin: 12px 0; }
    .head { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 48px; border: 0; background: none; color: var(--primary-text-color);
      font: inherit; font-weight: 600; text-align: left; cursor: pointer; }
    .head .grow { flex: 1; }
    .head:focus-visible { outline: 2px solid var(--wp-primary-text, var(--primary-color)); outline-offset: 2px; border-radius: 8px; }
    .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    .why { display: flex; align-items: center; gap: 6px; --mdc-icon-size: 18px; color: var(--primary-text-color); }
    .err { color: var(--wp-danger-text); margin: 8px 0; }
    .sec { margin-top: 16px; }
  `];
}

declare global {
  interface HTMLElementTagNameMap {
    "wp-anticipation-choice": WpAnticipationChoice;
    "wp-anticipation": WpAnticipation;
  }
}
