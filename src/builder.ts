import { esc } from "./format";
import { DEFAULT_FEE_BPS, TIMEFRAMES, type Block, type Rule, type Timeframe } from "./rule";

export type ListName = "entry" | "entry_any" | "exit";
type BlockType = Block["type"];

export interface Draft {
  asset: string;
  timeframe: Timeframe;
  start: string; // full ISO string as pasted; the date input edits only the first 10 chars
  end: string;
  fee_bps: number;
  max_hold: number | null;
  stop_loss: number | null;
  take_profit: number | null;
  trailing_stop: number | null;
  entry: Block[];
  entry_any: Block[];
  exit: Block[];
}

export const ASSETS = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT"];

const TYPE_LABEL: Record<BlockType, string> = {
  price_vs_sma: "Price vs moving average",
  rsi: "RSI",
  breakout: "Breakout",
  pct_change: "Percent change",
  ema_cross: "Moving averages cross (EMA)",
  macd: "MACD vs its signal line",
  bollinger: "Bollinger band",
  volume_spike: "Volume spike",
  hold_bars: "Held for a number of bars",
};

export const typesFor = (list: ListName): BlockType[] =>
  (Object.keys(TYPE_LABEL) as BlockType[]).filter((t) => list === "exit" || t !== "hold_bars");

export function defaultBlock(t: BlockType): Block {
  switch (t) {
    case "price_vs_sma":
      return { type: t, n: 50, side: "above" };
    case "rsi":
      return { type: t, n: 14, op: "<", value: 30 };
    case "breakout":
      return { type: t, n: 20, dir: "high" };
    case "pct_change":
      return { type: t, n: 7, op: ">", value: 3 };
    case "ema_cross":
      return { type: t, fast: 12, slow: 26, dir: "up" };
    case "macd":
      return { type: t, fast: 12, slow: 26, signal: 9, op: "above" };
    case "bollinger":
      return { type: t, n: 20, k: 2, side: "below_lower" };
    case "volume_spike":
      return { type: t, n: 20, mult: 2 };
    case "hold_bars":
      return { type: t, n: 5 };
  }
}

export const emptyDraft = (): Draft => ({
  asset: "BTCUSDT",
  timeframe: "1d",
  start: "2023-01-01T00:00:00Z",
  end: "2025-01-01T00:00:00Z",
  fee_bps: DEFAULT_FEE_BPS,
  max_hold: null,
  stop_loss: null,
  take_profit: null,
  trailing_stop: null,
  entry: [defaultBlock("price_vs_sma")],
  entry_any: [],
  exit: [{ type: "price_vs_sma", n: 50, side: "below" }],
});

export function draftToRule(d: Draft): object {
  return {
    v: 1,
    asset: d.asset,
    timeframe: d.timeframe,
    window: { start: d.start, end: d.end },
    fee_bps: d.fee_bps,
    entry: d.entry,
    ...(d.entry_any.length ? { entry_any: d.entry_any } : {}),
    exit: d.exit,
    ...(d.max_hold !== null ? { max_hold_bars: d.max_hold } : {}),
    ...(d.stop_loss !== null ? { stop_loss_pct: d.stop_loss } : {}),
    ...(d.take_profit !== null ? { take_profit_pct: d.take_profit } : {}),
    ...(d.trailing_stop !== null ? { trailing_stop_pct: d.trailing_stop } : {}),
  };
}

/** Set the date part of an ISO string, keeping its original time of day. */
export const withDate = (iso: string, date: string) => date + iso.slice(10);

export const ruleToDraft = (r: Rule): Draft => ({
  asset: r.asset,
  timeframe: r.timeframe,
  start: r.window.start,
  end: r.window.end,
  fee_bps: r.fee_bps,
  max_hold: r.max_hold_bars ?? null,
  stop_loss: r.stop_loss_pct ?? null,
  take_profit: r.take_profit_pct ?? null,
  trailing_stop: r.trailing_stop_pct ?? null,
  entry: structuredClone(r.entry),
  entry_any: structuredClone(r.entry_any ?? []),
  exit: structuredClone(r.exit),
});

