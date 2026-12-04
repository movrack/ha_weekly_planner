import { describe, expect, it } from "vitest";
import { flat } from "./helpers/tpl";
import { form } from "./helpers/slot-form";

describe("slot form: visible label of the end time", () => {
  const shown = (slot: Record<string, unknown>) => flat(form(slot as any, [0], {}).el.render());

  it("is shown above the end time", () => {
    expect(shown({ end: { time: "09:00" } })).toContain("end-title");
  });
  it("is not shown for a slot without end", () => {
    expect(shown({ end: undefined })).not.toContain("end-title");
  });
});
