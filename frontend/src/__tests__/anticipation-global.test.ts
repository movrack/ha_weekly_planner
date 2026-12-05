import { beforeEach, describe, expect, it, vi } from "vitest";
import { WpAnticipation } from "../components/anticipation-section";
import { NO_DEVICE } from "../anticipation";
import { flat, handlers } from "./helpers/tpl";

const dev = { entity_id: "sensor.ihp_living", thermostat: "climate.living", enabled: true, name: "IHP living" };
const program = (...ids: string[]) => ({ id: "p", name: "P", entities: ids.map((entity_id) => ({ entity_id })) });

function make(over: any = {}, ant: any = {}, canEdit = true) {
  const e = new WpAnticipation() as any;
  e.requestUpdate = vi.fn();
  e.hass = { language: "en", states: {}, callWS: vi.fn(async () => ({})) };
  e.data = { programs: [program("climate.living", "switch.lamp", "climate.living", "climate.bed")], labels: [], status: {},
    anticipation: { config: { enabled: true, max_lead_minutes: 90, ihp_devices: {} }, ihp_available: true, devices: [dev], predictions: [], ...ant }, ...over };
  e.canEdit = canEdit;
  return e;
}
const changes = (e: any) => handlers(e.render()).filter((h) => h.event === "change");
beforeEach(() => { (globalThis as any).CustomEvent ??= class {}; });

describe("global anticipation options", () => {
  it("is not offered without data, without thermostat or on an older integration", () => {
    expect(flat(make({ anticipation: undefined }).render())).toBe("");
    expect(flat(make({ programs: [program("switch.lamp")] }).render())).toBe("");
  });
  it("lists each thermostat once and shows the maximum as hours and minutes", () => {
    const html = flat(make().render());
    expect(html.match(/<select id=ant-dev-climate-living/g)?.length).toBe(1);
    expect(html).toContain("ant-dev-climate-bed");
    expect(html).not.toContain("switch-lamp");
    expect(html).toContain(".value=1 h 30");
  });
  it("opens and closes the fold from its header", () => {
    const e = make();
    expect(e._open).toBe(false);
    handlers(e.render()).find((h) => h.event === "click")!.fn();
    expect(e._open).toBe(true);
    expect(flat(e.render())).toContain("mdi:chevron-up");
  });
  it("saves the switch with the other settings kept", async () => {
    const e = make();
    await changes(e)[0].fn({ target: { checked: false } });
    expect(e.hass.callWS).toHaveBeenCalledWith({ type: "weekly_planner/anticipation",
      config: { enabled: false, max_lead_minutes: 90, ihp_devices: {} } });
    expect(e._status).not.toBe("");
    expect(e._busy).toBe(false);
  });
  it("fills the defaults of a config that has none", async () => {
    const e = make({}, { config: {} });
    await e._save({});
    expect(e.hass.callWS).toHaveBeenCalledWith({ type: "weekly_planner/anticipation", config: { enabled: false, max_lead_minutes: 60, ihp_devices: {} } });
  });
  it("greys the maximum and the devices while the switch is off, with the reason", () => {
    const html = flat(make({}, { config: { enabled: false } }).render());
    expect(html).toContain('id="ant-global-off"');
    expect(html).toContain("aria-disabled=true");
  });
  it("greys everything for a person who cannot edit, with the managers reason", () => {
    const html = flat(make({}, {}, false).render());
    expect(html).toContain('id="ant-global-ro"');
    expect(html).toContain("Reserved for managers");
    expect(html).toContain("aria-disabled=true");
    expect(html).toContain("aria-describedby=ant-global-help ant-global-ro");
  });
  it("explains why Automatic is unavailable beside the switch while it is on", () => {
    expect(flat(make({}, { ihp_available: false }).render())).toContain('id="ant-global-why"');
    expect(flat(make({}, { ihp_available: false, config: { enabled: false } }).render())).not.toContain('id="ant-global-why"');
    expect(flat(make().render())).not.toContain('id="ant-global-why"');
  });
  it("saves a valid maximum and keeps a refused text on screen with an error", async () => {
    const e = make();
    const max = () => changes(e)[1];
    max().fn({ target: { value: "2 h 15" } });
    await Promise.resolve();
    expect(e.hass.callWS).toHaveBeenCalledWith(expect.objectContaining({ config: expect.objectContaining({ max_lead_minutes: 135 }) }));
    max().fn({ target: { value: "abc" } });
    expect(e._typedMax).toBe("abc");
    expect(flat(e.render())).toContain("role=\"alert\"");
    expect(flat(e.render())).toContain(".value=abc");
    max().fn({ target: { value: "0 h 00" } }); // zero is refused too
    expect(e._typedMax).toBe("0 h 00");
    max().fn({ target: { value: "1 h" } });
    expect(e._typedMax).toBeNull();
  });
  it("chooses the IHP device of a thermostat, or none", async () => {
    const e = make();
    const first = () => changes(e).find((h) => h.before.includes("ant-dev-climate-living"))!;
    await first().fn({ target: { value: "sensor.ihp_living" } });
    expect(e.hass.callWS).toHaveBeenLastCalledWith({ type: "weekly_planner/anticipation",
      config: { enabled: true, max_lead_minutes: 90, ihp_devices: { "climate.living": "sensor.ihp_living" } } });
    await first().fn({ target: { value: NO_DEVICE } });
    expect((e.hass.callWS as any).mock.lastCall[0].config.ihp_devices["climate.living"]).toBeNull();
  });
  it("shows the device that is saved but no longer known, and the no-IHP wording", () => {
    const html = flat(make({}, { config: { enabled: true, ihp_devices: { "climate.living": "sensor.gone" } } }).render());
    expect(html).toContain("sensor.gone");
    const none = flat(make({}, { ihp_available: false, devices: [] }).render());
    expect(none).toContain("IHP");
  });
  it("shows the error of a refused save and releases the controls", async () => {
    const e = make();
    e.hass.callWS = vi.fn(async () => { throw { code: "unauthorized", message: "Rights refused" }; });
    await e._save({ enabled: true });
    expect(e._busy).toBe(false);
    expect(e._error).toContain("Rights refused");
    expect(e.requestUpdate).toHaveBeenCalled();
    expect(flat(e.render())).toContain("Rights refused");
  });
  it("does not save while another save runs or without data", async () => {
    const e = make();
    e._busy = true;
    await e._save({ enabled: false });
    expect(e.hass.callWS).not.toHaveBeenCalled();
    const f = make({ anticipation: undefined });
    await f._save({ enabled: false });
    expect(f.hass.callWS).not.toHaveBeenCalled();
  });
  it("clears the saved message after three seconds", async () => {
    vi.useFakeTimers();
    try {
      const e = make();
      await e._save({ enabled: true });
      await e._save({ enabled: true }); // restarts the timer
      expect(e._status).not.toBe("");
      vi.advanceTimersByTime(3100);
      expect(e._status).toBe("");
    } finally { vi.useRealTimers(); }
  });
});

