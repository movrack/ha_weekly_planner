import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "../i18n";
import { WpZoomTools } from "../components/zoom-tools";
import { WpSchedule } from "../components/schedule-dialog";
import { flat, handlers } from "./helpers/tpl";
import { wednesdayCard as card, uniformProgram as program } from "./helpers/planner-card";
import { attributes, mk, useBarEditorGlobals } from "./helpers/bar-editor";
import { listCard, simpleProgram, stubBrowser, unstubBrowser } from "./helpers/planner-card";

const win = { from: 420, to: 660 }; // 7 h - 11 h
const change = (w: any) => ({ stopPropagation: vi.fn(), detail: { window: w } });
/** The first `window-change` listener of the template: the one of the view that holds it. */
const sendTo = (tpl: any, w: any) => handlers(tpl).find((h) => h.event === "window-change")!.fn(change(w));
/** The windows bound to the bars of a template (the zoom tools of the view are left out). */
const windows = (tpl: any): any[] => {
  const out: any[] = [];
  const walk = (v: any): void => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v?.strings) {
      if (v.strings.join("").startsWith("<wp-zoom-tools")) return;
      v.values.forEach((x: any, i: number) => { if (/\.window=$/.test(v.strings[i])) out.push(x); else walk(x); });
    } else if (v?._$litDirective$ && Array.isArray(v.values)) walk(v.values);
  };
  walk(tpl);
  return out;
};

describe("zoom tools (issue #126)", () => {
  const tools = (w: any, lang = "en") => { const el: any = new WpZoomTools(); el.lang = lang; el.window = w; el.dispatchEvent = vi.fn(); return el; };
  const sent = (el: any) => el.dispatchEvent.mock.calls.map(([e]: any) => e.detail.window);

  it("without zoom: only the small zoom buttons, zoom out greyed with its reason, nothing announced loudly", () => {
    const el = tools(null);
    const out = flat(el.render());
    expect(out).not.toContain("zreset");
    expect(out).not.toContain('class="zwin"');
    expect(out).toContain(`aria-label=${t("en", "bar_zoom_in")}`);
    expect(out).toMatch(/aria-label=Zoom out title=Whole day shown \?disabled=/);
    expect(out).toContain('role="status" aria-live="polite">Whole day shown');
  });
  it("zoomed: the window as text, the reset button with its name, and the announcement", () => {
    const el = tools(win);
    const out = flat(el.render());
    expect(out).toContain('class="zwin">7 am – 11 am');
    expect(out).toContain(`aria-label=${t("en", "bar_zoom_reset")}`);
    expect(out).toContain("aria-live=\"polite\">Zoomed: 7 am – 11 am");
    expect(out).toContain('role="group" aria-label=Zoom of the bars');
  });
  it("its buttons ask the view for another window (the event bubbles out of the shadow)", () => {
    const el = tools(win);
    const clicks = handlers(el.render()).filter((h) => h.event === "click");
    expect(clicks).toHaveLength(3);
    clicks[0].fn(); clicks[1].fn(); clicks[2].fn();
    const [out, inn, reset] = sent(el);
    expect(out.to - out.from).toBe(360);
    expect(inn.to - inn.from).toBe(160);
    expect(reset).toBeNull();
    const e = el.dispatchEvent.mock.calls[0][0];
    expect(e.type).toBe("window-change");
    expect(e.bubbles && e.composed).toBe(true);
  });
  it("the narrowest window cannot be zoomed in more (button greyed), and the texts exist in French", () => {
    const narrow = flat(tools({ from: 600, to: 660 }).render());
    expect(narrow).toMatch(/aria-label=Zoom in title=Zoomed: [^\n]* \?disabled=/);
    const fr = flat(tools(win, "fr").render());
    expect(fr).toContain("Réinitialiser le zoom");
    expect(fr).toContain("Zoom : 7 h – 11 h");
    expect(t("fr", "bar_zoom_off_editing")).toBe("Zoom désactivé pendant la modification");
    expect(t("en", "bar_zoom_off_editing")).toBe("Zoom off while editing");
  });
});

