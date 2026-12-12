// ends.mjs: the done tests and the five ends (S4 §4). Done is read from the log and the folder,
// never from the host's own `result` or the model's reply. The log must verify first (the runner
// checks that before it asks doneTest). Parked is computed as wink_status computes it (parked in
// pack/gate/lib/tools.mjs), with the run's unanswered knocks.
//
//   runWriters(lines, session) -> Set of writer IDs
//     the log files in which any line names the run's session (S4, rulings), since the seat's
//     gate.start is written before the session is known.
//   doneTest(kind, { folder, lines, start, writers }) -> { done, missing, left_open }
//     kind 'new' | 'idea' | 'handover'; start the run.started line; writers a Set of writer IDs;
//     missing names what was not there, or null when done; left_open the attempts this run
//     opened that are still open.
//   parkedBy(ctx, { lines, writers, idea }) -> { knocks, counter, decisions }
//     the run's unanswered knock.raised lines, the counter that parks the idea or null, and the
//     IDs of the decisions its writers proposed that still wait for the person (the owner's
//     answer 16: a decision with an objection waits for the person's next line).
//   whichEnd({ clock, stopped, exit, signal, turns, shown, maxTurns, done, parked, guard })
//       -> { ended, reason, by }
//     turns is the runner's own count, which decides out-of-turns (S4 §4); shown is the figure
//     the reason names, the host's own where it gave one.
//     tried in order: out-of-time, out-of-turns, finished, parked, fell-short; by is 'clock',
//     'person' or null. A guard's stop (S4 §5) is a fell-short that no later end overrides.
//     A stop for a broken premise (S6 §6; stopped is { by: 'premise', claim }) comes first: a
//     fell-short, by: 'premise'.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { sha256hex } from '../gate/lib/canonical.mjs';
import { parseRecord } from '../gate/lib/folder.mjs';
import { openProposals } from '../gate/lib/log.mjs';
import { parked as parkedIdeas } from '../gate/lib/tools.mjs';
import { ideasIn } from './view.mjs';

export function runWriters(lines, session) {
  const named = lines.filter((l) => session && l.body?.session === session);
  return new Set(named.map((l) => l.writer));
}

const isAttempt = (l) => l.kind === 'record.written' && l.body.type === 'attempt';
// an attempt's opening line carries the state page's hash and its first snapshot (S1, seal.mjs)
const opens = (l) => isAttempt(l) && 'state_sha256' in l.body;

// The handover's file still begins with its header and is the version last logged for its path.
function keptWhole(folder, lines, made) {
  const file = join(folder, made.body.path);
  if (!existsSync(file)) return false;
  const bytes = readFileSync(file);
  let header;
  try {
    header = parseRecord(bytes.toString('utf8')).header;
  } catch {
    return false;
  }
  const last = lines.findLast((l) => l.kind === 'record.written' && l.body.path === made.body.path);
  return header.get('id') === made.ref && last?.body.file_sha256 === sha256hex(bytes);
}

