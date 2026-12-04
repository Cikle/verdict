import { fromFixture, sliceWindow } from "./data";
import { FAMOUS } from "./famous";
import { ruleHash } from "./hash";
import type { RegistryEntry } from "./registry";
import { runVerdict } from "./twins";
import { validateRule } from "./validate";

/** Runs every famous rule through the site's own engine. Shared by the script and the test. */
export async function famousEntries(readFixture: (name: string) => number[][]): Promise<RegistryEntry[]> {
  const out: RegistryEntry[] = [];
  for (const f of FAMOUS) {
    const v = validateRule(f.rule);
    if (!v.ok) throw new Error(`${f.id}: ${v.errors.join("; ")}`);
    const k = sliceWindow(fromFixture(readFixture(f.fixture)), v.rule.window);
    const hash = await ruleHash(v.rule);
    const r = runVerdict(v.rule, k, hash);
    out.push({
      name: f.name,
      hash,
      registered_at: null,
      example: true,
      rule: v.rule,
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
  return out;
}
