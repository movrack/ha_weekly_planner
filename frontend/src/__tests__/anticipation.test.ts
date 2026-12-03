import { beforeEach, describe, expect, it } from "vitest";
import { t } from "../i18n";
import {
  NO_DEVICE, automaticReason, deviceChoice, earlyPredictions, effectiveAnticipation, hasThermostat, leadMinutes, leadText, leadZone,
  normalizeChoice, predictionLines, isNoLead, noLeadMark, chartNoLead, noLeadText, slotPredictions, withDevice, zoneText, chartZones, isEstimate, legendKeys,
} from "../anticipation";
import { WpDayBar, scheduleBoundaries, type BarSpan } from "../components/day-bar";
import { WpAnticipation, WpAnticipationChoice } from "../components/anticipation-section";
import { mergeAdjacent } from "../edits";
import { editForDevice } from "../device-edits";
import { flat, handlers } from "./helpers/tpl";
import type { AnticipationPrediction, AnticipationView, Program, Slot } from "../types";

const view = (over: Partial<AnticipationView> = {}): AnticipationView => ({
  config: { enabled: true }, ihp_available: true, devices: [{ entity_id: "sensor.ihp_living", thermostat: "climate.living", enabled: true }],
  predictions: [], ...over,
});
const day = Date.UTC(2026, 10, 10); // 10 Nov 2026 00:00 UTC
const at = (h: number, m = 0) => new Date(day + (h * 60 + m) * 60000).toISOString();
const pred = (over: Partial<AnticipationPrediction> = {}): AnticipationPrediction => ({
  id: "p", entity_id: "climate.living", slot_id: "s1", at: at(7), start: at(6, 20), source: "ihp", active: false, ...over,
});

describe("which choice applies", () => {
  const program = (a?: Program["anticipation"]) => ({ anticipation: a });
  it("the slot overrides the program, which overrides the global switch", () => {
    expect(effectiveAnticipation(program({ mode: "fixed", minutes: 20 }), { anticipation: { mode: "disabled" } }, view())).toEqual({ choice: { mode: "disabled" }, origin: "slot" });
    expect(effectiveAnticipation(program({ mode: "fixed", minutes: 20 }), {}, view())).toEqual({ choice: { mode: "fixed", minutes: 20 }, origin: "program" });
  });
  it("follows the global switch when nothing is chosen, like the server", () => {
    expect(effectiveAnticipation(program(), null, view()).choice).toEqual({ mode: "automatic" });
    expect(effectiveAnticipation(program(), null, view({ config: { enabled: false } })).choice).toEqual({ mode: "disabled" });
    expect(effectiveAnticipation(program(), null, undefined)).toEqual({ choice: { mode: "disabled" }, origin: "global" });
  });
});

describe("why Automatic is unavailable", () => {
  it("is available with an enabled IHP device", () => expect(automaticReason(view())).toBeNull());
  it("says IHP is not installed", () => {
    expect(automaticReason(view({ ihp_available: false }))).toBe("ant_no_ihp");
    expect(automaticReason(undefined)).toBe("ant_no_ihp");
  });
  it("says no device is found, or that every device is off", () => {
    expect(automaticReason(view({ devices: [] }))).toBe("ant_ihp_no_device");
    expect(automaticReason(view({ devices: [{ entity_id: "s", thermostat: "climate.a", enabled: false }] }))).toBe("ant_ihp_off");
  });
});

