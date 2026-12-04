import { describe, expect, it } from "vitest";
import { daysLeft, rankBoard, type BoardRow } from "../src/leaderboard";
import type { RegistryEntry } from "../src/registry";
import { boardHtml } from "../src/view-registry";

const entry = (name: string, end = "2027-01-11T00:00:00Z") => ({ name, hash: "a".repeat(64), rule: { window: { start: "2026-12-01T00:00:00Z", end } } }) as unknown as RegistryEntry;
const row = (name: string, o: Partial<BoardRow>): BoardRow => ({ entry: entry(name), trades: 0, ret: null, hold: null, closed: false, ...o });

describe("rankBoard", () => {
  it("puts closed verdicts first by percentile, then open by trades, then return", () => {
    const rows = [
      row("open-1", { trades: 1, ret: 0.5 }),
      row("open-3-low", { trades: 3, ret: -0.1 }),
      row("open-3-high", { trades: 3, ret: 0.2 }),
      row("closed-none", { closed: true, verdict: "NOT ENOUGH TRADES", trades: 2 }),
      row("closed-90", { closed: true, verdict: "PASS", percentile: 0.9, trades: 6 }),
      row("closed-50", { closed: true, verdict: "INDISTINGUISHABLE FROM LUCK", percentile: 0.5, trades: 7 }),
      row("open-none", {}),
    ];
    expect(rankBoard(rows).map((r) => r.entry.name)).toEqual(["closed-90", "closed-50", "closed-none", "open-3-high", "open-3-low", "open-1", "open-none"]);
  });

  it("does not mutate its input", () => {
    const rows = [row("b", {}), row("a", { trades: 1 })];
    rankBoard(rows);
    expect(rows[0]!.entry.name).toBe("b");
  });
});

describe("daysLeft and boardHtml", () => {
  const now = Date.parse("2026-12-04T12:00:00Z");
  it("rounds up and never goes below 0", () => {
    expect(daysLeft(entry("x"), now)).toBe(38);
    expect(daysLeft(entry("x", "2026-12-01T00:00:00Z"), now)).toBe(0);
  });

  it("renders computed numbers, one error line per failed rule and the note", () => {
    const html = boardHtml([row("alpha", { trades: 2, ret: 0.0123, hold: -0.05 })], ["beta: HTTP 451"], now);
    expect(html).toContain("2 of 5");
    expect(html).toContain("1.2%");
    expect(html).toContain("-5.0%");
    expect(html).toContain("38");
    expect(html).toContain("beta: HTTP 451");
    expect(html).toContain("A rule needs 5 trades before it gets a verdict.");
    expect(boardHtml([], [], now)).toContain("No rule is in a forward test yet.");
  });

  it("shows the final verdict for a closed window", () => {
    const html = boardHtml([row("c", { closed: true, trades: 6, ret: 0.1, hold: 0.02, verdict: "PASS", percentile: 0.97 })], [], now);
    expect(html).toContain("Pass");
    expect(html).toContain("97%");
    expect(html).toContain("closed");
  });
});
