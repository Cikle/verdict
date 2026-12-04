import { compound, runBacktest, tradeReturn, type BacktestResult } from "./backtest";
import type { Candle } from "./data";
import type { Block, Rule } from "./rule";

export const N_TWINS = 1000;
export const MIN_TRADES = 5;

export type Rng = () => number;

export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Seed = first 8 hex chars of the rule hash, so one rule always gets one verdict. */
export const seedFromHash = (hash: string) => parseInt(hash.slice(0, 8), 16);

function shuffle<T>(a: T[], rng: Rng): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** First bar a real trade could be filled at: every entry block needs its history first.
 *  Decision bars are n-1 (SMA) or n (RSI, breakout, % change); the fill is one bar later. */
export function firstEntryBar(rule: Rule): number {
  const fill = (b: Block): number => {
    switch (b.type) {
      case "price_vs_sma":
      case "bollinger":
        return b.n; // first decision bar n-1
      case "ema_cross":
        return b.slow + 1; // needs the slow EMA on two bars
      case "macd":
        return b.slow + b.signal - 1; // first signal-line value at bar slow+signal-2
      case "hold_bars":
        return 1;
      default:
        return b.n + 1;
    }
  };
  const all = Math.max(1, ...rule.entry.map(fill));
  return Math.max(all, rule.entry_any ? Math.min(...rule.entry_any.map(fill)) : 1);
}

/** One twin's total return: the real holding lengths, shuffled, at random start bars.
 *  Trades never overlap and (like real ones) are at least one bar apart.
 *  Trade slots live in bars firstBar..n-1; the last trade may end at n (sold at the last close). */
export function twinReturn(k: Candle[], holds: number[], feeBps: number, rng: Rng, firstBar = 1): number {
  const n = holds.length;
  if (n === 0) return 0;
  const order = shuffle(holds.slice(), rng);
  const slack = k.length - firstBar - holds.reduce((s, h) => s + h, 0) - (n - 1);
  const offs: number[] = [];
  for (let i = 0; i < n; i++) offs.push(Math.floor(rng() * (slack + 1)));
  offs.sort((a, b) => a - b);
  let cursor = firstBar;
  const rets: number[] = [];
  for (let i = 0; i < n; i++) {
    const start = cursor + offs[i]!;
    rets.push(tradeReturn(k, start, start + order[i]!, feeBps));
    cursor += order[i]! + 1;
  }
  return compound(rets);
}

export type VerdictLabel = "PASS" | "FAIL" | "INDISTINGUISHABLE FROM LUCK" | "NOT ENOUGH TRADES";

export interface Verdict {
  verdict: VerdictLabel;
  real: BacktestResult;
  twins: number[]; // sorted ascending
  percentile: number; // share of twins the real rule strictly beats, 0..1
  median: number;
  seed: number;
}

/** The real backtest plus a twin source; runVerdict and runVerdictLive both draw twins from here in order. */
function setup(rule: Rule, k: Candle[], hash: string) {
  const real = runBacktest(rule, k);
  const seed = seedFromHash(hash);
  const rng = mulberry32(seed);
  const holds = real.trades.map((t) => t.exitIdx - t.entryIdx);
  const first = firstEntryBar(rule);
  return { real, seed, nextTwin: () => twinReturn(k, holds, rule.fee_bps, rng, first) };
}

function judge(real: BacktestResult, drawn: number[], seed: number): Verdict {
  const nTwins = drawn.length;
  const twins = [...drawn].sort((a, b) => a - b);
  let beaten = 0;
  for (const t of twins) if (t < real.totalReturn) beaten++; // a tie is not a win
  const percentile = beaten / nTwins;
  const median = twins[Math.floor(nTwins / 2)] ?? 0;
  const verdict: VerdictLabel =
    real.nTrades < MIN_TRADES
      ? "NOT ENOUGH TRADES"
      : percentile >= 0.95
        ? "PASS"
        : real.totalReturn < median
          ? "FAIL"
          : "INDISTINGUISHABLE FROM LUCK";
  return { verdict, real, twins, percentile, median, seed };
}

export function runVerdict(rule: Rule, k: Candle[], hash: string, nTwins = N_TWINS): Verdict {
  const s = setup(rule, k, hash);
  return judge(s.real, Array.from({ length: nTwins }, s.nextTwin), s.seed);
}

/** Waits, then says how many twins should be done by now. Must return more than `done` so the run ends. */
export type Pace = (done: number, total: number) => Promise<number>;

/** Same twins, same order, same Verdict as runVerdict, but drawn in batches; onBatch sees every twin drawn so far (unsorted). */
export async function runVerdictLive(
  rule: Rule, k: Candle[], hash: string,
  onBatch: (doneSoFar: number[], count: number, real: BacktestResult) => void,
  nTwins = N_TWINS, pace: Pace = framePace(),
): Promise<Verdict> {
  const s = setup(rule, k, hash);
  const drawn: number[] = [];
  while (drawn.length < nTwins) {
    const want = Math.min(nTwins, Math.max(drawn.length + 1, await pace(drawn.length, nTwins)));
    while (drawn.length < want) drawn.push(s.nextTwin());
    onBatch(drawn, drawn.length, s.real);
  }
  return judge(s.real, drawn, s.seed);
}

/** One batch per animation frame; ease-in-out over `ms`, so the first twins land one by one, then the rest pour in. */
export function framePace(ms = 2200): Pace {
  let t0 = 0;
  return (_done, total) =>
    new Promise((ok) =>
      requestAnimationFrame((now) => {
        t0 ||= now;
        const t = Math.min(1, (now - t0) / ms);
        ok(Math.ceil(total * (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2)));
      }),
    );
}
