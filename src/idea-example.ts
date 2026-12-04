// One real /api/idea exchange, recorded once from https://verdict-84k.pages.dev on 2026-12-04. Responses are unedited.
import type { QA } from "./idea";

export const EXAMPLE_DATE = "2026-12-04";
export const EXAMPLE_IDEA = "Buy bitcoin after a big dip, sell when it recovers";

export const EXAMPLE_FIRST = {
  ok: true,
  questions: [
    "How big a dip counts — e.g. down 10% over 7 days, or something else?",
    "What counts as 'recovered' — a fixed gain like +10%, or price back above its 20-day average?",
    "Do you want a stop-loss if it keeps falling (e.g. 10%)?",
  ],
  rule: {
    v: 1,
    asset: "BTCUSDT",
    timeframe: "1d",
    window: { start: "2024-01-01T00:00:00Z", end: "2026-01-01T00:00:00Z" },
    fee_bps: 10,
    entry: [{ type: "pct_change", n: 7, op: "<", value: -10 }],
    exit: [{ type: "price_vs_sma", n: 20, side: "above" }],
    max_hold_bars: 30,
  },
  note: "Draft: buys BTC on daily candles when the close is down more than 10% versus 7 days ago, and sells when price closes back above its 20-day average or after 30 days. The dip size, recovery signal and time stop are my assumptions.",
};

/** The one answer given to the first question. */
export const EXAMPLE_ANSWER: QA = { q: EXAMPLE_FIRST.questions[0]!, a: "Down 15% over 7 days" };

export const EXAMPLE_SECOND = {
  ok: true,
  questions: [],
  rule: {
    v: 1,
    asset: "BTCUSDT",
    timeframe: "1d",
    window: { start: "2024-01-01T00:00:00Z", end: "2026-01-01T00:00:00Z" },
    fee_bps: 10,
    entry: [{ type: "pct_change", n: 7, op: "<", value: -15 }],
    exit: [],
    max_hold_bars: 60,
    take_profit_pct: 10,
  },
  note: "Buys BTCUSDT on daily candles when the close is down more than 15% versus 7 days earlier, and sells when price recovers 10% above the buy price, with a 60-day time stop. I assumed 'recovers' means a 10% take-profit since that wasn't specified; adjust if you meant a different recovery target.",
};
