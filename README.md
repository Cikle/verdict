# Verdict

Verdict tests a trading idea against luck. You write the idea as an exact rule, Verdict freezes it with a hash, runs it over real historical candles, and compares the result with 1,000 random "twins" that trade as often and stay in the market as long. The test itself runs entirely in the browser. The one server part is an optional AI helper that drafts a rule from plain words; its API key stays on the server.

Live: https://verdict-84k.pages.dev

## The problem

Most backtests look good by luck. Try enough rules on one stretch of price history and some will win, and the winners say nothing about the future. Verdict asks a simpler question: does this rule beat what random trading with the same habits would have done?

## How the verdict is computed

1. The rule is validated and turned into canonical JSON (sorted keys, no whitespace). Its SHA-256 hash is the rule's ID, so key order or spacing never changes it.
2. To register a rule, its hash is written to a Hedera Consensus Service topic on testnet. The network's consensus timestamp proves the rule existed before its test window started, and anyone can re-hash the rule and check it through the public mirror node. A registered rule is a forward test: it only counts candles after that timestamp.
3. The rule is backtested. Signals are read on a bar close and filled at the next bar's open, and fees are charged on both sides.
4. 1,000 random twins are run on the same candles. Each twin makes the same number of trades with the same holding lengths, placed at random non-overlapping start bars. The random generator is seeded from the hash, so the same rule always gives the same verdict.
5. The real return is ranked among the twins:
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

## Register a rule on Hedera

The rule's `window.start` must be in the future. The env file needs `HEDERA_ACCOUNT_ID=...` and `HEDERA_PRIVATE_KEY=...` (ECDSA hex); the script never prints the key.

```
HEDERA_ENV_FILE=<path to env file> npx vite-node scripts/register.ts rule.json "name"
```

Add `--dry-run` to see the hash and message without sending anything. The first run creates the topic and saves it in `public/hedera.json`; later runs reuse it. The entry is appended to `public/registry.json`.

## On-chain gate (Uniswap v4, Sepolia)

`contracts/` holds VerdictGate, a Uniswap v4 hook deployed on Sepolia at `0x2875138e705CEAfc4B1c94133c84575E01BA0080`. In a pool that uses it, a wallet can swap only if the Verdict attester marked it PASS for a rule hash; every other swap reverts with `NotPassed`. The demo script `contracts/script/Demo.s.sol` makes a gated pool with two test tokens and swaps from a PASS wallet; the same wallet, once marked FAIL, is refused on-chain. The Registry page links the gate and the three swaps. Commands and the expected revert: `contracts/README.md`.

Proof on Sepolia Etherscan, same wallet and pool, in this order:

