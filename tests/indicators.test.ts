import { describe, expect, it } from "vitest";
import type { Candle } from "../src/data";
import { blockSignal, rsi, sma } from "../src/indicators";

const mk = (closes: number[]): Candle[] =>
  closes.map((c, i) => ({ t: i * 86_400_000, o: c, h: c + 1, l: c - 1, c, v: 1 }));

describe("indicators", () => {
  it("sma by hand", () => {
    const m = sma([1, 2, 3, 4, 5], 3);
    expect(m[0]).toBeNaN();
    expect(m[1]).toBeNaN();
    expect(m.slice(2)).toEqual([2, 3, 4]);
  });

  it("rsi extremes and warmup", () => {
    const up = rsi([1, 2, 3, 4, 5, 6], 3);
    expect(up[2]).toBeNaN();
    expect(up[3]).toBe(100);
    expect(rsi([6, 5, 4, 3, 2, 1], 3)[3]).toBe(0);
    expect(rsi([5, 5, 5, 5, 5], 3)[3]).toBe(50);
  });

  it("rsi Wilder smoothing by hand", () => {
    // changes: +1 -1 +2 -> avg gain 1, avg loss 1/3 -> RS 3 -> RSI 75
    const r = rsi([10, 11, 10, 12], 3);
    expect(r[3]).toBeCloseTo(75, 10);
    // next change -3: gain (1*2+0)/3=2/3, loss (1/3*2+3)/3=11/9 -> RS 6/11
    expect(rsi([10, 11, 10, 12, 9], 3)[4]).toBeCloseTo(100 - 100 / (1 + 6 / 11), 10);
  });

  it("breakout compares the close with the PRIOR n bars only", () => {
    // highs are close+1: prior 2-bar high at bar 2 = max(11,12)=12; close 13 > 12
    const s = blockSignal({ type: "breakout", n: 2, dir: "high" }, mk([10, 11, 13]));
    expect(s).toEqual([false, false, true]);
    // close 12 does not beat prior high 12 (strictly beyond)
    expect(blockSignal({ type: "breakout", n: 2, dir: "high" }, mk([10, 11, 12]))[2]).toBe(false);
  });

  it("pct_change and price_vs_sma", () => {
    expect(blockSignal({ type: "pct_change", n: 1, op: ">", value: 5 }, mk([100, 106, 107]))).toEqual([
      false,
      true,
      false,
    ]);
    expect(blockSignal({ type: "price_vs_sma", n: 2, side: "above" }, mk([1, 3, 2, 1]))).toEqual([
      false,
      true,
      false,
      false,
    ]);
  });

  it("a signal at bar i never depends on later bars", () => {
    const base = [10, 12, 9, 14, 8, 15, 11, 16, 7, 13];
    const blocks = [
      { type: "rsi", n: 3, op: "<", value: 50 },
      { type: "breakout", n: 2, dir: "low" },
      { type: "pct_change", n: 2, op: ">", value: 0 },
      { type: "price_vs_sma", n: 3, side: "below" },
    ] as const;
    for (const b of blocks) {
      const full = blockSignal(b, mk(base));
      const cut = blockSignal(b, mk(base.slice(0, 6)));
      expect(full.slice(0, 6)).toEqual(cut);
    }
  });
});