describe("choice values", () => {
  it("only thermostats are anticipated", () => {
    expect(hasThermostat(["cover.a", "climate.b"])).toBe(true);
    expect(hasThermostat(["cover.a"])).toBe(false);
  });
  it("reads a lead typed as hours and minutes, 0 h 00 to 24 h 00", () => {
    expect(leadMinutes("0 h 00")).toBe(0);
    expect(leadMinutes(" 8 h 00 ")).toBe(480);
    expect(leadMinutes("0:45")).toBe(45);
    expect(leadMinutes("1h")).toBe(60);
    expect(leadMinutes("24 h 00")).toBe(1440);
    for (const bad of ["", "45", "-1", "1.5", "24 h 01", "25 h 00", "1 h 60", "abc"]) expect(leadMinutes(bad)).toBeNull();
  });
  it("shows minutes as hours and minutes", () => {
    expect(leadText(480)).toBe("8 h 00");
    expect(leadText(45)).toBe("0 h 45");
    expect(leadText(1440)).toBe("24 h 00");
  });
  it("normalizes a choice: off has no lead, fixed always has one, automatic keeps an optional backup", () => {
    expect(normalizeChoice("disabled", 30)).toEqual({ mode: "disabled" });
    expect(normalizeChoice("fixed", undefined)).toEqual({ mode: "fixed", minutes: 30 });
    expect(normalizeChoice("fixed", 0)).toEqual({ mode: "fixed", minutes: 0 });
    expect(normalizeChoice("automatic", undefined)).toEqual({ mode: "automatic" });
    expect(normalizeChoice("automatic", 15)).toEqual({ mode: "automatic", minutes: 15 });
  });
  it("maps the IHP device of a thermostat: automatic, none, or a sensor", () => {
    const cfg = { ihp_devices: { "climate.a": null, "climate.b": "sensor.b" } };
    expect(deviceChoice(cfg, "climate.a")).toBe(NO_DEVICE);
    expect(deviceChoice(cfg, "climate.b")).toBe("sensor.b");
    expect(deviceChoice(cfg, "climate.c")).toBe("");
    expect(withDevice(cfg.ihp_devices, "climate.c", "sensor.c")).toEqual({ "climate.a": null, "climate.b": "sensor.b", "climate.c": "sensor.c" });
    expect(withDevice(cfg.ihp_devices, "climate.b", "")).toEqual({ "climate.a": null });
    expect(withDevice(undefined, "climate.a", NO_DEVICE)).toEqual({ "climate.a": null });
  });
});

describe("dotted zone of a bar", () => {
  it("runs from the early start to the normal start, in minutes of the day", () => {
    expect(leadZone([pred()], "climate.living", "s1", Date.parse(at(7)), day)).toEqual({ lead: 380, active: false, estimate: false });
  });
  it("carries the running state", () => {
    expect(leadZone([pred({ active: true })], "climate.living", "s1", Date.parse(at(7)), day)?.active).toBe(true);
  });
  it("draws nothing without anticipation: no prediction, other device, other slot, other start, zero lead", () => {
    const start = Date.parse(at(7));
    expect(leadZone(undefined, "climate.living", "s1", start, day)).toBeNull();
    expect(leadZone([], "climate.living", "s1", start, day)).toBeNull();
    expect(leadZone([pred()], "climate.other", "s1", start, day)).toBeNull();
    expect(leadZone([pred()], "climate.living", "s2", start, day)).toBeNull();
    expect(leadZone([pred()], "climate.living", "s1", start + 60000, day)).toBeNull();
    expect(leadZone([pred({ start: at(7) })], "climate.living", "s1", start, day)).toBeNull(); // a zone, not the tick
    expect(leadZone([pred()], "climate.living", undefined, start, day)).toBeNull();
  });
  it("is cut at the start of the day when the early start is the day before", () => {
    const p = pred({ at: at(0, 30), start: new Date(day - 30 * 60000).toISOString() });
    expect(leadZone([p], "climate.living", "s1", Date.parse(at(0, 30)), day)).toEqual({ lead: 0, active: false, estimate: false });
  });
  it("never counts as a schedule change: the dots add no boundary", () => {
    const spans: BarSpan[] = [{ start: 360, end: 420, color: "#00f", label: "a", slotId: "a", lead: 330 }, { start: 420, end: 480, color: "#f00", label: "b", slotId: "b" }];
    expect(scheduleBoundaries(spans).map((b) => b.minute)).toEqual([420]);
  });
});

describe("slot details", () => {
  it("lists the early starts of a slot for its devices, in time order", () => {
    const list = [pred({ id: "b", at: at(18), start: at(17) }), pred({ id: "a" }), pred({ id: "c", slot_id: "s2" }), pred({ id: "d", entity_id: "climate.x" })];
    expect(slotPredictions(list, "s1", ["climate.living"]).map((p) => p.id)).toEqual(["a", "b"]);
    expect(earlyPredictions([pred(), pred({ start: at(7), source: "fixed" })])).toHaveLength(1);
  });
  it("says planned time and source, then the actual start", () => {
    const lines = predictionLines("en", pred({ actual_start: at(6, 22) }), "UTC");
    expect(lines.planned).toMatch(/^Today, the heating starts at 6:20.* to be ready at 7/);
    expect(lines.source).toBe("Source: IHP");
    expect(lines.state).not.toBe("Planned");
    expect(lines.state).toContain("6:22");
    expect(lines.active).toBe(false);
  });
  it("highlights a running anticipation, says a fixed lead in French, and a manual change", () => {
    const run = predictionLines("fr", pred({ source: "fixed", active: true, manual_until: at(7) }), "UTC");
    expect(run.active).toBe(true);
    expect(run.source).toBe("Source : anticipation fixe");
    expect(run.state).toBe("En cours");
    expect(run.manual).toContain("7 h");
    expect(predictionLines("en", pred(), "UTC").state).toBe("Planned");
    expect(predictionLines("en", pred({ completed: true, active: true }), "UTC").active).toBe(false);
  });
  it("names the zone for a screen reader", () => expect(zoneText("en", 380, 420)).toContain("6:20"));
  it("says the zone is running", () => expect(zoneText("en", 380, 420, true)).toContain("running"));
});

