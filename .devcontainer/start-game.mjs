import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { setTimeout } from 'node:timers/promises';

const root = new URL('../', import.meta.url);
const port = process.env.PORT || 4310;
const url = 'http://127.0.0.1:' + port;

async function isReady() {
  try {
    const response = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(750) });
    return response.ok;
  } catch {
    return false;
  }
}

if (!(await isReady())) {
  mkdirSync(new URL('data/', root), { recursive: true });
  const log = openSync(new URL('data/codespace.log', root), 'a');
  const game = spawn(process.execPath, ['server.js'], {
    cwd: root,
    detached: true,
    stdio: ['ignore', log, log],
  });
  closeSync(log);
  game.unref();

  let ready = false;
  for (let attempt = 0; attempt < 20 && !ready; attempt += 1) {
    await setTimeout(250);
    ready = await isReady();
  }
  if (!ready) throw new Error('High Street Rush failed to start. See data/codespace.log.');
}
