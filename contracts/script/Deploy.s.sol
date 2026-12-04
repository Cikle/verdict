// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console} from "forge-std/Script.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {HookMiner} from "v4-periphery/test/shared/HookMiner.sol";
import {VerdictGate} from "../src/VerdictGate.sol";

/// Env: POOL_MANAGER (address), PRIVATE_KEY (read by forge only, never printed).
/// The deployer key becomes the owner (the Verdict attester).
contract Deploy is Script {
    // forge script deploys `new X{salt: s}` through the standard CREATE2 deployer proxy
    address constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;

    function run() external returns (VerdictGate gate) {
        IPoolManager manager = IPoolManager(vm.envAddress("POOL_MANAGER"));
        uint256 pk = vm.envUint("PRIVATE_KEY");
        address owner = vm.addr(pk);

        bytes memory args = abi.encode(manager, owner);
        (address want, bytes32 salt) =
            HookMiner.find(CREATE2_DEPLOYER, uint160(Hooks.BEFORE_SWAP_FLAG), type(VerdictGate).creationCode, args);

        vm.startBroadcast(pk);
        gate = new VerdictGate{salt: salt}(manager, owner);
        vm.stopBroadcast();

        require(address(gate) == want, "hook address mismatch");
        console.log("VerdictGate", address(gate));
        console.log("owner", owner);
    }
}
