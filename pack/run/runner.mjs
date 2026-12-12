// runner.mjs: one run (S4 §4, §5, §6). It picks the session's ID, logs run.started through
// ctx.log (with `session` and `kept_to`, the idea the run is kept to or null, which the gate reads
// to treat the session as kept: pack/gate/lib/sandbox.mjs), writes the settings block's file in
// the state directory, spawns the seat in a process group of its own, holds the clock and the stop
// files, runs the kill sequence, and logs run.ended; it closes stale starts. Before a start it
// refuses, in one sentence each: a log that does not verify, a live run on the idea, runs_at_once
// reached, the weekly stop reached, no `claude` found. The checks and the start are made under
// one lock in the state directory, so two runners cannot both pass them.
//
//   startRun(ctx, { kind, idea, words, startedBy, queueLine, env, work, onStart })
//       -> Promise<{ started, ended, name }>
//     kind 'new' | 'idea' | 'handover' | 'errand' (S6: an open errand's ID as idea, run at the
//     folder's root); idea the idea's ID (null for new and handover); words the
//     person's typed words or null, logged first through the gate's said() with origin
//     'terminal'; startedBy 'terminal' | 'service'; queueLine the queue line's text or null, and
//     work its work, quoted in the prompt and never logged as said; onStart(started) is called
//     once run.started is logged; night, for a tonight line, the night it runs in (S6 §4), kept
//     on run.started. started and ended are the two log lines, name what the run was
//     on; the closing sentence is cli.mjs's to print. A refusal is thrown as a Plain sentence
//     before anything is logged.
//   liveRuns(lines, state) -> run.started lines
//     starts with no end whose runner_pid still runs and whose child, once recorded, still runs.
//   closeStale(ctx, lines) -> Promise<run.ended lines>
//     closes each start with no end whose runner is gone (its process ID no longer runs, or its
//     child is gone and its minutes long past), as fell-short, "the runner's process was gone";
//     a child still running under the run's session is first stopped by the kill sequence.
//   stopFile(state, runId) -> path
//     stop/<run id> in the state directory, which `wink stop` writes and the owning runner reads.
//   killGroup(pgid) -> Promise<number>
//     SIGINT, SIGTERM at 10 s, SIGKILL at 20 s, then whatever is left; answers left_running.

