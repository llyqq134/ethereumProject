import { getClient } from './connection.js';

export function sameAddress(a, b) {
  return Boolean(a && b && a.toLowerCase() === b.toLowerCase());
}

async function readOrganization(methods, read, account) {
  const [members, founders, totalPower] = await Promise.all([
    read(methods.getMembers()),
    read(methods.getFounders()),
    read(methods.totalVotingPower()),
  ]);
  const participants = await Promise.all(members.map(async (address) => ({
    address,
    founder: founders.some((founder) => sameAddress(founder, address)),
    power: await read(methods.getVotingPower(address)),
  })));

  let viewer;
  if (account) {
    const participant = participants.find(({ address }) => sameAddress(address, account));
    const power = participant?.power ?? 0n;
    const reserved = await read(methods.reservedVotingPower(account));
    viewer = { member: Boolean(participant), founder: participant?.founder, power, reserved };
  }

  return { participants, totalPower, viewer, founderCount: founders.length };
}

async function readProposal(methods, read, id, account) {
  const [info, closed] = await Promise.all([
    read(methods.getProposalInfo(id)),
    read(methods.isProposalFinished(id)),
  ]);
  let choices;
  let weights;
  let weight = 0n;
  let voted = false;

  if (closed) {
    const results = await read(methods.getResults(id));
    choices = results.options;
    weights = results.results;
  } else {
    [choices, weight, voted] = await Promise.all([
      read(methods.getProposalOptions(id)),
      account ? read(methods.snapshotVotingPower(id, account)) : 0n,
      account ? read(methods.hasVoted(id, account)) : false,
    ]);
  }

  return {
    id, kind: 'vote', title: info.description, closed, weight, voted,
    deadline: Number(info.deadline) * 1000,
    votedCount: info.votesCast,
    eligible: info.eligibleVoters,
    options: choices.map((label, index) => ({ label, votes: weights?.[index] })),
  };
}

async function readTransfer(methods, read, id, account) {
  const transfer = await read(methods.getVoteTransfer(id));
  const closed = transfer.executed || transfer.cancelled;
  const ready = transfer.approvedPower * 2n > transfer.totalFounderPower;
  let weight = 0n;
  let voted = false;
  if (!closed && account) {
    [weight, voted] = await Promise.all([
      read(methods.transferApprovalPower(id, account)),
      read(methods.hasApproved(id, account)),
    ]);
  }
  return {
    ...transfer,
    id, kind: 'transfer', title: `Заявка на передачу №${id}`, closed, ready, weight, voted,
    canCancel: !closed && sameAddress(account, transfer.from),
  };
}

async function readEntries({ methods }, read, account) {
  const [proposalCount, transferCount] = await Promise.all([
    read(methods.getProposalCount()),
    read(methods.transferCount()),
  ]);
  const entries = [];
  // Small groups keep the browser from opening a request for every card at once.
  const count = Number(proposalCount + transferCount);
  for (let start = 0; start < count; start += 5) {
    const group = [];
    for (let i = start; i < Math.min(start + 5, count); i++) {
      group.push(i < Number(proposalCount)
        ? readProposal(methods, read, i, account)
        : readTransfer(methods, read, i - Number(proposalCount) + 1, account));
    }
    entries.push(...await Promise.all(group));
  }
  return entries;
}

export async function loadDao(account) {
  const client = await getClient();
  const block = await client.web3.eth.getBlock('latest', false);
  const read = (method) => method.call({}, block.number);
  const [organization, entries] = await Promise.all([
    readOrganization(client.methods, read, account),
    readEntries(client, read, account),
  ]);
  return { organization, entries, block: block.number, chainTime: Number(block.timestamp) * 1000 };
}
