// Shared fixtures of the "Edit in YAML" tests: a house with two thermostats and a cover, its settings, and the program of
// the example shared with Python (tests/fixtures/yaml_formats.json).
// @ts-ignore: no Node types in the card; tests run under Node
import { existsSync, readFileSync } from "node:fs";
// @ts-ignore: idem
import { dirname, join } from "node:path";
import type { HomeAssistant, Label, Program, Slot } from "../../types";
import type { Converted, YamlContext } from "../../yaml-forms";
import { ids, sl } from "./edits";

// Looked up from here upwards: the mutation runner copies the card alone into a sandbox, one level deeper.
// @ts-ignore: idem
function sharedFile(from: string = process.cwd()): string {
  const file = join(from, "tests", "fixtures", "yaml_formats.json");
  if (existsSync(file)) return file;
  if (dirname(from) === from) throw new Error("tests/fixtures/yaml_formats.json not found");
  return sharedFile(dirname(from));
}

export const formats = JSON.parse(readFileSync(sharedFile(), "utf-8"));

const climate = (id: string) => ({ entity_id: id, state: "heat", attributes: {}, last_changed: "" });

export const hass = {
  language: "en",
  config: { time_zone: "UTC" },
  states: {
    "climate.living_room": climate("climate.living_room"), "climate.office": climate("climate.office"),
    "climate.attic": climate("climate.attic"), "cover.window": climate("cover.window"),
  },
  services: {
    climate: {
      set_temperature: { target: { entity: [{ domain: ["climate"] }] }, fields: { temperature: { required: true, selector: { number: {} } } } },
      set_hvac_mode: { target: { entity: [{ domain: ["climate"] }] }, fields: { hvac_mode: { required: true, selector: { state: {} } } } },
    },
    cover: { open_cover: { target: { entity: [{ domain: ["cover"] }] }, fields: {} } },
    switch: { turn_on: { target: { entity: [{ domain: ["switch"] }] }, fields: { force: { selector: { boolean: {} } } } } },
  },
} as unknown as HomeAssistant;

const heat = (id: string, name: string, temperature: number): Label =>
  ({ id, name, color: "#ff9800", action: { kind: "service", service: "climate.set_temperature", data: { temperature } } });

export const labels: Label[] = [
  heat("comfort", "Comfort", 21), heat("eco", "Eco", 17), heat("t18", "Mild", 18),
  { id: "open", name: "Open", color: "#2196f3", action: { kind: "service", service: "cover.open_cover", data: {} } },
];

export const stored = (): Program => structuredClone(formats.stored) as unknown as Program;

export const context = (): YamlContext => ({ hass, labels, newId: ids() });

/** A program of one thermostat (plus `extra` devices) with one mode, `days` by weekday index. */
export function small(days: Record<number, Slot[]> = {}, extra: string[] = []): Program {
  return {
    id: "p", revision: 3, name: "Small", priority: 1, enabled: true, reapply: true, conditions: [],
    entities: ["climate.office", ...extra].map((entity_id) => ({ entity_id, default_label: null, label_overrides: {} })),
    profiles: [{ id: "m", name: "Home", days: [0, 1, 2, 3, 4, 5, 6].map((d) => days[d] ?? []) }],
  };
}

export const slot = (id: string, start = "08:00", end: string | null = "09:00", extra: Partial<Slot> = {}): Slot => {
  const made = sl(id, start, end, extra);
  if (end === null) delete made.end;
  return made;
};

/** The converted value; fails the test when the change was refused or there was nothing to change. */
export function accepted<T>(result: Converted<T>): T {
  if (!result.ok) throw new Error(`refused ${result.error.key} ${result.error.path.join(".")}`);
  if (!result.changed) throw new Error("unchanged");
  return result.value;
}

/** "key path" of a refusal; fails the test when the change was accepted. */
export function refused<T>(result: Converted<T>): string {
  if (result.ok) throw new Error("accepted");
  return `${result.error.key} ${result.error.path.join(".")}`.trim();
}
