// "Edit in YAML" (#132): the shared three-dot menu and Home Assistant's YAML editor.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ready = vi.hoisted(() => vi.fn(async () => true));
vi.mock("../planner", async (original) => ({ ...(await original<typeof import("../planner")>()), ensureHaYamlEditor: ready }));

import { WpYamlEditor, WpYamlMenu, yamlEdited, yamlSession } from "../components/yaml-edit";
import { t } from "../i18n";
import { bindings, flat, handlers } from "./helpers/tpl";

const content = { name: "Comfort", color: "#ff0000" };

beforeEach(() => {
  ready.mockReset().mockResolvedValue(true);
  (globalThis as any).CustomEvent ??= class { type: string; detail: unknown; constructor(type: string, i: any) { this.type = type; this.detail = i?.detail; } };
});
afterEach(() => vi.unstubAllGlobals());

describe("a YAML session", () => {
  it("starts unmodified and valid on the content it shows, each opening with its own number", () => {
    const a = yamlSession(content);
    expect([a.value, a.valid, a.modified, a.errorMsg]).toEqual([content, true, false, ""]);
    expect(yamlSession(content).session).not.toBe(a.session);
  });
  it.each([
    ["another value", { value: { ...content, name: "Eco" }, isValid: true }, true],
    ["an invalid text", { value: undefined, isValid: false, errorMsg: "bad" }, true],
    ["an invalid text that still reads as the content", { value: content, isValid: false, errorMsg: "bad" }, true],
    ["the same content with its keys in another order", { value: { color: "#ff0000", name: "Comfort" }, isValid: true }, false],
  ])("%s counts as modified: %s", (_name, detail, modified) => {
    expect(yamlEdited(yamlSession(content), detail).modified).toBe(modified);
  });
  it("is left as it is by the echo the editor sends after being given a value", () => {
    const state = yamlSession(content);
    expect(yamlEdited(state, { value: structuredClone(content), isValid: true })).toBe(state);
  });
  it("is unmodified again once the text is back to what it showed", () => {
    const edited = yamlEdited(yamlSession(content), { value: {}, isValid: true });
    expect(yamlEdited(edited, { value: structuredClone(content), isValid: true }).modified).toBe(false);
  });
});

const editor = (props: Record<string, unknown> = {}) => {
  const el = new WpYamlEditor() as any;
  const sent: any[] = [];
  const setValue = vi.fn();
  el.dispatchEvent = (e: any) => { sent.push(e); return true; };
  el.renderRoot = { querySelector: () => ({ setValue }) };
  Object.assign(el, { hass: { language: "en" }, state: yamlSession(content), ...props });
  const draw = () => { el.willUpdate(); const out = el.render(); el.updated(); return out; };
  return { el, sent, setValue, draw };
};

