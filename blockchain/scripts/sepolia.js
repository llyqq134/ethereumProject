import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { Web3 } from "web3";

// Запуск из blockchain: node scripts/sepolia.js
if (existsSync(".env")) process.loadEnvFile(".env");

// Публичный адрес попадёт в браузер. Не указывайте здесь URL с ключом API.
const rpc = process.env.SEPOLIA_PUBLIC_RPC_URL;

// Повторяем только чтение при проверке RPC. Подпись и отправка остаются в MetaMask.
async function readRpc(method, read) {
    const retries = [5, 10, 20];
    await wait(3000);
    for (let attempt = 0; ; attempt++) {
        try {
            return await read();
        } catch (error) {
            const limited = error.statusCode === 429 || error.code === -32029 ||
                error.cause?.code === -32029 || /too many requests/i.test(error.message);
            if (!limited) throw error;
            if (attempt === retries.length) {
                throw new Error(method + ": лимит RPC сохраняется после 4 попыток. Повтори проверку позже.");
            }
            const delay = retries[attempt];
            console.warn(method + ": провайдер ограничил частоту запросов. Повтор через " + delay + " с.");
            await wait(delay * 1000);
        }
    }
}

async function checkRpc() {
    if (!rpc || !rpc.startsWith("https://")) throw new Error("Укажи HTTPS-адрес SEPOLIA_PUBLIC_RPC_URL в .env");
    const client = new Web3(rpc);
    const version = await readRpc("web3_clientVersion", () => client.eth.getNodeInfo());
    const chainId = await readRpc("eth_chainId", () => client.eth.getChainId());
    console.log("Клиент:", version, "Chain ID:", String(chainId));
    if (chainId !== 11155111n) throw new Error("RPC подключён не к Sepolia");
    if (!version.startsWith("Geth/v1.")) throw new Error("RPC не подтвердил версию Geth 1.x");
    const block = await readRpc("eth_getBlockByNumber", () => client.eth.getBlock("latest"));
    console.log("Блок:", String(block.number), "Хеш:", block.hash);
    console.log("Время UTC:", new Date(Number(block.timestamp) * 1000).toISOString());
    if (process.argv.includes("--balance")) {
        const address = process.env.FOUNDER_2;
        if (!Web3.utils.isAddress(address)) throw new Error("Проверь FOUNDER_2");
        const balance = await readRpc("eth_getBalance", () => client.eth.getBalance(address));
        console.log("Баланс ч2:", Web3.utils.fromWei(balance, "ether"), "Sepolia ETH");
    }
}

async function start() {
    if (process.argv.includes("--rpc")) return checkRpc();
    const founders = [1, 2, 3].map(i => {
        const value = process.env["FOUNDER_" + i]?.trim();
        if (!value) throw new Error("Заполни FOUNDER_" + i + " в blockchain/.env");
        if (!Web3.utils.isAddress(value) || /^0x0{40}$/i.test(value)) {
            throw new Error("Некорректный адрес FOUNDER_" + i);
        }
        return Web3.utils.toChecksumAddress(value);
    });
    if (new Set(founders).size !== 3) throw new Error("Нужны три разных адреса");

    const artifact = JSON.parse(readFileSync("artifacts/contracts/dao.sol/DAO.json", "utf8"));
    const build = JSON.parse(readFileSync("artifacts/build-info/" + artifact.buildInfoId + ".json", "utf8"));
    if (build.input.sources["project/contracts/dao.sol"]?.content !== readFileSync("contracts/dao.sol", "utf8")) {
        throw new Error("Сборка устарела. Выполни npx hardhat compile");
    }

    const { abi, bytecode, deployedBytecode } = artifact;
    const web3 = new Web3();
    const deployment = new web3.eth.Contract(abi).deploy({ data: bytecode, arguments: [founders] });
    const config = JSON.stringify({ rpc, founders, abi, deployedBytecode, data: deployment.encodeABI() });
    if (process.argv.includes("--check")) {
        console.log("Адреса и сборка проверены. Данные конструктора подготовлены без отправки.");
        return;
    }

    await checkRpc();

    // Сервер отдаёт только страницу, локальную библиотеку и публичные данные DAO.
    const files = new Map([
        ["/", ["text/html", readFileSync(new URL("./sepolia.html", import.meta.url))]],
        ["/web3.js", ["text/javascript", readFileSync("node_modules/web3/dist/web3.min.js")]],
        ["/dao.json", ["application/json", config]]
    ]);
    const host = "127.0.0.1:8787";
    createServer((req, res) => {
        const file = files.get(req.url);
        if (!file || req.method !== "GET" || req.headers.host !== host) {
            res.writeHead(404).end();
            return;
        }
        res.writeHead(200, {
            "Content-Type": file[0] + "; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Frame-Options": "DENY"
        });
        res.end(file[1]);
    }).listen(8787, "127.0.0.1", () => console.log("Открой http://" + host + " в браузере с MetaMask"));
}

try {
    await start();
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
