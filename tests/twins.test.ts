import { describe, expect, it } from "vitest";
import { runBacktest } from "../src/backtest";
import { sliceWindow, type Candle } from "../src/data";
import { ruleHash } from "../src/hash";
import type { Rule } from "../src/rule";
import { firstEntryBar, mulberry32, N_TWINS, runVerdict, runVerdictLive, seedFromHash, twinReturn } from "../src/twins";
import { loadFixture } from "./helpers";

const daily = loadFixture("btcusdt-1d-2022-2024");
const hourly = loadFixture("btcusdt-1h-2024h2");

const base: Rule = {
  v: 1,
  asset: "BTCUSDT",
  timeframe: "1d",
  window: { start: "2022-01-01T00:00:00Z", end: "2025-01-01T00:00:00Z" },
  fee_bps: 10,
  entry: [{ type: "pct_change", n: 1, op: ">", value: 0 }],
  exit: [{ type: "hold_bars", n: 5 }],
};

// Trades on a coin flip: the entry is "yesterday was up", which says nothing about tomorrow.
const coinflip: Rule = { ...base, entry: [{ type: "rsi", n: 2, op: "<", value: 50 }], exit: [{ type: "hold_bars", n: 3 }] };

describe("rng", () => {
  it("mulberry32 is deterministic and in [0,1)", () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    for (let i = 0; i < 100; i++) {
      const x = a();
      expect(x).toBe(b());
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });

  it("seed is the first 8 hex chars of the hash", () => {
    expect(seedFromHash("ffffffff00")).toBe(0xffffffff);
    expect(seedFromHash("0000000a")).toBe(10);
  });
});

describe("twinReturn", () => {
  it("with no trades the twin earns nothing", () => {
    expect(twinReturn(daily, [], 10, mulberry32(1))).toBe(0);
  });

  it("fits even when the real trades fill almost every bar", () => {
    // 10 bars of room (bars 1..9 + exit at 10), holds 4+4 and one gap = 9 -> slack 0
    const k: Candle[] = Array.from({ length: 10 }, (_, i) => ({ t: i, o: 1 + i, h: 9, l: 1, c: 1 + i, v: 1 }));
    expect(() => twinReturn(k, [4, 4], 0, mulberry32(7))).not.toThrow();
    // zero slack: trades at [1,5] and [6,10] -> (6/2)*(10/7)... exit 10 = last close 10
    expect(twinReturn(k, [4, 4], 0, mulberry32(7))).toBeCloseTo((6 / 2) * (10 / 7) - 1, 12);
  });
});

describe("warm-up", () => {
  it("firstEntryBar waits for the slowest entry block", () => {
    const r = (entry: Rule["entry"]): Rule => ({ ...base, entry });
    expect(firstEntryBar(r([{ type: "price_vs_sma", n: 200, side: "above" }]))).toBe(200);
    expect(firstEntryBar(r([{ type: "rsi", n: 14, op: "<", value: 30 }]))).toBe(15);
    expect(firstEntryBar(r([{ type: "price_vs_sma", n: 20, side: "above" }, { type: "breakout", n: 50, dir: "high" }]))).toBe(51);
  });

  it("an SMA-200 rule's twins never enter before bar 200", () => {
    // Bars before 200 rise 1% a bar (any trade there earns money), later bars are flat (trades earn 0).
    const k: Candle[] = Array.from({ length: 400 }, (_, i) => {
      const p = i < 200 ? 1.01 ** i : 1.01 ** 200;
      return { t: i * 86_400_000, o: p, h: p, l: p, c: p, v: 1 };
    });
    const rule: Rule = { ...base, fee_bps: 0, entry: [{ type: "price_vs_sma", n: 200, side: "above" }], exit: [{ type: "hold_bars", n: 1 }] };
    const first = firstEntryBar(rule);
    expect(first).toBe(200);
    const rng = mulberry32(3);
    for (let i = 0; i < 200; i++) expect(twinReturn(k, [1, 1, 1], 0, rng, first)).toBe(0);
    // control: without the warm-up start, some twins trade the rising part
    const rng2 = mulberry32(3);
    expect(Array.from({ length: 200 }, () => twinReturn(k, [1, 1, 1], 0, rng2)).some((x) => x > 0)).toBe(true);
  });
});