import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync } from 'node:fs';
import { readFileSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { Plain } from '../gate/lib/paths.mjs';
import { sha256hex } from '../gate/lib/canonical.mjs';
import { newId } from '../gate/lib/ids.mjs';
import { readAll, verify } from '../gate/lib/log.mjs';
import { runFaults } from '../gate/lib/runs.mjs';
import { said } from '../gate/lib/hook.mjs';
import { lapseMs } from '../gate/lib/act.mjs';
import { findClaude, guard, promptFor, rememberClaude, seatArgs } from './claude.mjs';
import { seatEnv, seatSettings, seatTools, streamReader } from './claude.mjs';
import { doneTest, parkedBy, runWriters, whichEnd } from './ends.mjs';
import { childAlive, childFile, errandsIn, ideasIn, liveStarts, processes } from './view.mjs';
import { running } from './view.mjs';
import { runSettings, waitsWords, weekFigure } from './view.mjs';
import { notice, readStop, stopFile } from './notice.mjs';
import { readQueue } from './queue.mjs';
import { arrivalOf, watchedGlobs, watchedRoots } from '../gate/lib/attend.mjs';

// the pack this runner ships in, given to the seat as --plugin-dir (S4 §5)
const PACK = dirname(dirname(fileURLToPath(import.meta.url)));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const liveRuns = (lines, state) => liveStarts(lines, state);

// stop/<run id>, written by `wink stop` and, for a broken premise, by notice.mjs (S6 §6)
export { stopFile };

// what a run.ended says when the runner did not see the run's end
const UNSEEN = {
  exit: null, subtype: null, model: null, turns: null, minutes: null, tokens: null,
  estimate: null, basis: 'list', plan_week: null, refused: null,
  knocks: [], left_open: [], unsettled: [], left_running: null,
};
const GONE = 'the runner\'s process was gone';

// A start whose runner is gone: its process ID no longer runs, or (the ID reused by another
// program) its child is gone and its minutes ended long ago.
function stale(state, l, now) {
  if (!running(l.body?.runner_pid)) return true;
  const minutes = Number(l.body?.limits?.run_minutes) || 15;
  return childAlive(state, l) === false && now - Date.parse(l.at) > (minutes + 5) * 60_000;
}

export async function closeStale(ctx, lines) {
  const ended = new Set(lines.filter((l) => l.kind === 'run.ended').map((l) => l.ref));
  const now = Date.now();
  const gone = lines.filter((l) => l.kind === 'run.started' &&
    !ended.has(l.id) &&
    stale(ctx.state, l, now));
  // a child still running under the run's session, its runner gone, has no clock: stop it
  const stopped = new Map();
  for (const l of gone.filter((s) => childAlive(ctx.state, s))) {
    const { pgid } = JSON.parse(readFileSync(childFile(ctx.state, l.id), 'utf8'));
    stopped.set(l.id, await killGroup(pgid));
  }
  return locked(ctx.state, () => {
    const closed = new Set(readAll(ctx.folder().dir)
      .filter((l) => l.kind === 'run.ended')
      .map((l) => l.ref));
    return gone.filter((l) => !closed.has(l.id)).map((l) => ctx.log({
      source: 'gate',
      stamp: 'happened',
      kind: 'run.ended',
      ref: l.id,
      body: {
        ...UNSEEN,
        ended: 'fell-short',
        reason: stopped.has(l.id)
          ? `${GONE}, and its Claude Code still ran with no clock, so it was stopped`
          : GONE,
        by: null,
        session: l.body?.session ?? null,
        left_running: stopped.get(l.id) ?? null,
      },
    }));
  });
}

// The processes in a group, zombies left out (they are gone, only not yet reaped).
const members = (pgid) => processes()
  .filter((p) => p.pgid === pgid && !p.stat.startsWith('Z'))
  .map((p) => p.pid);

const signal = (pgid, sig) => {
  try {
    process.kill(-pgid, sig);
  } catch {
    // the group is already gone
  }
};

async function until(test, ms) {
  const end = Date.now() + ms;
  while (!test()) {
    if (Date.now() >= end) return false;
    await sleep(100);
  }
  return true;
}

// Once the seat is gone: anything left in its group gets SIGTERM and, 1.5 s later, SIGKILL, and
// is counted in left_running. A process that left the group (a new session of its own) is not
// seen here.
async function sweep(pgid) {
  await until(() => members(pgid).length === 0, 1000);
  const left = members(pgid).length;
  if (!left) return 0;
  signal(pgid, 'SIGTERM');
  if (!(await until(() => members(pgid).length === 0, 1500))) signal(pgid, 'SIGKILL');
  await until(() => members(pgid).length === 0, 1000);
  return left;
}

// The seat leads its group, so its own process ID is the group's.
export async function killGroup(pgid) {
  signal(pgid, 'SIGINT');
  if (!(await until(() => !running(pgid), 10_000))) {
    signal(pgid, 'SIGTERM');
    if (!(await until(() => !running(pgid), 10_000))) signal(pgid, 'SIGKILL');
  }
  await until(() => !running(pgid), 2000);
  return sweep(pgid);
}

// One lock in the state directory around the refusals and run.started, so two runners starting
// at once cannot both pass "no live run on the idea" or runs_at_once.
async function locked(state, work) {
  const file = join(state, 'run.lock');
  mkdirSync(state, { recursive: true });
  for (let tries = 0; ; tries += 1) {
    try {
      const fd = openSync(file, 'wx');
      writeSync(fd, String(process.pid));
      closeSync(fd);
      break;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      const holder = Number(readQuiet(file) || 0);
      // a holder that is gone, or one that has held it past any start's few seconds
      if ((holder > 0 && !running(holder)) || tries > 400) removeQuiet(file);
      await sleep(25);
    }
  }
  try {
    return await work();
  } finally {
    removeQuiet(file);
  }
}

export function readQuiet(file) {
  try {
    return readFileSync(file, 'utf8').trim();
  } catch {
    return '';
  }
}

export function removeQuiet(file) {
  try {
    unlinkSync(file);
  } catch {
    // already gone
  }
}

const NO_CLAUDE = 'Wink could not find Claude Code\'s program, claude, on your PATH or in the ' +
  'state directory\'s claude-path file, so no run started; install Claude Code by hand, or run ' +
  'wink run once from a terminal where claude works.';

// WINK_CLAUDE (the saved cases' setting, S4 §12) is started as a program, as claude is, so it
// must be a file this Mac can run; the stand-in seat is a Node module, started through a wrapper.
const standInRefused = (given) => `WINK_CLAUDE names ${given}, which is not a file this Mac can ` +
  'run, so no run started; point it at a small wrapper that can be run (chmod +x) and starts ' +
  'node on checks/lib/stand-in-seat.mjs with the same arguments, as the saved cases write it.';

// The refusals of S4 §3 and §6 that read the log, each one sentence that says the limit, the
// figure and where the person changes it.
function refusals(ctx, dir, lines, { idea, name, limits }) {
  if (!verify(dir, ctx.state).clean || runFaults(dir, lines).length) {
    throw new Plain('Wink\'s log does not verify, so no run starts until it does; wink verify ' +
      'says what is wrong.');
  }
  const live = liveStarts(lines, ctx.state);
  const same = idea && live.find((l) => l.ref === idea);
  if (same) {
    throw new Plain(`A run on ${name} is already under way (run ${same.id}), and two runs ` +
      `never work one idea; wait for it to end, or stop it with wink stop ${same.id}.`);
  }
  if (live.length >= limits.runs_at_once) {
    throw new Plain(`${live.length} runs are under way, as many as runs at once allows ` +
      `(${limits.runs_at_once}); queue this one with --when next, or change runs_at_once on ` +
      'the board.');
  }
  const week = weekFigure(lines);
  if (week && week.used >= limits.plan_week_stop) {
    throw new Plain(`Your plan has used ${week.used}% of its week, and new runs stop at ` +
      `${limits.plan_week_stop}% (the weekly stop, plan_week_stop), so no run starts until the ` +
      'week resets; you can change the stop on the board.');
  }
}

// What the host says its version is, or null; asking starts no model.
function hostVersion(program, env) {
  const r = spawnSync(program, ['--version'], { env, encoding: 'utf8', timeout: 10_000 });
  return /\d+\.\d+\.\d+/.exec(r.stdout ?? '')?.[0] ?? null;
}

const kept = (ctx, text) => ctx.keep(Buffer.from(text, 'utf8'));

// Under the lock: stale starts closed, the refusals, the person's words, the settings file, the
// arguments kept by hash, and run.started.
function begin(ctx, dir, ask) {
  const lines = readAll(dir);
  const { kind, idea, words, work, limits } = ask;
  // an errand's run (S6 §3) names an open errand; any other names an idea
  const known = kind === 'errand' ? errandsIn(dir) : ideasIn(dir);
  const found = idea ? known.find((i) => i.id === idea) : null;
  if (idea && !found) {
    const what = kind === 'errand' ? 'open errand' : 'idea';
    throw new Plain(`This Wink folder holds no ${what} ${idea}.`);
  }
  const name = found?.name ?? (kind === 'new' ? 'new work' : 'a handover');
  refusals(ctx, dir, lines, { idea, name, limits });
  const session = randomUUID();
  // the person's typed words, logged as his before anything starts (S4 §5)
  const saidId = typeof words === 'string' ? said(ctx, dir, words, session, 'terminal') : null;
  const runId = newId();
  const ideaDir = found && kind !== 'errand' ? join(dir, found.path) : null;
  // the arrival that fired a duty's queue line, by its record's path under inbox/, and the places
  // an approved duty or interest watches, which the shell may not read (S6, rulings after the
  // second round)
  const arrival = arrivalOf(dir, ctx.state, lines, ask.queueLine);
  const watched = watchedRoots(dir, watchedGlobs(dir, ctx.state, lines), ideaDir);
  const prompt = promptFor({ run: runId, kind, idea, name, said: saidId, words: words ?? work,
    arrival });
  const settingsFile = join(ctx.state, 'runs', `${runId}.settings.json`);
  const block = seatSettings({ folder: dir, ideaDir, watched });
  const settings = `${JSON.stringify(block, null, 2)}\n`;
  mkdirSync(dirname(settingsFile), { recursive: true });
  writeFileSync(settingsFile, settings);
  const args = seatArgs({
    prompt,
    pack: PACK,
    model: limits.run_model,
    turns: limits.run_turns,
    folder: dir,
    ideaDir,
    session,
    settingsFile,
    kind,
  });
  const started = ctx.log({
    id: runId,
    source: 'gate',
    stamp: 'happened',
    kind: 'run.started',
    ref: idea ?? null,
    body: {
      kind,
      seat: 'claude-code',
      started_by: ask.startedBy ?? 'terminal',
      said: saidId,
      queue_line_sha256: ask.queueLine ? sha256hex(Buffer.from(ask.queueLine, 'utf8')) : null,
      prompt_sha256: kept(ctx, prompt),
      args_sha256: kept(ctx, JSON.stringify(args)),
      settings_sha256: kept(ctx, settings),
      limits,
      runner_pid: process.pid,
      host_version: ask.version,
      session,
      kept_to: kind === 'idea' ? idea : null,
      // the night a tonight line ran in, which night_runs counts (S6 §4)
      ...(ask.night ? { night: ask.night } : {}),
    },
  });
  return { started, name, args, session, ideaDir, cwd: ideaDir ?? dir, kind, idea, limits };
}

export async function startRun(ctx, opts) {
  const { kind, idea, words, startedBy, queueLine, env, work, onStart, night } = opts;
  const { dir } = ctx.folder();
  const limits = runSettings(ctx.settings());
  const program = findClaude(env, ctx.state);
  if (!program) throw new Plain(env.WINK_CLAUDE ? standInRefused(env.WINK_CLAUDE) : NO_CLAUDE);
  rememberClaude(env, ctx.state, program);
  const childEnv = seatEnv(env, { folder: dir, state: ctx.state });
  const version = hostVersion(program, childEnv);
  const ask = { kind, idea, words, work, startedBy, queueLine, limits, version, night };
  await closeStale(ctx, readAll(dir));
  const run = await locked(ctx.state, () => begin(ctx, dir, ask));
  onStart?.(run.started);
  Object.assign(run, { program, env: childEnv, dir });
  try {
    return await watch(ctx, run);
  } catch (err) {
    // whatever went wrong, the run is closed in the log and its processes stopped
    const left = run.pid ? await killGroup(run.pid) : null;
    const ended = ctx.log({
      source: 'gate',
      stamp: 'happened',
      kind: 'run.ended',
      ref: run.started.id,
      body: {
        ...UNSEEN,
        ended: 'fell-short',
        reason: `the runner met a fault: ${err.message}`,
        by: null,
        session: run.session,
        left_running: left,
      },
    });
    return { started: run.started, ended, name: run.name };
  }
}

// Effects the run's writers left last dispatched or unknown (S2 §8): an act cut off mid-way.
function unsettled(lines, writers) {
  const keys = new Set(lines
    .filter((l) => l.kind === 'effect' && writers.has(l.writer))
    .map((l) => l.body.key));
  return [...keys].filter((key) => {
    const last = lines.findLast((l) => l.kind === 'effect' && l.body.key === key);
    return ['dispatched', 'unknown'].includes(last?.body.state);
  });
}

// A knock that cannot wait is told to the person once, at the run's end (S4 §9), weighed against
// the next handover line of the queue. A notice that fails never fails the run.
async function tell(ctx, run, knocks, says) {
  try {
    const queue = readQueue(run.dir);
    const lapse = lapseMs(run.dir, ctx.state);
    await notice(ctx, { name: run.name, says, knocks, queue, lapse, env: run.env });
  } catch (err) {
    process.stderr.write(`wink: the notice failed: ${err.message}\n`);
  }
}

const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];

