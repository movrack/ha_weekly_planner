import { beforeEach, describe, expect, it, vi } from "vitest";
import { WpDayBar } from "../components/day-bar";
import { zoomAnnouncement } from "../bar-zoom";
import { flat } from "./helpers/tpl";

const bar = (spans: any[], props: any = {}, width = 1000) => {
  const el = new WpDayBar() as any;
  Object.assign(el, { lang: "en", spans, ...props });
  el._width = width;
  return el;
};
const html = (el: any) => flat(el.render()).replace(/\s+/g, " ");
const win = { from: 420, to: 660 }; // 7 h - 11 h
const sp = (over: any = {}) => ({ start: 480, end: 600, color: "#00f", label: "Open", ...over });

describe("day bar zoom (issue #126)", () => {
  beforeEach(() => vi.stubGlobal("ResizeObserver", undefined));

  it("without a window nothing changes: whole-day positions", () => {
    const out = html(bar([sp()], { now: 720 }));
    expect(out).toContain("left:33.33333333333333%;width:8.333333333333332%");
    expect(out).toContain('class="nowline" style="left:50%"');
    expect(out).not.toContain("cut");
    expect(html(bar([sp()], { window: null }))).toBe(html(bar([sp()])));
  });

  it("segments are positioned on the window and clipped to it", () => {
    const inside = html(bar([sp()], { window: win }));
    expect(inside).toContain("left:25%;width:min(50%, 75%)");
    const clipped = html(bar([sp({ start: 360, end: 900 })], { window: win }));
    expect(clipped).toContain("left:0%;width:min(100%, 100%)");
    expect(clipped).toContain("span cut");
  });

  it("an element entirely outside the window is not drawn", () => {
    const out = html(bar([sp({ start: 100, end: 200, label: "Night" }), sp({ label: "Day" })], { window: win, now: 900 }));
    expect(out).not.toContain('title=Night');
    expect(out).toContain("title=Day");
    expect(out).not.toContain("nowline");
    const mk = html(bar([sp({ marker: true, start: 1000, end: 1000, startSun: "up", startSpec: { sun: "sunrise" } })], { window: win }));
    expect(mk).not.toContain("sunic");
    expect(mk).not.toContain('class="span');
  });

  it("the now line, the sun icons and the anticipation follow the window", () => {
    const out = html(bar([sp({ startSun: "up", startSpec: { sun: "sunrise" }, lead: 440, noLead: true })], { window: win, now: 540 }));
    expect(out).toContain('class="nowline" style="left:50%"');
    expect(out).toContain("clamp(16px, 25%");
    expect(out).toMatch(/class="lead[^"]*" aria-hidden="true" style="left:8.33\d*%;width:16.66\d*%/);
    expect(out).toContain('class="nolead"');
    // lead partly before the window: clipped to its left edge
    expect(html(bar([sp({ lead: 300 })], { window: win }))).toMatch(/class="lead[^"]*" aria-hidden="true" style="left:0%;width:25%/);
  });

  it("a label that did not fit on the whole day appears when zoomed", () => {
    const s = sp({ start: 480, end: 540, label: "Comfort" });
    expect(bar([s]).visibleText()).toBe(""); // 60 min of 1000 px = 41 px
    expect(bar([s], { window: { from: 420, to: 660 } }).visibleText()).toBe("Comfort");
  });

  it("the hour axis gets finer when zoomed", () => {
    const whole = html(bar([], { showHours: true }));
    expect(whole.match(/<span class="" style="left/g)).toBeNull();
    const fine = html(bar([], { showHours: true, window: win }));
    expect(fine).toContain("7 am");
    expect(fine).toContain("8 am");
    expect(fine).toContain("11 am");
    expect(fine.match(/<span /g)!.length).toBeGreaterThan(whole.match(/<span /g)!.length);
    expect(fine).toContain('class=zl');
    expect(whole).not.toContain('class=z');
  });

  it("the accessible name mentions the window", () => {
    const el = bar([sp()], { window: win });
    expect(html(el)).toContain(`aria-label=${zoomAnnouncement("en", win)}. Open`);
    expect(html(bar([sp()]))).not.toContain(zoomAnnouncement("en", win));
  });
});
