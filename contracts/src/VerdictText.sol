// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// Minimal ENS text resolver: the owner writes text records, anyone reads them (ENSIP-5 `text`).
/// Used because Sepolia's PublicResolverV2 only authorises names known to the v1 NameWrapper, and ENSv2 names are not.
contract VerdictText {
    address public immutable owner;
    mapping(bytes32 => mapping(string => string)) private records;

    event TextChanged(bytes32 indexed node, string indexed indexedKey, string key, string value);

    error NotOwner();

    constructor(address owner_) {
        owner = owner_;
    }

    function setText(bytes32 node, string calldata key, string calldata value) external {
        if (msg.sender != owner) revert NotOwner();
        records[node][key] = value;
        emit TextChanged(node, key, key, value);
    }

    function text(bytes32 node, string calldata key) external view returns (string memory) {
        return records[node][key];
    }

    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == 0x01ffc9a7 || id == 0x59d1d43c; // ERC-165, text(bytes32,string)
    }
}
