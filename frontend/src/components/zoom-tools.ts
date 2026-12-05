// Zoom controls of a view (Today, Week, Compare): the window it shows, a button to go back to the whole day and, for those
// who do not pinch, zoom in / out buttons. The window itself belongs to the view; this only asks for a new one (`window-change`).
// Rule "nothing disappears": a button that cannot act stays, `aria-disabled` (never `disabled`: the keyboard focus must not fall)
// and says why in visible text.
import { LitElement, css, html, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { MIN_SPAN, clampWindow, rangeText, resetWindow, spanOf, zoomStep, type BarWindow } from "../bar-zoom";
import { t } from "../i18n";

/** Delay (ms) before the zoom is spoken: only once the gesture is over. */
export const SAY_MS = 500;
/** The help sentence is shown until somebody has zoomed once (then it is known). */
let learned = false;
/** Test hook. */
export const forgetZoomHelp = (): void => { learned = false; };

@customElement("wp-zoom-tools")
export class WpZoomTools extends LitElement {
  @property({ attribute: false }) window: BarWindow = null;
  @property() lang = "en";
  /** Short title over the tools (the Week view, whose bars have a window of their own, apart from Today). */
  @property() heading = "";
  @state() private _said = "";
  private _timer?: ReturnType<typeof setTimeout>;
  private _first = true;

  private _send(w: BarWindow): void {
    this.dispatchEvent(new CustomEvent("window-change", { detail: { window: w }, bubbles: true, composed: true }));
  }

  protected willUpdate(changed: Map<string, unknown>): void {
    if (!changed.has("window") && !changed.has("lang")) return;
    const zoomed = clampWindow(this.window) !== null;
    if (zoomed) learned = true;
    clearTimeout(this._timer);
    const first = this._first;
    this._first = false;
    if (first && !zoomed) return; // first drawing on the whole day: nothing to say
    this._timer = setTimeout(() => { this._said = clampWindow(this.window) ? rangeText(this.lang, this.window) : t(this.lang, "bar_zoom_full"); }, SAY_MS);
  }

  disconnectedCallback(): void {
    clearTimeout(this._timer);
    super.disconnectedCallback();
  }

  render() {
    const w = clampWindow(this.window);
    const lang = this.lang;
    const canOut = w !== null;
    const canIn = spanOf(w) > MIN_SPAN;
    // the reason a button is greyed, in visible text (one line, linked to the buttons)
    const why = !w ? t(lang, "bar_zoom_full") : !canIn ? t(lang, "bar_zoom_max") : "";
    return html`<div class="zt" role="group" aria-label=${this.heading || t(lang, "bar_zoom_tools")}>
      ${this.heading ? html`<p class="zhead">${this.heading}</p>` : nothing}
      <div class="zrow">
        <button class="zb" aria-disabled=${canOut ? nothing : "true"} aria-describedby=${canOut ? nothing : "zwhy"}
          @click=${() => { if (canOut) this._send(zoomStep(w, -1)); }}><ha-icon icon="mdi:magnify-minus-outline"></ha-icon><span>${t(lang, "bar_zoom_out")}</span></button>
        <button class="zb" aria-disabled=${canIn ? nothing : "true"} aria-describedby=${canIn ? nothing : "zwhy"}
          @click=${() => { if (canIn) this._send(zoomStep(w, 1)); }}><ha-icon icon="mdi:magnify-plus-outline"></ha-icon><span>${t(lang, "bar_zoom_in")}</span></button>
        <button class="zb zreset" aria-disabled=${w ? nothing : "true"} aria-describedby=${w ? nothing : "zwhy"}
          @click=${() => { if (w) this._send(resetWindow()); }}><ha-icon icon="mdi:magnify-close"></ha-icon><span>${t(lang, "bar_zoom_reset")}</span></button>
      </div>
      ${w ? html`<p class="zwin">${rangeText(lang, w)}</p>` : nothing}
      ${why ? html`<p class="zwhy" id="zwhy">${why}</p>` : nothing}
      ${w || learned ? nothing : html`<p class="zhelp">${t(lang, "bar_zoom_help")}</p>`}
      <span class="sr" role="status" aria-live="polite">${this._said}</span>
    </div>`;
  }

  static styles = css`
    :host { display: block; min-width: 0; }
    .zt { font-size: 0.875rem; color: var(--primary-text-color); }
    .zrow { display: flex; flex-wrap: wrap; align-items: stretch; gap: 8px; max-width: 480px; }
    .zhead { margin: 0 0 4px; font-size: 0.875rem; font-weight: 700; }
    .zb { flex: 1 1 0; min-width: 84px; display: inline-flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; min-height: 44px; padding: 4px; box-sizing: border-box; max-width: 100%;
      font-size: 0.75rem; line-height: 1.2; border: 1px solid var(--secondary-text-color); border-radius: 14px; background: none; color: inherit; font-family: inherit; cursor: pointer; --mdc-icon-size: 20px; }
    .zb[aria-disabled=true] { opacity: 0.6; border-style: dashed; cursor: default; }
    .zb:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
    .zb span { text-align: center; overflow-wrap: anywhere; }
    .zwin { margin: 6px 0 0; font-size: 0.875rem; font-variant-numeric: tabular-nums; }
    .zwhy { margin: 6px 0 0; font-size: 0.875rem; color: var(--secondary-text-color); }
    .zhelp { margin: 4px 0 0; font-size: 0.8125rem; color: var(--secondary-text-color); }
    .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
  `;
}

declare global { interface HTMLElementTagNameMap { "wp-zoom-tools": WpZoomTools } }
