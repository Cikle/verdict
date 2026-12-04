import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { runBacktest } from "../src/backtest";
import { liveSignal } from "../src/agent";
import { sliceWindow, type Candle } from "../src/data";
import { describe as describeRule } from "../src/describe";
import { defaultBlock, draftToRule, emptyDraft, ruleToDraft, typesFor } from "../src/builder";
import { EXAMPLES } from "../src/examples";
import { ANSWER_SCHEMA, toResponse } from "../src/idea";
import { ruleHash } from "../src/hash";
import { blockSignal, bollinger, ema, entrySignal, macd } from "../src/indicators";
import type { Rule } from "../src/rule";
import { firstEntryBar, mulberry32, runVerdict, twinReturn } from "../src/twins";
import { validateRule } from "../src/validate";
import { loadFixture } from "./helpers";

// open = close, so a fill at "open of bar i" is easy to read off the closes.
const mk = (closes: number[], vols?: number[]): Candle[] =>
  closes.map((c, i) => ({ t: i * 86_400_000, o: c, h: c + 1, l: c - 1, c, v: vols?.[i] ?? 1 }));

const base = { v: 1, asset: "BTCUSDT", timeframe: "1d", window: { start: "2022-01-01T00:00:00Z", end: "2025-01-01T00:00:00Z" }, fee_bps: 0 };
const UP = { type: "pct_change", n: 1, op: ">", value: 0 }; // true on any up bar
const rule = (extra: object): Rule => {
  const v = validateRule({ ...base, entry: [UP], exit: [{ type: "hold_bars", n: 1000 }], ...extra });
  if (!v.ok) throw new Error(v.errors.join("; "));
  return v.rule;
};

describe("indicators v2, by hand", () => {
  it("ema is seeded with the simple average", () => {
    const e = ema([1, 2, 3, 4, 5, 6], 3);
    expect(e.slice(0, 2).every(Number.isNaN)).toBe(true);
    expect(e.slice(2)).toEqual([2, 3, 4, 5]);
  });

  it("macd line and signal line", () => {
    const m = macd([1, 2, 3, 4, 6, 5], 2, 3, 2);
    expect(m.line[2]).toBeCloseTo(0.5, 10);
    expect(m.line[4]).toBeCloseTo(2 / 3, 10);
    expect(m.line[5]).toBeCloseTo(0.305556, 5);
    expect(m.signal[2]).toBeNaN();
    expect(m.signal[3]).toBeCloseTo(0.5, 10);
    expect(m.signal[4]).toBeCloseTo(0.611111, 5);
    expect(m.signal[5]).toBeCloseTo(0.407407, 5);
    const b = (op: "above" | "below") => blockSignal({ type: "macd", fast: 2, slow: 3, signal: 2, op }, mk([1, 2, 3, 4, 6, 5]));
    expect(b("above")).toEqual([false, false, false, false, true, false]);
    expect(b("below")).toEqual([false, false, false, false, false, true]);
  });

  it("ema_cross fires only on the bar of the cross", () => {
    const up = blockSignal({ type: "ema_cross", fast: 2, slow: 3, dir: "up" }, mk([5, 4, 3, 2, 3, 6, 9]));
    expect(up).toEqual([false, false, false, false, false, true, false]);
    const dn = blockSignal({ type: "ema_cross", fast: 2, slow: 3, dir: "down" }, mk([1, 3, 5, 6, 3, 1]));
    expect(dn).toEqual([false, false, false, false, false, true]);
    expect(blockSignal({ type: "ema_cross", fast: 2, slow: 3, dir: "up" }, mk([1, 3, 5, 6, 3, 1])).some(Boolean)).toBe(false);
  });

  it("bollinger bands use the population standard deviation", () => {
    const b = bollinger([10, 10, 10, 13], 3, 1);
    expect(b.upper[3]).toBeCloseTo(11 + Math.SQRT2, 10);
    expect(b.lower[2]).toBe(10);
    expect(blockSignal({ type: "bollinger", n: 3, k: 1, side: "above_upper" }, mk([10, 10, 10, 13]))).toEqual([false, false, false, true]);
    expect(blockSignal({ type: "bollinger", n: 3, k: 1, side: "below_lower" }, mk([10, 10, 10, 7]))).toEqual([false, false, false, true]);
  });

  it("volume_spike compares with the n bars before, not including this one", () => {
    const k = mk([1, 1, 1, 1, 1], [10, 10, 10, 25, 10]);
    expect(blockSignal({ type: "volume_spike", n: 3, mult: 2 }, k)).toEqual([false, false, false, true, false]);
  });

  it("new signals never depend on later bars", () => {
    const c = [10, 12, 9, 14, 8, 15, 11, 16, 7, 13, 9, 12];
    const v = [5, 9, 3, 12, 4, 20, 6, 3, 30, 5, 7, 8];
    const blocks = [
      { type: "ema_cross", fast: 2, slow: 4, dir: "up" },
      { type: "macd", fast: 2, slow: 4, signal: 3, op: "above" },
      { type: "bollinger", n: 4, k: 1, side: "below_lower" },
      { type: "volume_spike", n: 3, mult: 1.5 },
    ] as const;
    for (const b of blocks) expect(blockSignal(b, mk(c, v)).slice(0, 8)).toEqual(blockSignal(b, mk(c.slice(0, 8), v.slice(0, 8))));
  });
});

