import { explorerUrl } from './connection.js';

const numbers = new Intl.NumberFormat('ru-RU');
const dates = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' });
export const formatDeadline = (time) => dates.format(time);
const percent = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });
export const count = (value) => numbers.format(value);
export const shortAddress = (address) => `${address.slice(0, 6)}…${address.slice(-4)}`;
const proposalTemplate = document.querySelector('#proposal-template');
const optionTemplate = document.querySelector('#option-template');

function share(amount, total) {
  return total ? Number(amount * 1000n / total) / 10 : 0;
}

export function addressLink(address, compact = false) {
  const link = document.createElement('a');
  link.href = explorerUrl('address', address);
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = compact ? shortAddress(address) : address;
  if (compact) link.title = address;
  return link;
}

function resultText(options, total, highest) {
  if (!total) return 'Итог: никто не проголосовал';
  const leaders = options.filter((option) => option.votes === highest).map((option) => option.label);
  const label = leaders.length === 1 ? 'Победил вариант' : 'Ничья';
  return `${label}: ${leaders.join(' / ')} · ${count(highest)} из ${count(total)} голосов (${percent.format(share(highest, total))}%)`;
}

function voteDetails(card, entry, interactive, selection) {
  const detail = card.querySelector('.entry-detail');
  detail.append(`Проголосовали ${count(entry.votedCount)} из ${count(entry.eligible)} участников`);
  if (Number.isFinite(new Date(entry.deadline).getTime())) {
    detail.append(` · Срок до ${formatDeadline(entry.deadline)}`);
    if (!entry.closed) {
      const timer = document.createElement('span');
      timer.dataset.deadline = entry.deadline;
      detail.append(timer);
    }
  }

  let highest = 0n;
  let total = 0n;
  if (entry.closed) {
    for (const { votes } of entry.options) {
      total += votes;
      if (votes > highest) highest = votes;
    }
    const result = card.querySelector('.result');
    result.textContent = resultText(entry.options, total, highest);
    result.hidden = false;
  }

  card.querySelector('fieldset').hidden = false;
  const options = card.querySelector('.options');
  entry.options.forEach(({ label, votes }, index) => {
    const option = optionTemplate.content.cloneNode(true);
    const input = option.querySelector('input');
    input.value = index;
    input.checked = String(index) === selection;
    input.hidden = !interactive;
    input.disabled = !interactive;
    option.querySelector('.option-name').textContent = label;
    if (entry.closed) {
      const portion = share(votes, total);
      option.querySelector('.vote-count').textContent = `${count(votes)} · ${percent.format(portion)}%`;
      const progress = option.querySelector('progress');
      progress.hidden = false;
      progress.value = portion;
      progress.setAttribute('aria-label', `Доля голосов за вариант «${label}»`);
      option.querySelector('.option').classList.toggle('leading-option', total > 0n && votes === highest);
    }
    options.append(option);
  });
}

function transferDetails(card, entry) {
  const detail = card.querySelector('.entry-detail');
  detail.append(`${count(entry.amount)} голосов · От `,
    addressLink(entry.from, true), ' к ', addressLink(entry.to, true));
  const portion = share(entry.approvedPower, entry.totalFounderPower);
  const minimum = entry.totalFounderPower / 2n + 1n;
  const area = card.querySelector('.progress-area');
  area.hidden = false;
  area.querySelector('p').textContent =
    `Одобрено ${count(entry.approvedPower)} из ${count(entry.totalFounderPower)} голосов (${percent.format(portion)}%). Для передачи нужно ${count(minimum)}.`;
  const progress = area.querySelector('progress');
  progress.value = portion;
  progress.setAttribute('aria-label', 'Доля голосов за передачу');
}

