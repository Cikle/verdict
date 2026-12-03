const win = (start: string, end: string) => ({ start: `${start}T00:00:00Z`, end: `${end}T00:00:00Z` });

export const EXAMPLES: Record<"demo" | "btc1d" | "eth4h" | "btc1h" | "live", object> = {
  // Rule A from docs/DEMO.md: the "Try an example" button.
  demo: {
    v: 1, asset: "BTCUSDT", timeframe: "1d", window: win("2022-01-01", "2025-01-01"), fee_bps: 10,
    entry: [{ type: "price_vs_sma", n: 50, side: "above" }],
    exit: [{ type: "price_vs_sma", n: 50, side: "below" }],
  },
  btc1d: {
    v: 1, asset: "BTCUSDT", timeframe: "1d", window: win("2022-01-01", "2025-01-01"), fee_bps: 10,
    entry: [{ type: "price_vs_sma", n: 50, side: "above" }, { type: "pct_change", n: 7, op: ">", value: 3 }],
    exit: [{ type: "price_vs_sma", n: 50, side: "below" }], max_hold_bars: 40,
  },
  eth4h: {
    v: 1, asset: "ETHUSDT", timeframe: "4h", window: win("2024-01-01", "2024-07-01"), fee_bps: 10,
    entry: [{ type: "rsi", n: 14, op: "<", value: 30 }],
    exit: [{ type: "rsi", n: 14, op: ">", value: 55 }], max_hold_bars: 30,
  },
  btc1h: {
    v: 1, asset: "BTCUSDT", timeframe: "1h", window: win("2024-07-01", "2025-01-01"), fee_bps: 10,
    entry: [{ type: "breakout", n: 24, dir: "high" }],
    exit: [{ type: "hold_bars", n: 12 }],
  },
  live: {
    v: 1, asset: "BTCUSDT", timeframe: "1d", window: win("2023-01-01", "2025-01-01"), fee_bps: 10,
    entry: [{ type: "price_vs_sma", n: 100, side: "above" }],
    exit: [{ type: "price_vs_sma", n: 100, side: "below" }],
  },
};
