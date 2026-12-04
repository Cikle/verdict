// Regenerates public/registry.json: three example entries computed from the saved candle files.
// Run: npx vite-node scripts/make-registry.ts
import { readFileSync, writeFileSync } from "node:fs";
import { fromFixture, sliceWindow } from "../src/data";
import { EXAMPLES } from "../src/examples";
import { ruleHash } from "../src/hash";
import type { RegistryEntry } from "../src/registry";
import type { Rule } from "../src/rule";
import { runVerdict } from "../src/twins";
import { validateRule } from "../src/validate";

const FILES = {
  btc1d: "btcusdt-1d-2022-2024",
  eth4h: "ethusdt-4h-2024h1",
  btc1h: "btcusdt-1h-2024h2",
} as const;
const NAMES = {
  btc1d: "Example: BTC trend with momentum",
  eth4h: "Example: ETH oversold bounce",
  btc1h: "Example: BTC 24-hour breakout",
} as const;

const entries: RegistryEntry[] = [];
for (const id of ["btc1d", "eth4h", "btc1h"] as const) {
  const v = validateRule(EXAMPLES[id]);
  if (!v.ok) throw new Error(v.errors.join("; "));
  const rule: Rule = v.rule;
  const k = sliceWindow(fromFixture(JSON.parse(readFileSync(`fixtures/${FILES[id]}.json`, "utf8"))), rule.window);
  const hash = await ruleHash(rule);
  const r = runVerdict(rule, k, hash);
  entries.push({
    name: NAMES[id],
    hash,
    registered_at: null,
    example: true,
    rule,
    result: {
      verdict: r.verdict,
      percentile: r.percentile,
      total_return: r.real.totalReturn,
      buy_hold: r.real.buyHold,
      max_drawdown: r.real.maxDrawdown,
      trades: r.real.nTrades,
      twins: r.twins.length,
    },
  });
}
writeFileSync("public/registry.json", JSON.stringify(entries, null, 2) + "\n");
console.log(entries.map((e) => `${e.name}: ${e.result!.verdict} ${e.hash.slice(0, 8)}`).join("\n"));
