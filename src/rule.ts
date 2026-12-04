export type Timeframe = "1h" | "4h" | "1d";
export type Op = "<" | ">";

export type Block =
  | { type: "price_vs_sma"; n: number; side: "above" | "below" }
  | { type: "rsi"; n: number; op: Op; value: number }
  | { type: "breakout"; n: number; dir: "high" | "low" }
  | { type: "pct_change"; n: number; op: Op; value: number }
  | { type: "ema_cross"; fast: number; slow: number; dir: "up" | "down" }
  | { type: "macd"; fast: number; slow: number; signal: number; op: "above" | "below" }
  | { type: "bollinger"; n: number; k: number; side: "below_lower" | "above_upper" }
  | { type: "volume_spike"; n: number; mult: number }
  | { type: "hold_bars"; n: number };

export interface Rule {
  v: 1;
  asset: string;
  timeframe: Timeframe;
  window: { start: string; end: string };
  fee_bps: number;
  entry: Block[];
  /** Optional: entry also needs at least one of these to be true. */
  entry_any?: Block[];
  exit: Block[];
  max_hold_bars?: number;
  /** Close-based exits, percent from the entry fill price (trailing: from the highest close since entry). */
  stop_loss_pct?: number;
  take_profit_pct?: number;
  trailing_stop_pct?: number;
}

export const TIMEFRAMES: Timeframe[] = ["1h", "4h", "1d"];
export const DEFAULT_FEE_BPS = 10;
