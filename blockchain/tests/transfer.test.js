import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { setupDeployedDAO, expectRevert } from "./helpers.js";

describe("Передача голосов и статус учредителей", () => {
    it("при передаче части голосов балансы меняются только после выполнения", async (t) => {
        const {
            m, alice, bob, dave, request, approve, execute, transferInfo, power
        } = await setupDeployedDAO(t);
        const id = await request(alice, dave, 10);
        assert.equal(await m.reservedVotingPower(alice).call(), 10n);
        await approve(id, bob);
        assert.equal(await power(alice), 40n);
        assert.equal(await power(dave), 0n);

        await execute(id, bob);
        assert.equal((await transferInfo(id)).executed, true);
        assert.equal(await power(alice), 30n);
        assert.equal(await power(dave), 10n);
        assert.equal(await m.isFounder(alice).call(), true);
        assert.equal(await m.reservedVotingPower(alice).call(), 0n);
        assert.equal(await m.pendingRecipient(dave).call(), false);
    });

    it("при передаче всех 40 голосов отправитель выходит из DAO", async (t) => {
        const { m, alice, bob, carol, dave, transfer, power } = await setupDeployedDAO(t);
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
        const {
            m, alice, bob, dave, eve, transfer, request, transferInfo
        } = await setupDeployedDAO(t);
        await transfer(alice, dave, 10, bob);
        assert.equal(await m.isMember(dave).call(), true);
        assert.equal(await m.isFounder(dave).call(), true);
        assert.ok((await m.getFounders().call()).includes(dave));
        const id = await request(dave, eve, 3);
        assert.equal((await transferInfo(id)).from, dave);
    });

    it("сумма реальных балансов и общий счётчик остаются равны 100", async (t) => {
        const { m, alice, bob, dave, transfer, power } = await setupDeployedDAO(t);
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
        const {
            alice, bob, carol, dave, request, approve, execute, transferInfo
        } = await setupDeployedDAO(t);
        const id = await request(alice, dave, 10);
        await expectRevert(approve(id, alice), "No voting power");
        await approve(id, carol);
        const state = await transferInfo(id);
        assert.equal(state.totalFounderPower, 60n);
        assert.equal(state.approvedPower, 25n);
        await expectRevert(execute(id, bob), "Not enough approvals");
        assert.equal((await transferInfo(id)).executed, false);
    });

    it("ровно 50% (30 из 60) недостаточно для передачи", async (t) => {
        const {
            alice, bob, dave, eve, transfer, request, approve, execute, transferInfo, power
        } = await setupDeployedDAO(t);
        // У остальных теперь 30 (Bob) + 25 (Carol) + 5 (Dave).
        await transfer(bob, dave, 5, alice);
        const id = await request(alice, eve, 10);
        await approve(id, bob);
        const state = await transferInfo(id);
        assert.equal(state.totalFounderPower, 60n);
        assert.equal(state.approvedPower, 30n);
        await expectRevert(execute(id, bob), "Not enough approvals");
        assert.equal((await transferInfo(id)).executed, false);
        assert.equal(await power(alice), 40n);
        assert.equal(await power(eve), 0n);
    });

    it("минимальное большинство (31 из 60) разрешает передачу", async (t) => {
        const {
            alice, bob, dave, eve, transfer, request, approve, execute, transferInfo, power
        } = await setupDeployedDAO(t);
        // У остальных теперь 31 (Bob) + 25 (Carol) + 4 (Dave).
        await transfer(bob, dave, 4, alice);
        const id = await request(alice, eve, 10);
        await approve(id, bob);
        const state = await transferInfo(id);
        assert.equal(state.totalFounderPower, 60n);
        assert.equal(state.approvedPower, 31n);
        await execute(id, bob);
        assert.equal((await transferInfo(id)).executed, true);
        assert.equal(await power(eve), 10n);
    });

    it("повторное одобрение не увеличивает вес", async (t) => {
        const { alice, carol, dave, request, approve, transferInfo } = await setupDeployedDAO(t);
        const id = await request(alice, dave, 10);
        await approve(id, carol);
        await expectRevert(approve(id, carol), "Already approved");
        assert.equal((await transferInfo(id)).approvedPower, 25n);
    });

    it("повторное выполнение не списывает голоса второй раз", async (t) => {
        const { alice, bob, dave, transfer, execute, power } = await setupDeployedDAO(t);
        const id = await transfer(alice, dave, 10, bob);
        await expectRevert(execute(id, bob), "Already executed");
        assert.equal(await power(alice), 30n);
        assert.equal(await power(dave), 10n);
    });
});

describe("Недопустимые заявки", () => {
    it("нельзя передать голоса самому себе", async (t) => {
        const { alice, request } = await setupDeployedDAO(t);
        await expectRevert(request(alice, alice, 10), "Cannot transfer to self");
    });

    it("получатель не может быть действующим участником", async (t) => {
        const { alice, bob, request } = await setupDeployedDAO(t);
        await expectRevert(request(alice, bob, 10), "Already a member");
    });

    it("нельзя передать ноль голосов", async (t) => {
        const { alice, dave, request } = await setupDeployedDAO(t);
        await expectRevert(request(alice, dave, 0), "Amount must be positive");
    });

    it("нельзя передать 41 голос при балансе 40", async (t) => {
        const { alice, dave, request } = await setupDeployedDAO(t);
        await expectRevert(request(alice, dave, 41), "Not enough available votes");
    });
});
