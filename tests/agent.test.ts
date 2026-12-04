import { describe, expect, it } from "vitest";
import {
  DEMO,
  MAX_DAY_HBAR,
  MAX_TRADE_HBAR,
  RESERVE_HBAR,
  APPROVAL_TTL_MS,
  approvalId,
  approvalsOf,
  decodeApprove,
  encodeApprove,
  executeApproved,
  fetchTopic,
  checkFacts,
  decisionText,
  decodeLog,
  encodeLog,
  fetchLog,
  fetchTrades,
  tradesOf,
  guard,
  guardSteps,
  liveSignal,
  positionOf,
  readDecide,
  spentSince,
  type Facts,
  type LogEntry,
  type Logged,
} from "../src/agent";
import { sliceWindow } from "../src/data";
import { ruleHash } from "../src/hash";
import type { Rule } from "../src/rule";
import { runVerdict } from "../src/twins";
import { customFacts, forwardFacts, logSummary, logTable } from "../src/view-agent";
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
    expect(guard(buy(MAX_TRADE_HBAR), facts())).toEqual({ action: "buy", size: MAX_TRADE_HBAR, reason: "strong" });
    expect(guard(buy(5), facts({ spent_today_hbar: MAX_DAY_HBAR - 1 }))).toMatchObject({ action: "buy", size: 1, guard: expect.stringMatching(/size cut/) });
    expect(guard(buy(5), facts({ spent_today_hbar: MAX_DAY_HBAR }))).toMatchObject({ action: "hold", guard: "spending limit reached" });
    expect(guard(buy(5), facts({ balance_hbar: RESERVE_HBAR + 2 }))).toMatchObject({ action: "buy", size: 2 });
    expect(guard(buy(5), facts({ balance_hbar: RESERVE_HBAR }))).toMatchObject({ action: "hold" });
  });
  it("holds a buy above the per-trade limit as a pending approval, with no partial buy", () => {
    const d = guard(buy(8), facts(), 1_000);
    expect(d).toEqual({ action: "hold", size: 0, reason: "strong", guard: "buy of 8 HBAR waits for human approval", approval: { id: approvalId(H, 1_000), size: 8 } });
    expect(d.approval!.id).toMatch(/^[0-9a-f]{8}$/);
    expect(approvalId(H, 1_001)).not.toBe(approvalId(H, 1_000));
    expect(guard(buy(1e9), facts()).approval?.size).toBe(1e9);
  });
  it("a large order still needs every other check and room today", () => {
    expect(guard(buy(8), facts({ verdict: "FAIL" })).approval).toBeUndefined();
    expect(guard(buy(8), facts({ signal: "none" })).approval).toBeUndefined();
    expect(guard(buy(8), facts({ position: 3 })).approval).toBeUndefined();
    expect(guard(buy(8), facts({ spent_today_hbar: MAX_DAY_HBAR }))).toMatchObject({ action: "hold", guard: "spending limit reached" });
    expect(guard(buy(8), facts({ balance_hbar: RESERVE_HBAR }))).not.toHaveProperty("approval");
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
  it("passes the model's checks through for display, cleaned, without changing the action", () => {
    const checks = ["  Verdict FAIL: 61st percentile  ", 5, "", "y".repeat(200), "c", "d", "e"];
    expect(guard({ ...buy(2), checks }, facts({ verdict: "FAIL" }))).toEqual({
      action: "hold",
      size: 0,
      reason: "strong",
      guard: "only PASS rules may open a position",
      checks: ["Verdict FAIL: 61st percentile", "y".repeat(90), "c", "d"],
    });
    expect(guard({ ...buy(2), checks: "nope" }, facts())).toEqual({ action: "buy", size: 2, reason: "strong" });
  });
  it("does not call a size that only loses digits to rounding cut", () => {
    expect(guard(buy(1.234), facts())).toEqual({ action: "buy", size: 1.23, reason: "strong" });
  });
});

