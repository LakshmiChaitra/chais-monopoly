import { randomInt } from 'node:crypto';
import {
  BAIL, board, businessGoals, CASINO_STAKES, headlines, JAIL_TILE, LOAN_AMOUNT, LOAN_FEE,
  matchPaces, MAX_PLAYERS, MIN_PLAYERS, routeDistances,
} from './public/board.js';

export const ROUNDS = [8, 12, 16];
const START_CASH = 1050;
const die = () => randomInt(1, 7);
const rupees = (value) => '₹' + value.toLocaleString('en-IN');

export function rule(condition, message) {
  if (!condition) throw Object.assign(new Error(message), { status: 400 });
}

export function addPlayer(game, name, id) {
  rule(game.phase === 'lobby', 'This match has already started.');
  rule(game.players.length < MAX_PLAYERS, 'This room is full.');
  rule(!game.players.some((player) => player.name.toLowerCase() === name.toLowerCase()), 'That name is already taken.');
  game.players.push(freshPlayer({ id, name, seat: game.players.length }));
}

function freshPlayer({ id, name, seat }) {
  return { id, name, seat, cash: START_CASH, pos: 0, out: false };
}

function freshMatch() {
  return {
    deeds: {}, feed: [], round: 1, turn: 0, standings: null,
    phase: 'lobby', deadline: null, auction: null, trade: null, dice: null, casinoRoll: null, outcome: null,
    headline: null, previousHeadline: null, headlineVote: null, debt: null,
  };
}

export function createGame(code, name, id, rounds, pace = 'relaxed') {
  const game = {
    ...freshMatch(), code, host: id, rounds, pace, players: [], match: 1, chat: [], chatRevision: 0, version: 1,
  };
  addPlayer(game, name, id);
  return game;
}

function paceFor(game) {
  return matchPaces[game.pace] || matchPaces.relaxed;
}

function log(game, message) {
  game.feed.unshift(message);
  game.feed.length = Math.min(35, game.feed.length);
}

function finish(game) {
  game.phase = 'finished';
  game.deadline = null;
  game.auction = null;
  game.trade = null;
  game.headlineVote = null;
  game.standings = [...game.players].sort((a, b) => (
    Number(a.out) - Number(b.out) || wealth(game, b) - wealth(game, a)
  )).map((player) => player.id);
  log(game, game.players.find((player) => player.id === game.standings[0]).name + ' wins Chai’s Monopoly!');
}

function wealth(game, player) {
  return player.cash - (player.loan || 0) + Object.entries(game.deeds).reduce((total, [tile, deed]) => (
    total + (deed.owner === player.id ? board[tile].price + deed.level * improvementCost(tile) : 0)
  ), 0);
}

function goalStatus(game, player) {
  const sectors = new Set(Object.entries(game.deeds)
    .filter(([, deed]) => deed.owner === player.id)
    .map(([tile]) => board[tile].group));
  return businessGoals.map((goal) => ({
    ...goal,
    progress: Math.min(goal.target, goal.id === 'sectors' ? sectors.size : player.stats?.[goal.id] || 0),
    earned: Boolean(player.goalRewards?.includes(goal.id)),
  }));
}

function awardGoals(game, player, stat) {
  if (stat) {
    player.stats ||= {};
    player.stats[stat] = (player.stats[stat] || 0) + 1;
  }
  for (const goal of goalStatus(game, player)) {
    if (goal.earned || goal.progress < goal.target) continue;
    player.goalRewards ||= [];
    player.goalRewards.push(goal.id);
    player.cash += goal.reward;
    log(game, player.name + ' completed ' + goal.name + ' and earned ' + rupees(goal.reward) + '.');
  }
}

function offerHeadlines(game) {
  const choices = headlines.filter((headline) => headline.id !== game.previousHeadline);
  const first = choices.splice(randomInt(choices.length), 1)[0];
  const second = choices[randomInt(choices.length)];
  game.headlineVote = { choices: [first, second], votes: {} };
}

