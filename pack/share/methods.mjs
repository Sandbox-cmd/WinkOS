// pack/share/methods.mjs: learned methods (S7 §6): the record, its scope, widening on outcomes or
// adoption, the dial's order, and stale. Built by S7.5.
//
// Exports (fixed here; a later piece replaces the bodies, never the names or arguments):
//   newMethod(args, ctx) -> { id, path }
//       wink_record op: new, type: method, with `idea`, `name`, `when` and `steps`; and op:
//       revise, with `method` and a new `when` or `steps`: a new version of the same file.
//   widen(args, ctx) -> { id, path, scope }
//       wink_record op: widen, with `method` and `to`: only a proposal, once its tests support
//       it; the person widens on the board (S2 §19).
//   learnedPointers({ folder, idea, lines, now }) -> [{ name, when, path, scope, stale }]
//       The learned methods whose scope covers the idea, idea scope first, then most recently
//       used, stale ones last and archived ones left out; the gate puts the packs' pointers with
//       them and applies the dial, methods_per_run.
//   methodsChanged(folder, lines) -> [{ id, path }]
//       Each method whose file no longer matches its last logged hash, for the check-up.
//
// What a learned method is before the person widens it: the model's own text, stamped guessed,
// kept in methods/<id>.md in the fixed form (S7 §7), offered as a pointer (its name and first
// When to use line) only to runs of the one idea it came from. It is advice the model wrote for
// itself: no code reads it to decide anything, it carries no grant, setting or limit, and every
// act a run takes after reading it still meets the gate. The model may revise it, export it, and
// propose widening it once its tests support it; it spreads only by the person's act, his press
// on the board, and a tainted one not even then until he clears
// it on the board.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { formatRecord, parseRecord } from '../gate/lib/folder.mjs';
import { newId, now as stamp } from '../gate/lib/ids.mjs';
import { writeAtomic } from '../gate/lib/anchor.mjs';
import { readAll, unclearedTainted } from '../gate/lib/log.mjs';
import { sha256hex } from '../gate/lib/canonical.mjs';
import { Plain } from '../gate/lib/paths.mjs';
import { runReads } from '../gate/lib/packs.mjs';
import { formFaults } from './exchange.mjs';

export const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const DAY = 86_400_000;
const STALE_DAYS = 60;
const ARCHIVED_DAYS = 120;
const FIRST_OUTCOMES = 'None yet: learned in one idea, and not yet tested.';
const POINTER_MAX = 200;
const methodPath = (id) => `methods/${id}.md`;