describe("the comparison shares one window between its rows", () => {
  const two = () => card([program("p1", "Volet", ["cover.a", "cover.b"])]);
  const render = (c: any) => c._compare([c._data.programs], false);

  it("starts on the whole day; a window-change reaches every bar and the axis, once", () => {
    const c = two();
    expect(windows(render(c))).toEqual([null, null]);
    sendTo(render(c), win);
    const tpl = render(c);
    expect(windows(tpl).filter((w) => w && w.from === 420)).toHaveLength(2);
    expect(attributes(tpl, "zoomable").length).toBe(0); // bars are marked by a bare attribute, read in the text
    expect(flat(tpl)).toContain("zoomable");
    expect(flat(tpl)).toContain('<span class=h0 style="left:0%">7 am</span>'); // the axis follows the window
  });
  it("stops the event there (a card inside another view does not zoom it)", () => {
    const c = two();
    const e = change(win);
    handlers(render(c)).find((h) => h.event === "window-change")!.fn(e);
    expect(e.stopPropagation).toHaveBeenCalled();
  });
  it("another day, another view or a new day starts again on the whole day; the window is never saved", () => {
    const c = two();
    const store = vi.fn();
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: store });
    sendTo(render(c), win);
    expect(windows(render(c)).every((w) => w)).toBe(true);
    const chips = handlers(render(c)).filter((h) => h.event === "click" && /role="radio"[^@]*@click=$/.test(h.before));
    chips[3].fn(); // Thursday
    expect(windows(render(c))).toEqual([null, null]);
    sendTo(render(c), win);
    c._config = { ...c._config, schedule_view: "bar" }; c.willUpdate();
    expect(c._wins.size).toBe(0);
    sendTo(render(c), win);
    c.willUpdate();
    expect(c._wins.size).toBe(1);
    c._now = new Date("2026-11-05T09:00:00Z"); c.willUpdate();
    expect(c._wins.size).toBe(0);
    expect(store).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
  it("the zoom tools sit in the view and show the window; a null window (reset) forgets it", () => {
    const c = two();
    sendTo(render(c), win);
    expect(flat(render(c))).toContain("ztools");
    expect(c._zoomTools("cmp").values).toContain(c._win("cmp"));
    sendTo(render(c), null);
    expect(windows(render(c))).toEqual([null, null]);
    sendTo(render(c), { from: 100, to: 100 }); // a window too narrow is widened, never refused
    expect(c._win("cmp").to - c._win("cmp").from).toBe(60);
  });
  it("a pinch cancels the long press of a row", () => {
    const c = two();
    const cancel = vi.spyOn(c._hold, "cancel");
    handlers(render(c)).find((h) => h.event === "zoom-gesture")!.fn();
    expect(cancel).toHaveBeenCalled();
  });
});

describe("Today and Week of a device have their own window", () => {
  beforeEach(stubBrowser); afterEach(unstubBrowser);
  const setup = () => { const p = simpleProgram("p1", "Volet", ["cover.a"]); return { c: listCard([p], { show_week_button: true, week_collapsed: false }), p }; };

  it("the bar of Today gets its window, the bar of Week another one", () => {
    const { c, p } = setup();
    const today = () => c._line("cover.a", [p], { name: "Volet", button: null, open: { kind: "program", programId: "p1" } });
    sendTo(today(), win);
    expect(windows(c._bar("cover.a", p, 0, "today"))).toEqual([win]);
    expect(windows(c._bar("cover.a", p, 1, "week"))).toEqual([null]);
    expect(flat(today())).toContain("wp-zoom-tools");
  });
  it("the seven days of the Week share one window; folding the Week resets it", () => {
    const { c, p } = setup();
    const scope: any = { kind: "program", programId: "p1" };
    const wk = () => c._extras(scope, "cover.a", [p]);
    sendTo(wk(), win);
    expect(windows(wk()).filter((w) => w === c._win("week|p1|cover.a")).length).toBeGreaterThanOrEqual(7);
    expect(windows(wk()).every((w) => w && w.from === 420)).toBe(true);
    handlers(wk()).find((h) => h.event === "click" && h.before.includes("weekbtn"))!.fn();
    expect(c._win("week|p1|cover.a")).toBeNull();
  });
  it("the compact list's Today has the zoom too", () => {
    const { c, p } = setup();
    c._expandedProgram = "p1";
    const list = () => c._compactList([p]);
    expect(flat(list())).toContain("wp-zoom-tools");
    sendTo(list(), win);
    expect(windows(list())).toContain(c._win("today|p1|cover.a"));
  });
});

