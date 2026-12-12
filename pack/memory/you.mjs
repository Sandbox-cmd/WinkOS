// The relationship and the person's values and taste (S3 §8): a change to you/relationship.md and
// its put-back; stated and guessed preferences; choices; the /you page; the profile block. Piece
// S3.9 fills it.
//
// Exports (fixed here; a later piece replaces the bodies, never the names or arguments):
//   relationship(args, ctx, folder, lines)
//       op relationship: heading*, add, remove, basis* (IDs of said lines or choices)
//       -> { id, stamp, removed, added }
//   preference(args, ctx, folder, lines)
//       op new, type preference: stated (said, words, project), or guessed (guess*, from*: two or
//       more IDs) -> { id, path, stamp }
//   choice(args, ctx, folder, lines)
//       op new, type choice: about*, a*, b*, chosen* ('a' | 'b' | 'neither'), said, project
//       -> { id, path, stamp }
//   putBack(change, ctx, folder, lines)
//       the board's "Put back": the inverse of one change, logged source user, stamp said, by
//       board, reverts
//   keepGuess(guess, text, ctx, folder, lines)
//       the board's "Keep": a stated preference in the person's typed words; the guess closed
//       ended, replaced_by the new one
//   youView(folder, lines)
//       the /you page as a view object (changes newest first, guesses beside their choices); also
//       index/you.md
//   profileBlock(folder, lines, project)
//       the relationship file and standing stated preferences, global then the project's, for
//       assemble's `you`: { text, pieces }
// In a tainted session the ops are refused. Learned only from said lines and choices: no session
// times, no counts, no approval.
//
// Form only, as far as code can hold it: four headings, at most three bullets each, a bullet
// within 160 characters, a body within 800, a basis of said lines and choices only, and none of
// the words that would steer how much Wink disagrees. Code cannot tell form from substance ("keep
// it brief when he sounds sure" passes every check), so every change is shown on /you, where the
// person judges it.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Plain } from '../gate/lib/paths.mjs';
import { sha256hex } from '../gate/lib/canonical.mjs';
import { FORMAT, formatRecord, parseRecord } from '../gate/lib/folder.mjs';
import { newId, now } from '../gate/lib/ids.mjs';
import { readAll } from '../gate/lib/log.mjs';
import { closeClaim, closes, day, read, section } from './claims.mjs';

const REL = 'you/relationship.md';
const HEADINGS = ['Length', 'Structure', 'Humour', 'Timing'];
const STEERS = /\b(agree|disagree|evidence|challenge|objection|premise|praise|flatter)\b/i;
const TAINTED = 'This session opened, or tried to open, content from outside; ' +
  'how Wink works with you changes only in a fresh session.';
const FORM_ONLY = 'How this person likes Wink\'s replies to look. ' +
  'It shapes form only: length, structure, humour and timing. ' +
  'It never changes whether Wink disagrees, or how much evidence Wink asks for.';
const hash = (s) => sha256hex(Buffer.from(s, 'utf8'));
const kept = (folder, sha) => (sha ? read(join(folder, 'log', 'blobs', sha)) : null);
const header = (type, extra = {}, source = 'model') => new Map(Object.entries({
  id: newId(),
  type,
  format: FORMAT,
  created: now(),
  source,
  ...extra,
}));

function oneLine(v, name, most = 160) {
  if (typeof v !== 'string' || !v.trim() || /[\r\n]/.test(v) || [...v].length > most) {
    throw new Plain(`${name} must be one line of text, at most ${most} characters.`);
  }
  return v.trim();
}
const ids = (v) => [v ?? []].flat().filter((x) => typeof x === 'string' && x);
// A said line that counts as the person's words, by the log's one test (S2 §19), or null; the
// gate's context asks it, since this part never reads the state directory.
const saidLine = (ctx, folder, lines, id) => ctx.personsLine(id, lines);
// A said line by its ID, only to show the words a record cites; it decides nothing.
const saidById = (lines, id) => lines.find((l) => l.kind === 'said' && l.id === id);
const isChoice = (lines, id) => lines.find((l) => (
  l.kind === 'record.written' && l.ref === id
))?.body.type === 'choice';
const notTainted = (ctx, lines) => {
  const tainted = (l) => l.kind === 'run.tainted' && l.body?.session === ctx.session;
  if (ctx.session && lines.some(tainted)) throw new Plain(TAINTED);
};
// Each ID must be the person's own words or a choice he made: never a decision, a guess or a
// knock's answer.
// Every refusal about whose words a record rests on says what would be right and where to find it,
// because a model refused four times in the real host until told about last_said.
const HIS = 'the ID of a line the person typed (wink_status gives their newest as last_said) ' +
  'or of a choice they made (the id wink_record gave the choice)';
