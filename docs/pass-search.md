# Honest PASS search

Question: does any ordinary, well-known trading rule PASS Verdict when we pick it honestly?

Result: **no.** 60 rules were tried. 5 passed in-sample. None of the top 3 passed out-of-sample, so no PASS example was added.

## Method

- Script: `scripts/pass-search.ts` (run with `npx vite-node scripts/pass-search.ts`). It uses the site's own engine: `runVerdict`, 1,000 twins, 10 bps fee, Binance candles.
- The list of 60 rules was fixed in the script before any result was seen. There was no tuning loop.
- Families: price vs 50/100/200-bar average (one with a 15% trailing stop), EMA 12/26 and 50/200 cross, 20/55-bar breakout with 10/20-bar low exit, MACD 12/26/9, RSI(2) and RSI(14) oversold with a 10% stop, Bollinger(20,2) lower band.
- Markets: BTC, ETH, SOL, BNB on 1d (11 rules each) and BTC, ETH on 4h (8 rules each).
- In-sample window: 2020-01-01 to 2023-01-01. All 60 rules scored. 53 had at least 5 trades and could be ranked.
- Out-of-sample window: 2023-01-01 to 2025-07-01, untouched until the top 3 by percentile were chosen. A real PASS needs a PASS verdict there (at least 95% of twins beaten, at least 5 trades).

## Top 10 in-sample

| Market | Rule | Trades | Return | Beats twins | Verdict |
|---|---|---|---|---|---|
| ETHUSDT 4h | price above 200-bar average | 64 | 1668.4% | 99.4% | PASS |
| ETHUSDT 1d | 20-bar breakout, exit 10-bar low | 13 | 1124.6% | 97.4% | PASS |
| SOLUSDT 1d | price above 50-bar average, 15% trailing stop | 34 | 1252.2% | 95.8% | PASS |
| SOLUSDT 1d | 20-bar breakout, exit 10-bar low | 9 | 1378.6% | 95.5% | PASS |
| BNBUSDT 1d | EMA 12/26 cross | 12 | 2024.0% | 95.2% | PASS |
| BNBUSDT 1d | 20-bar breakout, exit 10-bar low | 15 | 1550.2% | 94.5% | INDISTINGUISHABLE FROM LUCK |
| BTCUSDT 4h | price above 200-bar average | 98 | 201.0% | 94.2% | INDISTINGUISHABLE FROM LUCK |
| ETHUSDT 4h | price above 50-bar average, 15% trailing stop | 211 | 708.0% | 94.0% | INDISTINGUISHABLE FROM LUCK |
| BNBUSDT 1d | MACD 12/26/9 above signal | 34 | 1295.6% | 93.1% | INDISTINGUISHABLE FROM LUCK |
| SOLUSDT 1d | EMA 12/26 cross | 9 | 1847.1% | 92.0% | INDISTINGUISHABLE FROM LUCK |

## Out-of-sample, top 3

| Market | Rule | Trades | Return | Beats twins | Verdict |
|---|---|---|---|---|---|
| ETHUSDT 4h | price above 200-bar average | 77 | 26.5% | 64.8% | INDISTINGUISHABLE FROM LUCK |
| ETHUSDT 1d | 20-bar breakout, exit 10-bar low | 13 | -4.4% | 34.1% | FAIL |
| SOLUSDT 1d | price above 50-bar average, 15% trailing stop | 32 | 178.0% | 54.3% | INDISTINGUISHABLE FROM LUCK |

## What it means

Trying 60 rules at a 95% bar, about 3 will pass by chance alone (60 x 5%). We saw 5 in-sample passes, only a little above that. The rules in this list are also not independent (the same trend idea on four correlated coins), so the chance count is rough. That is why the in-sample result alone proves nothing and the untouched window decides. All three finalists fell back to the middle of the twin distribution or below: 65th, 34th and 54th percentile. In-sample 2020-2022 contained the 2020-21 bull run, where almost any long-biased rule made large returns, but out-of-sample the returns shrank sharply or turned negative. Verdict found no evidence that any of these well-known rules has an edge on this data. This does not prove none exists: only 60 rules, four coins and one split were tested, and out-of-sample is 2.5 years with few trades for the daily rules. Because nothing passed out-of-sample, no PASS example was added to the site.
