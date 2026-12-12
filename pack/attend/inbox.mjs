// The inbox (S6 §3, "Arrive" and "Reduce"). Filled by S6.3.
// Four sources in v1: `clock` (a trigger's slot, key clock:<duty>:<slot time>, the latest missed
// slot within 24 hours caught up once, and never a slot from before the duty's present approval,
// as ruled after the real host), `file` (a change to a path an approved duty or interest
// names, key file:<path>:<sha256>, the path relative to the Wink folder with forward slashes),
// `said` (a said line that counts as the person's, keyed by its ID) and `tool:<name>` (what
// ctx.poll(name) answers, keyed by the outside's own ID). Every arrival is logged `arrival`
// (source gate, stamp happened, body { from, key }); file and tool arrivals are also written as
// inbox/<id>.md (type arrival, keys from, key, got, and sha256 of the bytes; source outside,
// stamp read), their bytes kept through ctx.keep. A key an arrival line already holds within 30
// days is dropped, writes no line, and is counted for the week in the state directory (a claim
// under dropped/<week>/, counted once per repeat). A file whose bytes are those of its own last
// arrival has not changed, and is neither an arrival nor a drop.
// Never watched, so nothing Wink files can arrive again: log/, inbox/, index/, every project's
// sources/ and queue.md; a link, a name holding a control character, and a file over 10 MB. A
// minute takes at most 200 files of each watched path and 200 items of each tool; the rest wait.
// A said line is read only when a writer's head in the state directory vouches for it.
// A said line counts as the person's when it is not struck and, logged pending, is confirmed
// (stage 5 §5); only those of the past 24 hours are looked at.
// An outside ID made of other than letters, digits and . _ : @ - (or over 200 characters) is
// keyed by its sha256 instead, so no outside text reaches a key.
//
//   gather(ctx, { standing, lines, now }) -> Promise<[{ from, key, path?, bytes?, item?, text,
//     duty? }]>
//     what is new from the four sources, for the triggers of `standing.duties` and the sources of
//     `standing.interests` (ctx.approvedStanding()).
//   arrive(ctx, candidate, { lines, now }) -> { arrival, record } | { dropped: true }
//     `arrival` the logged line; `record` { id, path } of inbox/<id>.md, or null for clock and
//     said.

import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { Plain } from '../gate/lib/paths.mjs';
import { FORMAT, formatRecord } from '../gate/lib/folder.mjs';
import { newId, now as timeText } from '../gate/lib/ids.mjs';
import { hashOf, sha256hex } from '../gate/lib/canonical.mjs';
import { writeAtomic } from '../gate/lib/anchor.mjs';
import { personsJudge, readAll } from '../gate/lib/log.mjs';
import { DAY, ID, MINUTE, names, readText, weekOf } from './read.mjs';
import {
  latestSlot, parseSources, parseTrigger, phraseIn, subjectIn, wild,
} from './triggers.mjs';

const KEEP = 30 * DAY;
const MAX_BYTES = 10 * 1024 * 1024;
// at most this many files per watched path, and items per tool, each minute; the rest wait
const MOST = 200;
const OUTSIDE_ID = /^[A-Za-z0-9._:@-]{1,200}$/;
const PLAIN_NAME = /^[^\p{Cc}\p{Cf}]+$/u;
const OWN = /^(log|inbox|index)\/|^queue\.md$|^projects\/[^/]+\/sources\//;

const trigger = (text) => {
  try {
    return parseTrigger(text);
  } catch {
    return null;
  }
};
const live = (r, now) => !(Date.parse(r.expires) <= now);

// What the approved, unexpired duties and interests ask to hear of.
// A said line arrives only when a duty's phrase or an interest's subject is in it: the person's
// words are not taken in for nothing.
function watchers({ duties = [], interests = [] }, now) {
  const w = { globs: new Set(), tools: new Set(), said: [], clocks: [] };
  const add = (t, wants) => {
    if (t.kind === 'file') w.globs.add(t.path);
    if (t.kind === 'said' || t.from === 'said') w.said.push(wants);
    if (t.from?.startsWith('tool:')) w.tools.add(t.from.slice(5));
  };
  for (const d of duties.filter((r) => live(r, now))) {
    const t = trigger(d.trigger);
    if (t?.kind === 'daily' || t?.kind === 'weekly') w.clocks.push([d, t]);
    if (t) add(t, (text) => !t.phrase || phraseIn(t.phrase, text));
  }
  for (const i of interests.filter((r) => live(r, now))) {
    for (const s of parseSources(i.sources)) add(s, (text) => subjectIn(i.subject, text));
  }
  return w;
}