describe("the YAML editor", () => {
  it("shows Home Assistant's editor on the content, in a dialog, without full screen, with its copy button", () => {
    const { draw } = editor();
    const out = draw();
    expect(flat(out)).toMatch(/<ha-yaml-editor[^>]*in-dialog disable-fullscreen copy-clipboard/);
    expect(bindings(out, ".defaultValue")).toEqual([content]);
    expect(bindings(out, ".readOnly")).toEqual([false]);
  });
  it("is read-only for a user without the right, and does not tell them how to leave a text they cannot type in", () => {
    const out = editor({ readOnly: true }).draw();
    expect(bindings(out, ".readOnly")).toEqual([true]);
    expect(flat(out)).not.toContain(t("en", "yaml_escape"));
  });
  it("says how to leave the text with the keyboard", () => {
    expect(flat(editor().draw())).toContain(t("en", "yaml_escape"));
  });
  it("says what is wrong while typing politely, once the typing pauses, never as an alert", () => {
    vi.useFakeTimers();
    const { el, draw } = editor({ error: "Unknown word: x." });
    el.state = yamlEdited(el.state, { value: undefined, isValid: false, errorMsg: "bad indentation (line 2)" });
    expect(flat(draw())).not.toContain("bad indentation");
    vi.advanceTimersByTime(800);
    const out = flat(draw());
    expect(out).toContain("bad indentation (line 2)");
    expect(out).toContain("Unknown word: x.");
    expect(out).not.toContain('role="alert"');
    expect(out).toContain('aria-live="polite"');
    vi.useRealTimers();
  });
  it("says a refused save at once, as an alert", () => {
    const out = flat(editor({ alert: "Nothing was saved." }).draw());
    expect(out).toMatch(/role="alert"[^]*Nothing was saved\./);
  });
  it("is a group named by what it shows, with the way out written above the text and linked to it", () => {
    const out = flat(editor({ label: "Monday" }).draw());
    expect(out).toContain('role="group"');
    expect(out).toContain(`aria-label=${t("en", "yaml_group", { name: "Monday" })}`);
    expect(out.indexOf(t("en", "yaml_escape"))).toBeLessThan(out.indexOf("<ha-yaml-editor"));
    expect(out).toMatch(/aria-describedby=yaml-escape-\d+/);
  });
  it("is never rewritten by a later state of the same opening", () => {
    const { el, draw, setValue } = editor();
    draw();
    el.state = yamlEdited(el.state, { value: { name: "typed" }, isValid: true });
    expect(bindings(draw(), ".defaultValue")).toEqual([content]);
    expect(setValue).not.toHaveBeenCalled();
  });
  it("is given the new content when it is opened again on the same element", () => {
    const { el, draw, setValue } = editor();
    draw();
    el.state = yamlSession({ name: "new version" });
    draw();
    draw();
    expect(setValue.mock.calls).toEqual([[{ name: "new version" }]]);
  });
  it("passes what is typed to its owner and lets no event of Home Assistant's editor go further", () => {
    const { draw, sent } = editor();
    const out = draw();
    const stop = vi.fn();
    const typed = handlers(out).find((h) => h.event === "value-changed")!;
    typed.fn({ stopPropagation: stop, detail: { value: {}, isValid: true } });
    handlers(out).find((h) => h.event === "editor-save")!.fn({ stopPropagation: stop });
    expect(stop).toHaveBeenCalledTimes(2);
    expect(sent.map((e) => [e.type, e.detail])).toEqual([["yaml-change", { value: {}, isValid: true }]]);
  });
});

const menu = (props: Record<string, unknown> = {}) => {
  const el = new WpYamlMenu() as any;
  const sent: string[] = [];
  const focus = vi.fn();
  el.dispatchEvent = (e: any) => { sent.push(e.type); return true; };
  el.renderRoot = { querySelector: () => ({ focus }) };
  Object.defineProperty(el, "updateComplete", { get: () => Promise.resolve(true) });
  Object.assign(el, { hass: { language: "en" }, ...props });
  const button = () => handlers(el.render()).find((h) => h.event === "click" && h.before.includes("yaml-more"))!;
  const item = () => handlers(el.render()).filter((h) => h.event === "click")[1];
  return { el, sent, focus, open: () => button().fn(), item };
};