export function doneTest(kind, { folder, lines, start, writers }) {
  const mine = lines.filter((l) => writers.has(l.writer));
  // a decision that waits for the person is not work done (the owner's answer 16)
  const made = mine.filter((l) => l.kind === 'record.written' && l.body.by === 'wink_record' &&
    l.body.type !== 'proposal');
  const closes = lines.filter((l) => isAttempt(l) && 'verdict' in l.body);
  const closed = new Set(closes.map((l) => l.ref));
  const opened = made.filter(opens);
  const left = opened.filter((l) => !closed.has(l.ref)).map((l) => l.ref);
  const answer = (missing) => ({ done: missing === null, missing, left_open: left });
  if (kind === 'handover') {
    const ok = made.some((l) => l.body.type === 'handover' && keptWhole(folder, lines, l));
    return answer(ok ? null : 'no handover made through wink_record in this run kept its header ' +
      'and the version the log last recorded');
  }
  // an errand's run is done once this run closed it, done or failed (S6 §2)
  if (kind === 'errand') {
    const closed = made.some((l) => l.ref === start.ref && l.body.type === 'errand' &&
      ['done', 'failed'].includes(l.body.verdict));
    return answer(closed ? null : `the errand ${start.ref} was not closed through wink_record`);
  }
  // new work from the queue (S6): done once the run wrote a record through wink_record
  if (kind === 'new' && !start.body.said) {
    return answer(made.length ? null : 'no record was written through wink_record in this run');
  }
  if (kind === 'new') {
    const said = start.body.said;
    const spark = made.find((l) => l.body.type === 'spark' && said && l.body.said === said);
    if (!spark) return answer(`no spark copied the person's words (said ${said})`);
    const dir = `${dirname(spark.body.path)}/`;
    const first = opened.find((l) => l.body.path.startsWith(dir) && l.body.snapshot);
    return answer(first ? null : 'the new idea has its spark, but no attempt was opened on it');
  }
  const idea = ideasIn(folder).find((i) => i.id === start.ref);
  const under = (p) => Boolean(idea) && typeof p === 'string' && p.startsWith(`${idea.path}/`);
  const benched = (l) => l.kind === 'bench' &&
    Boolean(idea) &&
    existsSync(join(folder, idea.path, 'branches', String(l.ref)));
  if (!made.some((l) => under(l.body.path)) && !mine.some(benched)) {
    return answer('no record about the idea was written through wink_record or wink_bench');
  }
  return answer(left.length
    ? `the attempt ${left.join(', ')} this run opened was left open`
    : null);
}

// A run's knocks are those on drafts its own writers made: a seat's gate also returns, at its
// start, another session's held act as a knock (stage 2 §7), which is not this run parking.
export function parkedBy(ctx, { lines, writers, idea }) {
  const answered = new Set(lines.filter((l) => l.kind === 'knock.answered').map((l) => l.ref));
  const drafts = new Set(lines
    .filter((l) => l.kind === 'draft' && writers.has(l.writer))
    .map((l) => l.id));
  const knocks = lines.filter((l) => l.kind === 'knock.raised' &&
    drafts.has(l.ref) &&
    !answered.has(l.id));
  const hit = idea ? parkedIdeas(ctx.folder().dir, ctx).find((p) => p.idea === idea) : null;
  const decisions = openProposals(lines).filter((l) => writers.has(l.writer)).map((l) => l.ref);
  return { knocks, counter: hit?.counter ?? null, decisions };
}

export function whichEnd({ clock, stopped, exit, signal, turns, shown, maxTurns, done, parked,
  guard }) {
  // S6 §6: the person closed a claim this run's idea rests on, and Wink stopped it
  if (stopped?.by === 'premise') {
    return {
      ended: 'fell-short',
      reason: `a premise it rested on no longer holds: the person closed ${stopped.claim}`,
      by: 'premise',
    };
  }
  if (stopped) {
    return { ended: 'out-of-time', reason: 'the person stopped it with wink stop', by: 'person' };
  }
  if (clock) {
    return {
      ended: 'out-of-time',
      reason: 'it reached the minutes a run may take (run_minutes)',
      by: 'clock',
    };
  }
  if (guard) return { ended: 'fell-short', reason: guard, by: null };
  if (exit !== 0 && turns >= maxTurns) {
    return {
      ended: 'out-of-turns',
      reason: `it used ${shown ?? turns} turns, and a run may take ${maxTurns} (run_turns)`,
      by: null,
    };
  }
  if (done.done) return { ended: 'finished', reason: 'the log shows the work done', by: null };
  if (parked.knocks.length) {
    const n = parked.knocks.length;
    const what = n === 1 ? 'a knock waits' : `${n} knocks wait`;
    return { ended: 'parked', reason: `${what} for the person's answer`, by: null };
  }
  // nobody is there to answer an objection in a run, so the decision waits, as a knock does
  const held = parked.decisions?.length ?? 0;
  if (held) {
    const what = held === 1 ? 'a decision Wink objected to waits' : `${held} decisions wait`;
    return { ended: 'parked', reason: `${what} for the person's answer`, by: null };
  }
  if (parked.counter) {
    return {
      ended: 'parked',
      reason: `the limit ${parked.counter}, set on the board, parks the idea`,
      by: null,
    };
  }
  const how = exit === 0 ? '' : `; Claude Code ended with ${exit ?? signal ?? 'no exit code'}`;
  return { ended: 'fell-short', reason: `${done.missing}${how}`, by: null };
}