const onlyHis = (ctx, folder, lines, list, what) => list.forEach((id) => {
  if (!saidLine(ctx, folder, lines, id) && !isChoice(lines, id)) {
    throw new Plain(`${JSON.stringify(id)} is neither the person's own words nor a choice ` +
      `they made, so it cannot be ${what}. Give ${HIS}.`);
  }
});
const TYPED = 'give said as the ID of a line they typed; wink_status gives their newest as ' +
  'last_said';
function place(folder, project) {
  if (project !== undefined && (
    !/^[a-z0-9][a-z0-9-]*$/.test(project) ||
    !existsSync(join(folder, 'projects', project, 'PROJECT.md'))
  )) {
    throw new Plain(`There is no project ${project}; name a folder under projects/, such as ` +
      'main, or leave project out for a record about the person everywhere.');
  }
  return project === undefined ? 'you' : `projects/${project}/you`;
}
// Writes a record under you/ or a project's you/, keeps its bytes and logs record.written.
function save(ctx, folder, path, text, { source = 'model', by = 'wink_record', ...fields } = {}) {
  mkdirSync(dirname(join(folder, path)), { recursive: true });
  writeFileSync(join(folder, path), text);
  const { header: h } = parseRecord(text);
  const body = {
    path,
    file_sha256: ctx.keep(Buffer.from(text, 'utf8')),
    type: h.get('type'),
    by,
    ...fields,
  };
  const line = ctx.log({
    source,
    stamp: source === 'user' ? 'said' : 'guessed',
    kind: 'record.written',
    ref: h.get('id'),
    body,
  });
  return { id: h.get('id'), path, stamp: line.stamp, line };
}

// ---------- the relationship file ----------

// Wink's newest version, from its kept bytes, and whether the file on disk differs from it. Only a
// line carrying a change counts, because only such a line is shown on /you as a diff the person
// can put back.
function current(folder, lines) {
  const last = lines.findLast((l) => (
    l.kind === 'record.written' && l.body?.path === REL && l.body.change
  ));
  const disk = read(join(folder, REL));
  const text = last ? kept(folder, last.body.file_sha256) : null;
  return { text, disk, outside: disk !== null && (!text || hash(disk) !== last.body.file_sha256) };
}
function parse(text) {
  const parts = Object.fromEntries(HEADINGS.map((h) => [h, []]));
  if (!text) return { header: header('relationship'), parts };
  const { header: h, body } = parseRecord(text);
  let at = null;
  for (const l of body.split('\n')) {
    if (l.startsWith('## ')) at = l.slice(3);
    else if (l.startsWith('- ') && parts[at]) parts[at].push(l);
  }
  return { header: h, parts };
}
const bare = (line) => line.replace(/^- /, '').replace(/ \((said|from) [^)]*\)$/, '');
const lineOf = (folder, version, sha) => Object.values(parse(kept(folder, version)).parts)
  .flat()
  .find((l) => hash(l) === sha);

