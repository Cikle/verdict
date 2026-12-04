// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {CustomRevert} from "@uniswap/v4-core/src/libraries/CustomRevert.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";
import {Deploy} from "../script/Deploy.s.sol";
import {Demo} from "../script/Demo.s.sol";
import {VerdictGate} from "../src/VerdictGate.sol";

// Runs the real Deploy + Demo scripts against a Sepolia fork. Skipped without one:
//   anvil --fork-url https://ethereum-sepolia-rpc.publicnode.com
//   forge test --root contracts --match-contract DemoFork --fork-url http://127.0.0.1:8545
contract DemoForkTest is Test {
    address constant POOL_MANAGER = 0xE03A1074c86CFeDd5C142C4F04F1a1536e203543;
    // checked on-chain: both have code and manager() == POOL_MANAGER
    address constant SWAP_ROUTER = 0x9B6b46e2c869aa39918Db7f52f5557FE577B6eEe;
    address constant LIQ_ROUTER = 0x0C478023803a644c94c4CE1C1e7b9A087e411B0A;
    address constant LIVE_GATE = 0x2875138e705CEAfc4B1c94133c84575E01BA0080;

    function test_demoPassSwapsFailReverts() public {
        vm.skip(block.chainid != 11155111);
        assertEq(LIVE_GATE.code.length > 0, true, "live gate missing");
        assertEq(address(VerdictGate(LIVE_GATE).poolManager()), POOL_MANAGER);

        // anvil's first default account, never the real key
        uint256 pk = vm.deriveKey("test test test test test test test test test test test junk", 0);
        address failer = makeAddr("failer");
        vm.setEnv("PRIVATE_KEY", vm.toString(bytes32(pk)));
        vm.setEnv("POOL_MANAGER", vm.toString(POOL_MANAGER));
        vm.setEnv("SWAP_ROUTER", vm.toString(SWAP_ROUTER));
        vm.setEnv("LIQ_ROUTER", vm.toString(LIQ_ROUTER));
        vm.setEnv("FAIL_ADDR", vm.toString(failer));

        VerdictGate gate = new Deploy().run(); // fork copy owned by the anvil key, same bytecode as the live one
        vm.setEnv("GATE", vm.toString(address(gate)));

        Demo demo = new Demo();
        PoolKey memory key = demo.run(); // PASS swap goes through or this reverts
        (bytes32 ruleHash, bool pass) = gate.verdictOf(vm.addr(pk));
        assertEq(ruleHash, demo.RULE_HASH());
        assertTrue(pass);

        demo.markFail();
        vm.expectRevert(
            abi.encodeWithSelector(
                CustomRevert.WrappedError.selector,
                address(gate),
                IHooks.beforeSwap.selector,
                abi.encodeWithSelector(VerdictGate.NotPassed.selector, failer),
                abi.encodeWithSelector(Hooks.HookCallFailed.selector)
            )
        );
        vm.prank(failer, failer);
        PoolSwapTest(SWAP_ROUTER).swap(
            key,
            SwapParams({zeroForOne: true, amountSpecified: -1e15, sqrtPriceLimitX96: TickMath.MIN_SQRT_PRICE + 1}),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            ""
        );
    }
}
