import { beforeEach, describe, expect, it, vi } from "vitest";
import { find, flat, handlers, bindings } from "./helpers/tpl";
import { form } from "./helpers/slot-form";

const ready = vi.hoisted(() => vi.fn());
vi.mock("../planner", async (original) => ({ ...(await original<typeof import("../planner")>()), ensureHaConditionEditor: ready }));

import { WpConditionsField } from "../components/conditions-field";
import { conditionError } from "../conditions";
import { strings } from "../i18n";

beforeEach(() => {
  (globalThis as any).CustomEvent ??= class { type: string; detail: unknown; constructor(t: string, i: any) { this.type = t; this.detail = i?.detail; } };
  ready.mockReset().mockResolvedValue(true);
});

const salonOn = { condition: "state", entity_id: "light.salon", state: "on" };
const hass: any = { language: "en", states: { "light.salon": { attributes: { friendly_name: "Salon" } } } };

const field = (props: Record<string, unknown> = {}) => {
  const el = new WpConditionsField() as any;
  Object.assign(el, { hass, conditions: [salonOn], ...props });
  const seen: any[] = [];
  el.dispatchEvent = (e: any) => { seen.push(e.detail); return true; };
  return { el, seen };
};
/** The buttons of the open dialog, in order: [open, Cancel, Apply]. */
const clicks = (el: any) => handlers(el.render()).filter((h) => h.event === "click");
/** Is the button that opens the editor greyed (aria-disabled, never the native attribute that would leave the Tab order)? */
const greyed = (el: any): boolean => flat(el.render()).includes("aria-disabled=true");

describe("conditions field: summary", () => {
  it("writes one sentence per condition", () => {
    const { el } = field({ conditions: [salonOn, { condition: "sun", after: "sunrise" }] });
    const out = flat(el.render());
    expect(out).toContain("<li>Salon is on</li>");
    expect(out).toContain("<li>After sunrise</li>");
  });
  it("says there is no condition, in both languages", () => {
    expect(flat(field({ conditions: [] }).el.render())).toContain(strings("en").cf_none);
    expect(flat(field({ conditions: [], hass: { ...hass, language: "fr" } }).el.render())).toContain(strings("fr").cf_none);
  });
  it("reads the sentences in the language of Home Assistant", () => {
    expect(flat(field({ hass: { ...hass, language: "fr" } }).el.render())).toContain("<li>Salon est on</li>");
  });
});

describe("conditions field: the editor dialog", () => {
  it("opens a dialog with Home Assistant's condition selector holding a copy of the list", async () => {
    const { el } = field();
    expect(flat(el.render())).not.toContain("wp-dialog");
    await el._edit();
    const out = flat(el.render());
    expect(out).toContain("<wp-dialog");
    expect(out).toContain("<ha-selector");
    expect(el._draft).toEqual([salonOn]);
    expect(el._draft).not.toBe(el.conditions);
  });
  it("Apply emits the edited list and closes", async () => {
    const { el, seen } = field();
    await el._edit();
    const edited = [salonOn, { condition: "sun", after: "sunset" }];
    find(el.render(), "value-changed", "ha-selector").fn({ stopPropagation() {}, detail: { value: edited } });
    clicks(el)[2].fn();
    expect(seen).toEqual([edited]);
    expect(el._open).toBe(false);
  });
  it("Apply with an emptied selector emits an empty list", async () => {
    const { el, seen } = field();
    await el._edit();
    find(el.render(), "value-changed", "ha-selector").fn({ stopPropagation() {}, detail: {} });
    clicks(el)[2].fn();
    expect(seen).toEqual([[]]);
  });
  it.each([["Cancel button", (el: any) => clicks(el)[1].fn()], ["closing the dialog", (el: any) => find(el.render(), "closed", "wp-dialog").fn({ stopPropagation() {} })]])(
    "%s emits nothing and leaves the list as it was", async (_name, leave) => {
      const { el, seen } = field();
      await el._edit();
      find(el.render(), "value-changed", "ha-selector").fn({ stopPropagation() {}, detail: { value: [] } });
      leave(el);
      expect(seen).toEqual([]);
      expect(el._open).toBe(false);
      expect(el.conditions).toEqual([salonOn]);
    });
  it("does not let the close event of its dialog reach the dialog around it", async () => {
    const { el } = field();
    await el._edit();
    const stop = vi.fn();
    find(el.render(), "closed", "wp-dialog").fn({ stopPropagation: stop });
    expect(stop).toHaveBeenCalled();
  });
});

describe("conditions field: focus stays in the dialog", () => {
  const inert = (el: any): boolean => bindings(el.render(), "?inert")[0] as boolean;
  it("takes the button behind the dialog out of the Tab order while it is open, and puts it back after", async () => {
    const { el } = field();
    expect(inert(el)).toBe(false);
    await el._edit();
    expect(inert(el)).toBe(true);
    clicks(el)[1].fn();  // Cancel
    expect(inert(el)).toBe(false);
  });
  it("puts the button back after Apply too", async () => {
    const { el } = field();
    await el._edit();
    clicks(el)[2].fn();
    expect(inert(el)).toBe(false);
  });
});

