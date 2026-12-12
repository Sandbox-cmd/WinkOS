// The map (S3 §10): a saved query in plain code, never stored as truth, drawn on the board's /map
// with a close form for each claim, and every view written as Markdown under index/. Piece S3.7
// fills it.
//
// Exports (fixed here; a later piece replaces the bodies, never the names or arguments):
//   mapView(folder, lines)        -> the map as a view object, per project: each idea (name, the
//                                    state page's first sentence), its decisions (chosen, by whom,
//                                    when, premises, status), the claims under them with stamps
//                                    and world times, flags, kinds; a confirmed same_as pair drawn
//                                    as one line
//   toMarkdown(view)              -> a view as Markdown, shared by index/map.md, index/you.md and
//                                    index/runs/<writer>.md
//   writeIndex(folder, name, text) -> writes index/<name>, the one place this module writes;
//                                    refuses a name that leaves index/
//
// A view object, shared with the board, which draws it: { title, gloss, sections: [{ heading,
// gloss, items }] }; an item is { text, meta, sub: [items], offers }. `offers` names what the
// person can do with it on the board (close, delete, putBack, keep, sameAs), which the board turns
// into its forms.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Plain } from '../gate/lib/paths.mjs';
import { sha256hex } from '../gate/lib/canonical.mjs';
import { ideasStatus } from '../work/ideas.mjs';
import { claimOf, claimWords, closes, day, read, section } from './claims.mjs';
import { flagged } from './walk.mjs';
import { kindsOfThing } from './schema.mjs';

const WHO = { user: 'you', model: 'Wink' };
const TYPES = {
  spark: 'Your first words for an idea',
  attempt: 'An attempt',
  decision: 'A decision',
  check: 'A check',
  assumption: 'An assumption',
  close: 'A close',
};

