# Verdict spec

## What it does

Someone has a trading idea. Verdict turns it into an exact rule built from fixed blocks, freezes the rule with a hash and a timestamp before any test (pre-registration; anchoring on Hedera comes later), runs it over real historical candles, then runs 1,000 random "twins" that trade as often and stay in the market as long. If the real rule does not beat 95% of its twins, the verdict is "indistinguishable from luck". Most strategies look good by chance; Verdict shows that in a way nobody can fake afterwards.

Everything runs in the browser. No server, no API keys.

## Rule format

JSON, versioned (`"v": 1`). Long-only spot.

- `asset`: e.g. `"BTCUSDT"`
- `timeframe`: `"1h"`, `"4h"` or `"1d"`
- `window`: `{start, end}`, ISO UTC timestamps
- `fee_bps`: fee per side in basis points (default 10)
- `entry`: list of blocks, all must be true
- `exit`: list of blocks, any one true exits; optional `max_hold_bars`

Blocks:

- `price_vs_sma {n, side: "above"|"below"}`
- `rsi {n, op: "<"|">", value}`
- `breakout {n, dir: "high"|"low"}`: close beyond the prior n-bar high or low
- `pct_change {n, op, value}`: close vs close n bars ago, in percent
- `hold_bars {n}`: exit only

The validator returns readable errors. `describe(rule)` gives one plain English sentence. The rule hash is SHA-256 (WebCrypto) of the canonical JSON (sorted keys, no whitespace), so key order never changes the hash.

## Data

Public, key-less candles fetched from the browser (Binance public market data mirror), paginated for long windows. Tests use small fixtures and never touch the network.

## Backtest

Signals are computed on a bar close and filled at the next bar's open, so a rule never sees the bar it trades on. Fees are charged on both sides. Output: trades, total return, max drawdown, trade count, bars in market, buy-and-hold return.

## Verdict

1. Take the real trades' holding lengths.
2. A twin uses the same candles and the same number of trades, with the holding lengths shuffled and placed at random non-overlapping start bars.
3. A seeded PRNG (mulberry32), seeded from the first 8 hex characters of the rule hash, makes the same rule always give the same verdict.
4. Run 1,000 twins, take the percentile of the real total return among them.
5. PASS if the real return beats at least 95% of twins; FAIL if it is below the twin median; otherwise INDISTINGUISHABLE FROM LUCK. Fewer than 5 trades gives NOT ENOUGH TRADES.

## UI

One page: pick a fixture or fetch live data, paste rule JSON, see the plain sentence, the result, a histogram of twin returns with the real result marked, and the verdict.