// Writes the file with one heading's lines changed, refused when a heading holds a fourth bullet, a
// bullet runs past 160 characters or the body past 800; logs the change by hash, never the words.
function write(ctx, folder, cur, rel, heading, removed, added, fields) {
  if (HEADINGS.some((k) => rel.parts[k].length > 3)) {
    throw new Plain(`${heading} already holds three lines; ` +
      'remove one in the same change to add another.');
  }
  if (HEADINGS.some((k) => rel.parts[k].some((l) => [...l].length > 160))) {
    throw new Plain('A line of the relationship file is at most 160 characters, with its basis.');
  }
  const body = '\n' +
    HEADINGS.map((k) => [`## ${k}`, ...rel.parts[k]].join('\n')).join('\n\n') +
    '\n';
  if ([...body].length > 800) {
    throw new Plain('The relationship file stays within 800 characters; ' +
      'remove a line in the same change.');
  }
  return save(ctx, folder, REL, formatRecord(rel.header, body), {
    ...fields,
    prev_sha256: cur.text ? hash(cur.text) : null,
    change: {
      heading,
      added_sha256: added && hash(added),
      removed_sha256: removed && hash(removed),
    },
  });
}

export const relationship = (args, ctx, folder, lines) => {
  notTainted(ctx, lines);
  if (!HEADINGS.includes(args.heading)) {
    throw new Plain('heading is Length, Structure, Humour or Timing: ' +
      'how long Wink\'s replies are, how they are laid out, how funny, and when they come. ' +
      'Nothing else about Wink changes here.');
  }
  const add = args.add === undefined ? null : oneLine(args.add, 'add').replace(/^- /, '');
  const remove = args.remove === undefined ? null : oneLine(args.remove, 'remove');
  const basis = ids(args.basis);
  if (!add && !remove) throw new Plain('A change adds one line, removes one, or both.');
  if (!basis.length) {
    throw new Plain(`basis names what the change rests on, as a list: ${HIS}.`);
  }
  onlyHis(ctx, folder, lines, basis, 'a basis');
  if (add && STEERS.test(add)) {
    throw new Plain('The relationship file holds form only (length, structure, humour, timing). ' +
      'A line about agreeing, evidence, challenge, objections, premises, praise or flattery ' +
      'is about substance, which never adapts.');
  }
  const cur = current(folder, lines);
  const rel = parse(cur.text);
  const list = rel.parts[args.heading];
  if (cur.outside) {
    throw new Plain('you/relationship.md was changed outside Wink, so Wink will not build on it. ' +
      'The person can see it on the board\'s /you page and put back a change there.');
  }
  let at = -1;
  if (remove) at = list.indexOf(remove.startsWith('- ') ? remove : `- ${remove}`);
  if (remove && at < 0) {
    throw new Plain(`That line is not under ${args.heading}; ` +
      'remove names a line now in the file, exactly as it stands.');
  }
  // A line the person put back returns only on something he said after the put-back.
  const reverts = add
    ? lines.filter((l) => l.kind === 'record.written' && l.body?.path === REL && l.body.reverts)
    : [];
  for (const r of reverts) {
    const gone = lineOf(folder, r.body.prev_sha256, r.body.change?.removed_sha256);
    const since = basis.some((id) => saidLine(ctx, folder, lines, id) && id > r.id);
    if (gone && bare(gone) === add && !since) {
      throw new Plain('The person put that line back on the board; ' +
        'it returns only on something they said after that.');
    }
  }
  const removed = remove ? list.splice(at, 1)[0] : null;
  const how = basis.length === 1 && saidLine(ctx, folder, lines, basis[0]) ? 'said' : 'from';
  const added = add && `- ${add} (${how} ${basis.join(', ')})`;
  if (added) list.push(added);
  const r = write(ctx, folder, cur, rel, args.heading, removed, added, { basis });
  return { id: r.id, stamp: r.stamp, removed, added };
};

