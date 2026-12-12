// view.mjs: what the person sees of runs. `wink runs` (and bare `wink`), as text or with --json
// (S4 §3): live runs; "waiting on you", each knock with its idea and lapse time; today's ends; the
// queue's next lines and any not read; the weekly figure against its stop; today's estimate, as
// what the runs would cost on an API key, never as spend; whether the service runs. Also the run
// settings' table as the board's Limits shows it, and the board's view of parked work (S4 §10).
// The gate's board imports this module, so it imports only node: modules and pack/gate/lib/'s
// readers, never the runner; cli.mjs hands it the queue's and the service's parts.
//
//   RUN_SETTINGS, RUN_RULES
//     the five header keys of the settings page (S4 §6) with their defaults, and the rule each
//     value must meet on the board: { key: [pattern, the sentence when it fails] }.
//   runSettings(approved) -> { run_model, run_turns, run_minutes, runs_at_once, plan_week_stop }
//     from the approved settings the gate hands over (ctx.settings()): run_model as text, the
//     others as numbers; a value that fails its rule reads as the default.
//   parkedWork(lines, { starts, knocks, lapse, names }) -> { knocks, ideas }
//     starts the run.started lines the gate believes (runStarts in pack/gate/lib/runlines.mjs);
//     knocks the board's waiting knocks ({ id, at }); lapse how long a knock waits, in
//     milliseconds; names a Map of idea ID to name. Answers each waiting knock raised by a seat's
//     gate in a run on an idea, as { knock, at, idea, name, run, run_at, lapses_at }, and each
//     such idea once, as { idea, name, since, knocks }, parked since its oldest waiting knock.
//   ideasIn(folder) -> [{ id, name, path }]
//     every idea in the folder, its path from the folder, its name as wink_status gives it.
//   processes() -> [{ pid, pgid, stat, args }]
//     every process, read with ps; args the command line's words.
//   childFile(state, runId), childAlive(state, start) -> null | boolean
//     the run's record of its child (process group and session), and whether a process in that
//     group still carries the session on its command line; null with no record.
//   liveStarts(lines, state) -> run.started lines
//     starts with no end whose runner_pid still runs (S4 §6) and, given the state directory,
//     whose recorded child still runs.
//   weekFigure(lines, now) -> { used, resets_at } | null
//     the plan's weekly figure as the newest run.ended read it, while its week lasts.
//   runsView(ctx, { now, queue, service }) -> object
//     what --json prints; queue as queueView answers it, service whether it runs.
//   runsText(view) -> string
//     the same in plain words.

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { now as timeOf } from '../gate/lib/ids.mjs';
import { readAll } from '../gate/lib/log.mjs';
import { runStarts } from '../gate/lib/runlines.mjs';
import { lapseMs, onRecord } from '../gate/lib/act.mjs';

export const RUN_SETTINGS = Object.freeze({
  run_model: 'sonnet',
  run_turns: '40',
  run_minutes: '15',
  runs_at_once: '2',
  plan_week_stop: '80',
});
export const RUN_RULES = {
  run_model: [
    /^[A-Za-z0-9][\w.-]{0,63}$/,
    'Write the model as Claude Code names it, such as sonnet or claude-sonnet-5-5.',
  ],
  run_turns: [/^[1-9][0-9]{0,3}$/, 'Write the turns as a whole number from 1 to 9999.'],
  run_minutes: [/^[1-9][0-9]{0,3}$/, 'Write the minutes as a whole number from 1 to 9999.'],
  runs_at_once: [/^[1-4]$/, 'Runs at once is 1, 2, 3 or 4.'],
  plan_week_stop: [/^([1-9][0-9]?|100)$/, 'Write the weekly stop as a percent from 1 to 100.'],
};

export function runSettings(approved = {}) {
  return Object.fromEntries(Object.entries(RUN_SETTINGS).map(([key, fallback]) => {
    const given = String(approved[key] ?? '').trim();
    const value = RUN_RULES[key][0].test(given) ? given : fallback;
    return [key, key === 'run_model' ? value : Number(value)];
  }));
}

