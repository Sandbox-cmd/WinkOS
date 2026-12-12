#!/usr/bin/env node
// Say a line to the thinking page's engine from a terminal:   node say.mjs "words"
// Put a hand on a piece:                                        node say.mjs --mark pick t3
// Start a fresh session (a new idea):                           node say.mjs --new
// Another address:                     node say.mjs --at http://127.0.0.1:<port> "words"
// With no --at, the address is the running engine's, read from <state>/beta/thinking/running.json
// (the state directory is WINK_STATE, else ~/.local/state/wink). It never guesses a port.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const NONE = 'No thinking page is running: start one with wink think.';
const USAGE = 'usage: node say.mjs "words"  |  node say.mjs --mark strike|pick|take|doubt <id>';

// The running engine's address, from the file it keeps in the state directory, or null.
function running() {
  const state = process.env.WINK_STATE || join(homedir(), '.local', 'state', 'wink');
  try {
    const port = Number(JSON.parse(
      readFileSync(join(state, 'beta', 'thinking', 'running.json'), 'utf8'),
    ).port);
    return Number.isInteger(port) && port > 0 ? `http://127.0.0.1:${port}` : null;
  } catch {
    return null;
  }
}

const argv = process.argv.slice(2);
let at = null;
const i = argv.indexOf('--at');
if (i >= 0) {
  at = argv[i + 1];
  argv.splice(i, 2);
}
at = at || running();
if (!at) {
  console.error(NONE);
  process.exit(1);
}
at = at.replace(/\/+$/, '');
let path, body;
if (argv[0] === '--mark') {
  path = '/mark';
  body = { act: argv[1], id: argv[2] };
} else if (argv[0] === '--new') {
  path = '/new';
  body = {};
} else {
  path = '/say';
  body = { text: argv.join(' ') };
}
if (path === '/say' && !body.text.trim()) {
  console.error(USAGE);
  process.exit(2);
}
try {
  const res = await fetch(at + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: at },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  console.log(res.status === 200 ? `sent: ${text}` : `refused (${res.status}): ${text}`);
  process.exit(res.status === 200 ? 0 : 1);
} catch (e) {
  console.error(`no engine at ${at}: ${e.message}`);
  process.exit(1);
}