describe("slots with another choice are not merged, and the choice can be removed", () => {
  const slot = (id: string, start: string, end: string, extra: Partial<Slot> = {}): Slot => ({ id, start: { time: start }, end: { time: end }, label: "a", conditions: [], ...extra });
  const mins = (s: { time: string } | any) => { const [h, m] = s.time.split(":").map(Number); return h * 60 + m; };
  const ctx = { at: mins, newId: () => "x", defaultLabel: "rest" } as any;
  it("keeps two adjacent slots apart when only one has an anticipation", () => {
    expect(mergeAdjacent([slot("a", "06:00", "07:00"), slot("b", "07:00", "08:00", { anticipation: { mode: "fixed", minutes: 20 } })], ctx)).toHaveLength(2);
    expect(mergeAdjacent([slot("a", "06:00", "07:00"), slot("b", "07:00", "08:00")], ctx)).toHaveLength(1);
  });
  it("a patch with anticipation null removes the slot's own choice", () => {
    const program = { entities: [{ entity_id: "climate.a" }], profiles: [] } as unknown as Program;
    const days = [[slot("a", "06:00", "07:00", { anticipation: { mode: "disabled" } })]];
    const out = editForDevice(days, "a", "climate.a", { anticipation: null }, { devices: ["climate.a"] });
    expect(out?.days[0][0].anticipation).toBeUndefined();
    expect(program).toBeTruthy();
  });
});

describe("choice control", () => {
  beforeEach(() => {
    (globalThis as any).CustomEvent ??= class { type: string; detail: unknown; constructor(t: string, i: any) { this.type = t; this.detail = i?.detail; } };
  });
  const make = (props: Partial<WpAnticipationChoice>) => {
    const el: any = new (WpAnticipationChoice as any)();
    Object.assign(el, { hass: { language: "en" }, view: view(), ...props });
    const sent: unknown[] = [];
    el.dispatchEvent = (e: any) => { sent.push(e.detail); return true; };
    return { el, sent };
  };
  it("offers the four choices, with a label and a short help", () => {
    const html = flat(make({}).el.render());
    expect(html).toContain("<label for=ant-mode>");
    for (const text of ["Inherited from Weekly Planner", "Automatic (IHP)", "Fixed anticipation", "Off"]) expect(html).toContain(text);
    expect(html).toContain("Start the heating setting before the schedule.");
  });
  it("keeps Automatic on screen, disabled, with the reason, when IHP is not installed", () => {
    const html = flat(make({ view: view({ ihp_available: false }) }).el.render());
    expect(html).toContain("Automatic (IHP): unavailable, IHP is not installed");
    expect(html).not.toContain("hint why"); // the reason sits in the greyed option; the line shows only when Automatic is chosen
    const chosen = flat(make({ view: view({ ihp_available: false }), value: { mode: "automatic" } }).el.render());
    expect(chosen).toContain("aria-describedby=ant-why");
    expect(chosen).toContain("aria-hidden=\"true\"");
  });
  it("says Reserved for managers beside the greyed controls and links it", () => {
    const html = flat(make({ disabled: true, reason: "Reserved for managers" }).el.render());
    expect(html).toContain("Reserved for managers");
    expect(html).toContain("aria-describedby=ant-ro");
  });
  it("a slot follows its program by default; the lead field shows for a fixed lead only with its own label", () => {
    expect(flat(make({ inherit: "program" }).el.render())).toContain("Inherited from the program");
    expect(flat(make({}).el.render())).not.toContain("Anticipation (hours and minutes)");
    const html = flat(make({ value: { mode: "fixed", minutes: 25 } }).el.render());
    expect(html).toContain("Anticipation (hours and minutes)");
    expect(html).toContain("The setting starts this long before.");
    expect(flat(make({ value: { mode: "automatic" } }).el.render())).toContain("Backup anticipation (hours and minutes)");
  });
  it("sends the choice, and null to follow the parent again", () => {
    const { el, sent } = make({ value: { mode: "fixed", minutes: 25 } });
    const change = handlers(el.render()).find((h) => h.event === "change" && h.before.includes("-mode"))!;
    change.fn({ target: { value: "disabled" } });
    change.fn({ target: { value: "" } });
    change.fn({ target: { value: "automatic" } });
    expect(sent).toEqual([{ mode: "disabled" }, null, { mode: "automatic", minutes: 25 }]);
  });
  it("shows the lead as hours and minutes", () => {
    expect(flat(make({ value: { mode: "fixed", minutes: 480 } }).el.render())).toContain(".value=8 h 00");
  });
  it("refuses an invalid lead with a visible alert, keeps the typed text and sends nothing", () => {
    const { el, sent } = make({ value: { mode: "fixed", minutes: 25 } });
    const change = handlers(el.render()).find((h) => h.event === "change" && h.before.includes("-min"))!;
    change.fn({ target: { value: "25 h 00" } });
    expect(sent).toEqual([]);
    const html = flat(el.render());
    expect(html).toContain("aria-invalid=true");
    expect(html).toContain("role=\"alert\"");
    expect(html).toContain("Between 0 h 00 and 24 h 00");
    expect(html).toContain("aria-describedby=ant-min-err ant-min-help");
    expect(html).toContain(".value=25 h 00");
    change.fn({ target: { value: "0 h 00" } });
    expect(sent).toEqual([{ mode: "fixed", minutes: 0 }]);
    expect(flat(el.render())).not.toContain("role=\"alert\"");
  });
});