1. [PASS swap, allowed](https://sepolia.etherscan.io/tx/0x5bc6f27deddca800d081cffc3a2e9f8be9a3907eadafd0d07b1b4a5432aefd44)
2. [FAIL swap, refused by the hook (tx status Fail)](https://sepolia.etherscan.io/tx/0x26f42c8f11641b1642f73c47cb03fb3a7be1ac7e479e83cde7414a9f118e520e)
3. [PASS swap again, allowed](https://sepolia.etherscan.io/tx/0xe4a65941aeb7f7f35f3852733c3b3338f8da64218cc743c691ac54b03967b246)

The hook contract: [`0x2875…0080`](https://sepolia.etherscan.io/address/0x2875138e705CEAfc4B1c94133c84575E01BA0080). The check that refuses the swap is [`VerdictGate.sol` L81](contracts/src/VerdictGate.sol#L81) inside `beforeSwap` ([L74-L83](contracts/src/VerdictGate.sol#L74-L83)).

Where the Uniswap integration lives:

- The hook: [`contracts/src/VerdictGate.sol`](contracts/src/VerdictGate.sol). `beforeSwap` at [lines 74-83](contracts/src/VerdictGate.sol#L74-L83) reads the strategy from `hookData` (line 80) and reverts `NotPassed` unless it is PASS (line 81). Results are set with `setVerdict` at [line 63](contracts/src/VerdictGate.sol#L63).
- Address mining with v4-periphery's `HookMiner` (only the `BEFORE_SWAP_FLAG`): [`contracts/script/Deploy.s.sol`](contracts/script/Deploy.s.sol#L23).
- Gated pool, liquidity and swap through the v4 test routers on Sepolia: [`contracts/script/Demo.s.sol`](contracts/script/Demo.s.sol).
- Tests on v4-core's `Deployers`: [`contracts/test/VerdictGate.t.sol`](contracts/test/VerdictGate.t.sol), plus a Sepolia fork test, [`contracts/test/DemoFork.t.sol`](contracts/test/DemoFork.t.sol).
- Developer feedback for Uniswap: [`FEEDBACK.md`](FEEDBACK.md).

The same rule is on ENS: `verdict.eth` on Sepolia has text records `verdict.rule` (the hash), `verdict.result`, `verdict.hedera`, `verdict.gate` and `url`, so anyone can look the verdict up by name (`contracts/script/Ens.s.sol`).

## Architecture

```
browser (static site, Cloudflare Pages)
  rule builder / JSON box ──> validate ──> canonical JSON ──> SHA-256 hash
  Binance public klines (or saved candles) ──> backtest ──> 1,000 seeded twins ──> verdict
  registry page ──> Hedera mirror node (re-hash and compare)
                └─> links to Sepolia Etherscan and the ENS app (gate, verdict.eth)

Cloudflare Pages Function  /api/idea ──> Claude ──> same validator ──> rule JSON
Hedera testnet             topic 0.0.11720065: rule hash + test window, timestamped
Sepolia                    VerdictGate (Uniswap v4 hook): only PASS rules may swap
                           verdict.eth: the forward rule's hash, result and Hedera ref
```

The browser does all the testing. The servers only hold what has to be trusted by someone else: a timestamp (Hedera), a swap rule (the gate) and a public name (ENS).

## Decisions

- **No backend for the test.** Candles come straight from Binance's public API, so a verdict can be re-run by anyone with the rule JSON and nothing else.
- **Twins, not p-values.** Random trading with the same number of trades and holding lengths is easy to explain and fair to the rule: it isolates timing skill from market drift.
- **Seed from the hash.** The same rule always gets the same verdict, so a screenshot can be checked.
- **Hedera for the timestamp.** Consensus Service gives an ordered, cheap, public timestamp without a contract. The mirror node is queried with plain `fetch`; the SDK is only used by the register script.
- **Gate as a hook, not a list.** The Uniswap v4 hook checks the verdict at swap time, so a wallet whose verdict is not PASS cannot swap through that pool.
- **AI output goes through the validator.** The model drafts JSON against a fixed schema, then the app's own validator decides. The model cannot produce a rule the app would not accept, and the user confirms it before it runs.

## Quality

- 95 unit tests (Vitest) on saved candles; forge tests for the hook and the ENS resolver; both run in CI.
- Lighthouse 12, mobile run, 4 Dec 2026: Performance 92 to 99 and Accessibility 100 on all three pages; Best practices 100 and SEO 100 on the start page.
- Keyboard and screen reader: every input has a label, the result area is a polite live region, the current page is marked with `aria-current`.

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
- `src/hedera.ts`: registry message format and the mirror node check (no SDK).
- `src/onchain.ts`: the gate's Sepolia addresses and demo swap tx, and the "On-chain gate" section of the Registry page.
- `functions/api/idea.ts`: the AI helper, a Cloudflare Pages Function. It sends the idea to Claude with a fixed JSON schema, then runs the answer through the same validator as a hand-written rule, so the model can never produce a rule the app would not accept. `src/idea.ts` holds the prompt, schema and checks.
- `scripts/register.ts`: Hedera registration (the SDK is used here only).
- `src/format.ts`: HTML escaping and number formatting.
- `src/examples.ts`: example rules.
- `src/style.css`: styles.
- `fixtures/`: saved candle files. `public/registry.json`: example registry entries.
- `scripts/`: fixture download, registry generation, a browser check.

## Built during the event

The rule format and validator, the hash, the backtester, the twin test and verdict, the rule builder page, the histogram, the registry with example entries, and hash verification of pasted rules, the AI helper that drafts a rule from an idea in words and asks about what is unclear, Hedera pre-registration, the Uniswap v4 gate on Sepolia, and `verdict.eth`. Tests run on saved candles only.

## Roadmap

- An ENS subname for every registered rule (today one name, `verdict.eth`, for the forward-test rule).
- Uniswap v4 gate on mainnet; today it runs on Sepolia (#8).
