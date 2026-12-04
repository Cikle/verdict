<img src="public/favicon.svg" width="48" height="48" alt="Verdict logo">

# Verdict

Verdict tests a trading idea against luck. You write the idea as an exact rule, Verdict freezes it with a hash, runs it over historical candles, and compares the result with 1,000 random "twins" that trade as often and stay in the market as long. The test itself runs entirely in the browser. The server has two optional AI parts: one drafts a rule from plain words (`/api/idea`), the other gives the Agent panel Claude's decision (`/api/decide`). Their API key stays on the server.

Live: https://verdict-84k.pages.dev

## Try it in 30 seconds

1. Open [`#/agent`](https://verdict-84k.pages.dev/#/agent).
2. Leave the demo rule selected (ETH 4h above its 30-bar average) and press **Run the agent**. It loads candles, builds 1,000 twins on screen, streams Claude's answer, then checks each guardrail in code.
3. Pick "Example: ETH oversold bounce" (a FAIL rule), press **Run the agent**, then **Force a buy**. The buy skips Claude and the code refuses it.

Other pages: `#/` tests your own rule, `#/famous` tests six well-known rules, `#/registry` lists rules registered on Hedera, `#/verify` checks a pasted rule against its hash.

![Verdict demo: test a rule, see the histogram and verdict, then the registry, agent and verify pages](docs/demo.gif)

## How the parts connect

![How Verdict works: a rule is hashed and registered on Hedera, tested against 1,000 random twins, and its PASS or FAIL goes to an ENS name and a Uniswap v4 hook; the agent trades only PASS rules on SaucerSwap and posts each decision to Hedera](docs/flow.png)

## The problem

Most backtests look good by luck. Try enough rules on one stretch of price history and some will win, and the winners say nothing about the future. Verdict asks a simpler question: does this rule beat what random trading with the same habits would have done?

## How the verdict is computed

1. The rule is validated and turned into canonical JSON (sorted keys, no whitespace). Its SHA-256 hash is the rule's ID, so key order or spacing never changes it.
2. To register a rule, its hash is written to a Hedera Consensus Service topic on testnet. The network's consensus timestamp proves the rule existed before its test window started, and anyone can re-hash the rule and check it through the public mirror node. A registered rule is a forward test: it only counts candles after that timestamp.
3. The rule is backtested. Signals are read on a bar close and filled at the next bar's open, and fees are charged on both sides.
4. 1,000 random twins are run on the same candles. Each twin makes the same number of trades with the same holding lengths, placed at random non-overlapping start bars. The random generator is seeded from the hash, so the same rule always gives the same verdict.
5. The rule's return is ranked among the twins:
   - PASS: beats at least 95% of twins.
   - FAIL: ends below the median twin.
   - INDISTINGUISHABLE FROM LUCK: anything in between.
   - NOT ENOUGH TRADES: fewer than 5 trades, so no comparison is made.

On the test page the twins are built live and the histogram fills as they finish. Two checks sit beside the verdict:

- Luck counter (`src/luck.ts`): it counts the different rules you have tested in this browser (localStorage) and raises the bar to rule out luck. After n tries the bar is 0.95^(1/n) (Šidák), so 10 tries need about 99.5%, not 95%. With 1,000 twins no bar above 99.9% can be measured, and the page says so.
- Robustness check (`src/robust.ts`): the same rule on the other markets of BTC, ETH, SOL and BNB for the same period, and on the same market for the period right after the window. It reports "Holds up in k of n checks". A check counts only if it is a PASS; checks with fewer than 5 trades or a download error are left out.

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

Blocks: `price_vs_sma`, `rsi`, `breakout`, `pct_change`, `ema_cross`, `macd`, `bollinger`, `volume_spike`, and `hold_bars` (exit only). Optional fields: `entry_any` (entry also needs at least one of these blocks), `max_hold_bars`, and close-based `stop_loss_pct`, `take_profit_pct`, `trailing_stop_pct`. The format version stays `"v": 1`. Details are in SPEC.md.

`#/famous` runs six textbook rules (golden cross, RSI oversold, buy the dip, turtle breakout, MACD cross, Bollinger bounce) through the same test, untuned. "Sell in May" is listed as left out because the language has no calendar blocks.

## Does any famous rule pass?

We checked. `scripts/pass-search.ts` runs 60 well-known rules (moving-average, EMA cross, breakout, MACD, RSI, Bollinger) on BTC, ETH, SOL and BNB. The list was fixed before any result was seen. On 2020-22, 5 rules PASS. On 2023-25, none of the top 3 held up (65th, 34th and 54th percentile). So the site has no PASS example among them. Method and tables: [`docs/pass-search.md`](docs/pass-search.md).

## Data

Public Binance market-data klines, downloaded by the browser, no keys. Saved candle files in `fixtures/` (BTC, ETH and SOL, 1h to 1d) work offline and are what the tests use.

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

`contracts/` holds VerdictGate, a Uniswap v4 hook deployed on Sepolia at `0x2875138e705CEAfc4B1c94133c84575E01BA0080`. In a pool that uses it, a wallet can swap only if the hook holds PASS for it; every other swap reverts with `NotPassed`. The demo script `contracts/script/Demo.s.sol` made the gated pool with two test tokens. Commands and the expected revert: `contracts/README.md`.

What the hook holds comes from computed verdicts, not hand-set values. `public/gate.json` lists two wallets and the rule each carries. The sync step ([`scripts/gate-write.ts`](scripts/gate-write.ts), run by `scripts/ens-sync.ts`) runs each rule through the site's own engine ([L25](scripts/gate-write.ts#L25)), reads `verdictOf` for every wallet, and calls `setVerdict(wallet, ruleHash, pass)` only where the hook differs ([L32](scripts/gate-write.ts#L32), [L64](scripts/gate-write.ts#L64)). It is idempotent and has a dry run:

```
npx vite-node scripts/ens-sync.ts gate --dry-run   # compute, compare, simulate; nothing sent
npx vite-node scripts/ens-sync.ts gate --swap      # sync, then one demo swap per wallet, recorded in public/gate.json
```

The Registry page reads `verdictOf` live from Sepolia for both wallets ([`src/onchain.ts` L48](src/onchain.ts#L48)) and shows the swaps from `public/gate.json`.

Proof on Sepolia Etherscan (4 Dec 2026):

| Wallet | Rule it carries | Computed | `setVerdict` | Swap |
|---|---|---|---|---|
| `0x7FC7…4878` | Demo: ETH 4h above its 30-bar average (`09e24be4`), the agent's demo rule | PASS, beat 96% of twins | [`0xe9d59a99…`](https://sepolia.etherscan.io/tx/0xe9d59a996e37341d69435d0addb73283bc6742b5aede37700bd11cc28a551872) | [allowed](https://sepolia.etherscan.io/tx/0xe3db7db83f5de8171b369dea4b0339e0372563fce2c84e8e23ac7559cb496a1c) |
| `0x6c85…b31b` | Example: ETH oversold bounce (`4b6f97ed`) | FAIL, beat 28% of twins | [`0x9c81f41c…`](https://sepolia.etherscan.io/tx/0x9c81f41cc0840050ebc741d229c19a557b38ef2f713df7a569cfa858943f5668) | [refused by the hook (tx status Fail)](https://sepolia.etherscan.io/tx/0xb41aad06d0f341bae3c159c32e6feb6cc58909ab1018f0d2157f97f210a8bfa6) |

An earlier hand-set run (one wallet marked PASS, FAIL, PASS again) is in `contracts/README.md`.

The hook contract: [`0x2875…0080`](https://sepolia.etherscan.io/address/0x2875138e705CEAfc4B1c94133c84575E01BA0080) (source verified, exact match: [Sourcify](https://repo.sourcify.dev/11155111/0x2875138e705CEAfc4B1c94133c84575E01BA0080)). The check that refuses the swap is [`VerdictGate.sol` L81](contracts/src/VerdictGate.sol#L81) inside `beforeSwap` ([L74-L83](contracts/src/VerdictGate.sol#L74-L83)).

Where the Uniswap integration lives:

- The hook: [`contracts/src/VerdictGate.sol`](contracts/src/VerdictGate.sol). `beforeSwap` at [lines 74-83](contracts/src/VerdictGate.sol#L74-L83) reads the strategy from `hookData` (line 80) and reverts `NotPassed` unless it is PASS (line 81). Results are set with `setVerdict` at [line 63](contracts/src/VerdictGate.sol#L63) and read with `verdictOf` at [line 69](contracts/src/VerdictGate.sol#L69).
- Address mining with v4-periphery's `HookMiner` (only the `BEFORE_SWAP_FLAG`): [`contracts/script/Deploy.s.sol`](contracts/script/Deploy.s.sol#L23).
- Gated pool, liquidity and swap through the v4 test routers on Sepolia: [`contracts/script/Demo.s.sol`](contracts/script/Demo.s.sol).
- Tests on v4-core's `Deployers`: [`contracts/test/VerdictGate.t.sol`](contracts/test/VerdictGate.t.sol), plus a Sepolia fork test, [`contracts/test/DemoFork.t.sol`](contracts/test/DemoFork.t.sol).
- Developer feedback for Uniswap: [`FEEDBACK.md`](FEEDBACK.md).

## ENS (Sepolia, ENSv2)

ENS is how anyone finds and checks Verdict's agent and rules: a name per rule and one for the agent, all under `verdict.eth`.

Why ENS (what breaks without it):

- The agent would trade whatever sits in a JSON file. It trades a rule only if `r-<hash8>.verdict.eth` resolves to exactly that rule's hash, and trades nothing if ENS can't be read ([`scripts/agent.ts` L215-L228](scripts/agent.ts#L215-L228)).
- Other agents would have no stable way in. From the one name `agent.verdict.eth` they get its MCP endpoint, ERC-8004 id (ENSIP-25), wallet and payment preference (ENSIP-31); the site and the MCP server's `get_agent` read these from ENS too, never from a file.
- The agent's latest decision would sit only in a Hedera log. With Enhanced Access Control its own key writes `agent.decision` and `agent.hcs` on its name and nothing else; what it does, its wallet and payment records stay owner-only.

| Name | Resolver | Records |
|---|---|---|
| `verdict.eth` | `VerdictText` (ours, owner-only) | `verdict.rule`, `verdict.result`, `verdict.hedera`, `verdict.gate`, `url`, `description` for the forward-test rule |
| `r-<first 8 hex of the hash>.verdict.eth`, one per registered rule, plus `r-09e24be4` for the agent's demo rule (its `verdict.hedera` says it is not registered) | shared PermissionedResolver | the same six keys for that rule |
| `agent.verdict.eth`, the Verdict agent | its own PermissionedResolver | below |

Agent records:

- ENSIP-26: `agent-context` (what it does, in words) and `agent-endpoint[web]` (the live site), `agent-endpoint[mcp]` (its MCP server, below).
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

Read path: the site and the agent get facts from ENS, not from files. `#/v/r-2b56d543.verdict.eth` (or the name box on Verify) resolves the name's `verdict.rule` and opens that rule; an `r-<8hex>` name must point at a hash starting with those 8 hex. The agent card resolves every record of `agent.verdict.eth` and decodes it: ERC-7930 payment addresses, the ENSIP-28 consent (signature recovered and checked against the account), and the ERC-8004 id, taken from the ENSIP-25 key itself. Records can't be listed, so the keys come from the resolver's change events (`eth_getLogs` on Tenderly's public Sepolia gateway); values are always resolved. `scripts/agent.ts` trades a `registry.json` rule only if `r-<hash8>.verdict.eth` resolves to exactly its hash; any other rule is refused, and the log line says why.

On Sepolia now (4 Dec 2026): subregistry `0x039c0f30aa4c315b959ba0f0bbd9863685a26b4e`, rules resolver `0x15b7fda0aa7cb4711896ec287a59f12edce3eb88`, agent resolver `0x0a8053469532308f4d916b1b07d1b0058e836a5a`, ERC-8004 agent id 11602, agent `0x6c859a580bd3d7b80311f6c1cbe035606722b31b` (all in `public/ens.json`). Fork test of the subname and delegation flow: `contracts/test/EnsSubnameFork.t.sol`.

Check it yourself:

```
npx vite-node scripts/ens-sync.ts status
```

or open `https://sepolia.app.ens.domains/agent.verdict.eth?tab=records`, or call the UniversalResolver as in `contracts/README.md`.

## Talk to the agent (MCP)

Other agents can query Verdict over MCP (Streamable HTTP, stateless, JSON answers) at `https://verdict-84k.pages.dev/api/mcp`. The address is published in `agent.verdict.eth`'s `agent-endpoint[mcp]` record and in its ERC-8004 registration file, so a client that knows only the ENS name can find it.

Three read-only tools, no key needed: `get_verdict` (a rule by hash or by `r-<8 hex>.verdict.eth`: the rule in words, its window, the Hedera registration checked on the mirror node, its forward result from the live `verdict.result` record), `list_rules`, and `get_agent` (ERC-8004 id from the ENSIP-25 record, wallet, ENSIP-31 payment preference and the other records, all resolved from `agent.verdict.eth` per call; decision topic and latest decision from the mirror node). The server does not rerun the 1,000-twin test; the rule's page link in each answer does that in the browser.

```
curl -s https://verdict-84k.pages.dev/api/mcp -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

Code: `functions/api/mcp.ts` (HTTP, CORS, size cap) and `src/mcp.ts` (the JSON-RPC handler and tools).

## Verdict agent (Hedera testnet)

An AI agent that only trades rules that earned a verdict, and leaves a public record of every decision. Page: `#/agent` on the site, read live from the Hedera mirror node.

"Run the agent now" on that page runs the same steps in the browser for one rule: candles, 1,000 twins built on screen, the signal, Claude's answer streamed token by token through `functions/api/decide.ts` (server-sent events, with an elapsed clock), then each guardrail with pass or fail, one line at a time. It uses a test account (no position, 100 HBAR, nothing spent today) and is a dry run: nothing is sent on-chain. "Force a buy" pushes a 5 HBAR buy past Claude to show the code refusing a non-PASS rule. The hourly agent on Hedera testnet (below) makes the same decision, writes it to an HCS topic, swaps on SaucerSwap, and updates the `agent.decision` and `agent.hcs` records on `agent.verdict.eth`.

### Setup

```
HEDERA_ENV_FILE=<path to env file> ANTHROPIC_KEY_FILE=<path to key file> npx vite-node scripts/agent.ts --once [--demo | --demo-at <ISO time>] [--dry-run]
```

The env file is the same as for `register.ts`; the key file holds an Anthropic API key. Neither is ever printed. Instead of the env vars, the two paths can sit in a gitignored file `agent.paths` (same `KEY=value` lines). `--demo-at` also turns on `--demo`. `--dry-run` decides but sends nothing (no swap, no topic message). `--request <HBAR>` is an owner test of the approval path: the demo rule's answer is that buy instead of Claude's, still checked by `guard()`. Without `--once` the agent runs every hour. `npx vite-node scripts/probe.ts` checks the DEX ids and prints a 1 HBAR quote without sending anything.

### Architecture

```
public/registry.json ──> each rule: verdict again (backtest + 1,000 twins on Binance candles of its window;
                         registered rules: forward test since registration)
Binance live candles ──> the rule's signal at the last closed bar (entry / exit / none)
/api/market (x402)   ──> paid 0.01 HBAR: HBAR/USD rate + SaucerSwap quote from the mirror node (context line for Claude)
decision log on HCS  ──> the rule's position and today's spend
facts ──> Claude (claude-sonnet-5-5, JSON schema answer) ──> guard() in code ──> buy / sell / hold
decision ──> critic agent (own read of log, balances, verdict, signal) ──> concur / veto on the critic's HCS topic
concurred buy / sell ──> SaucerSwap V1 router on Hedera testnet (HBAR <-> SAUCE)
every decision ──> one message on the agent's HCS topic ──> #/agent page and HashScan
```

`src/agent.ts` holds the decision logic, limits and log format (no SDK, shared with the page and the tests). `src/critic.ts` holds the critic's checks. `scripts/agent.ts` runs both: Claude call, critic review, swap, topic messages.

### Critic agent

A second agent reviews every decision before any money moves. It does not trust the facts the first agent was given: for a buy or sell it reads the decision log from the mirror node again, the account balances, recomputes the rule's verdict and reads the signal on fresh candles. Then it checks the trade with fixed rules: a buy needs PASS, an entry signal, no open position, at most 5 HBAR, room under the 15 HBAR day limit counted from the log, and 20 HBAR left after it (an owner-approved large order skips only the 5 HBAR and entry-signal checks); a sell needs a position on the log that the account really holds. It posts `{rule, of, call, why}` (`call` is `concur` or `veto`, `why` one line) to its own topic, `critic_topic_id` in `public/agent.json`. A veto turns the trade into a hold and the decision message says why (`guard: "critic veto: ..."`); every decision message carries `ck` (the call) and `cs` (the critic message number). A trade the critic cannot check or cannot log is vetoed. Holds move no money and always get a concur. The critic makes no model call: rules only, so a run costs nothing extra but one HCS message per decision. It runs in the same process and with the same testnet account as the agent, not as a separate service.

### How the agent makes its decisions

Once an hour, for each rule, in this order:

1. **Facts.** The script recomputes the rule's verdict (backtest plus 1,000 twins), reads its live signal on the last closed Binance bar, and reads its position and today's spend from the public decision log ([`fetchTopic`](src/agent.ts#L348)). Once per run it also gets one line of live Hedera data (`market`: the network's HBAR/USD exchange rate and SaucerSwap's router quote for 1 HBAR, e.g. "HBAR/USD 0.0472 ...; 1 HBAR buys 55.59 SAUCE"), bought over x402 (below). That line is context for the reason only; the guardrails do not use it, and a failed read leaves it out. "Run the agent now" shows the same line as its own step, read free.
2. **Claude decides.** The facts go to Claude as JSON with the system prompt [`AGENT_PROMPT`](src/agent.ts#L101). It must answer `{action, size, reason}` against a fixed schema: buy (size in HBAR), sell (the whole position) or hold, with a reason a reader can check against the facts.
3. **Code decides what is allowed.** The answer goes through [`guard()`](src/agent.ts#L120), which applies the rules in `guardAction` ([`src/agent.ts#L238`](src/agent.ts#L238)). The model cannot get past it.
4. **The critic reviews.** A second agent checks the guarded decision against its own read of the state and posts concur or veto (see "Critic agent" above); a veto turns a trade into a hold.
5. **Act.** A buy or sell becomes a SaucerSwap V1 swap: [`swap()`](scripts/agent.ts#L108) calls `swapExactETHForTokens` ([L115](scripts/agent.ts#L115)) or `swapExactTokensForETH` ([L130](scripts/agent.ts#L130)) after a router quote ([`routerQuote()`](src/hedera.ts#L14)).
6. **Record.** Every decision, holds included, is one message on the HCS topic ([`TopicMessageSubmitTransaction`, scripts/agent.ts#L333](scripts/agent.ts#L333)), then the page reads it back from the mirror node. `#/agent` lists every executed trade above the log, with the swap transaction on HashScan, so a hold-only stretch never hides them.

A buy above 5 HBAR is not cut to the cap: `guard()` turns it into a hold with a pending request id, logged to the topic and listed under "Waiting for approval" on `#/agent`. The owner runs `npm run approve -- <id>`, which posts `{"v":1,"approve":"<id>"}` to the topic with the agent's key (the topic's submit key, so nobody else can); the next run re-checks the verdict, position, day limit and reserve, buys at most the approved size and logs the tx with the request id. A request expires after 24 hours.

Proof on testnet (4 Dec 2026, demo rule). Claude sizes its buys at 5 HBAR or less, so the request came from the owner's test flag `--request 6`, which feeds a 6 HBAR buy to `guard()` in place of Claude's answer and says so in the logged reason: [request `ce3a8581`, held](https://hashscan.io/testnet/transaction/1796419634.017061104), [`npm run approve -- ce3a8581`](https://hashscan.io/testnet/transaction/1796419651.643378104), [next run: 6 HBAR buy logged with `ref`](https://hashscan.io/testnet/transaction/1796419683.407715801), [the swap](https://hashscan.io/testnet/transaction/0.0.11702593-1796419677-749394982).

The spend limits are constants in code, not in the prompt: [`MAX_TRADE_HBAR = 5`](src/agent.ts#L12), [`MAX_DAY_HBAR = 15`](src/agent.ts#L13), [`MIN_TRADE_HBAR = 0.5`](src/agent.ts#L14), [`RESERVE_HBAR = 20`](src/agent.ts#L15).

### Paying for its data (x402)

The agent buys its market line: `GET /api/market` (`functions/api/market.ts`) answers 402 with x402 v2 terms (exact scheme, `hedera:testnet`, 0.01 HBAR, paid to the data account `0.0.11735733`). The agent's x402 client (`scripts/x402.ts`, `@x402/hedera`) signs an HBAR transfer, the public facilitator at `https://x402.org/facilitator` verifies it, the endpoint reads the data, and only then settles (the facilitator pays the network fee). Client-side spend control: HBAR only, at most 0.02 HBAR per payment. If the purchase fails, the agent reads the mirror node itself and the line says `[free read, x402 purchase failed]`.

Honest scope: the endpoint and the data account are ours (same key as the agent), so this shows the x402 flow on Hedera end to end, not a third-party data market; the data itself is public. First purchase, 4 Dec 2026, through `npx vite-node scripts/x402-pay.ts --once` (endpoint served locally, settlement real): https://hashscan.io/testnet/transaction/1796422879.603867327 (0.01 HBAR from `0.0.11702593` to `0.0.11735733`). The hourly agent buys from the live site's `/api/market`, so its purchases start once that function is deployed.

### Guardrails (in code, not in the prompt)

- Only a PASS rule with an entry signal and no open position may buy.
- At most 5 HBAR per trade and 15 HBAR per UTC day, counted from the public decision log; 20 HBAR always stay in the account. A buy above 5 HBAR waits for the owner's approval; the day and reserve limits still cut an approved order.
- A sell is allowed only when the rule holds a position, and sells all of it.
- Anything else (an unknown action, a size that is not a number, a failed model call) becomes hold, with the reason logged as `guard`.
- Swaps use a router quote with 5% slippage protection; if the router gives no quote, the swap is not sent.

### Audit trail

Each decision is one JSON message on the topic in `public/agent.json` (created on the first run that sends, with the agent's key as submit key so nobody else can post to it): rule hash, verdict, percentile, signal, action, size, token amount, the model's reason, any guardrail note, the swap transaction id, `demo: true` for the demo rule and `at` for a replayed signal. Anyone can read it on HashScan or the mirror node.

### What is live and what is demo

The registry rules today are three examples (two FAIL, one INDISTINGUISHABLE FROM LUCK) and three forward tests that have just started, so the honest answer for all of them is hold. `--demo` adds one more rule so the agent can show an executed swap: "ETH 4h above its 30-bar average" (buy when the 4h close is above its 30-bar average, sell when below), PASS on Jan to Jun 2024 at the 95.9th percentile with 43 trades. It was found by running 99 simple rules (moving-average crosses, breakouts, RSI and momentum, listed in `tests/zz-search.test.ts`) over the three saved candle files; it was the only PASS. Its verdict is computed the same way as every other rule. With `--demo` its signal is read on live candles; on 4 December 2026 ETH was below its average, so the live answer was hold too. `--demo-at <time>` reads the demo rule's signal at a past bar of its window instead (2024-02-26 00:00 UTC is an entry, 2024-04-14 00:00 UTC an exit; `tests/agent.test.ts` checks both). That message carries `at` with the bar's time, and the Agent page shows "replayed at ..., not live". The swap happens on testnet and buys SAUCE (a testnet token) with HBAR as a stand-in for the rule's asset. Every message from the demo rule says `demo: true`, and the Agent page tags it.

### On testnet

Decision topic `0.0.11726110`: https://hashscan.io/testnet/topic/0.0.11726110. The agent runs every hour since 4 Dec; the registry rules held every time. Demo buy, 3 HBAR for SAUCE (signal replayed at 2024-02-26): https://hashscan.io/testnet/transaction/0.0.11702593-1796375854-436151016. Demo sell of the whole position (replayed at 2024-04-14): https://hashscan.io/testnet/transaction/0.0.11702593-1796375902-801540678. Message 9 is an earlier buy that reverted ("Safe token transfer failed!") because the swap output went to the account's long-zero address; the agent logged it as not executed, and swaps now pay out to the account's EVM alias.

Critic topic `0.0.11735621`: https://hashscan.io/testnet/topic/0.0.11735621. First two runs with the critic, 4 Dec 2026 (demo signal replayed at 2024-02-26, then 2024-04-14): it concurred with 12 holds, the demo buy of 3 HBAR (review https://hashscan.io/testnet/transaction/1796422332.675002410, swap https://hashscan.io/testnet/transaction/0.0.11702593-1796422330-400435937) and the sell of the whole position (review https://hashscan.io/testnet/transaction/1796422396.957190104, swap https://hashscan.io/testnet/transaction/0.0.11702593-1796422395-157380161). No veto on testnet yet: the critic only vetoes when its own read disagrees with the agent's, and in these runs it agreed. The veto path is covered by `tests/critic.test.ts`.

### Identity across both chains

One ECDSA key is the agent on Hedera and Sepolia (see the ENS section), and the two identities point at each other:

- ERC-8004 agent 11602 on Sepolia: its registration file lists the Hedera account as a CAIP-10 id (`hedera:testnet:0.0.11702593`) and both HCS topics (decision log and critic) as services. Set by `scripts/ens-sync.ts`, 4 Dec 2026: https://sepolia.etherscan.io/tx/0xee414f48a3a3d25e69183bd113a2ae536297105d3bc59aa9e132824d438d123f
- Hedera account `0.0.11702593`: its memo is `erc8004:eip155:11155111:0x8004A818BFB912233c491871b3d84c89A494BD9e#11602` (registry as CAIP-10, then the agent id). Set by `npx vite-node scripts/identity.ts --once`: https://hashscan.io/testnet/transaction/1796422674.255945103. This memo format is ours, not a standard.

Not done: an HCS-14 Universal Agent ID. HCS-14 is a draft, and it has no field for an ERC-8004 agent id, so a UAID would add a third id without linking the two we have.

### DEX

SaucerSwap V1 on Hedera testnet: router `0.0.19264`, WHBAR `0.0.15058`, SAUCE `0.0.1183558`. Source: https://docs.saucerswap.finance/developerx/contract-deployments (testnet). The agent quotes through the mirror node (`getAmountsOut`) before every swap.

## Architecture

```
browser (static site, Cloudflare Pages)
  rule builder / JSON box ──> validate ──> canonical JSON ──> SHA-256 hash
  Binance public klines (or saved candles) ──> backtest ──> 1,000 seeded twins ──> verdict
  registry page ──> Hedera mirror node (re-hash and compare)
                ├─> Sepolia JSON-RPC: ENS records of verdict.eth and r-<hash>.verdict.eth, live
                └─> links to Sepolia Etherscan (gate)

Cloudflare Pages Functions /api/idea ──> Claude ──> same validator ──> rule JSON
                           /api/decide ──> Claude ──> guard() (Agent panel, dry run)
                           /api/mcp: read-only MCP tools
                           /api/market: the agent's market line, sold over x402 (0.01 testnet HBAR)
Hedera testnet             topic 0.0.11720065: rule hash, timestamped (the window is inside the hashed rule)
                           Verdict agent: SaucerSwap swaps + a decision topic and a critic topic (public/agent.json)
Sepolia                    VerdictGate (Uniswap v4 hook): only PASS rules may swap
                           verdict.eth + subnames: rules (r-<hash>) and the agent (agent.)
```

The browser does all the testing. The servers only hold what has to be trusted by someone else: a timestamp (Hedera), a swap rule (the gate) and a public name (ENS).

## Decisions

- **No backend for the test.** Candles come straight from Binance's public API, so a verdict can be re-run by anyone with the rule JSON and nothing else.
- **Twins, not p-values.** Random trading with the same number of trades and holding lengths is easy to explain and fair to the rule: it isolates timing skill from market drift.
- **Seed from the hash.** The same rule always gets the same verdict, so a screenshot can be checked.
- **Hedera for the timestamp.** Consensus Service gives an ordered, cheap, public timestamp without a contract. The mirror node is queried with plain `fetch`; the SDK is only used by the scripts that send (register, agent, approve).
- **Gate as a hook, not a list.** The Uniswap v4 hook checks the verdict at swap time, so a wallet whose verdict is not PASS cannot swap through that pool.
- **AI output goes through the validator.** The model drafts JSON against a fixed schema, then the app's own validator decides. The model cannot produce a rule the app would not accept, and the user confirms it before it runs.

## Quality

- 278 unit tests (Vitest) on saved candles; forge tests for the hook and the ENS resolver; both run in CI.
- Lighthouse 12, mobile run, 4 Dec 2026: Performance 92 to 99 and Accessibility 100 on the start, registry and verdict pages; Best practices 100 and SEO 100 on the start page.
- Keyboard and screen reader: every input has a label, the result area is a polite live region, the current page is marked with `aria-current`.

## Layout

- `src/main.ts`: hash router (test, famous, registry, agent, verify, one verdict).
- `src/luck.ts`, `src/robust.ts`, `src/famous.ts`: luck counter, robustness check, the famous rules.
- `functions/api/decide.ts`: Claude's decision for the Agent panel, streamed.
- `scripts/pass-search.ts`: the 60-rule PASS search.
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
- `src/onchain.ts`: the gate's Sepolia address, the "On-chain gate" section of the Registry page (live `verdictOf` reads, wallets and swaps from `public/gate.json`), and the live ENS blocks.
- `scripts/gate-write.ts`: computes each gate wallet's verdict and syncs it to the hook (`scripts/ens-sync.ts gate`).
- `src/ens.ts`: namehash, DNS encoding, minimal ABI and live ENS reads over JSON-RPC.
- `scripts/ens-sync.ts`, `scripts/ens-write.ts`, `scripts/evm.ts`: ENS names, records and agent delegation on Sepolia.
- `functions/api/idea.ts`: the AI helper, a Cloudflare Pages Function. It sends the idea to Claude with a fixed JSON schema, then runs the answer through the same validator as a hand-written rule, so the model can never produce a rule the app would not accept. `src/idea.ts` holds the prompt, schema and checks.
- `scripts/register.ts`: Hedera registration.
- `src/agent.ts`, `src/view-agent.ts`, `scripts/agent.ts`: the Verdict agent (decision logic and limits, the Agent page, the runner). The SDK is used only in scripts.
- `src/critic.ts`: the critic agent's checks and message format.
- `functions/api/market.ts`, `src/x402.ts`, `scripts/x402.ts`, `scripts/x402-pay.ts`: the x402 data endpoint, its terms, the agent's paying client, and a one-shot purchase.
- `scripts/identity.ts`: the Hedera account memo that points to the ERC-8004 id.
- `src/format.ts`: HTML escaping and number formatting.
- `src/examples.ts`: example rules.
- `src/style.css`: styles.
- `fixtures/`: saved candle files. `public/registry.json`: example registry entries.
- `scripts/`: fixture download, registry generation, a browser check.

## Limitations

- Many tries produce lucky passes. At a 95% bar, 60 rules give about 3 passes by chance. The PASS search found 5 on 2020-22 and none held up on 2023-25. The luck counter only counts rules tested in one browser, so it cannot see tries made elsewhere.
- Long-only spot. No shorts, leverage, or position sizing.
- Testnet only: Hedera testnet and Sepolia. No funds with market value move. The SaucerSwap swap buys SAUCE, a testnet token, as a stand-in for the rule's asset.
- One data source: Binance candles. A Binance error or a different candle history changes the result. Fills are at the next bar's open with a flat fee, so slippage and thin books are not modelled.
- The demo rule's signal is replayed at a past bar of its window (labelled "replayed ..., not live"), because its live signal is usually hold. The rule itself was the only PASS among 99 simple rules we tried, so its own PASS is subject to the first point above.
- The live panel on `#/agent` is a dry run on a test account. Only the hourly agent script sends transactions.
- The twins match trade count and holding lengths and pick random entry bars. That isolates timing from drift. It does not catch a rule that only works in one market regime, a trend that all long rules ride, or tuning of the rule to its own window.
- Small trade counts. Under 5 trades there is no verdict, and daily rules over a few years often have 10 to 40 trades, so a percentile moves a lot with one trade.
- The registry timestamp proves a rule existed before its window. It does not prove the rule was not chosen after seeing other results.

## Built during the event

The rule format and validator, the hash, the backtester, the twin test and verdict, the rule builder page, the histogram, the registry with example entries, and hash verification of pasted rules, the AI helper that drafts a rule from an idea in words and asks about what is unclear, Hedera pre-registration, the Uniswap v4 gate on Sepolia, and `verdict.eth`. Later in the event: the Hedera agent (Claude decides, code guards, SaucerSwap swaps, every decision on an HCS topic, trades always visible on `#/agent`), ENS subnames `r-*.verdict.eth` per rule and `agent.verdict.eth`, the critic agent, the x402 market line, the Hedera-to-ERC-8004 link, the `#/famous` page, the PASS search (`scripts/pass-search.ts`) and the luck counter. Tests run on saved candles only.

## Roadmap (not built)

- Uniswap v4 gate on mainnet. Today it runs on Sepolia only (#8).
- HCS-14 Universal Agent ID, once the draft has a place for an ERC-8004 id.
