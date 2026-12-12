// pack/attend/: standing work (stage 6's contract, stages/6-standing-work/CONTRACT.md, "S6 §n").
// Arrivals in the inbox, matched in plain code against the duties and interests the person
// approved; a duty's own act, or its line in queue.md; quiet filing as sources; the weekly sample;
// waking a shelved idea; three interrupts; the night plan. Made as named stubs by S6.1; each later
// piece fills the modules its row names (S6 §13), and changes no name or argument given here.
//
// The part's written rule (S6 §11), held by checks/stage6/budget.test.mjs:
//   It runs in the gate's process, never decides allow, knock or deny, and never touches policy.
//   It acts outward only by calling the gate's act function (act(args, ctx) in
//   pack/gate/lib/act.mjs); claims only through ctx.claim; logs only through ctx.log; keeps bytes
//   only through ctx.keep; writes only inbox/, projects/*/sources/, and duties' lines and the
//   tonight block in queue.md. It never reads policy/ or the state directory's approvals: the gate
//   hands it the approved duties, interests and settings. The store's adapter is read-only and
//   lives in pack/reach/. It imports only node: modules, its own files, pack/gate/lib/ and
//   pack/run/notice.mjs.
// The rulings since (S6, last section): reading an arrival marks the session that reads it (the
// gate does that, in its read hook), and a duty's own act, which no model writes, is not a session
// and fires as before. Dropped repeats are counted per week in the state directory.
//
// What the gate hands it, on `ctx` (makeContext in pack/gate/lib/tools.mjs):
//   ctx.folder() -> { dir }; ctx.state; ctx.env
//   ctx.log(line) -> the line written; ctx.keep(bytes) -> its sha256 (log/blobs/<sha256>)
//   ctx.settings() -> the approved settings' header, with S6 §8's six keys (pack/gate/lib/
//     folder.mjs, LIMITS, holds their defaults)
//   ctx.approvedStanding(lines?) -> { duties, interests }: each an approved, not ended record, as
//     { kind, ...its header, path, sha256, body }
//   ctx.claim(name, { takeOver } = {}) -> true when this process made <state>/<name> (a create
//     that fails if it exists, holding its process ID), false when it was there. takeOver replaces
//     a claim whose process no longer runs; whether one may be taken over (no duty.fired line) is
//     attend's to judge first.
//   ctx.poll(tool) -> Promise<array>: the named tool's adapter's poll(call, secret), [] past its
//     timeout; a plain refusal (Plain) for a tool with no poll or no credential.
// The context a tick gets names no session, so the act path never takes a duty's act for a
// session's. Time comes in as `now`; nothing here reads the clock for a decision.
//
// Exported (every name the gate calls is here; the rest are each module's own):
//   tick(ctx, { now, service }) -> Promise<object>
//     one minute's work: called by the service's minute loop (service: true) and by each live
//     gate's minute timer (pack/gate/lib/attend.mjs, service: false); its answer is for the saved
//     cases and is otherwise ignored. A plain refusal (Plain) stays quiet in a live gate. Filled
//     by S6.3 (gather, arrive, match), then each later piece adds its one call: duties.fire
//     (S6.4), interests.file (S6.6), wake.wakeUp and interrupts (S6.7), plan.planNight (S6.8,
//     only with service).
//   standing(ctx, { lines, now }) -> Promise<object> | object
//     wink_status's `standing` (S6 §11). The cases read from it: `dropped` (S6.3, the week's
//     dropped repeats), each duty held back by its limit, named by its ID with the word limit
//     (S6.4), `sample` { seed, arrivals, filed_quietly, sampled, missed } (S6.6), and each notice
//     with the person's `worth` on it (S6.7). It carries no words of a message as Wink's own.
//   lineage(ctx, ids, { lines }) -> { roots, count }
//     wink_status's `lineage`, from sources.mjs (S6 §9).

// The minute, in order: gather what is new from the four sources; take each in (arrive: logged,
// or dropped as a repeat); match it in plain code against the approved duties (each fires once,
// an urgent one may raise a notice), the approved interests (filed quietly, now and then an
// explore), the briefs' watch phrases and the shelved ideas' phrases; then the walk's flags (a
// shelved idea wakes, a live run on a broken premise stops); then, from the service only, the
// night plan. Each step's fault is written to stderr and the minute goes on; the tick never
// throws. Time is `now`: only a caller that hands none (the cases' own ticks) gets the clock's.

