const http = require('node:http');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const host = '127.0.0.1';
const port = Number(process.env.DAO_TEST_PORT || 8081);
if (!Number.isInteger(port) || port < 1 || port > 65535 || port === 8080) {
  throw new Error('Выберите свободный порт от 1 до 65535, кроме 8080 (основной DAO).');
}

const read = name => readFileSync(join(__dirname, 'frontend', name), 'utf8');
// ABI одинаковый. Конфигурация основного DAO на диске не меняется.
const deployment = {
  chainId: 11155111,
  contractAddress: '0x4fbD99D0dF7Eafc54e7107561d48b55Ba7A33aa1',
  transactionHash: '0xfe69e5e11329d2140c19c24ecf930e84c94eb160b05ef50efe56c52eb17c3dec',
  blockNumber: 12387929,
  abi: JSON.parse(read('dao.sepolia.json')).abi,
};

const html = read('index.html')
  .replaceAll('Голосования DAO', 'Тестовый DAO')
  .replace('>Sepolia</span>', '>ТЕСТ · Sepolia</span>')
  .replace('Решения участников и передача голосов', 'Отдельный контракт · 0x4fbD…3aa1 · Транзакции в Sepolia');
const css = read('styles.css') + `
.site-header { border-bottom: 4px solid #d97706; }
.site-header .badge { background: #ffdf97; color: #602d00; font-weight: 700; }
`;

// В браузер попадают только файлы фронтенда из списка.
const files = new Map([
  ['/', ['text/html', html]],
  ['/index.html', ['text/html', html]],
  ['/dao.sepolia.json', ['application/json', JSON.stringify(deployment)]],
  ['/styles.css', ['text/css', css]],
]);
for (const name of ['app.js', 'calendar.js', 'carousel.js', 'connection.js', 'dao.js', 'saved-votes.js', 'view.js']) {
  files.set('/' + name, ['text/javascript', read(name)]);
}

const server = http.createServer((req, res) => {
  const file = files.get(req.url.split('?')[0]);
  if (!file || req.headers.host !== host + ':' + port || !['GET', 'HEAD'].includes(req.method)) {
    return res.writeHead(404).end();
  }
  res.writeHead(200, {
    'Content-Type': file[0] + '; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
  });
  res.end(file[1]);
});

server.on('error', error => {
  console.error(error.code === 'EADDRINUSE'
    ? 'Порт ' + port + ' занят. Остановите предыдущий сервер или задайте DAO_TEST_PORT.'
    : error.message);
  process.exitCode = 1;
});
server.listen(port, host, () => {
  console.log('Тестовый DAO · Sepolia · ' + deployment.contractAddress);
  console.log('Откройте http://' + host + ':' + port + '/ в браузере с MetaMask.');
  console.log('Для остановки нажмите Ctrl+C.');
});
