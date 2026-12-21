import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { setupDAO } from "./helpers.js";

describe("Развёртывание DAO", () => {
    it("по адресу DAO есть код контракта", async (t) => {
        const { web3, deploy } = await setupDAO(t);
        const dao = await deploy();

        const code = await web3.eth.getCode(dao.options.address);
        assert.match(code, /^0x[0-9a-f]+$/i);
    });

    it("учредители получают 40, 35 и 25 голосов в порядке адресов", async (t) => {
        const { founders, deploy } = await setupDAO(t);
        const dao = await deploy();

        const votes = [];
        for (const address of founders) {
            votes.push(await dao.methods.getVotingPower(address).call());
        }
        assert.deepEqual(votes, [40n, 35n, 25n]);
    });

    it("общее количество голосов равно 100", async (t) => {
        const { deploy } = await setupDAO(t);
        const dao = await deploy();

        const total = await dao.methods.totalVotingPower().call();
        assert.equal(total, 100n);
    });

    it("в DAO входят ровно три переданных учредителя", async (t) => {
        const { founders, deploy } = await setupDAO(t);
        const dao = await deploy();

        const members = await dao.methods.getMembers().call();
        assert.deepEqual(members, founders);
        for (const address of founders) {
            assert.equal(await dao.methods.isMember(address).call(), true);
            assert.equal(await dao.methods.isFounder(address).call(), true);
        }
    });

    it("конструктор отклоняет повторяющийся адрес", async (t) => {
        const { founders: [a, b], deploy } = await setupDAO(t);

        await assert.rejects(deploy([a, b, a]), (error) => {
            assert.match(error.cause?.message, /reverted with reason string 'Duplicate founder'/);
            return true;
        });
    });

    it("конструктор отклоняет нулевой адрес", async (t) => {
        const { founders: [a, b], deploy } = await setupDAO(t);
        const zero = "0x0000000000000000000000000000000000000000";

        await assert.rejects(deploy([a, b, zero]), (error) => {
            assert.match(error.cause?.message, /reverted with reason string 'Zero address'/);
            return true;
        });
    });
});
