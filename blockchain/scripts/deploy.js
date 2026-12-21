import { artifacts } from "hardhat";
import { Web3 } from "web3";

// Этот скрипт предназначен только для стандартной локальной сети Hardhat.
const rpc = "http://127.0.0.1:8545";
const web3 = new Web3(rpc);

async function main() {
    // 1. Проверяем сеть до отправки транзакции.
    const chainId = await web3.eth.getChainId();
    if (chainId !== 31337n) {
        throw new Error(`Ожидалась локальная сеть Hardhat (31337), получена ${chainId}`);
    }

    // 2. Первый аккаунт оплачивает деплой и входит в тройку учредителей.
    const accounts = await web3.eth.getAccounts();
    const founders = accounts.slice(0, 3);
    if (founders.length !== 3) {
        throw new Error("Для DAO нужны три локальных аккаунта");
    }
    const deployer = founders[0];

    // 3. Конструктор принимает один аргумент — массив из трёх адресов.
    const { abi, bytecode } = await artifacts.readArtifact("DAO");
    const contract = new web3.eth.Contract(abi);
    const deployment = contract.deploy({ data: bytecode, arguments: [founders] });

    // 4. Оцениваем расход газа и отправляем транзакцию через локальную ноду.
    const gas = await deployment.estimateGas({ from: deployer });
    const dao = await deployment.send({ from: deployer, gas })
        .on("transactionHash", (hash) => console.log("Транзакция:", hash));

    console.log("Адрес DAO:", dao.options.address);

    // 5. Читаем данные из развёрнутого контракта и сверяем с условиями проекта.
    const members = await dao.methods.getFounders().call();
    const expected = [40n, 35n, 25n];
    if (members.length !== founders.length) {
        throw new Error("Не совпадает количество учредителей");
    }
    for (const [i, address] of founders.entries()) {
        const votes = await dao.methods.getVotingPower(address).call();
        console.log(`Учредитель №${i + 1}: ${address} — ${votes} голосов`);
        if (members[i].toLowerCase() !== address.toLowerCase() || votes !== expected[i]) {
            throw new Error(`Не совпадает адрес или вес учредителя №${i + 1}`);
        }
    }

    const total = await dao.methods.totalVotingPower().call();
    if (total !== 100n) {
        throw new Error(`Ожидалось 100 голосов, получено ${total}`);
    }
    console.log("Проверка пройдена. Всего голосов:", total.toString());
}

main().catch((error) => {
    if (error.cause?.code === "ECONNREFUSED" || error.code === "ECONNREFUSED") {
        console.error(`Нет подключения к ${rpc}. Запусти npx hardhat node в другом терминале.`);
    } else {
        console.error("Ошибка:", error.cause?.message ?? error.message);
    }
    process.exitCode = 1;
});
