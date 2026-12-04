import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WpZoomTools, SAY_MS, forgetZoomHelp } from "../components/zoom-tools";
import { WpDayBar } from "../components/day-bar";
import { WpRadialDay } from "../components/radial-day";
import { ZoomController } from "../bar-zoom-controller";
import { anySeen, dialText, rangeText, roundQuarter, spanText, windowLabel } from "../bar-zoom";
import { t } from "../i18n";
import { flat, handlers } from "./helpers/tpl";
import { mk, useBarEditorGlobals } from "./helpers/bar-editor";
import { wednesdayCard as card, uniformProgram as program, listCard, simpleProgram, stubBrowser, unstubBrowser } from "./helpers/planner-card";

// Corrections of the reviews of the zoom (issue #126): ally (keyboard, targets, announcements) and mamy (360 px captures).
const win = { from: 420, to: 660 };
const html = (el: any) => flat(el.render()).replace(/\s+/g, " ");
const tools = (w: any, lang = "en", heading = "") => { const el: any = new WpZoomTools(); Object.assign(el, { lang, window: w, heading }); el.dispatchEvent = vi.fn(); return el; };
const sent = (el: any) => el.dispatchEvent.mock.calls.map(([e]: any) => e.detail.window);

describe("zoom tools: buttons, texts and announcements", () => {
  beforeEach(() => { forgetZoomHelp(); vi.useFakeTimers(); });
  afterEach(() => vi.useRealTimers());

  it("zoom in / out / reset are named with visible text, in French and English", () => {
    const en = html(tools(win)), fr = html(tools(win, "fr"));
    for (const [txt, key] of [["Zoom in", "bar_zoom_in"], ["Zoom out", "bar_zoom_out"], ["Show the whole day", "bar_zoom_reset"]]) {
      expect(en).toContain(`<span>${txt}</span>`);
      expect(t("en", key as any)).toBe(txt);
    }
    expect(fr).toContain("<span>Zoom avant</span>");
    expect(fr).toContain("<span>Zoom arrière</span>");
    expect(fr).toContain("<span>Revenir à toute la journée</span>");
    expect(html(tools(null, "fr"))).toContain("Journée entière affichée");
  });
  it("a greyed button is aria-disabled, never disabled, and its click does nothing", () => {
    const el = tools(null);
    const out = flat(el.render());
    expect(out).not.toMatch(/[ ?]disabled/);
    handlers(el.render()).filter((h) => h.event === "click").forEach((h) => h.fn());
    // whole day: only "zoom in" acts
    expect(sent(el)).toHaveLength(1);
    const narrow = tools({ from: 600, to: 660 });
    handlers(narrow.render()).filter((h) => h.event === "click").forEach((h) => h.fn());
    expect(sent(narrow)).toHaveLength(2); // out and reset act, in does not
    expect(flat(narrow.render())).toContain("Closest zoom reached");
  });
  it("the greyed style and the targets: 44 px high, 8 px apart, wrap, contrasted border", () => {
    const css = String((WpZoomTools as any).styles.cssText ?? (WpZoomTools as any).styles);
    expect(css).toContain("[aria-disabled=true]");
    expect(css).toContain("min-height: 44px");
    expect(css).toMatch(/\.zrow \{[^}]*flex-wrap: wrap[^}]*gap: 8px/);
    expect(css).toContain("var(--secondary-text-color)");
    expect(css).not.toContain(":disabled");
  });
  it("the range is a sentence, at least 14 px, rounded to 15 minutes for display only", () => {
    expect(rangeText("en", { from: 420, to: 840 })).toBe("Showing 7 am to 2 pm");
    expect(rangeText("fr", { from: 420, to: 840 })).toBe("Vous voyez de 7 h à 14 h");
    expect(rangeText("fr", { from: 421, to: 851 })).toBe("Vous voyez de 7 h à 14 h 15");
    expect(rangeText("fr", null)).toBe("");
    expect(roundQuarter(7.4 * 60 + 5)).toBe(450);
    expect(windowLabel("fr", { from: 421, to: 647 })).toBe("7 h – 10 h 45");
    expect(rangeText("fr", { from: 1000, to: 1440 })).toContain("24 h");
    const css = String((WpZoomTools as any).styles.cssText ?? (WpZoomTools as any).styles);
    expect(css).toMatch(/\.zwin \{[^}]*font-size: 0\.875rem/);
    expect(css).not.toMatch(/\.zwin \{[^}]*color/);
    expect(html(tools({ from: 421, to: 851 }))).toContain("Showing 7 am to 2:15 pm");
  });
  it("the live region speaks once, 500 ms after the last change", () => {
    const el = tools(null);
    el.willUpdate(new Map([["window", undefined]]));
    expect(html(el)).toContain('aria-live="polite"></span>');
    el.window = win; el.willUpdate(new Map([["window", null]]));
    vi.advanceTimersByTime(SAY_MS - 1);
    el.window = { from: 480, to: 660 }; el.willUpdate(new Map([["window", win]])); // the gesture goes on
    vi.advanceTimersByTime(SAY_MS - 1);
    expect(el._said).toBe("");
    vi.advanceTimersByTime(1);
    expect(el._said).toBe("Showing 8 am to 11 am");
    el.window = null; el.willUpdate(new Map([["window", {}]]));
    vi.advanceTimersByTime(SAY_MS);
    expect(el._said).toBe(t("en", "bar_zoom_full"));
    el.disconnectedCallback();
  });
  it("one help sentence under the tools while not zoomed, gone once somebody has zoomed", () => {
    const help = t("en", "bar_zoom_help");
    expect(t("fr", "bar_zoom_help")).toBe("Pincez la barre ou touchez Zoom avant pour voir plus de détails");
    expect(help).toBe("Pinch the bar or tap Zoom in to see more detail");
    const el = tools(null);
    el.willUpdate(new Map([["window", undefined]]));
    expect(html(el).split(help)).toHaveLength(2);
    const z = tools(win);
    z.willUpdate(new Map([["window", null]]));
    expect(html(z)).not.toContain(help);
    expect(html(tools(null))).not.toContain(help); // learned
  });
  it("the Week tools carry a title", () => {
    const out = html(tools(null, "en", "Week zoom"));
    expect(out).toContain('<p class="zhead">Week zoom</p>');
    expect(out).toContain("aria-label=Week zoom");
    expect(t("fr", "bar_zoom_week")).toBe("Zoom de la semaine");
  });
});