describe("exits fill at the next open after a close is past the level", () => {
  it("stop-loss", () => {
    const r = runBacktest(rule({ stop_loss_pct: 5 }), mk([100, 101, 102, 95, 94, 93, 99, 100]));
    // bought at open 2 (102); level 96.9; close 95 on bar 3 is past it; sold at open 4 (94)
    expect(r.trades[0]).toMatchObject({ entryIdx: 2, exitIdx: 4, entryPrice: 102, exitPrice: 94 });
  });

  it("take-profit", () => {
    const r = runBacktest(rule({ take_profit_pct: 5 }), mk([100, 101, 102, 104, 110, 111, 109, 108]));
    // level 107.1; bar 3 (104) is below it, bar 4 (110) is past it; sold at open 5
    expect(r.trades[0]).toMatchObject({ entryIdx: 2, exitIdx: 5, exitPrice: 111 });
  });

  it("trailing stop follows the highest close", () => {
    const r = runBacktest(rule({ trailing_stop_pct: 5 }), mk([100, 101, 102, 110, 108, 104, 103, 100]));
    // peak 110 -> level 104.5; 108 holds, 104 is past it (bar 5); sold at open 6
    expect(r.trades[0]).toMatchObject({ entryIdx: 2, exitIdx: 6, exitPrice: 103 });
  });

  it("a stop that never triggers leaves the trade open to the end", () => {
    const r = runBacktest(rule({ stop_loss_pct: 50 }), mk([100, 101, 102, 103, 104]));
    expect(r.trades).toHaveLength(1);
    expect(r.trades[0]!.exitIdx).toBe(5);
  });

  it("an exit block and a stop work together; the earlier one wins", () => {
    const r = runBacktest(rule({ exit: [{ type: "hold_bars", n: 1 }], stop_loss_pct: 5 }), mk([100, 101, 102, 95, 94]));
    expect(r.trades[0]).toMatchObject({ entryIdx: 2, exitIdx: 3 });
  });
});

describe("entry_any", () => {
  const k = mk([100, 101, 110, 111, 100]);
  it("needs all of entry AND one of entry_any", () => {
    const any = [{ type: "pct_change", n: 1, op: ">", value: 5 }, { type: "pct_change", n: 1, op: "<", value: -50 }];
    expect(entrySignal(rule({ exit: [{ type: "hold_bars", n: 1 }] }), k)).toEqual([false, true, true, true, false]);
    expect(entrySignal(rule({ entry_any: any, exit: [{ type: "hold_bars", n: 1 }] }), k)).toEqual([false, false, true, false, false]);
  });
  it("a second block can supply the 'any'", () => {
    const any = [{ type: "pct_change", n: 1, op: ">", value: 50 }, { type: "pct_change", n: 1, op: ">", value: 0.5 }];
    expect(entrySignal(rule({ entry_any: any }), k)).toEqual([false, true, true, true, false]);
  });
  it("is checked by the validator", () => {
    expect(validateRule({ ...base, entry: [UP], entry_any: [], exit: [] }).ok).toBe(false);
    expect(validateRule({ ...base, entry: [UP], entry_any: [{ type: "hold_bars", n: 2 }], stop_loss_pct: 5, exit: [] }).ok).toBe(false);
  });
});

