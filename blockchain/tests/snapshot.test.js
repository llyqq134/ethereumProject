import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { setupDeployedDAO, expectRevert } from "./helpers.js";

async function setupSnapshot(t) {
    const context = await setupDeployedDAO(t);
    const { m, alice, bob, dave, create, transfer } = context;
    const snapshot = (id, address) => m.snapshotVotingPower(id, address).call();

    async function openProposal(description) {
        const receipt = await create({ description });
        return receipt.events.ProposalCreated.returnValues.proposalId;
    }

    async function transferDuringVote() {
        const oldId = await openProposal("До передачи");
        await transfer(alice, dave, 10, bob);
        return oldId;
    }

    return { ...context, openProposal, snapshot, transferDuringVote };
}

describe("Резервирование голосов и отмена заявок", () => {
    it("две заявки могут занять ровно 40 голосов, но не 41", async (t) => {
        const { m, power, alice, dave, eve, request } = await setupDeployedDAO(t);
        await request(alice, dave, 30);
        await expectRevert(request(alice, eve, 11), "Not enough available votes");
        assert.equal(await m.reservedVotingPower(alice).call(), 30n);
        await request(alice, eve, 10);
        assert.equal(await m.reservedVotingPower(alice).call(), 40n);
        assert.equal(await power(alice), 40n);
    });

    it("отмена освобождает только свой резерв и позволяет повторно выбрать получателя", async (t) => {
        const { m, transferInfo, alice, dave, eve, request, cancel } = await setupDeployedDAO(t);
        const first = await request(alice, dave, 30);
        await request(alice, eve, 10);
        await cancel(first, alice);

        assert.equal((await transferInfo(first)).cancelled, true);
        assert.equal(await m.reservedVotingPower(alice).call(), 10n);
        assert.equal(await m.pendingRecipient(dave).call(), false);
        assert.equal(await m.pendingRecipient(eve).call(), true);
        await request(alice, dave, 30);
        assert.equal(await m.reservedVotingPower(alice).call(), 40n);
    });

    it("другой учредитель не может отменить чужую заявку", async (t) => {
        const { m, transferInfo, alice, bob, dave, request, cancel } = await setupDeployedDAO(t);
        const id = await request(alice, dave, 10);
        await expectRevert(cancel(id, bob), "Not requester");
        assert.equal((await transferInfo(id)).cancelled, false);
        assert.equal(await m.reservedVotingPower(alice).call(), 10n);
        assert.equal(await m.pendingRecipient(dave).call(), true);
    });

    it("даже одобренную заявку нельзя выполнить после отмены", async (t) => {
        const {
            transferInfo, power, alice, bob, dave, request, approve, cancel, execute
        } = await setupDeployedDAO(t);
        const id = await request(alice, dave, 10);
        await approve(id, bob);
        await cancel(id, alice);
        await expectRevert(execute(id, bob), "Transfer cancelled");
        assert.equal((await transferInfo(id)).executed, false);
        assert.equal(await power(alice), 40n);
        assert.equal(await power(dave), 0n);
    });

    it("два отправителя не могут одновременно выбрать одного получателя", async (t) => {
        const { m, alice, bob, dave, request } = await setupDeployedDAO(t);
        await request(alice, dave, 10);
        await expectRevert(request(bob, dave, 5), "Recipient has pending transfer");
        assert.equal(await m.transferCount().call(), 1n);
        assert.equal(await m.reservedVotingPower(bob).call(), 0n);
    });
});

describe("Вес голосов на момент создания предложения", () => {
    it("в старом голосовании Alice сохраняет 40 голосов, Dave не участвует", async (t) => {
        const {
            m, power, alice, bob, carol, dave, vote, snapshot, transferDuringVote
        } = await setupSnapshot(t);
        const id = await transferDuringVote();
        assert.equal(await power(alice), 30n);
        assert.equal(await power(dave), 10n);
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
        const {
            m, alice, bob, carol, dave, openProposal, vote, snapshot, transferDuringVote
        } = await setupSnapshot(t);
        const oldId = await transferDuringVote();
        const newId = await openProposal("После передачи");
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