describe("empty window message", () => {
  beforeEach(() => vi.stubGlobal("ResizeObserver", undefined));
  const bar = (spans: any[], props: any = {}) => Object.assign(new WpDayBar() as any, { lang: "en", spans, _width: 1000, ...props });
  const sp = (o: any = {}) => ({ start: 900, end: 1000, color: "#00f", label: "Open", ...o });

  it("the bar says so under it when nothing of it is in the window, in both languages", () => {
    expect(html(bar([sp()], { window: win }))).toContain('<p class="empty">Nothing planned in this part of the day</p>');
    expect(html(bar([sp()], { window: win, lang: "fr" }))).toContain("Rien de prévu dans cette partie de la journée");
    expect(html(bar([], { window: win }))).toContain('class="empty"');
  });
  it("no message when something is visible or when the whole day is shown", () => {
    expect(html(bar([sp({ start: 480, end: 500 })], { window: win }))).not.toContain('class="empty"');
    expect(html(bar([sp({ marker: true, start: 500, end: 500 })], { window: win }))).not.toContain('class="empty"');
    expect(html(bar([sp()]))).not.toContain('class="empty"');
    expect(anySeen([sp()], null)).toBe(true);
    expect(anySeen([sp()], win)).toBe(false);
  });
  it("the dial says so too", () => {
    const d = (spans: any[]) => Object.assign(new WpRadialDay() as any, { lang: "en", spans, window: win });
    expect(html(d([sp()]))).toContain('<p class="empty">Nothing planned in this part of the day</p>');
    expect(html(d([sp({ start: 480, end: 500 })]))).not.toContain('class="empty"');
  });
});

