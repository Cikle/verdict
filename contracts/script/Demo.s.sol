// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console} from "forge-std/Script.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {ModifyLiquidityParams, SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";
import {PoolModifyLiquidityTest} from "@uniswap/v4-core/src/test/PoolModifyLiquidityTest.sol";
import {VerdictGate} from "../src/VerdictGate.sol";

/// Demo of the gate on a real testnet.
/// run():      two test tokens, a pool gated by GATE, liquidity, PASS for the deployer, one swap that goes through.
/// markFail(): owner marks FAIL_ADDR as FAIL for the same rule (its swap is then shown reverting with `cast call`).
/// Env: PRIVATE_KEY (gate owner, read by forge only), GATE, POOL_MANAGER, SWAP_ROUTER, LIQ_ROUTER; markFail also FAIL_ADDR.
contract Demo is Script {
    // Hedera forward-test rule, topic 0.0.11720065 msg #1 (public/registry.json)
    bytes32 public constant RULE_HASH = 0x2b56d5431ba524de7fb9545b116f43a13543819e46bbd93f0b6197a34b9e7846;
    // default for setMine when GATE is not set
    address constant SEPOLIA_GATE = 0x2875138e705CEAfc4B1c94133c84575E01BA0080;
    uint160 constant SQRT_PRICE_1_1 = 79228162514264337593543950336;

    function run() external returns (PoolKey memory key) {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        address me = vm.addr(pk);
        VerdictGate gate = VerdictGate(vm.envAddress("GATE"));
        IPoolManager manager = IPoolManager(vm.envAddress("POOL_MANAGER"));
        PoolSwapTest swapRouter = PoolSwapTest(vm.envAddress("SWAP_ROUTER"));
        PoolModifyLiquidityTest liqRouter = PoolModifyLiquidityTest(vm.envAddress("LIQ_ROUTER"));

        vm.startBroadcast(pk);
        MockERC20 a = new MockERC20("Verdict Demo A", "VDA", 18);
        MockERC20 b = new MockERC20("Verdict Demo B", "VDB", 18);
        (MockERC20 t0, MockERC20 t1) = address(a) < address(b) ? (a, b) : (b, a);
        t0.mint(me, 1000e18);
        t1.mint(me, 1000e18);
        t0.approve(address(liqRouter), type(uint256).max);
        t1.approve(address(liqRouter), type(uint256).max);
        t0.approve(address(swapRouter), type(uint256).max);
        t1.approve(address(swapRouter), type(uint256).max);

        key = PoolKey({
            currency0: Currency.wrap(address(t0)),
            currency1: Currency.wrap(address(t1)),
            fee: 3000,
            tickSpacing: 60,
            hooks: IHooks(address(gate))
        });
        manager.initialize(key, SQRT_PRICE_1_1);
        liqRouter.modifyLiquidity(key, ModifyLiquidityParams(-120, 120, 1e18, 0), "");
        gate.setVerdict(me, RULE_HASH, true);
        // empty hookData: the gate checks tx.origin (this EOA); msg.sender at the PoolManager is the router
        BalanceDelta d = swapRouter.swap(
            key,
            SwapParams({zeroForOne: true, amountSpecified: -1e15, sqrtPriceLimitX96: TickMath.MIN_SQRT_PRICE + 1}),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            ""
        );
        vm.stopBroadcast();

        console.log("token0", address(t0));
        console.log("token1", address(t1));
        console.log("poolId");
        console.logBytes32(PoolId.unwrap(key.toId()));
        console.log("PASS strategy", me);
        console.log("swap amount0 (paid, negative)");
        console.logInt(d.amount0());
        console.log("swap amount1 (received)");
        console.logInt(d.amount1());
    }

    /// setMine(bool): the owner marks its own wallet PASS (true) or FAIL (false) for RULE_HASH.
    function setMine(bool pass) external {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        vm.startBroadcast(pk);
        VerdictGate(vm.envOr("GATE", SEPOLIA_GATE)).setVerdict(vm.addr(pk), RULE_HASH, pass);
        vm.stopBroadcast();
    }

    function markFail() external {
        address failer = vm.envAddress("FAIL_ADDR");
        vm.startBroadcast(vm.envUint("PRIVATE_KEY"));
        VerdictGate(vm.envAddress("GATE")).setVerdict(failer, RULE_HASH, false);
        vm.stopBroadcast();
        console.log("FAIL strategy", failer);
    }
}