describe("readDecide", () => {
  const sse = (...parts: string[]) =>
    new Response(new ReadableStream({ start(c) { for (const p of parts) c.enqueue(new TextEncoder().encode(p)); c.close(); } }), { headers: { "content-type": "text/event-stream" } });
  const done = { ok: true, raw: { action: "hold" }, decision: { action: "hold", size: 0, reason: "r" } };

  it("passes text deltas through, split across chunks, and returns the final event", async () => {
    const got: string[] = [];
    const r = await readDecide(sse('data: {"text":"{\\"ac', 'tion"}\n\ndata: {"text":"x"}\n\n', `data: ${JSON.stringify(done)}\n\n`), (t) => got.push(t));
    expect(got).toEqual(['{"action', "x"]);
    expect(r).toEqual(done);
  });

  it("a stream that ends without the final event is one error", async () => {
    const r = await readDecide(sse('data: {"text":"{"}\n\n'), () => {});
    expect(r.ok).toBe(false);
  });

  it("accepts CRLF line ends, even split across chunks", async () => {
    const got: string[] = [];
    const r = await readDecide(sse('data: {"text":"a"}\r', '\n\r\ndata: ', `${JSON.stringify(done)}\r\n\r\n`), (t) => got.push(t));
    expect(got).toEqual(["a"]);
    expect(r).toEqual(done);
  });

  it("accepts data: without the space", async () => {
    const got: string[] = [];
    const r = await readDecide(sse('data:{"text":"a"}\n\n', `data:${JSON.stringify(done)}\n\n`), (t) => got.push(t));
    expect(got).toEqual(["a"]);
    expect(r).toEqual(done);
  });

  it("parses a complete final event left in the buffer when the stream ends", async () => {
    const r = await readDecide(sse(`data: ${JSON.stringify(done)}`), () => {});
    expect(r).toEqual(done);
  });

  it("reads JSON errors as before", async () => {
    const r = await readDecide(new Response(JSON.stringify({ ok: false, error: "busy" }), { status: 429, headers: { "content-type": "application/json" } }), () => {});
    expect(r).toEqual({ ok: false, error: "busy" });
  });
});

describe("forwardFacts", () => {
  const e = { rule: { ...DEMO.rule, window: { start: "2026-12-01T00:00:00Z", end: "2026-12-31T00:00:00Z" } }, registered_at: "2026-12-02T10:00:00Z" };
  const now = Date.parse("2026-12-04T00:00:00Z");
  it("uses the forward result when there is one", () => {
    const r = { verdict: "PASS" as const, percentile: 0.97, trades: 6, total_return: 0, buy_hold: 0, max_drawdown: 0, twins: 1000 };
    expect(forwardFacts(r, 6, e, now)).toEqual({ verdict: "PASS", percentile: 0.97, trades: 6, note: "forward test" });
  });
  it("is NOT ENOUGH TRADES with progress text while the window is open, and when it has closed", () => {
    const open = forwardFacts(null, 2, e, now);
    expect(open).toMatchObject({ verdict: "NOT ENOUGH TRADES", percentile: 0, trades: 2 });
    expect(open.note).toMatch(/2/);
    expect(forwardFacts(null, 2, e, Date.parse("2027-01-02T00:00:00Z")).note).toBe("Forward window closed 2026-12-31 with 2 trades (needs 5)");
  });
});

describe("customFacts", () => {
  const t = { name: "Your rule", hash: "ab".repeat(32), rule: DEMO.rule, demo: false, known: { verdict: "FAIL", percentile: 0.4, trades: 12 } };
  it("builds facts from the test's verdict and is refused by the guard unless PASS", () => {
    const f = customFacts(t, "entry");
    expect(f).toMatchObject({ demo: false, verdict: "FAIL", percentile: 0.4, trades: 12, signal: "entry" });
    expect(guard({ action: "buy", size: 5, reason: "x" }, f).action).toBe("hold");
    const p = customFacts({ ...t, known: { verdict: "PASS", percentile: 0.97, trades: 12 } }, "entry");
    expect(guard({ action: "buy", size: 5, reason: "x" }, p).action).toBe("buy");
  });
});

