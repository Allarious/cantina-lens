// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// Sample contract for trying Cantina Lens.
contract Oracle {
    uint256 public price;
    uint256 public updatedAt;

    function push(uint256 newPrice) external {
        price = newPrice;
        updatedAt = block.timestamp;
    }

    function read() external view returns (uint256) {
        return price;
    }
}
