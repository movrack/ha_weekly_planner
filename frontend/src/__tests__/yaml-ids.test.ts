// Recognising the schedules of a list edited in YAML (plan "Reconnaître les horaires", solution A).
import { describe, expect, it } from "vitest";
import { detachedCopy, matchSlots } from "../yaml-ids";
import type { EditedSlot } from "../yaml-ids";
import type { Slot } from "../types";
import { ids } from "./helpers/edits";
import { slot } from "./helpers/yaml";

const edit = (s: Slot, patch: Partial<EditedSlot> = {}): EditedSlot => {
  const { id, seed: _seed, ...rest } = s;
  return { ...rest, id, ...patch };
};
const bare = (s: Slot, patch: Partial<EditedSlot> = {}): EditedSlot => {
  const { id: _id, ...rest } = edit(s, patch);
  return rest;
};
const run = (origin: Slot[][], edited: EditedSlot[][]) => matchSlots(origin, edited, ids()).map((list) => list.map((m) => m.slot));
const idSeed = (lists: Slot[][]) => lists.map((list) => list.map((s) => (s.seed ? `${s.id}/${s.seed}` : s.id)));

const a = slot("a", "08:00", "09:00", { seed: "sa" });
const b = slot("b", "10:00", "11:00");

describe("matching the schedules of an edited list", () => {
  it("keeps a schedule with a known id, and its seed, whatever its day, times or content", () => {
    expect(idSeed(run([[a], []], [[], [edit(a, { start: { time: "12:00" }, end: { time: "13:00" }, label: "eco" })]])))
      .toEqual([[], ["a/sa"]]);
  });

  it("makes a new schedule, without seed, of one that has no id", () => {
    expect(idSeed(run([[a]], [[edit(a), bare(b)]]))).toEqual([["a/sa", "n1"]]);
  });

  it("replaces an id it does not know (pasted from another program)", () => {
    expect(idSeed(run([[a]], [[edit(a), edit(b, { id: "elsewhere" })]]))).toEqual([["a/sa", "n1"]]);
  });

  it("gives a copied id to the copy whose content did not change, even listed second", () => {
    expect(idSeed(run([[a], []], [[edit(a, { start: { time: "07:00" } })], [edit(a)]]))).toEqual([["n1"], ["a/sa"]]);
  });

  it("gives a copied id to the first in day order when both copies changed", () => {
    const changed = edit(a, { label: "eco" });
    expect(idSeed(run([[], [a], []], [[], [changed], [changed]]))).toEqual([[], ["a/sa"], ["n1"]]);
  });

  it("gives a copied id to the one left on its day when both copies are unchanged", () => {
    expect(idSeed(run([[], [a]], [[edit(a)], [edit(a)]]))).toEqual([["n1"], ["a/sa"]]);
  });

  it("tells apart two copies made by a YAML alias (the same object twice)", () => {
    const copy = edit(a);
    expect(idSeed(run([[a]], [[copy, copy]]))).toEqual([["a/sa", "n1"]]);
  });

  it("does not renumber ids that were already stored twice", () => {
    const other = { ...a, seed: "other" };
    expect(idSeed(run([[a], [other]], [[edit(a)], [edit(a, { label: "eco" })]]))).toEqual([["a/sa"], ["a/other"]]);
  });

  it("renumbers only the extra copy of an id already stored twice", () => {
    expect(idSeed(run([[a], [a], []], [[edit(a)], [edit(a)], [edit(a)]]))).toEqual([["a/sa"], ["a/sa"], ["n1"]]);
  });

  it("recognises the only schedule of a day when the whole text has no id", () => {
    expect(idSeed(run([[a], [b]], [[bare(a, { start: { time: "07:00" } })], [bare(b)]]))).toEqual([["a/sa"], ["b"]]);
  });

  it.each([
    ["two new schedules on the day", [[a]], [[bare(a), bare(b)]], [["n1", "n2"]]],
    ["two old schedules on the day", [[a, b]], [[bare(a)]], [["n1"]]],
    ["one id written somewhere else", [[a], [b]], [[bare(a)], [edit(b)]], [["n1"], ["b"]]],
  ])("does not guess with %s", (_name, origin, edited, expected) => {
    expect(idSeed(run(origin, edited))).toEqual(expected);
  });

  it("leaves the ids out of the matched content", () => {
    expect(run([[a]], [[edit(a)]])[0][0]).toEqual(a);
  });
});

describe("copy of the schedules of a followed mode", () => {
  it("gives new ids and keeps the random delay of each schedule", () => {
    expect(idSeed(detachedCopy([[a], [b]], ids()))).toEqual([["n1/sa"], ["n2/b"]]);
  });
});