export function parkedWork(lines, { starts, knocks, lapse, names }) {
  const bySession = new Map(starts.filter((l) => l.ref).map((l) => [l.body.session, l]));
  // the seat's gate names the session on its own lines; the runner's two lines are not the seat's
  const runOf = new Map(lines
    .filter((l) => !l.kind.startsWith('run.') && bySession.has(l.body?.session))
    .map((l) => [l.writer, bySession.get(l.body.session)]));
  const writerOf = new Map(lines.map((l) => [l.id, l.writer]));
  // a knock is the run's when the run's seat wrote its draft (as parkedBy reads it in ends.mjs)
  const refOf = new Map(lines.map((l) => [l.id, l.ref]));
  // how each run ended, if it has: said beside its waiting knocks (S4, rulings)
  const endOf = new Map(lines.filter((l) => l.kind === 'run.ended').map((l) => [l.ref, l.body]));
  const found = knocks.flatMap((k) => {
    const run = runOf.get(writerOf.get(refOf.get(k.id)));
    if (!run) return [];
    return [{
      knock: k.id,
      at: k.at,
      idea: run.ref,
      name: names.get(run.ref) ?? run.ref,
      run: run.id,
      run_at: run.at,
      ended: endOf.get(run.id)?.ended ?? null,
      lapses_at: timeOf(new Date(Date.parse(k.at) + lapse)),
    }];
  });
  const count = (key, value) => found.filter((k) => k[key] === value).length;
  const waiting = found.map((k) => ({ ...k, says: waitsWords(k.ended, count('run', k.run)) }));
  const ideas = [...new Set(waiting.map((k) => k.idea))].map((idea) => {
    const mine = waiting.filter((k) => k.idea === idea);
    const oldest = mine.reduce((a, k) => (Date.parse(k.at) < Date.parse(a.at) ? k : a));
    const newest = mine.reduce((a, k) => (Date.parse(k.run_at) > Date.parse(a.run_at) ? k : a));
    const says = waitsWords(newest.ended, mine.length);
    return { idea, name: oldest.name, since: oldest.at, knocks: mine.length, says };
  });
  return { knocks: waiting, ideas };
}

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const entries = (dir) => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};
// An idea's name: the first "# " line of its brief, or of its state page, as wink_status reads it.
function nameOf(dir) {
  for (const page of ['brief.md', 'state.md']) {
    const file = join(dir, page);
    const m = existsSync(file) && /^# (.+)$/m.exec(readFileSync(file, 'utf8'));
    if (m) return m[1].trim();
  }
  return null;
}

export function ideasIn(folder) {
  const top = join(folder, 'projects');
  return entries(top).flatMap((p) => entries(join(top, p, 'ideas'))
    .filter((id) => ULID.test(id))
    .map((id) => {
      const path = `projects/${p}/ideas/${id}`;
      return { id, path, name: nameOf(join(folder, path)) ?? id };
    }));
}

// Every open errand (S6 §2), as { id, name, path, errand: true }: a queue line may name one by its
// ID. Its name is the first line of its goal, cut short.
// Each interest record, by the kind an explore line names it with (S6 §3, and the rulings after
// the real host): `explore:<interest ID>` is new work Wink queued for it.
export function interestsIn(folder) {
  const top = join(folder, 'projects');
  return entries(top).flatMap((p) => entries(join(top, p, 'interests'))
    .filter((n) => n.endsWith('.md') && ULID.test(n.slice(0, -3)))
    .map((n) => ({ id: `explore:${n.slice(0, -3)}`, name: 'an explore for an interest',
      fresh: true })));
}

export function errandsIn(folder) {
  const top = join(folder, 'projects');
  return entries(top).flatMap((p) => entries(join(top, p, 'errands'))
    .filter((n) => ULID.test(n.replace(/\.md$/, '')) && n.endsWith('.md'))
    .flatMap((n) => {
      const path = `projects/${p}/errands/${n}`;
      let text = '';
      try {
        text = readFileSync(join(folder, path), 'utf8');
      } catch {
        return [];
      }
      if (!/^state: open$/m.test(text.split('\n---')[0])) return [];
      const goal = /^## Goal\n> ?(.*)$/m.exec(text)?.[1]?.trim() || 'an errand';
      const name = [...goal].length > 60 ? `${[...goal].slice(0, 59).join('')}…` : goal;
      return [{ id: n.slice(0, -3), name, path, errand: true }];
    }));
}