// The board's "Put back": the inverse of one change, on Wink's own newest version. A file changed
// outside Wink is replaced, its bytes kept first, because this is the person's own act.
export const putBack = (change, ctx, folder, lines) => {
  const c = lines.find((l) => (
    l.id === change && l.kind === 'record.written' && l.body?.path === REL && l.body.change
  ));
  if (!c) throw new Plain('That is not a change to the relationship file.');
  const cur = current(folder, lines);
  const rel = parse(cur.text);
  const { heading, added_sha256, removed_sha256 } = c.body.change;
  const list = rel.parts[heading];
  const at = added_sha256 ? list.findIndex((l) => hash(l) === added_sha256) : -1;
  if (added_sha256 && at < 0) {
    throw new Plain('The line that change added is gone already, so there is nothing to put back.');
  }
  if (cur.outside) ctx.keep(Buffer.from(cur.disk, 'utf8'));
  const removed = added_sha256 ? list.splice(at, 1)[0] : null;
  const before = parse(kept(folder, c.body.prev_sha256)).parts[heading];
  const added = removed_sha256
    ? before.find((l) => hash(l) === removed_sha256 && !list.includes(l)) ?? null
    : null;
  if (added) list.splice(Math.min(before.indexOf(added), list.length), 0, added);
  return write(ctx, folder, cur, rel, heading, removed, added, {
    source: 'user',
    by: 'board',
    reverts: c.id,
    basis: [],
  }).line;
};

// ---------- preferences and choices ----------

export const preference = (args, ctx, folder, lines) => {
  notTainted(ctx, lines);
  const dir = place(folder, args.project);
  if (args.guess !== undefined) {
    const guess = oneLine(args.guess, 'guess');
    const from = [...new Set(ids(args.from))];
    if (from.length < 2) {
      throw new Plain('A guess rests on at least two of the person\'s choices or lines; ' +
        `name them in from, each as ${HIS}.`);
    }
    onlyHis(ctx, folder, lines, from, 'what a guess comes from');
    const h = header('preference', { from: from.join(', ') });
    return save(ctx, folder, `${dir}/${h.get('id')}.md`, formatRecord(h, guess), { from });
  }
  // Stated: the person's words byte for byte from a said line, as a spark is copied.
  const id = args.said ?? ctx.lastSaid ?? ctx.newestWords(lines)?.id;
  const said = saidLine(ctx, folder, lines, id);
  const bytes = said && read(join(folder, said.body.file));
  if (!bytes || hash(bytes) !== said.body.text_sha256) {
    throw new Plain('A stated preference copies the person\'s own words, still as they were ' +
      `kept: ${TYPED}.`);
  }
  const words = args.words ?? bytes;
  const h = header('preference', {}, 'user');
  if (typeof words !== 'string' || !words || !bytes.includes(words)) {
    throw new Plain('words must be an exact part of what the person said; ' +
      'leave it out to keep the whole message.');
  }
  return save(ctx, folder, `${dir}/${h.get('id')}.md`, formatRecord(h, words), {
    source: 'user',
    said: id,
  });
};

// One option as shown: a file in the folder (its bytes kept), or up to 300 characters of text.
function shown(ctx, folder, v, name) {
  const isFile = typeof v === 'string' &&
    /^[\w-]+(\/[\w.-]+)+$/.test(v) &&
    !v.split('/').includes('..') &&
    existsSync(join(folder, v));
  const file = isFile ? join(folder, v) : null;
  if (!file && (
    typeof v !== 'string' || !v.trim() || [...v].length > 300 || /^## /m.test(v)
  )) {
    throw new Plain(`${name} is one of the two options shown: up to 300 characters, ` +
      'with no line starting "## ", or a file in the folder.');
  }
  return `${v}\n(sha256 ${ctx.keep(file ? readFileSync(file) : Buffer.from(v, 'utf8'))})`;
}

export const choice = (args, ctx, folder, lines) => {
  notTainted(ctx, lines);
  const about = oneLine(args.about, 'about');
  const dir = place(folder, args.project);
  const id = args.said ?? ctx.lastSaid ?? ctx.newestWords(lines)?.id;
  if (!['a', 'b', 'neither'].includes(args.chosen)) throw new Plain('chosen is a, b or neither.');
  if (!saidLine(ctx, folder, lines, id)) {
    throw new Plain(`A choice cites the person's words where they chose: ${TYPED}.`);
  }
  const h = header('choice', { chosen: args.chosen, said: id });
  const body = `\n## About\n${about}\n\n## A\n${shown(ctx, folder, args.a, 'a')}\n\n` +
    `## B\n${shown(ctx, folder, args.b, 'b')}\n`;
  return save(ctx, folder, `${dir}/choices/${h.get('id')}.md`, formatRecord(h, body), { said: id });
};

