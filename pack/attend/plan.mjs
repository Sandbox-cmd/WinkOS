// The night plan (S6 §4). Filled by S6.8.
// Five minutes before `night_window` opens, and only from the background service (tick's
// `service: true`), a block at the end of queue.md replaces the last night's, written with
// duties.mjs's writeQueue, once a night (a claim, plans/<night>):
//   # tonight, written by Wink at 22:55; move, delete or add lines before 23:00
//   # asked / # momentum / # wandering, each followed by `tonight | <idea or errand> [| <work>]`
// The block is the night's proposal, written where the person reads and edits it before the window
// opens: nothing the night picks is done until a run starts from its line, and every run still
// passes the gate.
// Asked: the person's lines due tonight (`next`, or dated inside the window) not yet started,
// duties' run lines (their tag dropped), open errands made from the person's own words that no
// duty's action names (rulings after the real host). Momentum: ideas woken since the last plan,
// then ideas with an attempt closed in the last 72 hours whose state page's Next line does not
// begin "Needs you:", newest first. Wandering: a shelved idea the person shelved, a quiet one
// (nothing written about it for 14 days), never one Wink shelved on its own (rulings after the
// second round), or an approved interest's explore while its week has one left, at random with
// the seed logged; none already asked or in momentum. `night_runs` runs split by `night_split`;
// closed work (errands, duties) only ever takes the asked share, and a share with too few
// candidates stays short. Logged `plan.written` (body night, lines_sha256 of the block's tonight
// lines, split as set, seed).
//
//   planNight(ctx, { lines, settings, now }) -> Promise<{ written: boolean }>
//     nothing unless it is five minutes before the window opens and no plan is written tonight.
//   shares(runs, split) -> [asked, momentum, wandering]
//     whole runs, each at least one when `runs` allows, asked taking what rounding leaves.

import { randomInt } from 'node:crypto';
import { join } from 'node:path';
import { sha256hex } from '../gate/lib/canonical.mjs';
import { LIMITS } from '../gate/lib/folder.mjs';
import { now as timeText } from '../gate/lib/ids.mjs';
import { blockStart, writeQueue } from './duties.mjs';
import { exploreLine, explores } from './interests.mjs';
import { draw } from './sample.mjs';
import { shelvedView } from './wake.mjs';
import {
  DAY, MINUTE, dayKey, ideasIn, names, queueText, readHeader, readText, slotsUsed, takeSlot,
  weekOf,
} from './read.mjs';

const WINDOW = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/;
const DATED = /^(\d{4})-(\d{2})-(\d{2}) ([01]\d|2[0-3]):([0-5]\d)$/;
const IDEA_OF = /^projects\/[^/]+\/ideas\/([^/]+)\//;
const TAG = / \[a:[0-9a-f]{12}\]$/;
const EXPLORE = 'Explore what arrived for';
const hhmm = (ms) => timeText(new Date(ms)).slice(11, 16);

export function shares(runs, split) {
  const n = Math.max(0, Math.floor(Number(runs)) || 0);
  const given = (Array.isArray(split) ? split : String(split ?? '').split(',')).map(Number);
  const total = given.reduce((a, b) => a + b, 0);
  const ok = given.length === 3 && given.every((x) => x >= 0) && total > 0;
  const [, m, w] = ok ? given : [60, 25, 15];
  let mo = Math.round((n * m) / (ok ? total : 100));
  let wa = Math.round((n * w) / (ok ? total : 100));
  if (n >= 3) {
    mo = Math.max(1, mo);
    wa = Math.max(1, wa);
  }
  while (mo + wa > n - Math.min(1, n)) {
    if (mo >= wa) mo -= 1;
    else wa -= 1;
  }
  return [n - mo - wa, mo, wa];
}

