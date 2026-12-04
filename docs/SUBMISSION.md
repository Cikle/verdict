# ETHGlobal submission (Agentic Markets, due Sun 6 Dec 18:00 Zurich)

Copy each block into the Hacker Dashboard field with the same name. Check the prize pages once more before submitting: a track may ask for something these texts do not cover yet.

## Project name

Verdict

## Short description (one line)

Is your trading rule better than luck? Verdict tests it against 1,000 random twins, timestamps it on Hedera first, and lets only PASS strategies swap through a Uniswap v4 gate.

## Description

Most trading backtests look good by luck. Try enough rules on one stretch of price history and some will win, and the chart can't say which. This matters more now that AI agents generate and sell strategies by the thousand.

Verdict asks one question: does this rule beat random trading with the same habits? You write the idea as an exact rule (or describe it in words and the AI helper drafts one). Verdict freezes it with a SHA-256 hash, backtests it on real Binance candles, and ranks the result among 1,000 random twins that make the same number of trades with the same holding lengths at random times. Beat 95% of them and the rule passes. Below the median it fails. In between, it is indistinguishable from luck.

Three on-chain pieces make the verdict something others can rely on:

- Hedera Consensus Service timestamps the rule's hash before its test window starts, so nobody can pick the winner afterwards.
- A Uniswap v4 hook on Sepolia lets a wallet swap only if its strategy's verdict is PASS.
- `verdict.eth` on Sepolia carries the rule hash, the result and the Hedera reference as ENS text records.

The test runs entirely in the browser, seeded by the rule hash, so anyone with the rule JSON gets the same verdict.

## How it's made

TypeScript and Vite, no framework; the backtester and twin test are plain functions with 95 Vitest tests on saved candles. Candles come straight from Binance's public API in the browser. The random twins use a PRNG seeded from the rule hash, so results are reproducible.

Hedera: the register script writes the hash and test window to a Consensus Service topic (0.0.11720065) with the Hedera SDK. The site checks it with plain `fetch` against the public mirror node and re-hashes the rule in the browser.

Uniswap v4: `VerdictGate` is a `beforeSwap` hook (Foundry, forge tests and a Sepolia fork test). The owner records each strategy wallet's result; any other wallet's swap reverts with `NotPassed`. Deployed on Sepolia with a demo pool and a real PASS swap.

ENS: Sepolia now runs ENSv2, where the public resolver rejects new names, so Verdict ships its own small text resolver (`VerdictText`) and sets the records on `verdict.eth`.

AI helper: a Cloudflare Pages Function sends the idea to Claude with a fixed JSON schema, then runs the answer through the app's own validator. The key stays on the server and spend is capped.

Built from scratch during the event; every change went through a pull request with CI. AI_USAGE.md says what the AI assistant did.

## Links

- Live: https://verdict-84k.pages.dev
- Repo: https://github.com/Cikle/verdict
- Hedera topic: https://hashscan.io/testnet/topic/0.0.11720065
- Gate: https://sepolia.etherscan.io/address/0x2875138e705CEAfc4B1c94133c84575E01BA0080
- PASS swap: https://sepolia.etherscan.io/tx/0x5bc6f27deddca800d081cffc3a2e9f8be9a3907eadafd0d07b1b4a5432aefd44
- ENS: https://sepolia.app.ens.domains/verdict.eth

## Partner prizes (pick up to 3)

### Hedera

Verdict uses Hedera Consensus Service as a public notary for trading rules. Before a rule's test window opens, its SHA-256 hash and window go to topic 0.0.11720065. The consensus timestamp proves the rule existed before the data it is judged on, which is the one thing a backtest can't prove by itself. Anyone can re-hash the rule in the browser and check it against the mirror node with one click ("Check on Hedera"); no wallet or SDK is needed to verify. Live example: the BTC 1h forward-test rule registered on 3 Dec 2026, window 4 Dec 2026 to 4 Jan 2027.

### Uniswap Foundation

`VerdictGate` is a Uniswap v4 `beforeSwap` hook that turns a statistical verdict into a trading permission: a wallet can swap through the gated pool only if its strategy passed the random-twin test. It is deployed on Sepolia with a demo pool; a PASS wallet's swap went through on-chain, and a FAIL wallet's swap reverts with `NotPassed`. This is a building block for agent marketplaces: a pool or vault that only lets in strategies with a pre-registered, reproducible edge.

### ENS

`verdict.eth` on Sepolia publishes a strategy's verdict where wallets and agents already look: text records hold the rule hash, the result, the Hedera topic and message, and the gate address. Sepolia's ENSv2 public resolver refuses new names, so Verdict ships its own minimal text resolver (`VerdictText`, with forge tests and a fork test). The roadmap is one subname per registered rule, so an agent's ENS name carries its track record.

## Video (2 to 4 min, Cikle records)

Rules from ETHGlobal: 2 to 4 minutes, at least 720p, no speed-up, no phone recording, own voice (no text-to-speech or AI voice), intro about 20 s, slides at most 4 bullets.

Plan: follow docs/DEMO.md (about 3:40). One take per section is fine; cut between sections, never speed up.

Recording on the old laptop:

1. Screen recorder at 1280x720 or more (OBS, or the built-in recorder), microphone on, test 10 s and play it back.
2. Browser at 100% zoom, one tab, notifications off.
3. Open https://verdict-84k.pages.dev, then `#/registry` once so the registry is warm.
4. Click "Run verdict" once before recording so candles load fast.
5. If Binance is slow: "Candles" -> "Saved samples (works offline)". Numbers stay the same.

## Before you press submit

- Video uploaded, length between 2:00 and 4:00.
- Repo public, README live link works.
- Up to 3 partner prizes picked: Hedera, Uniswap Foundation, ENS.
- "Partner Prizes Only" if you don't want to pitch live.
- Submit by Sun 6 Dec 16:00, two hours before the deadline.
