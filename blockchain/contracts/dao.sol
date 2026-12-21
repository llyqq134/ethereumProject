 // SPDX-License-Identifier: MIT
pragma solidity ^0.8.39;

contract DAO {
    address[] private members;

    mapping(address => uint256) public votingPower;
    mapping(address => bool) public isMember;

    uint256 public totalVotingPower;

    mapping(address => bool) public isFounder;
    address[] private founders;

    struct VoteTransfer {
        address from;
        address to;
        uint256 amount;
        uint256 approvedPower;
        uint256 totalFounderPower;
        bool executed;
        bool cancelled;
    }

    uint256 public transferCount;

    mapping(address => uint256) public reservedVotingPower;
    mapping(address => bool) public pendingRecipient;
    mapping(uint256 => VoteTransfer) private voteTransfers;
    mapping(uint256 => mapping(address => uint256)) public transferApprovalPower;
    mapping(uint256 => mapping(address => bool)) public hasApproved;

    struct Proposal {
        string description;
        string[] options;
        uint256 deadline;
        uint256 votesCast;
        uint256 eligibleVoters;
        bool finalized;
    }

    Proposal[] private proposals;

    mapping(uint256 => mapping(address => bool)) public hasVoted;
    mapping(uint256 => mapping(address => uint256)) public snapshotVotingPower;
    mapping(uint256 => mapping(uint256 => uint256)) private optionVotes;

    event MemberAdded(address indexed member, uint256 votes);
    event FounderAdded(address indexed founder, uint256 votes);
    event FounderRemoved(address indexed founder);
    event ProposalCreated(uint256 indexed proposalId, string description);
    event VoteCast(uint256 indexed proposalId, address indexed voter, uint256 option, uint256 weight);
    event ProposalFinalized(uint256 indexed proposalId);
    event VoteTransferRequested(
        uint256 indexed transferId,
        address indexed from,
        address indexed to,
        uint256 amount
    );

    event VoteTransferApproved(
        uint256 indexed transferId,
        address indexed founder,
        uint256 weight
    );

    event VoteTransferExecuted(
        uint256 indexed transferId,
        address indexed from,
        address indexed to,
        uint256 amount
    );

    constructor(address[3] memory founderAddresses) {
        uint256[3] memory initialVotes = [uint256(40), 35, 25];

        for (uint256 i = 0; i < founderAddresses.length; i++) {
            address founder = founderAddresses[i];

            require(founder != address(0), "Zero address");
            require(!isMember[founder], "Duplicate founder");

            members.push(founder);
            founders.push(founder);

            isMember[founder] = true;
            isFounder[founder] = true;

            votingPower[founder] = initialVotes[i];
            totalVotingPower += initialVotes[i];

            emit MemberAdded(founder, initialVotes[i]);
            emit FounderAdded(founder, initialVotes[i]);
        }
    }

    function getMembers() public view returns (address[] memory) {
        return members;
    }

    function getVotingPower(address member) public view returns (uint256) {
        return votingPower[member];
    }

    // Возвращает актуальный список учредителей, имеющих ненулевой статус учредителя.
    function getFounders() public view returns (address[] memory) {
        return founders;
    }

    // Создание предложения
    function createProposal(
        string memory description,
        string[] memory options,
        uint256 duration
    ) public returns (uint256) {
        require(isMember[msg.sender], "Not a member");
        require(options.length >= 2, "At least 2 options");
        require(duration > 0, "Invalid duration");

        uint256 proposalId = proposals.length;

        Proposal storage proposal = proposals.push();
        proposal.description = description;
        proposal.deadline = block.timestamp + duration;
        proposal.eligibleVoters = members.length;

        for (uint256 i = 0; i < options.length; i++) {
            proposal.options.push(options[i]);
        }

        // Сохраняем количество голосов каждого участника
        for (uint256 i = 0; i < members.length; i++) {
            snapshotVotingPower[proposalId][members[i]] = votingPower[members[i]];
        }

        emit ProposalCreated(proposalId, description);

        return proposalId;
    }

    // Голосование
    function vote(uint256 proposalId, uint256 option) public {
        require(proposalId < proposals.length, "Proposal not found");

        Proposal storage proposal = proposals[proposalId];

        require(!proposal.finalized, "Proposal finalized");
        require(block.timestamp < proposal.deadline, "Voting ended");
        require(snapshotVotingPower[proposalId][msg.sender] > 0, "Not eligible");
        require(!hasVoted[proposalId][msg.sender], "Already voted");
        require(option < proposal.options.length, "Invalid option");

        uint256 weight = snapshotVotingPower[proposalId][msg.sender];

        hasVoted[proposalId][msg.sender] = true;
        optionVotes[proposalId][option] += weight;
        proposal.votesCast++;

        emit VoteCast(proposalId, msg.sender, option, weight);

        // Если проголосовали все участники, завершаем голосование
        if (proposal.votesCast == proposal.eligibleVoters) {
            proposal.finalized = true;
            emit ProposalFinalized(proposalId);
        }
    }

    // Завершение голосования после установленного срока
    function finalizeProposal(uint256 proposalId) public {
        require(proposalId < proposals.length, "Proposal not found");

        Proposal storage proposal = proposals[proposalId];

        require(!proposal.finalized, "Already finalized");
        require(
            block.timestamp >= proposal.deadline ||
            proposal.votesCast == proposal.eligibleVoters,
            "Voting is still active"
        );

        proposal.finalized = true;

        emit ProposalFinalized(proposalId);
    }

    // Получение результатов
    function getResults(
        uint256 proposalId
    ) public view returns (string[] memory options, uint256[] memory results) {
        require(proposalId < proposals.length, "Proposal not found");

        Proposal storage proposal = proposals[proposalId];

        require(
            proposal.finalized || block.timestamp >= proposal.deadline,
            "Voting is still active"
        );

        options = proposal.options;
        results = new uint256[](options.length);

        for (uint256 i = 0; i < options.length; i++) {
            results[i] = optionVotes[proposalId][i];
        }
    }

    // Голосование считается завершённым после дедлайна или голосования всех участников,
    // даже если никто ещё не отправил транзакцию finalizeProposal().
    function isProposalFinished(uint256 proposalId) public view returns (bool) {
        require(proposalId < proposals.length, "Proposal not found");

        Proposal storage proposal = proposals[proposalId];

        return (
            proposal.finalized ||
            block.timestamp >= proposal.deadline ||
            proposal.votesCast == proposal.eligibleVoters
        );
    }

    function getProposalCount() public view returns (uint256) {
        return proposals.length;
    }

    function getProposalOptions(
        uint256 proposalId
    ) public view returns (string[] memory) {
        require(proposalId < proposals.length, "Proposal not found");

        return proposals[proposalId].options;
    }

    function getProposalInfo(
        uint256 proposalId
    ) public view returns (
        string memory description,
        uint256 deadline,
        uint256 votesCast,
        uint256 eligibleVoters,
        bool finalized
    ) {
        require(proposalId < proposals.length, "Proposal not found");

        Proposal storage proposal = proposals[proposalId];

        return (
            proposal.description,
            proposal.deadline,
            proposal.votesCast,
            proposal.eligibleVoters,
            proposal.finalized
        );
    }

    // Создание заявки на передачу голосов
    function requestVoteTransfer(
        address recipient,
        uint256 amount
    ) public returns (uint256) {
        require(isFounder[msg.sender], "Not a founder");
        require(isMember[msg.sender], "Not a member");
        require(recipient != address(0), "Zero address");
        require(recipient != msg.sender, "Cannot transfer to self");
        require(!isMember[recipient], "Already a member");
        require(amount > 0, "Amount must be positive");
        require(
            votingPower[msg.sender] - reservedVotingPower[msg.sender] >= amount,
            "Not enough available votes"
        );
        require(!pendingRecipient[recipient], "Recipient has pending transfer");

        uint256 founderPower;

        for (uint256 i = 0; i < founders.length; i++) {
            if (founders[i] != msg.sender) {
                founderPower += votingPower[founders[i]];
            }
        }

        require(founderPower > 0, "No other founder voting power");

        transferCount++;
        uint256 transferId = transferCount;

        voteTransfers[transferId] = VoteTransfer({
            from: msg.sender,
            to: recipient,
            amount: amount,
            approvedPower: 0,
            totalFounderPower: founderPower,
            executed: false,
            cancelled: false
        });

        reservedVotingPower[msg.sender] += amount;
        pendingRecipient[recipient] = true;

        for (uint256 i = 0; i < founders.length; i++) {
            address founder = founders[i];

            if (founder != msg.sender) {
                transferApprovalPower[transferId][founder] =
                    votingPower[founder];
            }
        }

        emit VoteTransferRequested(
            transferId,
            msg.sender,
            recipient,
            amount
        );

        return transferId;
    }

    // Одобрение передачи голосов учредителем
    function approveVoteTransfer(uint256 transferId) public {
        require(transferId > 0 && transferId <= transferCount, "Not found");
        require(!hasApproved[transferId][msg.sender], "Already approved");

        VoteTransfer storage transfer = voteTransfers[transferId];
        require(!transfer.cancelled, "Transfer cancelled");

        require(!transfer.executed, "Already executed");

        uint256 weight = transferApprovalPower[transferId][msg.sender];

        require(weight > 0, "No voting power");

        hasApproved[transferId][msg.sender] = true;
        transfer.approvedPower += weight;

        emit VoteTransferApproved(transferId, msg.sender, weight);
    }

    // Выполнение передачи после одобрения более 50% голосов
    function executeVoteTransfer(uint256 transferId) public {
        require(transferId > 0 && transferId <= transferCount, "Not found");

        VoteTransfer storage transfer = voteTransfers[transferId];
        require(!transfer.cancelled, "Transfer cancelled");

        require(!transfer.executed, "Already executed");

        require(
            transfer.approvedPower * 2 > transfer.totalFounderPower,
            "Not enough approvals"
        );

        require(
            votingPower[transfer.from] >= transfer.amount,
            "Not enough votes"
        );

        require(!isMember[transfer.to], "Already a member");

        transfer.executed = true;
        reservedVotingPower[transfer.from] -= transfer.amount;
        pendingRecipient[transfer.to] = false;

        votingPower[transfer.from] -= transfer.amount;
        votingPower[transfer.to] = transfer.amount;

        members.push(transfer.to);
        founders.push(transfer.to);
        isMember[transfer.to] = true;
        isFounder[transfer.to] = true;

        emit MemberAdded(transfer.to, transfer.amount);
        emit FounderAdded(transfer.to, transfer.amount);

        // При передаче всех голосов отправитель перестаёт быть активным участником
        // и учредителем. Его право одобрить уже созданные заявки сохраняется
        // в snapshot transferApprovalPower конкретной заявки.
        if (votingPower[transfer.from] == 0) {
            isMember[transfer.from] = false;
            isFounder[transfer.from] = false;

            _removeMember(transfer.from);
            _removeFounder(transfer.from);

            emit FounderRemoved(transfer.from);
        }

        // Общее количество голосов не меняется
        emit VoteTransferExecuted(
            transferId,
            transfer.from,
            transfer.to,
            transfer.amount
        );
    }

    function cancelVoteTransfer(uint256 transferId) public {
        require(
            transferId > 0 && transferId <= transferCount,
            "Not found"
        );

        VoteTransfer storage transfer = voteTransfers[transferId];

        require(msg.sender == transfer.from, "Not requester");
        require(!transfer.executed, "Already executed");
        require(!transfer.cancelled, "Already cancelled");

        transfer.cancelled = true;

        reservedVotingPower[transfer.from] -= transfer.amount;
        pendingRecipient[transfer.to] = false;
    }


    // Получение информации о заявке
    function getVoteTransfer(
        uint256 transferId
    ) public view returns (
        address from,
        address to,
        uint256 amount,
        uint256 approvedPower,
        uint256 totalFounderPower,
        bool executed,
        bool cancelled
    ) {
        require(transferId > 0 && transferId <= transferCount, "Not found");

        VoteTransfer storage transfer = voteTransfers[transferId];

        return (
            transfer.from,
            transfer.to,
            transfer.amount,
            transfer.approvedPower,
            transfer.totalFounderPower,
            transfer.executed,
            transfer.cancelled
        );
    }

    function _removeMember(address member) private {
        for (uint256 i = 0; i < members.length; i++) {
            if (members[i] == member) {
                members[i] = members[members.length - 1];
                members.pop();
                return;
            }
        }
    }

    function _removeFounder(address founder) private {
        for (uint256 i = 0; i < founders.length; i++) {
            if (founders[i] == founder) {
                founders[i] = founders[founders.length - 1];
                founders.pop();
                return;
            }
        }
    }

}