// The window that opens next after `now`: its opening and closing times.
function nextWindow(window, now) {
  const m = WINDOW.exec(String(window ?? '').trim())?.slice(1).map(Number);
  if (!m) return null;
  const d = new Date(now);
  d.setHours(m[0], m[1], 0, 0);
  if (d.getTime() <= now) d.setDate(d.getDate() + 1);
  const length = ((m[2] * 60 + m[3] - m[0] * 60 - m[1] + 1440) % 1440 || 1440) * MINUTE;
  return { opens: d.getTime(), closes: d.getTime() + length };
}

function dueTonight(when, { opens, closes }) {
  if (when === 'next') return true;
  const m = DATED.exec(when)?.slice(1).map(Number);
  const at = m ? new Date(m[0], m[1] - 1, m[2], m[3], m[4]).getTime() : NaN;
  return at >= opens && at < closes;
}

// The person's lines and duties' lines before the block, as tonight entries.
function asked(dir, text, lines, win, now) {
  const started = new Set(lines.filter((l) => l.kind === 'run.started' &&
    now - Date.parse(l.at) < DAY).map((l) => l.body?.queue_line_sha256));
  const out = text.split('\n').map((t) => t.replace(/\r$/, ''))
    .filter((t) => t.trim() && !t.trim().startsWith('#') && !started.has(sha256hex(t)))
    .map((t) => t.split('|').map((s) => s.trim()))
    .filter(([when, idea, ...work]) => idea && idea !== 'handover' &&
      !work.join(' | ').startsWith(EXPLORE) && dueTonight(when, win))
    .map(([, idea, ...work]) => [idea, work.join(' | ').replace(TAG, '')].filter(Boolean));
  // an open errand only with the person's own words behind it, and not one a duty's action names,
  // which reaches a night only by that duty's own line (rulings after the real host: an errand
  // the model made unasked is never planned into a night)
  const theirs = new Set(lines.filter((l) => l.kind === 'record.written' &&
    l.body?.type === 'errand' &&
    l.stamp === 'said').map((l) => l.body.path));
  const named = dutyActions(dir);
  for (const path of theirs) {
    const h = readHeader(dir, path);
    if (h?.state === 'open' && h.id && !named.some((a) => a.includes(h.id))) out.push([h.id]);
  }
  return out;
}

// Every duty's action in the folder, approved or not.
const dutyActions = (dir) => names(join(dir, 'projects'))
  .flatMap((p) => names(join(dir, 'projects', p, 'duties'))
    .map((n) => readHeader(dir, `projects/${p}/duties/${n}`)?.action ?? ''));

// The first line under a state page's "## Next".
function nextLine(dir, idea) {
  const rows = (readText(join(dir, idea.path, 'state.md')) ?? '').split('\n');
  const at = rows.findIndex((r) => r.trim() === '## Next');
  return at < 0 ? '' : (rows.slice(at + 1).find((r) => r.trim()) ?? '').replace(/^\s*-\s*/, '');
}

function momentum(dir, lines, ideas, now) {
  const last = lines.findLastIndex((l) => l.kind === 'plan.written');
  const woken = lines.slice(last + 1).filter((l) => l.kind === 'idea.woken').map((l) => l.ref);
  const closed = lines.filter((l) => l.kind === 'record.written' &&
    l.body?.type === 'attempt' &&
    'verdict' in l.body &&
    now - Date.parse(l.at) < 3 * DAY)
    .reverse()
    .map((l) => IDEA_OF.exec(l.body.path ?? '')?.[1])
    .filter((id) => ideas.has(id) && !nextLine(dir, ideas.get(id)).startsWith('Needs you:'));
  return [...new Set([...woken.reverse(), ...closed])].filter((id) => ideas.has(id));
}

