import { randomInt } from 'node:crypto';
import { board, headlines } from './public/board.js';

export const TURN_MS = 90_000;
export const AUCTION_MS = 18_000;
export const ROUNDS = [8, 12, 16];
const START_CASH = 1050;
const die = () => randomInt(1, 7);
const pounds = (value) => '£' + value.toLocaleString('en-GB');

export function rule(condition, message) {
  if (!condition) throw Object.assign(new Error(message), { status: 400 });
}

export function addPlayer(game, name, id) {
  rule(game.phase === 'lobby', 'This match has already started.');
  rule(game.players.length < 8, 'This room is full.');
  rule(!game.players.some((player) => player.name.toLowerCase() === name.toLowerCase()), 'That name is already taken.');
  game.players.push({ id, name, seat: game.players.length, cash: START_CASH, pos: 0, out: false });
}

export function createGame(code, name, id, rounds) {
  const game = {
    code, host: id, rounds, players: [], deeds: {}, feed: [], round: 1, turn: 0,
    phase: 'lobby', deadline: null, auction: null, trade: null, dice: null, outcome: null,
    headline: null, previousHeadline: null, version: 1,
  };
  addPlayer(game, name, id);
  return game;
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
  game.standings = [...game.players].sort((a, b) => (
    Number(a.out) - Number(b.out) || wealth(game, b) - wealth(game, a)
  )).map((player) => player.id);
  log(game, game.players.find((player) => player.id === game.standings[0]).name + ' wins High Street Rush!');
}

function wealth(game, player) {
  return player.cash + Object.entries(game.deeds).reduce((total, [tile, deed]) => (
    total + (deed.owner === player.id ? board[tile].price + deed.level * improvementCost(tile) : 0)
  ), 0);
}

function nextTurn(game, now) {
  game.trade = null;
  game.auction = null;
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

      game.headline = null;
      if (game.round % 2 === 0) {
        const choices = headlines.filter((headline) => headline.id !== game.previousHeadline);
        game.headline = choices[randomInt(choices.length)];
        game.previousHeadline = game.headline.id;
        log(game, game.headline.title + ' · ' + game.headline.text);
      }
    }
  } while (game.players[game.turn].out);

  game.dice = null;
  game.outcome = null;
  game.phase = 'roll';
  game.deadline = now + TURN_MS;
}

