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

test('only the host can start with four to eight players', () => {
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

test('an accepted trade moves property and cash once', () => {
  const game = match();
  game.phase = 'end';
  game.deeds[1] = { owner: 'host', level: 1 };
  act(game, 'host', { type: 'offer', to: 'p1', giveTile: 1, giveCash: 0, getTile: null, getCash: 150 }, now);
  assert.throws(() => act(game, 'p2', { type: 'accept' }, now), /no longer available/);
  act(game, 'p1', { type: 'accept' }, now);
  assert.throws(() => act(game, 'p1', { type: 'accept' }, now), /no longer available/);
  assert.deepEqual(game.deeds[1], { owner: 'p1', level: 1 });
  assert.equal(game.players[0].cash, 1200);
  assert.equal(game.players[1].cash, 900);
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
