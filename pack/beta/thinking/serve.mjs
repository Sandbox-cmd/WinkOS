// The thinking page, a beta: the process that runs its engine, started detached by launch.mjs
// once the gate has allowed it (pack/gate/lib/thinkpage.mjs). It finds `claude` the way the runner
// does (WINK_CLAUDE, the saved cases' stand-in, else the PATH, else where wink run last found it),
// serves the one page on 127.0.0.1 at a free port, opens the session with the idea's spark, the
// person's typed line, exactly, and keeps the session's recording in the idea's folder, under
// thinking-page/. It ends on the page's go, on wink think stop, when the session that started it
// ends, after ten quiet minutes, or on a fault; then it stops every voice, writes what came out
// beside the recording (outcome.mjs) and logs its end through the gate's own append. It never
// writes a said line, never closes the idea's thinking and answers no knock.
//
//   node serve.mjs '<json: { idea: { id, name, path, spark }, session }>'
//   env: WINK_FOLDER, WINK_STATE; WINK_BETA_WEB (saved cases only) names the web's stand-in

import { appendFileSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createEngine } from './engine.mjs';
import * as realWeb from './lib/web.mjs';
import { outcome } from './outcome.mjs';
import { home } from './launch.mjs';
import { findClaude } from '../../run/claude.mjs';
import { makeContext } from '../../gate/lib/tools.mjs';
import { newId, now } from '../../gate/lib/ids.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
// after the page's go, how long the page has to draw it before the engine ends
const GO_GRACE_MS = 1500;

const env = process.env;
const given = JSON.parse(process.argv[2] ?? '{}');
const idea = given.idea;
const state = env.WINK_STATE;
const folder = env.WINK_FOLDER;
const base = home(state);
const recordFile = join(base, 'running.json');
const logFile = join(base, 'engine.log');
const say = (...words) => appendFileSync(logFile,
  `${new Date().toISOString()} ${words.join(' ')}\n`);

// The web's stand-in, for the saved cases only; otherwise the engine's own two calls.
const web = env.WINK_BETA_WEB
  ? { ...realWeb, ...(await import(pathToFileURL(env.WINK_BETA_WEB).href)) }
  : realWeb;
const recordings = join(folder, idea.path, 'thinking-page');
mkdirSync(recordings, { recursive: true });

let last = null;
let ending = false;
const engine = createEngine({
  claudeBin: findClaude(env, state) ?? 'claude',
  web,
  scratchRecDir: recordings,
  mediaDir: join(base, 'media'),
  voiceDir: join(base, 'voices'),
  page: join(HERE, 'page.html'),
  log: say,
  onTurnEnd: (turn) => {
    if (turn.go) setTimeout(() => finish('go'), GO_GRACE_MS);
  },
  onIdle: (session) => {
    last = session;
    setTimeout(() => finish('idle'), 0);
  },
});

// Why it was asked to stop, as launch.mjs wrote it beside its record.
function stopWhy() {
  try {
    return readFileSync(join(base, 'stop-why'), 'utf8').trim() || 'stopped';
  } catch {
    return 'stopped';
  }
}

// The end, once: every voice stopped, what came out kept in the idea, the end logged.
async function finish(why) {
  if (ending) return;
  ending = true;
  const session = engine.session ?? last;
  await engine.stop();
  const ctx = makeContext({ env });
  try {
    const body = { ended: why };
    if (session) {
      const at = now();
      const text = outcome(session, {
        id: newId(),
        idea: idea.id,
        name: idea.name,
        ended: why,
        at,
        recording: basename(session.file),
      });
      const file = session.file.replace(/\.jsonl$/, '-outcome.md');
      writeFileSync(file, text);
      body.recording = relative(folder, session.file).split('\\').join('/');
      body.outcome = relative(folder, file).split('\\').join('/');
      body.outcome_sha256 = ctx.keep(Buffer.from(text, 'utf8'));
    }
    ctx.log({
      source: 'gate',
      stamp: 'happened',
      kind: 'beta.thinking.ended',
      ref: idea.id,
      body,
    });
  } catch (err) {
    say(`ending faulted: ${err.stack ?? err}`);
  } finally {
    ctx.close();
    try {
      unlinkSync(recordFile);
    } catch {
      // already gone
    }
  }
  process.exit(0);
}

for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, () => finish(stopWhy()));
process.on('uncaughtException', (err) => {
  say(`fault: ${err.stack ?? err}`);
  finish('fault');
});
process.on('exit', () => {
  for (const c of engine.children) {
    try {
      c.kill('SIGKILL');
    } catch {
      // already gone
    }
  }
});

const address = await engine.start(0);
const port = Number(new URL(address).port);
writeFileSync(recordFile, `${JSON.stringify({
  pid: process.pid,
  port,
  idea: idea.id,
  name: idea.name,
  session: given.session ?? null,
  started: now(),
})}\n`);
say(`serving ${idea.id} at ${address}`);
engine.say(idea.spark);