// The paths a glob names, part by part, skipping hidden names and what Wink writes itself.
function listGlob(dir, glob) {
  let found = [''];
  for (const part of glob.split('/')) {
    found = found.flatMap((at) => {
      const join2 = (n) => (at ? `${at}/${n}` : n);
      if (!part.includes('*')) return [join2(part)];
      return names(join(dir, at)).filter((n) => !n.startsWith('.') && wild(part, n)).map(join2);
    });
  }
  return found.filter((p) => PLAIN_NAME.test(p) && !OWN.test(p));
}

function fileCandidate(dir, root, path) {
  try {
    const file = join(dir, path);
    const st = lstatSync(file);
    if (!st.isFile() || st.size > MAX_BYTES) return null;
    if (!realpathSync(file).startsWith(`${root}/`)) return null;
    const bytes = readFileSync(file);
    const key = `file:${path}:${sha256hex(bytes)}`;
    return { from: 'file', key, path, bytes, at: st.mtimeMs };
  } catch {
    return null;
  }
}

// The person's said lines of the past day: those the log's one test counts as theirs (S2 §19:
// vouched for by a writer's head, not struck, their words as kept).
const saidFile = (dir, id) => join(dir, 'log', 'said', `${id}.txt`);
function persons(ctx, dir, lines, now) {
  const counts = personsJudge(dir, ctx.state, lines);
  return lines.filter((l) => l.kind === 'said' &&
    ID.test(l.id) &&
    !counts(l) &&
    now - Date.parse(l.at) < DAY);
}

function saidCandidates(ctx, dir, lines, now, wanted) {
  return persons(ctx, dir, lines, now)
    .map((l) => ({ from: 'said', key: l.id, text: readText(saidFile(dir, l.id)),
      at: Date.parse(l.at) }))
    .filter((c) => c.text !== null && wanted.some((wants) => wants(c.text)));
}

// Said arrivals that may now fire a duty (rulings while the pieces were built): the line still
// counts as the person's and has had its chance to be struck, by a later line of its session or a
// minute gone by the handed-in time. Each is handed back once (a claim, ripe/<sha256>).
export function ripeSaid(ctx, { lines, now }) {
  const { dir } = ctx.folder();
  const taken = new Map(lines.filter((l) => l.kind === 'arrival' && l.body?.from === 'said')
    .map((l) => [l.body.key, l.id]));
  return persons(ctx, dir, lines, now).filter((l) => taken.has(l.id)).flatMap((l) => {
    const later = lines.slice(lines.indexOf(l) + 1)
      .some((x) => x.body?.session != null && x.body.session === l.body?.session);
    const ripe = later || now - Date.parse(l.at) >= MINUTE;
    if (!ripe || !ctx.claim(`ripe/${hashOf([l.id])}`)) return [];
    const text = readText(saidFile(dir, l.id)) ?? '';
    return [{ from: 'said', key: l.id, id: taken.get(l.id), text, at: Date.parse(l.at) }];
  });
}

// The only text of an outside item a phrase or a subject is matched against: the field the item
// marks with `match` (the store's adapter marks its own summary, fixed words and numbers), and
// nothing when it marks none (rulings while the pieces were built).
function marked(item) {
  const field = typeof item.match === 'string' ? item[item.match] : null;
  return typeof field === 'string' && item.match !== 'id' ? field : '';
}

async function toolCandidates(ctx, name) {
  let items;
  try {
    items = await ctx.poll(name);
  } catch (err) {
    if (err instanceof Plain) return [];
    throw err;
  }
  return items.slice(0, MOST).flatMap((item) => {
    const id = item?.id;
    if (typeof id !== 'string' && typeof id !== 'number') return [];
    const key = OUTSIDE_ID.test(String(id)) ? String(id) : `sha256:${hashOf(String(id))}`;
    const bytes = Buffer.from(JSON.stringify(item), 'utf8');
    return [{ from: `tool:${name}`, key, item, bytes, text: marked(item) }];
  });
}