describe("global block", () => {
  const make = (enabled: boolean, over: Partial<AnticipationView> = {}, canEdit = true) => {
    const el: any = new (WpAnticipation as any)();
    Object.assign(el, { hass: { language: "en", states: {} }, canEdit, data: { programs: [{ entities: [{ entity_id: "climate.living" }] }], anticipation: view({ config: { enabled }, ...over }) } });
    el._open = true;
    return el;
  };
  it("greys the maximum and the devices while the switch is off, with a visible reason", () => {
    const html = flat(make(false).render());
    expect(html).toContain("Turn on anticipation to change this");
    expect(html).toContain("id=\"ant-max\"");
    expect(html.match(/disabled/g)!.length).toBeGreaterThanOrEqual(3);
    expect(html).toContain("ant-global-off");
    expect(html).toContain("1 h 00");
  });
  it("does not say Found automatically without an IHP device, and says Reserved for managers when read-only", () => {
    const html = flat(make(true, { ihp_available: false, devices: [] }, false).render());
    expect(html).toContain("No IHP device found");
    expect(html).not.toContain("Found automatically");
    expect(html).toContain("Reserved for managers");
    expect(html).toContain("ant-global-ro");
  });
  it("refuses a bad maximum with an alert and keeps the text", () => {
    const el = make(true);
    const change = handlers(el.render()).find((h) => h.event === "change" && h.before.includes("ant-max"))!;
    change.fn({ target: { value: "0 h 00" } });
    const html = flat(el.render());
    expect(html).toContain("Between 0 h 01 and 24 h 00");
    expect(html).toContain("aria-invalid=true");
  });
});

