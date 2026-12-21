
import { Web3 } from "web3";
import fs from "node:fs";

const web3 = new Web3("http://127.0.0.1:8545");

const artifact = JSON.parse(
    fs.readFileSync("./artifacts/contracts/dao.sol/DAO.json", "utf8")
);

async function expectRevert(name, action) {
    try {
        await action();
        console.log("FAIL:", name);
    } catch {
        console.log("OK:", name);
    }
}

async function main() {
    const accounts = await web3.eth.getAccounts();
    const [f1, f2, f3, newMember, outsider] = accounts;

    const factory = new web3.eth.Contract(artifact.abi);

    const dao = await factory.deploy({
        data: artifact.bytecode,
        arguments: [[f1, f2, f3]]
    }).send({ from: f1, gas: 6000000 });

    console.log("\n=== 1. ПРОВЕРКА ДОСТУПА ===");

    await expectRevert(
        "Неучастник не может создать предложение",
        () => dao.methods.createProposal(
            "Тест", ["Да", "Нет"], 3600
        ).send({ from: outsider, gas: 500000 })
    );

    await dao.methods.createProposal(
        "Проверка повторного голосования",
        ["Да", "Нет"],
        3600
    ).send({ from: f1, gas: 500000 });

    await dao.methods.vote(0, 0).send({
        from: f1,
        gas: 300000
    });

    await expectRevert(
        "Неучастник не может голосовать",
        () => dao.methods.vote(0, 0).send({
            from: outsider,
            gas: 300000
        })
    );

    await expectRevert(
        "Повторное голосование запрещено",
        () => dao.methods.vote(0, 1).send({
            from: f1,
            gas: 300000
        })
    );

    console.log("\n=== 2. ПРОВЕРКА РЕЗЕРВИРОВАНИЯ ===");

    await dao.methods.requestVoteTransfer(
        newMember, 30
    ).send({ from: f1, gas: 500000 });

    console.log(
        "Зарезервировано:",
        String(await dao.methods.reservedVotingPower(f1).call())
    );

    await expectRevert(
        "Нельзя зарезервировать больше доступных голосов",
        () => dao.methods.requestVoteTransfer(
            accounts[5], 20
        ).send({ from: f1, gas: 500000 })
    );

    await expectRevert(
        "Нельзя создать вторую заявку на того же получателя",
        () => dao.methods.requestVoteTransfer(
            newMember, 5
        ).send({ from: f2, gas: 500000 })
    );

    console.log("\n=== 3. ОТМЕНА ЗАЯВКИ ===");

    await dao.methods.cancelVoteTransfer(1).send({
        from: f1,
        gas: 300000
    });

    console.log(
        "Резерв после отмены:",
        String(await dao.methods.reservedVotingPower(f1).call())
    );

    console.log(
        "Получатель снова доступен:",
        !(await dao.methods.pendingRecipient(newMember).call())
    );

    await expectRevert(
        "Отменённую заявку нельзя выполнить",
        () => dao.methods.executeVoteTransfer(1).send({
            from: f2,
            gas: 500000
        })
    );

    console.log("\n=== ПРОВЕРКА ЗАВЕРШЕНА ===");
}

main().catch(console.error);