describe("conditions field: never disappears", () => {
  it("is greyed with the administrator reason when the user may not edit conditions", async () => {
    const { el } = field({ canEdit: false });
    const out = flat(el.render());
    expect(greyed(el)).toBe(true);
    expect(out).toContain('aria-disabled=true');
    expect(out).toContain('aria-describedby=cf-why');
    expect(out).toContain(`id=cf-why role="status">${strings("en").cf_need_admin}`);
    expect(out).toContain("<li>Salon is on</li>");
    await el._edit();
    expect(el._open).toBe(false);
  });
  it("is greyed with the reason of a read-only form", () => {
    const { el } = field({ disabled: true, reason: "Reserved for managers" });
    const out = flat(el.render());
    expect(greyed(el)).toBe(true);
    expect(out).toContain('aria-disabled=true');
    expect(out).toContain(">Reserved for managers</p>");
    expect(out).not.toContain(strings("en").cf_need_admin);
  });
  it("is greyed with a reason when Home Assistant's editor is not available", async () => {
    ready.mockResolvedValue(false);
    const { el } = field();
    await el._probe();
    const out = flat(el.render());
    expect(greyed(el)).toBe(true);
    expect(out).toContain('aria-disabled=true');
    expect(out).toContain(strings("en").cf_unavailable);
    await el._edit();
    expect(el._open).toBe(false);
  });
  it("is usable once the editor is loaded, without a reason", async () => {
    const { el } = field();
    await el._probe();
    const out = flat(el.render());
    expect(out).toContain('aria-disabled=false');
    expect(greyed(el)).toBe(false);
    expect(out).toContain('role="status"></p>');
  });
  it("keeps the greyed button focusable: no native disabled, and its click is ignored", async () => {
    const { el } = field({ canEdit: false });
    await el._probe();
    expect(bindings(el.render(), "?disabled")).toEqual([]);
    expect(String(WpConditionsField.styles.map(String))).toContain('.btn[aria-disabled="true"]');
    clicks(el)[0].fn();
    await Promise.resolve();
    expect(el._open).toBe(false);
  });
  it("renders the reason in a live region that is always in the page", () => {
    expect(flat(field().el.render())).toContain('id=cf-why role="status"');
    expect(flat(field({ canEdit: false }).el.render())).toContain('id=cf-why role="status">');
  });
  it("says it in French too", () => {
    expect(strings("fr").cf_need_admin).toBe("Réservé aux administrateurs.");
    expect(flat(field({ canEdit: false, hass: { ...hass, language: "fr" } }).el.render())).toContain("Réservé aux administrateurs.");
  });
});

describe("conditions field: server refusal", () => {
  it("shows the message under the field", () => {
    const out = flat(field({ error: "A condition of the program was refused by Home Assistant: bad" }).el.render());
    expect(out).toContain('role="alert"');
    expect(out).toContain("A condition of the program was refused by Home Assistant: bad");
    expect(out.indexOf("cf-why")).toBeLessThan(out.indexOf("refused by Home Assistant"));
  });
  it("shows nothing when there is no refusal", () => {
    expect(flat(field().el.render())).not.toContain('role="alert"');
  });
  it.each([
    ["too many", "A list holds at most 10 conditions", true],
    ["program refusal in French", "Une condition du programme a été refusée par Home Assistant : x", true],
    ["another error", "Program not found", false],
  ])("conditionError reads %s", (_name, message, isCondition) => {
    expect(conditionError({ message })).toBe(isCondition ? message : "");
  });
  it("conditionError ignores errors without a text", () => {
    expect(conditionError(null)).toBe("");
    expect(conditionError({ message: 3 })).toBe("");
  });
});

describe("the editors pass the right to edit conditions as a property", () => {
  /** What the parent binds to `canEdit`, applied to a real field the way Lit does for a `.canEdit=` binding. */
  const fed = (tpl: any) => {
    expect(bindings(tpl, "?can-edit")).toEqual([]);  // an attribute binding never sets the property back to false
    const [value] = bindings(tpl, ".canEdit");
    expect(typeof value).toBe("boolean");
    const { el } = field({ canEdit: value });
    return el;
  };
  it("slot form: a user who may not edit conditions gets a greyed button with the administrator reason", async () => {
    const { el: f } = form({ conditions: [salonOn] }, undefined, { data: { labels: [], programs: [], can_edit_conditions: false } });
    const el = fed(f.render());
    expect(el.canEdit).toBe(false);
    await el._probe();
    expect(greyed(el)).toBe(true);
    expect(flat(el.render())).toContain(strings("en").cf_need_admin);
  });
});

describe("slot form uses the conditions field", () => {
  it("passes the conditions of the slot, the refusal and the rights; a change updates the slot", () => {
    const { el, seen } = form({ conditions: [salonOn] }, undefined, { conditionsError: "refused", data: { labels: [], programs: [], can_edit_conditions: false } });
    const r = el.render();
    const out = flat(r);
    expect(out).toContain("<wp-conditions-field");
    expect(out).toContain(strings("en").cf_slot_title);
    find(r, "conditions-change", "wp-conditions-field").fn({ stopPropagation() {}, detail: [] });
    expect(seen[seen.length - 1].slot.conditions).toEqual([]);
    const props = r.values ?? [];
    expect(props).toContain("refused");
    expect(props).toContain(false);
  });
});