const opts = (pairs: [string, string][], cur: string) =>
  pairs.map(([v, l]) => `<option value="${esc(v)}"${v === cur ? " selected" : ""}>${esc(l)}</option>`).join("");
const sel = (f: string, cap: string, pairs: [string, string][], cur: string) =>
  `<label>${esc(cap)}<select data-f="${f}">${opts(pairs, cur)}</select></label>`;
const num = (f: string, cap: string, v: number, min?: number) =>
  `<label>${esc(cap)}<input type="number" inputmode="decimal" data-f="${f}" value="${Number.isFinite(v) ? v : ""}"${min !== undefined ? ` min="${min}"` : ""} step="any"></label>`;

function fields(b: Block): string {
  switch (b.type) {
    case "price_vs_sma":
      return sel("side", "Close is", [["above", "above"], ["below", "below"]], b.side) + num("n", "Average length (bars)", b.n, 1);
    case "rsi":
      return num("n", "RSI length (bars)", b.n, 1) + sel("op", "RSI is", [["<", "below"], [">", "above"]], b.op) + num("value", "Level (0 to 100)", b.value, 0);
    case "breakout":
      return sel("dir", "Close is beyond the prior", [["high", "high"], ["low", "low"]], b.dir) + num("n", "Look-back (bars)", b.n, 1);
    case "pct_change":
      return sel("op", "Change is", [["<", "less than"], [">", "more than"]], b.op) + num("value", "Percent", b.value) + num("n", "Versus this many bars ago", b.n, 1);
    case "ema_cross":
      return (
        num("fast", "Fast average (bars)", b.fast, 1) + num("slow", "Slow average (bars)", b.slow, 1) +
        sel("dir", "Fast crosses", [["up", "above the slow"], ["down", "below the slow"]], b.dir)
      );
    case "macd":
      return (
        num("fast", "Fast (bars)", b.fast, 1) + num("slow", "Slow (bars)", b.slow, 1) + num("signal", "Signal (bars)", b.signal, 1) +
        sel("op", "MACD is", [["above", "above its signal line"], ["below", "below its signal line"]], b.op)
      );
    case "bollinger":
      return (
        sel("side", "Close is", [["below_lower", "below the lower band"], ["above_upper", "above the upper band"]], b.side) +
        num("n", "Average length (bars)", b.n, 1) + num("k", "Standard deviations", b.k, 0)
      );
    case "volume_spike":
      return num("mult", "Volume is more than this many times", b.mult, 0) + num("n", "Its average of the prior (bars)", b.n, 1);
    case "hold_bars":
      return num("n", "Bars held", b.n, 1);
  }
}

export function blockRow(b: Block, list: ListName, i: number): string {
  const types = typesFor(list).map((t): [string, string] => [t, TYPE_LABEL[t]]);
  return (
    `<div class="block" data-list="${list}" data-i="${i}">` +
    sel("type", "Block", types, b.type) +
    fields(b) +
    `<button type="button" class="plain" data-act="remove" aria-label="Remove ${list.replace("_", " ")} block ${i + 1}">Remove</button>` +
    `</div>`
  );
}

export function blockList(d: Draft, list: ListName): string {
  const adds = typesFor(list).map((t): [string, string] => [t, TYPE_LABEL[t]]);
  return (
    d[list].map((b, i) => blockRow(b, list, i)).join("") +
    `<div class="add" data-list="${list}">` +
    `<label>New block<select data-add="${list}">${opts(adds, "price_vs_sma")}</select></label>` +
    `<button type="button" class="plain" data-act="add">Add block</button></div>`
  );
}

export const timeframeOptions = (cur: string) => opts(TIMEFRAMES.map((t) => [t, t]), cur);
export const assetOptions = (cur: string) => opts([...new Set([...ASSETS, cur])].map((a) => [a, a]), cur);