// Whether a process runs; one owned by another user answers EPERM, and runs.
export function running(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

export function processes() {
  let out = '';
  try {
    const columns = ['-A', '-o', 'pid=,pgid=,stat=,args='];
    out = execFileSync('/bin/ps', columns, { encoding: 'utf8', maxBuffer: 1 << 24 });
  } catch {
    return [];
  }
  return out.split('\n').map((row) => row.trim().split(/\s+/)).filter((w) => w.length >= 3)
    .map(([pid, pgid, stat, ...args]) => ({ pid: Number(pid), pgid: Number(pgid), stat, args }));
}

export const childFile = (state, runId) => join(state, 'runs', `${runId}.child.json`);

// A process counts as the run's only while its command line still carries the run's session, so
// a reused process ID is never taken for it (orchestrator's ruling 3).
export function childAlive(state, start) {
  let child;
  try {
    child = JSON.parse(readFileSync(childFile(state, start.id), 'utf8'));
  } catch {
    return null;
  }
  return processes().some((p) => p.pgid === child.pgid &&
    !p.stat.startsWith('Z') &&
    p.args.includes(child.session));
}

export function liveStarts(lines, state = null) {
  const ended = new Set(lines.filter((l) => l.kind === 'run.ended').map((l) => l.ref));
  return lines.filter((l) => l.kind === 'run.started' &&
    !ended.has(l.id) &&
    running(l.body?.runner_pid) &&
    (state === null || childAlive(state, l) !== false));
}

export function weekFigure(lines, now = Date.now()) {
  const last = lines.findLast((l) => l.kind === 'run.ended' &&
    Number.isSafeInteger(l.body?.plan_week?.used));
  if (!last) return null;
  const { used, resets_at: resets } = last.body.plan_week;
  // a figure from a week that has since turned over says nothing about this one
  if (typeof resets === 'string' && Date.parse(resets) <= now) return null;
  return { used, resets_at: typeof resets === 'string' ? resets : null };
}

// The knocks still waiting, as the board reads them: raised on a draft, on record, unanswered,
// not lapsed; newest first, as { id, at }.
function waitingKnocks(dir, state, lines, lapse, now) {
  const vouched = onRecord(dir, state, lines);
  const answered = new Set(vouched.filter((l) => l.kind === 'knock.answered').map((l) => l.ref));
  const drafts = new Set(vouched.filter((l) => l.kind === 'draft').map((l) => l.id));
  return vouched
    .filter((l) => l.kind === 'knock.raised' && drafts.has(l.ref) && !answered.has(l.id))
    .filter((l) => now - Date.parse(l.at) <= lapse)
    .reverse()
    .map((l) => ({ id: l.id, at: l.at }));
}

const sameDay = (at, now) => new Date(at).toDateString() === new Date(now).toDateString();
const KIND_NAME = { new: 'new work', handover: 'a handover' };

export function runsView(ctx, { now = Date.now(), queue = null, service = null } = {}) {
  const { dir } = ctx.folder();
  const lines = readAll(dir);
  const ideas = new Map(ideasIn(dir).map((i) => [i.id, i.name]));
  const starts = new Map(lines.filter((l) => l.kind === 'run.started').map((l) => [l.id, l]));
  const called = (start) => (start?.ref
    ? ideas.get(start.ref) ?? start.ref
    : KIND_NAME[start?.body?.kind] ?? 'a run');
  const settings = runSettings(ctx.settings());
  const lapse = lapseMs(dir, ctx.state);
  const live = liveStarts(lines, ctx.state).map((l) => ({
    run: l.id,
    idea: l.ref,
    name: called(l),
    started_by: l.body?.started_by ?? null,
    at: l.at,
    minutes: ((now - Date.parse(l.at)) / 60_000).toFixed(1),
  }));
  const parked = parkedWork(lines, {
    starts: runStarts(dir, ctx.state, lines),
    knocks: waitingKnocks(dir, ctx.state, lines, lapse, now),
    lapse,
    names: ideas,
  });
  const ended = lines.filter((l) => l.kind === 'run.ended' && sameDay(l.at, now)).map((l) => ({
    run: l.ref,
    idea: starts.get(l.ref)?.ref ?? null,
    name: called(starts.get(l.ref)),
    started_by: starts.get(l.ref)?.body?.started_by ?? null,
    ended: l.body.ended,
    reason: l.body.reason,
    minutes: l.body.minutes,
    turns: l.body.turns,
    estimate: l.body.estimate,
  }));
  const costs = ended.map((e) => Number(e.estimate)).filter((n) => Number.isFinite(n) && n > 0);
  return {
    live,
    waiting: parked.knocks,
    parked: parked.ideas,
    ended_today: ended,
    week: {
      ...(weekFigure(lines, now) ?? { used: null, resets_at: null }),
      stop: settings.plan_week_stop,
    },
    estimate_today: costs.length ? costs.reduce((a, b) => a + b, 0).toFixed(4) : null,
    queue,
    service,
  };
}

// How a run ended and that it waits for the person, in the words run.ended, wink runs, the board
// and the notice all use (S4, rulings after the rehearsal): "finished, and it waits for your
// answer to 1 knock". A run still under way is said as such. d counts the decisions Wink objected
// to that wait for the person's reply (the owner's answer 16).
const counted = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
export function waitsWords(ended, n, d = 0) {
  const what = [n && counted(n, 'knock'), d && counted(d, 'decision')].filter(Boolean);
  const answer = what.length ? what.join(' and ') : counted(n, 'knock');
  return `${ENDED[ended] ?? 'still under way'}, and it waits for your answer to ${answer}`;
}

export const ENDED = {
  'finished': 'finished',
  'parked': 'parked',
  'fell-short': 'fell short',
  'out-of-time': 'ran out of time',
  'out-of-turns': 'ran out of turns',
};
export const at = (t) => (t ? new Date(t).toLocaleString('en-GB', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
}) : 'an unknown time');