function setRoundHeadline(game) {
  game.headline = null;
  if (game.round % 2 !== 0) {
    if (game.round < game.rounds) offerHeadlines(game);
    return;
  }

  if (!game.headlineVote) offerHeadlines(game);
  const { choices, votes } = game.headlineVote;
  const active = game.players.filter((player) => !player.out);
  const counts = choices.map((choice) => active.filter((player) => votes[player.id] === choice.id).length);
  const index = counts[0] === counts[1] ? randomInt(2) : Number(counts[1] > counts[0]);
  game.headline = choices[index];
  game.previousHeadline = game.headline.id;
  game.headlineVote = null;
  log(game, game.headline.title + ' · ' + game.headline.text);
}

function nextTurn(game, now) {
  game.trade = null;
  game.auction = null;
  game.debt = null;
  if (game.players.filter((player) => !player.out).length <= 1) {
    finish(game);
    return;
  }
  do {
    game.turn += 1;
    if (game.turn === game.players.length) {
      game.turn = 0;
      game.round += 1;
      if (game.round > game.rounds) {
        game.round = game.rounds;
        finish(game);
        return;
      }

      setRoundHeadline(game);
    }
  } while (game.players[game.turn].out);

  game.dice = null;
  game.casinoRoll = null;
  game.outcome = null;
  game.phase = game.players[game.turn].jailed ? 'jail' : 'roll';
  game.deadline = now + paceFor(game).turnMs;
}

function settleBill(game, payer, amount, recipient) {
  const paid = Math.min(amount, payer.cash);
  payer.cash -= paid;
  if (recipient) recipient.cash += paid;
  if (paid === amount) return;
  payer.out = true;
  for (const [tile, deed] of Object.entries(game.deeds)) {
    if (deed.owner !== payer.id) continue;
    if (recipient) deed.owner = recipient.id;
    else delete game.deeds[tile];
  }
  log(game, payer.name + ' went bankrupt.');
  if (recipient) awardGoals(game, recipient);
}

function openBill(game, payer, amount, recipient, now) {
  if (payer.cash < amount && !payer.loan && payer.cash + LOAN_AMOUNT >= amount) {
    game.debt = { amount, recipient: recipient?.id || null };
    game.phase = 'debt';
    game.deadline = now + paceFor(game).turnMs;
    return;
  }
  settleBill(game, payer, amount, recipient);
}

function loanDue(game) {
  return LOAN_AMOUNT + (game.headline?.id === 'scandal' ? 0 : LOAN_FEE);
}

function borrow(game, player) {
  player.loan = loanDue(game);
  player.cash += LOAN_AMOUNT;
  log(game, player.name + ' borrowed ' + rupees(LOAN_AMOUNT) + ' from the bank.');
}

function resolveDebt(game, player, takeLoan, now) {
  const { amount, recipient } = game.debt;
  const owner = game.players.find((candidate) => candidate.id === recipient);
  if (takeLoan) borrow(game, player);
  game.debt = null;
  settleBill(game, player, amount, owner);
  if (player.out) nextTurn(game, now);
  else {
    game.outcome = player.name + ' used a bank loan to pay ' + rupees(amount) + '.';
    log(game, game.outcome);
    game.phase = 'end';
    game.deadline = now + paceFor(game).turnMs;
  }
}

function sitOut(game, player, now) {
  player.jailed = false;
  log(game, player.name + ' served a turn in jail and is free.');
  nextTurn(game, now);
}

function closeCasino(game, now) {
  game.phase = 'end';
  game.deadline = now + paceFor(game).turnMs;
}

export function improvementCost(tile) {
  return Math.ceil(board[tile].price / 20) * 10;
}

export function price(game, tile) {
  return board[tile].price - (board[tile].group === 'station' && game.headline?.id === 'rail' ? 50 : 0);
}

function completeSet(game, tile, owner) {
  return board.every((space, index) => space.group !== board[tile].group || game.deeds[index]?.owner === owner);
}

