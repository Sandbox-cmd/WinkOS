// Wink's records (stage 1 contract, sections 3 and 4): `op: new` for a spark, branch, decision,
// project and handover, each written from kit/templates/, its bytes kept through ctx.keep and its
// stamp logged through ctx.log; the spark copied from the person's words; premise checks; and
// seedFolder, which `wink init` calls. Attempts and the `won` rule are seal.mjs's.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { newId, now } from '../gate/lib/ids.mjs';
import { sha256hex } from '../gate/lib/canonical.mjs';
import { FORMAT, formatRecord, parseRecord } from '../gate/lib/folder.mjs';
import { Plain, expandHome } from '../gate/lib/paths.mjs';
import { NOT_HIS, newestSaid, personsJudge, unclearedTainted } from '../gate/lib/log.mjs';
import { makeWorkspace } from '../bench/bench.mjs';
import { ASSUMED, awaitPerson, questionOf, waitsFor } from './waiting.mjs';
import { openFor } from './thinking.mjs';

const TEMPLATES = new URL('../kit/templates/', import.meta.url);
export const ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

export function need(args, keys, what) {
  const missing = keys.filter((k) => args[k] === undefined
    || args[k] === ''
    || (Array.isArray(args[k]) && !args[k].length));
  if (missing.length) throw new Plain(`${what} needs ${missing.join(', ')}.`);
}

// The five keys, then the type's own; an `id` given in extra keeps its place.
export const header = (type, extra = {}, source = 'model') =>
  new Map(Object.entries({ id: newId(), type, format: FORMAT, created: now(), source, ...extra }));

// A template's body, each {mark} filled in one pass, so filled-in text is never read as a mark.
export const fill = (type, values = {}) =>
  '\n' + readFileSync(new URL(`${type}.md`, TEMPLATES), 'utf8')
    .replace(/\{(\w+)\}/g, (m, k) => values[k] ?? m);

// Puts text under one `## ` heading of a body, in place of what is there, or after it.
export function put(body, heading, text, append = false) {
  const lines = body.split('\n');
  const at = lines.indexOf(`## ${heading}`);
  const next = lines.findIndex((l, i) => i > at && l.startsWith('## '));
  const end = next < 0 ? lines.length : next;
  const block = [
    append ? lines.slice(at + 1, end).join('\n').trim() : '',
    text,
  ].filter(Boolean).join('\n');
  return [...lines.slice(0, at + 1), block, '', ...lines.slice(end)].join('\n');
}

export const fileSha = (folder, path) =>
  (existsSync(join(folder, path)) ? sha256hex(readFileSync(join(folder, path))) : null);

// The record.written lines wink_record logged about one record, oldest first: the only ones that
// count.
export const byTool = (lines, ref) => lines.filter((l) =>
  l.kind === 'record.written' && l.ref === ref && l.body.by === 'wink_record');

// Writes a record, keeps its bytes and logs record.written by wink_record: a spark from the
// person (stamp said), anything else from the model (guessed), unless `as` gives the line's source
// and stamp (stage 6: a record that cites the person's line is stamped said, a source read).
// Returns the answer every op gives.
export function save(ctx, folder, path, text, fields = {}, as = {}) {
  mkdirSync(dirname(join(folder, path)), { recursive: true });
  writeFileSync(join(folder, path), text);
  const h = parseRecord(text).header;
  const spark = h.get('type') === 'spark';
  const line = ctx.log({
    source: as.source ?? (spark ? 'user' : 'model'),
    stamp: as.stamp ?? (spark ? 'said' : 'guessed'),
    kind: 'record.written',
    ref: h.get('id'),
    body: {
      path,
      file_sha256: ctx.keep(Buffer.from(text, 'utf8')),
      type: h.get('type'),
      by: 'wink_record',
      ...fields,
    },
  });
  // this gate process, so a later check can tell it closed the attempt itself
  ctx.recordWriter = line.writer;
  return {
    id: h.get('id'),
    path,
    type: h.get('type'),
    stamp: line.stamp,
    file_sha256: line.body.file_sha256,
  };
}

