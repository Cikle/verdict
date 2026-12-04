// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Deployers} from "@uniswap/v4-core/test/utils/Deployers.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {CustomRevert} from "@uniswap/v4-core/src/libraries/CustomRevert.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {HookMiner} from "v4-periphery/test/shared/HookMiner.sol";
import {VerdictGate} from "../src/VerdictGate.sol";

contract VerdictGateTest is Test, Deployers {
    VerdictGate gate;
    address passer = makeAddr("passer");
    address failer = makeAddr("failer");
    address stranger = makeAddr("stranger");
    bytes32 constant RULE = keccak256("rule-v1");

    event VerdictSet(address indexed strategy, bytes32 indexed ruleHash, bool pass);

    function setUp() public {
        deployFreshManagerAndRouters();
        deployMintAndApprove2Currencies();

        bytes memory args = abi.encode(manager, address(this));
        (address want, bytes32 salt) =
            HookMiner.find(address(this), uint160(Hooks.BEFORE_SWAP_FLAG), type(VerdictGate).creationCode, args);
        gate = new VerdictGate{salt: salt}(manager, address(this));
        assertEq(address(gate), want);

        (key,) = initPoolAndAddLiquidity(currency0, currency1, IHooks(address(gate)), 3000, SQRT_PRICE_1_1);

        gate.setVerdict(passer, RULE, true);
        gate.setVerdict(failer, RULE, false);
        address[3] memory users = [passer, failer, stranger];
        for (uint256 i; i < users.length; i++) fund(users[i]);
    }

    function fund(address user) internal {
        MockERC20(Currency.unwrap(currency0)).transfer(user, 1e18);
        MockERC20(Currency.unwrap(currency1)).transfer(user, 1e18);
        vm.startPrank(user);
        MockERC20(Currency.unwrap(currency0)).approve(address(swapRouter), type(uint256).max);
        MockERC20(Currency.unwrap(currency1)).approve(address(swapRouter), type(uint256).max);
        vm.stopPrank();
    }

    // swap as `user` (msg.sender and tx.origin) through the shared test router
    function swapAs(address user, bytes memory hookData) internal {
        vm.startPrank(user, user);
        swap(key, true, -1e15, hookData);
        vm.stopPrank();
    }

    function expectBlocked(address strategy) internal {
        vm.expectRevert(
            abi.encodeWithSelector(
                CustomRevert.WrappedError.selector,
                address(gate),
                IHooks.beforeSwap.selector,
                abi.encodeWithSelector(VerdictGate.NotPassed.selector, strategy),
                abi.encodeWithSelector(Hooks.HookCallFailed.selector)
            )
        );
    }

    function test_passStrategySwaps() public {
        uint256 before = MockERC20(Currency.unwrap(currency0)).balanceOf(passer);
        swapAs(passer, abi.encode(passer));
        assertEq(MockERC20(Currency.unwrap(currency0)).balanceOf(passer), before - 1e15);
    }

    function test_passStrategySwapsWithEmptyHookData() public {
        swapAs(passer, "");
    }

    function test_failStrategyReverts() public {
        expectBlocked(failer);
        swapAs(failer, abi.encode(failer));
    }

    function test_unknownAddressReverts() public {
        expectBlocked(stranger);
        swapAs(stranger, abi.encode(stranger));
    }

    function test_cannotClaimSomeoneElsesPass() public {
        expectBlocked(passer);
        swapAs(stranger, abi.encode(passer));
    }

    function test_onlyOwnerCanSetVerdict() public {
        vm.prank(stranger);
        vm.expectRevert(VerdictGate.NotOwner.selector);
        gate.setVerdict(stranger, RULE, true);
        (, bool pass) = gate.verdictOf(stranger);
        assertFalse(pass);
    }

    function test_setVerdictStoresAndEmits() public {
        vm.expectEmit(address(gate));
        emit VerdictSet(stranger, RULE, true);
        gate.setVerdict(stranger, RULE, true);
        (bytes32 ruleHash, bool pass) = gate.verdictOf(stranger);
        assertEq(ruleHash, RULE);
        assertTrue(pass);
    }

    function test_flipPassToFailBlocksNextSwap() public {
        swapAs(passer, abi.encode(passer));
        gate.setVerdict(passer, RULE, false);
        expectBlocked(passer);
        swapAs(passer, abi.encode(passer));
    }

    function test_onlyPoolManagerCallsBeforeSwap() public {
        vm.expectRevert(VerdictGate.NotPoolManager.selector);
        gate.beforeSwap(passer, key, SWAP_PARAMS, "");
    }
}
