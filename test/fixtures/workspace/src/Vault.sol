// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// Sample contract for trying Cantina Lens. It is deliberately flawed.
contract Vault {
    mapping(address => uint256) public balances;
    address public owner;
    uint256 public feeBps;

    constructor() {
        owner = msg.sender;
    }

    function deposit() external payable {
        balances[msg.sender] += msg.value;
    }

    function withdraw(uint256 amount) external {
        require(balances[msg.sender] >= amount, "insufficient");
        (bool ok, ) = msg.sender.call{value: amount}("");
        require(ok, "transfer failed");
        balances[msg.sender] -= amount;
    }

    function setFee(uint256 newFeeBps) external {
        feeBps = newFeeBps;
    }

    function sweep(address payable to) external {
        require(msg.sender == owner, "not owner");
        to.transfer(address(this).balance);
    }
}
