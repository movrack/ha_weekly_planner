import { describe, expect, it } from "vitest";
import { WpHoliday } from "../components/holiday-section";

const make = (props: Record<string, unknown> = {}) => {
  const el = new WpHoliday() as any;
  Object.assign(el, {
    hass: { language: "en", states: {}, config: {} },
    data: { labels: [], status: {} },
    program: { id: "p", entities: [], profiles: [] },
    profile: { id: "pr", name: "A", days: [] },
    source: null, canEdit: true, lockReason: "", ...props,
  });
  return el;
};

describe("day off section: refusals and guards", () => {
  it("says why a schedule can be read but not saved", () => {
    expect(make()._lockedWhy()).toBe("");
    expect(make({ lockReason: "locked" })._lockedWhy()).toBe("locked");
    expect(make({ canEdit: false })._lockedWhy()).not.toBe("");
    expect(make({ source: { id: "s", name: "Vacation", days: [] } })._lockedWhy()).toContain("Vacation");
  });
  it("adds nothing when read only", () => {
    const el = make({ canEdit: false });
    el._add();
    expect(el._editing).toBeFalsy();
  });
  it("ignores the YAML menu and a YAML change without a form", () => {
    const el = make();
    el._toggleYaml();
    el._yamlChange(new CustomEvent("x", { detail: { value: {}, valid: true } }));
    expect(el._yaml).toBeFalsy();
    expect(el._yamlDraft()).toBeNull();
  });
  it("has no text for a server error without message, and refuses a changed profile", () => {
    const el = make();
    expect(el._textError({}, null)).toBe("");
    el._openedProfile = "other";
    expect(el._changedElsewhere()).toBe("slot_changed_kept");
  });
  it("opens a new schedule form for the first label", () => {
    const el = make({ data: { labels: [{ id: "l" }], status: {} } });
    el._leaveText = () => true;
    el._add();
    expect(el._editing).toBe("new");
    expect(el._group.slot.label).toBe("l");
  });
});
