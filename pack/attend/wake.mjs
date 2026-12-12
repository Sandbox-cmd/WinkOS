// Waking a shelved idea (S6 §5). Filled by S6.7.
// A shelving decision (op: new, type: decision, shelve: true, made in pack/work/) carries its
// bounds: wake_until, wake_limit, wake_cooldown_days, and comes_back_if with an optional quoted
// phrase (in the decision's body, under "Comes back if"). An idea is shelved while its newest
// decision is one. It wakes when the walk flags that decision (stage 3 §4) or an arrival holds
// the phrase as whole words, only before wake_until, under wake_limit idea.woken lines since it
// was shelved and past the cool-down, all read from the log; a decision missing a bound never
// wakes. A flag raised by a close from a session that read outside content wakes nothing. It
// logs `idea.woken` (source gate, stamp happened, ref the idea, body because: premise or
// arrival), once per cause (a claim, woken/<sha256>). Waking starts no work: the idea goes first
// under the handover's "Needs you" and gets one momentum line next night (plan.mjs).
// The walk's flags are the gate's: wink_status with ideas, asked through the gate's runTool only
// when the log holds a close or a delete.
//
//   wakeUp(ctx, { arrival, lines, now }) -> Promise<[the idea.woken lines written]>
//     `arrival` the arrival with its text, or null for a tick's look at what the walk flags.
//   canWake(idea, { lines, now }) -> null | { why: 'until' | 'limit' | 'cooldown' }
//     `idea` { id, ...its shelving decision's header, shelved_at }.
// Also: shelvedIdeas(dir, lines), flags(ctx, lines).
//
// The rulings after the real host: outside text (an arrival from a file or a tool) wakes a shelved
// idea only where the shelving rests on a line the person typed: the decision was his choice, and
// the said line it names still counts as his. Each wake held back (by its limit, its cool-down,
// its last day, or a shelving that was not his) leaves a claim, wakeheld/<week>/<idea>/<why>/<n>,
// so the handover can say it. shelvedView(ctx, { lines, now }) lists every shelved idea with what
// would wake it, for the handover and the board.

import { hashOf } from '../gate/lib/canonical.mjs';
import { runTool } from '../gate/lib/tools.mjs';
import { onRecord } from '../gate/lib/act.mjs';
import { personsLine } from '../gate/lib/log.mjs';
import { DAY, ideasIn, names, readRecord, section, takeSlot, weekOf } from './read.mjs';
import { phraseIn, quoted } from './triggers.mjs';

const IDEA_OF = /^projects\/[^/]+\/ideas\/([^/]+)\//;

// Whether the said line a shelving names counts as the person's, by the log's one test (stage 5
// §5, S2 §19).
const theirs = (ctx, lines, id) => typeof id === 'string' && id !== '' &&
  Boolean(personsLine(ctx.folder().dir, ctx.state, id, lines));

// Each idea whose newest decision is a shelving one, with that decision's header.
export function shelvedIdeas(dir, lines) {
  const newest = new Map();
  const seen = new Set();
  for (const l of lines) {
    const idea = l.kind === 'record.written' && l.body?.type === 'decision' &&
      IDEA_OF.exec(l.body.path ?? '')?.[1];
    // a decision's first line places it; a later line of the same decision is an edit
    if (idea && !seen.has(l.ref)) newest.set(idea, l);
    seen.add(l.ref);
  }
  return [...newest].flatMap(([id, l]) => {
    const r = readRecord(dir, l.body.path);
    const h = r?.header;
    const shelved = h?.shelve === 'true' || h?.shelve === true;
    const back = h?.comes_back_if ?? section(r?.body, 'Comes back if');
    const said = l.body.said ?? null;
    return shelved
      ? [{ ...h, comes_back_if: back, id, decision: l.ref, shelved_at: Date.parse(l.at), said }]
      : [];
  });
}

// A wake held back, kept as a claim of its week so the handover can say it; nothing more.
function held(ctx, idea, why, cause, now) {
  const week = weekOf(now).key;
  ctx.claim(`wakeheld/${week}/${idea.id}/${why}/${hashOf([idea.decision, cause])}`);
  return [];
}

// The week's wakes held back: [{ idea, why, times }].
export function wakesHeld(ctx, now) {
  const root = `${ctx.state}/wakeheld/${weekOf(now).key}`;
  return names(root).flatMap((idea) => names(`${root}/${idea}`)
    .map((why) => ({ idea, why, times: names(`${root}/${idea}/${why}`).length })));
}

