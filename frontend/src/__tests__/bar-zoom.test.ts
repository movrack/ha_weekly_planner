import { describe, expect, it } from "vitest";
import {
  MIN_SPAN, axisTicks, clampWindow, dialAngle, dialMinute, dialMinuteAtAngle, dialTurn, labelFits, minutePct, minuteUnder,
  panBy, panByFraction, pinchZoom, resetWindow, sameWindow, spanOf, wheelScale, windowLabel, zoomAnnouncement, zoomAround, zoomStep,
} from "../bar-zoom";

const w = (from: number, to: number) => ({ from, to });

describe("clampWindow", () => {
  it("keeps a valid window and maps the whole day or empty to null", () => {
    expect(clampWindow(w(420, 660))).toEqual(w(420, 660));
    expect(clampWindow(null)).toBeNull();
    expect(clampWindow(undefined)).toBeNull();
    expect(clampWindow(w(0, 1440))).toBeNull();
    expect(clampWindow(w(-100, 2000))).toBeNull();
  });
  it("pushes the window back inside 0..1440", () => {
    expect(clampWindow(w(-120, 60))).toEqual(w(0, 180));
    expect(clampWindow(w(1300, 1600))).toEqual(w(1140, 1440));
  });
  it("enforces the minimum span", () => {
    expect(clampWindow(w(600, 610))).toEqual(w(600, 600 + MIN_SPAN));
    expect(clampWindow(w(1430, 1440))).toEqual(w(1440 - MIN_SPAN, 1440));
  });
  it("rejects invalid input and swaps from > to", () => {
    expect(clampWindow(w(NaN, 100))).toBeNull();
    expect(clampWindow(w(0, Infinity))).toBeNull();
    expect(clampWindow(w(660, 420))).toEqual(w(420, 660));
    expect(clampWindow(w(-50, -10))).toEqual(w(0, MIN_SPAN));
  });
});

describe("zoomAround / pinch / steps", () => {
  it("zooms in around the centre", () => {
    expect(zoomAround(null, 2, 0.5)).toEqual(w(360, 1080));
  });
  it("keeps the anchored minute under the finger", () => {
    const z = zoomAround(w(360, 1080), 2, 0.25)!;
    expect(z.from + 0.25 * (z.to - z.from)).toBeCloseTo(360 + 0.25 * 720);
    expect(z.to - z.from).toBeCloseTo(360);
  });
  it("anchors at the left and right edges", () => {
    expect(zoomAround(null, 4, 0)).toEqual(w(0, 360));
    expect(zoomAround(null, 4, 1)).toEqual(w(1080, 1440));
  });
  it("never goes below the minimum span nor above the day", () => {
    expect(spanOf(zoomAround(null, 1000, 0.5))).toBe(MIN_SPAN);
    expect(zoomAround(w(600, 700), 100, 0.5)).toEqual(w(620, 680));
    expect(zoomAround(w(300, 900), 0.01, 0.3)).toBeNull();
    expect(zoomAround(null, 0.5, 0.5)).toBeNull();
  });
  it("ignores invalid scales and treats a bad anchor as the centre", () => {
    expect(zoomAround(w(300, 900), NaN, 0.5)).toEqual(w(300, 900));
    expect(zoomAround(w(300, 900), -2, 0.5)).toEqual(w(300, 900));
    expect(zoomAround(w(300, 900), 2, NaN)).toEqual(w(450, 750));
    expect(zoomAround(w(300, 900), 2, 7)).toEqual(w(600, 900));
  });
  it("pinch is a scale with an anchor fraction", () => {
    expect(pinchZoom(null, 2, 0.5)).toEqual(zoomAround(null, 2, 0.5));
    expect(pinchZoom(w(300, 900), 0.5, 0.5)).toEqual(w(0, 1200));
  });
  it("steps in, out, and does nothing for 0", () => {
    const inn = zoomStep(null, 1)!;
    expect(spanOf(inn)).toBeCloseTo(1440 / 1.5);
    expect(zoomStep(inn, -1)).toBeNull();
    expect(zoomStep(w(300, 900), 0)).toEqual(w(300, 900));
    expect(zoomStep(w(300, 900), 0)).not.toBeNull();
    expect(zoomStep(null, 0)).toBeNull();
    expect(zoomStep(null, 1, 0)!.from).toBe(0);
  });
  it("wheel scale is >1 up, <1 down, 1 when invalid", () => {
    expect(wheelScale(-100)).toBeGreaterThan(1);
    expect(wheelScale(100)).toBeLessThan(1);
    expect(wheelScale(0)).toBe(1);
    expect(wheelScale(NaN)).toBe(1);
    expect(wheelScale(1e6)).toBe(wheelScale(400));
  });
});