describe("the bar editor and the zoom", () => {
  useBarEditorGlobals();
  const A = { id: "a", label: "l", start: { time: "08:00" }, end: { time: "09:00" } };

  it("not edited: the window is drawn, the bar is zoomable, the axis and the hover follow it", () => {
    const el = mk([A], { window: win, zoomable: true, hours: true, now: 480 });
    el.spans = [{ start: 480, end: 540, label: "Open", color: "#0f0", marker: false }];
    const tpl = el.render();
    expect(attributes(tpl, ".window")).toEqual([win]);
    expect(attributes(tpl, "?zoomable")).toEqual([true]);
    expect(flat(tpl)).not.toContain("zoom-off");
    expect(flat(tpl)).toContain("class=zl style=\"left:0%\">7 am");
    expect(flat(tpl)).toContain("style=left:25%;width:25%;top:0;bottom:0"); // the tip target of 8-9 h on the 7-11 h scale
    const bar = { getBoundingClientRect: () => ({ left: 0, right: 400, top: 0, bottom: 28, width: 400 }) };
    Object.defineProperty(el, "renderRoot", { value: { querySelector: () => ({ shadowRoot: { querySelector: () => bar } }) }, configurable: true });
    el._tipMove({ pointerType: "mouse", buttons: 0, clientX: 150, clientY: 10 }); // 150/400 of 240 min from 7 h = 8:15
    expect(el._tip).toBe(0);
    el._tipMove({ pointerType: "mouse", buttons: 0, clientX: 350, clientY: 10 }); // 10:30: nothing there
    expect(el._tip).toBeNull();
    el._tipMove({ pointerType: "mouse", buttons: 0, clientX: 100, clientY: 10 }); // 8:00 sharp is on the line of "now" (8:00)
    expect(el._tip).toBe("now");
  });
  it("edited: the pointer maths stay on the whole day, the window is ignored and the bar says why", () => {
    const el = mk([A], { window: win, zoomable: true, editing: true });
    const tpl = el.render();
    expect(attributes(tpl, ".window")).toEqual([null]);
    expect(attributes(tpl, "?zoomable")).toEqual([false]);
    expect(flat(tpl)).toContain(`<p class="zoom-off" role="status">${t("en", "bar_zoom_off_editing")}</p>`);
    expect(flat(mk([A], { zoomable: true, editing: true }).render())).not.toContain("zoom-off"); // nothing to say without zoom
  });
  it("the dial: the window fills the turn, the hover and the targets follow it", () => {
    const el = mk([A], { window: win, zoomable: true, view: "radial", now: 480 });
    el.spans = [{ start: 480, end: 540, label: "Open", color: "#0f0", marker: false }, { start: 100, end: 200, label: "Night", color: "#00f", marker: false }];
    const tpl = el.render();
    expect(attributes(tpl, ".window")).toEqual([win]);
    const targets = flat(tpl).match(/class="tip-target"/g) ?? [];
    expect(targets).toHaveLength(2); // "Night" is outside the window: no target; the span and "now" remain
    const face = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 320, height: 320 }) };
    Object.defineProperty(el, "renderRoot", { value: { querySelector: () => face }, configurable: true });
    el._tipMove({ pointerType: "mouse", buttons: 0, clientX: 160 + 112 * Math.sin(Math.PI / 4), clientY: 160 - 112 * Math.cos(Math.PI / 4) });
    expect(el._tip).not.toBeUndefined();
  });
  it("a pinch cancels the press that the first finger started", () => {
    const el = mk([A], { zoomable: true });
    el._press = { id: 1, x: 0, y: 0, fired: false, mouse: false, timer: 5 };
    handlers(el.render()).find((h) => h.event === "zoom-gesture")!.fn.call(el);
    expect(el._press).toBeUndefined();
  });
});

describe("the week of the schedule dialog", () => {
  it("shares one window between the days and starts again for another device", () => {
    const w: any = new WpSchedule();
    w.hass = { language: "en", states: {}, config: { time_zone: "UTC" } };
    w.requestUpdate = vi.fn();
    w._weekSpans = () => [];
    w._weekHasOff = () => true;
    Object.defineProperty(w, "_eid", { get: () => w._fake ?? "cover.a" });
    const render = () => w._renderWeek();
    const bars = () => windows(render()).slice(0, 8); // the seven days and the day off; the last one is the zoom tools
    expect(bars()).toEqual(Array(8).fill(null));
    sendTo(render(), win);
    expect(bars()).toEqual(Array(8).fill(win));
    expect(flat(render())).toContain("wp-zoom-tools");
    w._fake = "cover.b";
    expect(bars()).toEqual(Array(8).fill(null));
  });
});
