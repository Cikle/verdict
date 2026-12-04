import { describe, expect, it } from "vitest";
import { MAX_DAY_HBAR, decodeLog, encodeLog, type Decision, type Logged } from "../src/agent";
import { applyReview, criticEntry, decodeCritic, review, type CriticState } from "../src/critic";
import { logTable } from "../src/view-agent";

const H = "b".repeat(64);
const ok: CriticState = { verdict: "PASS", signal: "entry", position: 0, tokens: 0, spent: 0, hbar: 100 };
const buy = (size = 5): Decision => ({ action: "buy", size, reason: "r" });

describe("critic review", () => {
  it("concurs with a buy that fits its own read of the state", () => {
    expect(review(buy(), ok).call).toBe("concur");
  });

  it("vetoes a buy when its fresh read disagrees", () => {
    expect(review(buy(), { ...ok, verdict: "FAIL" }).why).toMatch(/not PASS/);
    expect(review(buy(), { ...ok, signal: "none" }).why).toMatch(/not entry/);
    expect(review(buy(), { ...ok, position: 10 }).why).toMatch(/already holds/);
    expect(review(buy(6), ok).why).toMatch(/trade limit/);
    expect(review(buy(), { ...ok, spent: MAX_DAY_HBAR - 4.99 }).call).toBe("veto");
    expect(review(buy(), { ...ok, spent: MAX_DAY_HBAR - 5 }).call).toBe("concur");
    expect(review(buy(), { ...ok, hbar: 24.99 }).why).toMatch(/reserve/);
    expect(review(buy()).call).toBe("veto"); // no state read
  });

  it("lets an owner-approved large order through the trade limit and the signal check, not the day limit", () => {
    const approved: Decision = { action: "buy", size: 8, reason: "", ref: "abcd1234" };
    expect(review(approved, { ...ok, signal: "none" }).call).toBe("concur");
    expect(review(approved, { ...ok, spent: 10 }).why).toMatch(/day limit/);
    expect(review(approved, { ...ok, verdict: "FAIL" }).call).toBe("veto");
  });

  it("checks a sell against the position and the account", () => {
    const sell = (size: number): Decision => ({ action: "sell", size, reason: "" });
    expect(review(sell(10), { ...ok, position: 10, tokens: 10 }).call).toBe("concur");
    expect(review(sell(10), { ...ok, position: 0, tokens: 10 }).call).toBe("veto");
    expect(review(sell(10), { ...ok, position: 10, tokens: 5 }).call).toBe("veto");
  });

  it("always concurs with a hold", () => {
    expect(review({ action: "hold", size: 0, reason: "" })).toEqual({ call: "concur", why: "hold: no money moves" });
  });

  it("a veto turns the trade into a hold and keeps the guard", () => {
    const d = applyReview({ ...buy(), guard: "size cut from 6 to 5 HBAR" }, { call: "veto", why: "x" });
    expect(d).toMatchObject({ action: "hold", size: 0, guard: "size cut from 6 to 5 HBAR; critic veto: x" });
    expect(applyReview(buy(), { call: "concur", why: "y" })).toEqual(buy());
  });

  it("round-trips its HCS message and the decision's link to it", () => {
    const ce = criticEntry(H, buy(), { call: "veto", why: "w" });
    expect(decodeCritic(JSON.stringify(ce))).toEqual({ v: 1, rule: H, of: "buy 5", call: "veto", why: "w" });
    expect(decodeCritic('{"v":1}')).toBeNull();
    const e = { v: 1 as const, rule: H, name: "n", verdict: "PASS", pct: 0.97, signal: "entry" as const, action: "hold" as const, size: 0, reason: "", ck: "veto" as const, cs: 3 };
    expect(decodeLog(encodeLog(e))).toEqual(e);
    expect(decodeLog(JSON.stringify({ ...e, ck: "maybe" }))).toBeNull();
    const html = logTable([{ ...e, seq: 1, ts: "1700000000.0" } as Logged], "0.0.1", 1, "0.0.2");
    expect(html).toContain('Critic: <a href="https://hashscan.io/testnet/topic/0.0.2" target="_blank" rel="noopener" title="critic message 3">veto&nbsp;#3</a>');
  });
});
