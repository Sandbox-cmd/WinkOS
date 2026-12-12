// service.mjs: the background service on macOS (S4 §8). `wink service run` is one process, kept
// alive by launchd, which only the person installs: each minute it closes stale runs, hands held
// acts to the gate (sendHeld in pack/gate/lib/act.mjs), ticks standing work through the gate
// (tickOnce in pack/gate/lib/attend.mjs, S6 §3) and starts due queue lines through the
// runner within the limits, tonight's lines only inside the night window (S6 §4); it wakes early
// when a held act falls due. One at a time: service.pid in the state directory, made by a create
// that fails if it exists. `--plist` and the bare command only print; nothing here installs,
// loads or removes a LaunchAgent.
//
// Where it works. launchd starts it with a bare environment, so the folder and the state directory
// are found as every `wink` command finds them: WINK_STATE, else ~/.local/state/wink, and in it the
// `folder` file, unless WINK_FOLDER is set. The plist carries the WINK_STATE and WINK_FOLDER of the
// terminal that printed it, so a service installed from a rehearsal window serves the rehearsal.
//
//   serve(ctx, { env }) -> Promise<void>
//     the minute loop, until SIGTERM or SIGINT; refuses a second service.
//   serviceRuns(state) -> process ID | null
//   plist({ nodePath, winkFile, errorPath, env }) -> string
//     the property list: Label org.winkos.service, ProgramArguments, EnvironmentVariables when
//     env names a folder or state directory, RunAtLoad, KeepAlive, StandardErrorPath.
//   installLine({ nodePath, winkFile }) -> string
//     the one command the person pastes to install it.
//   uninstallLine() -> string
//     the one command that removes it.
//   where(state) -> { nodePath, winkFile, errorPath }
//     the remembered node-path (else this Node), this pack's wink.mjs, and the error file.

import { linkSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Plain, expandHome } from '../gate/lib/paths.mjs';
import { readAll } from '../gate/lib/log.mjs';
import { actsStatus, sendHeld } from '../gate/lib/act.mjs';
import * as standing from '../gate/lib/attend.mjs';
import { limit } from '../gate/lib/decide.mjs';
import { LIMITS } from '../gate/lib/folder.mjs';
import { closeStale, readQuiet, removeQuiet, startRun } from './runner.mjs';
import { dropLine, dueLines, nightOf, readQueue } from './queue.mjs';
import { running } from './view.mjs';

const LABEL = 'org.winkos.service';
const AGENT = `~/Library/LaunchAgents/${LABEL}.plist`;
const MINUTE = 60_000;
const SIGNALS = ['SIGTERM', 'SIGINT', 'SIGHUP'];
const say = (text) => process.stderr.write(`wink service: ${text}\n`);
const pidFile = (state) => join(state, 'service.pid');


export function serviceRuns(state) {
  const pid = Number(readQuiet(pidFile(state)));
  return running(pid) ? pid : null;
}

// service.pid made whole by a link, which fails if the file exists, so a second service never
// reads a half-written one; a file whose process is gone is replaced. Answers the other service's
// process ID, or null once this one holds it.
function claim(state) {
  mkdirSync(state, { recursive: true });
  const own = join(state, `service.pid.${process.pid}`);
  writeFileSync(own, `${process.pid}\n`);
  try {
    for (let tries = 0; tries < 2; tries += 1) {
      try {
        linkSync(own, pidFile(state));
        return null;
      } catch (err) {
        if (err.code !== 'EEXIST') throw err;
      }
      const other = serviceRuns(state);
      if (other) return other;
      removeQuiet(pidFile(state));
    }
    return serviceRuns(state) ?? 0;
  } finally {
    removeQuiet(own);
  }
}

// One queue line started through the runner; answers once its run.started is logged (true) or
// the runner refused it (false). The run itself goes on, kept in `runs`.
function launch(ctx, env, line, runs, told, night) {
  return new Promise((resolveStart) => {
    const handover = line.idea === 'handover';
    let kind = 'idea';
    if (handover) kind = 'handover';
    else if (line.errand) kind = 'errand';
    else if (line.fresh) kind = 'new';
    const run = startRun(ctx, {
      kind,
      idea: handover || line.fresh ? null : line.idea,
      // a tonight line's run carries its night, which night_runs counts (S6 §4)
      night: line.when === 'tonight' ? night.at : null,
      words: null,
      work: line.work || null,
      startedBy: 'service',
      queueLine: line.text,
      env,
      onStart: () => resolveStart(true),
    }).catch((err) => {
      const why = err instanceof Plain ? err.message : `a fault: ${err.stack ?? err}`;
      // a refusal is said once, not every minute
      if (told.get(line.sha256) !== why) say(`line ${line.n} of queue.md did not start: ${why}`);
      told.set(line.sha256, why);
      resolveStart(false);
    });
    runs.add(run);
    run.finally(() => runs.delete(run));
  });
}