export function ideaPath(folder, idea) {
  for (const p of ID.test(idea) ? readdirSync(join(folder, 'projects')) : []) {
    if (existsSync(join(folder, 'projects', p, 'ideas', idea))) {
      return `projects/${p}/ideas/${idea}`;
    }
  }
  throw new Plain(
    `There is no idea ${idea} in this folder; wink_status with ideas lists them, and op new, ` +
    'type spark makes one.',
  );
}

// The newest of the person's words: this gate's lastSaid, or under `wink call` the log's newest
// said line the gate has not struck.
export const personsNewest = (ctx, lines) => ctx.lastSaid ??
  newestSaid(ctx.folder().dir, ctx.state, lines)?.id;

// A said line by its ID. One that does not count as the person's words by the log's one test (S2
// §5, §19: struck, unvouched, or its words changed) holds nothing up as theirs: a spark, a choice
// by the person, or a premise; its refusal says why.
export function saidLine(ctx, folder, lines, id) {
  const line = lines.find((l) => l.kind === 'said' && l.id === id);
  const why = line && personsJudge(folder, ctx.state, lines)(line);
  if (why) throw new Plain(NOT_HIS[why]);
  return line;
}

export function projectName(name) {
  if (/^[a-z0-9][a-z0-9-]*$/.test(name)) return name;
  throw new Plain(
    'Name a project in lower-case letters, digits and hyphens, such as the-circle-back.',
  );
}

// The project a record goes in: the one named, or main; it must already exist.
export function projectOf(folder, given) {
  const project = projectName(given ?? 'main');
  if (!existsSync(join(folder, 'projects', project, 'PROJECT.md'))) {
    throw new Plain(
      `There is no project ${project}; make it with op new, type project, or leave project out ` +
      'to use main.',
    );
  }
  return project;
}

// A spark is the person's words, byte for byte, from a said line (the newest unless one is named),
// or the exact part of them given as words. One call makes the idea with its brief and state page.
function spark(args, ctx, folder, lines) {
  need(args, ['name'], 'op new, type spark');
  const name = args.name.trim();
  const project = projectName(args.project ?? 'main');
  if (name.split(/\s+/).length > 6) {
    throw new Plain('An idea\'s name is six words at most; give a shorter one.');
  }
  projectOf(folder, project);
  const { saidId, words } = personsWords(args, ctx, folder, lines);
  const idea = newId();
  const dir = `projects/${project}/ideas/${idea}`;
  const made = save(
    ctx,
    folder,
    `${dir}/spark.md`,
    formatRecord(header('spark', {}, 'user'), words),
    { said: saidId },
  );
  const brief = save(
    ctx,
    folder,
    `${dir}/brief.md`,
    formatRecord(header('brief'), fill('brief', { name })),
  );
  const state = save(
    ctx,
    folder,
    `${dir}/state.md`,
    formatRecord(header('state'), fill('state', { name })),
  );
  // the owner's answers 18 and 23: a new idea is thought through first (thinking.mjs)
  const thinking = openFor(ctx, folder, lines, { dir, name, said: saidId });
  const first = thinking ? { thinking, think_first: THINK_FIRST } : {};
  return { ...made, idea, said: saidId, brief: brief.path, state: state.path, ...first };
}

// What a spark's answer tells the model when its thinking opened.
const THINK_FIRST = 'Think this idea through with the person before anything is made: keep your ' +
  'thinking with wink_record, op think, show it to them in a few short lines, and stop. Nothing ' +
  'is made for it until they type go; then call wink_record with op go and the idea.';

// The person's words from a said line (the newest unless one is named), checked against the bytes
// the gate kept, or the exact part of them given as words: a spark's and an errand's.
export function personsWords(args, ctx, folder, lines) {
  const saidId = args.said ?? personsNewest(ctx, lines);
  if (!saidId) {
    throw new Plain(
      'Wink has no words from the person in this session yet; ask them to say the idea again.',
    );
  }
  const said = saidLine(ctx, folder, lines, saidId);
  if (!said) {
    throw new Plain(
      `There is no said line ${saidId} in the log; leave said out to copy the person's newest ` +
      'words.',
    );
  }
  const bytes = existsSync(join(folder, said.body.file))
    ? readFileSync(join(folder, said.body.file))
    : null;
  if (!bytes || sha256hex(bytes) !== said.body.text_sha256) {
    throw new Plain(
      `The person's words for said line ${saidId} were changed or removed after the gate kept ` +
      'them, so Wink will not copy them; ask the person to say the idea again.',
    );
  }
  const words = args.words ?? bytes.toString('utf8');
  if (!words || !bytes.toString('utf8').includes(words)) {
    throw new Plain(
      'words must be an exact part of what the person said, copied character for character; ' +
      'leave it out to keep the whole message.',
    );
  }
  return { saidId, words };
}

