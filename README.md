# Verdict

Verdict tests a trading idea against luck. You write the idea as an exact rule, Verdict freezes it with a hash, runs it over real historical candles, and compares the result with 1,000 random "twins" that trade as often and stay in the market as long. It runs entirely in the browser, with no server and no API keys.

Live: https://verdict-84k.pages.dev

## The problem

Most backtests look good by luck. Try enough rules on one stretch of price history and some will win, and the winners say nothing about the future. Verdict asks a simpler question: does this rule beat what random trading with the same habits would have done?

## How the verdict is computed

1. The rule is validated and turned into canonical JSON (sorted keys, no whitespace). Its SHA-256 hash is the rule's ID, so key order or spacing never changes it.
2. The rule is backtested. Signals are read on a bar close and filled at the next bar's open, and fees are charged on both sides.
3. 1,000 random twins are run on the same candles. Each twin makes the same number of trades with the same holding lengths, placed at random non-overlapping start bars. The random generator is seeded from the hash, so the same rule always gives the same verdict.
4. The real return is ranked among the twins:
   - PASS: beats at least 95% of twins.
   - FAIL: ends below the median twin.
   - INDISTINGUISHABLE FROM LUCK: anything in between.
   - NOT ENOUGH TRADES: fewer than 5 trades, so no comparison is made.

## Rule format

JSON, versioned, long-only spot. Entry blocks must all be true; any one exit block ends the trade.

```json
{
  "v": 1,
  "asset": "BTCUSDT",
  "timeframe": "1d",
  "window": { "start": "2022-01-01T00:00:00Z", "end": "2025-01-01T00:00:00Z" },
  "fee_bps": 10,
  "entry": [{ "type": "price_vs_sma", "n": 50, "side": "above" }],
  "exit": [{ "type": "price_vs_sma", "n": 50, "side": "below" }]
}
```

Blocks: `price_vs_sma`, `rsi`, `breakout`, `pct_change`, and `hold_bars` (exit only). `max_hold_bars` is an optional extra exit. Details are in SPEC.md.

## Data

Public Binance market-data klines, downloaded by the browser, no keys. Three small saved samples (BTC 1d, ETH 4h, BTC 1h) work offline and are what the tests use.

## Run it

```
npm install
npm run dev
npm test
npm run build
```

`npm run typecheck` runs the TypeScript check alone.

## Layout

- `src/main.ts`: hash router for the three pages.
- `src/view-test.ts`: the "Test a rule" page (builder, JSON box, result).
- `src/view-registry.ts`: the registry list.
- `src/view-verdict.ts`: one registry entry, with the verify box.
- `src/rule.ts`: rule and block types.
- `src/validate.ts`: rule validation with readable errors.
- `src/builder.ts`: form state to rule JSON and back.
- `src/describe.ts`: one plain English sentence per rule.
- `src/hash.ts`: canonical JSON and SHA-256 rule hash.
- `src/data.ts`: Binance klines download and saved-sample parsing.
- `src/indicators.ts`: SMA, RSI and the other signal math.
- `src/backtest.ts`: next-open fills, fees, trades, drawdown.
- `src/twins.ts`: seeded random twins and the verdict.
- `src/explain.ts`: the sentence under the verdict.
- `src/histogram.ts`: SVG histogram of twin returns.
- `src/registry.ts`: registry loading and hash verification.
- `src/format.ts`: HTML escaping and number formatting.
- `src/examples.ts`: example rules.
- `src/style.css`: styles.
- `fixtures/`: saved candle files. `public/registry.json`: example registry entries.
- `scripts/`: fixture download, registry generation, a browser check.

## Built during the event

The rule format and validator, the hash, the backtester, the twin test and verdict, the rule builder page, the histogram, the registry with example entries, and hash verification of pasted rules. Tests run on saved candles only.

## Roadmap

- Hedera registration of the rule hash (#6), so the timestamp can be checked by anyone.
- ENS names for registered rules (#7).
- Uniswap v4 gate that only allows a strategy that passed (#8).
- AI helper that turns an idea in plain words into a rule (#9).
