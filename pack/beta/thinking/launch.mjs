// The thinking page, a beta: starting and stopping its engine, for the gate (pack/gate/lib/
// thinkpage.mjs), which alone decides whether it may start. Code here starts work and decides
// nothing: no allow, no knock, no deny, and it never reads policy. The engine runs as its own
// process (serve.mjs), detached, so a page started from a terminal outlives the command that
// started it; its working folders, photographs and voices' folders lie under the state directory,
// in beta/thinking/, never in the idea and never in the pack. Its record there, running.json, says
// which process serves which idea on which port.
//
//   running(state) -> { pid, port, idea, name, started } | null    (null unless its process lives)
//   start({ folder, state, env, idea, session }) -> { pid, port, address }
//   stop(state, why, { pid, wait }) -> true when a page was running

import { spawn } from 'node:child_process';
import { mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Plain } from '../../gate/lib/paths.mjs';
import { findClaude } from '../../run/claude.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
// how long a start waits for the engine to say its port
const START_MS = 10_000;
// how long a stop waits for the engine to write what came out and end
const STOP_MS = 15_000;

export const home = (state) => join(state, 'beta', 'thinking');
const record = (state) => join(home(state), 'running.json');
const why = (state) => join(home(state), 'stop-why');

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

export function running(state) {
  let r = null;
  try {
    r = JSON.parse(readFileSync(record(state), 'utf8'));
  } catch {
    return null;
  }
  return Number.isSafeInteger(r?.pid) && alive(r.pid) ? r : null;
}

const NO_CLAUDE = 'The thinking page needs Claude Code, and none was found: not on your PATH and ' +
  'not where wink run last found it. Install Claude Code, or start it once from a terminal.';

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The engine's last words, for a start that failed.
function lastWords(file) {
  try {
    return readFileSync(file, 'utf8').trim().split('\n').slice(-3).join(' ').slice(-300);
  } catch {
    return 'it wrote nothing';
  }
}

export async function start({ folder, state, env, idea, session = null }) {
  const claude = findClaude(env, state);
  if (!claude) throw new Plain(NO_CLAUDE);
  mkdirSync(home(state), { recursive: true });
  writeFileSync(record(state), '{}\n');
  writeFileSync(why(state), '');
  const logFile = join(home(state), 'engine.log');
  const out = openSync(logFile, 'a');
  const given = JSON.stringify({ idea, session });
  const child = spawn(process.execPath, [join(HERE, 'serve.mjs'), given], {
    detached: true,
    stdio: ['ignore', out, out],
    env: { ...env, WINK_FOLDER: folder, WINK_STATE: state },
  });
  child.unref();
  const until = Date.now() + START_MS;
  while (Date.now() < until) {
    const r = running(state);
    if (r?.pid === child.pid && r.port) {
      return { pid: r.pid, port: r.port, address: `http://127.0.0.1:${r.port}/` };
    }
    if (child.exitCode !== null) break;
    await pause(50);
  }
  try {
    process.kill(child.pid, 'SIGKILL');
  } catch {
    // already gone
  }
  throw new Plain(`The thinking page did not start: ${lastWords(logFile)}`);
}

// Asks the engine to end, saying why; it writes what came out, logs its end and stops every voice.
export async function stop(state, reason, { pid, wait = true } = {}) {
  const r = running(state);
  if (!r || (pid && r.pid !== pid)) return false;
  writeFileSync(why(state), reason);
  try {
    process.kill(r.pid, 'SIGTERM');
  } catch {
    return false;
  }
  const until = Date.now() + STOP_MS;
  while (wait && alive(r.pid) && Date.now() < until) await pause(100);
  return true;
}
