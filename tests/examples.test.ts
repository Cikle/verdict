import { describe, expect, it } from "vitest";
import { sliceWindow } from "../src/data";
import { EXAMPLES } from "../src/examples";
import { ruleHash } from "../src/hash";
import { runVerdict } from "../src/twins";
import { validateRule } from "../src/validate";
import { loadFixture } from "./helpers";

const FILES = { btc1d: "btcusdt-1d-2022-2024", eth4h: "ethusdt-4h-2024h1", btc1h: "btcusdt-1h-2024h2" } as const;

describe("page examples", () => {
  for (const [id, file] of Object.entries(FILES)) {
    it(`${id} is valid and gives a verdict on its fixture`, async () => {
      const v = validateRule(EXAMPLES[id as keyof typeof FILES]);
      if (!v.ok) throw new Error(v.errors.join("; "));
      const k = sliceWindow(loadFixture(file), v.rule.window);
      expect(k.length).toBeGreaterThan(100);
      const r = runVerdict(v.rule, k, await ruleHash(v.rule));
      expect(r.verdict).toBeTruthy();
    });
  }

  it("the one-click demo is rule A from docs/DEMO.md and ends INDISTINGUISHABLE FROM LUCK", async () => {
    const v = validateRule(EXAMPLES.demo);
    if (!v.ok) throw new Error(v.errors.join("; "));
    const r = runVerdict(v.rule, sliceWindow(loadFixture("btcusdt-1d-2022-2024"), v.rule.window), await ruleHash(v.rule));
    expect(r.verdict).toBe("INDISTINGUISHABLE FROM LUCK");
  });

  it("the live example is valid", () => {
    expect(validateRule(EXAMPLES.live).ok).toBe(true);
  });
});
