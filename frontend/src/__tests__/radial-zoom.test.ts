import { describe, expect, it } from "vitest";
import { WpRadialDay, radialHoverTarget } from "../components/radial-day";
import { radialPointerMinute, radialDelta, radialPosition, radialSegments } from "../radial";
import { zoomAnnouncement } from "../bar-zoom";
import { flat } from "./helpers/tpl";

const win = { from: 420, to: 660 };
const sp = (over: any = {}) => ({ start: 480, end: 600, color: "#00f", label: "Open", ...over });
const html = (el: any) => flat(el.render()).replace(/\s+/g, " ");
const dial = (props: any) => Object.assign(new WpRadialDay() as any, { lang: "en", ...props });
const rect = { left: 0, top: 0, width: 320, height: 320 };

describe("radial zoom (issue #126)", () => {
  it("without a window: unchanged", () => {
    expect(radialSegments([sp()], false, null)).toEqual(radialSegments([sp()], false));
    expect(radialPosition(360, false, false, null)).toEqual(radialPosition(360));
    expect(radialPointerMinute(160, 0, rect, false, null)).toBe(radialPointerMinute(160, 0, rect));
    expect(html(dial({ spans: [sp()], window: null }))).toBe(html(dial({ spans: [sp()] })));
  });

  it("the window fills the turn; segments are clipped and outside ones dropped", () => {
    const [a] = radialSegments([sp()], false, win);
    expect(a.offset).toBeCloseTo(0.25);
    expect(a.fraction).toBeCloseTo(0.5);
    const [c] = radialSegments([sp({ start: 300, end: 900 })], false, win);
    expect([c.start, c.end, c.offset, c.fraction]).toEqual([420, 660, 0, 1]);
    expect(radialSegments([sp({ start: 700, end: 800 }), sp({ marker: true, start: 100, end: 100 })], false, win)).toEqual([]);
    expect(radialSegments([sp({ marker: true, start: 540, end: 540 })], false, win)[0].offset).toBeCloseTo(0.5);
  });

  it("radial_12h with a window uses ONE ring (the whole turn)", () => {
    const segs = radialSegments([sp({ start: 300, end: 900 })], true, win);
    expect(segs).toHaveLength(1);
    expect(segs[0].ring).toBe(0);
    const out = html(dial({ spans: [sp()], double: true, window: win, now: 540 }));
    expect(out.match(/class="track"/g)).toHaveLength(1);
    expect(out).not.toContain('class="rings"');
    expect(html(dial({ spans: [sp()], double: true })).match(/class="track"/g)).toHaveLength(2);
  });

  it("ticks and labels follow the window; the clock and the accessible name too", () => {
    const out = html(dial({ spans: [sp()], window: win, now: 540 }));
    expect(out).toContain(">7 am</text>");
    expect(out).toContain(">9 am</text>");
    expect(out).toContain(zoomAnnouncement("en", win));
    expect(out).not.toContain(">00</text>");
    // outside now: no marker
    expect(html(dial({ spans: [sp()], window: win, now: 900 }))).not.toContain("mdi:clock-outline");
    expect(html(dial({ spans: [sp()], window: win, now: 540 }))).toContain("mdi:clock-outline");
  });

  it("geometry: position, pointer minute, delta and hover use the window", () => {
    const top = radialPosition(420, false, false, win);
    expect(top.x).toBeCloseTo(160); expect(top.y).toBeCloseTo(48);
    const right = radialPosition(480, false, false, win);
    expect(right.x).toBeCloseTo(272); expect(right.y).toBeCloseTo(160);
    expect(radialPointerMinute(272, 160, rect, false, win)).toBeCloseTo(480);
    expect(radialDelta(160, 0, 320, 160, rect, false, win)).toBeCloseTo(60);
    // hover: at 3 o'clock the minute is 480 (in the span); the unzoomed dial would say 360
    expect(radialHoverTarget([sp()], null, false, 272, 160, rect, win)).toBe(0);
    expect(radialHoverTarget([sp()], null, false, 272, 160, rect)).toBeNull();
    expect(radialHoverTarget([sp({ start: 700, end: 800 })], null, true, 272, 160, rect, win)).toBeNull();
    expect(radialHoverTarget([sp()], 480, false, 272, 160, rect, win)).toBe("now");
  });
});
