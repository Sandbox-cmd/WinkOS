// pack/run/: Wink's runner (stage 4). It starts the person's own, unmodified Claude Code once per
// piece of work, unattended, watches it, stops it at its limits, and logs how it ended. Its rule
// (S4 §2), which every module here keeps:
//
//   Code in pack/run/ starts work and reads the log. It never decides allow, knock or deny. It
//   never reads or writes policy/ or the state directory's approvals (policy.json, keys/, frozen);
//   the gate hands it the settings it needs (ctx.settings(), read by runSettings in view.mjs). It
//   appends to the log only through the gate's append, ctx.log, and keeps bytes only through
//   ctx.keep. In the folder it writes only queue.md. It never passes the host a flag that skips
//   permissions. It installs nothing and never reads a credential or a sign-in. It imports only
//   node: modules, its own files and pack/gate/lib/.
//
// It runs in the `wink` process as its own log writer, as `wink call` does: its ctx is the gate's
// makeContext({ folderFlag, env }) from pack/gate/lib/tools.mjs.
//
// cli.mjs: `wink run`, `runs`, `stop`, `service` and `board` (S4 §3): arguments, refusals, and the
// start and end lines printed. pack/gate/wink.mjs routes each command here, bare `wink` as `runs`.
//
//   main(command, { args, json, folderFlag, env }) -> Promise<exit code>
//     command     'run' | 'runs' | 'stop' | 'service' | 'board'
//     args        the words after the command, with --json and --folder taken out
//     json        true with --json
//     folderFlag  the --folder value, or undefined
//     env         process.env unless given
//     exit code   0 finished or queued, 2 refused, 3 any other end

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { Plain } from '../gate/lib/paths.mjs';
import { makeContext } from '../gate/lib/tools.mjs';
import { readAll } from '../gate/lib/log.mjs';
import { liveRuns, startRun, stopFile } from './runner.mjs';
import { ENDED, ideasIn, runsText, runsView } from './view.mjs';
import { appendLine, named, queueView, whenReads } from './queue.mjs';
import { installLine, plist, serve, serviceRuns, uninstallLine, where } from './service.mjs';

const say = (text) => process.stdout.write(`${text}\n`);

// <idea> is an idea's ID, or words matching exactly one idea's name, case ignored (S4 §3).
function pick(dir, given) {
  const found = named(ideasIn(dir), given.trim());
  if (found && found.id !== 'handover') return found;
  throw new Plain(`No one idea is called ${JSON.stringify(given)}; give an idea's ID, or a name ` +
    'only one idea has, or new or handover.');
}

const count = (n) => Number(n).toLocaleString('en-US');

// "finished in 0.8 minutes, 14 turns, claude-sonnet-…, 41,200 tokens in, 3,100 out, about $0.02
// at API list price, not charged on your plan" (S4 §3)
function closing(name, b) {
  const turns = `${b.turns ?? 0} turn${b.turns === 1 ? '' : 's'}`;
  const tokens = b.tokens
    ? `${count(b.tokens.in)} tokens in, ${count(b.tokens.out)} out`
    : 'no token count';
  const usd = Number(b.estimate);
  const price = b.estimate === null
    ? 'no price estimate'
    : `about $${usd.toFixed(usd >= 0.01 ? 2 : 4)} at API list price, not charged on your plan`;
  const figures = `${b.minutes} minutes, ${turns}, ${b.model ?? 'an unknown model'}, ${tokens}, ` +
    price;
  const why = b.ended === 'finished' ? '' : ` It ${ENDED[b.ended]} because ${b.reason}.`;
  // ended and waiting are two things, said in the words every view uses (S4, rulings)
  const waiting = b.waits
    ? ` It ${b.waits}, on Wink's board (wink board); wink runs lists it.`
    : '';
  return `The run on ${name} ${ENDED[b.ended]} in ${figures}.${why}${waiting}`;
}

// `wink run … --when "<when>"`: one line appended to queue.md, nothing started (S4 §7).
function queueIt(dir, [first, ...rest], when) {
  if (first === 'new') {
    throw new Plain('wink run new starts at once and cannot be queued with --when, because a ' +
      'queued line never makes a new idea; type it when you want it to start.');
  }
  if (!whenReads(when ?? '')) {
    throw new Plain('Write --when as daily HH:MM, as YYYY-MM-DD HH:MM (local time), or as next.');
  }
  const work = rest.join(' ').trim();
  if (!first || (first === 'handover' && work) || /[\r\n]/.test(work)) {
    throw new Plain('Queue an idea with one line of work, or a handover with none: wink run ' +
      '<idea> ["<work>"] --when "<when>", or wink run handover --when "<when>".');
  }
  const idea = first === 'handover' ? 'handover' : pick(dir, first).id;
  const text = appendLine(dir, { when, idea, work });
  // the line as written, with one full stop after it, never two (R8)
  const stop = text.endsWith('.') ? '' : '.';
  say(`Queued in queue.md: ${text}${stop} Nothing started; the background service starts it ` +
    'when it is due, and wink runs lists it.');
  return 0;
}

