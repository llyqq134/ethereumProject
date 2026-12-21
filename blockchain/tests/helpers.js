import { artifacts, network } from "hardhat";
import { Web3 } from "web3";

export async function setupDAO(t) {
    const connection = await network.create();
    t.after(() => connection.close());

    const web3 = new Web3(connection.provider);
    const accounts = await web3.eth.getAccounts();
    const founders = accounts.slice(0, 3);
    const { abi, bytecode } = await artifacts.readArtifact("DAO");

    async function deploy(addresses = founders) {
        const contract = new web3.eth.Contract(abi);
        return contract.deploy({
            data: bytecode,
            arguments: [addresses] 
        }).send({ from: accounts[0], gas: 6_000_000 });
    }

    return { web3, accounts, founders, deploy };
}
