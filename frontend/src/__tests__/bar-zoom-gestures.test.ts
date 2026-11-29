import { describe, expect, it, vi } from "vitest";
import { DOUBLE_MS, DRAG_PX, TAP_MS, ZoomController, ZoomGestureModel } from "../bar-zoom-controller";
import { clampWindow, type BarWindow } from "../bar-zoom";

// The gestures of the zoom (issue #126): a model without DOM, and the Lit controller driven with plain objects.
const track = { left: 100, width: 400 };
const setup = (start: BarWindow = null) => {
  let win: BarWindow = start;
  let t = 0;
  const set = vi.fn((w: BarWindow) => { win = w; });
  const model = new ZoomGestureModel({ getWindow: () => win, setWindow: set, track: () => track }, () => t);
  return { model, set, get win() { return win; }, tick: (ms: number) => { t += ms; } };
};
const p = (id: number, x: number, y = 0) => ({ id, x, y });

describe("pinch", () => {
  it("spreading two fingers zooms in around their centre; pinching them together zooms out", () => {
    const s = setup();
    expect(s.model.down(p(1, 200))).toBe("none");
    expect(s.model.down(p(2, 300))).toBe("pinch"); // centre at 250 = 37.5 % of the track
    s.model.move(p(1, 150));
    expect(s.model.move(p(2, 350))).toBe(true); // distance 100 -> 200 around the same centre
    const w = clampWindow(s.win)!;
    expect(w.to - w.from).toBeCloseTo(720);
    expect(w.from + 0.375 * 720).toBeCloseTo(0.375 * 1440); // the minute under the centre did not move
    s.model.move(p(1, 225));
    s.model.move(p(2, 275));
    expect(s.win).toBeNull(); // half the start distance around the same centre: back to the whole day
  });
  it("is built on the window of the start, not on the last one (no drift) and stops at the narrowest window", () => {
    const s = setup();
    s.model.down(p(1, 200)); s.model.down(p(2, 210));
    s.model.move(p(2, 1000));
    const w = clampWindow(s.win)!;
    expect(w.to - w.from).toBe(60);
    s.model.up(p(2, 1000));
    expect(s.model.busy).toBe(false);
  });
  it("the centre moving drags the window along", () => {
    const s = setup({ from: 420, to: 660 });
    s.model.down(p(1, 200)); s.model.down(p(2, 300));
    s.model.move(p(1, 250)); s.model.move(p(2, 350)); // same distance, centre 50 px (12.5 %) to the right
    const w = clampWindow(s.win)!;
    expect(w.to - w.from).toBe(240);
    expect(w.from).toBeCloseTo(420 - 30); // the content follows the fingers: the window goes earlier
  });
  it("a pinch is never a tap: no double tap comes out of it, and the click that follows is swallowed once", () => {
    const s = setup({ from: 420, to: 660 });
    s.model.down(p(1, 200)); s.model.down(p(2, 300));
    s.model.up(p(2, 300)); expect(s.model.up(p(1, 200))).toBe("none");
    expect(s.model.consumeClick()).toBe(true);
    expect(s.model.consumeClick()).toBe(false);
  });
  it("a cancelled pointer ends the pinch", () => {
    const s = setup();
    s.model.down(p(1, 200)); s.model.down(p(2, 300));
    s.model.cancel(2);
    expect(s.model.busy).toBe(false);
    expect(s.model.move(p(1, 250))).toBe(false);
  });
});

describe("drag", () => {
  it("moves a zoomed window with one finger or the mouse (the content follows the finger)", () => {
    const s = setup({ from: 420, to: 660 });
    s.model.down(p(1, 300));
    expect(s.model.move(p(1, 300 + DRAG_PX - 1))).toBe(false); // not yet a drag
    expect(s.model.move(p(1, 400))).toBe(true); // 100 px of 400 = a quarter of 240 min
    expect(s.win).toEqual({ from: 360, to: 600 });
    expect(s.model.busy).toBe(true);
    expect(s.model.move(p(1, 200))).toBe(true);
    expect(s.win).toEqual({ from: 480, to: 720 });
    s.model.up(p(1, 200));
    expect(s.model.consumeClick()).toBe(true);
  });
  it("does nothing when the whole day is shown: the page scroll stays", () => {
    const s = setup();
    s.model.down(p(1, 300));
    expect(s.model.move(p(1, 400))).toBe(false);
    expect(s.set).not.toHaveBeenCalled();
    expect(s.model.busy).toBe(false);
  });
  it("stays inside the day", () => {
    const s = setup({ from: 0, to: 240 });
    s.model.down(p(1, 300)); s.model.move(p(1, 500));
    expect(clampWindow(s.win)).toEqual({ from: 0, to: 240 });
  });
  it("a pointer the model does not know is ignored", () => {
    const s = setup({ from: 420, to: 660 });
    expect(s.model.move(p(9, 10))).toBe(false);
    expect(s.model.up(p(9, 10))).toBe("none");
  });
});

