import { describe, expect, it } from "vitest";
import {
  DEMO,
  MAX_DAY_HBAR,
  MAX_TRADE_HBAR,
  RESERVE_HBAR,
  decisionText,
  decodeLog,
  encodeLog,
  fetchLog,
  guard,
  liveSignal,
  positionOf,
  spentSince,
  type Facts,
  type LogEntry,
  type Logged,
} from "../src/agent";
import { sliceWindow } from "../src/data";
import { ruleHash } from "../src/hash";
import type { Rule } from "../src/rule";
import { runVerdict } from "../src/twins";
import { logTable } from "../src/view-agent";
import { loadFixture } from "./helpers";

const H = "a".repeat(64);
const facts = (x: Partial<Facts> = {}): Facts => ({
  name: "r",
  hash: H,
  demo: false,
  verdict: "PASS",
  percentile: 0.96,
  trades: 40,
  note: "",
  signal: "entry",
  position: 0,
  balance_hbar: 1000,
  spent_today_hbar: 0,
  ...x,
});
const buy = (size: number) => ({ action: "buy", size, reason: "strong" });

describe("guard", () => {
  it("lets a PASS rule with an entry signal buy", () => {
    expect(guard(buy(2), facts())).toEqual({ action: "buy", size: 2, reason: "strong" });
  });
  it("never opens a position for a rule that is not PASS", () => {
    for (const verdict of ["FAIL", "INDISTINGUISHABLE FROM LUCK", "NOT ENOUGH TRADES"])
      expect(guard(buy(2), facts({ verdict }))).toMatchObject({ action: "hold", size: 0, guard: "only PASS rules may open a position" });
  });
  it("needs an entry signal and no open position", () => {
    expect(guard(buy(2), facts({ signal: "none" })).action).toBe("hold");
    expect(guard(buy(2), facts({ signal: "exit" })).action).toBe("hold");
    expect(guard(buy(2), facts({ position: 10 })).action).toBe("hold");
  });
  it("clamps to the per-trade, per-day and reserve limits", () => {
    expect(guard(buy(1e9), facts())).toMatchObject({ action: "buy", size: MAX_TRADE_HBAR, guard: expect.stringMatching(/size cut/) });
    expect(guard(buy(5), facts({ spent_today_hbar: MAX_DAY_HBAR - 1 }))).toMatchObject({ action: "buy", size: 1 });
    expect(guard(buy(5), facts({ spent_today_hbar: MAX_DAY_HBAR }))).toMatchObject({ action: "hold", guard: "spending limit reached" });
    expect(guard(buy(5), facts({ balance_hbar: RESERVE_HBAR + 2 }))).toMatchObject({ action: "buy", size: 2 });
    expect(guard(buy(5), facts({ balance_hbar: RESERVE_HBAR }))).toMatchObject({ action: "hold" });
  });
  it("turns zero, negative and tiny sizes into hold", () => {
    for (const s of [0, -3, 0.1]) expect(guard(buy(s), facts()).action).toBe("hold");
  });
  it("turns malformed answers into hold", () => {
    for (const raw of [null, "buy", {}, { action: "short", size: 1, reason: "" }, { action: "buy", size: "5", reason: "" }, { action: "buy", size: NaN, reason: "" }, { action: "buy", size: Infinity, reason: "" }])
      expect(guard(raw, facts())).toMatchObject({ action: "hold", size: 0, guard: "invalid answer from the model" });
  });
  it("sells the whole position and only when there is one", () => {
    expect(guard({ action: "sell", size: 1, reason: "exit" }, facts({ verdict: "FAIL", position: 1234 }))).toEqual({ action: "sell", size: 1234, reason: "exit" });
    expect(guard({ action: "sell", size: 1, reason: "exit" }, facts())).toMatchObject({ action: "hold", guard: "no position to sell" });
  });
  it("caps the reason length", () => {
    expect(guard({ action: "hold", size: 0, reason: "x".repeat(1000) }, facts()).reason).toHaveLength(280);
  });
});

describe("liveSignal", () => {
  const k = loadFixture("ethusdt-4h-2024h1");
  it("reads the last closed bar", () => {
    const sigs = new Set(Array.from({ length: 200 }, (_, i) => liveSignal(DEMO.rule, k.slice(0, 100 + i))));
    expect(sigs).toEqual(new Set(["entry", "exit"])); // an SMA cross rule is always one or the other once warm
    expect(liveSignal(DEMO.rule, k.slice(0, 10))).toBe("none"); // not enough history
    expect(liveSignal(DEMO.rule, [])).toBe("none");
  });

  // Rising prices: price above its 3-bar average from bar 2, so the engine enters at the open of bar 3.
  const rising = Array.from({ length: 20 }, (_, i) => ({ t: i * 3_600_000, o: 100 + i, h: 101 + i, l: 99 + i, c: 100 + i, v: 1 }));
  const base = { v: 1, asset: "BTCUSDT", timeframe: "1h", window: { start: "2026-01-01T00:00:00Z", end: "2027-01-01T00:00:00Z" }, fee_bps: 10, entry: [{ type: "price_vs_sma", n: 3, side: "above" }] } as const;
  it("sells on a hold_bars exit once the position has been held that long", () => {
    const rule = { ...base, exit: [{ type: "hold_bars", n: 5 }] } as unknown as Rule;
    expect(liveSignal(rule, rising.slice(0, 7))).toBe("entry"); // held 4 bars
    expect(liveSignal(rule, rising.slice(0, 8))).toBe("exit"); // held 5 bars
  });
  it("sells on max_hold_bars the same way", () => {
    const rule = { ...base, exit: [{ type: "price_vs_sma", n: 3, side: "below" }], max_hold_bars: 5 } as unknown as Rule;
    expect(liveSignal(rule, rising.slice(0, 7))).toBe("entry");
    expect(liveSignal(rule, rising.slice(0, 8))).toBe("exit");
  });
});

