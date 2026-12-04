// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {BeforeSwapDelta, BeforeSwapDeltaLibrary} from "@uniswap/v4-core/src/types/BeforeSwapDelta.sol";

/// @title VerdictGate
/// @notice Uniswap v4 hook (beforeSwap only) that lets a strategy swap only if its Verdict result is PASS.
/// @dev Strategy identity: `hookData` = abi.encode(strategy). Empty hookData means "the strategy is tx.origin".
///      The claimed strategy must equal tx.origin (an EOA swapping through any router) or `sender`
///      (a strategy contract calling the PoolManager itself). Anything else reverts NotPassed(strategy).
///      Trust limits: a contract strategy that swaps through a shared router is not supported (it is
///      neither tx.origin nor sender); any contract called inside a PASS wallet's transaction can swap
///      as that wallet (same tx.origin); relayed or smart-account transactions see the bundler as tx.origin;
///      the owner (the Verdict attester) is fully trusted to set results honestly.
///      Only pools created with this hook are gated; the same tokens can still trade in other pools.
contract VerdictGate {
    struct Result {
        bytes32 ruleHash;
        bool pass;
    }

    IPoolManager public immutable poolManager;
    address public immutable owner;
    mapping(address => Result) internal results;

    event VerdictSet(address indexed strategy, bytes32 indexed ruleHash, bool pass);

    error NotPassed(address strategy);
    error NotOwner();
    error NotPoolManager();

    constructor(IPoolManager _poolManager, address _owner) {
        poolManager = _poolManager;
        owner = _owner;
        // reverts unless the deployed address carries exactly the beforeSwap flag
        Hooks.validateHookPermissions(
            IHooks(address(this)),
            Hooks.Permissions({
                beforeInitialize: false,
                afterInitialize: false,
                beforeAddLiquidity: false,
                afterAddLiquidity: false,
                beforeRemoveLiquidity: false,
                afterRemoveLiquidity: false,
                beforeSwap: true,
                afterSwap: false,
                beforeDonate: false,
                afterDonate: false,
                beforeSwapReturnDelta: false,
                afterSwapReturnDelta: false,
                afterAddLiquidityReturnDelta: false,
                afterRemoveLiquidityReturnDelta: false
            })
        );
    }

    /// @notice Record the Verdict result for a strategy. Only the owner (the Verdict attester).
    function setVerdict(address strategy, bytes32 ruleHash, bool pass) external {
        if (msg.sender != owner) revert NotOwner();
        results[strategy] = Result(ruleHash, pass);
        emit VerdictSet(strategy, ruleHash, pass);
    }

    function verdictOf(address strategy) external view returns (bytes32 ruleHash, bool pass) {
        Result memory r = results[strategy];
        return (r.ruleHash, r.pass);
    }

    function beforeSwap(address sender, PoolKey calldata, SwapParams calldata, bytes calldata hookData)
        external
        view
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        address strategy = hookData.length == 0 ? tx.origin : abi.decode(hookData, (address));
        if ((strategy != tx.origin && strategy != sender) || !results[strategy].pass) revert NotPassed(strategy);
        return (IHooks.beforeSwap.selector, BeforeSwapDeltaLibrary.ZERO_DELTA, 0);
    }
}