describe("keyboard", () => {
  useBarEditorGlobals();
  const KEYS = "+ - 0 ArrowLeft ArrowRight";
  const A = { id: "a", label: "l", start: { time: "08:00" }, end: { time: "09:00" } };

  it("the focusable zone of a zoomable bar or dial announces the keys and a short description", () => {
    for (const view of ["bar", "radial"]) {
      const out = flat(mk([A], { zoomable: true, view }).render());
      expect(out).toContain('tabindex=0');
      expect(out).toContain(`aria-keyshortcuts=${KEYS}`);
      expect(out).toContain("+ − zoom, ← → move, 0 back to the whole day");
    }
    expect(t("fr", "bar_zoom_keys")).toBe("+ − zoom, ← → déplacer, 0 revenir à la journée entière");
    expect(flat(mk([A], { zoomable: false }).render())).not.toContain("aria-keyshortcuts=+");
    expect(flat(mk([A], { zoomable: true, editing: true }).render())).not.toContain("aria-keyshortcuts=+");
    // read only: still focusable, the keys are said, not "Opens the editor"
    const ro = flat(mk([A], { zoomable: true, editable: false }).render());
    expect(ro).toContain("aria-description=+ − zoom");
    expect(ro).not.toContain("Opens the editor");
  });
  it("a standalone dial puts them on its button; a passive one (inside a bar editor) does not", () => {
    const d = (passive: boolean) => Object.assign(new WpRadialDay() as any, { lang: "en", spans: [], zoomable: true, passive });
    expect(html(d(false))).toContain(`aria-keyshortcuts=${KEYS}`);
    expect(html(d(true))).not.toContain("aria-keyshortcuts=+");
  });
  it("the compare bar rows (focusable buttons) announce them; the day titles do not", () => {
    const c = card([program("p1", "Volet", ["cover.a"])]);
    const out = flat(c._compare([c._data.programs], false));
    expect(out).toContain(`aria-keyshortcuts=${KEYS}`);
    expect(out.match(/aria-keyshortcuts=\+/g)!.length).toBe(1);
    expect(out).toContain("+ − zoom, ← → move");
  });
  it("the controller listens on the focusable parent found from the bar (it listens to the bar itself too)", () => {
    const parent: any = { addEventListener: vi.fn(), removeEventListener: vi.fn() };
    const host: any = { window: null, zoomable: true, addController: vi.fn(), zoomTrack: () => ({ left: 0, width: 100 }), closest: vi.fn(() => parent), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn() };
    const c = new ZoomController(host);
    c.hostConnected();
    expect(host.closest).toHaveBeenCalledWith("[tabindex]");
    expect(parent.addEventListener).toHaveBeenCalledWith("keydown", expect.any(Function));
    c.hostDisconnected();
    expect(parent.removeEventListener).toHaveBeenCalledWith("keydown", expect.any(Function));
  });
});

describe("Week and Compare tools", () => {
  beforeEach(stubBrowser); afterEach(unstubBrowser);

  it("Week: a title over the zoom tools of the week; Today has none", () => {
    const p = simpleProgram("p1", "Volet", ["cover.a"]);
    const c: any = listCard([p], { show_week_button: true, week_collapsed: false });
    const scope: any = { kind: "program", programId: "p1" };
    const wk = flat(c._extras(scope, "cover.a", [p]));
    expect(wk).toContain("heading=Week zoom");
    expect(flat(c._zoomTools("today|p1|cover.a"))).not.toContain("Week zoom");
  });
  it("Compare: the tools sit under the day title, right above the bars, not between the day buttons and the title", () => {
    const c = card([program("p1", "Volet", ["cover.a", "cover.b"])]);
    const out = flat(c._compare([c._data.programs], false));
    const chips = out.indexOf('role="radiogroup"');
    const title = out.indexOf('class="ctitle');
    const toolsAt = out.indexOf("<wp-zoom-tools");
    const firstBar = out.indexOf("<wp-day-bar");
    expect(chips).toBeGreaterThan(-1);
    expect(chips).toBeLessThan(title);
    expect(title).toBeLessThan(toolsAt);
    expect(toolsAt).toBeLessThan(firstBar);
    expect(out.match(/<wp-zoom-tools/g)).toHaveLength(1);
  });
});

