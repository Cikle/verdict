# Demo script (about 3:40, the limit is 4:00)

Numbers below come from running these exact rules through the code on the saved BTC daily candles (2022-01-01 to 2024-12-31, the same Binance data a live download returns). The verdict is seeded from the rule hash, so it comes out the same every time.

## Rule A: ends INDISTINGUISHABLE FROM LUCK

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

Result: INDISTINGUISHABLE FROM LUCK. 26 trades, rule return about +132% against about +102% for buy and hold, but it beat only 80% of the 1,000 twins (95% needed).

## Rule B: ends differently (FAIL)

Same as rule A with 20 in place of 50 in both blocks (`"n": 20`).

Result: FAIL. 62 trades, rule return about +34%, beat only 43% of twins and ended below the median twin.

## 1. The problem (20 s)

Open the site on "Test a rule". Say: "Anyone can show you a backtest that looks great. If you try enough rules on the same price history, some will win by luck, and the chart can't tell you which. Verdict asks one question: does this rule beat random trading that behaves the same way?"

## 1b. AI helper (20 s)

1. In "Your idea", type: `Buy bitcoin after a big dip, sell when it recovers`. Click "Draft a rule".
2. Say: "Ideas start in words. The helper turns them into an exact rule and asks when something is unclear, like how big a dip. Its answer goes through the same validator as a hand-written rule, so it can't invent a rule the app won't run."
3. If it asks a question, answer it once and click "Answer and redraft". Then move on: the demo uses rule A below.
4. Reload the page before section 2: the AI rule replaced the builder, and section 2 needs the defaults back.
5. If it shows an error, skip 1b (about 20 s shorter) and go on with section 2. It only works on the live site, not on `npm run dev`.

## 2. Write a rule (40 s)

1. Under "Candles", pick "Saved samples" (or leave "Live from Binance" if the network is good).
2. Set Asset BTCUSDT, Candle size 1d, From 2022-01-01 (change it from the 2023 default), "To (not included)" 2025-01-01.
3. The "Price vs moving average" blocks already default to the right values: under "Buy when all of these are true", "Close is" above with "Average length (bars)" 50; under "Sell when any of these is true", below with 50.
4. Point at the Rule JSON box: "The builder writes this JSON. It is the rule, exactly. Paste your own and the builder follows." (Or paste rule A in directly.)
5. Say: "Long only, fees on both sides, signals read at the close and filled at the next open, so the rule never sees the bar it trades on."

## 3. Run and verdict (50 s)

1. Click "Run verdict".
2. Read the big label: INDISTINGUISHABLE FROM LUCK. Say: "The rule made about 132% and buy and hold made 102%. That looks like a win."
3. Point at the histogram: "These are 1,000 random twins: same number of trades, same holding lengths, random timing. The marked line is the real rule. It beat 80% of them. To count as more than luck it needs 95%."
4. Say: "The verdict is seeded by the rule's hash, so anyone running this rule gets the same answer."
Only if time is left over at the end: change both 50s to 20, click Run. FAIL, beats 43% of twins.

## 4. Verify box, registry and Hedera (60 s)

1. Open "Registry" and then "Example: BTC trend with momentum" (hash starts `7c5f2ae7`).
2. Say: "Every rule is frozen by its hash before it is tested, so nobody can quietly swap the rule afterwards."
3. In the Verify box on that page, paste the rule JSON shown on the page and click Verify. It confirms the rule matches the hash. Then change one number and click Verify again: it says "No match" and shows the different hash.
4. Say: "Spacing and key order don't matter. Any real change does."
5. Back on "Registry", open "BTC 1h trend (forward test, Dec 2026)" (hash starts `2b56d543`). Click "Check on Hedera".
6. Say: "This rule's hash was written to Hedera on 3 December, before its test window began. The network's timestamp proves the rule came first, so nobody can pick the winner after the fact."

## 5. On-chain gate (20 s)

1. Scroll to "On-chain gate" under the registry list.
2. Say: "This Uniswap v4 hook on Sepolia lets a wallet swap only if its recorded verdict is PASS. This demo wallet was marked PASS to show the gate; the registered rule's own forward test runs until January."
3. Click "See the swap on Etherscan": the PASS-marked wallet's swap went through. Click the "ENS name" link: the records tab of `verdict.eth` shows the rule hash and the result "open: forward test".
4. Say: "A wallet marked FAIL gets NotPassed and the swap never happens." If asked, show the `cast call` and its revert from contracts/README.md.

## 5b. The Verdict agent (30 s)

1. Open "Agent". Say: "This agent trades only rules that earned a verdict. Each run it recomputes every rule's verdict, reads the rule's signal on live candles, and asks Claude buy, sell or hold."
2. Point at a Hold row of an example rule: the guardrail line reads "only PASS rules may open a position". Say: "The limits are in code, not in the prompt. A rule that might be luck can't open a trade, whatever the model says."
3. Point at the row tagged demo with "Buy 3 HBAR" and click "swap tx": HashScan shows the SaucerSwap swap on Hedera testnet. Say: "No registry rule is PASS today, so the agent holds them all. The demo rule is PASS on its own backtest window; its signal here is replayed from a past bar, and the page says so. The verdict and the swap are real, within 5 HBAR per trade and 15 per day. Every decision, with its reason, is a message on a Hedera topic, so the log can't be edited later."
4. The row above it is the matching sell (exit signal, whole position). If time allows, before recording run `npx vite-node scripts/agent.ts --once --demo-at 2024-02-26T00:00:00Z` and then the same with `2024-04-14T00:00:00Z` so the newest rows are a fresh buy and sell (paths as in README).

## 6. What's next (10 s)

Say: "Next, every rule gets its own ENS name and the gate moves from testnet to mainnet."

## Pre-demo checklist

- Browser: a current Chrome or Firefox, zoom 100%, one tab, window wide enough to show the histogram.
- URL: https://verdict-84k.pages.dev (the live link in README.md) (or `npm run dev` and `http://localhost:5173/`). Open `#/registry` once to confirm the three examples load.
- Network: check the connection. For live mode, click Run once beforehand and see a verdict appear within a few seconds.
- Fallback if Binance is down or slow: set "Candles" to "Saved samples (works offline)". The saved BTC 1d sample covers the demo window, and the numbers are the same as above.
- Keep rule A and rule B in a text file to paste if the builder misbehaves.
- Close other tabs and silence notifications.
