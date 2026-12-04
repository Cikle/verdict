// How the agent's demo rule was found: 99 simple rules over the three saved candle files; exactly one is PASS.
import { expect, it } from "vitest";
import { DEMO } from "../src/agent";
import { sliceWindow } from "../src/data";
import { canonicalJson, ruleHash } from "../src/hash";
import type { Block } from "../src/rule";
import { runVerdict } from "../src/twins";
import { validateRule } from "../src/validate";
import { loadFixture } from "./helpers";

const SETS = [
  { f: "btcusdt-1d-2022-2024", asset: "BTCUSDT", tf: "1d", start: "2022-01-01", end: "2025-01-01" },
  { f: "ethusdt-4h-2024h1", asset: "ETHUSDT", tf: "4h", start: "2024-01-01", end: "2024-07-01" },
  { f: "btcusdt-1h-2024h2", asset: "BTCUSDT", tf: "1h", start: "2024-07-01", end: "2025-01-01" },
];
const grid: { entry: Block[]; exit: Block[] }[] = [];
for (const n of [10, 20, 30, 50, 100, 200]) grid.push({ entry: [{ type: "price_vs_sma", n, side: "above" }], exit: [{ type: "price_vs_sma", n, side: "below" }] });
for (const n of [10, 20, 55]) for (const m of [5, 10, 20]) grid.push({ entry: [{ type: "breakout", n, dir: "high" }], exit: [{ type: "breakout", n: m, dir: "low" }] });
for (const lo of [25, 30, 35]) for (const hi of [50, 60, 70]) grid.push({ entry: [{ type: "rsi", n: 14, op: "<", value: lo }], exit: [{ type: "rsi", n: 14, op: ">", value: hi }] });
for (const n of [3, 7, 14]) for (const h of [5, 10, 20]) grid.push({ entry: [{ type: "pct_change", n, op: ">", value: 5 }], exit: [{ type: "hold_bars", n: h }] });

it("the demo rule is the only PASS among the 99 rules searched", async () => {
  const passes: string[] = [];
  for (const s of SETS) {
    const k = loadFixture(s.f);
    for (const g of grid) {
      const v = validateRule({ v: 1, asset: s.asset, timeframe: s.tf, window: { start: `${s.start}T00:00:00Z`, end: `${s.end}T00:00:00Z` }, fee_bps: 10, ...g });
      if (!v.ok) throw new Error(v.errors.join("; "));
      if (runVerdict(v.rule, sliceWindow(k, v.rule.window), await ruleHash(v.rule)).verdict === "PASS") passes.push(canonicalJson(v.rule));
    }
  }
  expect(SETS.length * grid.length).toBe(99);
  expect(passes).toEqual([canonicalJson(DEMO.rule)]);
});
