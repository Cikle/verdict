import type { Candle } from "./data";
import { blockSignal, entrySignal } from "./indicators";
import type { Rule } from "./rule";

/** entryIdx/exitIdx are fill bars: the trade buys at open[entryIdx] and sells at open[exitIdx].
 *  exitIdx === candles.length means "still open at the end", sold at the last close. */
export interface Trade {
  entryIdx: number;
  exitIdx: number;
  entryPrice: number;
  exitPrice: number;
  ret: number; // after fees, fraction
}

export interface BacktestResult {
  trades: Trade[];
  totalReturn: number;
  maxDrawdown: number; // positive fraction, e.g. 0.3 = -30% from peak
  nTrades: number;
  barsInMarket: number;
  buyHold: number;
}

export const fillPrice = (k: Candle[], idx: number) => (idx < k.length ? k[idx]!.o : k[k.length - 1]!.c);

export function tradeReturn(k: Candle[], entryIdx: number, exitIdx: number, feeBps: number): number {
  const f = feeBps / 10_000;
  return (fillPrice(k, exitIdx) * (1 - f)) / (fillPrice(k, entryIdx) * (1 + f)) - 1;
}

export const compound = (rets: number[]) => rets.reduce((eq, r) => eq * (1 + r), 1) - 1;

/** Stops compare the CLOSE of a bar with a level; the sale itself is at the next open (no look-ahead).
 *  The trailing level is the highest close since the entry fill (at least the entry price). */
export function stopHit(rule: Rule, k: Candle[], entryIdx: number, i: number): boolean {
  const { stop_loss_pct: sl, take_profit_pct: tp, trailing_stop_pct: tr } = rule;
  if (sl === undefined && tp === undefined && tr === undefined) return false;
  const entry = fillPrice(k, entryIdx);
  const c = k[i]!.c;
  if (sl !== undefined && c <= entry * (1 - sl / 100)) return true;
  if (tp !== undefined && c >= entry * (1 + tp / 100)) return true;
  if (tr === undefined) return false;
  let peak = entry;
  for (let j = entryIdx; j <= i; j++) peak = Math.max(peak, k[j]!.c); // shortcut: rescans the trade each bar, fine at <= a few thousand bars
  return c <= peak * (1 - tr / 100);
}

/** Replay the rule over bars 0..last-1 (decisions at their closes). Returns closed trades and, if a position
 *  is still open, its fill bar. Positions opened at `last` or later are not seen. */
export function simulate(rule: Rule, k: Candle[], last: number): { trades: Trade[]; open: number } {
  const entrySig = entrySignal(rule, k);
  const exitSig = rule.exit.filter((b) => b.type !== "hold_bars").map((b) => blockSignal(b, k));
  const holds = rule.exit.flatMap((b) => (b.type === "hold_bars" ? [b.n] : []));
  if (rule.max_hold_bars !== undefined) holds.push(rule.max_hold_bars);

  const trades: Trade[] = [];
  let entryIdx = -1; // fill bar of the open position
  // Decision at the close of bar i, fill at the open of bar i+1.
  for (let i = 0; i < last; i++) {
    if (entryIdx >= 0) {
      const held = i + 1 - entryIdx; // bars held up to and including bar i
      if (exitSig.some((s) => s[i]) || holds.some((n) => held >= n) || stopHit(rule, k, entryIdx, i)) {
        trades.push(closeTrade(rule, k, entryIdx, i + 1));
        entryIdx = -1;
      }
    } else if (entrySig[i]) {
      entryIdx = i + 1;
    }
  }
  return { trades, open: entryIdx };
}

function closeTrade(rule: Rule, k: Candle[], e: number, x: number): Trade {
  return {
    entryIdx: e,
    exitIdx: x,
    entryPrice: fillPrice(k, e),
    exitPrice: fillPrice(k, x),
    ret: tradeReturn(k, e, x, rule.fee_bps),
  };
}

export function runBacktest(rule: Rule, k: Candle[]): BacktestResult {
  const N = k.length;
  const f = rule.fee_bps / 10_000;
  const { trades, open } = simulate(rule, k, N - 1);
  if (open >= 0) trades.push(closeTrade(rule, k, open, N));

  // Mark-to-market equity at every bar close, for the drawdown.
  let eq = 1;
  let peak = 1;
  let maxDd = 0;
  let t = 0;
  for (let j = 0; j < N; j++) {
    const tr = trades[t];
    if (tr && tr.exitIdx === j) {
      eq *= 1 + tr.ret;
      t++;
    }
    const cur = trades[t];
    let v = eq;
    if (cur && j >= cur.entryIdx) v = eq * ((k[j]!.c / cur.entryPrice) * ((1 - f) / (1 + f)));
    peak = Math.max(peak, v);
    maxDd = Math.max(maxDd, (peak - v) / peak);
  }

  return {
    trades,
    totalReturn: compound(trades.map((x) => x.ret)),
    maxDrawdown: maxDd,
    nTrades: trades.length,
    barsInMarket: trades.reduce((s, x) => s + (x.exitIdx - x.entryIdx), 0),
    buyHold: N ? tradeReturn(k, 0, N, rule.fee_bps) : 0,
  };
}
