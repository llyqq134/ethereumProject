import assert from "node:assert/strict";
import { artifacts, network } from "hardhat";
import { Web3 } from "web3";

export async function setupDAO(t) {
    const connection = await network.create();
    t.after(() => connection.close());

    const web3 = new Web3(connection.provider);
    const accounts = await web3.eth.getAccounts();
    const founders = accounts.slice(0, 3);
    const { abi, bytecode } = await artifacts.readArtifact("DAO");

    async function deploy(addresses = founders) {
        const contract = new web3.eth.Contract(abi);
        return contract.deploy({
            data: bytecode,
            arguments: [addresses]
        }).send({ from: accounts[0], gas: 6_000_000 });
    }

    return { web3, accounts, founders, deploy };
}

export async function expectRevert(action, reason) {
    await assert.rejects(action, (error) => {
        const message = error.cause?.message ?? error.message;
        assert.ok(message.includes("reverted with reason string '" + reason + "'"), message);
        return true;
    });
}

export async function setupDeployedDAO(t) {
    const { web3, accounts, founders, deploy } = await setupDAO(t);
    const dao = await deploy();
    const [alice, bob, carol] = founders;
    const [dave, eve] = accounts.slice(3, 5);
    const m = dao.methods;

    function create({
        from = alice,
        description = "Принять предложение?",
        choices = ["Да", "Нет"],
        duration = 3600
    } = {}) {
        return m.createProposal(description, choices, duration).send({ from, gas: 1_000_000 });
    }

    const vote = (id, from, option) => m.vote(id, option).send({ from, gas: 300_000 });

    async function request(from, to, amount) {
        const receipt = await m.requestVoteTransfer(to, amount).send({ from, gas: 1_000_000 });
        return receipt.events.VoteTransferRequested.returnValues.transferId;
    }

    const approve = (id, from) => m.approveVoteTransfer(id).send({ from, gas: 300_000 });
    const execute = (id, from) => m.executeVoteTransfer(id).send({ from, gas: 1_000_000 });
    const cancel = (id, from) => m.cancelVoteTransfer(id).send({ from, gas: 300_000 });
    const transferInfo = (id) => m.getVoteTransfer(id).call();
    const power = (address) => m.getVotingPower(address).call();

    async function transfer(from, to, amount, approver) {
        const id = await request(from, to, amount);
        await approve(id, approver);
        await execute(id, approver);
        return id;
    }

    return {
        web3, dao, m, alice, bob, carol, dave, eve,
        create, vote, request, approve, execute, cancel, transferInfo, power, transfer
    };
}