describe("estimates (IHP has not confirmed)", () => {
  const est = (over: Partial<AnticipationPrediction> = {}) => pred({ projected: true, ...over });
  it("only an IHP projection is an estimate: a fixed lead is known in advance", () => {
    expect(isEstimate(est())).toBe(true);
    expect(isEstimate(est({ source: "fixed" }))).toBe(false);
    expect(isEstimate(pred())).toBe(false);
  });
  it("marks the dotted zone of a bar as an estimate", () => {
    expect(leadZone([est()], "climate.living", "s1", Date.parse(at(7)), day)).toEqual({ lead: 380, active: false, estimate: true });
    expect(leadZone([est({ source: "fixed" })], "climate.living", "s1", Date.parse(at(7)), day)?.estimate).toBe(false);
  });
  it("names the zone as an estimate for a screen reader", () => {
    expect(zoneText("en", 380, 420, false, true)).toMatch(/^Estimated anticipation from 6:20/);
    expect(zoneText("fr", 380, 420, false, true)).toMatch(/^Estimation d’anticipation dès 6 h 20/);
    expect(zoneText("en", 380, 420)).not.toMatch(/Estimat/);
  });
  it("says it in the slot dialog: an estimate, no real time", () => {
    const lines = predictionLines("fr", est(), "UTC");
    expect(lines.estimate).toBe(true);
    expect(lines.planned).toMatch(/^Estimation : le chauffage démarrerait vers 6 h 20 pour être prêt à 7 h/);
    expect(lines.state).toBe("Estimé");
    expect(predictionLines("en", est(), "UTC").planned).toMatch(/^Estimate: the heating would start around 6:20/);
    expect(predictionLines("en", pred(), "UTC").estimate).toBe(false);
  });
  it("legend: one entry for firm dots, two when estimates are drawn, the estimate alone when nothing else", () => {
    expect(legendKeys(undefined)).toEqual([]);
    expect(legendKeys([pred({ start: at(7), source: "fixed" })])).toEqual([]);
    expect(legendKeys([pred()])).toEqual(["ant_legend"]);
    expect(legendKeys([pred(), est({ id: "e" })])).toEqual(["ant_legend_firm", "ant_legend_estimate"]);
    expect(legendKeys([est()])).toEqual(["ant_legend_estimate"]);
    expect(legendKeys([est({ start: at(7), source: "fixed" })])).toEqual([]);
  });
  it("legend texts match what is drawn, in both languages", () => {
    expect(t("fr", "ant_legend_firm")).toMatch(/^Dégradé plein/);
    expect(t("fr", "ant_legend_estimate")).toMatch(/^Dégradé pâle.*estimation/);
    expect(t("en", "ant_legend_estimate")).toMatch(/^Pale dashed gradient/);
  });
  it("the day bar draws estimates with their own class and spoken name", () => {
    const make = (leadEstimate: boolean) => {
      const el = new WpDayBar() as any;
      Object.assign(el, { lang: "en", spans: [{ start: 420, end: 480, color: "#00f", label: "Comfort", slotId: "s1", lead: 380, leadEstimate }] });
      el._width = 1440;
      return el;
    };
    const html = flat(make(true).render()).replace(/\s+/g, " ");
    expect(html).toContain('class="lead est"');
    expect(make(true)._name()).toContain("Estimated anticipation from 6:20");
    expect(flat(make(false).render())).not.toContain("lead est");
    expect(make(false)._name()).not.toContain("Estimated");
    expect(String((WpDayBar as any).styles.cssText ?? (WpDayBar as any).styles)).toMatch(/\.lead\.est[^}]*dashed/);
  });
  it("chart bands: firm and estimated, cut to the day, of this thermostat and program only", () => {
    const list = [pred({ program_id: "p1" }), est({ id: "e", program_id: "p1", at: at(18), start: at(17), label: "l1" }),
      pred({ id: "o", program_id: "p2" }), pred({ id: "x", entity_id: "climate.x", program_id: "p1" }),
      pred({ id: "n", program_id: "p1", at: at(7), start: at(7) }), pred({ id: "later", program_id: "p1", at: at(30), start: at(29) })];
    const zones = chartZones(list, "climate.living", "p1", day, day + 1440 * 60000);
    expect(zones.map((z) => [z.from, z.to, z.estimate])).toEqual([[380, 420, false], [1020, 1080, true]]);
    expect(zones[1].label).toBe("l1");
    const cut = chartZones([pred({ program_id: "p1", at: at(0, 30), start: new Date(day - 30 * 60000).toISOString() })], "climate.living", "p1", day, day + 1440 * 60000);
    expect(cut.map((z) => [z.from, z.to])).toEqual([[0, 30]]);
    expect(chartZones(undefined, "climate.living", "p1", day, day + 1)).toEqual([]);
  });
});