// A branch: the bench makes its work folder and first snapshot, then its record says where it came
// from.
function branch(args, ctx, folder) {
  need(args, ['idea', 'angle'], 'op new, type branch');
  const dir = ideaPath(folder, args.idea);
  if (args.from && args.copy_of) {
    throw new Plain(
      'Give from or copy_of, not both: a branch starts from a snapshot, empty, or from a copy ' +
      'of a folder.',
    );
  }
  if (typeof (args.from ?? '') !== 'string') {
    throw new Plain('A branch starts from one snapshot ID, or from empty; give from as one word.');
  }
  if (args.include && !args.copy_of) {
    throw new Plain(
      'include names parts of the folder given as copy_of; give copy_of too, or leave include ' +
      'out.',
    );
  }
  const from = args.copy_of ? undefined : (args.from ?? 'empty');
  const id = newId();
  const ws = makeWorkspace(ctx, {
    ideaDir: join(folder, dir),
    branch: id,
    from,
    copy_of: args.copy_of,
    include: args.include,
  });
  let copied;
  if (!args.copy_of) {
    copied = [from === 'empty' ? '- Started empty.' : `- Forked from snapshot ${from}.`];
  } else {
    copied = [
      `- ${expandHome(args.copy_of)}${args.include ? `, only: ${args.include.join(', ')}` : ''}`,
      ...(ws.left_behind ?? [])
        .map((x) => `- Left behind: ${typeof x === 'string' ? x : JSON.stringify(x)}`),
    ];
  }
  // A copy's `from` is its import snapshot: where its work began, as a snapshot ID (section 3).
  const text = formatRecord(
    header('branch', { id, from: from ?? ws.snapshot }),
    fill('branch', { angle: args.angle, copied: copied.join('\n') }),
  );
  return {
    ...save(ctx, folder, `${dir}/branches/${id}/branch.md`, text),
    branch: id,
    snapshot: ws.snapshot,
    tree: ws.tree,
    left_behind: ws.left_behind ?? [],
  };
}

// The type of the record an ID names: said for a said line, else the type wink_record made it as.
function typeOf(lines, id) {
  if (lines.some((l) => l.kind === 'said' && l.id === id)) return 'said';
  return byTool(lines, id)[0]?.body.type ?? null;
}

// A premise written the natural way, a word naming its type and then its ID ("attempt 01…",
// "Decision: 01…"), is that ID when the ID names a record of that type (found on the owner's first
// sitting, 11 December 2026: refused with no hint, the decision rested on "Assumed:" alone).
const TYPED =
  /^(attempt|test|decision|spark|said line|said|line)\s*:?\s+([0-9A-HJKMNP-TV-Z]{26})\.?$/i;
const WORD = { attempt: 'attempt', test: 'attempt', decision: 'decision', spark: 'spark',
  'said line': 'said', said: 'said', line: 'said' };
function bare(lines, p) {
  const m = TYPED.exec(String(p).trim());
  return m && WORD[m[1].toLowerCase()] === typeOf(lines, m[2]) ? m[2] : p;
}

// One right premise from the call's own IDs, for a refusal to show: the first ID any of its
// premises or its said holds that names a said line, spark, attempt or decision here, else the
// idea's spark.
function example(lines, dir, args) {
  const given = [...(args.premises ?? []), args.said ?? ''].join(' ');
  const ids = given.match(/[0-9A-HJKMNP-TV-Z]{26}/g) ?? [];
  const kinds = ['said', 'spark', 'attempt', 'decision'];
  const id = ids.find((x) => kinds.includes(typeOf(lines, x)));
  if (id) return `"${id}", the ${typeOf(lines, id) === 'said' ? 'said line' : typeOf(lines, id)}`;
  const spark = lines.find((l) => l.kind === 'record.written' && l.body.by === 'wink_record' &&
    l.body.path === `${dir}/spark.md`);
  return spark ? `"${spark.ref}", this idea's spark` : '"01M9H1N1BMWQJEP8WGPFQPN1Q6"';
}

