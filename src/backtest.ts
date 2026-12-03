import type { Candle } from "./data";
import { blockSignal } from "./indicators";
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

export function runBacktest(rule: Rule, k: Candle[]): BacktestResult {
  const N = k.length;
  const f = rule.fee_bps / 10_000;
  const entrySig = rule.entry.map((b) => blockSignal(b, k));
  const exitSig = rule.exit.filter((b) => b.type !== "hold_bars").map((b) => blockSignal(b, k));
  const holds = rule.exit.flatMap((b) => (b.type === "hold_bars" ? [b.n] : []));
  if (rule.max_hold_bars !== undefined) holds.push(rule.max_hold_bars);

  const trades: Trade[] = [];
  let entryIdx = -1; // fill bar of the open position
  // Decision at the close of bar i, fill at the open of bar i+1.
  for (let i = 0; i < N - 1; i++) {
    if (entryIdx >= 0) {
      const held = i + 1 - entryIdx; // bars held up to and including bar i
      if (exitSig.some((s) => s[i]) || holds.some((n) => held >= n)) {
        trades.push(close(entryIdx, i + 1));
        entryIdx = -1;
      }
    } else if (entrySig.every((s) => s[i])) {
      entryIdx = i + 1;
    }
  }
  if (entryIdx >= 0) trades.push(close(entryIdx, N));

  function close(e: number, x: number): Trade {
    return {
      entryIdx: e,
      exitIdx: x,
      entryPrice: fillPrice(k, e),
      exitPrice: fillPrice(k, x),
      ret: tradeReturn(k, e, x, rule.fee_bps),
    };
  }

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