describe("guardSteps", () => {
  // Which step label goes with each guard() message.
  const MEANING: [RegExp, RegExp][] = [
    [/invalid answer/, /valid buy, sell or hold/],
    [/no position to sell/, /holds a position to sell/],
    [/only PASS/, /Only PASS/],
    [/entry signal/, /entry signal/],
    [/already holding/, /No position open/],
    [/spending limit reached/, /per trade|per day|always kept|room under the limits/],
    [/size cut/, /per trade|per day|always kept/],
    [/waits for human approval/, /Buys above 5 HBAR wait for a human/],
    [/size too small/, /At least \S+ HBAR per trade/],
  ];
  const raws: unknown[] = [null, { action: "short", size: 1, reason: "" }, { action: "hold", size: 0, reason: "" }, { action: "sell", size: 1, reason: "" }];
  for (const s of [-3, 0, 0.1, 0.5, 1.234, 2, 4.999, 5, 5.004, 7, 1e9]) raws.push(buy(s));
  const fs: Facts[] = [];
  for (const verdict of ["PASS", "FAIL"])
    for (const signal of ["entry", "none"] as const)
      for (const position of [0, 50])
        for (const spent_today_hbar of [0, 10.333, 14.8, 15])
          for (const balance_hbar of [1000, RESERVE_HBAR + 2, RESERVE_HBAR + 0.2]) fs.push(facts({ verdict, signal, position, spent_today_hbar, balance_hbar }));

  it("all ok exactly when guard() leaves the answer alone, and the first failing step names guard()'s reason", () => {
    let blocked = 0;
    for (const raw of raws)
      for (const f of fs) {
        const steps = guardSteps(raw, f);
        const d = guard(raw, f);
        const bad = steps.find((s) => !s.ok);
        expect(bad === undefined).toBe(d.guard === undefined);
        if (bad) {
          blocked++;
          const m = MEANING.find(([g]) => g.test(d.guard!));
          expect(m, d.guard).toBeDefined();
          expect(bad.label).toMatch(m![1]);
        }
      }
    expect(blocked).toBeGreaterThan(100);
  });
  it("lists only what applies to hold and sell, and every check for a buy", () => {
    expect(guardSteps({ action: "hold", size: 0, reason: "" }, facts())).toHaveLength(1);
    expect(guardSteps({ action: "sell", size: 0, reason: "" }, facts())).toEqual([
      { label: expect.any(String), ok: true },
      { label: "The rule holds a position to sell", ok: false },
    ]);
    expect(guardSteps(buy(2), facts()).map((s) => s.ok)).toEqual([true, true, true, true, true, true, true, true]);
    expect(guardSteps({ action: "buy", size: 5, reason: "forced by you" }, facts({ verdict: "FAIL" })).find((s) => !s.ok)?.label).toBe("Only PASS rules may open a position");
  });
});