describe("the three-dot menu", () => {
  it("says which part it is about when a screen has several", () => {
    expect(flat(menu({ context: "Monday" }).el.render())).toContain(`aria-label=${t("en", "yaml_more_of", { name: "Monday" })}`);
  });
  it("shows the part it is about under Home Assistant's words in the open menu", () => {
    const { el, open } = menu({ context: "Monday" });
    open();
    expect(flat(el.render())).toMatch(/Edit in YAML<\/span>[^]*<small class="ctx">Monday<\/small>/);
    // the name read aloud keeps the two apart ("Edit in YAML, Monday", never "Edit in YAMLMonday")
    expect(flat(el.render())).toContain('aria-label="Edit in YAML, Monday"');
  });
  it("greys the way into the text with the reason it is given", () => {
    const { el, sent, open, item } = menu({ unusable: "Finish first." });
    open();
    expect(flat(el.render())).toContain("Finish first.");
    expect(bindings(el.render(), "aria-disabled")).toEqual(["true"]);
    item().fn();
    expect(sent).toEqual([]);
  });
  it("opens and closes from its button, which names itself and says whether it is open", () => {
    const { el, open } = menu();
    expect(flat(el.render())).toContain(`aria-label=${t("en", "yaml_menu")}`);
    expect(flat(el.render())).not.toContain("yaml-item");
    open();
    expect(flat(el.render())).toContain("yaml-item");
    open();
    expect(flat(el.render())).not.toContain("yaml-item");
  });
  it.each([
    [false, "edit_yaml", "yaml_edit"],
    [true, "edit_ui", "yaml_edit_ui"],
  ] as const)("uses Home Assistant's words, its own when Home Assistant gives none (showing YAML: %s)", (yaml, key, own) => {
    const theirs = menu({ yaml, hass: { language: "en", localize: (k: string) => (k === `ui.panel.config.automation.editor.${key}` ? "HA words" : "") } });
    theirs.open();
    expect(flat(theirs.el.render())).toContain("HA words");
    const ours = menu({ yaml });
    ours.open();
    expect(flat(ours.el.render())).toContain(t("en", own));
  });
  it("asks to switch, closes and keeps the focus on its button", async () => {
    const { el, sent, focus, open, item } = menu();
    open();
    item().fn();
    await vi.waitFor(() => expect(sent).toEqual(["yaml-toggle"]));
    expect(flat(el.render())).not.toContain("yaml-item");
    expect(focus).toHaveBeenCalled();
  });
  it("keeps the entry, greyed with the reason, when the editor cannot be loaded", async () => {
    ready.mockResolvedValue(false);
    const { el, sent, open, item } = menu();
    await el._probe();
    open();
    const out = el.render();
    expect(flat(out)).toContain(t("en", "yaml_unavailable"));
    expect(bindings(out, "aria-disabled")).toEqual(["true"]);
    item().fn();
    expect(sent).toEqual([]);
  });
  it("greys the way back to the form with the reason it is given, and never the way into the text", async () => {
    const back = menu({ yaml: true, blocked: "Fix the text first." });
    back.open();
    expect(flat(back.el.render())).toContain("Fix the text first.");
    back.item().fn();
    expect(back.sent).toEqual([]);
    const into = menu({ blocked: "Fix the text first." });
    into.open();
    into.item().fn();
    await vi.waitFor(() => expect(into.sent).toEqual(["yaml-toggle"]));
  });
  it("closes on Escape without letting the dialog around it hear the key", async () => {
    const { el, open, focus } = menu();
    const ev = { key: "Escape", preventDefault: vi.fn(), stopPropagation: vi.fn() };
    el._onKey(ev);
    expect(ev.stopPropagation).not.toHaveBeenCalled();
    open();
    el._onKey(ev);
    expect(ev.stopPropagation).toHaveBeenCalled();
    expect(flat(el.render())).not.toContain("yaml-item");
    await vi.waitFor(() => expect(focus).toHaveBeenCalled());
  });
  it("closes when something else is pressed", () => {
    const { el, open } = menu();
    open();
    el._outside({ composedPath: () => [el] });
    expect(flat(el.render())).toContain("yaml-item");
    el._outside({ composedPath: () => [] });
    expect(flat(el.render())).not.toContain("yaml-item");
  });
});

describe("the three-dot menu in the page", () => {
  const page = () => {
    const doc = { addEventListener: vi.fn(), removeEventListener: vi.fn() };
    vi.stubGlobal("document", doc);
    return doc;
  };

  it("loads the editor as soon as it is shown, and stops listening to the page when it goes", async () => {
    const doc = page();
    const { el, open } = menu();
    el.scheduleUpdate = () => {}; // no page here to draw into
    el.connectedCallback();
    await vi.waitFor(() => expect(ready).toHaveBeenCalled());
    open();
    expect(doc.addEventListener).toHaveBeenCalledWith("pointerdown", el._outside, true);
    el.disconnectedCallback();
    expect(doc.removeEventListener).toHaveBeenCalledWith("pointerdown", el._outside, true);
    expect(flat(el.render())).not.toContain("yaml-item");
  });
  it("tries the editor again when opened after a failure, and does not switch while it still fails", async () => {
    page();
    ready.mockResolvedValue(false);
    const { el, sent, open, item } = menu();
    await el._probe();
    open();
    expect(ready).toHaveBeenCalledTimes(2);
    el._ready = undefined;
    item().fn();
    await vi.waitFor(() => expect(flat(el.render())).toContain(t("en", "yaml_unavailable")));
    expect(sent).toEqual([]);
  });
  it.each([
    ["stays open while the focus stays inside", true, true],
    ["closes when the focus leaves", false, false],
  ])("%s", (_name, inside, stays) => {
    page();
    const { el, open } = menu();
    open();
    el.renderRoot = { contains: () => inside, querySelector: () => null };
    handlers(el.render()).find((h) => h.event === "focusout")!.fn({ relatedTarget: {} });
    expect(flat(el.render()).includes("yaml-item")).toBe(stays);
  });
});