describe("double tap / double click", () => {
  const tap = (s: ReturnType<typeof setup>, x = 300, id = 1) => { s.model.down(p(id, x)); s.tick(50); return s.model.up(p(id, x)); };
  it("resets a zoomed window", () => {
    const s = setup({ from: 420, to: 660 });
    expect(tap(s)).toBe("none");
    s.tick(100);
    expect(tap(s)).toBe("double");
    expect(s.win).toBeNull();
  });
  it("two taps too far apart in time or space, or a long press, are not a double tap", () => {
    const s = setup({ from: 420, to: 660 });
    tap(s); s.tick(DOUBLE_MS + 1);
    expect(tap(s)).toBe("none");
    s.tick(50);
    expect(tap(s, 380)).toBe("none");
    s.model.down(p(1, 300)); s.tick(TAP_MS + 10);
    expect(s.model.up(p(1, 300))).toBe("none");
    expect(clampWindow(s.win)).toEqual({ from: 420, to: 660 });
  });
  it("a third tap starts over (no triple reset), and a finger that slid is no tap", () => {
    const s = setup({ from: 420, to: 660 });
    tap(s); tap(s);
    s.model.down(p(1, 300)); s.model.move(p(1, 330)); s.tick(20);
    expect(s.model.up(p(1, 330))).toBe("none");
  });
  it("unzoomed: a double tap changes nothing", () => {
    const s = setup();
    tap(s); s.tick(50); expect(tap(s)).toBe("double");
    expect(s.set).not.toHaveBeenCalled();
  });
});

describe("wheel and keys", () => {
  it("only Ctrl + wheel zooms (and blocks the page); a plain wheel is left to the page scroll", () => {
    const s = setup();
    expect(s.model.wheel({ deltaY: -100, ctrlKey: false, x: 300 })).toBe(false);
    expect(s.set).not.toHaveBeenCalled();
    expect(s.model.wheel({ deltaY: -100, ctrlKey: true, x: 300 })).toBe(true);
    const w = clampWindow(s.win)!;
    expect(w.to - w.from).toBeLessThan(1440);
    expect(s.model.wheel({ deltaY: 400, ctrlKey: true, x: 300 })).toBe(true); // out again
  });
  it("+ and - zoom, 0 resets, arrows move a zoomed window only", () => {
    const s = setup();
    expect(s.model.key("ArrowLeft")).toBe(false);
    expect(s.model.key("0")).toBe(false);
    expect(s.model.key("+")).toBe(true);
    expect(clampWindow(s.win)).toEqual({ from: 240, to: 1200 });
    expect(s.model.key("ArrowRight")).toBe(true);
    expect(clampWindow(s.win)).toEqual({ from: 480, to: 1440 });
    expect(s.model.key("ArrowLeft")).toBe(true);
    expect(s.model.key("=")).toBe(true);
    expect(s.model.key("0")).toBe(true);
    expect(s.win).toBeNull();
    s.model.key("+");
    expect(s.model.key("-")).toBe(true);
    expect(s.model.key("_")).toBe(true);
    expect(s.win).toBeNull();
    expect(s.model.key("a")).toBe(false);
  });
  it("a request that does not change the window is not sent", () => {
    const s = setup();
    s.model.key("-");
    expect(s.set).not.toHaveBeenCalled();
  });
});

// --- the Lit controller ---
const fakeHost = (over: any = {}) => {
  const listeners = new Map<string, Function[]>();
  const sent: any[] = [];
  const parent: any = { listeners: new Map<string, Function[]>(), addEventListener(n: string, f: Function) { (this.listeners.get(n) ?? this.listeners.set(n, []).get(n)!).push(f); }, removeEventListener(n: string, f: Function) { this.listeners.set(n, (this.listeners.get(n) ?? []).filter((x: Function) => x !== f)); } };
  const host: any = {
    window: null as BarWindow, zoomable: true, addController: vi.fn(), setPointerCapture: vi.fn(),
    zoomTrack: () => track, closest: () => parent,
    addEventListener: (n: string, f: Function) => { (listeners.get(n) ?? listeners.set(n, []).get(n)!).push(f); },
    removeEventListener: (n: string, f: Function) => { listeners.set(n, (listeners.get(n) ?? []).filter((x) => x !== f)); },
    dispatchEvent: (e: any) => { sent.push(e); return true; },
    ...over,
  };
  return { host, listeners, sent, parent, fire: (n: string, e: any) => (listeners.get(n) ?? []).forEach((f) => f(e)) };
};
const ptr = (id: number, x: number, over: any = {}) => ({ pointerId: id, clientX: x, clientY: 0, pointerType: "touch", button: 0, stopPropagation: vi.fn(), ...over });
const names = (h: ReturnType<typeof fakeHost>) => h.sent.map((e) => e.type);