export function rent(game, tile) {
  const deed = game.deeds[tile];
  if (!deed) return board[tile].rent;
  let amount = board[tile].rent;
  if (board[tile].group === 'station') {
    const stations = Object.entries(game.deeds).filter(([index, station]) => (
      board[index].group === 'station' && station.owner === deed.owner
    )).length;
    amount *= stations;
  } else {
    if (completeSet(game, tile, deed.owner)) amount *= 2;
    amount += deed.level * board[tile].rent;
  }
  if (game.headline?.id === 'festival') amount = Math.ceil(amount * 1.5);
  if (game.headline?.id === 'holiday') amount = Math.ceil(amount / 2);
  return amount;
}

function move(game, player, distance, now) {
  const destination = player.pos + distance;
  if (destination >= board.length) {
    const reward = game.headline?.id === 'payday' ? 360 : 180;
    player.cash += reward;
    log(game, player.name + ' collected ' + rupees(reward) + ' at Payday.');
  }
  player.pos = destination % board.length;
  const tile = board[player.pos];
  const deed = game.deeds[player.pos];
  log(game, player.name + ' moved ' + distance + ' spaces to ' + tile.name + '.');

  game.phase = 'end';
  game.deadline = now + paceFor(game).turnMs;
  if (tile.type === 'street' && !deed) game.phase = 'buy';
  if (tile.type === 'break') game.phase = 'break';
  if (tile.type === 'casino') game.phase = 'casino';
  if (tile.type === 'arrest') {
    player.pos = JAIL_TILE;
    player.jailed = true;
    game.outcome = player.name + ' was sent to Central Jail.';
    log(game, game.outcome);
  }
  if (deed && deed.owner !== player.id) {
    const owner = game.players.find((candidate) => candidate.id === deed.owner);
    const amount = rent(game, player.pos);
    log(game, player.name + ' owed ' + owner.name + ' ' + rupees(amount) + ' in rent.');
    game.outcome = player.name + ' owed ' + rupees(amount) + ' rent to ' + owner.name + '.';
    openBill(game, player, amount, owner, now);
  }
  if (tile.type === 'bonus' || (tile.type === 'tax' && game.headline?.id === 'refund')) {
    const amount = tile.type === 'bonus' ? 80 : 75;
    player.cash += amount;
    log(game, player.name + ' collected ' + rupees(amount) + '.');
    game.outcome = player.name + ' collected ' + rupees(amount) + '.';
  } else if (tile.type === 'tax') {
    const amount = 75;
    log(game, player.name + ' owed ' + rupees(amount) + ' to the bank.');
    game.outcome = player.name + ' owed ' + rupees(amount) + ' to the bank.';
    openBill(game, player, amount, null, now);
  }
  if (player.out) nextTurn(game, now);
}

function openAuction(game, now) {
  const tile = game.players[game.turn].pos;
  game.phase = 'auction';
  game.auction = { tile, high: 0, leader: null, passed: [] };
  game.deadline = now + paceFor(game).auctionMs;
  log(game, board[tile].name + ' is up for auction.');
}

function closeAuction(game, now) {
  const { tile, high, leader } = game.auction;
  if (leader) {
    const bidder = game.players.find((player) => player.id === leader);
    bidder.cash -= high;
    game.deeds[tile] = { owner: leader, level: 0 };
    game.outcome = bidder.name + ' won ' + board[tile].name + ' for ' + rupees(high) + '.';
    awardGoals(game, bidder, 'auctions');
  } else {
    game.outcome = board[tile].name + ' received no bids.';
  }
  log(game, game.outcome);
  game.auction = null;
  game.phase = 'end';
  game.deadline = now + paceFor(game).turnMs;
}

