import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { setupDAO } from "./helpers.js";

async function setupSnapshot(t) {
    const { accounts, founders, deploy } = await setupDAO(t);
    const dao = await deploy();
    const m = dao.methods;
    const [alice, bob, carol] = founders;
    const [dave, eve] = accounts.slice(3, 5);

    async function request(from, to, amount) {
        const receipt = await m.requestVoteTransfer(to, amount).send({ from, gas: 1_000_000 });
        return receipt.events.VoteTransferRequested.returnValues.transferId;
    }

    const cancel = (id, from) => m.cancelVoteTransfer(id).send({ from, gas: 300_000 });
    const approve = (id) => m.approveVoteTransfer(id).send({ from: bob, gas: 300_000 });
    const execute = (id) => m.executeVoteTransfer(id).send({ from: bob, gas: 1_000_000 });

    async function create(description) {
        const receipt = await m.createProposal(description, ["Да", "Нет"], 3600)
            .send({ from: alice, gas: 1_000_000 });
        return receipt.events.ProposalCreated.returnValues.proposalId;
    }

    const vote = (id, from, option) => m.vote(id, option).send({ from, gas: 300_000 });
    const snapshot = (id, address) => m.snapshotVotingPower(id, address).call();

    // Открываем голосование до изменения состава DAO. Bob одобряет 35 голосами из 60.
    async function transferDuringVote() {
        const oldId = await create("До передачи");
        const transferId = await request(alice, dave, 10);
        await approve(transferId);
        await execute(transferId);
        return oldId;
    }

    return { m, alice, bob, carol, dave, eve, request, cancel, approve, execute,
        create, vote, snapshot, transferDuringVote };
}

async function expectRevert(action, reason) {
    await assert.rejects(action, (error) => {
        const message = error.cause?.message ?? error.message;
        assert.ok(message.includes("reverted with reason string '" + reason + "'"), message);
        return true;
    });
}

describe("Резервирование голосов и отмена заявок", () => {
    it("две заявки могут занять ровно 40 голосов, но не 41", async (t) => {
        const { m, alice, dave, eve, request } = await setupSnapshot(t);
        await request(alice, dave, 30);
        await expectRevert(request(alice, eve, 11), "Not enough available votes");
        assert.equal(await m.reservedVotingPower(alice).call(), 30n);
        await request(alice, eve, 10);
        assert.equal(await m.reservedVotingPower(alice).call(), 40n);
        assert.equal(await m.getVotingPower(alice).call(), 40n);
    });

    it("отмена освобождает только свой резерв и позволяет повторно выбрать получателя", async (t) => {
        const { m, alice, dave, eve, request, cancel } = await setupSnapshot(t);
        const first = await request(alice, dave, 30);
        await request(alice, eve, 10);
        await cancel(first, alice);

        assert.equal((await m.getVoteTransfer(first).call()).cancelled, true);
        assert.equal(await m.reservedVotingPower(alice).call(), 10n);
        assert.equal(await m.pendingRecipient(dave).call(), false);
        assert.equal(await m.pendingRecipient(eve).call(), true);
        await request(alice, dave, 30);
        assert.equal(await m.reservedVotingPower(alice).call(), 40n);
    });

    it("другой учредитель не может отменить чужую заявку", async (t) => {
        const { m, alice, bob, dave, request, cancel } = await setupSnapshot(t);
        const id = await request(alice, dave, 10);
        await expectRevert(cancel(id, bob), "Not requester");
        assert.equal((await m.getVoteTransfer(id).call()).cancelled, false);
        assert.equal(await m.reservedVotingPower(alice).call(), 10n);
        assert.equal(await m.pendingRecipient(dave).call(), true);
    });

    it("даже одобренную заявку нельзя выполнить после отмены", async (t) => {
        const { m, alice, dave, request, approve, cancel, execute } = await setupSnapshot(t);
        const id = await request(alice, dave, 10);
        await approve(id);
        await cancel(id, alice);
        await expectRevert(execute(id), "Transfer cancelled");
        assert.equal((await m.getVoteTransfer(id).call()).executed, false);
        assert.equal(await m.getVotingPower(alice).call(), 40n);
        assert.equal(await m.getVotingPower(dave).call(), 0n);
    });

    it("два отправителя не могут одновременно выбрать одного получателя", async (t) => {
        const { m, alice, bob, dave, request } = await setupSnapshot(t);
        await request(alice, dave, 10);
        await expectRevert(request(bob, dave, 5), "Recipient has pending transfer");
        assert.equal(await m.transferCount().call(), 1n);
        assert.equal(await m.reservedVotingPower(bob).call(), 0n);
    });
});

describe("Вес голосов на момент создания предложения", () => {
    it("в старом голосовании Alice сохраняет 40 голосов, Dave не участвует", async (t) => {
        const { m, alice, bob, carol, dave, vote, snapshot, transferDuringVote } = await setupSnapshot(t);
        const id = await transferDuringVote();
        assert.equal(await m.getVotingPower(alice).call(), 30n);
        assert.equal(await m.getVotingPower(dave).call(), 10n);
        assert.equal(await snapshot(id, alice), 40n);
        assert.equal(await snapshot(id, dave), 0n);
        assert.equal((await m.getProposalInfo(id).call()).eligibleVoters, 3n);

        await expectRevert(vote(id, dave, 0), "Not eligible");
        await vote(id, alice, 0);
        await vote(id, bob, 1);
        await vote(id, carol, 1);
        assert.deepEqual((await m.getResults(id).call()).results, [40n, 60n]);
    });

    it("новое голосование учитывает 30 голосов Alice и 10 Dave, старое не меняется", async (t) => {
        const { m, alice, bob, carol, dave, create, vote, snapshot, transferDuringVote } = await setupSnapshot(t);
        const oldId = await transferDuringVote();
        const newId = await create("После передачи");
        assert.equal(await snapshot(newId, alice), 30n);
        assert.equal(await snapshot(newId, dave), 10n);
        assert.equal((await m.getProposalInfo(newId).call()).eligibleVoters, 4n);

        // Разные варианты для Alice и Dave позволяют проверить перераспределение веса.
        await vote(newId, alice, 0);
        await vote(newId, bob, 1);
        await vote(newId, carol, 1);
        assert.equal(await m.isProposalFinished(newId).call(), false);
        await vote(newId, dave, 1);
        assert.deepEqual((await m.getResults(newId).call()).results, [30n, 70n]);

        assert.equal(await snapshot(oldId, alice), 40n);
        assert.equal(await snapshot(oldId, dave), 0n);
        assert.equal((await m.getProposalInfo(oldId).call()).votesCast, 0n);
    });
});
