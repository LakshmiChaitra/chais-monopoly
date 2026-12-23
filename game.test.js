import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { act, addPlayer, advanceExpired, createGame, snapshot } from './game.js';

const now = 1000;

function match(count = 4) {
  const game = createGame('ABC234', 'Host', 'host', 8);
  for (let index = 1; index < count; index += 1) addPlayer(game, 'Player ' + index, 'p' + index);
  act(game, 'host', { type: 'start' }, now);
  return game;
}

test('the host can start a match as soon as a second player joins', () => {
  const game = createGame('ABC234', 'Host', 'host', 8);
  assert.throws(() => act(game, 'host', { type: 'start' }, now), /at least 2/);
  addPlayer(game, 'Guest', 'p1');
  assert.throws(() => act(game, 'p1', { type: 'start' }, now));
  act(game, 'host', { type: 'start' }, now);
  assert.equal(game.phase, 'roll');
  game.phase = 'end';
  act(game, 'host', { type: 'end' }, now);
  assert.equal(game.turn, 1);
  assert.equal(game.phase, 'roll');
});

test('an eight-player room can start and rejects a ninth player', () => {
  const game = createGame('ABC234', 'Host', 'host', 8);
  assert.throws(() => act(game, 'host', { type: 'start' }, now));
  for (let index = 1; index < 8; index += 1) addPlayer(game, 'Player ' + index, 'p' + index);
  assert.throws(() => addPlayer(game, 'Ninth', 'p8'), /full/);
  assert.throws(() => act(game, 'p1', { type: 'start' }, now));
  act(game, 'host', { type: 'start' }, now);
  assert.equal(snapshot(game, 'p1').phase, 'roll');
  assert.throws(() => act(game, 'p1', { type: 'roll' }, now), /Wait for your turn/);
});

test('an auction closes once remaining bidders pass and charges only the winner', () => {
  const game = match();
  game.players[0].pos = 1;
  game.phase = 'buy';
  act(game, 'host', { type: 'auction' }, now);
  act(game, 'p1', { type: 'bid', amount: 60 }, now);
  assert.throws(() => act(game, 'p2', { type: 'bid', amount: 65 }, now), /at least ₹10/);
  act(game, 'p2', { type: 'bid', amount: 70 }, now);
  for (const id of ['host', 'p1', 'p3']) act(game, id, { type: 'pass' }, now);
  assert.equal(game.phase, 'end');
  assert.deepEqual(game.deeds[1], { owner: 'p2', level: 0 });
  assert.equal(game.players[1].cash, 1050);
  assert.equal(game.players[2].cash, 980);
});

test('an accepted trade transfers property, cash, and a one-time goal reward', () => {
  const game = match();
  game.phase = 'end';
  game.deeds[1] = { owner: 'host', level: 1 };
  act(game, 'host', { type: 'offer', to: 'p1', giveTile: 1, giveCash: 0, getTile: null, getCash: 150 }, now);
  assert.throws(() => act(game, 'p2', { type: 'accept' }, now), /no longer available/);
  act(game, 'p1', { type: 'accept' }, now);
  assert.throws(() => act(game, 'p1', { type: 'accept' }, now), /no longer available/);
  assert.deepEqual(game.deeds[1], { owner: 'p1', level: 1 });
  assert.equal(game.players[0].cash, 1270);
  assert.equal(game.players[1].cash, 970);
  act(game, 'host', { type: 'offer', to: 'p1', giveTile: null, giveCash: 150, getTile: 1, getCash: 0 }, now);
  act(game, 'p1', { type: 'accept' }, now);
  assert.equal(game.players[0].cash, 1120);
  assert.equal(game.players[1].cash, 1120);
});

test('an expired Chai Break pays the safe amount and a match ends at its round limit', () => {
  const game = match(8);
  game.phase = 'break';
  assert.equal(advanceExpired(game, game.deadline), true);
  assert.equal(game.players[0].cash, 1105);
  assert.equal(game.phase, 'end');
  act(game, 'host', { type: 'end' }, now);
  assert.equal(game.players[game.turn].id, 'p1');
  game.round = game.rounds;
  game.turn = 7;
  game.phase = 'end';
  act(game, 'p7', { type: 'end' }, now);
  assert.equal(game.phase, 'finished');
  assert.equal(game.standings[0], 'host');
});

test('a jailed player can pay bail to roll or serve one turn', () => {
  const game = match();
  game.phase = 'end';
  game.players[1].jailed = true;
  act(game, 'host', { type: 'end' }, now);
  assert.equal(game.phase, 'jail');
  assert.throws(() => act(game, 'p1', { type: 'roll' }, now));
  act(game, 'p1', { type: 'bail' }, now);
  assert.equal(game.players[1].cash, 970);
  assert.equal(game.phase, 'roll');
  assert.equal(game.players[1].jailed, false);

  game.players[2].jailed = true;
  game.phase = 'end';
  act(game, 'p1', { type: 'end' }, now);
  assert.equal(game.phase, 'jail');
  advanceExpired(game, game.deadline);
  assert.equal(game.turn, 3);
  assert.equal(game.players[2].jailed, false);
});

test('casino bets debit or pay the stake exactly once', () => {
  const game = match();
  game.phase = 'casino';
  assert.throws(() => act(game, 'host', { type: 'casino', amount: 75, pick: 'even' }, now), /stake/);
  act(game, 'host', { type: 'casino', amount: 50, pick: 'even' }, now);
  assert.match(game.outcome, /casino and (won|lost) ₹50/);
  assert.equal(game.players[0].cash, game.casinoRoll % 2 === 0 ? 1100 : 1000);
  assert.throws(() => act(game, 'host', { type: 'casino', amount: 50, pick: 'even' }, now), /once/);
});