describe("choice control, lead field", () => {
  it("is covered by anticipation.test.ts; here the typed text survives a refusal", async () => {
    const { WpAnticipationChoice } = await import("../components/anticipation-section");
    const el: any = new (WpAnticipationChoice as any)();
    const sent: unknown[] = [];
    Object.assign(el, { hass: { language: "en" }, value: { mode: "fixed", minutes: 30 } });
    el.dispatchEvent = (e: any) => { sent.push(e.detail); return true; };
    const field = () => handlers(el.render()).filter((h) => h.event === "change")[1];
    field().fn({ target: { value: "12" } });
    expect(el._typed).toBe("12");
    expect(sent).toEqual([]);
    expect(flat(el.render())).toContain("aria-invalid=true");
    field().fn({ target: { value: "0 h 45" } });
    expect(el._typed).toBeNull();
    expect(sent).toEqual([{ mode: "fixed", minutes: 45 }]);
    el.value = { mode: "automatic", minutes: 20 };
    field().fn({ target: { value: " " } }); // empty backup lead: removed
    expect(sent[sent.length - 1]).toEqual({ mode: "automatic" });
    el.value = { mode: "disabled" };
    sent.length = 0;
    el._minutes({ value: "1 h" } as any); // no lead for Off
    el.value = undefined;
    el._minutes({ value: "1 h" } as any);
    expect(sent).toEqual([]);
  });
});