describe("pan and reset", () => {
  it("pans in minutes and stays inside the day", () => {
    expect(panBy(w(420, 660), 60)).toEqual(w(480, 720));
    expect(panBy(w(420, 660), -1000)).toEqual(w(0, 240));
    expect(panBy(w(420, 660), 5000)).toEqual(w(1200, 1440));
  });
  it("pans by a fraction of the width", () => {
    expect(panByFraction(w(420, 660), 0.5)).toEqual(w(540, 780));
    expect(panByFraction(w(420, 660), -0.5)).toEqual(w(300, 540));
  });
  it("does nothing on the whole day or with invalid input", () => {
    expect(panBy(null, 100)).toBeNull();
    expect(panByFraction(null, 0.5)).toBeNull();
    expect(panBy(w(420, 660), NaN)).toEqual(w(420, 660));
    expect(panByFraction(w(420, 660), NaN)).toEqual(w(420, 660));
  });
  it("resets to the whole day", () => {
    expect(resetWindow()).toBeNull();
  });
});

describe("shared window", () => {
  it("gives every row the same positions", () => {
    const shared = w(420, 660);
    const rows = [[480, 540], [500, 600], [0, 100]];
    const a = rows.map(([s]) => minutePct(shared, s));
    const b = rows.map(([s]) => minutePct(w(420, 660), s));
    expect(a).toEqual(b);
  });
  it("compares windows, null equals the whole day", () => {
    expect(sameWindow(null, w(0, 1440))).toBe(true);
    expect(sameWindow(w(420, 660), w(420, 660))).toBe(true);
    expect(sameWindow(w(420, 660), w(420, 720))).toBe(false);
    expect(sameWindow(null, w(420, 660))).toBe(false);
    expect(sameWindow(w(420, 660), null)).toBe(false);
  });
  it("spanOf", () => {
    expect(spanOf(null)).toBe(1440);
    expect(spanOf(w(420, 660))).toBe(240);
  });
});

describe("minutePct / minuteUnder", () => {
  it("converts to a percentage of the window", () => {
    expect(minutePct(null, 720)).toBe(50);
    expect(minutePct(w(420, 660), 540)).toBe(50);
    expect(minutePct(w(420, 660), 420)).toBe(0);
    expect(minutePct(w(420, 660), 660)).toBe(100);
  });
  it("is null outside, or clamped to the edge", () => {
    expect(minutePct(w(420, 660), 300)).toBeNull();
    expect(minutePct(w(420, 660), 700)).toBeNull();
    expect(minutePct(w(420, 660), 300, true)).toBe(0);
    expect(minutePct(w(420, 660), 700, true)).toBe(100);
    expect(minutePct(null, NaN)).toBeNull();
  });
  it("gives the minute under a fraction", () => {
    expect(minuteUnder(w(420, 660), 0.5)).toBe(540);
    expect(minuteUnder(null, 0.25)).toBe(360);
    expect(minuteUnder(null, 9)).toBe(1440);
  });
});

