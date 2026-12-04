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

`contracts/` holds VerdictGate, a Uniswap v4 hook deployed on Sepolia at `0x2875138e705CEAfc4B1c94133c84575E01BA0080`. In a pool that uses it, a wallet can swap only if the Verdict attester marked it PASS for a rule hash; every other swap reverts with `NotPassed`. The demo script `contracts/script/Demo.s.sol` makes a gated pool with two test tokens and swaps from a PASS wallet; a wallet marked FAIL is refused (shown with `cast call`). The Registry page links the gate and the demo swap. Commands and the expected revert: `contracts/README.md`.

Where the Uniswap integration lives:

- The hook: [`contracts/src/VerdictGate.sol`](contracts/src/VerdictGate.sol). `beforeSwap` at [lines 74-83](contracts/src/VerdictGate.sol#L74-L83) reads the strategy from `hookData` (line 80) and reverts `NotPassed` unless it is PASS (line 81). Results are set with `setVerdict` at [line 63](contracts/src/VerdictGate.sol#L63).
- Address mining with v4-periphery's `HookMiner` (only the `BEFORE_SWAP_FLAG`): [`contracts/script/Deploy.s.sol`](contracts/script/Deploy.s.sol#L23).
- Gated pool, liquidity and swap through the v4 test routers on Sepolia: [`contracts/script/Demo.s.sol`](contracts/script/Demo.s.sol).
- Tests on v4-core's `Deployers`: [`contracts/test/VerdictGate.t.sol`](contracts/test/VerdictGate.t.sol), plus a Sepolia fork test, [`contracts/test/DemoFork.t.sol`](contracts/test/DemoFork.t.sol).
- Developer feedback for Uniswap: [`FEEDBACK.md`](FEEDBACK.md).

## ENS (Sepolia, ENSv2)

ENS is how anyone finds and checks Verdict's agent and rules: a name per rule and one for the agent, all under `verdict.eth`.

| Name | Resolver | Records |
|---|---|---|
| `verdict.eth` | `VerdictText` (ours, owner-only) | `verdict.rule`, `verdict.result`, `verdict.hedera`, `verdict.gate`, `url`, `description` for the forward-test rule |
| `r-<first 8 hex of the hash>.verdict.eth`, one per registered rule | shared PermissionedResolver | the same six keys for that rule |
| `agent.verdict.eth`, the Verdict agent | its own PermissionedResolver | below |

Agent records:

- ENSIP-26: `agent-context` (what it does, in words) and `agent-endpoint[web]` (the live site).
- ENSIP-25: `agent-registration[<ERC-7930 address of the ERC-8004 registry>][<agentId>] = "1"`. The ERC-8004 Identity Registry on Sepolia is `0x8004A818BFB912233c491871b3d84c89A494BD9e` ([erc-8004-contracts](https://github.com/erc-8004/erc-8004-contracts)). The agent's registration file names `agent.verdict.eth` as its ENS service, so the link holds both ways.
- ENSIP-31: data record `payment-preference`, USDC on Sepolia then native Sepolia ETH (ERC-7930 addresses, concatenated). `addr` (coin type 60) is the agent's wallet.
- ENSIP-28: data records `accounts[11155111]` and `accounts[11155111][<agent address>]`, the agent's account with its own EIP-712 consent signature, published by the agent (`publishAgentConsent`).
- Written by the agent itself: `agent.decision` (latest decision) and `agent.hcs` (its Hedera Consensus Service reference).

How the names are made. ENSv2 gives each name its own registry. `verdict.eth` gets a `UserRegistry` proxy (official implementation, deployed through ENS's `VerifiableFactory`) as its subregistry via `ETHRegistry.setSubregistry`; subnames are `register(label, owner, registry, resolver, roles, expiry)` calls on it. The UniversalResolver walks root, `.eth`, `verdict.eth`'s subregistry, then the subname's resolver. Sources: [docs.ens.domains/learn/deployments](https://docs.ens.domains/learn/deployments) and contracts-v2 (`UserRegistry.sol`, `IStandardRegistry.sol`, `PermissionedResolver.sol`, commit `07e55a0`).

Delegation (Enhanced Access Control). `PermissionedResolver` grants roles per record key: `grantSetterRoles(setText(name, "agent.decision", ""), agent)` gives the agent `ROLE_SET_TEXT` for that key only. Since a key role would apply to every name in one resolver, `agent.verdict.eth` has a resolver of its own. Result: the agent's key can write `agent.decision`, `agent.hcs` and its two consent records on its own name, and nothing else: not `agent-context`, not `addr` or `payment-preference`, not a rule name. The owner keeps the admin roles and can revoke.

Scripts:

- `scripts/ens-sync.ts` (vite-node): reads `public/registry.json`, checks every registered rule on the Hedera mirror, computes its forward result with the site's own code, and writes only records that differ. It also makes the subregistry, the resolvers, the agent name, its ERC-8004 entry and the delegation. `--dry-run` simulates every transaction (`eth_estimateGas`) and sends nothing; `--dry-run --owner=<address>` needs no key; `status` prints every name's live records and which keys the agent may write; `--rpc=<url>` points it at a local anvil fork.

  ```
  PRIVATE_KEY=... HEDERA_ENV_FILE=<agent env file> npx vite-node scripts/ens-sync.ts
  ```

  The owner key is `PRIVATE_KEY` (or `ENS_ENV_FILE`, a file holding it). The agent's EVM address is the address of its Hedera ECDSA key (`HEDERA_PRIVATE_KEY` in `HEDERA_ENV_FILE`), the same key that signs its swaps and HCS posts, so one key is the agent on both chains; `AGENT_ADDRESS` overrides it. With the agent key at hand the script also tops the agent up with 0.002 Sepolia ETH when it is nearly empty, then the agent itself publishes its ENSIP-28 consent and, once `public/agent.json` exists, its HCS topic in `agent.hcs`.

- `scripts/ens-write.ts` exports `updateAgentRecords(agentKey, { "agent.decision": ..., "agent.hcs": ... })` for the Hedera agent to call after each decision, and `publishAgentConsent(agentKey)`. Addresses it creates are saved in `public/ens.json`.
- `scripts/evm.ts`: EIP-1559 signing with `@noble/curves` and plain JSON-RPC, no ethers or viem.

On the site, `src/ens.ts` reads names live in the browser: `resolveTexts(name, keys)` sends one batched JSON-RPC request of `UniversalResolver.resolve(dnsName, text(node, key))` calls to a public Sepolia RPC. Each verdict page of a registered rule shows its name and records; the Registry page shows `verdict.eth`'s.

On Sepolia now (4 Dec 2026): subregistry `0x039c0f30aa4c315b959ba0f0bbd9863685a26b4e`, rules resolver `0x15b7fda0aa7cb4711896ec287a59f12edce3eb88`, agent resolver `0x0a8053469532308f4d916b1b07d1b0058e836a5a`, ERC-8004 agent id 11602, agent `0x6c859a580bd3d7b80311f6c1cbe035606722b31b` (all in `public/ens.json`). Fork test of the subname and delegation flow: `contracts/test/EnsSubnameFork.t.sol`.

Check it yourself:

```
npx vite-node scripts/ens-sync.ts status
```

or open `https://sepolia.app.ens.domains/agent.verdict.eth?tab=records`, or call the UniversalResolver as in `contracts/README.md`.

## Architecture

```
browser (static site, Cloudflare Pages)
  rule builder / JSON box ──> validate ──> canonical JSON ──> SHA-256 hash
  Binance public klines (or saved candles) ──> backtest ──> 1,000 seeded twins ──> verdict
  registry page ──> Hedera mirror node (re-hash and compare)
                ├─> Sepolia JSON-RPC: ENS records of verdict.eth and r-<hash>.verdict.eth, live
                └─> links to Sepolia Etherscan (gate)

Cloudflare Pages Function  /api/idea ──> Claude ──> same validator ──> rule JSON
Hedera testnet             topic 0.0.11720065: rule hash + test window, timestamped
Sepolia                    VerdictGate (Uniswap v4 hook): only PASS rules may swap
                           verdict.eth + subnames: rules (r-<hash>) and the agent (agent.)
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

- 113 unit tests (Vitest) on saved candles; forge tests for the hook and the ENS resolver; both run in CI.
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
- `src/onchain.ts`: the gate's Sepolia addresses and demo swap tx, the "On-chain gate" section of the Registry page, and the live ENS blocks.
- `src/ens.ts`: namehash, DNS encoding, minimal ABI and live ENS reads over JSON-RPC.
- `scripts/ens-sync.ts`, `scripts/ens-write.ts`, `scripts/evm.ts`: ENS names, records and agent delegation on Sepolia.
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

- Uniswap v4 gate on mainnet; today it runs on Sepolia (#8).
