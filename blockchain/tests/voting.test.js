import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { setupDAO } from "./helpers.js";

const question = "Принять предложение?";
const options = ["Да", "Нет"];

async function setupVoting(t) {
    const { accounts, founders, deploy } = await setupDAO(t);
    const dao = await deploy();
    const [alice, bob, carol] = founders;
    const outsider = accounts[3];

    function create(from = alice, choices = options, duration = 3600) {
        return dao.methods.createProposal(question, choices, duration)
            .send({ from, gas: 1_000_000 });
    }

    function vote(from, option) {
        return dao.methods.vote(0, option).send({ from, gas: 300_000 });
    }

    return { dao, alice, bob, carol, outsider, create, vote };
}

async function expectRevert(transaction, reason) {
    await assert.rejects(transaction, (error) => {
        const message = error.cause?.message ?? error.message;
        assert.ok(message.includes("reverted with reason string '" + reason + "'"), message);
        return true;
    });
}

describe("Создание голосования", () => {
    it("учредитель создаёт голосование с двумя вариантами", async (t) => {
        const { dao, create } = await setupVoting(t);
        await create();

        assert.equal(await dao.methods.getProposalCount().call(), 1n);
        const info = await dao.methods.getProposalInfo(0).call();
        assert.equal(info.description, question);
        assert.equal(info.eligibleVoters, 3n);
        assert.equal(info.votesCast, 0n);
        assert.equal(info.finalized, false);
        assert.deepEqual(await dao.methods.getProposalOptions(0).call(), options);
    });

    it("сохраняет порядок трёх вариантов и учитывает выбор третьего", async (t) => {
        const { dao, alice, bob, carol, create, vote } = await setupVoting(t);
        const choices = ["Да", "Нет", "Воздержаться"];
        await create(bob, choices);
        await vote(alice, 2);
        await vote(bob, 0);
        await vote(carol, 1);

        const result = await dao.methods.getResults(0).call();
        assert.deepEqual(result.options, choices);
        assert.deepEqual(result.results, [35n, 25n, 40n]);
    });

    it("посторонний не может создать голосование", async (t) => {
        const { dao, outsider, create } = await setupVoting(t);
        await expectRevert(create(outsider), "Not a member");
        assert.equal(await dao.methods.getProposalCount().call(), 0n);
    });

    it("одного варианта недостаточно", async (t) => {
        const { alice, create } = await setupVoting(t);
        await expectRevert(create(alice, ["Да"]), "At least 2 options");
    });

    it("нулевая продолжительность запрещена", async (t) => {
        const { alice, create } = await setupVoting(t);
        await expectRevert(create(alice, options, 0), "Invalid duration");
    });
});

describe("Подача и подсчёт голосов", () => {
    it("первый учредитель даёт 40 голосов, но считается одним участником", async (t) => {
        const { dao, alice, create, vote } = await setupVoting(t);
        await create();
        const receipt = await vote(alice, 1);

        const event = receipt.events.VoteCast.returnValues;
        assert.equal(event.weight, 40n);
        assert.equal(event.option, 1n);
        assert.equal(await dao.methods.hasVoted(0, alice).call(), true);
        const info = await dao.methods.getProposalInfo(0).call();
        assert.equal(info.votesCast, 1n);
    });

    it("участник не может проголосовать повторно за другой вариант", async (t) => {
        const { dao, alice, create, vote } = await setupVoting(t);
        await create();
        await vote(alice, 0);
        await expectRevert(vote(alice, 1), "Already voted");
        const info = await dao.methods.getProposalInfo(0).call();
        assert.equal(info.votesCast, 1n);
    });

    it("посторонний не может голосовать", async (t) => {
        const { dao, outsider, create, vote } = await setupVoting(t);
        await create();
        await expectRevert(vote(outsider, 0), "Not eligible");
        assert.equal(await dao.methods.hasVoted(0, outsider).call(), false);
    });

    it("несуществующий вариант отклоняется без потери права голоса", async (t) => {
        const { dao, alice, create, vote } = await setupVoting(t);
        await create();
        await expectRevert(vote(alice, 2), "Invalid option");
        assert.equal(await dao.methods.hasVoted(0, alice).call(), false);
        await vote(alice, 0);
        assert.equal(await dao.methods.hasVoted(0, alice).call(), true);
    });

    it("суммирует голоса по вариантам и получает 75 за и 25 против", async (t) => {
        const { dao, alice, bob, carol, create, vote } = await setupVoting(t);
        await create();
        await vote(alice, 0);
        await vote(bob, 0);
        await vote(carol, 1);

        const result = await dao.methods.getResults(0).call();
        assert.deepEqual(result.options, options);
        assert.deepEqual(result.results, [75n, 25n]);
    });
});
