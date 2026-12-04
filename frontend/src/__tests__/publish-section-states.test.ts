import { beforeEach, describe, expect, it, vi } from "vitest";
import { WpPublish } from "../components/publish-section";
import { flat, handlers, valuesAfter } from "./helpers/tpl";

const base = { can_edit: true, read_only: false, is_admin: true, programs: [], labels: [], status: {} };

function make(data: any = {}, callWS?: any) {
  const e = new WpPublish() as any;
  e.requestUpdate = vi.fn();
  e.hass = { language: "en", locale: { language: "en" }, states: {}, callWS: callWS ?? vi.fn(async () => ({})) };
  e.data = { ...base, ...data };
  e.entityId = "climate.office";
  return e;
}
beforeEach(() => { (globalThis as any).CustomEvent ??= class {}; });

describe("publish section, more states", () => {
  it("draws nothing without data or without a device", () => {
    const e = make(); e.data = undefined;
    expect(flat(e.render())).toBe("");
    const f = make(); f.entityId = "";
    expect(flat(f.render())).toBe("");
  });
  it("shows the removing state while the entity stays after the publication is off", () => {
    const e = make();
    e.hass.states = { "schedule.weekly_climate_office": { entity_id: "schedule.weekly_climate_office", state: "off", attributes: {}, last_changed: "" } };
    const html = flat(e.render());
    expect(html).toContain("schedule.weekly_climate_office");
    expect(html).not.toContain("Include the rest of the time");
  });
  it("removes the publication when the switch is turned off, and shows the saved status", async () => {
    const e = make({ published_schedules: { "climate.office": { include_rest: true } } });
    e.hass.callWS = vi.fn(async () => ({}));
    await handlers(e.render()).filter((h) => h.event === "change")[0].fn({ target: { checked: false } });
    expect(e.hass.callWS).toHaveBeenCalledWith({ type: "weekly_planner/published_schedules/save", entity_id: "climate.office", settings: null });
    expect(e._local).toBeNull();
    expect(e._status).not.toBe("");
  });
  it("keeps the sent settings when the server answers without the list", async () => {
    const e = make({}, vi.fn(async () => undefined));
    await e._save({ include_rest: true });
    expect(e._local).toEqual({ include_rest: true });
  });
  it("ignores a second save while one is running", async () => {
    let release!: () => void;
    const e = make({}, vi.fn(() => new Promise((r) => { release = () => r({}); })));
    const first = e._save({ include_rest: false });
    await e._save({ include_rest: true });
    expect(e.hass.callWS).toHaveBeenCalledTimes(1);
    expect(valuesAfter(e.render(), "?disabled=")).toContain(true);
    release(); await first;
    expect(e._busy).toBe(false);
  });
  it("clears the status after three seconds and the error after a good save", async () => {
    vi.useFakeTimers();
    try {
      const e = make();
      e._error = "old";
      await e._save({ include_rest: false });
      expect(e._error).toBe("");
      expect(e._status).not.toBe("");
      vi.advanceTimersByTime(3100);
      expect(e._status).toBe("");
    } finally { vi.useRealTimers(); }
  });
  it("drops its local copy once the live data says the same, and keeps it otherwise", async () => {
    const e = make();
    await e._save({ include_rest: true });
    e.data = { ...base, published_schedules: { "climate.office": { include_rest: false } } };
    e.willUpdate(new Map([["data", 1]]));
    expect(e._local).toEqual({ include_rest: true });
    e.data = { ...base, published_schedules: { "climate.office": { include_rest: true } } };
    e.willUpdate(new Map([["data", 1]]));
    expect(e._local).toBeUndefined();
    e.willUpdate(new Map([["hass", 1]])); // another property: nothing happens
    expect(e._local).toBeUndefined();
  });
  it("a removal is confirmed by the live data too", async () => {
    const e = make({ published_schedules: { "climate.office": { include_rest: true } } });
    await e._save(null);
    e.data = { ...base, published_schedules: {} };
    e.willUpdate(new Map([["data", 1]]));
    expect(e._local).toBeUndefined();
  });
});