export const mapView = (folder, lines) => {
  const closed = closes(lines);
  const flags = flagged(lines, folder);
  // each record's first line by wink_record: its type and when it was recorded
  const made = new Map();
  for (const l of lines) {
    if (l.kind === 'record.written' && l.body?.by === 'wink_record' && !made.has(l.ref)) {
      made.set(l.ref, l);
    }
  }
  // A claim by its own words first, then its ID; where the words were deleted, it says so.
  const words = claimWords(folder, lines);
  const label = (id) => {
    const { kind, words: w } = words(id);
    const what = kind === 'said' ? 'You said' : TYPES[kind] ?? 'A claim';
    if (w === null) return `${what} (${id}), whose words were deleted`;
    return w ? `${what} “${w}” (${id})` : `${what} (${id})`;
  };
  // A deleted claim is shown as deleted on its date, and offers nothing more.
  const deletedAt = (id) => lines.find((l) => l.kind === 'record.deleted' && (
    l.ref === id || [l.body?.files ?? []].flat().includes(made.get(id)?.body.path)
  ))?.at;
  const status = (id) => {
    const c = closed.get(id);
    if (!c) return 'standing';
    const how = c.body.as === 'ended' ? 'it held, then stopped holding' : 'it never held';
    return `closed by ${WHO[c.source] ?? c.source}: ${how}`;
  };
  // A standing claim can be closed; a closed one offers to undo the close, which is closing the
  // close as wrong (S3 §3).
  const offers = (id, c = closed.get(id)) => (c
    ? { close: c.id, as: 'wrong', label: 'Undo this close: it still holds', delete: id }
    : { close: id, delete: id });
  const claim = (id) => {
    if (deletedAt(id)) return { text: label(id), meta: `deleted on ${day(deletedAt(id))}` };
    const c = claimOf(lines, id);
    const from = lines.findLast((l) => l.ref === id && l.body?.held_from)?.body.held_from;
    const held = from
      ? `it held from ${day(from)}`
      : 'no time it held in the world was given, so the recorded time stands in';
    return {
      text: label(id),
      offers: offers(id),
      meta: c
        ? `stamped ${c.stamp}; recorded ${day(c.at)}; ${held}; ${status(id)}`
        : 'not found in the log',
    };
  };
  const decision = (l) => {
    const text = read(join(folder, l.body.path));
    const id = l.ref;
    // the walk's sentence: who closed what, and how it reaches here
    const why = flags
      .filter((f) => f.decision === id)
      .map((f) => `flagged for another look: ${f.because}`);
    const premises = (l.body.premises ?? [])
      .map((p) => (typeof p === 'string' ? p : p?.id))
      .filter(Boolean);
    const restsOn = `rests on ${premises.length} claim${premises.length === 1 ? '' : 's'}`;
    return text && {
      text: `Chose ${section(text, 'Chosen').replace(/\bthe person\b/, 'you')}`,
      offers: offers(id),
      meta: [
        `decided ${day(l.at)}; stamped ${l.stamp}`,
        status(id),
        ...why,
        l.body.taste ? 'a matter of taste: no fact could change it' : restsOn,
      ].join('; '),
      sub: premises.map(claim),
    };
  };
  const sections = ideasStatus(folder).map((idea) => ({
    heading: `${idea.name}, in the project ${idea.path.split('/')[1]}`,
    gloss: section(read(join(folder, idea.path, 'state.md')), 'Where it stands')
      .split(/(?<=[.!?])\s/)[0] || null,
    items: [...made.values()]
      .filter((l) => l.body.type === 'decision' && l.body.path.startsWith(`${idea.path}/`))
      .map(decision)
      .filter(Boolean),
  }));
  for (const s of sections) if (s.gloss) s.gloss = `Where it stands: “${s.gloss}”`;
  // Two records that may be one thing: the newest line for a pair is its state; a confirmed pair
  // is one line.
  const pairs = new Map(lines
    .filter((l) => l.kind === 'same_as')
    .map((l) => [[l.body.a, l.body.b].sort().join(' '), l.body]));
  const name = label;
  sections.push({
    heading: 'The same thing, written twice',
    items: [...pairs.values()]
      .filter((p) => p.state !== 'rejected')
      .map((p) => (p.state === 'confirmed'
        ? { text: `${name(p.a)} and ${name(p.b)}: one thing, which you confirmed` }
        : {
          text: `Wink thinks ${name(p.a)} and ${name(p.b)} may be one thing`,
          offers: { sameAs: p },
        })),
  });
  const schema = join(folder, 'schema.md');
  const sha = existsSync(schema) && sha256hex(readFileSync(schema));
  const approved = lines.findLast((l) => (
    l.kind === 'policy.approved' && l.body?.path === 'schema.md'
  ))?.body.file_sha256 === sha;
  const kindMeta = (k) => {
    if (k.state === 'pending') return 'waiting for you to accept it';
    if (k.state === 'retired') {
      return `retired${k.replaced_by ? `, replaced by ${k.replaced_by}` : ''}`;
    }
    return 'accepted';
  };
  sections.push({
    heading: 'Kinds of thing',
    gloss: 'What your records can be about, from schema.md at the top of your folder. ' +
      'Wink may propose a kind; it counts once you accept the file on the board\'s first page.',
    items: kindsOfThing(folder, { approved }).map((k) => ({
      text: `${k.kind}: ${k.rule}`,
      meta: kindMeta(k),
    })),
  });
  return {
    title: 'The map',
    sections,
    gloss: 'Every idea in your folder, the decisions made in it, ' +
      'and the claims each decision rests on. ' +
      'A claim is anything a decision rests on that can stop being true: ' +
      'a test\'s result, something you said, an assumption. ' +
      'Its stamp says who wrote it: said is your own words, guessed is Wink\'s. ' +
      'When a claim stopped holding, or never held, close it here, ' +
      'and every decision resting on it is flagged for another look. ' +
      'Deleting a record removes it and what was copied from it, and asks you twice.',
  };
};

const md = (i, pad = '') => [
  `${pad}- ${i.text}${i.meta ? ` (${i.meta})` : ''}`,
  ...(i.sub ?? []).map((s) => md(s, `${pad}  `)),
].join('\n');
export const toMarkdown = (view) => [
  `# ${view.title}`,
  '',
  view.gloss,
  ...view.sections.flatMap((s) => [
    '',
    `## ${s.heading}`,
    ...(s.gloss ? ['', s.gloss] : []),
    '',
    ...(s.items.length ? s.items.map((i) => md(i)) : ['Nothing yet.']),
  ]),
  '',
].join('\n');

export const writeIndex = (folder, name, text) => {
  if (typeof name !== 'string' || !/^[\w-]+(\/[\w-]+)*\.md$/.test(name)) {
    throw new Plain('index/ holds only pages named like map.md; ' +
      `${JSON.stringify(name)} is not one.`);
  }
  const file = join(folder, 'index', ...name.split('/'));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
};
