import { describe, expect, it } from "vitest";
import { runBacktest } from "../src/backtest";
import type { Candle } from "../src/data";
import type { Rule } from "../src/rule";

const bars = (ohlc: [number, number][]): Candle[] =>
  ohlc.map(([o, c], i) => ({ t: i * 86_400_000, o, h: Math.max(o, c), l: Math.min(o, c), c, v: 1 }));

const rule = (over: Partial<Rule> = {}): Rule => ({
  v: 1,
  asset: "TESTUSDT",
  timeframe: "1d",
  window: { start: "2020-01-01", end: "2021-01-01" },
  fee_bps: 0,
  entry: [{ type: "pct_change", n: 1, op: ">", value: 0 }],
  exit: [{ type: "hold_bars", n: 2 }],
  ...over,
});

// [open, close]
const SERIES = bars([[10, 10], [10, 11], [12, 12], [13, 13], [15, 14], [14, 13]]);

describe("runBacktest, hand-checked", () => {
  it("fills at the next open, exits after n bars, closes the open trade at the last close", () => {
    const r = runBacktest(rule(), SERIES);
    // signal at close of bar 1 -> buy open[2]=12; held 2 bars -> sell open[4]=15
    // signal at close of bar 4 -> buy open[5]=14; data ends -> sold at last close 13
    expect(r.trades.map((t) => [t.entryIdx, t.exitIdx, t.entryPrice, t.exitPrice])).toEqual([
      [2, 4, 12, 15],
      [5, 6, 14, 13],
    ]);
    expect(r.nTrades).toBe(2);
    expect(r.barsInMarket).toBe(3);
    expect(r.totalReturn).toBeCloseTo(1.25 * (13 / 14) - 1, 12);
    expect(r.buyHold).toBeCloseTo(0.3, 12);
    expect(r.maxDrawdown).toBeCloseTo(1 / 14, 12); // 1.25 peak -> 1.25*13/14
  });

  it("charges the fee on both sides", () => {
    const r = runBacktest(rule({ fee_bps: 100 }), SERIES);
    expect(r.trades[0]!.ret).toBeCloseTo((15 * 0.99) / (12 * 1.01) - 1, 12);
  });

  it("max_hold_bars exits like hold_bars", () => {
    const a = runBacktest(rule({ exit: [], max_hold_bars: 2 }), SERIES);
    expect(a.trades.map((t) => [t.entryIdx, t.exitIdx])).toEqual([[2, 4], [5, 6]]);
  });

  it("exit blocks sell at the next open when any is true", () => {
    // exit when the close falls: bar 5 closes below bar 4 -> but bar 5 is the last bar, nothing to fill
    const k = bars([[10, 10], [10, 11], [12, 12], [12, 11], [9, 9], [9, 9]]);
    const r = runBacktest(rule({ exit: [{ type: "pct_change", n: 1, op: "<", value: 0 }] }), k);
    // buy open[2]=12, close[3] drops -> sell open[4]=9
    expect(r.trades[0]).toMatchObject({ entryIdx: 2, exitIdx: 4, entryPrice: 12, exitPrice: 9 });
    expect(r.trades[0]!.ret).toBeCloseTo(-0.25, 12);
  });

  it("no signal means no trades and zero return", () => {
    const r = runBacktest(rule({ entry: [{ type: "pct_change", n: 1, op: ">", value: 500 }] }), SERIES);
    expect(r).toMatchObject({ nTrades: 0, totalReturn: 0, maxDrawdown: 0, barsInMarket: 0 });
  });

  it("all entry blocks must be true", () => {
    const r = runBacktest(
      rule({ entry: [{ type: "pct_change", n: 1, op: ">", value: 0 }, { type: "pct_change", n: 1, op: ">", value: 8 }] }),
      SERIES,
    );
    expect(r.trades.map((t) => t.entryIdx)).toEqual([2]); // bar 1 (+10%) enters; the +7.7% bar 4 fails the >8 block, so no second trade
  });
});

describe("no look-ahead", () => {
  const prefix: [number, number][] = [[10, 10], [10, 11], [11, 12], [12, 11], [11, 10], [10, 12]]; // last bar is an up bar while flat -> buy at the next open
  const crash = bars([...prefix, [6, 5], [5, 4], [4, 3], [3, 2]]);
  const moon = bars([...prefix, [20, 30], [30, 40], [40, 50], [50, 60]]);
  const r = rule({ exit: [{ type: "hold_bars", n: 1 }] });

  it("a decision at bar k is identical whatever happens at bar k+1 or later", () => {
    const a = runBacktest(r, crash).trades.filter((t) => t.entryIdx <= prefix.length);
    const b = runBacktest(r, moon).trades.filter((t) => t.entryIdx <= prefix.length);
    expect(a.length).toBeGreaterThan(0);
    expect(a.map((t) => [t.entryIdx, t.exitIdx])).toEqual(b.map((t) => [t.entryIdx, t.exitIdx]));
  });

  it("the entry price is the next bar's open, never the signal bar's close", () => {
    const t = runBacktest(r, moon).trades.find((x) => x.entryIdx === prefix.length)!;
    expect(t.entryPrice).toBe(20); // open of the first future bar
    expect(runBacktest(r, crash).trades.find((x) => x.entryIdx === prefix.length)!.entryPrice).toBe(6);
  });
});
