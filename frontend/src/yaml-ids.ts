// "Edit in YAML" (#132, solution A): which stored schedule each schedule of an edited list is. Pure.
// The lists are those the text shows, in day order; ids and random-delay seeds never come from anywhere else.

import { slotKey } from "./actions";
import { newId as defaultNewId } from "./planner";
import type { Slot } from "./types";

/** A schedule as read from the text: its id only when written, never its seed (hidden). */
export type EditedSlot = Omit<Slot, "id" | "seed"> & { id?: string };

export interface Matched {
  slot: Slot;
  /** The stored schedule it is (absent: a new one). */
  origin?: Slot;
}

interface Copy { slot: Slot; list: number }
interface Candidate { list: number; index: number; slot: EditedSlot }

const contentKey = (slot: EditedSlot | Slot): string => {
  const { seed: _seed, ...rest } = slot as Slot;
  return slotKey(rest as Slot);
};

/**
 * - a known id is the same schedule (its seed is kept), whatever its day, times or content;
 * - an id the edit copied: the first copy with unchanged content keeps it (else the first in day order), the others are
 *   new. Ids already stored twice are not renumbered;
 * - no id, or an unknown one: a new schedule, without seed;
 * - no id at all in the whole text: the only schedule of a list, before and after, is the same one.
 */
export function matchSlots(origin: Slot[][], edited: EditedSlot[][], newId: () => string = defaultNewId): Matched[][] {
  const stored = new Map<string, Copy[]>();
  origin.forEach((slots, list) => slots.forEach((slot) => stored.set(slot.id, [...(stored.get(slot.id) ?? []), { slot, list }])));
  const written = new Map<string, Candidate[]>();
  edited.forEach((slots, list) => slots.forEach((slot, index) => {
    if (slot.id !== undefined && stored.has(slot.id)) written.set(slot.id, [...(written.get(slot.id) ?? []), { list, index, slot }]);
  }));
  // by position: a YAML alias gives the very same object twice
  const found = new Map<string, Slot>();
  const at = (list: number, index: number): string => `${list}:${index}`;
  if (edited.every((slots) => slots.every((s) => s.id === undefined))) {
    edited.forEach((slots, list) => {
      if (slots.length === 1 && origin[list]?.length === 1) found.set(at(list, 0), origin[list][0]);
    });
  }
  for (const [id, candidates] of written) {
    const copies = stored.get(id)!;
    const sameList = (c: Copy, e: Candidate) => c.list === e.list;
    const sameContent = (c: Copy, e: Candidate) => contentKey(c.slot) === contentKey(e.slot);
    const passes = [(c: Copy, e: Candidate) => sameList(c, e) && sameContent(c, e), sameContent,
      ...(copies.length > 1 ? [sameList] : []), () => true];
    const free = new Set(copies);
    for (const fits of passes) {
      for (const copy of free) {
        const hit = candidates.find((e) => !found.has(at(e.list, e.index)) && fits(copy, e));
        if (!hit) continue;
        found.set(at(hit.list, hit.index), copy.slot);
        free.delete(copy);
      }
    }
  }
  return edited.map((slots, list) => slots.map((read, index) => {
    const { id: _id, ...content } = read;
    const was = found.get(at(list, index));
    if (!was) return { slot: { id: newId(), ...content } };
    return { slot: { id: was.id, ...content, ...(was.seed === undefined ? {} : { seed: was.seed }) }, origin: was };
  }));
}

/** Copy of the schedules of a mode that is no longer followed: new ids, the random delay of each one kept (as the server). */
export function detachedCopy(lists: Slot[][], newId: () => string = defaultNewId): Slot[][] {
  return lists.map((slots) => slots.map((s) => ({ ...structuredClone(s), seed: s.seed ?? s.id, id: newId() })));
}
