// Duties: firing exactly once (S6 §3, "Act" and "Firing exactly once"). Filled by S6.4.
// A duty's `action` is `run <idea or errand> "<work>"`, which appends
// `next | <idea> | <work> [a:<tag>]` to queue.md (<tag> the first 12 characters of the claim's
// hash), or `act <verb> <target> "<summary>"`, which calls act(args, ctx, { unattended, now })
// from pack/gate/lib/act.mjs with the duty's own verb, target and summary (the summary is also
// the payload), `intent` the duty's ID and `step` the arrival's key. No word of the arrival
// reaches either. Before acting it claims fired/<sha256 of the canonical JSON [duty ID, arrival
// key]> through ctx.claim; only the claimer acts, then logs `duty.fired` (source gate, stamp
// happened, ref the duty, body key, arrival, action, outcome: the act's answer, its verdict
// among it, or { verdict: queued | queued before, line_sha256 }). A claim with no duty.fired
// line whose process is gone is taken over (ctx.claim(name, { takeOver: true })), and the log is
// read again after it: an act keeps its operation key; a run line is appended only if neither
// queue.md nor a run.started of the past 24 hours (by queue_line_sha256) holds it.
// Its limits are read from its duty.fired lines first (a rolling limit_period: hour, day, week
// or month; a duty with no whole limit_count fires nothing), and then held by one claim of
// limit_count slots in the fixed window of that length (counts/<duty>/<window>/<n>), so two
// ticks at once on two arrivals cannot pass the count. A duty whose trigger is a tool's arrivals
// or a file fires only with a limit_count and an expires (rulings).
// queue.md is written by a new file and a rename, only if it still holds the text read (S6 §4);
// a duty's line goes before the tonight block, which stays last; the plan's block uses the same
// writer.
//
//   fire(ctx, { duty, arrival, lines, now }) -> Promise<{ fired: boolean, outcome }>
//     `duty` as ctx.approvedStanding() hands it; `arrival` the arrival line with its key.
//   heldBack(duty, { lines, now })
//     -> null | { why: 'limit' | 'expired' | 'unbounded' | 'unreadable' }
//     its limit_count per limit_period and its expires, read from its duty.fired lines.
//   parseAction(text) -> { kind: 'run', idea, work } | { kind: 'act', verb, target, summary }
//     a plain refusal (Plain) for an action it cannot read.
//   writeQueue(ctx, { before, after }) -> boolean
//     queue.md replaced by `after` only while it still holds `before` (both text; before null
//     for no file); false when it changed meanwhile.
// Also: appendQueue(ctx, line) -> boolean, and blockStart(text), where the tonight block begins.

import { existsSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Plain } from '../gate/lib/paths.mjs';
import { hashOf, sha256hex } from '../gate/lib/canonical.mjs';
import { act } from '../gate/lib/act.mjs';
import { readAll } from '../gate/lib/log.mjs';
import { DAY, queueText, takeSlot } from './read.mjs';
import { parseAction, parseTrigger, standingProblem } from './triggers.mjs';

const PERIODS = { hour: 3_600_000, day: DAY, week: 7 * DAY, month: 30 * DAY };

// read in triggers.mjs, beside the trigger, so a record can be checked where it is written
export { parseAction };

const count = (duty) => (/^[1-9][0-9]*$/.test(String(duty.limit_count ?? ''))
  ? Number(duty.limit_count)
  : null);
const periodOf = (duty) => PERIODS[duty.limit_period] ?? DAY;

// A trigger on a tool's arrivals or a file, phrase or none: something outside chooses its time.
export function outsideChooses(duty) {
  try {
    const t = parseTrigger(duty.trigger);
    const from = t.kind === 'from' && (t.from === 'file' || t.from.startsWith('tool:'));
    return t.kind === 'file' || from;
  } catch {
    return false;
  }
}

export function heldBack(duty, { lines = [], now } = {}) {
  // one approved before the code refused such records, and so never able to fire (fault 2)
  if (standingProblem({ ...duty, type: 'duty' })) return { why: 'unreadable' };
  if (Date.parse(duty.expires) <= now) return { why: 'expired' };
  if (outsideChooses(duty) && !(count(duty) && Date.parse(duty.expires) > 0)) {
    return { why: 'unbounded' };
  }
  if (!count(duty)) return { why: 'limit' };
  const used = lines.filter((l) => l.kind === 'duty.fired' &&
    l.ref === duty.id &&
    now - Date.parse(l.at) < periodOf(duty)).length;
  return used >= count(duty) ? { why: 'limit' } : null;
}

// Where the tonight block begins in queue.md's text, or -1.
export function blockStart(text) {
  if (text.startsWith('# tonight')) return 0;
  const i = text.indexOf('\n# tonight');
  return i < 0 ? -1 : i + 1;
}

