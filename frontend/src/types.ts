// Data shapes exchanged with the integration (see docs/SPEC.md § 8).

export interface HomeAssistant {
  /** Loads a frontend translation fragment ("config": the labels of the condition editor). */
  loadFragmentTranslation?: (fragment: string) => Promise<unknown>;
  states: Record<string, HassEntity>;
  language: string;
  locale?: { language: string; time_format?: string };
  config: { time_zone: string; unit_system?: { temperature?: string } };
  user?: { is_admin: boolean; name: string };
  themes?: { darkMode?: boolean };
  services?: Record<string, Record<string, unknown>>;
  areas?: Record<string, { area_id: string; name: string }>;
  entities?: Record<string, { entity_id: string; device_id?: string | null }>;
  devices?: Record<string, { id: string; name?: string | null; name_by_user?: string | null }>;
  localize?: (key: string, ...args: unknown[]) => string;
  loadBackendTranslation?: (category: string, integration?: string | string[], configFlow?: boolean) =>
    Promise<(key: string, ...args: unknown[]) => string>;
  formatEntityState?: (stateObj: HassEntity, state?: string) => string;
  formatEntityAttributeName?: (stateObj: HassEntity, attribute: string) => string;
  callWS<T>(msg: Record<string, unknown>): Promise<T>;
  callService(domain: string, service: string, data?: Record<string, unknown>): Promise<unknown>;
  connection: {
    subscribeMessage<T>(cb: (msg: T) => void, msg: Record<string, unknown>): Promise<() => void>;
  };
}

export interface HassEntity {
  entity_id: string;
  state: string;
  attributes: Record<string, any>;
  last_changed: string;
}

export type TimeSpec =
  | { time: string; random_minutes?: number }
  | { sun: "dawn" | "sunrise" | "sunset" | "dusk"; offset?: number; earliest?: string; latest?: string; random_minutes?: number };

/** What a label does: a service called on the entity, or a scene. */
export interface ActionValueSource {
  entity_id: string;
  attribute?: string;
  type: "number" | "boolean" | "string" | "native";
}

export type Action =
  | { kind: "service"; service: string; target_entity_id?: string; data?: Record<string, unknown>; data_sources?: Record<string, ActionValueSource> }
  | { kind: "scene"; scene: string };

/** Shared by every program (spec § 6): slots and defaults only point at labels. */
export interface Label {
  id: string;
  name: string;
  color: string;
  action: Action;
  /** Display only: add the temperature of a preset-mode setting to its name ("Comfort (19 °C)"). */
  show_value?: boolean;
}

/** Heating anticipation (#95): start a thermostat setting early. A slot overrides its program; absent = inherit. */
export interface Anticipation {
  mode: "automatic" | "fixed" | "disabled";
  /** Fixed lead in minutes (mode fixed), or the fallback lead of an automatic choice. */
  minutes?: number;
}

/** What the server computed for one anticipated start (`anticipation.predictions` of the snapshot). */
export interface AnticipationPrediction {
  id: string;
  entity_id: string;
  program_id?: string;
  slot_id?: string;
  label?: string | null;
  /** Normal start of the slot (ISO). */
  at: string;
  /** Anticipated start (ISO), equal to `at` when there is no lead. */
  start: string;
  source: "ihp" | "fixed";
  /** Estimated ahead of the firm window and never applied (IHP has not confirmed it yet). A fixed lead stays firm. */
  projected?: boolean;
  /** The anticipation runs now. */
  active: boolean;
  /** When the setting was really applied (ISO). */
  actual_start?: string;
  /** A manual change keeps the thermostat as it is until this instant (the normal start). */
  manual_until?: string;
  completed?: boolean;
}

/** Global options and live results (`weekly_planner/anticipation`, and the `anticipation` key of the snapshot). */
export interface AnticipationConfig {
  enabled?: boolean;
  max_lead_minutes?: number;
  /** Thermostat entity id to IHP sensor entity id (null: no IHP device for it). */
  ihp_devices?: Record<string, string | null>;
}

export interface AnticipationDevice {
  entity_id: string;
  thermostat: string;
  enabled: boolean;
  name?: string;
  conflicting_sources?: boolean;
}

