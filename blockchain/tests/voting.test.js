import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { setupDeployedDAO, expectRevert } from "./helpers.js";

const question = "Принять предложение?";
const options = ["Да", "Нет"];

describe("Создание голосования", () => {
    it("учредитель создаёт голосование с двумя вариантами", async (t) => {
        const { dao, create } = await setupDeployedDAO(t);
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
        const { dao, alice, bob, carol, create, vote } = await setupDeployedDAO(t);
        const choices = ["Да", "Нет", "Воздержаться"];
        await create({ from: bob, choices });
        await vote(0, alice, 2);
        await vote(0, bob, 0);
        await vote(0, carol, 1);

        const result = await dao.methods.getResults(0).call();
        assert.deepEqual(result.options, choices);
        assert.deepEqual(result.results, [35n, 25n, 40n]);
    });

    it("посторонний не может создать голосование", async (t) => {
        const { dao, dave: outsider, create } = await setupDeployedDAO(t);
        await expectRevert(create({ from: outsider }), "Not a member");
        assert.equal(await dao.methods.getProposalCount().call(), 0n);
    });

    it("одного варианта недостаточно", async (t) => {
        const { alice, create } = await setupDeployedDAO(t);
        await expectRevert(create({ from: alice, choices: ["Да"] }), "At least 2 options");
    });

    it("нулевая продолжительность запрещена", async (t) => {
        const { alice, create } = await setupDeployedDAO(t);
        await expectRevert(create({ from: alice, duration: 0 }), "Invalid duration");
    });
});

describe("Подача и подсчёт голосов", () => {
    it("первый учредитель даёт 40 голосов, но считается одним участником", async (t) => {
        const { dao, alice, create, vote } = await setupDeployedDAO(t);
        await create();
        const receipt = await vote(0, alice, 1);

        const event = receipt.events.VoteCast.returnValues;
        assert.equal(event.weight, 40n);
        assert.equal(event.option, 1n);
        assert.equal(await dao.methods.hasVoted(0, alice).call(), true);
        const info = await dao.methods.getProposalInfo(0).call();
        assert.equal(info.votesCast, 1n);
    });

    it("участник не может проголосовать повторно за другой вариант", async (t) => {
        const { dao, alice, create, vote } = await setupDeployedDAO(t);
        await create();
        await vote(0, alice, 0);
        await expectRevert(vote(0, alice, 1), "Already voted");
        const info = await dao.methods.getProposalInfo(0).call();
        assert.equal(info.votesCast, 1n);
    });

    it("посторонний не может голосовать", async (t) => {
        const { dao, dave: outsider, create, vote } = await setupDeployedDAO(t);
        await create();
        await expectRevert(vote(0, outsider, 0), "Not eligible");
        assert.equal(await dao.methods.hasVoted(0, outsider).call(), false);
    });

    it("несуществующий вариант отклоняется без потери права голоса", async (t) => {
        const { dao, alice, create, vote } = await setupDeployedDAO(t);
        await create();
        await expectRevert(vote(0, alice, 2), "Invalid option");
        assert.equal(await dao.methods.hasVoted(0, alice).call(), false);
        await vote(0, alice, 0);
        assert.equal(await dao.methods.hasVoted(0, alice).call(), true);
    });

    it("суммирует голоса по вариантам и получает 75 за и 25 против", async (t) => {
        const { dao, alice, bob, carol, create, vote } = await setupDeployedDAO(t);
        await create();
        await vote(0, alice, 0);
        await vote(0, bob, 0);
        await vote(0, carol, 1);

        const result = await dao.methods.getResults(0).call();
        assert.deepEqual(result.options, options);
        assert.deepEqual(result.results, [75n, 25n]);
    });
});
