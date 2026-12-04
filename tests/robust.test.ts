import { describe, expect, it } from "vitest";
import type { Candle } from "../src/data";
import { EXAMPLES } from "../src/examples";
import { buildRow, covers, nextWindow, robustChecks, summary, type Row } from "../src/robust";
import type { Rule } from "../src/rule";
import { validateRule } from "../src/validate";

const v = validateRule(EXAMPLES.demo);
if (!v.ok) throw new Error("example invalid");
const rule: Rule = v.rule; // BTCUSDT 1d 2022-01-01..2025-01-01
const NOW = Date.parse("2026-12-04T10:00:00Z");

describe("window shift", () => {
  it("starts at the old end, same length, capped at today", () => {
    const w = nextWindow(rule, NOW)!;
    expect(w.start).toBe(new Date(Date.parse(rule.window.end)).toISOString());
    expect(Date.parse(w.end)).toBe(Math.min(Math.floor(NOW / 86_400_000) * 86_400_000, 2 * Date.parse(rule.window.end) - Date.parse(rule.window.start)));
  });
  it("is null when the window ends today", () => {
    expect(nextWindow(rule, Date.parse(rule.window.end))).toBeNull();
  });
  it("ends at the start of the current bar, never inside an unfinished candle", () => {
    expect(nextWindow(rule, NOW)!.end).toBe("2026-12-04T00:00:00.000Z");
  });
  it("is null when only the current bar has passed since the window end", () => {
    expect(nextWindow(rule, Date.parse(rule.window.end) + 86_400_000 * 2 - 1)).toBeNull();
  });
});

describe("covers", () => {
  const bar = 86_400_000;
  const c = (t: number): Candle => ({ t, o: 1, h: 1, l: 1, c: 1, v: 1 });
  it("needs the first bar at or before start and the last bar to reach end - bar", () => {
    const all = [c(0), c(bar), c(2 * bar), c(3 * bar)];
    expect(covers(all, 0, 4 * bar, bar)).toBe(true);
    expect(covers(all, 0, 5 * bar, bar)).toBe(false);
    expect(covers(all, -bar, 4 * bar, bar)).toBe(false);
    expect(covers([c(0)], 0, bar, bar)).toBe(false);
  });
});

describe("checks", () => {
  it("other 3 markets plus the later period, rule otherwise unchanged", () => {
    const c = robustChecks(rule, NOW);
    expect(c).toHaveLength(4);
    expect(c.slice(0, 3).map((x) => x.rule.asset)).toEqual(["ETHUSDT", "SOLUSDT", "BNBUSDT"]);
    expect(c[0]!.rule.window).toEqual(rule.window);
    expect(c[3]!.rule.asset).toBe(rule.asset);
    expect({ ...c[3]!.rule, window: rule.window }).toEqual(rule);
  });
});

describe("other markets", () => {
  it("lists the four majors minus the rule's own asset", () => {
    const c = robustChecks({ ...rule, asset: "XRPUSDT" }, NOW);
    expect(c.slice(0, 4).map((x) => x.rule.asset)).toEqual(["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT"]);
    expect(c).toHaveLength(5);
  });
});

describe("rows", () => {
  const bars = (n: number): Candle[] =>
    Array.from({ length: n }, (_, i) => ({ t: i * 86_400_000, o: 100, h: 101, l: 99, c: 100 + Math.sin(i / 5) * 5, v: 1 }));
  const check = robustChecks(rule, NOW)[0]!;
  it("builds a row with a hash", async () => {
    const r = await buildRow(check, async () => bars(400));
    expect(r.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(r.verdict).toBeDefined();
  });
  it("turns a load failure into a row error", async () => {
    const r = await buildRow(check, async () => {
      throw new Error("HTTP 500");
    });
    expect(r.error).toBe("HTTP 500");
    expect(r.hash).toMatch(/^[0-9a-f]{64}$/);
  });
  it("flags empty data", async () => {
    expect((await buildRow(check, async () => [])).error).toMatch(/No candles/);
  });
});

describe("summary", () => {
  const row = (verdict?: Row["verdict"]): Row => ({ label: "x", hash: "", verdict });
  it("counts passes among checks that ran", () => {
    expect(summary([row("PASS"), row("FAIL"), row("NOT ENOUGH TRADES"), row()])).toBe("Holds up in 1 of 2 checks.");
  });
});
