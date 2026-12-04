import { describe, expect, it } from "vitest";
import { adjustedBar, beyondTwins, luckHtml, passesAdjusted, readTested, recordTested, resetTested } from "../src/luck";

function fakeStore() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

describe("adjusted bar (Šidák)", () => {
  it("is 95% for one try and rises with tries", () => {
    expect(adjustedBar(1)).toBeCloseTo(0.95, 12);
    expect(adjustedBar(0)).toBeCloseTo(0.95, 12);
    expect(adjustedBar(10)).toBeCloseTo(0.95 ** 0.1, 12);
    expect(adjustedBar(10)).toBeCloseTo(0.9949, 4);
    expect(adjustedBar(50)).toBeGreaterThan(adjustedBar(10));
  });
  it("flags bars past 99.9%", () => {
    expect(beyondTwins(51)).toBe(false);
    expect(beyondTwins(52)).toBe(true);
  });
  it("passes only at or above the bar", () => {
    expect(passesAdjusted(0.96, 1)).toBe(true);
    expect(passesAdjusted(0.96, 10)).toBe(false);
    expect(passesAdjusted(0.999, 10)).toBe(true);
  });
});

describe("counter", () => {
  it("dedupes by hash and resets", () => {
    const s = fakeStore();
    expect(recordTested("a", s)).toBe(1);
    expect(recordTested("a", s)).toBe(1);
    expect(recordTested("b", s)).toBe(2);
    resetTested(s);
    expect(readTested(s)).toEqual([]);
  });
  it("survives broken or missing storage", () => {
    expect(recordTested("a", undefined)).toBe(1);
    const bad = { getItem: () => "not json", setItem: () => { throw new Error("full"); } };
    expect(recordTested("a", bad)).toBe(1);
  });
});

describe("luckHtml", () => {
  it("shows count, bar, verdict and the twin cap", () => {
    const h = luckHtml(0.97, 60);
    expect(h).toContain("tested 60 rules");
    expect(h).toContain("still luck");
    expect(h).toContain("99.9%");
    expect(luckHtml(0.97, 1)).toContain("PASS");
  });
});
