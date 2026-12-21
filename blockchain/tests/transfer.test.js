import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { setupDAO } from "./helpers.js";

async function setupTransfer(t) {
    const { accounts, founders, deploy } = await setupDAO(t);
    const dao = await deploy();
    const [alice, bob, carol] = founders;
    const [dave, eve] = accounts.slice(3, 5);
    const m = dao.methods;

    // Берём номер из события, поскольку в одном тесте бывает несколько заявок.
    async function request(from, to, amount) {
        const receipt = await m.requestVoteTransfer(to, amount)
            .send({ from, gas: 1_000_000 });
        return receipt.events.VoteTransferRequested.returnValues.transferId;
    }

    const approve = (id, from) => m.approveVoteTransfer(id).send({ from, gas: 300_000 });
    const execute = (id, from) => m.executeVoteTransfer(id).send({ from, gas: 1_000_000 });
    const info = (id) => m.getVoteTransfer(id).call();
    const power = (address) => m.getVotingPower(address).call();

    // Используем только там, где нужен уже выполненный перевод.
    async function transfer(from, to, amount, approver) {
        const id = await request(from, to, amount);
        await approve(id, approver);
        await execute(id, approver);
        return id;
    }

    return { m, alice, bob, carol, dave, eve, request, approve, execute, info, power, transfer };
}

async function expectRevert(action, reason) {
    await assert.rejects(action, (error) => {
        const message = error.cause?.message ?? error.message;
        assert.ok(message.includes("reverted with reason string '" + reason + "'"), message);
        return true;
    });
}

describe("Передача голосов и статус учредителей", () => {
    it("при передаче части голосов балансы меняются только после выполнения", async (t) => {
        const { m, alice, bob, dave, request, approve, execute, info, power } = await setupTransfer(t);
        const id = await request(alice, dave, 10);
        assert.equal(await m.reservedVotingPower(alice).call(), 10n);
        await approve(id, bob);
        assert.equal(await power(alice), 40n);
        assert.equal(await power(dave), 0n);

        await execute(id, bob);
        assert.equal((await info(id)).executed, true);
        assert.equal(await power(alice), 30n);
        assert.equal(await power(dave), 10n);
        assert.equal(await m.isFounder(alice).call(), true);
        assert.equal(await m.reservedVotingPower(alice).call(), 0n);
        assert.equal(await m.pendingRecipient(dave).call(), false);
    });

    it("при передаче всех 40 голосов отправитель выходит из DAO", async (t) => {
        const { m, alice, bob, carol, dave, transfer, power } = await setupTransfer(t);
        await transfer(alice, dave, 40, bob);
        assert.equal(await power(alice), 0n);
        assert.equal(await power(dave), 40n);
        assert.equal(await m.isMember(alice).call(), false);
        assert.equal(await m.isFounder(alice).call(), false);
        const expected = [bob, carol, dave].sort();
        assert.deepEqual((await m.getMembers().call()).sort(), expected);
        assert.deepEqual((await m.getFounders().call()).sort(), expected);
    });

    it("получатель становится учредителем и может создать свою заявку", async (t) => {
        const { m, alice, bob, dave, eve, transfer, request, info } = await setupTransfer(t);
        await transfer(alice, dave, 10, bob);
        assert.equal(await m.isMember(dave).call(), true);
        assert.equal(await m.isFounder(dave).call(), true);
        assert.ok((await m.getFounders().call()).includes(dave));
        const id = await request(dave, eve, 3);
        assert.equal((await info(id)).from, dave);
    });

    it("сумма реальных балансов и общий счётчик остаются равны 100", async (t) => {
        const { m, alice, bob, dave, transfer, power } = await setupTransfer(t);
        await transfer(alice, dave, 10, bob);
        const members = await m.getMembers().call();
        let sum = 0n;
        for (const member of members) {
            sum += await power(member);
        }
        assert.equal(sum, 100n);
        assert.equal(await m.totalVotingPower().call(), sum);
    });
});

describe("Большинство голосов остальных учредителей", () => {
    it("инициатор не одобряет свою заявку, а 25 из 60 недостаточно", async (t) => {
        const { alice, bob, carol, dave, request, approve, execute, info } = await setupTransfer(t);
        const id = await request(alice, dave, 10);
        await expectRevert(approve(id, alice), "No voting power");
        await approve(id, carol);
        const state = await info(id);
        assert.equal(state.totalFounderPower, 60n);
        assert.equal(state.approvedPower, 25n);
        await expectRevert(execute(id, bob), "Not enough approvals");
        assert.equal((await info(id)).executed, false);
    });

    it("ровно 50% (30 из 60) недостаточно для передачи", async (t) => {
        const { alice, bob, dave, eve, transfer, request, approve, execute, info, power } = await setupTransfer(t);
        // У остальных теперь 30 (Bob) + 25 (Carol) + 5 (Dave).
        await transfer(bob, dave, 5, alice);
        const id = await request(alice, eve, 10);
        await approve(id, bob);
        const state = await info(id);
        assert.equal(state.totalFounderPower, 60n);
        assert.equal(state.approvedPower, 30n);
        await expectRevert(execute(id, bob), "Not enough approvals");
        assert.equal((await info(id)).executed, false);
        assert.equal(await power(alice), 40n);
        assert.equal(await power(eve), 0n);
    });

    it("минимальное большинство (31 из 60) разрешает передачу", async (t) => {
        const { alice, bob, dave, eve, transfer, request, approve, execute, info, power } = await setupTransfer(t);
        // У остальных теперь 31 (Bob) + 25 (Carol) + 4 (Dave).
        await transfer(bob, dave, 4, alice);
        const id = await request(alice, eve, 10);
        await approve(id, bob);
        const state = await info(id);
        assert.equal(state.totalFounderPower, 60n);
        assert.equal(state.approvedPower, 31n);
        await execute(id, bob);
        assert.equal((await info(id)).executed, true);
        assert.equal(await power(eve), 10n);
    });

    it("повторное одобрение не увеличивает вес", async (t) => {
        const { alice, carol, dave, request, approve, info } = await setupTransfer(t);
        const id = await request(alice, dave, 10);
        await approve(id, carol);
        await expectRevert(approve(id, carol), "Already approved");
        assert.equal((await info(id)).approvedPower, 25n);
    });

    it("повторное выполнение не списывает голоса второй раз", async (t) => {
        const { alice, bob, dave, transfer, execute, power } = await setupTransfer(t);
        const id = await transfer(alice, dave, 10, bob);
        await expectRevert(execute(id, bob), "Already executed");
        assert.equal(await power(alice), 30n);
        assert.equal(await power(dave), 10n);
    });
});

describe("Недопустимые заявки", () => {
    it("нельзя передать голоса самому себе", async (t) => {
        const { alice, request } = await setupTransfer(t);
        await expectRevert(request(alice, alice, 10), "Cannot transfer to self");
    });

    it("получатель не может быть действующим участником", async (t) => {
        const { alice, bob, request } = await setupTransfer(t);
        await expectRevert(request(alice, bob, 10), "Already a member");
    });

    it("нельзя передать ноль голосов", async (t) => {
        const { alice, dave, request } = await setupTransfer(t);
        await expectRevert(request(alice, dave, 0), "Amount must be positive");
    });

    it("нельзя передать 41 голос при балансе 40", async (t) => {
        const { alice, dave, request } = await setupTransfer(t);
        await expectRevert(request(alice, dave, 41), "Not enough available votes");
    });
});
