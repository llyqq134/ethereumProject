import { voteLink } from './saved-votes.js';
import { formatDeadline } from './view.js';

const encoder = new TextEncoder();
const calendarDate = (time) => new Date(time).toISOString().replace(/[-:]|\.\d{3}/g, '');

function calendarText(value) {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[\\,;]/g, '\\$&')
    .replace(/\r\n|\r|\n/g, '\\n');
}

function foldLine(line) {
  let folded = '';
  let bytes = 0;
  for (const character of line) {
    const size = encoder.encode(character).length;
    if (bytes + size > 75) {
      folded += '\r\n ';
      bytes = 1;
    }
    folded += character;
    bytes += size;
  }
  return folded;
}

function calendarEvent(entry, deployment) {
  const uid = `dao-${deployment.chainId}-${deployment.contractAddress.toLowerCase()}-${entry.id}@ethereumproject`;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//EthereumProject//DAO Voting//RU',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${calendarDate(Date.now())}`,
    `DTSTART:${calendarDate(entry.deadline)}`,
    'TRANSP:TRANSPARENT',
    `SUMMARY:${calendarText(`DAO — срок голосования: ${entry.title}`)}`,
    `DESCRIPTION:${calendarText(`Откройте голосование №${entry.id}: ${voteLink(entry.id)}`)}`,
    'BEGIN:VALARM',
    'TRIGGER:-PT15M',
    'ACTION:DISPLAY',
    'DESCRIPTION:До окончания голосования DAO осталось 15 минут.',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.map(foldLine).join('\r\n') + '\r\n';
}

function downloadReminder(entry, deployment) {
  const file = new Blob([calendarEvent(entry, deployment)], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(file);
  const download = document.createElement('a');
  download.href = url;
  download.download = `dao-vote-${entry.id}.ics`;
  download.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function createSchedule(panel) {
  const list = panel.querySelector('ul');
  const feedback = panel.querySelector('[role="status"]');
  let upcoming = [];
  let deployment;
  let currentTime = () => 0;

  list.addEventListener('click', (event) => {
    const button = event.target.closest('[data-reminder]');
    if (!button) return;
    const entry = upcoming.find(({ id }) => id === Number(button.dataset.reminder));
    if (!entry || entry.deadline <= currentTime()) {
      feedback.textContent = 'Срок этого голосования уже истёк.';
      return;
    }
    downloadReminder(entry, deployment);
    feedback.textContent = 'Файл .ics готов. Импортируйте его в календарь.';
  });

  return {
    render(snapshot, clock, stale) {
      currentTime = clock;
      deployment = snapshot.deployment;
      const focusedReminder = document.activeElement?.dataset.reminder;
      const focusedLink = document.activeElement?.dataset.voteLink;
      const time = clock();
      upcoming = snapshot.entries.filter(({ kind, closed, deadline }) => (
        kind === 'vote' && !closed && deadline > time && new Date(deadline).getUTCFullYear() <= 9999
      )).sort((a, b) => a.deadline - b.deadline || a.id - b.id);
      panel.hidden = upcoming.length === 0;
      list.replaceChildren();

      for (const entry of upcoming) {
        const row = document.createElement('li');
        const body = document.createElement('div');
        const link = document.createElement('a');
        link.href = voteLink(entry.id);
        link.dataset.voteLink = entry.id;
        link.textContent = entry.title;

        const detail = document.createElement('p');
        detail.className = 'details';
        const date = document.createElement('time');
        date.dateTime = new Date(entry.deadline).toISOString();
        date.textContent = formatDeadline(entry.deadline);
        const timer = document.createElement('span');
        timer.dataset.deadline = entry.deadline;
        detail.append(date, timer);

        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'secondary small';
        button.dataset.reminder = entry.id;
        button.disabled = stale;
        button.textContent = 'В календарь';
        button.setAttribute('aria-label', `В календарь: ${entry.title}`);

        body.append(link, detail);
        row.append(body, button);
        list.append(row);
        if (button.dataset.reminder === focusedReminder) button.focus({ preventScroll: true });
        if (link.dataset.voteLink === focusedLink) link.focus({ preventScroll: true });
      }
    },
  };
}
