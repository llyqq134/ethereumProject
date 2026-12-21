import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { setupDAO } from "./helpers.js";

async function setupDeadline(t) {
    const { web3, founders, deploy } = await setupDAO(t);
    const dao = await deploy();
    const [alice, bob, carol] = founders;
    const duration = 3600;

    const receipt = await dao.methods.createProposal(
        "Принять предложение?", ["Да", "Нет"], duration
    ).send({ from: alice, gas: 1_000_000 });

    // Считаем ожидаемый срок по блоку создания, независимо от значения в DAO.
    const block = await web3.eth.getBlock(receipt.blockNumber);
    const deadline = block.timestamp + BigInt(duration);
    const info = () => dao.methods.getProposalInfo(0).call();
    assert.equal((await info()).deadline, deadline);

    const finished = () => dao.methods.isProposalFinished(0).call();
    const results = () => dao.methods.getResults(0).call();
    const vote = (from, option) => dao.methods.vote(0, option).send({ from, gas: 300_000 });
    const finalize = () => dao.methods.finalizeProposal(0).send({ from: bob, gas: 300_000 });

    // Время применится к следующему блоку: с транзакцией или пустому.
    const nextBlockAt = (time) => web3.currentProvider.request({
        method: "evm_setNextBlockTimestamp", params: [Number(time)]
    });

    async function mineAt(time) {
        await nextBlockAt(time);
        await web3.currentProvider.request({ method: "evm_mine", params: [] });
        assert.equal((await web3.eth.getBlock("latest")).timestamp, time);
    }

    return { alice, bob, carol, deadline, info, finished, results, vote, finalize, nextBlockAt, mineAt };
}

async function expectRevert(action, reason) {
    await assert.rejects(action, (error) => {
        const message = error.cause?.message ?? error.message;
        assert.ok(message.includes("reverted with reason string '" + reason + "'"), message);
        return true;
    });
}

describe("Завершение голосования", () => {
    it("последний участник завершает голосование досрочно", async (t) => {
        const { alice, bob, carol, vote, info, finished } = await setupDeadline(t);
        await vote(alice, 0);
        await vote(bob, 0);
        assert.equal(await finished(), false);

        const receipt = await vote(carol, 1);
        assert.equal(receipt.events.ProposalFinalized.returnValues.proposalId, 0n);
        assert.equal(await finished(), true);
        assert.equal((await info()).finalized, true);
    });

    it("по истечении срока можно зафиксировать итог при неполной явке", async (t) => {
        const { alice, vote, deadline, mineAt, finalize, info, finished } = await setupDeadline(t);
        await vote(alice, 0);
        await mineAt(deadline + 1n);
        await finalize();

        const proposal = await info();
        assert.equal(proposal.votesCast, 1n);
        assert.equal(proposal.finalized, true);
        assert.equal(await finished(), true);
    });

    it("за секунду до срока голос принимается, ровно в срок и позже отклоняется", async (t) => {
        const { alice, bob, vote, nextBlockAt, deadline, info, results } = await setupDeadline(t);
        await nextBlockAt(deadline - 1n);
        await vote(alice, 0);
        await nextBlockAt(deadline);
        await expectRevert(vote(bob, 1), "Voting ended");
        await nextBlockAt(deadline + 1n);
        await expectRevert(vote(bob, 1), "Voting ended");

        assert.equal((await info()).votesCast, 1n);
        assert.deepEqual((await results()).results, [40n, 0n]);
    });

    it("нельзя завершить голосование за секунду до срока, пока проголосовали не все", async (t) => {
        const { finalize, nextBlockAt, deadline, info, finished } = await setupDeadline(t);
        await nextBlockAt(deadline - 1n);
        await expectRevert(finalize(), "Voting is still active");
        assert.equal((await info()).finalized, false);
        assert.equal(await finished(), false);
    });

    it("результаты ещё недоступны за секунду до дедлайна", async (t) => {
        const { alice, vote, mineAt, deadline, results } = await setupDeadline(t);
        await vote(alice, 0);
        await mineAt(deadline - 1n);
        await expectRevert(results(), "Voting is still active");
    });

    it("ровно в срок результаты доступны без вызова finalizeProposal", async (t) => {
        const { alice, bob, vote, mineAt, deadline, finished, info, results } = await setupDeadline(t);
        await vote(alice, 0);
        await vote(bob, 1);
        await mineAt(deadline);

        assert.equal(await finished(), true);
        assert.equal((await info()).finalized, false);
        assert.deepEqual((await results()).results, [40n, 35n]);
    });
});