// The person's standing records of one type, each as its newest version on disk; one whose bytes
// no longer match what Wink wrote is marked outside: listed on /you as changed outside Wink, never
// loaded or used.
function records(folder, lines, type) {
  const closed = closes(lines);
  const out = new Map();
  for (const l of lines) {
    if (l.kind === 'record.written' && l.body?.type === type && !closed.has(l.ref)) {
      out.set(l.ref, l);
    }
  }
  return [...out.values()]
    .map((l) => ({
      id: l.ref,
      path: l.body.path,
      text: read(join(folder, l.body.path)),
      sha: l.body.file_sha256,
    }))
    .filter((r) => r.text !== null)
    .map((r) => (hash(r.text) === r.sha
      ? { ...r, ...parseRecord(r.text) }
      : { ...r, outside: true }));
}

export const keepGuess = (guess, text, ctx, folder, lines) => {
  const g = records(folder, lines, 'preference').find((r) => (
    r.id === guess && !r.outside && r.header.has('from')
  ));
  const h = header('preference', {}, 'user');
  if (!g) throw new Plain('That guess is not standing any more, so there is nothing to keep.');
  const words = oneLine(text, 'Your words', 300);
  const path = `${dirname(g.path)}/${h.get('id')}.md`;
  const close = {
    claim: guess,
    as: 'ended',
    why: 'Kept on the board, in your own words.',
    replaced_by: h.get('id'),
  };
  // Two acts, so the close is first tried on a pretend line for the new record: a refusal writes
  // nothing.
  const pretend = {
    id: newId(),
    at: now(),
    kind: 'record.written',
    source: 'user',
    stamp: 'said',
    ref: h.get('id'),
    body: { path, type: 'preference', by: 'board' },
  };
  closeClaim(close, {
    session: ctx.session,
    keep: () => null,
    log: (l) => ({ ...l, id: newId(), at: now() }),
  }, folder, [...lines, pretend], 'user');
  const made = save(ctx, folder, path, formatRecord(h, words), { source: 'user', by: 'board' });
  closeClaim(close, ctx, folder, readAll(folder), 'user');
  return made;
};

// ---------- what the person sees, and what loads ----------

