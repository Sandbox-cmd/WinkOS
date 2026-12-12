// Interests: notice, file, now and then explore (S6 §3). Filled by S6.6.
// An interest files a matching arrival quietly as a source (sources.mjs's fileSource), without
// telling the person at the time ("quietly filed"), and up to `explores_per_week` matches a week
// also queue "Explore what arrived for <interest>": a line naming the interest's own idea (its
// header's `idea`) where it has one, and a line for new work, naming the interest itself, where
// it has none (rulings, "small things left unsaid"; stage 4 keeps `new` from the queue). The
// explores of a week are counted by claims (explores/<week>/<interest>/<n>), so two ticks at
// once cannot pass the count; filing is claimed once per interest and arrival (filed/<sha256>).
// An arrival that fired a duty is filed but queues no explore: the duty's own work already looks
// at it. An interest matches an arrival that came from one of its sources and holds one of its
// subject words; an expired one files nothing.
// A brief's watch phrases (the quoted phrases under its body's "## Watch", or a header's `watch`)
// attach a matching arrival to its idea in the same way, as a source of the idea's project whose
// `from` fragment names the idea, and queue nothing. attached() lists those since the idea's last
// run, for the idea's status answer.
//
//   file(ctx, { interest, arrival, lines, now }) -> Promise<{ source: { id, path }, explore }>
//     `interest` as ctx.approvedStanding() hands it; `explore` true when it queued an explore.
// Also: interested(interest, arrival, now), exploreLine(interest), explores(interest),
// watch(ctx, { arrival }) -> [{ idea, source }], attached(ctx, idea, { lines }) -> [{ arrival, key,
// source }].

import { join } from 'node:path';
import { hashOf } from '../gate/lib/canonical.mjs';
import { appendQueue } from './duties.mjs';
import { fileSource } from './sources.mjs';
import { ID, ideasIn, readRecord, section, takeSlot, weekOf } from './read.mjs';
import { allSources } from './sources.mjs';
import { matches, parseSources, phraseIn, subjectIn } from './triggers.mjs';

const TOKEN = /^[A-Za-z0-9][\w.-]*$/;

export const interested = (interest, arrival, now) => !(Date.parse(interest.expires) <= now) &&
  parseSources(interest.sources).some((s) => matches(s, arrival)) &&
  subjectIn(interest.subject, arrival.text);

// The subject as the line's words may carry it: no column mark, quote or control character.
const plainWords = (s) => String(s ?? '').replace(/[|"\p{Cc}\p{Cf}]/gu, ' ')
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, 80);

// An explore line carries its own kind (S6, rulings after the real host): the interest's own idea
// where it has one, else `explore:<interest ID>`, never an interest's ID in an idea's place.
export function exploreLine(interest) {
  const where = interest.path.split('/').slice(0, 2).join('/');
  const work = `Explore what arrived for the interest in ${plainWords(interest.subject)} ` +
    `(${interest.id}); what it filed is under ${where}/sources/`;
  const kind = TOKEN.test(interest.idea ?? '') ? interest.idea : `explore:${interest.id}`;
  return `next | ${kind} | ${work}`;
}

export const explores = (interest) => Math.max(0,
  Math.floor(Number(interest.explores_per_week)) || 0);

// Where an arrival came from, as a source's address.
const origin = (a) => (a.from === 'file' ? a.path : `${a.from}/${a.key}`);

export async function file(ctx, { interest, arrival, now } = {}) {
  if (!ctx.claim(`filed/${hashOf([interest.id, arrival.key])}`)) {
    return { source: null, explore: false };
  }
  const project = interest.path.split('/')[1];
  const from = `${origin(arrival)}#${arrival.id}`;
  const source = await fileSource(ctx, { project, from, bytes: arrival.bytes ?? arrival.text });
  const week = weekOf(now).key;
  const explore = !arrival.fired &&
    takeSlot(ctx, `explores/${week}/${interest.id}`, explores(interest)) &&
    appendQueue(ctx, exploreLine(interest));
  return { source, explore };
}

// The briefs' watch phrases (S6 §3): each matching arrival filed once as a source of the idea's
// project, its `from` fragment naming the idea.
export async function watch(ctx, { arrival } = {}) {
  const { dir } = ctx.folder();
  const out = [];
  for (const idea of ideasIn(dir)) {
    const brief = readRecord(dir, join(idea.path, 'brief.md'));
    const said = brief?.header.watch ?? section(brief?.body, 'Watch');
    const phrases = said.split('"').filter((_, i) => i % 2 === 1);
    if (!phrases.some((p) => phraseIn(p, arrival.text))) continue;
    if (!ctx.claim(`watched/${hashOf([idea.id, arrival.key])}`)) continue;
    const from = `${origin(arrival)}#${arrival.id}/${idea.id}`;
    const project = idea.path.split('/')[1];
    const bytes = arrival.bytes ?? arrival.text;
    out.push({ idea: idea.id, source: await fileSource(ctx, { project, from, bytes }) });
  }
  return out;
}

// The arrivals a brief's watch attached to an idea since its last run started.
export function attached(ctx, idea, { lines = [] } = {}) {
  const last = lines.findLast((l) => l.kind === 'run.started' && l.ref === idea);
  const since = last ? Date.parse(last.at) : 0;
  const arrivals = new Map(lines.filter((l) => l.kind === 'arrival').map((l) => [l.id, l]));
  return [...allSources(ctx.folder().dir).values()].flatMap((s) => {
    const [arrival, to] = String(s.from).split('#')[1]?.split('/') ?? [];
    const a = ID.test(arrival ?? '') && to === idea ? arrivals.get(arrival) : null;
    return a && !(Date.parse(a.at) < since) ? [{ arrival, key: a.body.key, source: s.path }] : [];
  });
}
