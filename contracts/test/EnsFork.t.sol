// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Ens, ITextResolver} from "../script/Ens.s.sol";

// Runs the real Ens script (commit, wait, register + records) against a Sepolia fork. Skipped without one:
//   forge test --root contracts --match-contract EnsFork --fork-url https://ethereum-sepolia-rpc.publicnode.com
contract EnsForkTest is Test {
    function test_registerAndRecords() public {
        vm.skip(block.chainid != 11155111);
        // fresh test key: anvil's default account has code on Sepolia, so it cannot receive the ERC1155 name
        uint256 pk = uint256(keccak256("verdict ens fork test"));
        vm.setEnv("PRIVATE_KEY", vm.toString(bytes32(pk)));
        Ens s = new Ens();
        assertEq(s.NODE(), vm.ensNamehash("verdict.eth"));
        address resolver = s.commit();
        vm.warp(block.timestamp + 61);
        s.register(resolver);
        ITextResolver r = ITextResolver(resolver);
        assertEq(r.text(s.NODE(), "verdict.rule"), "0x2b56d5431ba524de7fb9545b116f43a13543819e46bbd93f0b6197a34b9e7846");
        assertEq(r.text(s.NODE(), "url"), "https://verdict-84k.pages.dev/#/v/2b56d5431ba524de7fb9545b116f43a13543819e46bbd93f0b6197a34b9e7846");
    }
}