import { join } from 'node:path';
import { Plain } from '../gate/lib/paths.mjs';
import { readAll } from '../gate/lib/log.mjs';
import { arrive, gather, ripeSaid } from './inbox.mjs';
import { fire, heldBack, parseAction, unfinished } from './duties.mjs';
import { file, interested, watch } from './interests.mjs';
import { answers, weekSample } from './sample.mjs';
import { flags, shelvedView, wakesHeld, wakeUp } from './wake.mjs';
import { notify, premiseStops, urgentDue } from './interrupts.mjs';
import { planNight } from './plan.mjs';
import { MINUTE, ideasIn, names, queueText, weekOf } from './read.mjs';
import { matches, parseTrigger } from './triggers.mjs';

export { lineage } from './sources.mjs';
export { attached } from './interests.mjs';
// Every shelved idea with what would wake it, for the board (it draws nothing and writes nothing).
export const shelved = (ctx, { lines, now } = {}) => shelvedView(ctx, {
  lines: lines ?? readAll(ctx.folder().dir),
  now: Number.isFinite(now) ? now : Date.now(),
});

async function step(out, what, fn) {
  try {
    return await fn();
  } catch (err) {
    if (!(err instanceof Plain)) {
      process.stderr.write(`wink: standing work (${what}) faulted: ${err?.stack ?? err}\n`);
    }
    out.quiet.push(`${what}: ${err?.message ?? err}`);
    return null;
  }
}

const triggerOf = (duty) => {
  try {
    return parseTrigger(duty.trigger);
  } catch {
    return null;
  }
};

// A clock arrival is its own duty's only; any other is matched by the trigger.
const paired = (duty, t, a) => (t.kind === 'daily' || t.kind === 'weekly'
  ? a.from === 'clock' && a.duty === duty.id
  : matches(t, a));

// The name an urgent notice shows: the idea a run duty works on, never anything that arrived.
function nameFor(dir, duty) {
  try {
    const a = parseAction(duty.action);
    if (a.kind === 'act') return 'A standing duty';
    return ideasIn(dir).find((i) => i.id === a.idea)?.name ?? 'A standing duty';
  } catch {
    return 'A standing duty';
  }
}

async function urgent(ctx, duty, t, arrival, now) {
  const { dir } = ctx.folder();
  if (!urgentDue(t, { arrivalAt: now, queue: queueText(dir), now })) return null;
  return notify(ctx, { why: 'arrival', ref: duty.id, text: nameFor(dir, duty), lines: readAll(dir),
    now, arrival: arrival.id, lapse: t.urgent * MINUTE });
}

// A duty's firing, and an urgent duty's notice.
async function duties(ctx, arrival, standing, now, out) {
  for (const duty of standing.duties) {
    const t = triggerOf(duty);
    // judged against what was approved when it arrived; a clock slot is the duty's own time,
    // which nothing outside chooses, and catches up once (S6 §3), never for a slot from before
    // its present approval (rulings after the real host)
    const when = arrival.from === 'clock' ? arrival.slot : arrival.at;
    const current = !(when < duty.approved_at);
    if (!t || !paired(duty, t, arrival) || !current) continue;
    const r = await step(out, `duty ${duty.id}`, () => fire(ctx, { duty, arrival, now }));
    if (!r?.fired) continue;
    out.fired.push(duty.id);
    arrival.fired = true;
    const shown = t.urgent && await step(out, 'urgent', () => urgent(ctx, duty, t, arrival, now));
    if (shown) out.notices.push(shown);
  }
}

// A typed line fires its duties only once ripe (ripeSaid), never when it is taken in.
async function handle(ctx, arrival, standing, now, out) {
  const { dir } = ctx.folder();
  if (arrival.from !== 'said') await duties(ctx, arrival, standing, now, out);
  // judged against what was approved when it arrived (rulings while the pieces were built)
  const current = (i) => arrival.at >= i.approved_at && interested(i, arrival, now);
  for (const interest of standing.interests.filter(current)) {
    out.filed.push(await step(out, `interest ${interest.id}`, () => file(ctx, { interest, arrival,
      now })));
  }
  await step(out, 'watch', () => watch(ctx, { arrival }));
  const woke = await step(out, 'wake', () => wakeUp(ctx, { arrival, lines: readAll(dir), now }));
  out.woken.push(...(woke ?? []));
}

