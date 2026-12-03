import { describe, expect, it } from "vitest";
import { validateRule } from "../src/validate";

export const good = {
  v: 1,
  asset: "BTCUSDT",
  timeframe: "1d",
  window: { start: "2022-01-01T00:00:00Z", end: "2024-12-31T00:00:00Z" },
  entry: [
    { type: "price_vs_sma", n: 50, side: "above" },
    { type: "rsi", n: 14, op: "<", value: 40 },
  ],
  exit: [{ type: "breakout", n: 10, dir: "low" }],
  max_hold_bars: 30,
};

const errorsOf = (r: unknown) => {
  const v = validateRule(r);
  return v.ok ? [] : v.errors;
};

describe("validateRule", () => {
  it("accepts a good rule and defaults fee_bps to 10", () => {
    const v = validateRule(good);
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.rule.fee_bps).toBe(10);
  });

  it("reports readable errors", () => {
    const bad = { ...good, entry: [{ type: "rsi", n: 14, op: "<", value: 140 }] };
    expect(errorsOf(bad)).toContain("rsi.value must be 0-100");
  });

  it("rejects bad timeframe, window order and unknown fields", () => {
    const e = errorsOf({ ...good, timeframe: "5m", window: { start: "2024-01-01", end: "2023-01-01" }, x: 1 });
    expect(e.join("|")).toMatch(/timeframe/);
    expect(e.join("|")).toMatch(/window.start must be before/);
    expect(e.join("|")).toMatch(/x is not a known field/);
  });

  it("rejects hold_bars in entry and empty entry", () => {
    expect(errorsOf({ ...good, entry: [{ type: "hold_bars", n: 3 }] })).toContain(
      "hold_bars can only be used in exit",
    );
    expect(errorsOf({ ...good, entry: [] })).toContain("entry needs at least one block");
  });

  it("allows exit by max_hold_bars only, but not with nothing", () => {
    expect(validateRule({ ...good, exit: [] }).ok).toBe(true);
    const { max_hold_bars: _m, ...noMax } = good;
    expect(errorsOf({ ...noMax, exit: [] })).toContain("exit needs at least one block or max_hold_bars");
  });

  it("rejects non-objects and non-integer n", () => {
    expect(errorsOf(null)).toEqual(["rule must be a JSON object"]);
    expect(errorsOf({ ...good, exit: [{ type: "hold_bars", n: 2.5 }] })).toContain(
      "hold_bars.n must be a whole number 1-1000",
    );
  });
});
