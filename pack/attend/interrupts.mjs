// Three interrupts (S6 §6). Filled by S6.7.
// Each is one notice through stage 4 §9's osascript path (showNotice in pack/run/notice.mjs: one
// plain line through the same fixed script, carrying a name and a time, nothing else), logged
// `notice` (source gate, stamp happened, ref and body why, ref, and the run or arrival it is
// about), at most three a day (claims notices/<day>/<n>, and the day's notice lines); more wait
// for the handover.
// (1) A knock that cannot wait is stage 4 §9's, raised by the runner. (2) A confirmed broken
// premise under running work: a close by the person, made after a live run on the idea started,
// that flags a decision in it. pack/run/'s stopForPremise writes stop/<run id> naming the closed
// claim, the runner ends the run by: premise, and the notice names the idea; once per run. A
// model's close never interrupts. (3) An arrival matched by a trigger ending `urgent <minutes>`
// that run out before the next handover line in queue.md (or with no handover line at all): the
// notice names the duty's idea, and the time its minutes run out.
// No notice carries an arrival's words: the name shown is an idea's, read from the folder.
//
//   notify(ctx, { why, ref, text, lines, now, ...about }) -> Promise<{ shown: boolean }>
//     why one of knock, premise, arrival; ref the idea (premise) or the duty (arrival); text the
//     name the notice shows; `about` { run } or { arrival, lapse }. false past three a day.
//   urgentDue(trigger, { arrivalAt, queue, now }) -> boolean
//     whether an urgent trigger's minutes run out before the next handover line of `queue`
//     (queue.md's text, or null).
// Also: premiseStops(ctx, { lines, now }) -> [notice results].

import { hashOf } from '../gate/lib/canonical.mjs';
import { runStarts } from '../gate/lib/runlines.mjs';
import { showNotice, stopForPremise } from '../run/notice.mjs';
import { DAY, MINUTE, dayKey, ideasIn } from './read.mjs';
import { flags } from './wake.mjs';

// The sentences, each with the idea's name and, for an arrival, the time its minutes run out.
const hhmm = (ms) => new Date(ms).toTimeString().slice(0, 5);
const SAYS = {
  premise: (name) => `WinkOS stopped ${name}'s run: a claim it rested on no longer holds. ` +
    'Open with: wink board',
  arrival: (name, until) => `WinkOS: ${name} has something that cannot wait past ${hhmm(until)}. ` +
    'Open with: wink board',
};
const DAILY = /^daily ([01]\d|2[0-3]):([0-5]\d)$/;
const DATED = /^(\d{4})-(\d{2})-(\d{2}) ([01]\d|2[0-3]):([0-5]\d)$/;

// When a handover line falls due next, as stage 4 §7 reads `when` (a copy of pack/run/queue.mjs's
// dueAt, which attend may not import): daily at its next slot, dated at its time, next at once.
function dueAt(when, now) {
  if (when === 'next') return now;
  const d = new Date(now);
  const daily = DAILY.exec(when);
  if (daily) {
    d.setHours(Number(daily[1]), Number(daily[2]), 0, 0);
    if (d.getTime() < now) d.setDate(d.getDate() + 1);
    return d.getTime();
  }
  const m = DATED.exec(when)?.slice(1).map(Number);
  const at = m ? new Date(m[0], m[1] - 1, m[2], m[3], m[4]).getTime() : NaN;
  return at >= now - DAY ? Math.max(at, now) : Infinity;
}

export function urgentDue(trigger, { arrivalAt, queue, now } = {}) {
  if (!trigger?.urgent) return false;
  const next = String(queue ?? '').split('\n')
    .map((raw) => raw.split('|').map((s) => s.trim()))
    .filter(([when, idea]) => idea === 'handover' && !when.startsWith('#'))
    .reduce((min, [when]) => Math.min(min, dueAt(when, now)), Infinity);
  return arrivalAt + trigger.urgent * MINUTE < next;
}

export async function notify(ctx, { why, ref, text, lines = [], now, ...about } = {}) {
  const day = dayKey(now);
  const today = lines.filter((l) => l.kind === 'notice' && dayKey(Date.parse(l.at)) === day);
  const slot = today.length < 3 && [0, 1, 2].some((n) => ctx.claim(`notices/${day}/${n}`));
  if (!slot) return { shown: false };
  const { run, arrival, lapse } = about;
  ctx.log({ source: 'gate', stamp: 'happened', kind: 'notice', ref,
    body: { why, ref, ...(run ? { run } : {}), ...(arrival ? { arrival } : {}) } });
  const shown = await showNotice(SAYS[why](text, now + (lapse ?? 0)), ctx.env);
  return { shown };
}

// The runs under way: a believed run.started with no run.ended whose runner still runs.
function liveRuns(ctx, dir, lines) {
  const ended = new Set(lines.filter((l) => l.kind === 'run.ended').map((l) => l.ref));
  return runStarts(dir, ctx.state, lines)
    .filter((l) => !ended.has(l.id) && alive(l.body?.runner_pid));
}

function alive(pid) {
  if (!(Number(pid) > 0)) return false;
  try {
    process.kill(Number(pid), 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

export async function premiseStops(ctx, { lines = [], now } = {}) {
  const { dir } = ctx.folder();
  const live = liveRuns(ctx, dir, lines);
  if (!live.length) return [];
  const flagged = (await flags(ctx, lines)).filter((f) => f.moves && f.closed_by === 'person');
  const out = [];
  for (const run of live) {
    const f = flagged.find((x) => x.idea === run.ref && Date.parse(x.at) >= Date.parse(run.at));
    if (!f || !ctx.claim(`premise/${hashOf([run.id])}`)) continue;
    const close = lines.find((l) => l.kind === 'claim.closed' &&
      l.at === f.at &&
      l.source === 'user');
    const stopped = stopForPremise(ctx, { idea: run.ref, claim: close?.ref ?? f.decision, lines });
    if (!stopped) continue;
    const name = ideasIn(dir).find((i) => i.id === run.ref)?.name ?? f.name;
    out.push(await notify(ctx, { why: 'premise', ref: run.ref, text: name, lines, now,
      run: stopped }));
  }
  return out;
}