// A text the tool writes under one heading: not empty, and opening no heading of its own.
function part(v, what) {
  if (typeof v !== 'string' || !v.trim()) throw new Plain(`${what} must be text, not empty.`);
  if (/^#/m.test(v)) throw new Plain(`No line of ${what} may start with #, which opens a heading.`);
  return v.trim();
}

const body = (when, steps, outcomes) =>
  ['', '## When to use', when, '', '## Steps', steps, '', '## Outcomes', outcomes, ''].join('\n');

// The text under one `## ` heading of a body, or ''.
export function section(text, heading) {
  const lines = text.split('\n');
  const at = lines.findIndex((l) => l === `## ${heading}`);
  if (at < 0) return '';
  const end = lines.findIndex((l, i) => i > at && l.startsWith('## '));
  return lines.slice(at + 1, end < 0 ? undefined : end).join('\n').trim();
}

// The project an idea lives in, from the record lines wink_record logged in its folder.
export function projectOf(lines, idea) {
  for (const l of lines) {
    if (l.kind !== 'record.written' || l.body?.by !== 'wink_record') continue;
    const m = /^projects\/([a-z0-9][a-z0-9-]*)\/ideas\/([0-9A-HJKMNP-TV-Z]{26})\//
      .exec(l.body?.path ?? '');
    if (m?.[2] === idea) return m[1];
  }
  return null;
}

// Every record.written line for one method, oldest first, and the file's present text when it
// still matches the newest; null when it changed outside Wink or is gone.
export function methodNow(folder, lines, id) {
  const made = lines.filter((l) => l.kind === 'record.written' && l.ref === id &&
    l.body?.path === methodPath(id));
  if (!made.length) return { made, text: null };
  try {
    const bytes = readFileSync(join(folder, methodPath(id)));
    const same = sha256hex(bytes) === made.at(-1).body.file_sha256;
    return { made, text: same ? bytes.toString('utf8') : null };
  } catch {
    return { made, text: null };
  }
}

// One method, by ID, as it stands: refused unless Wink made it and its file is unchanged. A name
// stands for the ID when exactly one method as it stands has it (S7 RESULT, fault 10: a model
// asked to export a method by its name could not).
export function methodOf(folder, lines, given) {
  const named = NAME.test(given ?? '') && !ID.test(given)
    ? intact(folder, lines).filter((m) => m.header.get('name') === given)
    : [];
  if (named.length > 1) {
    throw new Plain(`More than one method is named ${given}; name it by its ID, as ` +
      `wink_record gave it: ${named.map((m) => m.id).join(', ')}.`);
  }
  const id = named[0]?.id ?? given;
  if (!ID.test(id ?? '')) {
    throw new Plain('Name the method by its ID, as wink_record gave it, or by its name.');
  }
  const { made, text } = methodNow(folder, lines, id);
  if (!made.length) throw new Plain(`There is no method ${id} made through Wink in this folder.`);
  if (text === null) {
    throw new Plain(`The method ${id} changed outside Wink after it was last logged, so Wink ` +
      'will not use it; make a new one, or revise it once the file is put back.');
  }
  const { header, body: b } = parseRecord(text, methodPath(id));
  return { id, path: methodPath(id), header, body: b, made };
}

// Writes the method's file and logs it, as wink_record does for every record: stamped guessed
// for the model's own, or as `as` says for an imported or catalogue one.
export function saveMethod(ctx, folder, header, text, extra = {}, as = {}) {
  const rel = methodPath(header.get('id'));
  const faults = formFaults(text);
  if (faults.length) {
    throw new Plain(`The method would break its fixed form: ${faults.join(', ')}.`);
  }
  writeAtomic(join(folder, rel), text);
  const line = ctx.log({
    source: as.source ?? 'model',
    stamp: as.stamp ?? 'guessed',
    kind: 'record.written',
    ref: header.get('id'),
    body: {
      path: rel,
      file_sha256: ctx.keep(Buffer.from(text, 'utf8')),
      type: 'method',
      by: 'wink_record',
      scope: header.get('scope'),
      ...extra,
    },
  });
  return {
    id: header.get('id'),
    path: rel,
    type: 'method',
    stamp: line.stamp,
    scope: header.get('scope'),
    file_sha256: line.body.file_sha256,
  };
}

function created(args, ctx, folder, lines) {
  const idea = args.idea;
  if (!ID.test(idea ?? '') || !projectOf(lines, idea)) {
    throw new Plain('A method is learned inside an idea: give idea, its ID as wink_record ' +
      'gave it.');
  }
  const name = typeof args.name === 'string' ? args.name : '';
  if (!NAME.test(name) || name.length > 64) {
    throw new Plain('A method\'s name is 1 to 64 lowercase letters, digits and single hyphens, ' +
      'with no hyphen at either end, such as steep-before-pouring.');
  }
  const header = new Map(Object.entries({
    id: newId(),
    type: 'method',
    format: '1',
    created: stamp(),
    source: 'model',
    name,
    scope: `idea:${idea}`,
    from: idea,
  }));
  const when = part(args.when, 'when');
  const text = formatRecord(header, body(when, part(args.steps, 'steps'), FIRST_OUTCOMES));
  return saveMethod(ctx, folder, header, text, { from: idea });
}

// op revise: a new version of a learned method, its own text only. An imported or catalogue one
// never updates (S7 §7): a new version of it is a new file, adopted again.
function revised(args, ctx, folder, lines) {
  const m = methodOf(folder, lines, args.method);
  if (m.header.get('source') !== 'model') {
    throw new Plain(`The method ${m.id} came from outside or from a pack, and such a method ` +
      'never changes: adopt the new version as a new method.');
  }
  if (args.when === undefined && args.steps === undefined) {
    throw new Plain('op revise takes a new when, new steps, or both.');
  }
  const when = args.when === undefined ? section(m.body, 'When to use') : part(args.when, 'when');
  const steps = args.steps === undefined ? section(m.body, 'Steps') : part(args.steps, 'steps');
  const text = formatRecord(m.header, body(when, steps, section(m.body, 'Outcomes')));
  return saveMethod(ctx, folder, m.header, text, { revises: m.made.at(-1).id });
}

export function newMethod(args, ctx) {
  const folder = ctx.folder().dir;
  const lines = readAll(folder);
  return args?.op === 'revise'
    ? revised(args, ctx, folder, lines)
    : created(args, ctx, folder, lines);
}

// ---------- outcomes, from the log alone ----------

// Each attempt that named the method when it opened (op new, type attempt, `methods`), with its
// close's verdict and its fresh-eyes checks: [{ id, idea, verdict, closedAt, agrees }].
export function outcomesOf(lines, id) {
  const made = (ref) => lines.filter((l) => l.kind === 'record.written' && l.ref === ref &&
    l.body?.by === 'wink_record');
  return lines
    .filter((l) => l.kind === 'record.written' && l.body?.type === 'attempt' &&
      Array.isArray(l.body?.methods) && l.body.methods.includes(id))
    .map((opened) => {
      const all = made(opened.ref);
      const closed = all.find((l) => typeof l.body?.verdict === 'string');
      return {
        id: opened.ref,
        idea: /\/ideas\/([0-9A-HJKMNP-TV-Z]{26})\//.exec(opened.body.path ?? '')?.[1] ?? null,
        verdict: closed?.body.verdict ?? null,
        closedAt: closed ? lines.indexOf(closed) : -1,
        agrees: all.filter((l) => typeof l.body?.agrees === 'boolean').map((l) => l.body.agrees),
      };
    });
}

// S7 §6: at least two closed tests or ratchets naming it, supported or kept, one with a fresh-eyes
// check that agrees, and no refuted one since the first of them. Null when it holds, else why not.
function outcomesProblem(lines, id) {
  const all = outcomesOf(lines, id).filter((a) => a.closedAt >= 0);
  const good = all.filter((a) => ['supported', 'kept'].includes(a.verdict));
  if (good.length < 2) {
    return `the log shows ${good.length} supported or kept test naming it, and widening on ` +
      'outcomes needs two';
  }
  if (!good.some((a) => a.agrees.includes(true))) {
    return 'no fresh-eyes check on its supported tests agrees';
  }
  const first = Math.min(...good.map((a) => a.closedAt));
  if (all.some((a) => a.verdict === 'refuted' && a.closedAt > first)) {
    return 'a test naming it was refuted after the supported ones';
  }
  return null;
}

// The method and the scope it would go to; refused when tainted, already there, or asked badly.
function target(args, folder, lines) {
  const m = methodOf(folder, lines, args?.method);
  if (!['project', 'global'].includes(args?.to)) {
    throw new Plain('Widening takes to: project or global.');
  }
  if (unclearedTainted(lines).has(m.path)) {
    throw new Plain(`The method ${m.id} was written in a session that read outside content, and ` +
      'the person has not read and cleared it on the board ("I have read it"), so it stays ' +
      'where it is.');
  }
  const scope = m.header.get('scope') ?? '';
  const idea = /^idea:([0-9A-HJKMNP-TV-Z]{26})$/.exec(scope)?.[1];
  const project = idea ? projectOf(lines, idea) : /^project:(.+)$/.exec(scope)?.[1];
  const to = args.to === 'global' ? 'global' : `project:${project}`;
  if (scope === 'global' || scope === to) {
    throw new Plain(`The method ${m.id} is already ${scope}.`);
  }
  return { m, to };
}

// The new scope, as a new version of the same file, stamped as the method first was.
function widened(ctx, folder, m, to, basis) {
  const header = new Map(m.header);
  header.set('scope', to);
  const first = m.made[0];
  return saveMethod(ctx, folder, header, formatRecord(header, m.body), { widened: to, ...basis },
    { source: first.source, stamp: first.stamp });
}

// op widen (S7 §6, "Rulings on the last pieces", and S2 §19: widening is the person's act, on the
// board only). The model may only propose it, once the method's tests support it (to its project);
// a `said` line widens nothing, since "do not widen X" names X as surely as "widen X" does.
const ON_BOARD = 'the person widens a method on the board\'s methods page, and only there';
export function widen(args, ctx) {
  const folder = ctx.folder().dir;
  const lines = readAll(folder);
  const { m, to } = target(args, folder, lines);
  if (to === 'global') {
    throw new Plain('A method spreads to every project only when the person widens it: ' +
      `${ON_BOARD}.`);
  }
  const why = outcomesProblem(lines, m.id);
  if (why) throw new Plain(`The method ${m.id} stays where it is: ${why}; ${ON_BOARD}.`);
  return {
    id: m.id,
    path: m.path,
    scope: m.header.get('scope'),
    proposed: true,
    said: `Its tests support widening ${m.header.get('name')} to ${to}, and nothing changed: ` +
      `widening is the person's act. Tell them: ${ON_BOARD}.`,
  };
}

// The person widens a method on the board: his press is the act, with no test and no line.
export function widenOnBoard(ctx, { method, to }) {
  const folder = ctx.folder().dir;
  const lines = readAll(folder);
  const t = target({ method, to }, folder, lines);
  return widened(ctx, folder, t.m, t.to, { by: 'the person, on the board' });
}

// The learned methods as they stand, for the board: [{ id, name, scope, path, tainted }].
export function methodsNow(folder, lines) {
  const marked = unclearedTainted(lines);
  return intact(folder, lines).map((m) => ({
    id: m.id,
    name: m.header.get('name'),
    scope: m.header.get('scope'),
    source: m.header.get('source'),
    path: m.path,
    tainted: marked.has(m.path),
  }));
}

// ---------- the pointers ----------

const covers = (scope, idea, project) => scope === 'global' ||
  scope === `idea:${idea}` ||
  (project !== null && scope === `project:${project}`);

// When the method was last used: written, opened by a run, or named by an attempt.
function lastUsed(m, lines, reads) {
  const named = lines.filter((l) => l.kind === 'record.written' && l.body?.type === 'attempt' &&
    Array.isArray(l.body?.methods) && l.body.methods.includes(m.id));
  const times = [
    ...m.made.map((l) => Date.parse(l.at)),
    reads.get(m.path) ?? 0,
    ...named.map((l) => Date.parse(l.at)),
  ];
  return Math.max(...times.filter((t) => Number.isFinite(t)));
}

// Every method file under methods/ whose bytes still match its last logged hash.
function intact(folder, lines) {
  let names = [];
  try {
    names = readdirSync(join(folder, 'methods')).filter((n) => /^[0-9A-Z]{26}\.md$/.test(n));
  } catch {
    names = [];
  }
  return names.flatMap((n) => {
    const id = n.slice(0, -3);
    const { made, text } = methodNow(folder, lines, id);
    if (text === null) return [];
    try {
      const { header, body: b } = parseRecord(text, methodPath(id));
      if (header.get('type') !== 'method') return [];
      return [{ id, path: methodPath(id), header, body: b, made }];
    } catch {
      return [];
    }
  });
}

function pointer(m, idea, age) {
  const name = m.header.get('name');
  const first = section(m.body, 'When to use').split('\n').find((l) => l.trim()) ?? '';
  const when = [...first.trim()].slice(0, Math.max(0, POINTER_MAX - 2 - name.length)).join('');
  return {
    name,
    when,
    path: m.path,
    scope: m.header.get('scope'),
    stale: age > STALE_DAYS,
    text: `${name}: ${when}`,
    own: m.header.get('scope') === `idea:${idea}`,
    age,
  };
}

export function learnedPointers({ folder, idea, lines, now }) {
  const project = projectOf(lines, idea);
  const reads = runReads(folder);
  return intact(folder, lines)
    .filter((m) => covers(m.header.get('scope'), idea, project))
    .map((m) => pointer(m, idea, (now - lastUsed(m, lines, reads)) / DAY))
    .filter((p) => p.age <= ARCHIVED_DAYS)
    .sort((a, b) => Number(a.stale) - Number(b.stale) ||
      Number(b.own) - Number(a.own) ||
      a.age - b.age)
    .map(({ own, age, ...p }) => p);
}

export function methodsChanged(folder, lines) {
  const gone = new Set(lines.filter((l) => l.kind === 'record.deleted').map((l) => l.ref));
  const ids = new Set(lines.filter((l) => l.kind === 'record.written' &&
    /^methods\/[0-9A-HJKMNP-TV-Z]{26}\.md$/.test(l.body?.path ?? '')).map((l) => l.ref));
  return [...ids].filter((id) => !gone.has(id) && methodNow(folder, lines, id).text === null)
    .map((id) => ({ id, path: methodPath(id) }));
}
