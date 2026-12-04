// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console} from "forge-std/Script.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";

/// One swap in the live demo pool, sent as a plain call so a refusal is broadcast and mined as a failed tx.
/// Run with `--skip-simulation --gas-limit 10000000` (see contracts/README.md): the simulated call reverts, so forge would size the tx too small to be mined.
/// Env: PRIVATE_KEY (the swapping wallet, read by forge only).
contract Swap is Script {
    address constant GATE = 0x2875138e705CEAfc4B1c94133c84575E01BA0080;
    address constant SWAP_ROUTER = 0x9B6b46e2c869aa39918Db7f52f5557FE577B6eEe;
    address constant TOKEN0 = 0x9aa2Ee2f59272aA53c443d409c3f50deb3fa9FE5;
    address constant TOKEN1 = 0xbEa8a06768271E2CBB43CCAfef98668EbF9Fe9Da;

    function run() external {
        PoolKey memory key = PoolKey(Currency.wrap(TOKEN0), Currency.wrap(TOKEN1), 3000, 60, IHooks(GATE));
        bytes memory data = abi.encodeCall(
            PoolSwapTest.swap,
            (
                key,
                SwapParams({zeroForOne: true, amountSpecified: -1e15, sqrtPriceLimitX96: TickMath.MIN_SQRT_PRICE + 1}),
                PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
                ""
            )
        );
        vm.startBroadcast(vm.envUint("PRIVATE_KEY"));
        (bool ok,) = SWAP_ROUTER.call{gas: 500000}(data);
        vm.stopBroadcast();
        console.log(ok ? "swap went through in simulation" : "swap refused in simulation");
    }
}
