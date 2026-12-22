import {
  explorerUrl, getClient, sendAction, switchChain, waitForReceipt, wallet, walletAccounts, walletChain,
} from './connection.js';
import { createCarousel } from './carousel.js';
import { createSchedule } from './calendar.js';
import { loadDao, sameAddress } from './dao.js';
import { createSavedVotes, readLinkedVote, voteLink } from './saved-votes.js';
import { addSnow, addressLink, count, flash, renderCard, shortAddress, updateDeadlines } from './view.js';

const $ = (selector) => document.querySelector(selector);
const list = $('#proposals');
const carousel = createCarousel({ controls: $('#carousel-controls'), list, render: renderList });
const schedule = createSchedule($('#deadlines'));
const search = $('#search');
const sort = $('#sort');
const connect = $('#connect');
const refresh = $('#refresh');
const proposalForm = $('#create-proposal form');
const transferForm = $('#request-transfer form');
const savedVotes = createSavedVotes(renderList);
const state = {
  section: 'vote', filter: 'open', selections: new Map(), snapshot: null,
  account: undefined, chain: undefined, loading: false, sending: false, connecting: false,
  generation: 0, walletGeneration: 0, checkedAt: 0, stale: false, linkedVote: readLinkedVote(),
};

function notify(text = '', { error = false, hash } = {}) {
  const box = $('#notice');
  $('#notice-text').textContent = text;
  const link = $('#notice-link');
  link.hidden = !hash;
  if (hash) link.href = explorerUrl('tx', hash);
  box.classList.toggle('error', error);
  box.hidden = !text;
}

function walletError(error, fallback) {
  switch (Number(error.code)) {
    case 4001: return 'Действие отменено в MetaMask.';
    case -32002: return 'Запрос уже открыт. Проверьте окно MetaMask.';
    case 4900:
    case 4901: return 'MetaMask потерял соединение с сетью.';
    default: return fallback;
  }
}

function canUseWallet() {
  return Boolean(state.account && state.chain === 11155111 && !state.stale);
}

function readViewer() {
  return sameAddress(state.account, state.snapshot?.account)
    ? state.snapshot.organization.viewer : undefined;
}

function renderWallet() {
  const viewer = readViewer();
  const available = viewer ? viewer.power - viewer.reserved : 0n;
  const onSepolia = state.chain === 11155111;
  connect.disabled = state.connecting || state.sending || Boolean(state.account && onSepolia);
  connect.textContent = !wallet?.request ? 'Установить MetaMask'
    : !state.account ? 'Подключить MetaMask' : onSepolia ? shortAddress(state.account) : 'Переключить на Sepolia';

  const line = $('#wallet-state');
  if (!state.account) {
    line.textContent = 'Кошелёк не подключён. Доступен просмотр данных DAO.';
  } else if (!onSepolia) {
    line.textContent = 'Кошелёк подключён к другой сети. Для действий выберите Sepolia.';
  } else if (viewer) {
    const role = viewer.founder ? 'Учредитель' : viewer.member ? 'Участник' : 'Вне текущего состава DAO';
    line.textContent = `${role} · Голоса: ${count(viewer.power)} · В резерве: ${count(viewer.reserved)} · Доступно для передачи: ${count(available)}`;
  } else {
    line.textContent = `Подключён кошелёк ${shortAddress(state.account)}. Загружаем права аккаунта.`;
  }

  $('#create-proposal').hidden = !canUseWallet() || !viewer?.member;
  $('#request-transfer').hidden = !canUseWallet() || !viewer?.founder || available <= 0n;
  $('#available').textContent = `Доступно для передачи: ${count(available)}`;
  refresh.disabled = state.loading || state.sending;
  setActionButtons();
}

function setActionButtons() {
  const disabled = state.loading || state.sending || state.stale;
  for (const button of document.querySelectorAll('.dao-controls form button, .entry form button')) {
    button.disabled = disabled;
  }
}

function renderOrganization() {
  const snapshot = state.snapshot;
  if (!snapshot) return;
  const { organization, entries, block } = snapshot;
  $('#founder-count').textContent = count(organization.founderCount);
  $('#total-power').textContent = count(organization.totalPower);
  $('#open-count').textContent = count(entries.filter(({ kind, closed }) => kind === 'vote' && !closed).length);
  $('#transfer-count').textContent = count(entries.filter(({ kind, closed }) => kind === 'transfer' && !closed).length);
  $('#block-state').textContent = `Блок ${count(block)}${state.stale ? ' · Показаны последние загруженные данные' : ''}`;
  const participants = $('#participants');
  participants.replaceChildren();
  for (const participant of organization.participants) {
    const item = document.createElement('li');
    const role = document.createElement('span');
    role.textContent = `${participant.founder ? 'Учредитель' : 'Участник'} · ${count(participant.power)}`;
    item.append(addressLink(participant.address), role);
    participants.append(item);
  }
  $('#organization').hidden = false;
}

