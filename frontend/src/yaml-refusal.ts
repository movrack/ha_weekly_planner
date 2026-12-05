// "Edit in YAML" (#132): why a change is refused, as data ({key, params, path}), and its sentence. Pure.

import { strings, t } from "./i18n";

/** The days as the YAML and the file `weekly_planner.yml` name them (0 = Monday). */
export const DAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

/** Every message a refusal may carry (translation keys; the form messages are reused where they say the same thing). */
export const REFUSAL_KEYS = [
  "yaml_empty", "yaml_mapping", "yaml_list", "yaml_unknown_key", "yaml_unknown_day", "yaml_missing", "yaml_quotes", "yaml_bool",
  "yaml_number", "yaml_choice", "yaml_too_long", "yaml_time", "yaml_time_shape", "yaml_color_quotes", "yaml_color", "yaml_device_id",
  "yaml_device_twice", "yaml_data_target", "yaml_unknown_setting", "yaml_unknown_service", "yaml_service_device", "yaml_end_needed",
  "yaml_this_device", "yaml_mode_unknown", "yaml_mode_missing", "yaml_mode_quotes", "yaml_follows_unknown", "yaml_follows_chain",
  "yaml_follows_days", "yaml_holiday", "yaml_others_dayoff", "yaml_others_follows", "yaml_overlap", "yaml_cond_admin", "yaml_refused",
  "err_days", "w_err_same", "w_err_overlap", "err_overlap_device", "random_too_short", "yaml_sun_bounds", "lb_err_name",
  "lb_err_action", "lb_err_fields", "err_name", "err_no_entity", "err_profile_name", "err_slot_entities", "err_slot_duplicate",
  "err_slot_unknown",
] as const;

export type RefusalKey = (typeof REFUSAL_KEYS)[number];
/** Keys and positions leading to the refused value in the YAML (a list position starts at 0). */
export type YamlPath = (string | number)[];

export interface Refusal {
  key: RefusalKey;
  /** Values of the sentence. `time`: the start of the refused schedule, said instead of its position. */
  params: Record<string, string>;
  path: YamlPath;
}

export class YamlRefusal extends Error {
  constructor(readonly refusal: Refusal) {
    super(refusal.key);
  }
}

/** Stops a conversion. `name` defaults to the last key of the path. */
export function refuse(key: RefusalKey, path: YamlPath, params: Record<string, string> = {}): never {
  const name = [...path].reverse().find((p): p is string => typeof p === "string");
  throw new YamlRefusal({ key, params: { ...(name === undefined ? {} : { name }), ...params }, path });
}

const dayIndex = (segment: unknown): number => (DAY_KEYS as readonly unknown[]).indexOf(segment);

/** Refusals that already say where to go: no place is added. */
const NO_PLACE: readonly RefusalKey[] = ["yaml_others_dayoff", "yaml_others_follows"];

/** The places of a path, as words: mode (as written), day, schedule, field. */
function places(lang: string, path: YamlPath, params: Record<string, string>): string[] {
  const parts: string[] = [];
  path.forEach((segment, i) => {
    const before = path[i - 1];
    if (typeof segment === "number") {
      const schedule = dayIndex(before) >= 0 || (before === "day" && path[i - 2] === "holiday");
      parts.push(!schedule ? t(lang, "yaml_item", { n: String(segment + 1) })
        : params.time ? t(lang, "yaml_schedule_at", { time: params.time }) : t(lang, "yaml_schedule_n", { n: String(segment + 1) }));
    } else if (before === "modes") {
      parts.push(segment); // a mode name is the user's own word, even when it reads like a day
    } else if (!(segment === "modes" && i === 0) && !(segment === "day" && before === "holiday")) {
      const day = dayIndex(segment);
      parts.push(day >= 0 ? strings(lang).days[day] : segment === "holiday" ? t(lang, "yaml_day_off") : segment);
    }
  });
  // the sentence already names its last key ("state: put quotes…")
  if (parts.length && typeof path[path.length - 1] === "string" && parts[parts.length - 1] === params.name) parts.pop();
  return parts;
}

/** The sentence of a refusal, followed by where it is: mode, day, schedule, field. */
export function refusalText(lang: string, refusal: Refusal): string {
  const { key, path } = refusal;
  // at the root of the text there is no key to name: the text itself is meant
  const params = { name: t(lang, "yaml_root"), ...refusal.params };
  const text = t(lang, key, params);
  const parts = NO_PLACE.includes(key) ? [] : places(lang, path, refusal.params);
  return parts.length ? `${text} ${t(lang, "yaml_where", { place: parts.join(", ") })}` : text;
}
