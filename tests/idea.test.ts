import { describe, expect, it } from "vitest";
import { MAX_IDEA_CHARS, checkRequest, toResponse, userMessage } from "../src/idea";
import { EXAMPLE_ANSWER, EXAMPLE_FIRST, EXAMPLE_IDEA, EXAMPLE_SECOND } from "../src/idea-example";

const rule = {
  v: 1,
  asset: "BTCUSDT",
  timeframe: "1d",
  window: { start: "2024-01-01T00:00:00Z", end: "2026-01-01T00:00:00Z" },
  fee_bps: 10,
  entry: [{ type: "pct_change", n: 7, op: "<", value: -15 }],
  exit: [{ type: "rsi", n: 14, op: ">", value: 60 }],
  max_hold_bars: 30,
};

describe("saved example", () => {
  it("passes the same checks as a live answer", () => {
    for (const saved of [EXAMPLE_FIRST, EXAMPLE_SECOND]) {
      const r = toResponse(saved);
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.questions).toEqual(saved.questions);
    }
  });
  it("replays as a valid request", () => {
    expect(checkRequest({ idea: EXAMPLE_IDEA, answers: [EXAMPLE_ANSWER] }).ok).toBe(true);
  });
});

describe("checkRequest", () => {
  it("accepts an idea with answers", () => {
    expect(checkRequest({ idea: "buy dips", answers: [{ q: "how big?", a: "15%" }] }).ok).toBe(true);
  });
  it("rejects empty, non-JSON-object and malformed answers", () => {
    expect(checkRequest({ idea: "  " }).ok).toBe(false);
    expect(checkRequest(null).ok).toBe(false);
    expect(checkRequest({ idea: "x", answers: [{ q: 1 }] }).ok).toBe(false);
    expect(checkRequest({ idea: "x", answers: "no" }).ok).toBe(false);
  });
  it("caps total length so one request cannot cost much", () => {
    expect(checkRequest({ idea: "x".repeat(MAX_IDEA_CHARS + 1) }).ok).toBe(false);
    expect(checkRequest({ idea: "x".repeat(MAX_IDEA_CHARS - 5), answers: [{ q: "q", a: "aaaaaa" }] }).ok).toBe(false);
  });
});

describe("toResponse", () => {
  it("drops the null fields of the flat block shape the schema uses", () => {
    const nul = { fast: null, slow: null, signal: null, op: null, dir: null, value: null, k: null, mult: null };
    const r = toResponse({ questions: [], note: "", rule: { ...rule, entry: [{ type: "price_vs_sma", n: 50, side: "above", ...nul }], exit: [{ type: "price_vs_sma", n: 50, side: "below", ...nul }] } });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.rule.entry[0]).toEqual({ type: "price_vs_sma", n: 50, side: "above" });
  });
  it("passes a valid rule through the same validator", () => {
    const r = toResponse({ questions: [], note: "n", rule });
    expect(r.ok && r.rule.max_hold_bars).toBe(30);
  });
  it("drops a null time stop instead of failing", () => {
    const r = toResponse({ questions: [], note: "", rule: { ...rule, max_hold_bars: null } });
    expect(r.ok && "max_hold_bars" in r.rule).toBe(false);
  });
  it("rejects a rule the validator rejects", () => {
    const r = toResponse({ questions: [], note: "", rule: { ...rule, entry: [{ type: "hold_bars", n: 3 }] } });
    expect(r.ok).toBe(false);
  });
  it("keeps at most 3 questions", () => {
    const r = toResponse({ questions: ["a", "b", "c", "d"], note: "", rule });
    expect(r.ok && r.questions).toEqual(["a", "b", "c"]);
  });
  it("handles a missing rule", () => {
    expect(toResponse({ questions: [] }).ok).toBe(false);
    expect(toResponse(null).ok).toBe(false);
  });
});

describe("userMessage", () => {
  it("wraps the idea and answers as data with today's date", () => {
    const m = userMessage({ idea: "buy dips", answers: [{ q: "how big?", a: "15%" }] }, "2026-12-04");
    expect(m).toContain("Today is 2026-12-04.");
    expect(m).toContain("<idea>\nbuy dips\n</idea>");
    expect(m).toContain("Q: how big?\nA: 15%");
  });
});
