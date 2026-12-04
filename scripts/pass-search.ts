// Honest PASS search with walk-forward. The candidate list below was fixed BEFORE looking at any result.
// Score every rule in-sample (2020-2023), send only the top 3 to the untouched out-of-sample window (2023-01 to 2025-07).
// Run: npx vite-node scripts/pass-search.ts
import { fetchCandles, sliceWindow } from "../src/data";
import { ruleHash } from "../src/hash";
import type { Block, Rule, Timeframe } from "../src/rule";
import { MIN_TRADES, runVerdict, type Verdict } from "../src/twins";
import { validateRule } from "../src/validate";

const IS = { start: "2020-01-01T00:00:00Z", end: "2023-01-01T00:00:00Z" };
const OOS = { start: "2023-01-01T00:00:00Z", end: "2025-07-01T00:00:00Z" };

type Template = { name: string } & Pick<Rule, "entry" | "exit"> & Partial<Pick<Rule, "max_hold_bars" | "stop_loss_pct" | "trailing_stop_pct">>;
const sma = (n: number, side: "above" | "below"): Block => ({ type: "price_vs_sma", n, side });

const T = {
  sma200: { name: "price above 200-bar average", entry: [sma(200, "above")], exit: [sma(200, "below")] },
  sma100: { name: "price above 100-bar average", entry: [sma(100, "above")], exit: [sma(100, "below")] },
  sma50trail: { name: "price above 50-bar average, 15% trailing stop", entry: [sma(50, "above")], exit: [sma(50, "below")], trailing_stop_pct: 15 },
  ema1226: { name: "EMA 12/26 cross", entry: [{ type: "ema_cross", fast: 12, slow: 26, dir: "up" }], exit: [{ type: "ema_cross", fast: 12, slow: 26, dir: "down" }] },
  ema50200: { name: "EMA 50/200 cross", entry: [{ type: "ema_cross", fast: 50, slow: 200, dir: "up" }], exit: [{ type: "ema_cross", fast: 50, slow: 200, dir: "down" }] },
  turtle55: { name: "55-bar breakout, exit 20-bar low", entry: [{ type: "breakout", n: 55, dir: "high" }], exit: [{ type: "breakout", n: 20, dir: "low" }] },
  donch20: { name: "20-bar breakout, exit 10-bar low", entry: [{ type: "breakout", n: 20, dir: "high" }], exit: [{ type: "breakout", n: 10, dir: "low" }] },
  macd: { name: "MACD 12/26/9 above signal", entry: [{ type: "macd", fast: 12, slow: 26, signal: 9, op: "above" }], exit: [{ type: "macd", fast: 12, slow: 26, signal: 9, op: "below" }] },
  rsi2: { name: "RSI(2) below 10, 10% stop", entry: [{ type: "rsi", n: 2, op: "<", value: 10 }], exit: [{ type: "rsi", n: 2, op: ">", value: 70 }], stop_loss_pct: 10, max_hold_bars: 10 },
  rsi14: { name: "RSI(14) below 30, 10% stop", entry: [{ type: "rsi", n: 14, op: "<", value: 30 }], exit: [{ type: "rsi", n: 14, op: ">", value: 55 }], stop_loss_pct: 10, max_hold_bars: 30 },
  boll: { name: "Bollinger(20,2) lower band, exit above 20-bar average", entry: [{ type: "bollinger", n: 20, k: 2, side: "below_lower" }], exit: [sma(20, "above")], max_hold_bars: 30 },
} satisfies Record<string, Template>;

const ALL = Object.values(T);
const ONE_DAY: [string, Timeframe, Template[]][] = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT"].map((a) => [a, "1d", ALL]);
const FOUR_H = [T.sma200, T.sma50trail, T.ema1226, T.ema50200, T.turtle55, T.macd, T.rsi14, T.boll];
const GRID: [string, Timeframe, Template[]][] = [...ONE_DAY, ["BTCUSDT", "4h", FOUR_H], ["ETHUSDT", "4h", FOUR_H]];

const mk = (asset: string, timeframe: Timeframe, t: Template, window: Rule["window"]): Rule => {
  const { name: _n, ...rest } = t;
  const v = validateRule({ v: 1, asset, timeframe, window, fee_bps: 10, ...rest });
  if (!v.ok) throw new Error(`${asset} ${t.name}: ${v.errors.join("; ")}`);
  return v.rule;
};

const cache = new Map<string, Awaited<ReturnType<typeof fetchCandles>>>();
async function candles(asset: string, tf: Timeframe) {
  const key = asset + tf;
  if (!cache.has(key)) cache.set(key, await fetchCandles(asset, tf, Date.parse(IS.start), Date.parse(OOS.end)));
  return cache.get(key)!;
}

async function score(asset: string, tf: Timeframe, t: Template, window: Rule["window"]) {
  const rule = mk(asset, tf, t, window);
  const v: Verdict = runVerdict(rule, sliceWindow(await candles(asset, tf), window), await ruleHash(rule));
  return { asset, tf, name: t.name, t, v };
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const row = (r: Awaited<ReturnType<typeof score>>) =>
  `| ${r.asset} ${r.tf} | ${r.name} | ${r.v.real.nTrades} | ${pct(r.v.real.totalReturn)} | ${pct(r.v.percentile)} | ${r.v.verdict} |`;
const HEAD = "| Market | Rule | Trades | Return | Beats twins | Verdict |\n|---|---|---|---|---|---|";

const inSample = [];
for (const [asset, tf, ts] of GRID) for (const t of ts) inSample.push(await score(asset, tf, t, IS));
console.log(`Candidates tried: ${inSample.length}`);

// Rules with too few trades cannot be ranked: they never reach OOS.
const ranked = inSample
  .filter((r) => r.v.real.nTrades >= MIN_TRADES)
  .sort((a, b) => b.v.percentile - a.v.percentile || b.v.real.totalReturn - a.v.real.totalReturn);
console.log(`Rankable (>= ${MIN_TRADES} trades in-sample): ${ranked.length}`);
console.log(`In-sample PASS: ${inSample.filter((r) => r.v.verdict === "PASS").length}`);
console.log("\nTop 10 in-sample\n" + HEAD + "\n" + ranked.slice(0, 10).map(row).join("\n"));

const oos = [];
for (const r of ranked.slice(0, 3)) oos.push(await score(r.asset, r.tf, r.t, OOS));
console.log("\nOut-of-sample (top 3)\n" + HEAD + "\n" + oos.map(row).join("\n"));
const real = oos.filter((r) => r.v.verdict === "PASS");
console.log(real.length ? `\nReal PASS: ${real.map((r) => `${r.asset} ${r.tf} ${r.name}`).join("; ")}` : "\nNo rule passed out-of-sample.");