// Every shelved idea, with what would wake it.
export function shelvedView(ctx, { lines = [], now } = {}) {
  const { dir } = ctx.folder();
  const named = new Map(ideasIn(dir).map((i) => [i.id, i.name]));
  return shelvedIdeas(dir, lines).map((i) => ({
    idea: i.id,
    name: named.get(i.id) ?? i.id,
    decision: i.decision,
    comes_back_if: i.comes_back_if || null,
    phrase: quoted(i.comes_back_if),
    outside_text_wakes: theirs(ctx, lines, i.said),
    wake_until: i.wake_until ?? null,
    wake_limit: Number(i.wake_limit),
    woken: lines.filter((l) => l.kind === 'idea.woken' && l.ref === i.id &&
      !(Date.parse(l.at) < i.shelved_at)).length,
    wake_cooldown_days: Number(i.wake_cooldown_days),
    held_now: canWake(i, { lines, now })?.why ?? null,
  }));
}

export function canWake(idea, { lines = [], now } = {}) {
  const limit = Number(idea.wake_limit);
  const cool = Number(idea.wake_cooldown_days);
  if (!(Date.parse(idea.wake_until) > now)) return { why: 'until' };
  if (!Number.isInteger(limit) || !(cool >= 0)) return { why: 'limit' };
  const woke = lines.filter((l) => l.kind === 'idea.woken' &&
    l.ref === idea.id &&
    !(Date.parse(l.at) < idea.shelved_at));
  if (woke.length >= limit) return { why: 'limit' };
  const last = woke.at(-1);
  return last && now - Date.parse(last.at) < cool * DAY ? { why: 'cooldown' } : null;
}

// The walk's flags, each with its idea: only when a close or a delete could have raised one.
// Each flag says whether it may move standing work (rulings while the pieces were built): only
// when the close or delete that raised it is on record, a writer's head reaching it, and it was
// not made in a session that had read outside content; `held` marks one that is on record but
// tainted, which the handover shows the person instead.
export async function flags(ctx, lines) {
  const events = (l) => l.kind === 'claim.closed' || l.kind === 'record.deleted';
  if (!lines.some(events)) return [];
  const vouched = onRecord(ctx.folder().dir, ctx.state, lines).filter(events);
  const s = await runTool('wink_status', { ideas: true }, ctx);
  return (s.ideas ?? []).flatMap((i) => (i.flagged ?? []).map((f) => {
    const sure = vouched.some((l) => l.at === f.at);
    return { ...f, idea: i.id, name: i.name, moves: sure && f.tainted !== true,
      held: sure && f.tainted === true };
  }));
}

// Read from the log, then held by claims, so two ticks at once cannot pass the limit or the
// cool-down: one of wake_limit slots for the shelving, and one per cool-down window.
function wake(ctx, idea, because, cause, lines, now) {
  const no = canWake(idea, { lines, now });
  if (no) return held(ctx, idea, no.why, cause, now);
  if (!ctx.claim(`woken/${hashOf([idea.id, idea.decision, cause])}`)) return [];
  const cool = Number(idea.wake_cooldown_days) * DAY;
  const at = cool > 0 ? Math.floor(now / cool) : now;
  if (!ctx.claim(`cooling/${hashOf([idea.id, idea.decision, at])}`)) {
    return held(ctx, idea, 'cooldown', cause, now);
  }
  const slots = `wakes/${hashOf([idea.id, idea.decision])}`;
  if (!takeSlot(ctx, slots, Number(idea.wake_limit))) return held(ctx, idea, 'limit', cause, now);
  return [ctx.log({ source: 'gate', stamp: 'happened', kind: 'idea.woken', ref: idea.id,
    body: { because } })];
}

export async function wakeUp(ctx, { arrival, lines = [], now } = {}) {
  const shelved = shelvedIdeas(ctx.folder().dir, lines);
  if (!shelved.length) return [];
  if (arrival) {
    // the person's own typed line is not outside text; a file's or a tool's is
    const outside = arrival.from !== 'said';
    return shelved.filter((i) => quoted(i.comes_back_if) !== null &&
      phraseIn(quoted(i.comes_back_if), arrival.text))
      .flatMap((i) => (outside && !theirs(ctx, lines, i.said)
        ? held(ctx, i, 'basis', arrival.key, now)
        : wake(ctx, i, 'arrival', arrival.key, lines, now)));
  }
  const flagged = (await flags(ctx, lines)).filter((f) => f.moves);
  return shelved.flatMap((i) => flagged.filter((f) => f.decision === i.decision)
    .flatMap((f) => wake(ctx, i, 'premise', `${f.decision} ${f.at}`, lines, now)));
}
