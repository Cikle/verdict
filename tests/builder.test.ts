import { describe, expect, it } from "vitest";
import { blockRow, defaultBlock, draftToRule, emptyDraft, ruleToDraft, typesFor } from "../src/builder";
import { EXAMPLES } from "../src/examples";
import { validateRule } from "../src/validate";

describe("builder", () => {
  it("the starting draft is a valid rule", () => {
    expect(validateRule(draftToRule(emptyDraft())).ok).toBe(true);
  });

  it("every example survives rule -> draft -> rule unchanged", () => {
    for (const ex of Object.values(EXAMPLES)) {
      const v = validateRule(ex);
      if (!v.ok) throw new Error(v.errors.join());
      expect(draftToRule(ruleToDraft(v.rule))).toEqual(v.rule);
    }
  });

  it("every default block validates in the list it is offered for", () => {
    for (const list of ["entry", "exit"] as const) {
      for (const t of typesFor(list)) {
        const d = emptyDraft();
        d[list] = [defaultBlock(t)];
        expect(validateRule(draftToRule(d)).ok).toBe(true);
      }
    }
  });

  it("hold_bars is offered for exit only", () => {
    expect(typesFor("entry")).not.toContain("hold_bars");
    expect(typesFor("exit")).toContain("hold_bars");
  });

  it("a block row escapes the comparison signs and marks the current choice", () => {
    const html = blockRow({ type: "rsi", n: 14, op: "<", value: 30 }, "entry", 0);
    expect(html).not.toMatch(/value="<"/);
    expect(html).toContain("&#60;");
    expect(html).toContain("selected");
  });
});
