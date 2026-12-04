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

## Deployed

Sepolia: `0x2875138e705CEAfc4B1c94133c84575E01BA0080` (owner `0x7FC760C37Bf92B1784462B64582b4B722cD04878`).

## Demo on Sepolia: PASS swaps, FAIL is refused

`script/Demo.s.sol` uses the Hedera forward-test rule (topic `0.0.11720065`, msg #1, hash `2b56d5431ba524de7fb9545b116f43a13543819e46bbd93f0b6197a34b9e7846`).

Router addresses (checked on-chain: code present, `manager()` is the Sepolia PoolManager): PoolSwapTest `0x9B6b46e2c869aa39918Db7f52f5557FE577B6eEe`, PoolModifyLiquidityTest `0x0C478023803a644c94c4CE1C1e7b9A087e411B0A`.

```
export PRIVATE_KEY=<gate owner key>   # read by forge only
export GATE=0x2875138e705CEAfc4B1c94133c84575E01BA0080
export POOL_MANAGER=0xE03A1074c86CFeDd5C142C4F04F1a1536e203543
export SWAP_ROUTER=0x9B6b46e2c869aa39918Db7f52f5557FE577B6eEe
export LIQ_ROUTER=0x0C478023803a644c94c4CE1C1e7b9A087e411B0A
export FAIL_ADDR=<any address that is not the owner>

# 1. PASS: two test tokens, a pool gated by GATE, liquidity, setVerdict(owner, rule, true), one swap (about 2.4M gas)
forge script contracts/script/Demo.s.sol --root contracts --rpc-url https://ethereum-sepolia-rpc.publicnode.com --broadcast
# 2. FAIL: setVerdict(FAIL_ADDR, rule, false)
forge script contracts/script/Demo.s.sol --sig "markFail()" --root contracts --rpc-url https://ethereum-sepolia-rpc.publicnode.com --broadcast
```

Step 1 logs `token0`, `token1`, the pool id and the swap amounts. The gate reads the strategy from `tx.origin` (empty `hookData`), since at the PoolManager the caller is the router.

Live run on Sepolia (4 Dec 2026): token0 `0x9aa2Ee2f59272aA53c443d409c3f50deb3fa9FE5`, token1 `0xbEa8a06768271E2CBB43CCAfef98668EbF9Fe9Da`, PASS swap [`0x5bc6f27d…`](https://sepolia.etherscan.io/tx/0x5bc6f27deddca800d081cffc3a2e9f8be9a3907eadafd0d07b1b4a5432aefd44), FAIL wallet `0x000000000000000000000000000000000000fA11` marked in [`0xd9b6c8b0…`](https://sepolia.etherscan.io/tx/0xd9b6c8b06b990d579eaf3c28972b59c6b2f0377443859d0940cbc335371ec846).

### On-chain proof: PASS, refused, PASS (Sepolia, 4 Dec 2026)

Same demo pool, same wallet (the gate owner `0x7FC760C3…4878`), three swaps in this order:

1. PASS swap, allowed: [`0x5bc6f27d…`](https://sepolia.etherscan.io/tx/0x5bc6f27deddca800d081cffc3a2e9f8be9a3907eadafd0d07b1b4a5432aefd44). The wallet is PASS, the hook lets `beforeSwap` through and the swap settles. Status: Success.
2. FAIL swap, refused: [`0x26f42c8f…`](https://sepolia.etherscan.io/tx/0x26f42c8f11641b1642f73c47cb03fb3a7be1ac7e479e83cde7414a9f118e520e). The wallet was first marked FAIL in [`0xdf6f0549…`](https://sepolia.etherscan.io/tx/0xdf6f05494e13d925d2bf31ea939594238bbcd63fdd11370eb513dc9e0d7e910c). The hook reverts `NotPassed(0x7FC7…4878)` ([`VerdictGate.sol` L81](src/VerdictGate.sol#L81)), the PoolManager wraps it, and the tx is mined with status Fail.
3. PASS swap again, allowed: [`0xe4a65941…`](https://sepolia.etherscan.io/tx/0xe4a65941aeb7f7f35f3852733c3b3338f8da64218cc743c691ac54b03967b246). The wallet was marked PASS again in [`0x323ed832…`](https://sepolia.etherscan.io/tx/0x323ed8327bc3b8741e562bc9fec5e72224555ed31b81bd8bf28cdbe0c568d931) and the same swap goes through.

Etherscan may show only "Fail" for tx 2; the reason is the revert data `WrappedError(gate, 0x575e24b4, NotPassed(wallet), 0xa9e35b2f)`, which you can decode by replaying it (`cast run 0x26f42c8f11641b1642f73c47cb03fb3a7be1ac7e479e83cde7414a9f118e520e --quick --rpc-url <sepolia rpc>`). The owner's PASS is restored, so the Registry page's PASS wallet still passes.

To repeat it with your own key: `Demo.s.sol --sig "setMine(bool)" false`, then `Swap.s.sol`, then `setMine(true)` and `Swap.s.sol` again. `Swap.s.sol` has the demo pool's token addresses hard-coded. A refused swap needs forge to skip its simulation and a high gas limit, because forge will not broadcast a call that reverts in simulation:

```
forge script contracts/script/Swap.s.sol --root contracts --skip-simulation --gas-limit 10000000 --rpc-url https://ethereum-sepolia-rpc.publicnode.com --broadcast
```

A refusal can also be checked without sending anything, from any address that was never marked PASS. The pool key below is the live demo pool; for your own run, put the `token0`/`token1` from step 1 in it:

```
cast call --from $FAIL_ADDR 0x9B6b46e2c869aa39918Db7f52f5557FE577B6eEe \
  "swap((address,address,uint24,int24,address),(bool,int256,uint160),(bool,bool),bytes)" \
  "(0x9aa2Ee2f59272aA53c443d409c3f50deb3fa9FE5,0xbEa8a06768271E2CBB43CCAfef98668EbF9Fe9Da,3000,60,0x2875138e705CEAfc4B1c94133c84575E01BA0080)" \
  "(true,-1000000000000000,4295128740)" "(false,false)" 0x \
  --rpc-url https://ethereum-sepolia-rpc.publicnode.com
```

Expected:

```
Error: execution reverted: WrappedError(0x2875138e705CEAfc4B1c94133c84575E01BA0080, 0x575e24b4, 0x13e06ff2000000000000000000000000<FAIL_ADDR>, 0xa9e35b2f)
```

`0x575e24b4` is `beforeSwap`, `0x13e06ff2` is `NotPassed(address)` with the FAIL address, `0xa9e35b2f` is `HookCallFailed()`. Any address never marked PASS gets the same revert.

Fork test (runs the real Deploy + Demo scripts with anvil's test key, then the FAIL swap; skipped in plain `forge test`):

```
anvil --fork-url https://ethereum-sepolia-rpc.publicnode.com
forge test --root contracts --match-contract DemoFork --fork-url http://127.0.0.1:8545
```

## ENS name on Sepolia

`verdict.eth` (ENSv2 on Sepolia, owner `0x7FC760C37Bf92B1784462B64582b4B722cD04878`) points at `VerdictText` (`0x8A6Db9821002124B2BBF2624d7d717B581680338`), a minimal text resolver only the owner can write. Sepolia's PublicResolverV2 refuses ENSv2 names (it checks the v1 NameWrapper), hence our own. Records: `verdict.rule`, `verdict.result`, `verdict.hedera`, `verdict.gate`, `url`, `description`.

```
# 1. deploy the resolver + commit (logs the resolver address), then wait 60 s
forge script contracts/script/Ens.s.sol --root contracts --sig "commit()" --rpc-url https://ethereum-sepolia-rpc.publicnode.com --broadcast
# 2. register (paid in Sepolia MockUSDC, minted by the script) + write the records
forge script contracts/script/Ens.s.sol --root contracts --sig "register(address)" <resolver> --rpc-url https://ethereum-sepolia-rpc.publicnode.com --broadcast
# look it up by name through the ENS UniversalResolver
cast call 0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe "resolve(bytes,bytes)(bytes,address)" 0x07766572646963740365746800 $(cast calldata "text(bytes32,string)" $(cast namehash verdict.eth) verdict.rule) --rpc-url https://ethereum-sepolia-rpc.publicnode.com
```

Fork test of both steps: `forge test --root contracts --match-contract EnsFork --fork-url https://ethereum-sepolia-rpc.publicnode.com`.

Subnames (`agent.verdict.eth`, `r-<hash8>.verdict.eth`) need no contract of ours: they use the official ENSv2 Sepolia deployments (UserRegistry proxy as `verdict.eth`'s subregistry, PermissionedResolver proxies through `VerifiableFactory` `0xda70306c98e97ece36f997a21368e53298572991`). `scripts/ens-sync.ts` sends those calls; see the ENS section of the top-level README.

Fork test of that flow (subname under `verdict.eth` resolving through the UniversalResolver; an agent granted setter roles for `agent.decision` writes it and is refused on `description`): `forge test --root contracts --match-contract EnsSubnameFork --fork-url https://ethereum-sepolia-rpc.publicnode.com`.

## Deploy

```
export POOL_MANAGER=<address below>
export PRIVATE_KEY=<deployer key>   # read by forge only; this account becomes the owner
forge script contracts/script/Deploy.s.sol --root contracts --rpc-url <testnet RPC> --broadcast
```

The script mines a salt for the standard CREATE2 deployer (`0x4e59b44847b379578588920cA78FbF26c0B4956C`) and checks the deployed address. Then create a pool whose `hooks` field is the printed address.

Official v4 PoolManager addresses (source: https://docs.uniswap.org/contracts/v4/deployments; check the page again before deploying):

| Network | Chain id | PoolManager |
|---|---|---|
| Sepolia | 11155111 | `0xE03A1074c86CFeDd5C142C4F04F1a1536e203543` |
| Unichain Sepolia | 1301 | `0x00B036B58a818B1BC34d502D3fE730Db729e62AC` |