// A premise is a sentence beginning "Assumed:", or the ID of a said line, a spark, an attempt, or
// a decision that counts: one whose bytes still match a record.written line by wink_record.
function checkPremise(ctx, folder, lines, dir, p, args = {}) {
  if (ASSUMED.test(p) || saidLine(ctx, folder, lines, p)) return;
  // Written in a session that read outside content, and not cleared by the person since
  // (stage 2 §9), judged by the gate's one rule.
  const marked = unclearedTainted(lines);
  if (lines.some((l) => l.kind === 'record.written' && l.ref === p && marked.has(l.body?.path))) {
    throw new Plain(
      `The record ${p} was written in a session that read outside content, and the person has ` +
      'not yet read and cleared it on the board ("I have read it"), so it cannot be a premise.',
    );
  }
  const made = byTool(lines, p);
  const type = made[0]?.body.type;
  if (
    type === 'spark' ||
    type === 'attempt' ||
    (type === 'decision' && made.some((l) => fileSha(folder, l.body.path) === l.body.file_sha256))
  ) return;
  if (type === 'decision') {
    throw new Plain(
      `The decision ${p} was changed after wink_record made it, so it does not count as a ` +
      'premise; record a new decision that names it instead.',
    );
  }
  if (ID.test(p) && existsSync(join(folder, dir, 'decisions', `${p}.md`))) {
    throw new Plain(
      `The decision file ${p} was not made through wink_record, so it does not count as a ` +
      'premise; make the decision with wink_record and name that one.',
    );
  }
  throw new Plain(
    `The premise ${p} is neither the ID of a said line, spark, attempt or decision in this ` +
    'folder nor a sentence beginning "Assumed:". Name a record by its bare ID alone, with no ' +
    `word before it, such as ${example(lines, dir, args)}; or write a sentence beginning ` +
    '"Assumed:".',
  );
}

// A decision rests on premises, or is marked taste when no fact could change it.
function decision(args, ctx, folder, lines) {
  need(args, ['idea', 'options', 'chosen', 'chosen_by'], 'op new, type decision');
  const dir = ideaPath(folder, args.idea);
  const premises = (args.premises ?? []).map((p) => bare(lines, p));
  const taste = args.taste === true;
  if (!args.options.includes(args.chosen)) {
    throw new Plain('chosen must be one of the options, word for word.');
  }
  if (taste ? premises.length : !premises.length) {
    throw new Plain(
      'A decision needs premises (IDs of attempts, decisions, sparks or said lines, or ' +
      'sentences beginning "Assumed:"), or taste: true when no fact could change it; not both.',
    );
  }
  for (const p of premises) checkPremise(ctx, folder, lines, dir, p, args);
  // The person chose in a said line: the one named, or their newest words.
  const person = args.chosen_by === 'person';
  let said = person ? args.said ?? personsNewest(ctx, lines) : undefined;
  if (person && !said) {
    throw new Plain(
      'chosen_by person needs the person\'s words, and Wink has none from them yet; ask them ' +
      'to choose, or record it as chosen by Wink.',
    );
  }
  if (person && !saidLine(ctx, folder, lines, said)) {
    throw new Plain(
      `There is no said line ${said} in the log; give said as the ID of the line where the ` +
      'person chose, or leave it out to use their newest words.',
    );
  }
  // The owner's answer 16: with an objection or an "Assumed:" premise, it waits for the person's
  // next line, and is recorded only once that line has come (waiting.mjs).
  const why = waitsFor(args, premises);
  const settled = why ? awaitPerson(ctx, folder, lines, { dir, args, premises, said, why }) : {};
  if (settled.answer) return settled.answer;
  if (settled.basis && person) said = args.said ?? settled.said;
  // Each "Assumed:" sentence gets an ID of its own (S3 §3), so it can be closed like any claim: the
  // header lists it where stage 1 wrote `assumed`, and the Premises line ends with it.
  const ids = premises.map((p) => (ASSUMED.test(p) ? newId() : p));
  const wake = shelving(args, ctx);
  const h = header('decision', { premises: taste ? 'taste' : ids.join(', '), ...wake });
  const answered = settled.basis
    ? `; recorded after the person answered what Wink raised (said ${settled.basis})`
    : '';
  const body = fill('decision', {
    options: args.options.map((o) => `- ${o}`).join('\n'),
    chosen: `${args.chosen}, by ${person ? `the person (said ${said})` : 'Wink'}${answered}.`,
    premises: taste
      ? 'taste'
      : premises.map((p, i) => `- ${p}${ids[i] === p ? '' : ` (${ids[i]})`}`).join('\n'),
    objection: args.objection ?? '',
    comes_back_if: args.comes_back_if ?? '',
  });
  // An "Assumed:" sentence enters the log only as its hash and its ID (stage 3 ruling 9): a log
  // line is never removed, so its words stay in the decision file alone, where a delete can reach
  // them.
  const logged = premises.map((p, i) => (ASSUMED.test(p)
    ? { assumed: sha256hex(Buffer.from(p, 'utf8')), id: ids[i] }
    : p));
  return save(
    ctx,
    folder,
    `${dir}/decisions/${h.get('id')}.md`,
    formatRecord(h, body),
    {
      premises: logged,
      taste,
      won: args.won ?? null,
      // the question it answers, which settles a proposal still open on it, and for a decision that
      // waited, the proposal and the person's line it rests on (the owner's answer 16)
      question_sha256: questionOf(dir, args.options),
      ...(settled.basis ? { proposal: settled.proposal, basis: settled.basis } : {}),
      // a shelving decision's bounds, read from the log when it wakes (S6 §5), and the line the
      // person chose it in: outside text wakes it only when that line counts as his (rulings
      // after the real host)
      ...(wake.shelve ? { ...wake, shelve: true, said: person ? said : null } : {}),
    },
  );
}

