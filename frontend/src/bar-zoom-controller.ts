// Gestures of the zoom of the bars and dials (issue #126): two-finger pinch, one-finger / mouse drag to move a zoomed window,
// double tap or double click to reset, Ctrl + wheel, keys + - 0 and the arrows. `ZoomGestureModel` has no DOM (it gets plain
// points and a track rectangle); `ZoomController` plugs it into a Lit element (`wp-day-bar`, `wp-radial-day`).
// The window is owned by the view that holds the bars: a gesture only asks it to change, through `window-change`.
import type { ReactiveController } from "lit";
import { clampWindow, panByFraction, pinchZoom, resetWindow, sameWindow, wheelScale, zoomAround, zoomStep, type BarWindow } from "./bar-zoom";

/** Longest press (ms) and widest slide (px) still read as a tap; longest gap (ms) between the two taps of a double tap. */
export const TAP_MS = 350;
export const TAP_PX = 10;
export const DOUBLE_MS = 400;
/** A one-finger move shorter than this (px) is not yet a drag. */
export const DRAG_PX = 6;
/** Share of the visible width one arrow key moves. */
export const KEY_PAN = 0.25;

export interface PointerPoint { id: number; x: number; y: number }
export interface Track { left: number; width: number }
export interface ZoomGestureHost {
  getWindow(): BarWindow;
  /** Asks the owner of the window to show this one (never called when it is already the visible one). */
  setWindow(w: BarWindow): void;
  track(): Track;
}

const frac = (x: number, tr: Track): number => (tr.width > 0 ? (x - tr.left) / tr.width : 0.5);

export class ZoomGestureModel {
  private readonly pts = new Map<number, PointerPoint>();
  private pinch?: { ids: [number, number]; dist: number; center: number; w0: BarWindow };
  private pan?: { id: number; x0: number; w0: BarWindow; active: boolean };
  private tap?: { id: number; x: number; y: number; at: number };
  private last?: { at: number; x: number; y: number };
  private moved = false;

  constructor(private readonly host: ZoomGestureHost, private readonly now: () => number = Date.now) {}

  /** True while the finger(s) of a pinch or a drag are down (a page scroll or a press must not start). */
  get busy(): boolean { return this.pinch !== undefined || (this.pan?.active ?? false); }

  /** True once after a pinch or a drag: the click that follows it is not a tap. */
  consumeClick(): boolean { const m = this.moved; this.moved = false; return m; }

  private show(w: BarWindow): void {
    if (!sameWindow(w, this.host.getWindow())) this.host.setWindow(clampWindow(w));
  }

  /** A pointer goes down. Returns "pinch" when a second finger arrives: the caller cancels any press in progress. */
  down(p: PointerPoint): "pinch" | "none" {
    this.pts.set(p.id, p);
    if (this.pts.size >= 2) {
      this.tap = this.pan = undefined;
      this.moved = true;
      if (!this.pinch) {
        const [a, b] = [...this.pts.values()];
        const tr = this.host.track();
        this.pinch = { ids: [a.id, b.id], dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), center: frac((a.x + b.x) / 2, tr), w0: this.host.getWindow() };
      }
      return "pinch";
    }
    this.moved = false;
    this.tap = { id: p.id, x: p.x, y: p.y, at: this.now() };
    this.pan = clampWindow(this.host.getWindow()) ? { id: p.id, x0: p.x, w0: this.host.getWindow(), active: false } : undefined;
    return "none";
  }

  /** A pointer moves. Returns true when it changed the window. */
  move(p: PointerPoint): boolean {
    if (!this.pts.has(p.id)) return false;
    this.pts.set(p.id, p);
    const z = this.pinch;
    if (z && z.ids.includes(p.id)) {
      const [a, b] = z.ids.map((id) => this.pts.get(id)!);
      const tr = this.host.track();
      const zoomed = pinchZoom(z.w0, Math.hypot(a.x - b.x, a.y - b.y) / z.dist, z.center);
      this.show(panByFraction(zoomed, -(frac((a.x + b.x) / 2, tr) - z.center)));
      return true;
    }
    if (this.tap?.id === p.id && Math.hypot(p.x - this.tap.x, p.y - this.tap.y) > TAP_PX) this.tap = undefined;
    const d = this.pan;
    if (!d || d.id !== p.id) return false;
    const dx = p.x - d.x0;
    if (!d.active && Math.abs(dx) < DRAG_PX) return false;
    d.active = true;
    this.moved = true;
    this.show(panByFraction(d.w0, -dx / Math.max(1, this.host.track().width)));
    return true;
  }

  /** A pointer goes up. Returns "double" when it completes a double tap (a zoomed window is then reset). */
  up(p: PointerPoint): "double" | "none" {
    if (!this.pts.delete(p.id)) return "none";
    if (this.pinch?.ids.includes(p.id)) this.pinch = undefined;
    if (this.pan?.id === p.id) this.pan = undefined;
    const tap = this.tap?.id === p.id && this.now() - this.tap.at < TAP_MS ? this.tap : undefined;
    this.tap = undefined;
    if (!tap) return "none";
    const l = this.last;
    if (l && tap.at - l.at <= DOUBLE_MS && Math.hypot(tap.x - l.x, tap.y - l.y) <= TAP_PX * 3) {
      this.last = undefined;
      this.show(resetWindow());
      return "double";
    }
    this.last = { at: this.now(), x: tap.x, y: tap.y };
    return "none";
  }

  /** The browser took the pointer (a page scroll, a system gesture): nothing is left in progress. */
  cancel(id: number): void {
    this.pts.delete(id);
    this.tap = this.pan = undefined;
    if (this.pinch?.ids.includes(id)) this.pinch = undefined;
  }

  /** Wheel: only Ctrl + wheel (and a trackpad pinch, which browsers send as Ctrl + wheel) zooms; returns true when it did (the caller blocks the page zoom). */
  wheel(e: { deltaY: number; ctrlKey: boolean; x: number }): boolean {
    if (!e.ctrlKey) return false;
    this.show(zoomAround(this.host.getWindow(), wheelScale(e.deltaY), frac(e.x, this.host.track())));
    return true;
  }

  /** Keys on the focused bar. Returns true when the key was used (the caller stops its default action). */
  key(k: string): boolean {
    const w = this.host.getWindow();
    const zoomed = clampWindow(w) !== null;
    if (k === "+" || k === "=") this.show(zoomStep(w, 1));
    else if (k === "-" || k === "_") this.show(zoomStep(w, -1));
    else if (zoomed && k === "0") this.show(resetWindow());
    else if (zoomed && (k === "ArrowLeft" || k === "ArrowRight")) this.show(panByFraction(w, k === "ArrowLeft" ? -KEY_PAN : KEY_PAN));
    else return false;
    return true;
  }
}

