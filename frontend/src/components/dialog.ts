// Our own modal (no dependency on Home Assistant's internal ha-dialog, spec § 10.3).
// Full screen on phones, centered card on larger screens; closes on Escape or backdrop.

import { tokenStyles } from "../styles";
import { LitElement, css, html, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { strings } from "../i18n";

/** Open dialogs, oldest first: only the newest one answers Escape. */
const openDialogs: WpDialog[] = [];

/** The focused element, looking through shadow roots. */
function deepActive(): HTMLElement | null {
  let el: Element | null = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el && el !== document.body ? (el as HTMLElement) : null;
}

const FOCUSABLE = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [tabindex], [contenteditable="true"]';
const SKIP_TAGS = new Set(["HEAD", "SCRIPT", "STYLE", "LINK", "META", "TEMPLATE"]);

/** An element that takes nothing below it out of reach: `inert` or `hidden` covers its whole subtree. */
const closed = (el: Element): boolean => el.hasAttribute("inert") || el.hasAttribute("hidden");

/** The element or one of its composed ancestors (across shadow roots, through the host) is inert or hidden. */
function underClosed(el: Element): boolean {
  for (let node: Element | null | undefined = el; node; node = node.parentElement ?? (node.getRootNode?.() as ShadowRoot | undefined)?.host) {
    if (closed(node)) return true;
  }
  return false;
}

function isFocusable(el: HTMLElement): boolean {
  if (!el.matches(FOCUSABLE) || el.hasAttribute("disabled") || underClosed(el)) return false;
  const tab = el.getAttribute("tabindex");
  if (tab !== null && Number(tab) < 0) return false;
  // a folded `collapse` keeps its content drawn but `visibility: hidden`
  return typeof el.checkVisibility === "function" ? el.checkVisibility({ visibilityProperty: true }) : true;
}

/** Tab stops under `root` in document order, looking through shadow roots and slots (the flattened tree); an inert or hidden subtree is skipped. */
export function collectFocusable(root: ParentNode, out: HTMLElement[] = []): HTMLElement[] {
  for (const el of Array.from(root.children) as HTMLElement[]) {
    if (closed(el)) continue;
    if (el instanceof HTMLSlotElement) {
      const assigned = el.assignedElements({ flatten: true }) as HTMLElement[];
      for (const a of assigned.length ? assigned : (Array.from(el.children) as HTMLElement[])) {
        if (closed(a)) continue;
        if (isFocusable(a)) out.push(a);
        collectFocusable(a.shadowRoot ?? a, out);
      }
      continue;
    }
    if (isFocusable(el)) out.push(el);
    collectFocusable(el.shadowRoot ?? el, out);
  }
  return out;
}

/** What each open dialog made inert (shared count, so stacked dialogs restore correctly). */
const inertState = new Map<Element, { n: number; own: boolean }>();

function inertOthers(from: Element): Element[] {
  const done: Element[] = [];
  const mark = (el: Element) => {
    if (SKIP_TAGS.has(el.tagName)) return;
    const st = inertState.get(el);
    if (st) st.n++;
    else {
      const own = !el.hasAttribute("inert");
      if (own) el.setAttribute("inert", "");
      inertState.set(el, { n: 1, own });
    }
    done.push(el);
  };
  let node: Node | null = from;
  while (node) {
    const slot: HTMLSlotElement | null = (node as Element).assignedSlot ?? null;
    if (slot) {
      for (const sib of slot.assignedElements()) if (sib !== node) mark(sib);
      node = slot;
      continue;
    }
    const parent: Node | null = node.parentNode ?? (node as ShadowRoot).host ?? null;
    if (!parent) break;
    const kids = (parent as ParentNode).children;
    if (kids && node.parentNode) for (const sib of Array.from(kids)) if (sib !== node) mark(sib);
    node = parent === document ? null : parent;
  }
  return done;
}

function restoreInert(list: Element[]): void {
  for (const el of list) {
    const st = inertState.get(el);
    if (!st) continue;
    if (--st.n <= 0) {
      inertState.delete(el);
      if (st.own) el.removeAttribute("inert");
    }
  }
}

@customElement("wp-dialog")
export class WpDialog extends LitElement {
  @property() heading = "";
  @property({ type: Boolean, reflect: true }) open = false;
  @property({ type: Boolean }) wide = false;
  /** Content-sized on a phone (bottom sheet) instead of full screen: confirmations and choices. */
  @property({ type: Boolean, reflect: true }) compact = false;
  /** Two-column content from 768 px (the schedule screen): a wider panel on tablets and desktops only. */
  @property({ type: Boolean }) columns = false;

  /** "alertdialog" for a destructive confirmation; the others are plain dialogs. */
  @property({ attribute: "dialog-role" }) dialogRole: "dialog" | "alertdialog" = "dialog";
  /** Text that describes the dialog (the message of a confirmation): linked with aria-describedby inside this shadow root. */
  @property() description = "";

  @state() private _expanded = false;

  connectedCallback(): void {
    super.connectedCallback();
    this.addEventListener("keydown", this._onKey);
    this._markPopover();
  }

  /** Top layer: a dialog opened from a pop-up (Bubble Card) or any transformed / clipped ancestor is no longer cut off or hidden under its header. */
  private _markPopover(): void {
    if (typeof this.showPopover === "function" && !this.hasAttribute("popover")) this.setAttribute("popover", "manual");
  }

  /** Puts the dialog in (or takes it out of) the browser's top layer. Older browsers keep the plain fixed layer. */
  private _layer(on: boolean): void {
    try {
      const open = this.matches(":popover-open");
      if (on && !open) this.showPopover();
      else if (!on && open) this.hidePopover();
    } catch { /* no popover support: the fixed layer is used */ }
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.removeEventListener("keydown", this._onKey);
    this._layer(false);
    this._release();
  }

  private _opener: HTMLElement | null = null;
  private _tracked = false;
  private _inerted: Element[] = [];

  private _track(): void {
    if (this._tracked) return;
    this._tracked = true;
    this._opener = deepActive();
    this._inerted = inertOthers(this);
    openDialogs.push(this);
    document.addEventListener("keydown", this._onDocKey);
  }

  /** Stops listening and gives the focus back to the element that opened the dialog. */
  private _release(): void {
    if (!this._tracked) return;
    this._tracked = false;
    const at = openDialogs.indexOf(this);
    if (at >= 0) openDialogs.splice(at, 1);
    if (!openDialogs.length) document.removeEventListener("keydown", this._onDocKey);
    restoreInert(this._inerted);
    this._inerted = [];
    const opener = this._opener;
    this._opener = null;
    if (opener?.isConnected) {
      opener.focus({ preventScroll: true });
      // the opener may be disabled or re-rendered for a moment (a switch busy while its dialog was open)
      if (deepActive() !== opener) requestAnimationFrame(() => { if (opener.isConnected && !deepActive()) opener.focus({ preventScroll: true }); });
    }
  }

  // Escape still closes when the focus fell back to the page (for example after a row was opened).
  private _onDocKey = (ev: KeyboardEvent) => {
    if (ev.key === "Tab" && !ev.defaultPrevented && openDialogs[openDialogs.length - 1] === this && !ev.composedPath().includes(this)) {
      this._trap(ev);
      return;
    }
    if (ev.key !== "Escape" || ev.defaultPrevented || openDialogs[openDialogs.length - 1] !== this) return;
    ev.stopPropagation();
    this._escape();
  };

  /** Escape: the owner may handle it first (cancelable "escape" event, for example to close an inner editor); else the dialog closes. */
  private _escape(): void {
    const ev = new CustomEvent("escape", { cancelable: true });
    this.dispatchEvent(ev);
    if (!ev.defaultPrevented) void this.requestClose();
  }

  /** The owner may refuse a close from the user (Escape, backdrop, close button, swipe) while there are unsaved changes. */
  @property({ attribute: false }) beforeClose?: () => boolean | Promise<boolean>;

  /** Closes unless the owner's guard says no (an unsaved form it asked the user about). */
  async requestClose(): Promise<void> {
    if (this.beforeClose && !(await this.beforeClose())) return;
    this.close();
  }

  // Swipe down from the header closes the dialog on phones (button equivalent: the close button).
  private _sw?: { id: number; y: number; x: number; dy: number };

  private _isPhone(): boolean {
    return typeof matchMedia === "function" && matchMedia("(max-width: 600px)").matches;
  }

  private _panel(): HTMLElement | null {
    return this.renderRoot.querySelector<HTMLElement>(".panel");
  }

  private _hdown(ev: PointerEvent): void {
    if (!this._isPhone() || ev.pointerType === "mouse") return;
    if (ev.composedPath().some((n) => n instanceof HTMLElement && n.tagName === "BUTTON")) return;
    this._sw = { id: ev.pointerId, y: ev.clientY, x: ev.clientX, dy: 0 };
    (ev.currentTarget as HTMLElement).setPointerCapture?.(ev.pointerId);
  }

  private _hmove(ev: PointerEvent): void {
    const sw = this._sw;
    if (!sw || ev.pointerId !== sw.id) return;
    sw.dy = Math.max(0, ev.clientY - sw.y);
    const panel = this._panel();
    if (panel) {
      panel.style.transition = "none";
      panel.style.transform = `translateY(${sw.dy}px)`;
    }
  }

  private _hup(ev: PointerEvent): void {
    const sw = this._sw;
    if (!sw || ev.pointerId !== sw.id) return;
    this._sw = undefined;
    const panel = this._panel();
    const dx = Math.abs(ev.clientX - sw.x);
    if (panel) {
      panel.style.transition = "";
      panel.style.transform = "";
    }
    if (sw.dy >= 100 && dx < sw.dy) void this.requestClose();
  }

  private _hcancel(): void {
    this._sw = undefined;
    const panel = this._panel();
    if (panel) {
      panel.style.transition = "";
      panel.style.transform = "";
    }
  }

  /**
   * Tab and Shift+Tab stay inside the dialog: wrap at both ends, and come back in when the focus fell out. A stop that
   * does not take the focus is passed over; when none does, the browser moves the focus itself (never stuck).
   */
  private _trap(ev: KeyboardEvent): void {
    const panel = this._panel();
    if (!panel) return;
    const list = collectFocusable(panel);
    if (!list.length) { ev.preventDefault(); panel.focus(); return; }
    const n = list.length;
    const step = ev.shiftKey ? -1 : 1;
    const at = list.indexOf(deepActive() as HTMLElement);
    // a title given the focus on purpose (tabindex -1) is inside but not a stop: the browser goes on from there
    if (at < 0 && ev.composedPath?.().includes(panel)) return;
    let i = at < 0 ? (ev.shiftKey ? n - 1 : 0) : (at + step + n) % n;
    for (let tries = 0; tries < n; tries++, i = (i + step + n) % n) {
      list[i].focus();
      if (deepActive() === list[i]) { ev.preventDefault(); return; }
    }
  }

  /** The control marked `data-initial-focus` (the safe choice of a dialog whose first control is destructive), else the first control of
   *  the content (no text field on a phone: it would raise the keyboard), else the dialog itself. */
  private _focusFirst(): void {
    const panel = this._panel();
    if (!panel) return;
    const chosen = this.querySelector?.<HTMLElement>("[data-initial-focus]");
    if (chosen) { chosen.focus(); return; }
    const content = panel.querySelector<HTMLElement>(".content");
    const first = content ? collectFocusable(content).find((el) => !(this._isPhone() && el.matches('input:not([type="checkbox"]):not([type="radio"]), textarea'))) : undefined;
    (first ?? panel).focus();
  }

  private _onKey = (ev: KeyboardEvent) => {
    if (ev.key === "Tab" && !ev.defaultPrevented && openDialogs[openDialogs.length - 1] === this) {
      this._trap(ev);
      return;
    }
    if (ev.key === "Escape") {
      ev.stopPropagation();
      this._escape();
    }
  };

  updated(changed: Map<string, unknown>): void {
    if (!changed.has("open")) return;
    if (this.open) {
      this._layer(true);
      this._track();
      requestAnimationFrame(() => { if (this.open) this._focusFirst(); });
    } else { this._layer(false); this._release(); }
  }

  close(): void {
    this.open = false;
    this._layer(false);
    this._release();
    this.dispatchEvent(new CustomEvent("closed", { bubbles: true, composed: true }));
  }

  render() {
    if (!this.open) return html``;
    return html`
      <div class="backdrop" @click=${() => void this.requestClose()}></div>
      <div class="panel ${this._expanded ? "expanded" : this.wide ? "wide" : this.columns ? "columns" : ""} ${this.columns ? "top" : ""}" role=${this.dialogRole} aria-modal="true"
        aria-label=${this.heading} aria-describedby=${this.description ? "wp-desc" : nothing} tabindex="-1">
        ${this.description ? html`<span id="wp-desc" class="sr-only">${this.description}</span>` : nothing}
        <header @pointerdown=${this._hdown} @pointermove=${this._hmove} @pointerup=${this._hup}
          @pointercancel=${this._hcancel}>
          <slot name="header-start"></slot>
          <h2>${this.heading}</h2>
          <slot name="header-actions"></slot>
          <button class="icon" @click=${() => void this.requestClose()} aria-label=${document.documentElement.lang?.startsWith("fr") ? "Fermer" : "Close"}><ha-icon icon="mdi:close"></ha-icon></button>
        </header>
        <div class="content"><slot></slot></div>
        <footer><slot name="footer"></slot></footer>
        <button class="expand" aria-expanded=${this._expanded} aria-label=${strings(document.documentElement.lang || "en").expand_dialog}
          title=${strings(document.documentElement.lang || "en").expand_dialog}
          @click=${() => { this._expanded = !this._expanded; }}><ha-icon icon=${this._expanded ? "mdi:arrow-collapse-horizontal" : "mdi:arrow-expand-horizontal"}></ha-icon></button>
      </div>
    `;
  }

  static styles = css`
    ${tokenStyles}
    :host { position: fixed; inset: 0; z-index: 9; pointer-events: none; }
    :host([open]) { pointer-events: auto; }
    /* in the top layer the browser's popover defaults must not shrink or frame the dialog */
    :host([popover]) { margin: 0; padding: 0; border: 0; background: none; color: inherit; overflow: visible; width: 100%; height: 100%; max-width: none; max-height: none; }
    .backdrop { position: absolute; inset: 0; background: rgba(0, 0, 0, 0.45); }
    .panel {
      position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%);
      width: min(560px, calc(100% - 32px)); max-height: calc(100% - 64px);
      container: wpdlg / inline-size; /* the editor inside answers to this box, not to the screen (a pop-up bubble is narrower) */
      display: flex; flex-direction: column; outline: none;
      background: var(--card-background-color, #fff); color: var(--primary-text-color);
      border-radius: var(--ha-card-border-radius, 16px); box-shadow: 0 12px 40px rgba(0, 0, 0, 0.3);
    }
    .panel.wide { width: min(880px, calc(100% - 32px)); }
    .panel.columns { width: min(960px, calc(100% - 32px)); }
    .panel.expanded { width: min(1400px, calc(100% - 32px)); }
    /* the schedule window keeps its top edge when its height changes (a panel of its accordion opens): no jump */
    .panel.top { top: 32px; transform: translateX(-50%); }
    .expand {
      position: absolute; top: 16px; right: 68px; width: 48px; height: 48px; border: none; background: none; color: inherit;
      --mdc-icon-size: 24px; display: inline-flex; align-items: center; justify-content: center; border-radius: 24px; cursor: pointer;
    }
    .expand:hover { background: var(--secondary-background-color); }
    .expand:focus-visible, button.icon:focus-visible { outline: 2px solid var(--wp-primary-text); outline-offset: 2px; }
    .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    h2 { padding-right: 52px; }
    header { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; padding: 16px 16px 8px 20px; }
    header { touch-action: none; }
    h2 {
      flex: 1 1 0; min-width: 0; margin: 0; font-size: 1.25rem; font-weight: 500;
      overflow-wrap: anywhere; /* wraps instead of being cut at 200 % zoom (WCAG 1.4.4 / 1.4.10) */
    }
    .content { padding: 8px 20px 16px; overflow-y: auto; }
    footer { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; padding: 8px 20px 20px; }
    footer:empty { display: none; }
    button.icon {
      border: none; background: none; color: inherit; --mdc-icon-size: 24px; width: 48px; height: 48px;
      display: inline-flex; align-items: center; justify-content: center; border-radius: 24px; cursor: pointer;
    }
    button.icon:hover { background: var(--secondary-background-color); }
    @media (max-width: 600px) {
      h2 { font-size: 1.125rem; padding-right: 0; }
      .expand { display: none; }
      .panel, .panel.wide, .panel.columns, .panel.expanded {
        left: 0; top: 0; transform: none; width: 100%; height: 100%; max-height: none; border-radius: 0;
      }
      /* confirmation / choice: content-sized bottom sheet over the backdrop instead of a full screen */
      :host([compact]) .panel, :host([compact]) .panel.wide, :host([compact]) .panel.columns, :host([compact]) .panel.expanded {
        left: 0; right: 0; top: auto; bottom: 0; width: 100%; height: auto; max-height: 90vh; max-height: 90dvh;
        border-radius: var(--ha-card-border-radius, 16px) var(--ha-card-border-radius, 16px) 0 0;
      }
    }
  `;
}