export function writeQueue(ctx, { before, after } = {}) {
  const { dir } = ctx.folder();
  if (queueText(dir) !== (before ?? null)) return false;
  const file = join(dir, 'queue.md');
  const next = `${file}.${process.pid}.new`;
  writeFileSync(next, after);
  renameSync(next, file);
  return true;
}

// One line into queue.md before the tonight block; tried again while another writer changes the
// file, and read back so a line another writer's rename lost is put in again.
export function appendQueue(ctx, line) {
  const { dir } = ctx.folder();
  for (let tries = 0; tries < 8; tries += 1) {
    const before = queueText(dir);
    const text = before ?? '';
    const at = blockStart(text);
    const head = at < 0 ? text : text.slice(0, at);
    const lead = head && !head.endsWith('\n') ? '\n' : '';
    const after = `${head}${lead}${line}\n${at < 0 ? '' : text.slice(at)}`;
    if (writeQueue(ctx, { before, after }) && holds(queueText(dir), line)) return true;
  }
  return false;
}

const holds = (text, line) => (text ?? '').split('\n').some((l) => l.replace(/\r$/, '') === line);

function startedFrom(lines, line, now) {
  const sha = sha256hex(line);
  return lines.some((l) => l.kind === 'run.started' &&
    l.body?.queue_line_sha256 === sha &&
    now - Date.parse(l.at) < DAY);
}

async function doAct(ctx, duty, action, arrival, now) {
  const args = { verb: action.verb, target: action.target, summary: action.summary,
    payload: action.summary, intent: duty.id, step: arrival.key };
  try {
    return await act(args, ctx, { unattended: true, now });
  } catch (err) {
    if (!(err instanceof Plain)) throw err;
    return { verdict: 'refused', reason: err.message };
  }
}

function doRun(ctx, action, tag, again, now) {
  const line = `next | ${action.idea} | ${action.work} [a:${tag}]`;
  const { dir } = ctx.folder();
  const line_sha256 = sha256hex(line);
  if (again && (holds(queueText(dir), line) || startedFrom(readAll(dir), line, now))) {
    return { verdict: 'queued before', line_sha256 };
  }
  if (!appendQueue(ctx, line)) throw new Error('queue.md kept changing, so the line waits');
  return { verdict: 'queued', line_sha256 };
}

export async function fire(ctx, { duty, arrival, lines = [], now } = {}) {
  const { dir } = ctx.folder();
  const action = parseAction(duty.action);
  const hash = hashOf([duty.id, arrival.key]);
  const name = `fired/${hash}`;
  const done = (ls) => ls.some((l) => l.kind === 'duty.fired' &&
    l.ref === duty.id &&
    l.body?.key === arrival.key);
  if (done(lines)) return { fired: false, outcome: 'fired before' };
  // A claim already there was made by a tick that passed the limits: it is taken over or left.
  // Otherwise the limits first, read from the log and then held by a slot; a slot taken by a tick
  // that then finds the arrival claimed is lost, which only ever fires less.
  let again = existsSync(join(ctx.state, ...name.split('/')));
  if (!again) {
    const held = heldBack(duty, { lines: readAll(dir), now });
    if (held) return { fired: false, outcome: held };
    const window = Math.floor(now / periodOf(duty));
    if (!takeSlot(ctx, `counts/${duty.id}/${window}`, count(duty))) {
      return { fired: false, outcome: { why: 'limit' } };
    }
    again = !ctx.claim(name);
  }
  // a claim with no duty.fired line: taken over only when its process is gone
  if (again && !ctx.claim(name, { takeOver: true })) return { fired: false, outcome: 'claimed' };
  if (again && done(readAll(dir))) return { fired: false, outcome: 'fired before' };
  const outcome = action.kind === 'act'
    ? await doAct(ctx, duty, action, arrival, now)
    : doRun(ctx, action, hash.slice(0, 12), again, now);
  ctx.log({ source: 'gate', stamp: 'happened', kind: 'duty.fired', ref: duty.id,
    body: { key: arrival.key, arrival: arrival.id, action: duty.action, outcome } });
  return { fired: true, outcome };
}

// The firings a tick that died left half done: an arrival of the past day whose claim stands with
// no duty.fired line. Only a claimer matched it, so it is not matched again; fire() takes the
// claim over once its process is gone.
export async function unfinished(ctx, { duties, lines, now }) {
  const out = [];
  const recent = lines.filter((l) => l.kind === 'arrival' && now - Date.parse(l.at) < DAY);
  for (const duty of duties) {
    for (const a of recent) {
      const name = ['fired', hashOf([duty.id, a.body?.key])];
      if (!existsSync(join(ctx.state, ...name))) continue;
      const arrival = { key: a.body.key, id: a.id };
      out.push(await fire(ctx, { duty, arrival, lines, now }));
    }
  }
  return out.filter((r) => r.fired);
}