describe("validator, new fields", () => {
  const ok = (x: object) => validateRule({ ...base, entry: [UP], stop_loss_pct: 5, exit: [], ...x }).ok;
  it("checks the new blocks", () => {
    expect(ok({ entry: [{ type: "ema_cross", fast: 12, slow: 26, dir: "up" }] })).toBe(true);
    expect(ok({ entry: [{ type: "ema_cross", fast: 26, slow: 12, dir: "up" }] })).toBe(false);
    expect(ok({ entry: [{ type: "macd", fast: 12, slow: 26, signal: 9, op: "above" }] })).toBe(true);
    expect(ok({ entry: [{ type: "macd", fast: 12, slow: 26, op: "above" }] })).toBe(false);
    expect(ok({ entry: [{ type: "bollinger", n: 20, k: 2, side: "below_lower" }] })).toBe(true);
    expect(ok({ entry: [{ type: "bollinger", n: 20, k: 2, side: "middle" }] })).toBe(false);
    expect(ok({ entry: [{ type: "volume_spike", n: 20, mult: 2 }] })).toBe(true);
    expect(ok({ entry: [{ type: "volume_spike", n: 20, mult: 0 }] })).toBe(false);
  });
  it("checks the stop percents and drops them when absent", () => {
    expect(ok({ stop_loss_pct: 0 })).toBe(false);
    expect(ok({ stop_loss_pct: 100 })).toBe(false);
    expect(ok({ take_profit_pct: 150 })).toBe(true);
    expect(ok({ trailing_stop_pct: "5" })).toBe(false);
    const v = validateRule({ ...base, entry: [UP], exit: [{ type: "hold_bars", n: 2 }] });
    expect(v.ok && Object.keys(v.rule).sort()).toEqual(["asset", "entry", "exit", "fee_bps", "timeframe", "v", "window"]);
  });
});

describe("hashes did not move", () => {
  const entries = JSON.parse(readFileSync("public/registry.json", "utf8")) as { hash: string; rule: unknown; example?: boolean }[];
  it("every registry rule still hashes to its registered hash after validation", async () => {
    expect(entries.length).toBeGreaterThanOrEqual(4);
    for (const e of entries) {
      const v = validateRule(e.rule);
      if (!v.ok) throw new Error(v.errors.join("; "));
      expect(await ruleHash(v.rule)).toBe(e.hash);
    }
  });
  it("the three example hashes are the ones on the registry page", async () => {
    const pinned = [
      "7c5f2ae774c2ee2433e798489ca93abd4143d754ebc3c95e34660d34e49b400c",
      "4b6f97edf4323f1a21932fbc9113d581d189d687f701739c9ce96bee01b65e92",
      "67fa5d2367bdedae54ddfef45fc353017f0f91b9ba7142869c4929bd7768aa18",
    ];
    for (const [id, h] of [["btc1d", pinned[0]], ["eth4h", pinned[1]], ["btc1h", pinned[2]]] as const) {
      const v = validateRule(EXAMPLES[id]);
      if (!v.ok) throw new Error(v.errors.join("; "));
      expect(await ruleHash(v.rule)).toBe(h);
    }
  });
});

describe("twins with stop exits", () => {
  const k = sliceWindow(loadFixture("btcusdt-1d-2022-2024"), { start: "2022-01-01T00:00:00Z", end: "2025-01-01T00:00:00Z" });
  const r = rule({
    entry: [{ type: "ema_cross", fast: 10, slow: 30, dir: "up" }],
    entry_any: [{ type: "volume_spike", n: 10, mult: 0.5 }, { type: "rsi", n: 14, op: ">", value: 0 }],
    exit: [], stop_loss_pct: 4, take_profit_pct: 12,
  });
  it("trade count and holding lengths come from the stop exits, and twins reuse them", async () => {
    const v = runVerdict(r, k, await ruleHash(r));
    expect(v.real.nTrades).toBeGreaterThanOrEqual(3);
    // at least one trade really ended on a stop level (the close one bar before the sale was past it)
    const stopped = v.real.trades.filter((t) => t.exitIdx < k.length && (k[t.exitIdx - 1]!.c <= t.entryPrice * 0.96 || k[t.exitIdx - 1]!.c >= t.entryPrice * 1.12));
    expect(stopped.length).toBeGreaterThan(0);
    expect(v.twins).toHaveLength(1000);
    expect(v.twins.every(Number.isFinite)).toBe(true);
    const holds = v.real.trades.map((t) => t.exitIdx - t.entryIdx);
    const rng = mulberry32(7);
    for (let i = 0; i < 50; i++) expect(Number.isFinite(twinReturn(k, holds, 0, rng, firstEntryBar(r)))).toBe(true);
  });
  it("first entry bar waits for every block's history, and for the cheapest 'any' block", () => {
    expect(firstEntryBar(rule({ entry: [{ type: "ema_cross", fast: 12, slow: 26, dir: "up" }] }))).toBe(27);
    expect(firstEntryBar(rule({ entry: [{ type: "macd", fast: 12, slow: 26, signal: 9, op: "above" }] }))).toBe(34);
    expect(firstEntryBar(rule({ entry: [{ type: "bollinger", n: 20, k: 2, side: "below_lower" }] }))).toBe(20);
    expect(firstEntryBar(rule({ entry: [{ type: "volume_spike", n: 20, mult: 2 }] }))).toBe(21);
    expect(firstEntryBar(rule({ entry: [UP], entry_any: [{ type: "price_vs_sma", n: 50, side: "above" }, { type: "price_vs_sma", n: 80, side: "above" }] }))).toBe(50);
  });
});