function renderList() {
  const query = search.value.trim().toLowerCase();
  const linked = state.linkedVote !== null;
  $('#shared-vote').hidden = !linked;
  for (const button of document.querySelectorAll('[data-filter]')) {
    button.hidden = button.dataset.filter === 'saved' && state.section !== 'vote';
    button.setAttribute('aria-pressed', String(!linked && button.dataset.filter === state.filter));
  }
  const entries = (state.snapshot?.entries ?? []).filter((entry) => {
    if (linked) return entry.kind === 'vote' && entry.id === state.linkedVote;
    const searchable = `${entry.title} #${entry.id} ${entry.from ?? ''} ${entry.to ?? ''}`.toLowerCase();
    if (entry.kind !== state.section || !searchable.includes(query)) return false;
    if (state.filter === 'saved') return savedVotes.has(entry.id);
    return state.filter === 'all' || entry.closed === (state.filter === 'closed');
  });
  entries.sort((a, b) => sort.value === 'old' ? a.id - b.id : b.id - a.id);

  const visible = carousel.visibleEntries(entries, state.section === 'vote' && state.filter === 'open' && !query && !linked);
  const active = document.activeElement;
  const activeKey = active.closest('.entry')?.dataset.key;
  list.replaceChildren();
  if (visible.length) {
    const ready = canUseWallet() && sameAddress(state.account, state.snapshot.account);
    for (const entry of visible) {
      const key = `${entry.kind}-${entry.id}`;
      const card = renderCard(entry, {
        ready, account: state.account, selection: state.selections.get(key), saved: savedVotes.has(entry.id),
      });
      list.append(card);
      if (key === activeKey) {
        const next = [...card.querySelectorAll('button, input')].find((element) => (
          element.tagName === active.tagName && element.type === active.type
          && element.dataset.action === active.dataset.action && element.value === active.value
          && element.dataset.voteTool === active.dataset.voteTool
        ));
        next?.focus({ preventScroll: true });
      }
    }
  } else {
    const empty = document.createElement('p');
    empty.className = 'empty';
    if (!state.snapshot) {
      empty.textContent = state.loading ? 'Загружаем данные DAO…' : 'Данные DAO пока недоступны.';
    } else if (linked) {
      empty.textContent = 'Голосование по этой ссылке не найдено.';
    } else if (query) {
      empty.textContent = 'По этому запросу ничего не найдено.';
    } else if (state.filter === 'saved') {
      empty.textContent = 'Здесь появятся голосования, добавленные в избранное.';
    } else if (state.section === 'transfer') {
      empty.textContent = 'В этой вкладке пока нет заявок.';
    } else {
      empty.textContent = 'В этой вкладке пока нет голосований.';
    }
    list.append(empty);
  }
  list.setAttribute('aria-busy', String(state.loading));
  setActionButtons();
  tick();
}

function leaveLinkedVote() {
  if (state.linkedVote === null) return;
  state.linkedVote = null;
  const url = new URL(location.href);
  url.searchParams.delete('vote');
  history.replaceState(null, '', url.href);
}

function selectSection(section, filter = 'open', clearSearch = false) {
  leaveLinkedVote();
  if (section !== state.section || filter !== state.filter) carousel.resetPosition();
  state.section = section;
  state.filter = filter;
  for (const button of document.querySelectorAll('[data-section]')) {
    button.setAttribute('aria-pressed', String(button.dataset.section === section));
  }
  if (clearSearch) search.value = '';
  search.placeholder = section === 'transfer' ? 'Поиск по номеру или адресу' : 'Поиск по теме или номеру';
  renderList();
}

function showDeployment(deployment) {
  const viewLink = (selector, type, value) => {
    const link = $(selector);
    link.textContent = value;
    link.href = explorerUrl(type, value);
  };
  viewLink('#contract-link', 'address', deployment.contractAddress);
  viewLink('#block-link', 'block', deployment.blockNumber);
  viewLink('#deploy-link', 'tx', deployment.transactionHash);
  $('#chain-label').textContent = `Ethereum Sepolia (${deployment.chainId})`;
  $('#deployment').hidden = false;
}