const list = (items) => items.map((x) => `  - ${x}`);
// who started a run, as run.started says (S4 §4)
const BY = {
  terminal: 'you, at the terminal',
  service: 'the background service, from queue.md',
};
const startedBy = (r) => `started by ${BY[r.started_by] ?? 'an unknown starter'}`;

export function runsText(view) {
  const out = [];
  if (view.live.length) {
    out.push('Under way:');
    out.push(...list(view.live.map((r) => `${r.name}, run ${r.run}, ${startedBy(r)}, ` +
      `${r.minutes} minutes so far ` +
      `(wink stop ${r.run} ends it).`)));
  } else {
    out.push('No run is under way.');
  }
  if (view.waiting.length) {
    out.push('Waiting on you, on Wink\'s board:');
    out.push(...list(view.waiting.map((k) => `${k.name} (run ${k.run}) ${k.says}: a knock ` +
      `raised ${at(k.at)}, which counts as a no at ${at(k.lapses_at)}.`)));
  } else {
    out.push('Waiting on you: nothing.');
  }
  if (view.ended_today.length) {
    out.push('Ended today:');
    out.push(...list(view.ended_today.map((e) => `${e.name} ${ENDED[e.ended] ?? e.ended} after ` +
      `${e.minutes ?? 'unknown'} minutes (run ${e.run}, ${startedBy(e)}): ${e.reason}.`)));
  } else {
    out.push('No run has ended today.');
  }
  const { used, resets_at: resets, stop } = view.week;
  const where = `new runs stop at ${stop}%, the weekly stop, which you change on the board`;
  out.push(used === null
    ? `Your plan's weekly figure is not known yet, since no run this week has read it; ${where}.`
    : `Your plan has used ${used}% of its week, resetting ${at(resets)}; ${where}.`);
  out.push(view.estimate_today === null
    ? 'No run today has an estimate at API list prices; on your plan runs are not charged by ' +
      'the token.'
    : `Today's runs would cost about $${view.estimate_today} at API list prices on an API key; ` +
      'on your plan they are not charged by the token.');
  out.push(...queueText(view.queue));
  out.push(view.service
    ? `The background service runs (process ${view.service}) and starts queued work each minute.`
    : 'The background service is not running, so queued work waits; wink service prints the ' +
      'one command that installs it.');
  return out.join('\n');
}

function queueText(q) {
  const out = [];
  if (q?.next.length) {
    out.push('Next in queue.md:');
    out.push(...list(q.next.map((l) => `${l.when}: ${l.name}, ` +
      `${l.work ? JSON.stringify(l.work) : 'pick up'}` +
      `${l.due_at ? `, due ${at(l.due_at)}` : ''}.`)));
  } else {
    out.push('queue.md holds no work waiting to start.');
  }
  if (q?.unread.length) {
    out.push('Not read, so never run (fix these lines by hand in queue.md):');
    out.push(...list(q.unread.map((l) => `line ${l.n}: ${l.text} (${l.why})`)));
  }
  if (q?.missed.length) {
    out.push('Due more than a day ago, so missed, not run (change or remove them by hand):');
    out.push(...list(q.missed.map((l) => `line ${l.n}: ${l.text}`)));
  }
  return out;
}