function handleAuction(game, player, action, now) {
  rule(game.phase === 'auction', 'There is no active auction.');
  const auction = game.auction;
  rule(auction.leader !== player.id && !auction.passed.includes(player.id), 'You cannot bid or pass again right now.');
  if (action.type === 'pass') {
    auction.passed.push(player.id);
  } else {
    const amount = action.amount;
    rule(Number.isInteger(amount) && amount >= auction.high + 10 && amount <= player.cash, 'Enter a bid at least ₹10 above the current bid and within your balance.');
    auction.high = amount;
    auction.leader = player.id;
    game.deadline = Math.max(game.deadline, now + 4000);
    log(game, player.name + ' bid ' + rupees(amount) + '.');
  }
  if (game.players.every((candidate) => candidate.out || candidate.id === auction.leader ||
      auction.passed.includes(candidate.id) || candidate.cash < auction.high + 10)) closeAuction(game, now);
}

function handleBreak(game, player, gamble, now) {
  let amount = 55;
  if (gamble) {
    const result = die();
    amount = result >= 4 ? (game.headline?.id === 'jackpot' ? 300 : 180) : -65;
    game.outcome = player.name + ' rolled a ' + result + ' and ' + (amount > 0 ? 'won ' : 'owed ') + rupees(Math.abs(amount)) + '.';
  } else {
    game.outcome = player.name + ' took the guaranteed ' + rupees(amount) + '.';
  }
  log(game, game.outcome);
  game.phase = 'end';
  game.deadline = now + paceFor(game).turnMs;
  if (amount < 0) openBill(game, player, -amount, null, now);
  else player.cash += amount;
  if (player.out) nextTurn(game, now);
}

export function advanceExpired(game, now = Date.now()) {
  if (!game.deadline || now < game.deadline) return false;
  const player = game.players[game.turn];
  if (game.phase === 'auction') closeAuction(game, now);
  else if (game.phase === 'buy') openAuction(game, now);
  else if (game.phase === 'break') handleBreak(game, player, false, now);
  else if (game.phase === 'casino') closeCasino(game, now);
  else if (game.phase === 'debt') resolveDebt(game, player, false, now);
  else if (game.phase === 'jail') sitOut(game, player, now);
  else if (game.phase === 'route') move(game, player, game.dice[0] + game.dice[1], now);
  else {
    if (game.phase === 'roll') log(game, player.name + ' ran out of time.');
    nextTurn(game, now);
  }
  return true;
}

function tradeSide(game, player, tile, cash) {
  rule(tile === null || (Number.isInteger(tile) && game.deeds[tile]?.owner === player.id), 'A property in this offer is unavailable.');
  rule(Number.isInteger(cash) && cash >= 0 && cash <= player.cash, 'A cash amount in this offer is unavailable.');
}