export function renderCard(entry, context) {
  const card = proposalTemplate.content.firstElementChild.cloneNode(true);
  const transfer = entry.kind === 'transfer';
  const interactive = !entry.closed && context.ready && entry.weight > 0n && !entry.voted;
  card.dataset.key = `${entry.kind}-${entry.id}`;
  const badge = card.querySelector('.entry-status');
  badge.textContent = transfer
    ? (entry.cancelled ? 'Отменена' : entry.executed ? 'Выполнена' : entry.ready ? 'Одобрена' : 'На одобрении')
    : (entry.closed ? 'Завершено' : 'Открыто');
  badge.classList.toggle('done', entry.closed || entry.ready);
  card.querySelector('.entry-id').textContent = transfer ? `Передача #${entry.id}` : `Голосование #${entry.id}`;
  card.querySelector('h2').textContent = entry.title;

  if (transfer) transferDetails(card, entry);
  else voteDetails(card, entry, interactive, context.selection);

  const submit = card.querySelector('[type="submit"]');
  if (!transfer) {
    card.querySelector('.vote-tools').hidden = false;
    const save = card.querySelector('[data-vote-tool="save"]');
    save.setAttribute('aria-pressed', String(context.saved));
    save.textContent = context.saved ? 'В избранном' : 'В избранное';
  }
  submit.hidden = !interactive;
  submit.textContent = transfer ? 'Одобрить' : 'Проголосовать';
  card.querySelector('[data-action="execute"]').hidden = !(transfer && !entry.closed && entry.ready && context.ready);
  card.querySelector('[data-action="cancel"]').hidden = !(transfer && entry.canCancel && context.ready);
  if (!entry.closed) {
    const status = card.querySelector('.vote-status');
    if (!context.account) status.textContent = 'Подключите MetaMask для действий.';
    else if (!context.ready) status.textContent = 'Для действий переключите кошелёк на Sepolia.';
    else if (entry.voted) status.textContent = transfer ? 'Вы уже одобрили эту заявку.' : 'Ваш голос учтён.';
    else if (interactive) status.textContent = `Ваш вес в этой записи — ${count(entry.weight)}.`;
    else if (!transfer) status.textContent = 'У этого адреса нет права голоса в данном голосовании.';
    else if (!entry.canCancel && !entry.ready) status.textContent = 'У этого адреса нет права одобрения заявки.';
  }

  return card;
}

export function updateDeadlines(root, time) {
  let expired = false;
  for (const label of root.querySelectorAll('[data-deadline]')) {
    const seconds = Math.ceil((Number(label.dataset.deadline) - time) / 1000);
    if (seconds <= 0) {
      label.textContent = ' · Проверяем итоги по блоку';
      expired = true;
      continue;
    }
    const unit = seconds >= 86400 ? [86400, 'дн.'] : seconds >= 3600 ? [3600, 'ч'] : [60, 'мин'];
    const left = seconds >= 60 ? `${Math.ceil(seconds / unit[0])} ${unit[1]}` : `${seconds} с`;
    label.textContent = ` · Осталось примерно ${left}`;
  }
  return expired;
}

export function addSnow(root) {
  for (let i = 0; i < 22; i++) {
    const flake = document.createElement('span');
    flake.style.setProperty('--left', `${(i * 29 + 3) % 100}%`);
    flake.style.setProperty('--duration', `${19 + i % 7}s`);
    flake.style.setProperty('--delay', `-${(i * 7 + 2) % 19}s`);
    if (i % 3 === 0) flake.className = 'desktop-flake';
    root.append(flake);
  }
}

export function flash(button) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const rect = button.getBoundingClientRect();
  const sparks = document.createElement('div');
  sparks.className = 'vote-sparks';
  sparks.setAttribute('aria-hidden', 'true');
  sparks.style.left = `${rect.left + rect.width / 2}px`;
  sparks.style.top = `${rect.top + rect.height / 2}px`;
  for (let i = 0; i < 10; i++) {
    const spark = document.createElement('span');
    spark.style.setProperty('--angle', `${i * 36}deg`);
    sparks.append(spark);
  }
  document.body.append(sparks);
  setTimeout(() => sparks.remove(), 950);
}