// The due lines, the earlier in the file first; each started one-off line leaves the file.
async function startDue(ctx, env, runs, told) {
  const { dir } = ctx.folder();
  const tried = new Set();
  for (;;) {
    const queue = readQueue(dir);
    const now = Date.now();
    const night = nightNow(ctx, now);
    const { due } = dueLines(queue, readAll(dir), now, night);
    const line = due.find((l) => !tried.has(l.sha256));
    if (!line) return;
    tried.add(line.sha256);
    if (!(await launch(ctx, env, line, runs, told, night))) continue;
    told.delete(line.sha256);
    if (!line.when.startsWith('daily') && !dropLine(dir, queue.bytes, line)) {
      say(`line ${line.n} of queue.md changed while it started, so the file was left as it is`);
    }
  }
}

// The night as the approved settings give it (S6 §8): its window, its runs, and the start of the
// window `now` falls in, or null outside it.
function nightNow(ctx, now) {
  const set = ctx.settings();
  const window = set.night_window || LIMITS.night_window;
  return { window, runs: limit(set, 'night_runs'), at: nightOf(window, now) };
}

// One minute of standing work (S6 §3, "Who ticks"), through the gate's own call, which never
// throws: arrivals, duties, and the night plan, which only the service writes (service: true).
async function tickStanding(ctx) {
  if (typeof standing.tickOnce !== 'function') return;
  await standing.tickOnce(ctx, { now: Date.now(), service: true });
}

// The next wake: a minute, or sooner when a held act falls due.
function nextWake(ctx) {
  try {
    const held = actsStatus(readAll(ctx.folder().dir)).held
      .map((h) => Date.parse(h.until) - Date.now() + 1000)
      .filter((ms) => ms > 0);
    return Math.min(MINUTE, ...held);
  } catch {
    return MINUTE;
  }
}

export async function serve(ctx, { env }) {
  const other = claim(ctx.state);
  if (other !== null) {
    throw new Plain(`A Wink service already runs (process ${other}), and only one runs at a ` +
      'time, so this one stops.');
  }
  const runs = new Set(), told = new Map();
  let stopping = false, wake = null;
  const stop = () => {
    stopping = true;
    wake?.();
  };
  for (const sig of SIGNALS) process.on(sig, stop);
  try {
    while (!stopping) {
      try {
        await closeStale(ctx, readAll(ctx.folder().dir));
        await sendHeld(ctx);
        await tickStanding(ctx);
        await startDue(ctx, env, runs, told);
      } catch (err) {
        say(err instanceof Plain ? err.message : `a fault: ${err.stack ?? err}`);
      }
      if (stopping) break;
      await new Promise((done) => {
        const timer = setTimeout(done, nextWake(ctx));
        wake = () => {
          clearTimeout(timer);
          done();
        };
      });
    }
    // each run's runner hears the same signal and ends its run, by: person
    await Promise.allSettled([...runs]);
  } finally {
    for (const sig of SIGNALS) process.off(sig, stop);
    if (serviceRuns(ctx.state) === process.pid) removeQuiet(pidFile(ctx.state));
  }
}

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const pair = (key, value) => [`  <key>${key}</key>`, `  ${value}`];

export function plist({ nodePath, winkFile, errorPath, env = {} }) {
  const places = ['WINK_FOLDER', 'WINK_STATE']
    .filter((k) => env[k])
    .map((k) => `    <key>${k}</key><string>${xml(resolve(expandHome(env[k])))}</string>`);
  const args = [nodePath, winkFile, 'service', 'run'].map((a) => `    <string>${xml(a)}</string>`);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" ' +
      '"http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    ...pair('Label', `<string>${LABEL}</string>`),
    ...pair('ProgramArguments', '<array>'),
    ...args,
    '  </array>',
    ...(places.length ? [...pair('EnvironmentVariables', '<dict>'), ...places, '  </dict>'] : []),
    ...pair('RunAtLoad', '<true/>'),
    ...pair('KeepAlive', '<true/>'),
    ...pair('StandardErrorPath', `<string>${xml(errorPath)}</string>`),
    '</dict>',
    '</plist>',
  ].join('\n');
}

// A path as one shell word.
const word = (s) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, '\'\\\'\'')}'`);

export const installLine = ({ nodePath, winkFile }) => `${word(nodePath)} ${word(winkFile)} ` +
  `service --plist > ${AGENT} && launchctl bootstrap gui/$(id -u) ${AGENT}`;

export const uninstallLine = () => `launchctl bootout gui/$(id -u)/${LABEL} && rm ${AGENT}`;

export const where = (state) => ({
  nodePath: readQuiet(join(state, 'node-path')) || process.execPath,
  winkFile: realpathSync(fileURLToPath(new URL('../gate/wink.mjs', import.meta.url))),
  errorPath: join(state, 'service-errors.txt'),
});