// The bounds a shelving decision always carries (S6 §5, and the rulings: where the person gave
// none, the defaults are written into the record): how long it may wake, how many times, and the
// days between. The defaults are the settings' wake_until_days, wake_limit and
// wake_cooldown_days when the gate hands them, else 90 days, 2 and 14.
const WAKE = { wake_until_days: 90, wake_limit: 2, wake_cooldown_days: 14 };
function shelving(args, ctx) {
  const bounds = ['wake_until', 'wake_limit', 'wake_cooldown_days'];
  if (args.shelve !== true) {
    if (bounds.some((k) => args[k] !== undefined)) {
      throw new Plain('wake_until, wake_limit and wake_cooldown_days bound a shelved idea; ' +
        'give them with shelve: true, or leave them out.');
    }
    return {};
  }
  const set = typeof ctx.settings === 'function' ? ctx.settings() : {};
  const given = (k) => {
    const n = Number(set[k]);
    return set[k] !== undefined && Number.isSafeInteger(n) && n >= 0 ? n : WAKE[k];
  };
  const days = given('wake_until_days');
  for (const k of ['wake_limit', 'wake_cooldown_days']) {
    if (args[k] !== undefined && args[k] < 0) throw new Plain(`${k} is a whole number, 0 or more.`);
  }
  return {
    shelve: 'true',
    wake_until: args.wake_until ?? now(new Date(Date.now() + days * 86_400_000)),
    wake_limit: String(args.wake_limit ?? given('wake_limit')),
    wake_cooldown_days: String(args.wake_cooldown_days ?? given('wake_cooldown_days')),
  };
}

function project(args, ctx, folder) {
  const name = projectName(args.name ?? '');
  if (existsSync(join(folder, 'projects', name))) {
    throw new Plain(`The project ${name} already exists.`);
  }
  return save(
    ctx,
    folder,
    `projects/${name}/PROJECT.md`,
    formatRecord(header('project'), fill('project', { name })),
  );
}

function handover(args, ctx, folder) {
  const h = header('handover');
  return save(ctx, folder, `handovers/${h.get('id')}.md`, formatRecord(h, fill('handover')));
}

export const NEW = { spark, branch, decision, project, handover };

// A new folder's first project, projects/main/PROJECT.md, made by the gate (source gate); the model
// fills its body.
export function seedFolder(folder) {
  mkdirSync(join(folder, 'projects', 'main'), { recursive: true });
  writeFileSync(
    join(folder, 'projects', 'main', 'PROJECT.md'),
    formatRecord(header('project', {}, 'gate'), fill('project', { name: 'main' })),
  );
}