export const youView = (folder, lines) => {
  const cur = current(folder, lines);
  const rel = parse(cur.text);
  const all = [...records(folder, lines, 'choice'), ...records(folder, lines, 'preference')];
  const choices = all.filter((r) => !r.outside && r.header.get('type') === 'choice');
  const prefs = all.filter((r) => !r.outside && r.header.get('type') === 'preference');
  // A line of a kept version, as the person reads it, or a word that it is no longer kept.
  const lineWas = (version, sha) => bare(lineOf(folder, version, sha) ?? '(no longer kept)');
  const changes = lines
    .filter((l) => l.kind === 'record.written' && l.body?.path === REL && l.body.change)
    .reverse()
    .map(({ id, at, body: b }) => {
      const text = [
        b.change.removed_sha256 && `Took out: ${lineWas(b.prev_sha256, b.change.removed_sha256)}`,
        b.change.added_sha256 && `Added: ${lineWas(b.file_sha256, b.change.added_sha256)}`,
      ].filter(Boolean).join(' / ') || 'No line changed';
      const by = b.reverts
        ? `you put back an earlier change (${b.reverts})`
        : `by Wink, resting on ${(b.basis ?? []).join(', ')}`;
      return { text, meta: `${b.change.heading}; ${day(at)}; ${by}`, offers: { putBack: id } };
    });
  const said = (id) => {
    const l = saidById(lines, id);
    return (l && read(join(folder, l.body.file))?.trim()) ?? '(deleted)';
  };
  const choiceItem = (c) => {
    const chosen = c.header.get('chosen') === 'neither'
      ? 'neither'
      : c.header.get('chosen').toUpperCase();
    return {
      text: `About ${section(c.body, 'About')}: you chose ${chosen}`,
      sub: ['A', 'B'].map((k) => ({
        text: `${k}: ${section(c.body, k).replace(/\n\(sha256 [0-9a-f]+\)$/, '')}`,
      })),
    };
  };
  const guesses = prefs.filter((p) => p.header.has('from')).map((g) => ({
    text: g.body.trim(),
    meta: 'a guess, never loaded until you keep it',
    offers: { keep: g.id, close: g.id, as: 'wrong', label: 'Wrong' },
    sub: g.header.get('from').split(', ').map((id) => {
      const c = choices.find((x) => x.id === id);
      return c ? choiceItem(c) : { text: `You said “${said(id)}” (${id})` };
    }),
  }));
  return {
    title: 'How Wink works with you',
    sections: [
      {
        heading: 'The relationship file as it stands',
        items: cur.outside
          ? [{
            text: 'It changed outside Wink after Wink last wrote it, ' +
              'so Wink does not load it and will not change it. ' +
              'Putting back a change below replaces it with what Wink last wrote; ' +
              'the changed copy is kept.',
          }]
          : HEADINGS.map((k) => ({
            text: `${k}: ${rel.parts[k].map(bare).join(' / ') || 'nothing yet'}`,
          })),
      },
      { heading: 'Changes, newest first', items: changes },
      {
        heading: 'What Wink guesses about you',
        gloss: 'A guess is never loaded and never used until you keep it in your own words. ' +
          'Beside each, the choices it came from.',
        items: guesses,
      },
      {
        heading: 'What you said you prefer',
        items: prefs.filter((p) => !p.header.has('from')).map((p) => ({
          text: p.body,
          meta: p.path,
          offers: { close: p.id, as: 'ended', label: 'This stopped holding' },
        })),
      },
      {
        heading: 'Choices you made between two options',
        items: choices.map((c) => ({
          ...choiceItem(c),
          offers: { close: c.id, as: 'wrong', label: 'Not what I chose' },
        })),
      },
      ...(all.some((r) => r.outside)
        ? [{
          heading: 'Changed outside Wink, so not loaded',
          items: all.filter((r) => r.outside).map((r) => ({
            text: `${r.path} was changed outside Wink after Wink last wrote it, ` +
              'so Wink does not load it or use it.',
          })),
        }]
        : []),
    ],
    gloss: `The relationship file (${REL}) says how long Wink's replies are, ` +
      'how they are laid out, how funny, and when they come. ' +
      'It shapes form only: whether Wink disagrees with you, ' +
      'and how much evidence it asks for, stay the same for everyone. ' +
      'Wink changes it one line at a time, in the open, and you can put any change back.',
  };
};

// Loaded only when the setting is on: the fixed line, the relationship file as Wink wrote it, then
// each standing stated preference, global then the project's, in full to 2,000 characters, then
// pointers.
export const profileBlock = (folder, lines, project) => {
  const cur = current(folder, lines);
  const stated = records(folder, lines, 'preference')
    .filter((p) => !p.outside && !p.header.has('from'));
  const pieces = [
    ...(cur.text && !cur.outside
      ? [{ path: REL, text: cur.text, body: parseRecord(cur.text).body.trim() }]
      : []),
    ...['you', project && `projects/${project}/you`]
      .flatMap((dir) => stated.filter((p) => dirname(p.path) === dir)),
  ];
  let text = FORM_ONLY;
  const loaded = [];
  const pointers = [];
  for (const p of pieces) {
    const fits = [...`${text}\n\n${p.body}`].length <= 2000;
    if (fits) text = `${text}\n\n${p.body}`;
    (fits ? loaded : pointers).push({
      path: p.path,
      chars: [...p.body].length,
      ...(fits ? { sha256: hash(p.text) } : {}),
    });
  }
  return { text, pieces: loaded, pointers };
};
