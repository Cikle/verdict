# VerdictGate: a Uniswap v4 hook

A v4 hook that only lets a strategy swap if its Verdict result is PASS (issue #8).

- `src/VerdictGate.sol`: the hook. Only the `beforeSwap` permission; the hook address must carry exactly that flag (mined with `HookMiner`).
- `setVerdict(strategy, ruleHash, pass)`: owner only (the owner is the Verdict attester). Emits `VerdictSet`.
- `verdictOf(strategy)` returns `(ruleHash, pass)`.
- `beforeSwap` reverts `NotPassed(strategy)` unless the strategy has `pass == true`. The PoolManager wraps that revert in `WrappedError`.

## How the hook knows who is swapping

The PoolManager tells the hook only `sender`, which is the router contract, not the person or bot behind it. So:

1. The swap passes `hookData = abi.encode(strategy)`. Empty `hookData` means "the strategy is `tx.origin`".
2. The claimed strategy must be `tx.origin` (a wallet swapping through any router) or `sender` (a strategy contract that calls the PoolManager itself). Otherwise the swap reverts, so a different wallet cannot borrow someone else's PASS.

Trust limits:

- A strategy contract that swaps through a shared router is not supported: it is neither `tx.origin` nor `sender`.
- Relayed or smart-account (ERC-4337) transactions have the bundler as `tx.origin`, so they fail unless the bundler itself passed.
- Any contract that runs inside a transaction a PASS wallet signs can swap in the pool, because `tx.origin` is still that wallet. A PASS wallet should only call contracts it trusts.
- The owner is fully trusted to set results honestly; there is no on-chain proof of the backtest.
- Only pools created with this hook are gated. The same tokens can still trade in other pools.

## Test

```
forge test --root contracts
```

Covers: PASS strategy swaps; FAIL and unknown addresses revert; claiming someone else's PASS reverts; only the owner can set a verdict; flipping PASS to FAIL blocks the next swap; only the PoolManager can call `beforeSwap`; the deploy script mines a valid address.

Dependencies are git submodules pinned in `foundry.lock`: v4-periphery `c6e4754` (brings v4-core `59d3ecf` and its solmate), forge-std v1.17.0. Clone with `git submodule update --init --recursive`.

## Deploy (not done yet: needs a funded testnet wallet)

```
export POOL_MANAGER=<address below>
export PRIVATE_KEY=<deployer key>   # read by forge only; this account becomes the owner
forge script script/Deploy.s.sol --root contracts --rpc-url <testnet RPC> --broadcast
```

The script mines a salt for the standard CREATE2 deployer (`0x4e59b44847b379578588920cA78FbF26c0B4956C`) and checks the deployed address. Then create a pool whose `hooks` field is the printed address.

Official v4 PoolManager addresses (source: https://docs.uniswap.org/contracts/v4/deployments; check the page again before deploying):

| Network | Chain id | PoolManager |
|---|---|---|
| Sepolia | 11155111 | `0xE03A1074c86CFeDd5C142C4F04F1a1536e203543` |
| Unichain Sepolia | 1301 | `0x00B036B58a818B1BC34d502D3fE730Db729e62AC` |