describe("ZoomController", () => {
  it("registers itself and listens to the host; a second finger is stopped and announced, then a window change is sent", () => {
    const h = fakeHost();
    const c = new ZoomController(h.host);
    expect(h.host.addController).toHaveBeenCalledWith(c);
    c.hostConnected();
    const first = ptr(1, 200), second = ptr(2, 300);
    h.fire("pointerdown", first);
    expect(first.stopPropagation).not.toHaveBeenCalled(); // the first finger goes on to the press handlers
    h.fire("pointerdown", second);
    expect(second.stopPropagation).toHaveBeenCalled();
    expect(names(h)).toEqual(["zoom-gesture"]);
    h.fire("pointermove", ptr(2, 400));
    const change = h.sent.find((e) => e.type === "window-change");
    expect(change.detail.window.to - change.detail.window.from).toBeCloseTo(720);
    expect(change.bubbles && change.composed).toBe(true);
    h.fire("pointerup", ptr(2, 400)); h.fire("pointerup", ptr(1, 200));
    const click = { stopPropagation: vi.fn(), preventDefault: vi.fn() };
    h.fire("click", click);
    expect(click.stopPropagation).toHaveBeenCalled();
    h.fire("click", click); // only the first click after the pinch
    expect(click.stopPropagation).toHaveBeenCalledTimes(1);
  });
  it("a drag of a zoomed window captures the pointer and says so once; pointercancel ends it", () => {
    const h = fakeHost({ window: { from: 420, to: 660 } });
    const c = new ZoomController(h.host);
    c.hostConnected();
    h.fire("pointerdown", ptr(1, 300));
    h.fire("pointermove", ptr(1, 400));
    h.fire("pointermove", ptr(1, 420));
    expect(h.host.setPointerCapture).toHaveBeenCalledTimes(1);
    expect(names(h).filter((n) => n === "zoom-gesture")).toHaveLength(1);
    expect(names(h).filter((n) => n === "window-change")).toHaveLength(2);
    h.fire("pointercancel", ptr(1, 420));
    expect(c.model.busy).toBe(false);
  });
  it("a pointer that cannot be captured does not break the drag", () => {
    const h = fakeHost({ window: { from: 420, to: 660 }, setPointerCapture: () => { throw new Error("gone"); } });
    new ZoomController(h.host).hostConnected();
    h.fire("pointerdown", ptr(1, 300));
    expect(() => h.fire("pointermove", ptr(1, 400))).not.toThrow();
  });
  it("Ctrl + wheel is blocked from the page, a plain wheel is not", () => {
    const h = fakeHost();
    new ZoomController(h.host).hostConnected();
    const plain = { deltaY: -100, ctrlKey: false, clientX: 300, preventDefault: vi.fn() };
    h.fire("wheel", plain);
    expect(plain.preventDefault).not.toHaveBeenCalled();
    const ctrl = { ...plain, ctrlKey: true, preventDefault: vi.fn() };
    h.fire("wheel", ctrl);
    expect(ctrl.preventDefault).toHaveBeenCalled();
    expect(names(h)).toEqual(["window-change"]);
  });
  it("keys work on the bar and on the button around it, once per key press, never with a modifier", () => {
    const h = fakeHost();
    new ZoomController(h.host).hostConnected();
    const key = (k: string, over: any = {}) => ({ key: k, ctrlKey: false, metaKey: false, altKey: false, preventDefault: vi.fn(), ...over });
    const e = key("+");
    h.fire("keydown", e); h.parent.listeners.get("keydown")!.forEach((f: Function) => f(e)); // bubbled to both: used once
    expect(e.preventDefault).toHaveBeenCalledTimes(1);
    expect(names(h)).toEqual(["window-change"]);
    const other = key("x"); h.fire("keydown", other);
    expect(other.preventDefault).not.toHaveBeenCalled();
    const ctrl = key("+", { ctrlKey: true }); h.fire("keydown", ctrl);
    expect(ctrl.preventDefault).not.toHaveBeenCalled();
    expect(names(h)).toHaveLength(1);
  });
  it("when the bar is not zoomable nothing is handled, the mouse needs its main button, and disconnecting removes the listeners", () => {
    const h = fakeHost({ zoomable: false });
    const c = new ZoomController(h.host);
    c.hostConnected();
    const second = ptr(2, 300);
    h.fire("pointerdown", ptr(1, 200)); h.fire("pointerdown", second); h.fire("pointermove", ptr(2, 400));
    h.fire("wheel", { deltaY: -100, ctrlKey: true, clientX: 300, preventDefault: vi.fn() });
    h.fire("keydown", { key: "+", preventDefault: vi.fn() });
    const click = { stopPropagation: vi.fn(), preventDefault: vi.fn() }; h.fire("click", click);
    expect(second.stopPropagation).not.toHaveBeenCalled();
    expect(h.sent).toHaveLength(0);
    expect(click.stopPropagation).not.toHaveBeenCalled();
    h.host.zoomable = true;
    const right = ptr(3, 300, { pointerType: "mouse", button: 2 });
    h.fire("pointerdown", right);
    expect(c.model.busy).toBe(false);
    c.hostDisconnected();
    expect([...h.listeners.values()].every((l) => l.length === 0)).toBe(true);
    expect(h.parent.listeners.get("keydown")).toEqual([]);
  });
  it("without a focusable button around the bar, only the bar listens to keys", () => {
    const h = fakeHost({ closest: () => null });
    const c = new ZoomController(h.host);
    c.hostConnected();
    expect(h.parent.listeners.size).toBe(0);
    c.hostDisconnected();
  });
});