async function run(ctx, args, json, env) {
  const at = args.indexOf('--when');
  if (at >= 0) {
    const rest = args.filter((a, i) => i !== at && i !== at + 1);
    return queueIt(ctx.folder().dir, rest, args[at + 1]);
  }
  const [first, ...rest] = args;
  if (!first) {
    throw new Plain('Name what to run: wink run <idea> ["<work>"], wink run new "<words>", or ' +
      'wink run handover.');
  }
  const typed = rest.join(' ');
  const words = typed.trim() ? typed : null;
  const kind = first === 'new' || first === 'handover' ? first : 'idea';
  if (kind === 'new' && !words) {
    throw new Plain('wink run new needs the idea in your words: wink run new "<words>".');
  }
  if (kind === 'handover' && words) {
    throw new Plain('wink run handover takes no words: it writes one handover covering every ' +
      'idea.');
  }
  const idea = kind === 'idea' ? pick(ctx.folder().dir, first) : null;
  const startedBy = 'terminal';
  const { started, ended, name } = await startRun(ctx, {
    kind,
    idea: idea?.id ?? null,
    words,
    startedBy,
    queueLine: null,
    env,
  });
  say(json ? JSON.stringify({ started, ended }) : closing(name, ended.body));
  return ended.body.ended === 'finished' ? 0 : 3;
}

function runs(ctx, args, json) {
  const now = Date.now();
  const queue = queueView(ctx.folder().dir, readAll(ctx.folder().dir), now);
  const view = runsView(ctx, { now, queue, service: serviceRuns(ctx.state) });
  say(json ? JSON.stringify(view) : runsText(view));
  return 0;
}

// The owning runner sees stop/<run id> within a quarter of a second and ends the run, by: person
// (S4 §3), by the kill sequence (S4 §5). How long the end takes is the host's: R8 saw 3 seconds
// from the stop to the runner's exit, and the sequence forces it at 10 and 20 seconds.
function stop(ctx, [id]) {
  const live = liveRuns(readAll(ctx.folder().dir), ctx.state).find((l) => l.id === id);
  if (!live) {
    throw new Plain(`No run ${id ?? '(none named)'} is under way; wink runs lists the runs ` +
      'that are.');
  }
  const file = stopFile(ctx.state, live.id);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${process.pid}\n`);
  say(`Asked run ${live.id} to stop: its runner interrupts Claude Code at once, forces it to end ` +
    'after 10 seconds and then 20 seconds if it is still running, and logs how it ended.');
  return 0;
}

// `wink board` (S4 §3): this process serves the board in the foreground, as a gate serves it,
// entered through the gate's own single-use address, until the person presses Ctrl-C. It opens
// the person's browser; where none opens, or with WINK_NO_BROWSER=1, it prints the address here,
// in the person's own terminal, never in an answer a model reads (S2 §19).
async function board(ctx) {
  const { makeBoard } = await import('../gate/lib/board.mjs');
  const served = makeBoard(ctx);
  const opened = ctx.env.WINK_NO_BROWSER === '1' ? null : await served.open();
  const ttl = Number(ctx.env.WINK_TOKEN_TTL_MS) > 0 ? Number(ctx.env.WINK_TOKEN_TTL_MS) : 30_000;
  const once = `works once, within ${Math.round(ttl / 1000)} seconds`;
  const until = 'the board stays open until you press Ctrl-C here';
  const at = opened?.board_opened ? null : (await served.address()).board;
  say(at
    ? `Wink's board is at ${at}; that address ${once}, and ${until}.`
    : `Opened Wink's board in your browser; its address ${once}, and ${until}.`);
  // the board's server never keeps a process alive by itself, so this waits for the signal
  const keep = setInterval(() => {}, 1 << 30);
  await new Promise((resolve) => {
    for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(sig, resolve);
  });
  clearInterval(keep);
  served.close();
  return 0;
}

// `wink service` prints the one command the person pastes; `--plist` prints the file it makes;
// `wink service run` is the service itself (S4 §8). Nothing here installs it.
async function service(ctx, args, json, env) {
  if (args[0] === 'run') {
    await serve(ctx, { env });
    return 0;
  }
  const at = where(ctx.state);
  if (args.includes('--plist')) {
    say(plist({ ...at, env }));
    return 0;
  }
  const pid = serviceRuns(ctx.state);
  say(pid
    ? `The background service runs (process ${pid}). To remove it, paste this in your own ` +
      `terminal: ${uninstallLine()}`
    : 'The background service is not running. To install it, paste this in your own terminal ' +
      '(Wink never installs it for you):');
  if (!pid) say(installLine(at));
  return 0;
}

const COMMANDS = { run, runs, stop, service, board };

export async function main(command, { args = [], json = false, folderFlag, env } = {}) {
  if (!COMMANDS[command]) {
    process.stderr.write(`wink: wink ${command} is not a command of the runner.\n`);
    return 2;
  }
  const given = env ?? process.env;
  const ctx = makeContext({ folderFlag, env: given });
  try {
    return await COMMANDS[command](ctx, args, json, given);
  } catch (err) {
    if (!(err instanceof Plain)) throw err;
    process.stderr.write(`wink: ${err.message}\n`);
    return 2;
  } finally {
    ctx.close();
  }
}
