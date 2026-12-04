# AI usage

An AI coding assistant helped with:

- Planning: breaking the product spec (SPEC.md) into small tasks.
- Code: first drafts of the source files.
- Tests: writing and extending the test suite.
- Review: a separate AI review pass over each change.

In the product: the AI helper on the test page (functions/api/idea.ts) calls Claude (claude-opus-5-5) to draft a rule from a plain-words idea. Its output is always checked by the app's own rule validator, and the user reviews the rule before it runs.
In the product: the live run panel on the agent page (functions/api/decide.ts) calls Claude (claude-sonnet-5-5) with the same prompt and schema as the hourly agent; its answer only feeds the guardrails in code, and nothing is sent on-chain.

On-chain: the Uniswap v4 hook in contracts/ (VerdictGate, its forge tests and deploy script) was drafted with the AI assistant and reviewed by a separate AI review pass. The Sepolia demo script (contracts/script/Demo.s.sol), its fork test and the "On-chain gate" section on the Registry page were drafted the same way, as were the ENS script (contracts/script/Ens.s.sol), the VerdictText resolver and their tests.

ENS agent names: the ENSv2 subname setup, the agent's delegated records and the live ENS reads (scripts/ens-sync.ts, scripts/ens-write.ts, scripts/evm.ts, src/ens.ts and their tests) were drafted with the AI assistant from the ENSIP-25/26/28/31 drafts and the contracts-v2 source.

The Verdict agent (scripts/agent.ts) asks Claude (claude-sonnet-5-5) for buy, sell or hold on each rule; its answer is validated and clamped in code (src/agent.ts) before any testnet swap, and the agent's code was drafted with the AI assistant like the rest.

The author directed the work and reviewed every change before it was merged.
