// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";

// The subname flow of scripts/ens-sync.ts on a Sepolia fork, with the official ENSv2 contracts
// (docs.ens.domains/learn/deployments; contracts-v2 UserRegistry / PermissionedResolver). Skipped without a fork:
//   forge test --root contracts --match-contract EnsSubnameFork --fork-url https://ethereum-sepolia-rpc.publicnode.com
// Checks: a subname under verdict.eth resolves through the UniversalResolver, and an agent key granted setter roles
// for one record key can write that key only.

struct Grant {
    address account;
    uint256 roles;
}

interface IFactory {
    function predictProxyAddress(address deployer, uint256 salt) external view returns (address);
    function deployProxy(address impl, uint256 salt, bytes calldata init) external returns (address);
}

interface IEthRegistry {
    function getSubregistry(string calldata label) external view returns (address);
    function setSubregistry(uint256 anyId, address registry) external;
    function getExpiry(uint256 anyId) external view returns (uint64);
}

interface IUserRegistry {
    function initialize(Grant[] calldata grants) external;
    function register(string calldata label, address owner, address registry, address resolver, uint256 roles, uint64 expiry)
        external
        returns (uint256);
}

interface IPermissionedResolver {
    function initialize(Grant[] calldata grants, bytes[] calldata calls) external;
    function setText(bytes calldata name, string calldata key, string calldata value) external;
    function grantSetterRoles(bytes calldata setterCall, address account) external;
}

interface IUniversalResolver {
    function resolve(bytes calldata name, bytes calldata data) external view returns (bytes memory, address);
}

contract EnsSubnameForkTest is Test {
    IEthRegistry constant ETH_REGISTRY = IEthRegistry(0xD4eBcbBdF463C9c45784603Db0dDD499BC44A8B4);
    IFactory constant FACTORY = IFactory(0xDa70306C98E97eCe36F997a21368e53298572991);
    address constant USER_REGISTRY_IMPL = 0x9BD8a88719068D09ecee662f36C0E3856708366a;
    address constant RESOLVER_IMPL = 0x115eb53F0c60696633855F90b138178Fb40b2b2C;
    IUniversalResolver constant UR = IUniversalResolver(0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe);

    // Role bits as in scripts/ens-write.ts (admin role = role << 128).
    uint256 constant REG_ROLES = (1 | (1 << 12) | (1 << 16) | (1 << 20) | (1 << 24) | (1 << 124)) * (1 + (1 << 128));
    uint256 constant RES_ROLES = (1 | (1 << 4) | (1 << 24) | (1 << 124)) * (1 + (1 << 128));
    uint256 constant TOKEN_ROLES = ((1 << 20) | (1 << 24)) * (1 + (1 << 128));

    function dns(string memory label) internal pure returns (bytes memory) {
        return bytes.concat(bytes1(uint8(bytes(label).length)), bytes(label), hex"07", "verdict", hex"03", "eth", hex"00");
    }

    function proxy(address owner, address impl, string memory tag, bytes memory init) internal returns (address a) {
        uint256 salt = uint256(keccak256(bytes(tag)));
        a = FACTORY.predictProxyAddress(owner, salt);
        if (a.code.length == 0) {
            vm.prank(owner);
            FACTORY.deployProxy(impl, salt, init);
        }
    }

    function text(string memory label, string memory key) internal view returns (string memory) {
        bytes32 node = vm.ensNamehash(string.concat(label, ".verdict.eth"));
        (bytes memory ret,) = UR.resolve(dns(label), abi.encodeWithSignature("text(bytes32,string)", node, key));
        return abi.decode(ret, (string));
    }

    function test_subnameResolvesAndAgentWritesOnlyItsKeys() public {
        vm.skip(block.chainid != 11155111);
        address owner = vm.envOr("DEPLOYER_ADDRESS", 0x7FC760C37Bf92B1784462B64582b4B722cD04878); // verdict.eth owner
        address agent = makeAddr("agent");
        uint256 parentId = uint256(keccak256("verdict"));

        Grant[] memory g = new Grant[](1);
        g[0] = Grant(owner, REG_ROLES);
        address sub = ETH_REGISTRY.getSubregistry("verdict");
        if (sub == address(0)) {
            sub = proxy(owner, USER_REGISTRY_IMPL, "verdict.eth subregistry v1", abi.encodeCall(IUserRegistry.initialize, (g)));
            vm.prank(owner);
            ETH_REGISTRY.setSubregistry(parentId, sub);
        }
        g[0] = Grant(owner, RES_ROLES);
        address res = proxy(owner, RESOLVER_IMPL, "verdict fork test resolver", abi.encodeCall(IPermissionedResolver.initialize, (g, new bytes[](0))));

        string memory label = "fork-test-agent";
        bytes memory name = dns(label);
        vm.startPrank(owner);
        IUserRegistry(sub).register(label, owner, address(0), res, TOKEN_ROLES, ETH_REGISTRY.getExpiry(parentId));
        IPermissionedResolver(res).setText(name, "description", "set by the owner");
        IPermissionedResolver(res).grantSetterRoles(abi.encodeCall(IPermissionedResolver.setText, (name, "agent.decision", "")), agent);
        vm.stopPrank();

        assertEq(text(label, "description"), "set by the owner", "subname resolves via the UniversalResolver");

        vm.startPrank(agent);
        IPermissionedResolver(res).setText(name, "agent.decision", "hold r-2b56d543");
        vm.expectRevert();
        IPermissionedResolver(res).setText(name, "description", "agent overwrite");
        vm.stopPrank();

        assertEq(text(label, "agent.decision"), "hold r-2b56d543");
        assertEq(text(label, "description"), "set by the owner");
    }
}