describe("large-order approval", () => {
  const ID = approvalId(H, 1_000);
  const T0 = 1_000_000; // request time in seconds
  const entry = (x: Partial<Logged>): Logged => ({ v: 1, rule: H, name: "r", verdict: "PASS", pct: 0.96, signal: "entry", action: "hold", size: 0, reason: "x", seq: 1, ts: `${T0}.0`, ...x });
  const request = entry({ approval: { id: ID, size: 8 } });
  const now = T0 * 1000 + 3_600_000;
  const status = (log: Logged[], ap: { id: string; ts: string }[], at = now) => approvalsOf(log, ap, at).map((r) => r.status);

  it("is pending until an approve message from after the request arrives", () => {
    expect(status([request], [])).toEqual(["pending"]);
    expect(status([request], [{ id: "00000000", ts: `${T0 + 5}.0` }])).toEqual(["pending"]); // another id
    expect(status([request], [{ id: ID, ts: `${T0 - 5}.0` }])).toEqual(["pending"]); // before the request
    expect(status([request], [{ id: ID, ts: `${T0 + 5}.0` }])).toEqual(["approved"]);
    expect(approvalsOf([request], [], now)[0]).toMatchObject({ id: ID, rule: H, size: 8, at: T0 * 1000 });
  });
  it("executes once: a logged buy with the id closes it", () => {
    const done = entry({ action: "buy", size: 5, tx: "0.0.5-1-1", ref: ID, seq: 2, ts: `${T0 + 4000}.0` });
    expect(status([done, request], [{ id: ID, ts: `${T0 + 5}.0` }])).toEqual(["executed"]);
    expect(approvalsOf([done, request], [{ id: ID, ts: `${T0 + 5}.0` }], now).filter((r) => r.status === "approved")).toHaveLength(0);
    // a hold that only mentions the id (order not run) does not close it
    expect(status([entry({ ref: ID, seq: 2 }), request], [{ id: ID, ts: `${T0 + 5}.0` }])).toEqual(["approved"]);
  });
  it("expires after 24 h, even with a late approval, and notes a logged expiry", () => {
    const late = now + APPROVAL_TTL_MS;
    expect(status([request], [], late)).toEqual(["expired"]);
    expect(status([request], [{ id: ID, ts: `${T0 + 5}.0` }], late)).toEqual(["expired"]);
    expect(status([request], [{ id: ID, ts: `${T0 + APPROVAL_TTL_MS / 1000 + 1}.0` }], now)).toEqual(["pending"]); // approval after the 24 h
    expect(approvalsOf([request], [], late)[0]!.closed).toBe(false);
    expect(approvalsOf([entry({ ref: ID, expired: true, seq: 2 }), request], [], late)[0]!.closed).toBe(true);
  });
  it("executeApproved re-checks the verdict, position, day limit and reserve, and caps the size", () => {
    const a = { id: ID, size: 8 };
    expect(executeApproved(a, facts())).toEqual({ action: "buy", size: 8, reason: expect.any(String), ref: ID });
    expect(executeApproved(a, facts({ spent_today_hbar: 10 }))).toMatchObject({ action: "buy", size: 5, ref: ID, guard: expect.stringMatching(/cut to 5/) });
    expect(executeApproved(a, facts({ balance_hbar: RESERVE_HBAR + 3 }))).toMatchObject({ action: "buy", size: 3 });
    expect(executeApproved(a, facts({ verdict: "FAIL" }))).toMatchObject({ action: "hold", size: 0, ref: ID });
    expect(executeApproved(a, facts({ position: 4 }))).toMatchObject({ action: "hold", size: 0 });
    expect(executeApproved(a, facts({ spent_today_hbar: MAX_DAY_HBAR }))).toMatchObject({ action: "hold", guard: expect.stringMatching(/spending limit/) });
  });
  it("round-trips the approve message and reads it from the topic, ignoring look-alikes", async () => {
    expect(decodeApprove(encodeApprove(ID))).toBe(ID);
    for (const bad of ["junk", '{"v":1,"approve":"zz"}', '{"v":2,"approve":"abcdef12"}', '{"approve":"abcdef12"}']) expect(decodeApprove(bad)).toBeNull();
    expect(decodeLog(encodeLog(request))?.approval).toEqual({ id: ID, size: 8 });
    expect(decodeLog(JSON.stringify({ ...request, approval: { id: "no", size: 1 } }))).toBeNull();
    const b64 = (s: string) => Buffer.from(s).toString("base64");
    const fake = (async () => ({ ok: true, status: 200, json: async () => ({ messages: [{ message: b64(encodeApprove(ID)), sequence_number: 2, consensus_timestamp: "7.0" }, { message: b64(encodeLog(request)), sequence_number: 1, consensus_timestamp: "5.0" }] }) }) as Response) as unknown as typeof fetch;
    const r = await fetchTopic("0.0.9", false, fake);
    expect(r.approvals).toEqual([{ id: ID, ts: "7.0" }]);
    expect(r.log.map((x) => x.seq)).toEqual([1]);
    expect(approvalsOf(r.log, r.approvals, 10_000).map((x) => x.status)).toEqual(["approved"]);
  });
});