describe("axisTicks", () => {
  it("follows the zoom with finer steps", () => {
    const full = axisTicks(null);
    const zoomed = axisTicks(w(420, 660));
    expect(full.step).toBe(180);
    expect(full.ticks).toEqual([0, 180, 360, 540, 720, 900, 1080, 1260, 1440]);
    expect(zoomed.step).toBeLessThan(full.step);
    expect(zoomed.ticks.every((m) => m >= 420 && m <= 660 && m % zoomed.step === 0)).toBe(true);
    expect(axisTicks(w(420, 480)).step).toBe(10);
  });
  it("accepts a label budget", () => {
    expect(axisTicks(null, 4).step).toBe(360);
  });
});

describe("labels", () => {
  it("writes the window in French and English", () => {
    expect(windowLabel("fr", w(420, 660))).toBe("7 h – 11 h");
    expect(windowLabel("en", w(420, 660))).toContain("–");
    expect(windowLabel("fr", null)).toBe("");
  });
  it("announces the state", () => {
    expect(zoomAnnouncement("fr", w(420, 660))).toBe("Zoom : 7 h – 11 h");
    expect(zoomAnnouncement("en", w(420, 660))).toMatch(/^Zoomed: /);
    expect(zoomAnnouncement("fr", null)).toBe("Journée entière affichée");
    expect(zoomAnnouncement("en", null)).toBe("Whole day shown");
  });
});

describe("labelFits", () => {
  it("depends on the zoom", () => {
    expect(labelFits(null, 480, 540, 300, 40)).toBe(false);
    expect(labelFits(w(420, 660), 480, 540, 300, 40)).toBe(true);
  });
  it("counts only the visible part of the segment", () => {
    expect(labelFits(w(420, 660), 400, 440, 300, 40)).toBe(false);
    expect(labelFits(w(420, 660), 0, 1440, 300, 40)).toBe(true);
    expect(labelFits(w(420, 660), 0, 300, 300, 1)).toBe(false);
  });
  it("is false for invalid input", () => {
    expect(labelFits(null, NaN, 100, 300, 10)).toBe(false);
    expect(labelFits(null, 0, 100, 0, 10)).toBe(false);
  });
});

describe("dial", () => {
  it("keeps the current behaviour without a window", () => {
    expect(dialTurn(null, 360)).toBe(0.25);
    expect(dialTurn(null, 1440)).toBe(0);
    expect(dialTurn(null, 360, 720)).toBe(0.5);
    expect(dialTurn(null, -60)).toBeCloseTo(1380 / 1440);
    expect(dialMinute(null, 0.25)).toBe(360);
    expect(dialMinute(null, 0.5, 720)).toBe(360);
    expect(dialAngle(null, 720)).toBeCloseTo(Math.PI);
    expect(dialMinuteAtAngle(null, Math.PI / 2)).toBeCloseTo(360);
  });
  it("makes the window fill the turn", () => {
    expect(dialTurn(w(420, 660), 420)).toBe(0);
    expect(dialTurn(w(420, 660), 540)).toBe(0.5);
    expect(dialTurn(w(420, 660), 660)).toBe(1);
    expect(dialTurn(w(420, 660), 100)).toBeNull();
    expect(dialTurn(w(420, 660), NaN)).toBeNull();
    expect(dialAngle(w(420, 660), 540)).toBeCloseTo(Math.PI);
    expect(dialAngle(w(420, 660), 100)).toBeNull();
    expect(dialMinute(w(420, 660), 0.5)).toBe(540);
    expect(dialMinuteAtAngle(w(420, 660), Math.PI)).toBeCloseTo(540);
  });
  it("round-trips and handles bad angles", () => {
    const win = w(420, 660);
    for (const m of [420, 500, 600, 660]) expect(dialMinute(win, dialTurn(win, m)!)).toBeCloseTo(m);
    expect(dialMinuteAtAngle(win, -Math.PI)).toBeCloseTo(540);
    expect(dialMinuteAtAngle(win, NaN)).toBe(420);
    expect(dialMinute(null, NaN)).toBe(720);
  });
});
