// Zoom controls of a view (Today, Week, Compare): the window it shows, a button to go back to the whole day and, for those
// who do not pinch, zoom in / out buttons. The window itself belongs to the view; this only asks for a new one (`window-change`).
import { LitElement, css, html } from "lit";
import { customElement, property } from "lit/decorators.js";
import { MIN_SPAN, clampWindow, resetWindow, spanOf, windowLabel, zoomAnnouncement, zoomStep, type BarWindow } from "../bar-zoom";
import { t } from "../i18n";

@customElement("wp-zoom-tools")
export class WpZoomTools extends LitElement {
  @property({ attribute: false }) window: BarWindow = null;
  @property() lang = "en";

  private _send(w: BarWindow): void {
    this.dispatchEvent(new CustomEvent("window-change", { detail: { window: w }, bubbles: true, composed: true }));
  }

  render() {
    const w = clampWindow(this.window);
    const lang = this.lang;
    const label = (key: "bar_zoom_in" | "bar_zoom_out") => t(lang, key);
    return html`<div class="zt" role="group" aria-label=${t(lang, "bar_zoom_tools")}>
      ${w ? html`<span class="zwin">${windowLabel(lang, w)}</span>` : ""}
      <button class="zb" aria-label=${label("bar_zoom_out")} title=${w ? label("bar_zoom_out") : t(lang, "bar_zoom_full")} ?disabled=${!w}
        @click=${() => this._send(zoomStep(w, -1))}><ha-icon icon="mdi:magnify-minus-outline"></ha-icon></button>
      <button class="zb" aria-label=${label("bar_zoom_in")} title=${w && spanOf(w) <= MIN_SPAN ? zoomAnnouncement(lang, w) : label("bar_zoom_in")} ?disabled=${spanOf(w) <= MIN_SPAN}
        @click=${() => this._send(zoomStep(w, 1))}><ha-icon icon="mdi:magnify-plus-outline"></ha-icon></button>
      ${w ? html`<button class="zb zreset" aria-label=${t(lang, "bar_zoom_reset")} @click=${() => this._send(resetWindow())}>
        <ha-icon icon="mdi:magnify-close"></ha-icon><span>${t(lang, "bar_zoom_reset")}</span></button>` : ""}
      <span class="sr" role="status" aria-live="polite">${zoomAnnouncement(lang, w)}</span>
    </div>`;
  }

  static styles = css`
    :host { display: block; min-width: 0; }
    .zt { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 4px; font-size: 0.75rem; color: var(--secondary-text-color); }
    .zwin { margin-right: auto; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .zb { display: inline-flex; align-items: center; justify-content: center; gap: 4px; min-width: 28px; min-height: 28px; padding: 0 6px; box-sizing: border-box;
      border: 1px solid var(--divider-color); border-radius: 14px; background: none; color: inherit; font: inherit; cursor: pointer; --mdc-icon-size: 18px; }
    .zb:disabled { opacity: 0.45; cursor: default; }
    .zb:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
    .zreset span { white-space: nowrap; }
    .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
  `;
}

declare global { interface HTMLElementTagNameMap { "wp-zoom-tools": WpZoomTools } }
