import { createServer } from 'node:http';
import { randomBytes, randomInt } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { act, addPlayer, advanceExpired, createGame, ROUNDS, rule, snapshot } from './game.js';
import { matchPaces } from './public/board.js';

const databasePath = process.env.GAME_DB || fileURLToPath(new URL('./data/rooms.sqlite', import.meta.url));
if (databasePath !== ':memory:') mkdirSync(dirname(databasePath), { recursive: true });
const db = new DatabaseSync(databasePath);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS rooms (code TEXT PRIMARY KEY, state TEXT NOT NULL, updated INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS seats (token TEXT PRIMARY KEY, code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE, player TEXT NOT NULL);
`);
const findRoom = db.prepare('SELECT state FROM rooms WHERE code = ?');
const saveRoom = db.prepare('UPDATE rooms SET state = ?, updated = ? WHERE code = ?');
const insertRoom = db.prepare('INSERT INTO rooms VALUES (?, ?, ?)');
const insertSeat = db.prepare('INSERT INTO seats VALUES (?, ?, ?)');
const findSeat = db.prepare('SELECT player FROM seats WHERE token = ? AND code = ?');
const deleteSeat = db.prepare('DELETE FROM seats WHERE token = ? AND code = ?');
const deleteRoom = db.prepare('DELETE FROM rooms WHERE code = ?');
const prune = db.prepare('DELETE FROM rooms WHERE updated < ?');
const cleanup = setInterval(() => prune.run(Date.now() - 7 * 86_400_000), 60 * 60_000);
cleanup.unref();

const files = new Map([
  ['/', ['index.html', 'text/html']],
  ['/style.css', ['style.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/board.js', ['board.js', 'text/javascript']],
  ['/mark.svg', ['mark.svg', 'image/svg+xml']],
].map(([path, [file, type]]) => [
  path, { type: type + '; charset=utf-8', body: readFileSync(new URL('./public/' + file, import.meta.url)) },
]));

const alphabet = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const roomPattern = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/;
const pagesOrigin = 'https://chais-monopoly.github.io';
const clientLimits = new Map();
const limitTimer = setInterval(() => clientLimits.clear(), 60_000);
limitTimer.unref();

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}

async function readJSON(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') fail(415, 'Send JSON with this request.');
  if (Number(req.headers['content-length']) > 4096) fail(413, 'Request is too large.');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 4096) fail(413, 'Request is too large.');
    chunks.push(chunk);
  }
  let value;
  try {
    value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    fail(400, 'Invalid request.');
  }
  rule(value && typeof value === 'object' && !Array.isArray(value), 'Invalid request.');
  return value;
}

function playerName(value) {
  const name = typeof value === 'string' ? value.trim().replace(/\s+/gu, ' ') : '';
  rule(name.length >= 1 && name.length <= 20 && !/[\p{Cc}\p{Cf}]/u.test(name), 'Enter a name of up to 20 characters.');
  return name;
}

function newCode() {
  let code;
  do {
    code = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join('');
  } while (findRoom.get(code));
  return code;
}

function transact(work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const value = work();
    db.exec('COMMIT');
    return value;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function getGame(code) {
  const record = roomPattern.test(code) && findRoom.get(code);
  if (!record) fail(404, 'Room not found. Check the code and try again.');
  return JSON.parse(record.state);
}

function save(game, turnChanged = true) {
  if (turnChanged) game.version += 1;
  saveRoom.run(JSON.stringify(game), Date.now(), game.code);
}

async function api(req, res, path) {
  if (req.method === 'POST' && (path === '/api/rooms' || path === '/api/join')) {
    const ip = req.socket.remoteAddress;
    const count = (clientLimits.get(ip) || 0) + 1;
    clientLimits.set(ip, count);
    if (count > 60) fail(429, 'Too many attempts. Try again in a minute.');
    const body = await readJSON(req);
    const name = playerName(body.name);
    const token = randomBytes(32).toString('base64url');
    const id = randomBytes(12).toString('base64url');
    const result = transact(() => {
      let game;
      if (path === '/api/rooms') {
        rule(ROUNDS.includes(body.rounds), 'Select a match length.');
        const pace = body.pace ?? 'relaxed';
        rule(typeof pace === 'string' && Object.hasOwn(matchPaces, pace), 'Select a match pace.');
        game = createGame(newCode(), name, id, body.rounds, pace);
        insertRoom.run(game.code, JSON.stringify(game), Date.now());
      } else {
        game = getGame(typeof body.code === 'string' ? body.code.trim().toUpperCase() : '');
        addPlayer(game, name, id);
        save(game);
      }
      insertSeat.run(token, game.code, id);
      return { token, game: snapshot(game, id) };
    });
    json(res, 201, result);
    return;
  }

  const match = /^\/api\/rooms\/([A-Z0-9]{6})$/.exec(path);
  if (!match || !['GET', 'POST'].includes(req.method)) fail(404, 'This endpoint is unavailable.');
  const code = match[1];
  const token = /^Bearer ([\w-]{43})$/.exec(req.headers.authorization || '')?.[1];
  if (!token || !findSeat.get(token, code)) fail(401, 'Your seat could not be restored. Join the room again if it is still in the lobby.');
  const action = req.method === 'POST' ? await readJSON(req) : null;
  const result = transact(() => {
    const id = findSeat.get(token, code)?.player;
    if (!id) fail(401, 'Your seat could not be restored.');
    const game = getGame(code);
    if (advanceExpired(game)) save(game);
    if (action?.type === 'leave') {
      rule(game.phase === 'lobby', 'The match has already started.');
      game.players = game.players.filter((player) => player.id !== id);
      game.players.forEach((player, index) => { player.seat = index; });
      deleteSeat.run(token, code);
      if (!game.players.length) deleteRoom.run(code);
      else {
        if (game.host === id) game.host = game.players[0].id;
        save(game);
      }
      return { left: true };
    }
    if (action) {
      try {
        act(game, id, action);
        save(game, action.type !== 'chat');
      } catch (error) {
        if (!error.status) throw error;
        return { error: error.message, status: error.status };
      }
    }
    return { game: snapshot(game, id) };
  });
  json(res, result.status || 200, result);
}

const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path.startsWith('/api/')) {
      res.setHeader('Vary', 'Origin');
      if (req.headers.origin === pagesOrigin) {
        res.setHeader('Access-Control-Allow-Origin', pagesOrigin);
        if (req.method === 'OPTIONS') {
          res.writeHead(204, {
            'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
            'Access-Control-Allow-Headers': 'Authorization, Content-Type',
            'Access-Control-Max-Age': '600',
          });
          res.end();
          return;
        }
      }
      await api(req, res, path);
      return;
    }
    const file = files.get(path);
    if (!file || !['GET', 'HEAD'].includes(req.method)) fail(404, 'Page not found.');
    res.writeHead(200, { 'Content-Type': file.type, 'Cache-Control': 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : file.body);
  } catch (error) {
    if (!error.status) console.error(error);
    if (!res.headersSent) json(res, error.status || 500, { error: error.status ? error.message : 'The game server hit a problem. Try again.' });
  }
});

const port = Number(process.env.PORT || 4310);
server.listen(port, process.env.BIND_HOST || '0.0.0.0', () => {
  console.log('Chai’s Monopoly listening on port ' + server.address().port);
});
