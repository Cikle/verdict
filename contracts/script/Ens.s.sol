// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console} from "forge-std/Script.sol";
import {VerdictText} from "../src/VerdictText.sol";

// ENSv2 on Sepolia (docs.ens.domains/learn/deployments). Only the calls this script uses.
interface IETHRegistrar {
    function isAvailable(string calldata label) external view returns (bool);
    function makeCommitment(string calldata label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, bytes32 referrer)
        external pure returns (bytes32);
    function commit(bytes32 commitment) external;
    function register(string calldata label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, address paymentToken, bytes32 referrer)
        external returns (uint256);
}

interface IMockERC20 {
    function mint(address to, uint256 amount) external;
    function approve(address spender, uint256 amount) external returns (bool);
}

interface ITextResolver {
    function setText(bytes32 node, string calldata key, string calldata value) external;
    function text(bytes32 node, string calldata key) external view returns (string memory);
}

/// Puts the forward-test rule's Verdict on an ENS name: verdict.eth on Sepolia, text records on our own VerdictText resolver.
/// commit(): step 1, deploys the resolver and commits; logs its address. Wait >= 60 s (MIN_COMMITMENT_AGE).
/// register(address resolver): step 2, registers the name pointing at that resolver, then writes the records.
/// Env: PRIVATE_KEY (read by forge only).
contract Ens is Script {
    IETHRegistrar public constant REGISTRAR = IETHRegistrar(0xf633e7FC17e2bbE0D0965D18ec1821dcB754a3d3);
    // MockUSDC (6 decimals, public mint), an accepted payment token of the registrar's price oracle
    IMockERC20 public constant USDC = IMockERC20(0x240b0316Df57887DBBE58b586508b19e633a14aa);
    string public constant LABEL = "verdict";
    uint64 public constant DURATION = 365 days;
    // keccak256(abi.encodePacked(namehash("eth"), keccak256("verdict")))
    bytes32 public constant NODE = keccak256(abi.encodePacked(
        bytes32(0x93cdeb708b7545dc668eb9280176169d1c33cfd8ed6f04690a0bcc88a93fc4ae), keccak256(bytes(LABEL))
    ));

    function secret(address owner) public pure returns (bytes32) {
        // shortcut: secret is derivable from public data, so a watcher could front-run the reveal; fine on testnet, use a random secret on mainnet
        return keccak256(abi.encode(owner, LABEL, "verdict-ens-v1"));
    }

    function commit() external returns (address resolver) {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        address me = vm.addr(pk);
        require(REGISTRAR.isAvailable(LABEL), "verdict.eth is taken");
        vm.startBroadcast(pk);
        resolver = address(new VerdictText(me));
        REGISTRAR.commit(REGISTRAR.makeCommitment(LABEL, me, secret(me), address(0), resolver, DURATION, bytes32(0)));
        vm.stopBroadcast();
        console.log("resolver", resolver);
        console.log("committed; run register(address) with the resolver after 60 s");
    }

    function register(address resolver) external {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        address me = vm.addr(pk);
        vm.startBroadcast(pk);
        USDC.mint(me, 1e15); // test token, oversized so the premium can never block it
        USDC.approve(address(REGISTRAR), type(uint256).max);
        REGISTRAR.register(LABEL, me, secret(me), address(0), resolver, DURATION, address(USDC), bytes32(0));
        setRecords(ITextResolver(resolver));
        vm.stopBroadcast();
        console.log("verdict.eth owner", me);
    }

    function setRecords(ITextResolver r) internal {
        r.setText(NODE, "verdict.rule", "0x2b56d5431ba524de7fb9545b116f43a13543819e46bbd93f0b6197a34b9e7846");
        r.setText(NODE, "verdict.result", "open: forward test 2026-12-04 to 2027-01-04");
        r.setText(NODE, "verdict.hedera", "topic 0.0.11720065 seq 1");
        r.setText(NODE, "verdict.gate", "sepolia:0x2875138e705CEAfc4B1c94133c84575E01BA0080");
        r.setText(NODE, "url", "https://verdict-84k.pages.dev/#/v/2b56d5431ba524de7fb9545b116f43a13543819e46bbd93f0b6197a34b9e7846");
        r.setText(NODE, "description", "Verdict: does this trading rule beat random twins? Rule hash, result and on-chain gate.");
    }
}
