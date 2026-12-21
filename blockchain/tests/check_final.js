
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
    const [f1, f2, f3, newMember] = accounts;

    const factory = new web3.eth.Contract(artifact.abi);

    const dao = await factory.deploy({
        data: artifact.bytecode,
        arguments: [[f1, f2, f3]]
    }).send({ from: f1, gas: 6000000 });

    console.log("\n=== 1. СРОК ГОЛОСОВАНИЯ ===");

    await dao.methods.createProposal(
        "Проверка срока",
        ["Да", "Нет"],
        5
    ).send({ from: f1, gas: 500000 });

    await expectRevert(
        "Результаты недоступны до окончания срока",
        () => dao.methods.getResults(0).call()
    );

    const proposalInfo = await dao.methods.getProposalInfo(0).call();
    const deadline = Number(proposalInfo.deadline ?? proposalInfo[1]);

    console.log("Дедлайн:", deadline);

    console.log("Ждём окончания голосования...");
    await new Promise(resolve => setTimeout(resolve, 7000));

    const latestBlock = await web3.eth.getBlock("latest");

    console.log("Время последнего блока:", Number(latestBlock.timestamp));

    await dao.methods.finalizeProposal(0).send({
        from: f2,
        gas: 300000
    });

    const results = await dao.methods.getResults(0).call();

    console.log("Результаты после завершения:", results[1].map(String));
    console.log("Голосование завершено:",
        await dao.methods.getProposalInfo(0).call()
    );

    console.log("\n=== 2. ПРОВЕРКА БОЛЬШИНСТВА ===");

    await dao.methods.requestVoteTransfer(
        newMember,
        10
    ).send({ from: f1, gas: 500000 });

    // Третий учредитель одобряет 25 из 60 голосов
    await dao.methods.approveVoteTransfer(1).send({
        from: f3,
        gas: 300000
    });

    console.log(
        "Одобрено:",
        String(
            (await dao.methods.getVoteTransfer(1).call()).approvedPower
        )
    );

    await expectRevert(
        "Недостаточно голосов для выполнения передачи",
        () => dao.methods.executeVoteTransfer(1).send({
            from: f2,
            gas: 500000
        })
    );

    // Второй учредитель добавляет 35 голосов
    await dao.methods.approveVoteTransfer(1).send({
        from: f2,
        gas: 300000
    });

    await dao.methods.executeVoteTransfer(1).send({
        from: f2,
        gas: 500000
    });

    console.log(
        "Передача выполнена:",
        String(await dao.methods.getVotingPower(newMember).call())
    );

    console.log("\n=== 3. ПРОВЕРКА СНИМКОВ ГОЛОСОВ ===");

    console.log(
        "Старое предложение, первый учредитель:",
        String(await dao.methods.snapshotVotingPower(0, f1).call())
    );

    console.log(
        "Старое предложение, новый участник:",
        String(await dao.methods.snapshotVotingPower(0, newMember).call())
    );

    await dao.methods.createProposal(
        "Новое предложение",
        ["Да", "Нет"],
        3600
    ).send({ from: f1, gas: 500000 });

    console.log(
        "Новое предложение, первый учредитель:",
        String(await dao.methods.snapshotVotingPower(1, f1).call())
    );

    console.log(
        "Новое предложение, новый участник:",
        String(await dao.methods.snapshotVotingPower(1, newMember).call())
    );

    console.log("\n=== ПРОВЕРКА ЗАВЕРШЕНА ===");
}

main().catch(console.error);