describe("checkFacts", () => {
  it("accepts good facts and returns only the known keys", () => {
    const f = facts({ signal_at: "2024-02-26T00:00:00.000Z" });
    expect(checkFacts({ ...f, extra: "x" })).toEqual({ ok: true, facts: f });
    expect(checkFacts(facts())).toEqual({ ok: true, facts: facts() });
  });
  it("rejects wrong types, enums, ranges and sizes", () => {
    const bad: Partial<Record<keyof Facts, unknown>>[] = [
      { name: 5 },
      { name: "x".repeat(81) },
      { hash: "abc" },
      { demo: "yes" },
      { verdict: "MAYBE" },
      { percentile: 1.5 },
      { percentile: NaN },
      { trades: "9" },
      { note: "x".repeat(201) },
      { signal: "short" },
      { signal_at: "nope" },
      { position: -1 },
      { balance_hbar: Infinity },
      { spent_today_hbar: 2e9 },
      { balance_hbar: undefined },
    ];
    for (const b of bad) expect(checkFacts({ ...facts(), ...b }).ok, JSON.stringify(b)).toBe(false);
    for (const b of [null, [], "x", 3]) expect(checkFacts(b).ok).toBe(false);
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
    expect(html).toContain("https://hashscan.io/testnet/transaction/1700000000.0");
    expect(html).toContain(">demo<");
    expect(logTable([{ ...e, at: "2024-02-26T00:00:00.000Z", seq: 3, ts: "1700000000.0" }], "0.0.9")).toContain("replayed at 2024-02-26 00:00, not live");
    expect(decodeLog(JSON.stringify({ ...e, at: "nope" }))).toBeNull();
    expect(logTable([], "0.0.9")).toMatch(/not posted/);
  });
  it("shows the newest rows and hides the rest behind Show all", () => {
    const list = Array.from({ length: 7 }, (_, i) => ({ ...e, seq: i, ts: "1700000000.0" }));
    const html = logTable(list, "0.0.9", 5);
    expect(html.match(/<tr hidden>/g)).toHaveLength(2);
    expect(html).toContain("Show all 7");
    expect(logTable(list.slice(0, 5), "0.0.9", 5)).not.toContain("Show all");
  });
  it("sums up trades and holds and links the newest executed trade", () => {
    const at = (x: Partial<Logged>): Logged => ({ ...e, seq: 1, ts: "1700000000.0", ...x });
    const hold = { action: "hold" as const, size: 0, tx: undefined, amt: undefined };
    const list = [
      at({ ...hold, verdict: "FAIL" }),
      at({ ...hold, verdict: "FAIL" }),
      at({ ...hold, verdict: "INDISTINGUISHABLE FROM LUCK" }),
      at({ ...hold, verdict: "NOT ENOUGH TRADES" }),
      at({ size: 4, name: "<r>", tx: "0.0.5-1700000000-999" }),
      at({}),
    ];
    const html = logSummary(list);
    expect(html).toContain("6 decisions: 2 trades, 4 holds (2 FAIL, 1 luck, 1 not enough trades).");
    expect(html).toContain("Last trade: Buy 4 HBAR on &#60;r&#62;, 2023-11-14,");
    expect(html).toContain("transaction/0.0.5-1700000000-999");
    expect(logSummary([at(hold)])).toBe('<p class="sentence">1 decision: 0 trades, 1 hold (1 PASS).</p>');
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
  it("finds trades past the first page, skips holds and unexecuted buys, stops at the end or the cap", async () => {
    const b64 = (s: string) => Buffer.from(s).toString("base64");
    const msg = (x: object, seq: number) => ({ message: b64(encodeLog({ ...e, ...x } as LogEntry)), sequence_number: seq, consensus_timestamp: `${seq}.0` });
    const buy = { action: "buy", size: 3, tx: "0.0.5-1700000000-1" };
    const pages: Record<string, unknown> = {
      "/api/v1/topics/0.0.9/messages?order=desc&limit=100": { messages: [msg({ action: "hold" }, 4), msg({ action: "buy", size: 3, tx: undefined }, 3)], links: { next: "/p2" } },
      "/p2": { messages: [msg(buy, 2), msg({ action: "hold" }, 1)], links: { next: null } },
    };
    const urls: string[] = [];
    const fake = (async (u: string) => {
      urls.push(u);
      return { ok: true, status: 200, json: async () => pages[u.replace(/^https:\/\/[^/]+/, "")] } as Response;
    }) as unknown as typeof fetch;
    const r = await fetchTrades("0.0.9", fake);
    expect(r.trades.map((t) => t.seq)).toEqual([2]);
    expect(r).toMatchObject({ scanned: 4, capped: false });
    expect(urls).toHaveLength(2);
    urls.length = 0;
    const capped = await fetchTrades("0.0.9", fake, 2); // cap reached after page 1: page 2 is not read
    expect(capped).toMatchObject({ trades: [], scanned: 2, capped: true });
    expect(urls).toHaveLength(1);
    expect(tradesOf([{ ...e, action: "sell", tx: "0.0.5-1-1" }, { ...e, action: "hold" }])).toHaveLength(1);
  });
});