async function minute(ctx, now, service) {
  const { dir } = ctx.folder();
  const lines = readAll(dir);
  const standing = ctx.approvedStanding(lines);
  const out = { arrived: [], dropped: 0, fired: [], filed: [], woken: [], notices: [], quiet: [] };
  const found = await step(out, 'gather', () => gather(ctx, { standing, lines, now }));
  for (const c of found ?? []) {
    const got = await step(out, 'arrive', () => arrive(ctx, c, { lines, now }));
    if (got?.dropped) out.dropped += 1;
    if (got?.arrival) out.arrived.push(got.arrival.id);
    if (got?.arrival) await handle(ctx, { ...c, id: got.arrival.id }, standing, now, out);
  }
  const ripe = await step(out, 'said', () => ripeSaid(ctx, { lines: readAll(dir), now }));
  for (const a of ripe ?? []) await duties(ctx, a, standing, now, out);
  const left = await step(out, 'unfinished', () => unfinished(ctx, { duties: standing.duties,
    lines: readAll(dir), now }));
  out.fired.push(...(left ?? []).map(() => 'taken over'));
  const after = readAll(dir);
  const woke = await step(out, 'wake', () => wakeUp(ctx, { arrival: null, lines: after, now }));
  out.woken.push(...(woke ?? []));
  const stops = await step(out, 'premise', () => premiseStops(ctx, { lines: after, now }));
  out.notices.push(...(stops ?? []));
  if (service) {
    out.plan = await step(out, 'plan', () => planNight(ctx, { lines: readAll(dir),
      settings: ctx.settings(), now }));
  }
  return out;
}

export async function tick(ctx, { now, service } = {}) {
  // the one reading of the clock, for a caller that hands no time
  const at = Number.isFinite(now) ? now : Date.now();
  try {
    return await minute(ctx, at, service === true);
  } catch (err) {
    if (err instanceof Plain) return { quiet: [err.message] };
    process.stderr.write(`wink: standing work faulted: ${err?.stack ?? err}\n`);
    return { fault: String(err?.message ?? err) };
  }
}

// What the handover reads (S6 §3 to §6): the week's dropped repeats (counted in the state
// directory, not on the log), the duties held back and why, each firing (with where its arrival
// came from, so a firing an outsider's words chose is told as one), the sample, each notice with
// the person's word on it, each idea woken and each wake held back, every shelved idea with what
// would wake it, and the last plan. Keys, IDs and counts, and a sampled arrival's summary as its
// adapter built it (rulings after the real host).
export async function standing(ctx, { lines, now } = {}) {
  const at = Number.isFinite(now) ? now : Date.now();
  const { dir } = ctx.folder();
  const all = lines ?? readAll(dir);
  const week = weekOf(at);
  const inWeek = (kind) => all.filter((l) => l.kind === kind && Date.parse(l.at) >= week.start);
  const from = new Map(all.filter((l) => l.kind === 'arrival').map((l) => [l.id, l.body?.from]));
  const worth = new Map(answers(dir, all).filter((a) => a.notice).map((a) => [a.notice, a.worth]));
  const held = ctx.approvedStanding(all).duties
    .map((d) => ({ duty: d.id, ...(heldBack(d, { lines: all, now: at }) ?? {}) }));
  return {
    week: week.key,
    dropped: names(join(ctx.state, 'dropped', week.key)).length,
    held_back: held.filter((h) => h.why),
    fired: inWeek('duty.fired').map((l) => ({ duty: l.ref, at: l.at, key: l.body.key,
      from: from.get(l.body.arrival) ?? null, verdict: l.body.outcome?.verdict ?? null,
      // the rulings: the handover reports each firing whose time something outside chose
      outside_chose: /^(file|tool:)/.test(from.get(l.body.arrival) ?? '') })),
    sample: weekSample(ctx, { lines: all, settings: ctx.settings(), now: at }),
    notices: inWeek('notice').map((l) => ({ id: l.id, at: l.at, why: l.body.why, ref: l.ref,
      worth: worth.get(l.id) ?? null })),
    woken: inWeek('idea.woken').map((l) => ({ idea: l.ref, at: l.at, because: l.body.because })),
    // each wake held back this week, and why: limit, cooldown, until, or basis (a shelving that
    // was not the person's own choice, which outside text never wakes)
    wakes_held: wakesHeld(ctx, at),
    shelved: shelvedView(ctx, { lines: all, now: at }),
    plan: all.findLast((l) => l.kind === 'plan.written')?.body ?? null,
    // closes made in a session that had read outside content, shown before they move anything
    needs_you: (await flags(ctx, all)).filter((f) => f.held)
      .map((f) => ({ idea: f.idea, decision: f.decision, closed_at: f.at,
        why: 'a close made in a session that had read outside content' })),
  };
}
