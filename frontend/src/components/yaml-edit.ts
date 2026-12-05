// "Edit in YAML" (#132), shared by every level: the three-dot menu that switches between the form and the text, and Home
// Assistant's YAML editor (`ha-yaml-editor`). The card never reads YAML text: it gets the values the editor parsed.
// The owner of the form keeps a `YamlState`, converts its value (`yaml-forms`) and saves.

import { LitElement, css, html, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { stable } from "../actions";
import { editorStyles, langOf } from "../editors/shared";
import { t } from "../i18n";
import { ensureHaYamlEditor } from "../planner";
import { ariaDisabled, describedBy, whyNote, whyStyles } from "../reason";
import { callout } from "../styles";
import type { HomeAssistant } from "../types";

export interface YamlState {
  /** Number of the opening: the editor is given a content once per opening, never for anything that arrives later. */
  session: number;
  /** The object the text showed when it was opened. */
  content: unknown;
  /** The object the editor reads from the text now. */
  value: unknown;
  valid: boolean;
  /** Home Assistant's message about an invalid text. */
  errorMsg: string;
  /** The text is invalid or says something else than what was opened: it is lost if the screen closes. */
  modified: boolean;
}

export interface YamlChange {
  value: unknown;
  isValid: boolean;
  errorMsg?: string;
}

let sessions = 0;

export const yamlSession = (content: unknown): YamlState =>
  ({ session: ++sessions, content, value: content, valid: true, errorMsg: "", modified: false });

/** The state after the editor read the text again; the same state when nothing differs (the echo of a value given to it). */
export function yamlEdited(current: YamlState, change: YamlChange): YamlState {
  const same = stable(change.value) === stable(current.value);
  if (same && change.isValid === current.valid && (change.errorMsg ?? "") === current.errorMsg) return current;
  return {
    ...current, value: change.value, valid: change.isValid, errorMsg: change.errorMsg ?? "",
    modified: !change.isValid || stable(change.value) !== stable(current.content),
  };
}

@customElement("wp-yaml-menu")
export class WpYamlMenu extends LitElement {
  @property({ attribute: false }) hass!: HomeAssistant;
  /** The text is shown: the entry leads back to the form. */
  @property({ type: Boolean }) yaml = false;
  /** Why the way back to the form cannot be taken now (an invalid or refused text), or "". */
  @property() blocked = "";
  /** Why the text cannot be opened now (another form is open), or "". */
  @property() unusable = "";
  /** The part the menu is about, when a screen shows several. */
  @property() context = "";
  @state() private _open = false;
  /** undefined while unknown, false when Home Assistant's editor cannot be loaded. */
  @state() private _ready: boolean | undefined;

  private get _lang(): string { return langOf(this.hass); }

  connectedCallback(): void {
    super.connectedCallback();
    void this._probe();
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this._set(false);
  }

  async _probe(): Promise<void> {
    if (!this.hass) return;
    this._ready = await ensureHaYamlEditor(this.hass, this.renderRoot);
  }

  private _why(): string {
    if (this.yaml) return this.blocked;
    return this.unusable || (this._ready === false ? t(this._lang, "yaml_unavailable") : "");
  }

  private _outside = (e: Event): void => {
    if (!e.composedPath().includes(this)) this._set(false);
  };

  private _set(open: boolean): void {
    this._open = open;
    if (typeof document === "undefined") return;
    if (open) document.addEventListener?.("pointerdown", this._outside, true);
    else document.removeEventListener?.("pointerdown", this._outside, true);
  }

  private _focus(selector: string): void {
    void this.updateComplete.then(() => this.renderRoot.querySelector<HTMLElement>(selector)?.focus());
  }

  private _toggle(): void {
    const open = !this._open;
    this._set(open);
    if (!open) return;
    if (this._ready === false) void this._probe();
    this._focus(".yaml-item");
  }

  private _onKey = (e: KeyboardEvent): void => {
    if (e.key !== "Escape" || !this._open) return;
    e.preventDefault();
    e.stopPropagation();
    this._set(false);
    this._focus(".yaml-more");
  };

  private async _pick(): Promise<void> {
    if (this._why()) return;
    if (!this.yaml) {
      this._ready = await ensureHaYamlEditor(this.hass, this.renderRoot);
      if (!this._ready) return;
    }
    this._set(false);
    this.dispatchEvent(new CustomEvent("yaml-toggle", { bubbles: true, composed: true }));
    this._focus(".yaml-more");
  }

  /** Home Assistant's words for the two ways, as in its automation editor; ours when it has none. */
  private _label(): string {
    const key = this.yaml ? "edit_ui" : "edit_yaml";
    return this.hass.localize?.(`ui.panel.config.automation.editor.${key}`) || t(this._lang, this.yaml ? "yaml_edit_ui" : "yaml_edit");
  }

  render() {
    const lang = this._lang;
    const why = this._why();
    const name = this.context ? t(lang, "yaml_more_of", { name: this.context }) : t(lang, "yaml_menu");
    return html`<div @keydown=${this._onKey}
      @focusout=${(e: FocusEvent) => { const next = e.relatedTarget as Node | null; if (next && !this.renderRoot.contains(next)) this._set(false); }}>
      <button class="ibtn yaml-more" aria-label=${name} title=${name} aria-expanded=${this._open}
        @click=${() => this._toggle()}><ha-icon icon="mdi:dots-vertical"></ha-icon></button>
      ${this._open ? html`<div class="menu">
        <button class="yaml-item" aria-label="${this.context ? `${this._label()}, ${this.context}` : nothing}" aria-disabled=${ariaDisabled(Boolean(why))} aria-describedby=${describedBy(Boolean(why), "why-yaml")}
          @click=${() => void this._pick()}><ha-icon icon=${this.yaml ? "mdi:list-box-outline" : "mdi:code-braces"}></ha-icon><span class="lbl"><span>${this._label()}</span>${this.context ? html`<small class="ctx">${this.context}</small>` : nothing}</span></button>
        ${whyNote("why-yaml", why, Boolean(why))}
      </div>` : nothing}
    </div>`;
  }

  static styles = [editorStyles, whyStyles, css`
    :host { display: inline-block; position: relative; --mdc-icon-size: 22px; }
    .ibtn { min-width: 48px; min-height: 48px; --mdc-icon-size: 22px; }
    .ibtn:focus-visible, .yaml-item:focus-visible { outline: 2px solid var(--wp-primary-text); outline-offset: -2px; }
    .menu {
      position: absolute; right: 0; top: 100%; z-index: 5; width: max-content; max-width: min(280px, 80vw); padding: 4px;
      background: var(--card-background-color, #fff); border: 1px solid var(--wp-field-border); border-radius: 12px;
      box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35);
    }
    .yaml-item {
      display: flex; align-items: center; gap: 10px; width: 100%; min-height: 48px; padding: 4px 12px; border: none; border-radius: 8px;
      background: none; color: var(--primary-text-color); font: inherit; font-size: 0.9375rem; text-align: left; cursor: pointer;
    }
    .yaml-item:hover:not([aria-disabled="true"]) { background: var(--secondary-background-color); }
    .yaml-item[aria-disabled="true"] { opacity: 0.5; cursor: default; }
    .lbl { display: flex; flex-direction: column; min-width: 0; }
    .ctx { font-size: 0.8125rem; color: var(--secondary-text-color); overflow-wrap: anywhere; }
    .why { margin: 0 12px 6px; }
  `];
}

let editors = 0;
/** Pause in the typing before what is wrong with the text is said (a screen reader is not interrupted at each key). */
const LIVE_DELAY = 700;

@customElement("wp-yaml-editor")
export class WpYamlEditor extends LitElement {
  @property({ attribute: false }) hass!: HomeAssistant;
  @property({ attribute: false }) state!: YamlState;
  @property({ type: Boolean }) readOnly = false;
  /** What the card refuses in a text that reads well, while it is typed: said politely once the typing pauses. */
  @property() error = "";
  /** Why a save was refused (server, conflict): said at once, as an alert. */
  @property() alert = "";
  /** What the text is about ("Monday", "Comfort"): the name of the group around the editor. */
  @property() label = "";

  private _session?: number;
  /** The content of the first opening, for `defaultValue`. */
  private _first: unknown;
  private readonly _hintId = `yaml-escape-${++editors}`;
  /** The live message shown, and the one waiting for the typing to pause. */
  @state() private _live = "";
  private _target = "";
  private _timer?: ReturnType<typeof setTimeout>;

  willUpdate(): void {
    this._schedule();
    if (this._session !== undefined) return;
    this._session = this.state.session;
    this._first = this.state.content;
  }

  private _schedule(): void {
    const live = [this.state.valid ? "" : this.state.errorMsg, this.error].filter(Boolean).join(" ");
    if (live === this._target) return;
    this._target = live;
    clearTimeout(this._timer);
    if (!live) { this._live = ""; return; }
    this._timer = setTimeout(() => { this._live = this._target; }, LIVE_DELAY);
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    clearTimeout(this._timer);
  }

  /** The same element is given a new opening: Home Assistant's editor reads `defaultValue` only once. */
  updated(): void {
    if (this._session === this.state.session) return;
    this._session = this.state.session;
    this.renderRoot.querySelector<HTMLElement & { setValue(value: unknown): void }>("ha-yaml-editor")?.setValue(this.state.content);
  }

  private _changed(e: CustomEvent<YamlChange>): void {
    e.stopPropagation();
    this.dispatchEvent(new CustomEvent("yaml-change", { detail: e.detail, bubbles: true, composed: true }));
  }

  render() {
    const lang = langOf(this.hass);
    const name = this.label ? t(lang, "yaml_group", { name: this.label }) : "YAML";
    // the way out is said before the text (a keyboard user reads it before entering), also on a touch screen
    return html`<div class="group" role="group" aria-label=${name} aria-describedby=${describedBy(!this.readOnly, this._hintId)}>
        ${this.readOnly ? nothing : html`<p class="hint" id=${this._hintId}>${t(lang, "yaml_escape")}</p>`}
        <ha-yaml-editor in-dialog disable-fullscreen copy-clipboard .hass=${this.hass} .defaultValue=${this._first} .readOnly=${this.readOnly}
          @value-changed=${(e: CustomEvent<YamlChange>) => this._changed(e)} @editor-save=${(e: Event) => e.stopPropagation()}></ha-yaml-editor>
      </div>
      <div aria-live="polite">${this._live ? callout("error", "", this._live) : nothing}</div>
      ${this.alert ? callout("error", "", this.alert, { role: "alert" }) : nothing}`;
  }

  static styles = [editorStyles, css`
    /* a long line scrolls inside the text: it never widens the dialog (360 px) */
    :host { display: block; min-width: 0; contain: inline-size; }
    ha-yaml-editor { display: block; max-width: 100%; }
    .hint { margin: 0 0 6px; }
  `];
}

declare global {
  interface HTMLElementTagNameMap {
    "wp-yaml-menu": WpYamlMenu;
    "wp-yaml-editor": WpYamlEditor;
  }
}
