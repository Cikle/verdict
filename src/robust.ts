import type { Candle } from "./data";
import { BAR_MS } from "./data";
import { ruleHash } from "./hash";
import type { Rule } from "./rule";
import { runVerdict, type VerdictLabel } from "./twins";

export const ROBUST_ASSETS = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT"];

export interface Check {
  label: string;
  rule: Rule; // the same rule, only asset and/or window changed
}

export interface Row {
  label: string;
  hash: string;
  verdict?: VerdictLabel;
  beat?: number; // share of twins beaten, 0..1
  trades?: number;
  error?: string;
}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** True when candles fully cover [start, end): first bar at or before start, last bar reaches end. */
export function covers(all: Candle[], start: number, end: number, bar: number): boolean {
  return all.length > 1 && all[0]!.t <= start && all[all.length - 1]!.t >= end - bar;
}

/** The period right after the window: same length, cut at the start of the current (unfinished) bar. Null when it would hold under two bars. */
export function nextWindow(rule: Rule, nowMs: number): { start: string; end: string } | null {
  const s = Date.parse(rule.window.end);
  const bar = BAR_MS[rule.timeframe];
  const end = Math.min(s + (s - Date.parse(rule.window.start)), Math.floor(nowMs / bar) * bar);
  return end - s < BAR_MS[rule.timeframe] * 2 ? null : { start: new Date(s).toISOString(), end: new Date(end).toISOString() };
}

/** The checks to run: the other markets on the same window, then the same market after the window. */
export function robustChecks(rule: Rule, nowMs: number): Check[] {
  const out: Check[] = ROBUST_ASSETS.filter((a) => a !== rule.asset).map((a) => ({
    label: `${a.replace("USDT", "")} same period`,
    rule: { ...rule, asset: a },
  }));
  const w = nextWindow(rule, nowMs);
  if (w) out.push({ label: `${rule.asset.replace("USDT", "")} ${day(Date.parse(w.start))} to ${day(Date.parse(w.end))}`, rule: { ...rule, window: w } });
  return out;
}

/** Candles for one check -> a table row. Never throws: a failure becomes the row's error. */
export async function buildRow(c: Check, load: (r: Rule) => Promise<Candle[]>): Promise<Row> {
  let hash = "";
  try {
    hash = await ruleHash(c.rule);
    const k = await load(c.rule);
    if (k.length < 2) throw new Error("No candles for this period.");
    const r = runVerdict(c.rule, k, hash);
    return { label: c.label, hash, verdict: r.verdict, beat: r.percentile, trades: r.real.nTrades };
  } catch (e) {
    return { label: c.label, hash, error: (e as Error).message };
  }
}

/** "Holds up" = PASS. Rows with an error or too few trades are not counted as checks. */
export function summary(rows: Row[]): string {
  const done = rows.filter((r) => r.verdict && r.verdict !== "NOT ENOUGH TRADES");
  const k = done.filter((r) => r.verdict === "PASS").length;
  return `Holds up in ${k} of ${done.length} checks.`;
}

export const SUMMARY_NOTE =
  "A real edge should hold up on other markets and on later data. One pass is weak evidence. Checks with too few trades or a download error are left out.";