export interface AnticipationView {
  config: AnticipationConfig;
  ihp_available: boolean;
  devices: AnticipationDevice[];
  predictions: AnticipationPrediction[];
}

/** A raw Home Assistant condition (automation format, any type but `trigger`); the card never interprets it beyond its text. */
export type HaCondition = { condition: string } & Record<string, unknown>;

export type ConditionLightState = "will_start" | "started" | "false_now" | "skipped" | "invalid";

/** First false or invalid condition of a list (server `decisions.reason`). */
export interface ConditionReason {
  kind: "false" | "invalid";
  index: number;
  type: string;
  entity_id?: string;
  detail?: string;
}

export interface ConditionLight {
  state: ConditionLightState;
  reason?: ConditionReason;
  at: string;
}

/** Payload of `weekly_planner/conditions/subscribe`. */
export interface ConditionLightsPayload {
  date: string;
  programs: Record<string, { slots: Record<string, ConditionLight> }>;
}

export interface Slot {
  id: string;
  start: TimeSpec;
  end?: TimeSpec | null;
  conditions?: HaCondition[];
  color?: string | null;
  /** Id of the label this slot applies. */
  label: string;
  /** Start / stop slot (issue #93): the label sent at the end instead of the rest of the time (needs an end). */
  end_label?: string | null;
  /** Devices this slot targets (absent: every device of the program, also added later; never empty). */
  entities?: string[];
  /** Random-delay seed (default: the slot id); kept when a slot is split so its delay is not redrawn. */
  seed?: string;
  /** Heating anticipation of this slot (absent: the program's choice). */
  anticipation?: Anticipation;
}

/** What a mode does on a day off: a live reference to a weekday, or its own day. */
export type HolidaySetting = { copy: number; day?: Slot[]; off?: boolean } | { day: Slot[]; off?: boolean };

export interface Profile {
  id: string;
  name: string;
  days: Slot[][]; // 0 = Monday … 6 = Sunday
  /** Day-off setting (#54): none, a live copy of a weekday (0 = Monday), or an own day (same shape as a day). */
  holiday?: HolidaySetting | null;
  /** Name of the mode this one follows: its schedules are those of that mode (this one has none of its own). */
  follows?: string;
}

export interface ChartSource {
  alias?: string;
  entity_id: string;
  kind: "numeric" | "states";
  states?: string[];
}

export interface ProgramEntity {
  /** Display-only histories, shared by all cards of this program/device. */
  chart_sources?: ChartSource[];
  entity_id: string;
  /** "The rest of the time": label applied when a slot with an end finishes (null: nothing). */
  default_label: string | null;
  /** Value of a label for this device only. */
  label_overrides: Record<string, Action>;
  /** Services offered for this device (`domain.service`); restrict_services makes an empty list mean none. */
  allowed_services?: string[];
  /** Explicit restriction, including an empty selection. Missing keeps legacy empty = all. */
  restrict_services?: boolean;
}

export interface Program {
  id: string;
  revision: number;
  created_at?: string;
  name: string;
  icon?: string | null;
  area?: string | null;
  priority: number;
  enabled: boolean;
  paused_until?: string;
  reapply: boolean;
  conditions: HaCondition[];
  /** Heating anticipation of the program (absent: the global switch decides). */
  anticipation?: Anticipation;
  entities: ProgramEntity[];
  profiles: Profile[];
}

interface ProgramStatus {
  program_id: string;
  /** Present only when today is a day off that changes this program's day: a copied weekday, or its own day. */
  holiday?: { copy: number } | { own: true };
  /** The program has no schedule for the active mode. */
  no_schedule_for_mode?: boolean;
  current_slots: Record<string, string>;
  next_change: string | null;
  skip_next: string | null;
  /** Devices whose own timeline changes at the skipped moment, and what they would have received then. */
  skip_next_targets?: { entity_id: string; action: Action | null; label: string | null }[];
  /** Ends committed by a start that went out (issue #93): they go out at their time whatever the mode. */
  committed_ends?: { entity_id: string; at: string; label: string; slot_id: string }[];
  next_actions?: Record<string, { at: string; action: Action; label: string | null }>;
}

