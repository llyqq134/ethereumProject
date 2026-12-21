
import { Web3 } from "web3";
import fs from "node:fs";

const web3 = new Web3("http://127.0.0.1:8545");

const artifact = JSON.parse(
    fs.readFileSync(
        "./artifacts/contracts/dao.sol/DAO.json",
        "utf8"
    )
);

async function main() {
    const accounts = await web3.eth.getAccounts();

    const [founder1, founder2, founder3, newMember] = accounts;

    const contract = new web3.eth.Contract(artifact.abi);

    const dao = await contract.deploy({
        data: artifact.bytecode,
        arguments: [[founder1, founder2, founder3]]
    }).send({
        from: founder1,
        gas: 6000000
    });

    console.log("\n=== 1. РАСПРЕДЕЛЕНИЕ ГОЛОСОВ ===");

    for (const account of [founder1, founder2, founder3]) {
        console.log(
            account,
            String(await dao.methods.getVotingPower(account).call())
        );
    }

    console.log(
        "Всего:",
        String(await dao.methods.totalVotingPower().call())
    );

    console.log("\n=== 2. СОЗДАНИЕ ГОЛОСОВАНИЯ ===");

    await dao.methods.createProposal(
        "Добавить новую функцию?",
        ["Да", "Нет"],
        3600
    ).send({ from: founder1, gas: 1000000 });

    await dao.methods.vote(0, 0).send({
        from: founder1,
        gas: 300000
    });

    await dao.methods.vote(0, 0).send({
        from: founder2,
        gas: 300000
    });

    await dao.methods.vote(0, 1).send({
        from: founder3,
        gas: 300000
    });

    const results = await dao.methods.getResults(0).call();

    console.log("Варианты:", results[0]);
    console.log("Результаты:", results[1].map(String));

    console.log("\n=== 3. ПЕРЕДАЧА ГОЛОСОВ ===");

    await dao.methods.requestVoteTransfer(
        newMember,
        10
    ).send({ from: founder1, gas: 500000 });

    console.log(
        "Доступные для одобрения голоса второго учредителя:",
        String(
            await dao.methods
                .transferApprovalPower(1, founder2)
                .call()
        )
    );

    console.log(
        "Голоса инициатора:",
        String(
            await dao.methods
                .transferApprovalPower(1, founder1)
                .call()
        )
    );

    // Инициатор не должен иметь возможности одобрить заявку
    try {
        await dao.methods.approveVoteTransfer(1).send({
            from: founder1,
            gas: 300000
        });

        console.log("ОШИБКА: инициатор смог одобрить заявку");
    } catch {
        console.log("OK: инициатор не может одобрить свою заявку");
    }

    await dao.methods.approveVoteTransfer(1).send({
        from: founder2,
        gas: 300000
    });

    await dao.methods.approveVoteTransfer(1).send({
        from: founder3,
        gas: 300000
    });

    await dao.methods.executeVoteTransfer(1).send({
        from: founder2,
        gas: 500000
    });

    console.log(
        "Голоса первого учредителя:",
        String(await dao.methods.getVotingPower(founder1).call())
    );

    console.log(
        "Голоса нового участника:",
        String(await dao.methods.getVotingPower(newMember).call())
    );

    console.log(
        "Общее количество голосов:",
        String(await dao.methods.totalVotingPower().call())
    );

    console.log("\n=== ПРОВЕРКА ЗАВЕРШЕНА ===");
}

main().catch(console.error);
