// Publication of a device's plan as a Home Assistant schedule (#95): the logic the device editor shows, without markup.
// The server decides what is written; this reads the saved settings and the entity Home Assistant exposes.

import type { HassEntity, PlannerData } from "./types";

/** Saved settings of a published device (`published_schedules[entity_id]`). Absent: not published. */
export interface PublishSettings { include_rest?: boolean }

/** Why the controls are greyed, or null when they can be used. */
export type PublishLock = "read_only" | "admin" | "unsaved" | null;

/** What the person is told about the published schedule. */
export type PublishState = "off" | "visible" | "waiting" | "removing";

export interface PublishView {
  published: boolean;
  includeRest: boolean;
  lock: PublishLock;
  /** Entity id of the schedule, shown only while published (or still present). */
  entityId: string | null;
  state: PublishState;
  /** Revision number from the active block marker (`rev-<n>`), when Home Assistant exposes one. */
  revision: number | null;
}

/** `climate.office` -> `schedule.weekly_climate_office` (the server's stable id). */
export function scheduleEntityId(deviceId: string): string {
  return `schedule.weekly_${deviceId.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "")}`;
}

/** The `rev-<n>` marker the server writes in the data of the active block (attribute `actions`). */
export function revisionOf(state: HassEntity | undefined): number | null {
  const marker = state?.attributes?.actions;
  const match = typeof marker === "string" ? /^rev-(\d+)$/.exec(marker) : null;
  return match ? Number(match[1]) : null;
}

export function publishLock(data: Pick<PlannerData, "can_edit" | "read_only" | "is_admin">, unsaved = false): PublishLock {
  if (unsaved) return "unsaved";
  if (!data.can_edit || data.read_only) return "read_only";
  return data.is_admin === false ? "admin" : null;
}

export function publishView(
  data: Pick<PlannerData, "can_edit" | "read_only" | "is_admin">,
  deviceId: string,
  saved: PublishSettings | null | undefined,
  states: Record<string, HassEntity | undefined> | undefined,
  unsaved = false,
): PublishView {
  const id = scheduleEntityId(deviceId);
  const present = states?.[id];
  const published = Boolean(saved);
  const state: PublishState = published ? (present ? "visible" : "waiting") : present ? "removing" : "off";
  return {
    published, includeRest: Boolean(saved?.include_rest), lock: publishLock(data, unsaved),
    entityId: state === "off" ? null : id, state, revision: published ? revisionOf(present) : null,
  };
}

/** Settings to save after a click; null removes the publication. "Include the rest of the time" only exists while published. */
export function nextSettings(published: boolean, includeRest: boolean): PublishSettings | null {
  return published ? { include_rest: includeRest } : null;
}
