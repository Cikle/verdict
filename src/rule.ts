export type Timeframe = "1h" | "4h" | "1d";
export type Op = "<" | ">";

export type Block =
  | { type: "price_vs_sma"; n: number; side: "above" | "below" }
  | { type: "rsi"; n: number; op: Op; value: number }
  | { type: "breakout"; n: number; dir: "high" | "low" }
  | { type: "pct_change"; n: number; op: Op; value: number }
  | { type: "hold_bars"; n: number };

export interface Rule {
  v: 1;
  asset: string;
  timeframe: Timeframe;
  window: { start: string; end: string };
  fee_bps: number;
  entry: Block[];
  exit: Block[];
  max_hold_bars?: number;
}

export const TIMEFRAMES: Timeframe[] = ["1h", "4h", "1d"];
export const DEFAULT_FEE_BPS = 10;