// Wandering's candidates: shelved and quiet ideas, and interests with an explore left this week.
function wandering(ctx, dir, lines, ideas, taken, now) {
  const newest = new Map();
  for (const l of lines) {
    const id = l.kind === 'record.written' && IDEA_OF.exec(l.body?.path ?? '')?.[1];
    if (id) newest.set(id, Date.parse(l.at));
  }
  const quiet = [...newest].filter(([, at]) => now - at > 14 * DAY).map(([id]) => id);
  // only ideas the person has open: a shelving that rests on no line he typed was Wink's own, and
  // such an idea is never planned into a night (rulings after the second round)
  const view = shelvedView(ctx, { lines, now });
  const winks = new Set(view.filter((s) => !s.outside_text_wakes).map((s) => s.idea));
  const shelved = view.filter((s) => s.outside_text_wakes).map((s) => s.idea);
  const out = [...new Set([...shelved, ...quiet])]
    .filter((id) => ideas.has(id) && !taken.has(id) && !winks.has(id))
    .map((id) => ({ key: id, entry: [id] }));
  const week = weekOf(now).key;
  for (const i of ctx.approvedStanding(lines).interests) {
    const left = slotsUsed(ctx, `explores/${week}/${i.id}`) < explores(i);
    const entry = exploreLine(i).split(' | ').slice(1);
    if (left && !(Date.parse(i.expires) <= now)) out.push({ key: i.id, entry, interest: i });
  }
  return out;
}

export async function planNight(ctx, { lines = [], settings = {}, now } = {}) {
  const win = nextWindow(settings.night_window ?? LIMITS.night_window, now);
  if (!win || win.opens - now > 5 * MINUTE) return { written: false };
  const night = dayKey(win.opens);
  if (lines.some((l) => l.kind === 'plan.written' && l.body?.night === night)) {
    return { written: false };
  }
  if (!ctx.claim(`plans/${night}`)) return { written: false };
  const { dir } = ctx.folder();
  const ideas = new Map(ideasIn(dir).map((i) => [i.id, i]));
  const split = settings.night_split ?? LIMITS.night_split;
  const [a, m, w] = shares(settings.night_runs ?? LIMITS.night_runs, split);
  const before = queueText(dir) ?? '';
  const at = blockStart(before);
  const ask = asked(dir, at < 0 ? before : before.slice(0, at), lines, win, now);
  const uniq = [...new Map(ask.map((e) => [e.join(' | '), e])).values()].slice(0, a);
  const mo = momentum(dir, lines, ideas, now).slice(0, m);
  const taken = new Set([...uniq.map((e) => e[0]), ...mo]);
  const cands = wandering(ctx, dir, lines, ideas, taken, now);
  const seed = randomInt(2 ** 31);
  const picked = draw({ ids: cands.map((c) => c.key), seed, size: w })
    .map((k) => cands.find((c) => c.key === k))
    .filter((c) => !c.interest || takeSlot(ctx, `explores/${weekOf(now).key}/${c.key}`,
      explores(c.interest)));
  const sections = {
    asked: uniq,
    momentum: mo.map((id) => [id]),
    wandering: picked.map((c) => c.entry),
  };
  const rows = Object.entries(sections)
    .flatMap(([name, es]) => [`# ${name}`, ...es.map((e) => ['tonight', ...e].join(' | '))]);
  const body = rows.filter((r) => !r.startsWith('#'));
  const first = `# tonight, written by Wink at ${hhmm(now)}; move, delete or add lines before ` +
    hhmm(win.opens);
  const block = [first, ...rows].join('\n');
  for (let tries = 0; tries < 8; tries += 1) {
    const text = queueText(dir);
    const start = blockStart(text ?? '');
    const head = start < 0 ? (text ?? '') : text.slice(0, start);
    const lead = head && !head.endsWith('\n') ? '\n' : '';
    if (writeQueue(ctx, { before: text, after: `${head}${lead}${block}\n` })) {
      ctx.log({ source: 'gate', stamp: 'happened', kind: 'plan.written',
        body: { night, lines_sha256: sha256hex(body.join('\n')), split, seed } });
      return { written: true };
    }
  }
  return { written: false };
}
