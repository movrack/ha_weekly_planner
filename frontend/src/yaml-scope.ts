// "Edit in YAML" (#132): the day and mode texts of the schedule screen. Both show one part of a mode (a weekday, or the
// whole mode) as the screen shows it (one device), and give the mode back with that part replaced. Pure.

import { stable } from "./actions";
import { dayFromObject, dayToObject, modeFromObject, modeToObject } from "./yaml-forms";
import type { Converted, ProgramContext } from "./yaml-forms";
import type { Profile, Slot } from "./types";

type Include = (slot: Slot) => boolean;

/** What the text shows; `weekday` null: the whole mode. */
export const scopeToObject = (profile: Profile, weekday: number | null, include: Include): unknown =>
  (weekday === null ? modeToObject(profile, include) : dayToObject(profile.days[weekday], include));

/** The stored data behind a text, ids and seeds included: it differs once someone else changed what the text shows. */
export function scopeSnapshot(profile: Profile, weekday: number | null, include: Include): string {
  const shown = (slots: Slot[]) => slots.filter(include);
  if (weekday !== null) return stable(shown(profile.days[weekday]));
  const { follows, holiday } = profile;
  return stable({
    follows: follows ?? null,
    days: profile.days.map(shown),
    holiday: holiday ? { ...holiday, ...(holiday.day ? { day: shown(holiday.day) } : {}) } : null,
  });
}

/** The mode with the part the text shows replaced; everything else stays as in `profile`. */
export function scopeFromObject(found: unknown, ctx: ProgramContext, profile: Profile, weekday: number | null,
  include: Include): Converted<Profile> {
  if (weekday === null) return modeFromObject(found, ctx, profile, include);
  const result = dayFromObject(found, { ...ctx, slots: profile.days[weekday], weekday, include });
  if (!result.ok || !result.changed) return result;
  return { ...result, value: { ...profile, days: profile.days.map((d, i) => (i === weekday ? result.value : d)) } };
}