describe("no lead needed (IHP: the room is already warm enough)", () => {
  const none = (over: Partial<AnticipationPrediction> = {}) => pred({ start: at(7), ...over });
  const start = Date.parse(at(7));
  it("is IHP with a start equal to the normal start, never a fixed lead of 0 min", () => {
    expect(isNoLead(none())).toBe(true);
    expect(isNoLead(none({ source: "fixed" }))).toBe(false);
    expect(isNoLead(pred())).toBe(false);
  });
  it("marks the span of a matching zero-lead record, firm or estimated; nothing otherwise", () => {
    expect(noLeadMark([none()], "climate.living", "s1", start)).toEqual({ estimate: false });
    expect(noLeadMark([none({ projected: true })], "climate.living", "s1", start)).toEqual({ estimate: true });
    expect(noLeadMark([none({ source: "fixed" })], "climate.living", "s1", start)).toBeNull();
    expect(noLeadMark(undefined, "climate.living", "s1", start)).toBeNull();
    expect(noLeadMark([], "climate.living", "s1", start)).toBeNull();
    expect(noLeadMark([none()], "climate.other", "s1", start)).toBeNull();
    expect(noLeadMark([none()], "climate.living", "s2", start)).toBeNull();
    expect(noLeadMark([none()], "climate.living", "s1", start + 60000)).toBeNull();
  });
  it("legend: the tick entry only when such a mark exists, after the dots entries", () => {
    expect(legendKeys([none({ source: "fixed" })])).toEqual([]);
    expect(legendKeys([none()])).toEqual(["ant_legend_none"]);
    expect(legendKeys([pred(), none({ id: "z" })])).toEqual(["ant_legend", "ant_legend_none"]);
  });
  it("chart ticks: this thermostat and program, inside the day, firm or estimated", () => {
    const list = [none({ program_id: "p1" }), none({ id: "e", program_id: "p1", at: at(18), start: at(18), projected: true, label: "l1" }),
      none({ id: "o", program_id: "p2" }), none({ id: "f", program_id: "p1", source: "fixed" }), none({ id: "l", program_id: "p1", at: at(30), start: at(30) })];
    const ticks = chartNoLead(list, "climate.living", "p1", day, day + 1440 * 60000);
    expect(ticks.map((z) => [z.at, z.estimate])).toEqual([[420, false], [1080, true]]);
    expect(ticks[1].label).toBe("l1");
    expect(chartNoLead(undefined, "climate.living", "p1", day, day + 1)).toEqual([]);
  });
  it("accessible name, English and French", () => {
    expect(noLeadText("en", 420)).toMatch(/^No lead needed at 7.* \(the room is already warm enough\)$/);
    expect(noLeadText("en", 420, true)).toMatch(/, estimated$/);
    expect(noLeadText("fr", 420)).toBe("Pas d’avance nécessaire à 7 h (la pièce est déjà assez chaude)");
    expect(noLeadText("fr", 420, true)).toMatch(/, estimé$/);
  });
  it("slot dialog line: no real start time, state stays coherent", () => {
    const l = predictionLines("fr", none(), "UTC");
    expect(l.planned).toBe("Aucune avance nécessaire : la pièce est déjà assez chaude pour 7 h.");
    expect(l.state).toBe("Prévu");
    expect(predictionLines("fr", none({ projected: true }), "UTC").planned).toMatch(/^Estimation : aucune avance nécessaire/);
    expect(predictionLines("fr", none({ projected: true }), "UTC").state).toBe("Estimé");
    expect(predictionLines("en", none(), "UTC").planned).toMatch(/^No lead needed: the room is already warm enough for 7/);
    expect(predictionLines("en", none({ projected: true }), "UTC").planned).toMatch(/^Estimate: no lead needed/);
    expect(earlyPredictions([none()])).toHaveLength(1);
  });
  it("texts have the same variables in both languages", () => {
    for (const k of (["ant_none", "ant_none_estimate", "ant_none_zone", "ant_none_zone_estimate", "ant_legend_none", "chart_ant_none"] as const)) {
      const vars = (lang: string) => (t(lang, k).match(/\{\w+\}/g) ?? []).sort();
      expect(t("en", k)).not.toBe(k);
      expect(t("fr", k)).not.toBe(t("en", k));
      expect(vars("fr")).toEqual(vars("en"));
    }
  });
  it("the day bar draws a tick (hollow and dashed for an estimate) with its spoken name; none without the flag", () => {
    const make = (extra: object) => {
      const el = new WpDayBar() as any;
      Object.assign(el, { lang: "fr", spans: [{ start: 420, end: 480, color: "#00f", label: "Confort", slotId: "s1", ...extra }] });
      el._width = 1440;
      return el;
    };
    const firm = make({ noLead: true });
    expect(flat(firm.render()).replace(/\s+/g, " ")).toContain('class="nolead"');
    expect(firm._name()).toContain("Pas d’avance nécessaire à 7 h (la pièce est déjà assez chaude)");
    const est = make({ noLead: true, noLeadEstimate: true });
    expect(flat(est.render())).toContain("nolead est");
    expect(est._name()).toContain(", estimé");
    expect(flat(make({}).render())).not.toContain("nolead");
    expect(make({ noLead: true, ignored: true })._name()).not.toContain("Pas d’avance");
    expect(String((WpDayBar as any).styles.cssText ?? (WpDayBar as any).styles)).toMatch(/\.nolead\.est[^}]*dashed/);
  });
});