/** What the controller needs from its element. */
export interface ZoomHostElement extends HTMLElement {
  window: BarWindow;
  zoomable: boolean;
  addController(c: ReactiveController): void;
  /** Rectangle of the drawn track (the bar, the dial). */
  zoomTrack(): Track;
}

/** Lit controller: the pointer, wheel and key listeners of one bar or dial, and the `window-change` event it sends. */
export class ZoomController implements ReactiveController {
  readonly model: ZoomGestureModel;
  private readonly seen = new WeakSet<Event>();
  private keyTarget: Element | null = null;
  private readonly onDown = (e: PointerEvent) => {
    if (!this.host.zoomable || (e.pointerType === "mouse" && e.button !== 0)) return;
    if (this.model.down(pt(e)) === "pinch") {
      e.stopPropagation(); // the second finger is not a press for anybody above
      this.host.dispatchEvent(new CustomEvent("zoom-gesture", { bubbles: true, composed: true }));
    }
  };
  private readonly onMove = (e: PointerEvent) => {
    if (!this.host.zoomable) return;
    const wasBusy = this.model.busy;
    if (this.model.move(pt(e)) && !wasBusy && this.model.busy) {
      try { this.host.setPointerCapture?.(e.pointerId); } catch { /* the pointer is gone */ }
      this.host.dispatchEvent(new CustomEvent("zoom-gesture", { bubbles: true, composed: true }));
    }
  };
  private readonly onUp = (e: PointerEvent) => { this.model.up(pt(e)); };
  private readonly onCancel = (e: PointerEvent) => { this.model.cancel(e.pointerId); };
  private readonly onClick = (e: Event) => {
    if (this.host.zoomable && this.model.consumeClick()) { e.stopPropagation(); e.preventDefault(); }
  };
  private readonly onWheel = (e: WheelEvent) => {
    if (this.host.zoomable && this.model.wheel({ deltaY: e.deltaY, ctrlKey: e.ctrlKey, x: e.clientX })) e.preventDefault();
  };
  private readonly onKey = (e: KeyboardEvent) => {
    if (!this.host.zoomable || this.seen.has(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    this.seen.add(e);
    if (this.model.key(e.key)) e.preventDefault();
  };

  constructor(private readonly host: ZoomHostElement, now?: () => number) {
    this.model = new ZoomGestureModel({
      getWindow: () => host.window,
      setWindow: (w) => host.dispatchEvent(new CustomEvent("window-change", { detail: { window: w }, bubbles: true, composed: true })),
      track: () => host.zoomTrack(),
    }, now);
    host.addController(this);
  }

  hostConnected(): void {
    const h = this.host;
    // capture: a tip (clock, sun) inside the bar stops pointerdown/up for itself, a finger resting on it must still count in a pinch
    h.addEventListener("pointerdown", this.onDown, true);
    h.addEventListener("pointermove", this.onMove);
    h.addEventListener("pointerup", this.onUp, true);
    h.addEventListener("pointercancel", this.onCancel, true);
    h.addEventListener("click", this.onClick, true);
    h.addEventListener("wheel", this.onWheel, { passive: false });
    h.addEventListener("keydown", this.onKey);
    // the focus is on the button that holds the bar (the bar itself has no tab stop): listen there too
    this.keyTarget = h.closest?.("[tabindex]") ?? null;
    this.keyTarget?.addEventListener("keydown", this.onKey as EventListener);
  }

  hostDisconnected(): void {
    const h = this.host;
    h.removeEventListener("pointerdown", this.onDown, true);
    h.removeEventListener("pointermove", this.onMove);
    h.removeEventListener("pointerup", this.onUp, true);
    h.removeEventListener("pointercancel", this.onCancel, true);
    h.removeEventListener("click", this.onClick, true);
    h.removeEventListener("wheel", this.onWheel);
    h.removeEventListener("keydown", this.onKey);
    this.keyTarget?.removeEventListener("keydown", this.onKey as EventListener);
    this.keyTarget = null;
  }
}

const pt = (e: PointerEvent): PointerPoint => ({ id: e.pointerId, x: e.clientX, y: e.clientY });
