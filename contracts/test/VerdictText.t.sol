// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {VerdictText} from "../src/VerdictText.sol";

contract VerdictTextTest is Test {
    VerdictText r = new VerdictText(address(this));
    bytes32 constant NODE = keccak256("node");

    function test_ownerWritesAnyoneReads() public {
        r.setText(NODE, "verdict.rule", "0xabc");
        vm.prank(makeAddr("stranger"));
        assertEq(r.text(NODE, "verdict.rule"), "0xabc");
    }

    function test_nonOwnerCannotWrite() public {
        vm.prank(makeAddr("stranger"));
        vm.expectRevert(VerdictText.NotOwner.selector);
        r.setText(NODE, "verdict.rule", "0xbad");
    }

    function test_interfaces() public view {
        assertTrue(r.supportsInterface(0x59d1d43c));
        assertTrue(r.supportsInterface(0x01ffc9a7));
        assertFalse(r.supportsInterface(0x3b3b57de));
    }
}
