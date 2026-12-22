const publicRpc = 'https://eth-sepolia.api.onfinality.io/public';
const explorer = 'https://sepolia.etherscan.io';
const sep = 11155111;
export const wallet = window.ethereum?.providers?.find((provider) => provider.isMetaMask)
  ?? window.ethereum;

const hexAddress = /^0x[0-9a-f]{40}$/i;
const hexHash = /^0x[0-9a-f]{64}$/i;
let clientRequest;

export function explorerUrl(type, value) {
  return `${explorer}/${type}/${value}`;
}

export function walletAccounts(connect = false) {
  return wallet.request({ method: connect ? 'eth_requestAccounts' : 'eth_accounts' });
}

export function walletChain() {
  return wallet.request({ method: 'eth_chainId' }).then((id) => Number(id));
}

export async function switchChain() {
  const chainId = `0x${sep.toString(16)}`;
  try {
    await wallet.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] });
  } catch (error) {
    if (Number(error.code) !== 4902) throw error;
    await wallet.request({
      method: 'wallet_addEthereumChain',
      params: [{
        chainId, chainName: 'Sepolia', rpcUrls: [publicRpc],
        nativeCurrency: { name: 'Sepolia ETH', symbol: 'ETH', decimals: 18 },
        blockExplorerUrls: [explorer],
      }],
    });
    if (await walletChain() !== sep) {
      await wallet.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] });
    }
  }
}

function loadWeb3() {
  if (window.Web3) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/web3@4.16.0/dist/web3.min.js';
    script.integrity = 'sha384-Ptk2PWqkZWMoP7ivsQOoijqfM5hQC4AgIEmQ+WUgk2OY5eNAmVLXunFrfpnZhmkb';
    script.crossOrigin = 'anonymous';
    script.onload = resolve;
    script.onerror = () => {
      script.remove();
      reject(new Error('Не удалось загрузить Web3.js. Повторите обновление.'));
    };
    document.head.append(script);
  });
}

async function createClient() {
  const [, deployment] = await Promise.all([
    loadWeb3(),
    fetch(new URL('dao.sepolia.json', import.meta.url)).then((response) => {
      if (!response.ok) throw new Error('Не удалось загрузить dao.sepolia.json.');
      return response.json();
    }),
  ]);
  if (deployment.chainId !== sep || !hexAddress.test(deployment.contractAddress)
      || !hexHash.test(deployment.transactionHash) || !Number.isSafeInteger(deployment.blockNumber)
      || deployment.blockNumber < 1 || !Array.isArray(deployment.abi)) {
    throw new Error('Проверьте параметры развёртывания в dao.sepolia.json.');
  }
  const provider = new window.Web3.providers.HttpProvider(publicRpc);
  // При сетевой ошибке Chrome или ограничении запросов OnFinality повторяем только чтение через dRPC.
  const backup = new window.Web3.providers.HttpProvider('https://sepolia.drpc.org');
  const request = provider.request.bind(provider);
  provider.request = async (payload, ...options) => {
    try {
      return await request(payload, ...options);
    } catch (error) {
      if ((error.statusCode !== 429 && error.message !== 'Failed to fetch') || !/^(web3_clientVersion|eth_(call|get|chainId|blockNumber))/.test(payload.method)) {
        throw error;
      }
      return backup.request(payload, ...options);
    }
  };
  const web3 = new window.Web3(provider);
  const [chainId, code] = await Promise.all([
    web3.eth.getChainId(),
    web3.eth.getCode(deployment.contractAddress),
  ]);
  if (chainId !== BigInt(sep) || !code || code === '0x') {
    throw new Error('В Sepolia не найден контракт по адресу из dao.sepolia.json.');
  }
  const contract = new web3.eth.Contract(deployment.abi, deployment.contractAddress);
  return { deployment, web3, methods: contract.methods };
}

export function getClient() {
  clientRequest ??= createClient().catch((error) => {
    clientRequest = undefined;
    throw error;
  });
  return clientRequest;
}

export async function sendAction(client, account, method, args) {
  const [chainId, accounts] = await Promise.all([walletChain(), walletAccounts()]);
  if (chainId !== sep) throw new Error('Переключите MetaMask на Sepolia.');
  if (accounts[0]?.toLowerCase() !== account.toLowerCase()) {
    throw new Error('Аккаунт MetaMask сменился. Выберите действие заново.');
  }
  const data = client.methods[method](...args).encodeABI();
  const tx = { from: account, to: client.deployment.contractAddress, data, value: '0x0' };
  return wallet.request({ method: 'eth_sendTransaction', params: [tx] });
}

export async function waitForReceipt(web3, hash) {
  for (let attempt = 0; attempt < 45; attempt++) {
    try {
      const receipt = await web3.eth.getTransactionReceipt(hash);
      if (receipt) return receipt;
    } catch (error) {
      if (error.code !== 430 && error.name !== 'TransactionNotFound') throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 4000));
  }
  return null;
}
