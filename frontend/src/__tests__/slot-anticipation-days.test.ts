import { describe, expect, it } from "vitest";
import { flat } from "./helpers/tpl";
import { form } from "./helpers/slot-form";

describe("slot form: today's anticipation of a schedule repeated on several days", () => {
  it("is shown when the prediction belongs to another day than the first one", () => {
    const data = { labels: [], programs: [], anticipation: { predictions: [
      { slot_id: "fri", entity_id: "climate.a", at: "2026-12-04T08:00:00+00:00", start: "2026-12-04T07:15:00+00:00", state: "planned", source: "ihp" },
    ] } };
    const { el } = form({ id: "mon" }, [0, 4], { data, entityIds: ["climate.a"],
      group: { slot: { id: "mon", label: "l", start: { time: "08:00" }, end: { time: "09:00" } }, days: [0, 4], ids: { 0: "mon", 4: "fri" } } });
    expect(flat(el._anticipation(el.group.slot))).toContain('class="plan"');
  });
});