export function act(game, id, action, now = Date.now()) {
  const player = game.players.find((candidate) => candidate.id === id);
  if (action.type === 'chat') {
    rule(player, 'Join the room to chat.');
    const text = typeof action.text === 'string' ? action.text.trim().replace(/\s+/gu, ' ') : '';
    rule(text.length > 0 && text.length <= 240 && !/[\p{Cc}\p{Bidi_Control}]/u.test(text), 'Enter a message of up to 240 characters.');
    game.chat ||= [];
    const last = game.chat.findLast((message) => message.player === id);
    rule(!last || now - last.sentAt >= 1000, 'Give other players a second to catch up.');
    game.chatRevision = (game.chatRevision || 0) + 1;
    game.chat.push({ id: game.chatRevision, player: id, seat: player.seat, name: player.name, text, sentAt: now });
    if (game.chat.length > 60) game.chat.shift();
    return;
  }
  rule(player, 'Join the room to play.');
  if (action.type === 'rematch') {
    rule(game.phase === 'finished' && game.host === id, 'Only the host can open a rematch lobby.');
    Object.assign(game, freshMatch());
    game.players = game.players.map(freshPlayer);
    game.match = (game.match || 1) + 1;
    log(game, player.name + ' opened a rematch lobby.');
    return;
  }
  rule(!player.out, 'This player cannot take game actions.');
  if (action.type === 'headline-vote') {
    rule(game.headlineVote?.choices.some((choice) => choice.id === action.choice), 'Voting for this headline has closed.');
    game.headlineVote.votes[id] = action.choice;
    return;
  }
  if (action.type === 'start') {
    rule(game.phase === 'lobby' && game.host === id && game.players.length >= MIN_PLAYERS, 'The host needs at least ' + MIN_PLAYERS + ' players to start.');
    game.phase = 'roll';
    game.deadline = now + paceFor(game).turnMs;
    offerHeadlines(game);
    log(game, 'The match has started. First up: ' + game.players[0].name + '.');
    return;
  }
  if (action.type === 'bid' || action.type === 'pass') {
    handleAuction(game, player, action, now);
    return;
  }
  if (action.type === 'accept' || action.type === 'reject') {
    const offer = game.trade;
    rule(game.phase === 'end' && offer?.to === id, 'This trade offer is no longer available.');
    const sender = game.players.find((candidate) => candidate.id === offer.from);
    if (action.type === 'accept') {
      tradeSide(game, sender, offer.giveTile, offer.giveCash);
      tradeSide(game, player, offer.getTile, offer.getCash);
      if (offer.giveTile !== null) game.deeds[offer.giveTile].owner = id;
      if (offer.getTile !== null) game.deeds[offer.getTile].owner = sender.id;
      sender.cash += offer.getCash - offer.giveCash;
      player.cash += offer.giveCash - offer.getCash;
      if (offer.giveTile !== null || offer.getTile !== null) {
        awardGoals(game, sender, 'trades');
        awardGoals(game, player, 'trades');
      }
    }
    log(game, player.name + (action.type === 'accept' ? ' accepted' : ' declined') + ' a trade from ' + sender.name + '.');
    game.trade = null;
    return;
  }

  rule(game.players[game.turn] === player, 'Wait for your turn.');
  switch (action.type) {
    case 'roll':
      rule(game.phase === 'roll', 'You already rolled this turn.');
      game.dice = [die(), die()];
      move(game, player, game.dice[0] + game.dice[1], now);
      break;
    case 'route-pass':
      rule(game.phase === 'roll' && !player.routeUsed, 'Your Route Pass is unavailable.');
      player.routeUsed = true;
      game.dice = [die(), die()];
      game.phase = 'route';
      game.deadline = now + paceFor(game).turnMs;
      log(game, player.name + ' played a Route Pass.');
      break;
    case 'choose-route':
      rule(game.phase === 'route' && routeDistances(game.dice).includes(action.distance), 'Choose one of the routes shown.');
      move(game, player, action.distance, now);
      break;
    case 'buy': {
      const tile = player.pos;
      rule(game.phase === 'buy' && player.cash >= price(game, tile), 'This property is unavailable or you do not have enough cash.');
      const cost = price(game, tile);
      player.cash -= cost;
      game.deeds[tile] = { owner: id, level: 0 };
      game.phase = 'end';
      game.deadline = now + paceFor(game).turnMs;
      game.outcome = player.name + ' bought ' + board[tile].name + ' for ' + rupees(cost) + '.';
      log(game, game.outcome);
      awardGoals(game, player);
      break;
    }
    case 'auction':
      rule(game.phase === 'buy', 'This property is unavailable.');
      openAuction(game, now);
      break;
    case 'safe':
    case 'gamble':
      rule(game.phase === 'break', 'There is no Chai Break to claim.');
      handleBreak(game, player, action.type === 'gamble', now);
      break;
    case 'bail':
      rule(game.phase === 'jail' && player.cash >= BAIL, 'You need enough cash to pay bail.');
      player.cash -= BAIL;
      player.jailed = false;
      game.phase = 'roll';
      game.deadline = now + paceFor(game).turnMs;
      log(game, player.name + ' paid ' + rupees(BAIL) + ' bail.');
      break;
    case 'serve':
      rule(game.phase === 'jail', 'You are not serving a turn in jail.');
      sitOut(game, player, now);
      break;
    case 'casino': {
      rule(game.phase === 'casino', 'You can only bet once per casino visit.');
      const { amount, pick } = action;
      rule(CASINO_STAKES.includes(amount) && amount <= player.cash && ['odd', 'even'].includes(pick), 'Choose odd or even and a stake within your balance.');
      const roll = die();
      game.casinoRoll = roll;
      const won = (roll % 2 === 0 ? 'even' : 'odd') === pick;
      player.cash += won ? amount : -amount;
      game.outcome = player.name + ' rolled a ' + roll + ' at the casino and ' + (won ? 'won ' : 'lost ') + rupees(amount) + '.';
      log(game, game.outcome);
      closeCasino(game, now);
      break;
    }
    case 'skip-casino':
      rule(game.phase === 'casino', 'There is no casino visit to skip.');
      closeCasino(game, now);
      break;
    case 'borrow':
      rule(!player.loan && !game.trade, 'Repay your outstanding loan or resolve your trade first.');
      if (game.phase === 'debt') resolveDebt(game, player, true, now);
      else {
        rule(['roll', 'end'].includes(game.phase) && player.cash < LOAN_AMOUNT, 'Emergency loans are available on your turn when cash is low.');
        borrow(game, player);
      }
      break;
    case 'repay':
      rule(['roll', 'end'].includes(game.phase) && !game.trade && player.loan > 0 && player.cash >= player.loan, 'You cannot repay this loan right now.');
      player.cash -= player.loan;
      log(game, player.name + ' repaid ' + rupees(player.loan) + ' to the bank.');
      player.loan = 0;
      break;
    case 'bankrupt':
      rule(game.phase === 'debt', 'There is no unpaid bill.');
      resolveDebt(game, player, false, now);
      break;
    case 'end':
      rule(game.phase === 'end', 'Finish your current action first.');
      nextTurn(game, now);
      break;
    case 'upgrade': {
      const tile = action.tile;
      const deed = game.deeds[tile];
      rule(game.phase === 'end' && !game.trade && Number.isInteger(tile) && deed?.owner === id &&
        board[tile].group !== 'station' && deed.level < 2 && player.cash >= improvementCost(tile), 'This property cannot be upgraded right now.');
      player.cash -= improvementCost(tile);
      deed.level += 1;
      log(game, player.name + ' upgraded ' + board[tile].name + ' to level ' + deed.level + '.');
      awardGoals(game, player, 'upgrades');
      break;
    }
    case 'offer': {
      const { to, giveTile, getTile, giveCash, getCash } = action;
      const other = game.players.find((candidate) => candidate.id === to && candidate.id !== id && !candidate.out);
      rule(game.phase === 'end' && !game.trade && other, 'This trade is unavailable.');
      tradeSide(game, player, giveTile, giveCash);
      tradeSide(game, other, getTile, getCash);
      rule(giveTile !== null || getTile !== null || giveCash !== getCash, 'Add a property or cash to the offer.');
      game.trade = { from: id, to, giveTile, getTile, giveCash, getCash };
      log(game, player.name + ' offered ' + other.name + ' a trade.');
      break;
    }
    case 'cancel':
      rule(game.phase === 'end' && game.trade?.from === id, 'There is no trade to withdraw.');
      game.trade = null;
      break;
    default:
      rule(false, 'Unknown game action.');
  }
}

export function snapshot(game, id) {
  return {
    ...game,
    you: id,
    pace: game.pace || 'relaxed',
    goals: goalStatus(game, game.players.find((player) => player.id === id)),
    loanDue: loanDue(game),
    players: game.players.map((player) => ({ ...player, wealth: wealth(game, player) })),
    deeds: Object.fromEntries(Object.entries(game.deeds).map(([tile, deed]) => [tile, { ...deed, rent: rent(game, tile) }])),
    landingPrice: game.phase === 'buy' ? price(game, game.players[game.turn].pos) : null,
  };
}
