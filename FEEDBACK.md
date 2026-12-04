# Uniswap developer feedback

From building VerdictGate, a Uniswap v4 `beforeSwap` hook, during ETHGlobal Agentic Markets (Dec 2026). The hook lets a wallet swap through a pool only if its trading strategy has a PASS verdict. Code: `contracts/src/VerdictGate.sol`, deployed on Sepolia at `0x2875138e705CEAfc4B1c94133c84575E01BA0080`.

## What worked well

- **Hooks fit the problem.** A single `beforeSwap` permission was all we needed. Reverting there blocks the swap with no extra plumbing.
- **`Deployers` test base.** It gave us a PoolManager, test tokens, routers and liquidity in a few lines, so most of the hook tests were short.
- **`HookMiner`.** Mining an address with the right permission flags worked first time, from both the test and the deploy script.
- **Revert wrapping.** `WrappedError` shows the hook address, selector and our own `NotPassed(strategy)` reason, so a failed swap is easy to explain in a demo.

## What was hard

1. **Who is swapping?** The hook only gets `sender`, which is the router, not the wallet or agent behind it. For a per-wallet gate we had to pass the strategy in `hookData` and accept it only if it equals `tx.origin` or `sender`. That works for wallets, but not for a strategy contract behind a shared router, or for ERC-4337 accounts, where the bundler is `tx.origin`. A documented pattern (or a router that forwards a verified `msgSender` to hooks) would help every access-control hook.
2. **Testnet router addresses.** The Sepolia `PoolSwapTest` and `PoolModifyLiquidityTest` addresses we first took from the deployments page did not match the routers we found on-chain pointing at the Sepolia PoolManager (we used `0x9B6b46e2…6eEe` and `0x0C478023…1B0A` after checking `manager()`). One canonical, dated table of testnet routers per chain would have saved about an hour.
3. **Dependency setup.** v4-periphery brings v4-core and solmate as nested submodules. Pinning everything for reproducible CI took some trial and error. A short "add v4 to an existing Foundry repo" page with a known-good commit pair would help.
4. **Showing a refused swap.** Gas estimation fails on a swap the hook will refuse, so `forge script` and wallets won't send it. To get a failed tx on Etherscan we had to send it with a fixed gas limit (`scripts/gate-write.ts`, `swapDemo`), and the `NotPassed` reason inside `WrappedError` had to be decoded by hand from an `eth_call`. A small decoder in the docs or tooling would help hook demos.

## Ideas

- A `beforeSwap` example in the docs for allowlist / reputation gating, with the `tx.origin` trade-offs spelled out.
- Testnet faucets or a public demo pool per chain with known liquidity, so hooks can be shown against real routers quickly.
