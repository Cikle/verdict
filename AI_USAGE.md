# AI usage

An AI coding assistant helped with:

- Planning: breaking the product spec (SPEC.md) into small tasks.
- Code: first drafts of the source files.
- Tests: writing and extending the test suite.
- Review: a separate AI review pass over each change.

In the product: the AI helper on the test page (functions/api/idea.ts) calls Claude (claude-opus-5-5) to draft a rule from a plain-words idea. Its output is always checked by the app's own rule validator, and the user reviews the rule before it runs.

On-chain: the Uniswap v4 hook in contracts/ (VerdictGate, its forge tests and deploy script) was drafted with the AI assistant and reviewed by a separate AI review pass. The Sepolia demo script (contracts/script/Demo.s.sol), its fork test and the "On-chain gate" section on the Registry page were drafted the same way, as were the ENS script (contracts/script/Ens.s.sol), the VerdictText resolver and their tests.

The Verdict agent (scripts/agent.ts) asks Claude (claude-sonnet-5-5) for buy, sell or hold on each rule; its answer is validated and clamped in code (src/agent.ts) before any testnet swap, and the agent's code was drafted with the AI assistant like the rest.

The author directed the work and reviewed every change before it was merged.