export async function gather(ctx, { standing, lines, now } = {}) {
  const { dir } = ctx.folder();
  const root = realpathSync(dir);
  const w = watchers(standing ?? {}, now);
  const out = [];
  for (const [duty, t] of w.clocks) {
    const slot = latestSlot(t, now);
    const key = `clock:${duty.id}:${timeText(new Date(slot))}`;
    // never a slot from before the duty's present approval (rulings after the real host)
    const after = slot !== null && !(slot < duty.approved_at);
    if (after) out.push({ from: 'clock', key, duty: duty.id, text: '', slot });
  }
  for (const glob of w.globs) {
    for (const path of listGlob(dir, glob).slice(0, MOST)) out.push(fileCandidate(dir, root, path));
  }
  if (w.said.length) out.push(...saidCandidates(ctx, dir, lines, now, w.said));
  for (const name of w.tools) out.push(...await toolCandidates(ctx, name));
  const seen = new Set();
  return out.filter((c) => c && !seen.has(c.key) && seen.add(c.key))
    .map((c) => ({ at: now, ...c }))
    .map((c) => (c.bytes && c.text === undefined ? { ...c, text: c.bytes.toString('utf8') } : c));
}

// A repeat is counted once: for a file, once per change back; for a tool, once per arrival.
function countDrop(ctx, c, held, lines, now) {
  if (c.from !== 'file' && !c.from.startsWith('tool:')) return;
  const prefix = c.from === 'file' ? `file:${c.path}:` : null;
  const last = prefix && lines.findLast((l) => l.kind === 'arrival' &&
    l.body?.key?.startsWith(prefix));
  if (last?.body.key === c.key) return; // unchanged since its own arrival
  ctx.claim(`dropped/${weekOf(now).key}/${hashOf([c.key, held.id, last?.id ?? null])}`);
}

// What arrived, in the record a run reads (S6 RESULT, fault 10: a header alone told a run nothing
// of what arrived): a tool's item as its adapter gave it, a file's text up to 64 KB; past that, or
// for bytes that are not text, a line saying where they are kept whole. Reading it marks the
// session, as the rulings say.
const SHOWN = 65_536;
function arrivedText(c, sha) {
  if (c.item) return `\n${JSON.stringify(c.item, null, 2)}\n`;
  const text = c.bytes.toString('utf8');
  const plain = c.bytes.length <= SHOWN && Buffer.from(text, 'utf8').equals(c.bytes);
  const kept = `\nIts ${c.bytes.length} bytes are kept whole in log/blobs/${sha}.\n`;
  return plain ? `\n${text}` : kept;
}

function inboxRecord(ctx, dir, c, now) {
  const id = newId();
  const got = timeText(new Date(now));
  const sha256 = ctx.keep(c.bytes);
  const header = new Map(Object.entries({ id, type: 'arrival', format: FORMAT, created: got,
    source: 'outside', from: c.from, key: c.key, got, sha256 }));
  const path = `inbox/${id}.md`;
  writeAtomic(join(dir, path), formatRecord(header, arrivedText(c, sha256)));
  return { id, path };
}

export function arrive(ctx, candidate, { lines, now } = {}) {
  const c = candidate;
  const same = lines.filter((l) => l.kind === 'arrival' && l.body?.key === c.key);
  const held = same.findLast((l) => now - Date.parse(l.at) < KEEP);
  if (held) {
    countDrop(ctx, c, held, lines, now);
    return { dropped: true };
  }
  // two ticks at once take one arrival in once; a claimer that died before its line is replaced
  const name = `arrived/${hashOf([c.key, same.at(-1)?.id ?? null])}`;
  if (!ctx.claim(name)) {
    const gone = ctx.claim(name, { takeOver: true });
    const { dir } = ctx.folder();
    const logged = () => readAll(dir).some((l) => l.kind === 'arrival' && l.body?.key === c.key &&
      now - Date.parse(l.at) < KEEP);
    if (!gone || logged()) return { dropped: true };
  }
  const arrival = ctx.log({ source: 'gate', stamp: 'happened', kind: 'arrival',
    body: { from: c.from, key: c.key } });
  const record = c.bytes ? inboxRecord(ctx, ctx.folder().dir, c, now) : null;
  return { arrival, record };
}