test('an emergency loan settles the bill, and the balance reduces net worth', () => {
  const game = match();
  game.phase = 'debt';
  game.debt = { amount: 80, recipient: 'p1' };
  game.players[0].cash = 20;
  act(game, 'host', { type: 'borrow' }, now);
  assert.equal(game.debt, null);
  assert.equal(game.players[0].cash, 190);
  assert.equal(game.players[0].loan, 285);
  assert.equal(game.players[1].cash, 1130);
  assert.equal(snapshot(game, 'host').players[0].wealth, -95);
  assert.throws(() => act(game, 'host', { type: 'borrow' }, now), /outstanding loan/);
  game.players[0].cash += 150;
  act(game, 'host', { type: 'repay' }, now);
  assert.equal(game.players[0].cash, 55);
  assert.equal(game.players[0].loan, 0);
  game.headline = { id: 'scandal' };
  act(game, 'host', { type: 'borrow' }, now);
  assert.equal(game.players[0].loan, 250);
});

test('authenticated chat is independent of turn order and has bounded history', () => {
  const game = match();
  game.players[2].out = true;
  assert.throws(() => act(game, 'stranger', { type: 'chat', text: 'Hi' }, now), /Join the room/);
  act(game, 'p2', { type: 'chat', text: '  Good   game!  ' }, now);
  assert.deepEqual(snapshot(game, 'p1').chat.map(({ text, player }) => ({ text, player })), [
    { text: 'Good game!', player: 'p2' },
  ]);
  assert.throws(() => act(game, 'p2', { type: 'chat', text: 'Again' }, now), /second/);
  for (let index = 1; index <= 62; index += 1) {
    act(game, 'p2', { type: 'chat', text: String(index) }, now + index * 1000);
  }
  assert.equal(game.chat.length, 60);
  assert.equal(game.chat.at(-1).text, '62');
  assert.equal(game.chatRevision, 63);
  assert.equal(game.turn, 0);
  assert.equal(game.phase, 'roll');
});

test('Blitz uses shorter timers and lets players vote during another player’s turn', () => {
  const game = createGame('ABC234', 'Host', 'host', 8, 'blitz');
  addPlayer(game, 'Guest', 'p1');
  act(game, 'host', { type: 'start' }, now);
  assert.equal(game.deadline, now + 30_000);
  const [first, second] = game.headlineVote.choices;
  assert.notEqual(first.id, second.id);
  act(game, 'p1', { type: 'headline-vote', choice: first.id }, now);
  act(game, 'p1', { type: 'headline-vote', choice: second.id }, now);
  assert.throws(() => act(game, 'host', { type: 'headline-vote', choice: 'unknown' }, now));
  game.phase = 'buy';
  game.players[0].pos = 1;
  act(game, 'host', { type: 'auction' }, now);
  assert.equal(game.deadline, now + 12_000);
  act(game, 'host', { type: 'pass' }, now);
  act(game, 'p1', { type: 'pass' }, now);
  act(game, 'host', { type: 'end' }, now);
  game.phase = 'end';
  act(game, 'p1', { type: 'end' }, now);
  assert.equal(game.round, 2);
  assert.equal(game.headline.id, second.id);
  assert.equal(game.headlineVote, null);
});

test('Route Pass permits a single die or the total, and can only be used once', () => {
  const game = match();
  const player = game.players[0];
  act(game, 'host', { type: 'route-pass' }, now);
  assert.equal(game.phase, 'route');
  assert.equal(player.pos, 0);
  assert.equal(player.routeUsed, true);
  game.dice = [1, 5];
  assert.throws(() => act(game, 'host', { type: 'choose-route', distance: 3 }, now), /routes shown/);
  act(game, 'host', { type: 'choose-route', distance: 1 }, now);
  assert.equal(player.pos, 1);
  assert.equal(game.phase, 'buy');
  game.phase = 'roll';
  assert.throws(() => act(game, 'host', { type: 'route-pass' }, now), /unavailable/);
});

test('a timed-out Route Pass follows the full roll', () => {
  const game = match();
  act(game, 'host', { type: 'route-pass' }, now);
  game.dice = [1, 4];
  advanceExpired(game, game.deadline);
  assert.equal(game.players[0].pos, 5);
  assert.equal(game.phase, 'buy');
});

test('the host can keep the same room and players for a clean rematch', () => {
  const game = match(2);
  act(game, 'p1', { type: 'chat', text: 'Rematch?' }, now);
  act(game, 'host', { type: 'route-pass' }, now);
  game.deeds[1] = { owner: 'host', level: 2 };
  game.players[0].loan = 285;
  game.players[0].out = true;
  game.phase = 'end';
  game.turn = 1;
  act(game, 'p1', { type: 'end' }, now);
  assert.equal(game.phase, 'finished');
  assert.throws(() => act(game, 'p1', { type: 'rematch' }, now), /Only the host/);
  act(game, 'host', { type: 'rematch' }, now);
  assert.equal(game.code, 'ABC234');
  assert.equal(game.match, 2);
  assert.equal(game.phase, 'lobby');
  assert.deepEqual(game.players.map((player) => [player.id, player.cash, player.out]), [
    ['host', 1050, false], ['p1', 1050, false],
  ]);
  assert.equal(game.players[0].routeUsed, undefined);
  assert.equal(game.players[0].loan, undefined);
  assert.deepEqual(game.deeds, {});
  assert.equal(game.chat.at(-1).text, 'Rematch?');
});
