// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {Deploy} from "../script/Deploy.s.sol";
import {VerdictGate} from "../src/VerdictGate.sol";

// dry run of the deploy script inside the forge EVM (no network)
contract DeployTest is Test {
    function test_deployScriptMinesBeforeSwapAddress() public {
        (, uint256 pk) = makeAddrAndKey("deployer");
        vm.setEnv("POOL_MANAGER", "0x000000000004444c5dc75cB358380D2e3dE08A90");
        vm.setEnv("PRIVATE_KEY", vm.toString(bytes32(pk)));

        VerdictGate gate = new Deploy().run();

        assertEq(uint160(address(gate)) & Hooks.ALL_HOOK_MASK, Hooks.BEFORE_SWAP_FLAG);
        assertEq(gate.owner(), vm.addr(pk));
        assertEq(address(gate.poolManager()), 0x000000000004444c5dc75cB358380D2e3dE08A90);
    }
}
