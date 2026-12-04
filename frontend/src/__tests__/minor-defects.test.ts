import { describe, expect, it } from "vitest";
import { WpActionPicker } from "../components/action-picker";
import { WpDayBar } from "../components/day-bar";
import { startStopSpan } from "../labels";
import { commonWordPrefix } from "../weekly-planner-card";

const picker = (action: any) => {
  const el = new WpActionPicker() as any;
  const sent: any[] = [];
  el._emit = (a: any) => sent.push(a);
  Object.assign(el, { entityId: "climate.room", action });
  return { el, sent };
};

describe("changing the target of an action", () => {
  const action = { kind: "service", service: "climate.set_temperature", data: { temperature: 20 } };
  it("keeps the action while no entity is picked, then for an entity of the same domain", () => {
    const a = picker(action);
    a.el._setTarget("");
    expect(a.sent[0]).toEqual({ ...action, target_entity_id: "" });
    const b = picker({ ...action, target_entity_id: "" });
    b.el._setTarget("climate.other");
    expect(b.sent[0].service).toBe("climate.set_temperature");
    const c = picker({ ...action, target_entity_id: "climate.other" });
    c.el._setTarget(undefined);
    expect(c.sent[0]).toEqual(action);
  });
  it("drops it for another domain", () => {
    const { el, sent } = picker({ ...action, target_entity_id: "" });
    el._setTarget("switch.pump");
    expect(sent[0]).toEqual({ kind: "service", service: "", target_entity_id: "switch.pump" });
  });
});

describe("short names of the compare view", () => {
  it("keeps whole names when the cut would start with a linking word", () => {
    const cut = commonWordPrefix(["Volet de la chambre", "Volet du salon"]);
    expect(cut("Volet du salon")).toBe("Volet du salon");
    expect(commonWordPrefix(["Volet bureau", "Volet cuisine"])("Volet bureau")).toBe("bureau");
  });
});

describe("a start / stop slot whose two settings share their name", () => {
  it("shows the name once", () => {
    const open = { id: "o", name: "Open", color: "#000", action: { kind: "service", service: "cover.open_cover" } } as any;
    const data = { labels: [open, { ...open, id: "p" }] } as any;
    expect(startStopSpan({ language: "en", states: {} } as any, data, { end: { time: "09:00" }, end_label: "p" } as any, open).label).toBe("Open");
  });
});

describe("the name of a skipped slot", () => {
  it("takes the theme text colour, which reads on the dimmed background", () => {
    expect(String((WpDayBar as any).styles.cssText ?? (WpDayBar as any).styles)).toMatch(/\.span\.skipped \.name \{[^}]*color: var\(--primary-text-color\)/);
  });
});