describe("builder and idea drafting", () => {
  it("every block type validates in entry, entry_any and exit, and survives rule -> draft -> rule", () => {
    for (const list of ["entry", "entry_any", "exit"] as const) {
      for (const t of typesFor(list)) {
        const d = emptyDraft();
        d[list] = [defaultBlock(t)];
        d.stop_loss = 5;
        d.take_profit = 10;
        d.trailing_stop = 4;
        const v = validateRule(draftToRule(d));
        if (!v.ok) throw new Error(`${list}/${t}: ${v.errors.join("; ")}`);
        expect(draftToRule(ruleToDraft(v.rule))).toEqual(v.rule);
      }
    }
  });
  it("an empty entry_any and empty stops stay out of the rule", () => {
    expect(Object.keys(draftToRule(emptyDraft()))).toEqual(["v", "asset", "timeframe", "window", "fee_bps", "entry", "exit"]);
  });
  it("the drafting schema offers the new blocks and fields, and nulls are dropped", () => {
    const props = ANSWER_SCHEMA.properties.rule.properties as Record<string, unknown>;
    for (const f of ["entry_any", "stop_loss_pct", "take_profit_pct", "trailing_stop_pct"]) expect(props).toHaveProperty(f);
    expect(JSON.stringify(props.entry)).toContain("#/$defs/block");
    expect(JSON.stringify(ANSWER_SCHEMA.$defs.block)).toContain("volume_spike");
    const r = toResponse({
      questions: [], note: "",
      rule: { ...base, entry: [UP], entry_any: [], exit: [], max_hold_bars: null, stop_loss_pct: 5, take_profit_pct: null, trailing_stop_pct: null },
    });
    expect(r.ok && Object.keys(r.rule).includes("entry_any")).toBe(false);
    expect(r.ok && r.rule.stop_loss_pct).toBe(5);
  });
});

describe("plain English and agent", () => {
  it("describe covers the new fields and says stops use closes", () => {
    const s = describeRule(
      rule({ entry: [{ type: "ema_cross", fast: 12, slow: 26, dir: "up" }], entry_any: [{ type: "macd", fast: 12, slow: 26, signal: 9, op: "above" }, { type: "volume_spike", n: 20, mult: 2 }], exit: [{ type: "bollinger", n: 20, k: 2, side: "above_upper" }], stop_loss_pct: 5, take_profit_pct: 10, trailing_stop_pct: 4 }),
    );
    expect(s).toContain("12-bar exponential average crosses above the 26-bar one");
    expect(s).toContain("at least one of these is true: MACD(12, 26, 9) is above its signal line or volume is more than 2 times");
    expect(s).toContain("5% or more below the buy price");
    expect(s).toContain("10% or more above the buy price");
    expect(s).toContain("4% or more below its highest close since the buy");
    expect(s).toContain("closing prices only");
  });
  it("the agent exits on a stop, measured from the simulated entry", () => {
    const r = rule({ stop_loss_pct: 5 });
    expect(liveSignal(r, mk([100, 101, 102, 103]))).toBe("entry");
    expect(liveSignal(r, mk([100, 101, 102, 95]))).toBe("exit");
  });
});