// The seat, from its start to run.ended.
async function watch(ctx, run) {
  const { state } = ctx;
  const runId = run.started.id;
  const t0 = Date.now();
  const reader = streamReader();
  const flags = { clock: false, stopped: false, guard: null };
  let killing = null, checked = false;
  const child = spawn(run.program, run.args, {
    cwd: run.cwd,
    env: run.env,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  run.pid = child.pid;
  // the child, recorded so a runner killed outright leaves it findable (orchestrator, ruling 3)
  const record = JSON.stringify({ pgid: child.pid ?? null, session: run.session });
  if (child.pid) writeFileSync(childFile(state, runId), record);
  const halt = (why, reason = null) => {
    if (killing || !child.pid) return;
    flags[why] = reason ?? true;
    killing = killGroup(child.pid);
  };
  const exited = new Promise((resolve) => {
    child.once('exit', (code, sig) => resolve({ code, sig }));
    child.once('error', (err) => resolve({ code: null, sig: null, err }));
  });
  // the stream: kept only under WINK_KEEP_STREAM (S4 §5), read for three events and the turns
  const keep = run.env.WINK_KEEP_STREAM ? join(run.env.WINK_KEEP_STREAM, `${runId}.jsonl`) : null;
  if (keep) mkdirSync(dirname(keep), { recursive: true });
  const tools = seatTools(run.ideaDir);
  const lines = createInterface({ input: child.stdout });
  lines.on('line', (text) => {
    if (keep) appendFileSync(keep, `${text}\n`);
    const ev = reader.take(text);
    // the guard reads the first system/init, or its absence at the first event that is not a
    // system line
    if (!ev || checked || (ev.type === 'system' && ev.subtype !== 'init')) return;
    checked = true;
    const init = ev.type === 'system' ? ev : null;
    const why = guard(init, { model: run.limits.run_model, tools });
    if (why) halt('guard', why);
  });
  const streamed = new Promise((resolve) => lines.once('close', resolve));
  child.stderr.resume();
  const clock = setTimeout(() => halt('clock'), run.limits.run_minutes * 60_000);
  const stop = stopFile(state, runId);
  // a stop file naming a premise ends the run by: premise (S6 §6); any other, by: person
  const poll = setInterval(() => existsSync(stop) && halt('stopped', readStop(stop)), 250);
  // the person's own stop at the terminal stops the run, as wink stop does
  const onSignal = () => halt('stopped');
  for (const sig of SIGNALS) process.on(sig, onSignal);
  const { code, sig, err } = await exited;
  clearTimeout(clock);
  clearInterval(poll);
  await Promise.race([streamed, sleep(2000)]);
  const left = killing ? await killing : await sweep(child.pid);
  for (const s of SIGNALS) process.off(s, onSignal);
  removeQuiet(stop);
  if (err) flags.guard ??= `Claude Code could not be started: ${err.message}`;
  if (!checked) flags.guard ??= guard(null, { model: run.limits.run_model, tools });
  return end(ctx, run, { code, sig, flags, left, minutes: (Date.now() - t0) / 60_000, reader });
}

// Reads how the run ended from the log and the folder, logs run.ended, and tells the person of a
// knock that cannot wait.
async function end(ctx, run, { code, sig, flags, left, minutes, reader }) {
  const { dir } = run;
  const lines = readAll(dir);
  const writers = runWriters(lines, run.session);
  const clean = verify(dir, ctx.state).clean && !runFaults(dir, lines).length;
  const done = clean
    ? doneTest(run.kind, { folder: dir, lines, start: run.started, writers })
    : { done: false, missing: 'the log does not verify, so nothing in it counts', left_open: [] };
  const park = parkedBy(ctx, { lines, writers, idea: run.idea });
  const facts = reader.facts();
  // the host's own figure where its result gives one, else the runner's count (R8)
  const turns = facts.host_turns ?? facts.turns;
  const how = whichEnd({
    clock: flags.clock,
    stopped: flags.stopped,
    exit: code,
    signal: sig,
    turns: facts.turns,
    shown: turns,
    maxTurns: run.limits.run_turns,
    done,
    parked: park,
    guard: flags.guard,
  });
  const ended = ctx.log({
    source: 'gate',
    stamp: 'happened',
    kind: 'run.ended',
    ref: run.started.id,
    body: {
      ...how,
      session: run.session,
      exit: code ?? sig ?? null,
      subtype: facts.subtype,
      model: facts.model,
      turns,
      turns_counted: facts.turns,
      ...(turns === facts.turns ? {} : {
        turns_note: `Claude Code counted ${turns} turns and the runner ${facts.turns} from ` +
          'the stream; turns is Claude Code\'s own figure',
      }),
      minutes: minutes.toFixed(1),
      tokens: facts.tokens,
      estimate: facts.cost === null ? null : facts.cost.toFixed(4),
      basis: 'list',
      plan_week: facts.plan_week,
      refused: facts.refused,
      knocks: park.knocks.map((k) => k.id),
      // ended and waiting are two things (S4, rulings after the rehearsal)
      knocks_open: park.knocks.length,
      // a decision Wink objected to waits for the person too (the owner's answer 16)
      decisions_waiting: park.decisions,
      waits: park.knocks.length || park.decisions.length
        ? waitsWords(how.ended, park.knocks.length, park.decisions.length)
        : null,
      left_open: done.left_open,
      unsettled: unsettled(lines, writers),
      left_running: left,
    },
  });
  if (park.knocks.length) await tell(ctx, run, park.knocks, ended.body.waits);
  return { started: run.started, ended, name: run.name };
}