function charge(game, payer, amount, recipient) {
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

function roll(game, player, now) {
  game.dice = [die(), die()];
  const total = game.dice[0] + game.dice[1];
  const destination = player.pos + total;
  if (destination >= board.length) {
    const reward = game.headline?.id === 'payday' ? 360 : 180;
    player.cash += reward;
    log(game, player.name + ' collected ' + pounds(reward) + ' at Payday.');
  }
  player.pos = destination % board.length;
  const tile = board[player.pos];
  const deed = game.deeds[player.pos];
  log(game, player.name + ' rolled ' + total + ' and landed on ' + tile.name + '.');

  game.phase = 'end';
  game.deadline = now + TURN_MS;
  if (tile.type === 'street' && !deed) game.phase = 'buy';
  if (tile.type === 'break') game.phase = 'break';
  if (deed && deed.owner !== player.id) {
    const owner = game.players.find((candidate) => candidate.id === deed.owner);
    const amount = rent(game, player.pos);
    log(game, player.name + ' owed ' + owner.name + ' ' + pounds(amount) + ' in rent.');
    game.outcome = player.name + ' owed ' + pounds(amount) + ' rent to ' + owner.name + '.';
    charge(game, player, amount, owner);
  }
  if (tile.type === 'bonus' || (tile.type === 'tax' && game.headline?.id === 'refund')) {
    const amount = tile.type === 'bonus' ? 80 : 75;
    player.cash += amount;
    log(game, player.name + ' collected ' + pounds(amount) + '.');
    game.outcome = player.name + ' collected ' + pounds(amount) + '.';
  } else if (tile.type === 'tax' || tile.type === 'delay') {
    const amount = tile.type === 'tax' ? 75 : 60;
    log(game, player.name + ' owed ' + pounds(amount) + ' to the bank.');
    game.outcome = player.name + ' owed ' + pounds(amount) + ' to the bank.';
    charge(game, player, amount);
  }
  if (player.out) nextTurn(game, now);
}

function openAuction(game, now) {
  const tile = game.players[game.turn].pos;
  game.phase = 'auction';
  game.auction = { tile, high: 0, leader: null, passed: [] };
  game.deadline = now + AUCTION_MS;
  log(game, board[tile].name + ' is up for auction.');
}

function closeAuction(game, now) {
  const { tile, high, leader } = game.auction;
  if (leader) {
    const bidder = game.players.find((player) => player.id === leader);
    bidder.cash -= high;
    game.deeds[tile] = { owner: leader, level: 0 };
    game.outcome = bidder.name + ' won ' + board[tile].name + ' for ' + pounds(high) + '.';
  } else {
    game.outcome = board[tile].name + ' received no bids.';
  }
  log(game, game.outcome);
  game.auction = null;
  game.phase = 'end';
  game.deadline = now + TURN_MS;
}

function handleAuction(game, player, action, now) {
  rule(game.phase === 'auction', 'There is no active auction.');
  const auction = game.auction;
  rule(auction.leader !== player.id && !auction.passed.includes(player.id), 'You cannot bid or pass again right now.');
  if (action.type === 'pass') {
    auction.passed.push(player.id);
  } else {
    const amount = action.amount;
    rule(Number.isInteger(amount) && amount >= auction.high + 10 && amount <= player.cash, 'Enter a bid at least £10 above the current bid and within your balance.');
    auction.high = amount;
    auction.leader = player.id;
    game.deadline = Math.max(game.deadline, now + 4000);
    log(game, player.name + ' bid ' + pounds(amount) + '.');
  }
  if (game.players.every((candidate) => candidate.out || candidate.id === auction.leader ||
      auction.passed.includes(candidate.id) || candidate.cash < auction.high + 10)) closeAuction(game, now);
}

function handleBreak(game, player, gamble, now) {
  let amount = 55;
  if (gamble) {
    const result = die();
    amount = result >= 4 ? (game.headline?.id === 'jackpot' ? 300 : 180) : -65;
    game.outcome = player.name + ' rolled a ' + result + ' and ' + (amount > 0 ? 'won ' : 'owed ') + pounds(Math.abs(amount)) + '.';
  } else {
    game.outcome = player.name + ' took the guaranteed ' + pounds(amount) + '.';
  }
  log(game, game.outcome);
  if (amount < 0) charge(game, player, -amount);
  else player.cash += amount;
  if (player.out) nextTurn(game, now);
  else {
    game.phase = 'end';
    game.deadline = now + TURN_MS;
  }
}

export function advanceExpired(game, now = Date.now()) {
  if (!game.deadline || now < game.deadline) return false;
  const player = game.players[game.turn];
  if (game.phase === 'auction') closeAuction(game, now);
  else if (game.phase === 'buy') openAuction(game, now);
  else if (game.phase === 'break') handleBreak(game, player, false, now);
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
  rule(player && !player.out, 'This player cannot take game actions.');
  if (action.type === 'start') {
    rule(game.phase === 'lobby' && game.host === id && game.players.length >= 4, 'The host needs at least four players to start.');
    game.phase = 'roll';
    game.deadline = now + TURN_MS;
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
    }
    log(game, player.name + (action.type === 'accept' ? ' accepted' : ' declined') + ' a trade from ' + sender.name + '.');
    game.trade = null;
    return;
  }

  rule(game.players[game.turn] === player, 'Wait for your turn.');
  switch (action.type) {
    case 'roll':
      rule(game.phase === 'roll', 'You already rolled this turn.');
      roll(game, player, now);
      break;
    case 'buy': {
      const tile = player.pos;
      rule(game.phase === 'buy' && player.cash >= price(game, tile), 'This property is unavailable or you do not have enough cash.');
      const cost = price(game, tile);
      player.cash -= cost;
      game.deeds[tile] = { owner: id, level: 0 };
      game.phase = 'end';
      game.deadline = now + TURN_MS;
      game.outcome = player.name + ' bought ' + board[tile].name + ' for ' + pounds(cost) + '.';
      log(game, game.outcome);
      break;
    }
    case 'auction':
      rule(game.phase === 'buy', 'This property is unavailable.');
      openAuction(game, now);
      break;
    case 'safe':
    case 'gamble':
      rule(game.phase === 'break', 'There is no Big Break to claim.');
      handleBreak(game, player, action.type === 'gamble', now);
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
    players: game.players.map((player) => ({ ...player, wealth: wealth(game, player) })),
    deeds: Object.fromEntries(Object.entries(game.deeds).map(([tile, deed]) => [tile, { ...deed, rent: rent(game, tile) }])),
    landingPrice: game.phase === 'buy' ? price(game, game.players[game.turn].pos) : null,
  };
}
