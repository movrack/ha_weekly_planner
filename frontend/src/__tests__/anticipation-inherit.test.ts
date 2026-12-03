import { describe, expect, it } from "vitest";
import { WpAnticipationChoice } from "../components/anticipation-section";

const label = (inherit: "program" | "global", enabled: boolean, program?: any, language = "fr") => {
  const e = new WpAnticipationChoice() as any;
  Object.assign(e, { inherit, program, hass: { language, locale: { language } }, view: { config: { enabled } } });
  return e._inherited() as string;
};

describe("anticipation: the inherited option says what it gives", () => {
  it("a program inherits the Weekly Planner switch", () => {
    expect(label("global", true)).toBe("Hérité de Weekly Planner (automatique)");
    expect(label("global", false)).toBe("Hérité de Weekly Planner (désactivée)");
  });
  it("a slot inherits its program, else the switch", () => {
    expect(label("program", true, { anticipation: { mode: "disabled" } })).toBe("Hérité du programme (désactivée)");
    expect(label("program", false, { anticipation: { mode: "fixed", minutes: 45 } })).toBe("Hérité du programme (fixe, 0 h 45)");
    expect(label("program", true, {})).toBe("Hérité du programme (automatique)");
  });
  it("in English", () => {
    expect(label("program", false, {}, "en")).toBe("Inherited from the program (off)");
  });
});