describe("runVerdict", () => {
  it("is deterministic: same rule, same numbers", async () => {
    const hash = await ruleHash(coinflip);
    const k = sliceWindow(daily, coinflip.window);
    const a = runVerdict(coinflip, k, hash);
    const b = runVerdict(coinflip, k, hash);
    expect(a.twins).toEqual(b.twins);
    expect(a.percentile).toBe(b.percentile);
    expect(a.verdict).toBe(b.verdict);
    const c = runVerdict(coinflip, k, "deadbeef" + hash);
    expect(c.twins).not.toEqual(a.twins);
  });

  it("twins keep the real number of trades and bars in market", async () => {
    const hash = await ruleHash(coinflip);
    const k = sliceWindow(daily, coinflip.window);
    const real = runBacktest(coinflip, k);
    const v = runVerdict(coinflip, k, hash, 50);
    expect(v.real.nTrades).toBe(real.nTrades);
    expect(v.twins).toHaveLength(50);
  });

  it("a coin-flip rule lands mid-pack and is never a PASS", async () => {
    const k = sliceWindow(daily, coinflip.window);
    const v = runVerdict(coinflip, k, await ruleHash(coinflip));
    expect(v.real.nTrades).toBeGreaterThan(50);
    expect(v.percentile).toBeGreaterThan(0.05);
    expect(v.percentile).toBeLessThan(0.95);
    expect(v.verdict).not.toBe("PASS");
  });

  it("fewer than 5 trades -> NOT ENOUGH TRADES", async () => {
    const rare: Rule = { ...base, entry: [{ type: "pct_change", n: 1, op: ">", value: 12 }] };
    const v = runVerdict(rare, sliceWindow(daily, rare.window), await ruleHash(rare));
    expect(v.real.nTrades).toBeLessThan(5);
    expect(v.verdict).toBe("NOT ENOUGH TRADES");
  });

  it("a twin that ties the real return is not beaten", async () => {
    // Never trades: real return 0 and every twin returns exactly 0. Ties must not count as wins.
    const never: Rule = { ...base, entry: [{ type: "pct_change", n: 1, op: ">", value: 1000 }] };
    const v = runVerdict(never, sliceWindow(daily, never.window), await ruleHash(never), 100);
    expect(v.twins.every((t) => t === v.real.totalReturn)).toBe(true);
    expect(v.percentile).toBe(0);
  });

  it("an oracle that always sits in the best days passes, one in the worst days fails", () => {
    // Build candles where odd bars rise 5% and even bars fall 5%, then trade only the rising ones.
    const k: Candle[] = [];
    let p = 100;
    for (let i = 0; i < 400; i++) {
      const o = p;
      p = i % 2 === 0 ? p * 1.05 : p * 0.95;
      k.push({ t: i * 86_400_000, o, h: Math.max(o, p), l: Math.min(o, p), c: p, v: 1 });
    }
    // signal on a falling bar's close -> next bar rises; hold 1 bar
    const win: Rule = { ...base, fee_bps: 0, entry: [{ type: "pct_change", n: 1, op: "<", value: 0 }], exit: [{ type: "hold_bars", n: 1 }] };
    const lose: Rule = { ...win, entry: [{ type: "pct_change", n: 1, op: ">", value: 0 }] };
    expect(runVerdict(win, k, "00000001").verdict).toBe("PASS");
    expect(runVerdict(lose, k, "00000001").verdict).toBe("FAIL");
  });
});

describe("runVerdictLive", () => {
  it("returns exactly what runVerdict returns, in batches, for 3 rules", async () => {
    const rare: Rule = { ...base, entry: [{ type: "pct_change", n: 1, op: ">", value: 12 }] };
    const hourlyRule: Rule = { ...base, timeframe: "1h", entry: [{ type: "rsi", n: 14, op: "<", value: 45 }], exit: [{ type: "hold_bars", n: 2 }] };
    for (const [r, k] of [[coinflip, sliceWindow(daily, coinflip.window)], [rare, sliceWindow(daily, rare.window)], [hourlyRule, hourly]] as const) {
      const hash = await ruleHash(r);
      const counts: number[] = [];
      let seen: number[] = [];
      const live = await runVerdictLive(r, k, hash, (done, n) => { counts.push(n); seen = done.slice(); }, N_TWINS, async (d) => d + 37);
      const sync = runVerdict(r, k, hash);
      expect(live.twins).toEqual(sync.twins);
      expect(live.percentile).toBe(sync.percentile);
      expect(live.median).toBe(sync.median);
      expect(live.verdict).toBe(sync.verdict);
      expect(live.real).toEqual(sync.real);
      expect(counts[0]).toBe(37);
      expect(counts.at(-1)).toBe(N_TWINS);
      expect([...seen].sort((a, b) => a - b)).toEqual(sync.twins); // the last batch shows every twin
    }
  });
});

describe("speed", () => {
  it("1,000 twins on 3 years of 1d and on 6 months of 1h take well under 2 s", async () => {
    const shortHold: Rule = { ...base, entry: [{ type: "rsi", n: 14, op: "<", value: 45 }], exit: [{ type: "hold_bars", n: 2 }] };
    const timings: string[] = [];
    for (const [name, k, tf] of [["3y 1d", daily, "1d"], ["6m 1h", hourly, "1h"]] as const) {
      const r: Rule = { ...shortHold, timeframe: tf };
      const t0 = performance.now();
      const v = runVerdict(r, k, await ruleHash(r));
      const ms = performance.now() - t0;
      timings.push(`${name}: ${v.real.nTrades} trades, ${ms.toFixed(0)} ms`);
      expect(ms).toBeLessThan(2000);
    }
    console.log(timings.join(" | "));
  });
});