describe("demo rule", () => {
  it("is PASS on its window", async () => {
    const r = runVerdict(DEMO.rule, sliceWindow(loadFixture("ethusdt-4h-2024h1"), DEMO.rule.window), await ruleHash(DEMO.rule));
    expect(r.verdict).toBe("PASS");
  });
  it("has the replay signals the demo uses (README: --demo-at)", () => {
    const k = loadFixture("ethusdt-4h-2024h1");
    const at = (iso: string) => liveSignal(DEMO.rule, k.filter((c) => c.t + 4 * 3_600_000 <= Date.parse(iso)));
    expect(at("2024-02-26T00:00:00Z")).toBe("entry");
    expect(at("2024-04-14T00:00:00Z")).toBe("exit");
  });
});

describe("decisionText", () => {
  const e: LogEntry = { v: 1, rule: "2b56d543" + "0".repeat(56), name: "r", verdict: "PASS", pct: 0.96, signal: "entry", action: "buy", size: 5, reason: "ok", tx: "0.0.5-1700000000-123" };
  it("names an executed trade, a hold, and a failed swap", () => {
    expect(decisionText(e)).toBe("buy r-2b56d543: verdict PASS, signal entry, 5 HBAR");
    expect(decisionText({ ...e, action: "hold", size: 0, tx: undefined, verdict: "NOT ENOUGH TRADES", signal: "none" })).toBe("hold r-2b56d543: verdict NOT ENOUGH TRADES, signal none");
    expect(decisionText({ ...e, tx: undefined, guard: "swap failed: x" })).toBe("hold r-2b56d543: verdict PASS, signal entry");
  });
  it("caps the length as a safety net", () => {
    expect(decisionText({ ...e, action: "hold", tx: undefined, verdict: "x".repeat(500) }).length).toBe(140);
  });
});

describe("decision log", () => {
  const e: LogEntry = { v: 1, rule: H, name: "r", verdict: "PASS", pct: 0.96, signal: "entry", action: "buy", size: 2, amt: 500, reason: "ok", tx: "0.0.5-1700000000-123", demo: true };
  it("round trips and rejects junk", () => {
    expect(decodeLog(encodeLog(e))).toEqual(e);
    expect(decodeLog("nope")).toBeNull();
    expect(decodeLog(JSON.stringify({ ...e, tx: "javascript:alert(1)" }))).toBeNull();
    expect(decodeLog(JSON.stringify({ ...e, action: "short" }))).toBeNull();
    expect(decodeLog(JSON.stringify({ ...e, rule: "x" }))).toBeNull();
  });
  it("refuses a message over 1024 bytes", () => {
    expect(() => encodeLog({ ...e, reason: "x".repeat(1100) })).toThrow(/1024/);
  });
  it("tracks positions and daily spend from executed trades only", () => {
    const at = (x: Partial<Logged>): Logged => ({ ...e, seq: 1, ts: "1700000000.0", ...x });
    const log = [at({}), at({ amt: 300, action: "sell" }), at({ tx: undefined, amt: 999 }), at({ rule: "b".repeat(64) })];
    expect(positionOf(log, H)).toBe(200);
    expect(spentSince(log, 1_700_000_000_000)).toBe(4);
    expect(spentSince(log, 1_700_000_001_000)).toBe(0);
  });
  it("renders escaped rows with HashScan links", () => {
    const html = logTable([{ ...e, reason: "<b>x</b>", seq: 3, ts: "1700000000.0" }], "0.0.9");
    expect(html).toContain("&#60;b&#62;x");
    expect(html).toContain("https://hashscan.io/testnet/transaction/0.0.5-1700000000-123");
    expect(html).toContain("https://hashscan.io/testnet/topic/0.0.9/message/3");
    expect(html).toContain(">demo<");
    expect(logTable([{ ...e, at: "2024-02-26T00:00:00.000Z", seq: 3, ts: "1700000000.0" }], "0.0.9")).toContain("replayed at 2024-02-26 00:00, not live");
    expect(decodeLog(JSON.stringify({ ...e, at: "nope" }))).toBeNull();
    expect(logTable([], "0.0.9")).toMatch(/not posted/);
  });
  it("reads the topic from the mirror node, newest first, following pages when asked", async () => {
    const b64 = (s: string) => Buffer.from(s).toString("base64");
    const pages: Record<string, unknown> = {
      "/api/v1/topics/0.0.9/messages?order=desc&limit=100": { messages: [{ message: b64(encodeLog(e)), sequence_number: 2, consensus_timestamp: "2.0" }], links: { next: "/next" } },
      "/next": { messages: [{ message: b64("junk"), sequence_number: 1, consensus_timestamp: "1.0" }], links: { next: null } },
    };
    const urls: string[] = [];
    const fake = (async (u: string) => {
      urls.push(u);
      return { ok: true, status: 200, json: async () => pages[u.replace(/^https:\/\/[^/]+/, "")] } as Response;
    }) as unknown as typeof fetch;
    expect(await fetchLog("0.0.9", true, fake)).toEqual([{ ...e, seq: 2, ts: "2.0" }]);
    expect(urls).toHaveLength(2);
    await expect(fetchLog("0.0.9; x", false, fake)).rejects.toThrow(/topic/);
  });
});