async function reload({ quiet = false } = {}) {
  const generation = ++state.generation;
  const account = state.account;
  state.loading = true;
  state.checkedAt = Date.now();
  renderWallet();
  list.setAttribute('aria-busy', 'true');
  if (!state.snapshot) renderList();
  try {
    const client = await getClient();
    if (generation !== state.generation) return;
    savedVotes.useContract(client.deployment.contractAddress);
    showDeployment(client.deployment);
    const snapshot = await loadDao(account);
    if (generation !== state.generation) return;
    state.snapshot = { ...snapshot, account, deployment: client.deployment, receivedAt: Date.now() };
    state.stale = false;
    if ($('#notice').dataset.readFailed) {
      delete $('#notice').dataset.readFailed;
      notify();
    }
  } catch (error) {
    if (generation !== state.generation) return;
    state.stale = true;
    console.warn('DAO data unavailable', error);
    if (!quiet || $('#notice').hidden) {
      notify('Не удалось обновить данные Sepolia. Попробуйте ещё раз.', { error: true });
      $('#notice').dataset.readFailed = 'true';
    }
  } finally {
    if (generation === state.generation) {
      state.loading = false;
      renderOrganization();
      if (state.snapshot) schedule.render(state.snapshot, estimatedChainTime, state.stale);
      renderWallet();
      renderList();
    }
  }
}

async function syncWallet() {
  const generation = ++state.walletGeneration;
  const [accounts, chain] = await Promise.all([walletAccounts(), walletChain()]);
  if (generation !== state.walletGeneration) return;
  const account = accounts[0];
  const changed = account?.toLowerCase() !== state.account?.toLowerCase();
  state.account = account;
  state.chain = chain;
  if (changed) {
    state.selections.clear();
    transferForm.reset();
    proposalForm.reset();
    $('#request-transfer').open = false;
    $('#create-proposal').open = false;
  }
  renderWallet();
  renderList();
  if (changed) await reload({ quiet: true });
}

async function transact(method, args, success, section, button) {
  if (!canUseWallet() || state.loading || state.sending) return;
  const account = state.account;
  state.sending = true;
  renderWallet();
  notify('Подтвердите действие в MetaMask.');
  let hash;
  try {
    const client = await getClient();
    hash = await sendAction(client, account, method, args);
    notify('Транзакция отправлена. Ждём включения в блок.', { hash });
    const receipt = await waitForReceipt(client.web3, hash);
    if (!receipt) {
      notify('Транзакция отправлена. Проверьте её статус в Etherscan.', { hash });
      return;
    }
    if (receipt.status !== 1n) {
      notify('Сеть отклонила транзакцию. Данные DAO не изменились.', { error: true, hash });
      return;
    }
    if (method === 'vote' && button?.isConnected) flash(button);
    notify(success, { hash });
    if (method === 'createProposal') carousel.resetPosition();
    await reload({ quiet: true });
    const { kind, id } = section;
    const entry = state.snapshot?.entries.find((item) => item.kind === kind && item.id === id);
    if (id !== undefined) state.selections.delete(`${kind}-${id}`);
    if (kind === 'vote' && state.linkedVote === id) renderList();
    else selectSection(kind, entry?.closed ? 'closed' : 'open', true);
    return true;
  } catch (error) {
    if (!hash) {
      notify(walletError(error, 'MetaMask не отправил транзакцию. Проверьте права аккаунта и баланс Sepolia ETH.'), { error: true });
    } else {
      notify('Транзакция отправлена. Статус пока не получен.', { hash });
    }
  } finally {
    state.sending = false;
    renderWallet();
  }
}

function estimatedChainTime() {
  return state.snapshot.chainTime + Date.now() - state.snapshot.receivedAt;
}

function tick() {
  if (!state.snapshot) return;
  return updateDeadlines($('#main'), estimatedChainTime());
}

addSnow($('#snowfall'));
connect.addEventListener('click', async () => {
  if (!wallet?.request) {
    window.open('https://metamask.io/download/', '_blank', 'noopener,noreferrer');
    return;
  }
  state.connecting = true;
  renderWallet();
  try {
    if (state.account) await switchChain();
    else await walletAccounts(true);
    await syncWallet();
  } catch (error) {
    notify(walletError(error, 'Не удалось подключить кошелёк. Проверьте MetaMask.'), { error: true });
  } finally {
    state.connecting = false;
    renderWallet();
  }
});

refresh.addEventListener('click', () => reload());
for (const button of document.querySelectorAll('[data-section]')) {
  button.addEventListener('click', () => selectSection(button.dataset.section, 'open', true));
}
for (const button of document.querySelectorAll('[data-filter]')) {
  button.addEventListener('click', () => selectSection(state.section, button.dataset.filter));
}
search.addEventListener('input', () => {
  leaveLinkedVote();
  renderList();
});
$('#back-to-votes').addEventListener('click', () => {
  selectSection('vote', 'open', true);
  $('[data-filter="open"]').focus();
});
sort.addEventListener('change', () => {
  carousel.resetPosition();
  renderList();
});