describe("zoomed dial", () => {
  const dial = (props: any) => Object.assign(new WpRadialDay() as any, { lang: "en", spans: [], ...props });

  it("says what it shows next to the dial, with the computed values, in both languages", () => {
    expect(dialText("en", { from: 480, to: 960 })).toBe("Zoomed dial: 8 am to 4 pm, one turn = 8 hours");
    expect(dialText("fr", { from: 480, to: 960 })).toBe("Cadran zoomé : 8 h à 16 h, un tour = 8 heures");
    expect(dialText("fr", { from: 480, to: 540 })).toContain("un tour = 1 heure");
    expect(dialText("fr", { from: 480, to: 570 })).toContain("un tour = 1 h 30");
    expect(dialText("en", { from: 480, to: 570 })).toContain("one turn = 1 h 30 min");
    expect(spanText("en", 1)).toBe("0 h 15 min"); // never shorter than a quarter of an hour
    expect(dialText("en", null)).toBe("");
    expect(html(dial({ window: { from: 480, to: 960 }, spans: [{ start: 500, end: 600, color: "#00f", label: "A" }] }))).toContain('<p class="zinfo">Zoomed dial: 8 am to 4 pm, one turn = 8 hours</p>');
    expect(html(dial({}))).not.toContain("zinfo");
  });
  it("hour labels are at least 12 px on screen and clear of the ring, even a wide one at 3 and 9 o'clock", () => {
    const out = flat(dial({ lang: "fr", window: { from: 690, to: 810 } }).render()); // 11 h 30 at the top ... 13 h 30
    const labels = [...out.matchAll(/<text class="hour zhour" font-size="17" x=([\d.-]+) y=([\d.-]+) text-anchor="middle">([^<]+)</g)];
    expect(labels.length).toBeGreaterThan(3);
    for (const [, x, y, text] of labels) {
      const dx = +x - 160, dy = +y - 6 - 160;
      const r = Math.hypot(dx, dy);
      const half = text.length * 4.7;
      // the nearest point of the text box to the centre of the dial must lie outside the ring (outer radius 130)
      const nx = Math.max(0, Math.abs(dx) - half), ny = Math.max(0, Math.abs(dy) - 9);
      expect(Math.hypot(nx, ny), `${text} at ${r}`).toBeGreaterThan(131);
    }
    // 17 units on a dial drawn on 72 % of a 296 px column (a 320 px phone): 17 * 296 * 0.72 / 320 > 11.3, on 360 px: > 13
    expect(17 * (320 - 2 * 16) * 0.72 / 320).toBeGreaterThan(11);
    const css = String((WpRadialDay as any).styles.cssText ?? (WpRadialDay as any).styles);
    expect(css).toContain(".dial.zoomed { width: 72%");
    expect(flat(dial({ window: win }).render())).toContain("class=dial zoomed");
    expect(flat(dial({}).render())).toContain("class=dial>");
  });
  it("the svg is overflow visible (complete labels)", () => {
    const css = String((WpRadialDay as any).styles.cssText ?? (WpRadialDay as any).styles);
    expect(css).toMatch(/svg \{[^}]*overflow: visible/);
  });
  it("the centre shows the real hour, never 24 h, when the hour is outside the window", () => {
    const inside = html(dial({ window: win, now: 540 }));
    expect(inside).toContain('y="156" text-anchor="middle">9 am</text>');
    const outside = html(dial({ window: win, now: 900 }));
    expect(outside).toContain('y="156" text-anchor="middle">3 pm</text>');
    expect(outside).not.toContain(">midnight<");
    expect(html(dial({ window: win, now: 900, lang: "fr" }))).toContain('y="156" text-anchor="middle">15 h</text>');
    expect(html(dial({ window: win, now: 900, lang: "fr" }))).not.toContain(">24 h<");
  });
});

describe("controller: pointer events in capture phase", () => {
  it("pointerdown, pointerup and pointercancel are caught before a tip inside the bar stops them, and removed the same way", () => {
    const calls: Array<[string, unknown]> = [];
    const removed: Array<[string, unknown]> = [];
    const host: any = {
      window: null, zoomable: true, addController: vi.fn(), zoomTrack: () => ({ left: 0, width: 100 }), closest: () => null,
      addEventListener: (n: string, _f: unknown, o?: unknown) => calls.push([n, o]),
      removeEventListener: (n: string, _f: unknown, o?: unknown) => removed.push([n, o]),
      dispatchEvent: vi.fn(),
    };
    const c = new ZoomController(host);
    c.hostConnected();
    for (const n of ["pointerdown", "pointerup", "pointercancel", "click"]) expect(calls).toContainEqual([n, true]);
    expect(calls.find(([n]) => n === "pointermove")![1]).toBeUndefined(); // the move is not stopped by a tip
    c.hostDisconnected();
    for (const n of ["pointerdown", "pointerup", "pointercancel", "click"]) expect(removed).toContainEqual([n, true]);
  });
});
