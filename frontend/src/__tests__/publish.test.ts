import { beforeEach, describe, expect, it, vi } from "vitest";
import { WpPublish } from "../components/publish-section";
import { nextSettings, publishLock, publishView, revisionOf, scheduleEntityId } from "../publish";
import { strings, t } from "../i18n";
import { flat, handlers } from "./helpers/tpl";

const admin = { can_edit: true, read_only: false, is_admin: true };
const sched = { entity_id: "schedule.weekly_climate_office", state: "off", attributes: {}, last_changed: "" };

describe("publish logic", () => {
  it("names the schedule like the server", () => {
    expect(scheduleEntityId("climate.office")).toBe("schedule.weekly_climate_office");
    expect(scheduleEntityId("switch.Boiler-2")).toBe("schedule.weekly_switch_boiler_2");
  });
  it("reads the revision marker only when it is well formed", () => {
    expect(revisionOf({ ...sched, attributes: { actions: "rev-7" } })).toBe(7);
    expect(revisionOf({ ...sched, attributes: { actions: "other" } })).toBeNull();
    expect(revisionOf(undefined)).toBeNull();
  });
  it("greys the controls with a reason", () => {
    expect(publishLock(admin)).toBeNull();
    expect(publishLock({ can_edit: true, read_only: false, is_admin: false })).toBe("admin");
    expect(publishLock({ can_edit: false, read_only: false, is_admin: true })).toBe("read_only");
    expect(publishLock({ can_edit: true, read_only: true })).toBe("read_only");
    expect(publishLock(admin, true)).toBe("unsaved");
  });
  it("tells the state from the saved setting and the entity", () => {
    const states = { [sched.entity_id]: { ...sched, attributes: { actions: "rev-3" } } };
    expect(publishView(admin, "climate.office", undefined, {})).toMatchObject({ published: false, state: "off", entityId: null, revision: null });
    expect(publishView(admin, "climate.office", { include_rest: false }, {})).toMatchObject({ state: "waiting", entityId: sched.entity_id });
    expect(publishView(admin, "climate.office", { include_rest: true }, states)).toMatchObject({ state: "visible", includeRest: true, revision: 3 });
    expect(publishView(admin, "climate.office", null, states)).toMatchObject({ state: "removing", published: false, revision: null });
  });
  it("drops the rest-of-time choice when publication is turned off", () => {
    expect(nextSettings(true, true)).toEqual({ include_rest: true });
    expect(nextSettings(false, true)).toBeNull();
  });
  it("has the same keys and variables in French and English", () => {
    const keys = Object.keys(strings("en")).filter((k) => k.startsWith("pub_"));
    expect(keys.length).toBeGreaterThan(10);
    const vars = (s: unknown) => (typeof s === "string" ? (s.match(/\{\w+\}/g) ?? []).sort().join() : "");
    for (const k of keys) {
      expect(vars((strings("fr") as any)[k])).toBe(vars((strings("en") as any)[k]));
      expect((strings("fr") as any)[k]).not.toBe((strings("en") as any)[k]);
    }
    expect(t("fr", "pub_id", { id: "x" })).toContain("x");
  });
});

function make(data: any, saved: any = undefined, states: any = {}) {
  const e = new WpPublish() as any;
  e.requestUpdate = vi.fn();
  e.hass = { language: "en", locale: { language: "en" }, states, callWS: vi.fn(async (m: any) => ({ published_schedules: m.settings ? { [m.entity_id]: m.settings } : {} })) };
  e.data = { ...admin, ...data, published_schedules: saved ? { "climate.office": saved } : {} };
  e.entityId = "climate.office";
  return e;
}
beforeEach(() => { (globalThis as any).CustomEvent ??= class {}; });

describe("publish section", () => {
  it("shows only the first switch while not published, with its help", () => {
    const html = flat(make({}).render());
    expect(html).toContain("Share this device’s times");
    expect(html).toContain("Intelligent Heating Pilot");
    expect(html).not.toContain("Also share the rest of the time");
  });
  it("shows the rest-of-time switch, the limit and the entity once published", () => {
    const html = flat(make({}, { include_rest: false }, {}).render());
    expect(html).toContain("Also share the rest of the time");
    expect(html).toContain("read-only");
    expect(html).toContain("schedule.weekly_climate_office");
    expect(html).toContain("Not visible in Home Assistant yet");
  });
  it("shows the revision when the schedule is visible", () => {
    const e = make({}, { include_rest: true }, { [sched.entity_id]: { ...sched, attributes: { actions: "rev-4" } } });
    expect(flat(e.render())).toContain("Published"); expect(flat(e.render())).toContain("Revision 4");
  });
  it("saves the switch through the settings command and keeps what the server answered", async () => {
    const e = make({});
    await handlers(e.render()).filter((h) => h.event === "change")[0].fn({ target: { checked: true } });
    expect(e.hass.callWS).toHaveBeenCalledWith({ type: "weekly_planner/published_schedules/save", entity_id: "climate.office", settings: { include_rest: false } });
    expect(flat(e.render())).toContain("Also share the rest of the time");
    await handlers(e.render()).filter((h) => h.event === "change")[1].fn({ target: { checked: true } });
    expect(e.hass.callWS).toHaveBeenLastCalledWith({ type: "weekly_planner/published_schedules/save", entity_id: "climate.office", settings: { include_rest: true } });
  });
  it("greys everything with a visible reason for a non-admin, read-only or unsaved device", () => {
    for (const [data, unsaved, reason] of [[{ is_admin: false }, false, "Only Home Assistant administrators"], [{ read_only: true }, false, "Read only"], [{}, true, "Save the program first"]] as const) {
      const e = make(data, { include_rest: false }); e.unsaved = unsaved;
      const html = flat(e.render());
      expect(html).toContain(reason);
      expect(html.match(/\?disabled=/g)?.length).toBe(2);
      expect(html).toContain('aria-describedby=pub-why');
    }
  });
  it("shows a refusal and keeps the saved state", async () => {
    const e = make({}, { include_rest: false });
    e.hass.callWS = vi.fn(async () => { throw { code: "unauthorized", message: "Rights refused" }; });
    await e._save(null);
    expect(flat(e.render())).toContain("Rights refused");
    expect(flat(e.render())).toContain("Also share the rest of the time");
  });
});
