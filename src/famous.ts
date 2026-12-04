import type { RegistryEntry } from "./registry";
import type { Rule } from "./rule";

const win = (start: string) => ({ start: `${start}T00:00:00Z`, end: "2025-07-01T00:00:00Z" });

export interface FamousRule {
  id: string;
  name: string;
  /** Candle file in fixtures/ that the verdict is computed from. */
  fixture: string;
  rule: Rule;
}

// SOLUSDT only starts trading in August 2020, so its window starts in September.
export const FAMOUS: FamousRule[] = [
  {
    id: "golden-cross", name: "Golden cross (EMA 50/200)", fixture: "btcusdt-1d-2020-2025",
    rule: {
      v: 1, asset: "BTCUSDT", timeframe: "1d", window: win("2020-01-01"), fee_bps: 10,
      entry: [{ type: "ema_cross", fast: 50, slow: 200, dir: "up" }],
      exit: [{ type: "ema_cross", fast: 50, slow: 200, dir: "down" }],
    },
  },
  {
    id: "rsi-oversold", name: "Buy RSI under 30, sell over 55", fixture: "ethusdt-4h-2020-2025",
    rule: {
      v: 1, asset: "ETHUSDT", timeframe: "4h", window: win("2020-01-01"), fee_bps: 10,
      entry: [{ type: "rsi", n: 14, op: "<", value: 30 }],
      exit: [{ type: "rsi", n: 14, op: ">", value: 55 }],
    },
  },
  {
    id: "buy-the-dip", name: "Buy the dip", fixture: "btcusdt-1d-2020-2025",
    rule: {
      v: 1, asset: "BTCUSDT", timeframe: "1d", window: win("2020-01-01"), fee_bps: 10,
      entry: [{ type: "pct_change", n: 7, op: "<", value: -10 }],
      exit: [{ type: "hold_bars", n: 14 }],
    },
  },
  {
    id: "turtle", name: "Turtle breakout", fixture: "btcusdt-1d-2020-2025",
    rule: {
      v: 1, asset: "BTCUSDT", timeframe: "1d", window: win("2020-01-01"), fee_bps: 10,
      entry: [{ type: "breakout", n: 55, dir: "high" }],
      exit: [{ type: "breakout", n: 20, dir: "low" }],
    },
  },
  {
    id: "macd-cross", name: "MACD cross", fixture: "ethusdt-1d-2020-2025",
    rule: {
      v: 1, asset: "ETHUSDT", timeframe: "1d", window: win("2020-01-01"), fee_bps: 10,
      entry: [{ type: "macd", fast: 12, slow: 26, signal: 9, op: "above" }],
      exit: [{ type: "macd", fast: 12, slow: 26, signal: 9, op: "below" }],
    },
  },
  {
    id: "bollinger-bounce", name: "Bollinger lower band bounce", fixture: "solusdt-4h-2020-2025",
    rule: {
      v: 1, asset: "SOLUSDT", timeframe: "4h", window: win("2020-09-01"), fee_bps: 10,
      entry: [{ type: "bollinger", n: 20, k: 2, side: "below_lower" }],
      exit: [{ type: "price_vs_sma", n: 20, side: "above" }],
    },
  },
];

/** Rules the rule language cannot express, shown on the page so the gap is not hidden. */
export const SKIPPED = [
  { name: "Sell in May", why: "The language has no calendar blocks, so it cannot say \"hold only from November to April\"." },
];

/** Precomputed by scripts/make-famous.ts. Same shape as a registry example, so the verdict page can open it. */
export async function loadFamous(fetchFn: typeof fetch = fetch): Promise<RegistryEntry[]> {
  const res = await fetchFn("./famous.json");
  if (!res.ok) throw new Error(`Could not load the famous rules (HTTP ${res.status}).`);
  const list = (await res.json()) as unknown;
  if (!Array.isArray(list)) throw new Error("The famous rules file is not a list.");
  return list as RegistryEntry[];
}

let once: Promise<RegistryEntry[]> | null = null;
export const famousOnce = () =>
  (once ??= loadFamous().catch((e) => {
    once = null;
    throw e;
  }));