/** The global mode (one for the whole house), read from an external selector. */
interface ModeInfo {
  /** Entity read for the mode; null when there is a single mode. */
  selector: string | null;
  default: string | null;
  active: string | null;
  options: string[];
  available: boolean;
  /** Modes some program still has schedules for although the selector no longer offers them. */
  orphans?: string[];
  /** For each orphan mode, the new options it may have become. */
  proposals?: { old: string; candidates: string[] }[];
  /** Renames applied automatically, oldest first (`at`: ISO date-time). */
  renamed?: { old: string; new: string; at: string }[];
  /** Modes that stopped following a mode that went away (they kept a copy of its last schedules), oldest first. */
  follow_lost?: { source: string; modes: string[]; programs: string[]; at: string }[];
}

export interface PlannerData {
  mode?: ModeInfo;
  /** Day-off entity (#54); null: the whole feature is hidden. */
  holiday_entity?: string | null;
  holiday_invert?: boolean;
  /** Devices published as a Home Assistant schedule (#95), by entity id; absent entity: not published. */
  published_schedules?: Record<string, { include_rest?: boolean }>;
  /** Today is a day off (the server's value; the card recomputes nothing). */
  holiday_today?: boolean;
  vacation: boolean;
  /** Heating anticipation: options, IHP availability and predictions (absent on older integrations). */
  anticipation?: AnticipationView;
  labels: Label[];
  programs: Program[];
  status: Record<string, ProgramStatus>;
  warnings?: Record<string, { entity_id: string; code: string; detail: string }[]>;
  read_only: boolean;
  can_edit: boolean;
  is_admin?: boolean;
  can_edit_conditions?: boolean;
  /** Version (hash) of the card bundle the integration serves now. */
  card_version?: string | null;
  /** Defaults for a new program (absent on older integrations). */
  defaults?: { reapply: boolean; priority: number };
}

export interface PreviewSlot {
  slot_id: string;
  start: string;
  end: string | null;
  ignored: string | null;
  sun: boolean;
  /** With a random delay on a sun time: that time before the delay (ISO), as the server resolved it. */
  start_base?: string;
  end_base?: string;
  /** Devices the slot targets, when the program uses per-device schedules (absent: every device). */
  entities?: string[];
}

/** Occurrences of a program as `weekly_planner/preview` returns them. */
export interface PreviewResponse {
  /** The date is today and today is a day off: `slots` are then the day off's. */
  holiday?: boolean;
  slots: PreviewSlot[];
  /** Present as soon as one slot of the program has `entities`: the complete timeline of each device
   * (previous-day overnight spill included); the top-level `slots` is then not trimmed per device. */
  by_entity?: Record<string, PreviewSlot[]>;
}

export interface CardConfig {
  type: string;
  title?: string;
  program?: string;
  filter?: { types?: string[]; area?: string | string[]; programs?: string[] };
  /** Order of the list: by type (default), room, name, or the personal `order`. */
  sort?: "type" | "area" | "name" | "custom";
  /** Personal order (`sort: custom`): program ids; unknown ids are ignored, missing ones go last. */
  order?: string[];
  schedule_view?: "bars" | "radial" | "radial_12h" | "list" | "times" | "compare";
  /** Deprecated: accepted and ignored (the week list is always collapsible); kept so existing YAML never breaks. */
  show_week?: boolean;
  show_chart?: boolean;
  /** Show the Week button (the next days, one bar each) under each device. Default true; off hides it on the card only, never in the schedule window. */
  show_week_button?: boolean;
  /** Optional: list today's schedules (Daily times rows) under the bars / circular graphic. Default false. */
  show_schedule_list?: boolean;
  /** Comparison view sorted by type or room, with several groups: show the type or room name above each group. Default true. */
  show_group_labels?: boolean;
  /** Optional: start with the day chart collapsed. */
  chart_collapsed?: boolean;
  /** Raised by the editor each time `chart_collapsed` changes, so devices drop their saved open/closed choice. Do not edit by hand. */
  chart_epoch?: number;
  /** Week bars under each device start folded (default) or open (`false`). */
  week_collapsed?: boolean;
  /** Raised by the editor each time `week_collapsed` changes (same role as `chart_epoch`). Do not edit by hand. */
  week_epoch?: number;
  /** Deprecated: accepted and ignored; kept so existing YAML never breaks. */
  show_advanced?: boolean;
}