$('#copy-contract').addEventListener('click', async () => {
  try {
    const { deployment } = await getClient();
    await navigator.clipboard.writeText(deployment.contractAddress);
    const button = $('#copy-contract');
    button.textContent = 'Скопировано';
    setTimeout(() => { button.textContent = 'Копировать'; }, 1800);
  } catch {
    notify('Не удалось скопировать адрес. Его можно выделить в блоке контракта.', { error: true });
  }
});

list.addEventListener('change', ({ target }) => {
  if (target.name === 'option') state.selections.set(target.closest('.entry').dataset.key, target.value);
});
list.addEventListener('submit', (event) => {
  event.preventDefault();
  const [kind, id] = event.target.closest('.entry').dataset.key.split('-');
  const option = new FormData(event.target).get('option');
  if (kind === 'vote' && option === null) return;
  const transfer = kind === 'transfer';
  transact(transfer ? 'approveVoteTransfer' : 'vote', transfer ? [id] : [id, option],
    transfer ? 'Одобрение записано.' : 'Голос записан.', { kind, id: Number(id) }, event.submitter);
});
list.addEventListener('click', (event) => {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const id = Number(button.closest('.entry').dataset.key.split('-')[1]);
  const execute = button.dataset.action === 'execute';
  transact(execute ? 'executeVoteTransfer' : 'cancelVoteTransfer', [id],
    execute ? 'Передача выполнена. Состав DAO обновлён.' : 'Заявка отменена. Голоса освобождены.',
    { kind: 'transfer', id }, button);
});

list.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-vote-tool]');
  if (!button) return;
  const card = button.closest('.entry');
  const id = Number(card.dataset.key.split('-')[1]);

  if (button.dataset.voteTool === 'save') {
    savedVotes.toggle(id);
    renderList();
    if (!card.isConnected && state.filter === 'saved' && document.activeElement === document.body) {
      $('[data-filter="saved"]').focus();
    }
    return;
  }

  const url = voteLink(id);
  const feedback = card.querySelector('.copy-feedback');
  try {
    await navigator.clipboard.writeText(url);
    feedback.textContent = 'Ссылка скопирована.';
  } catch {
    const field = card.querySelector('.copy-fallback');
    field.value = url;
    field.hidden = false;
    field.focus();
    field.select();
    feedback.textContent = 'Ссылка готова для копирования.';
  }
});

proposalForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const data = new FormData(proposalForm);
  const title = data.get('description').trim();
  const options = data.get('options').split(/\r?\n/).map((option) => option.trim()).filter(Boolean);
  if (!title || options.length < 2 || new Set(options.map((option) => option.toLowerCase())).size !== options.length) {
    notify('Укажите тему и хотя бы два разных варианта ответа.', { error: true });
    return;
  }
  if (await transact('createProposal', [title, options, data.get('duration')], 'Голосование создано.',
    { kind: 'vote' }, event.submitter)) {
    proposalForm.reset();
    $('#create-proposal').open = false;
  }
});

transferForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const data = new FormData(transferForm);
  const to = data.get('recipient').trim();
  const amount = data.get('amount');
  const viewer = readViewer();
  if (!viewer) return;
  if (/^0x0{40}$/i.test(to) || sameAddress(to, state.account)
      || state.snapshot.organization.participants.some(({ address }) => sameAddress(to, address))) {
    notify('Укажите ненулевой адрес нового участника DAO.', { error: true });
    return;
  }
  if (BigInt(amount) > viewer.power - viewer.reserved) {
    notify('Столько голосов сейчас недоступно для передачи.', { error: true });
    return;
  }
  if (!state.snapshot.entries.some((entry) => entry.kind === 'transfer' && !entry.closed && sameAddress(entry.to, to))) {
    if (await transact('requestVoteTransfer', [to, amount], 'Заявка создана. Голоса зарезервированы.',
      { kind: 'transfer' }, event.submitter)) {
      transferForm.reset();
      $('#request-transfer').open = false;
    }
  } else {
    notify('Для этого адреса уже открыта заявка.', { error: true });
  }
});

setInterval(() => {
  const expired = tick();
  carousel.advanceIfDue(state.loading || state.sending || state.stale);
  const interval = expired ? 12000 : 45000;
  if (!document.hidden && !state.loading && !state.sending && Date.now() - state.checkedAt >= interval) {
    reload({ quiet: true });
  }
}, 1000);

reload();
if (wallet?.request) {
  const update = () => syncWallet().catch(() => {
    notify('Не удалось прочитать состояние MetaMask.', { error: true });
  });
  wallet.on?.('accountsChanged', update);
  wallet.on?.('chainChanged', update);
  update();
}
