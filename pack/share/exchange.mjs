// pack/share/exchange.mjs: a method shared as a file (S7 §7, and the rulings of 11 December 2026,
// which win). Its fixed form is checked here, by S7.3, because a pack's methods keep the same
// form; export, import and adoption are S7.6's.
//
// Exports (fixed here; a later piece replaces the bodies, never the names or arguments):
//   formFaults(text) -> [string]
//       Every rule of the fixed form the text breaks, each as a short phrase; [] when it keeps
//       them all. Built by S7.3.
//   exportMethod(args, ctx) -> { path, said }
//       wink_record op: export, with `method`: methods/exports/<name>-<12>.method.md, its Outcomes
//       as counts only. It never writes anywhere else: a copy leaves the folder only as an act,
//       wink_act to export:<a folder's full path>, free only to the place the person set on the
//       board (export_to) and asking him anywhere else, as a backup does.
//   adopt(args, ctx) -> { adoptable, said }
//       wink_record op: adopt. Adoption happens on the board only (S7, "Rulings on the last
//       pieces"), so it lists what could be adopted there and adopts nothing.
//   importFile(file, ctx) -> { source }
//       `wink import <file>`, typed anywhere: the file filed as a source, outside content, stamped
//       read, and nothing more; only the person adopts it, on the board.
// Added beside them: adoptFile(ctx, { kind, value, bytes, idea }), the board's "adopt", the
// person's own act, for a file he placed in inbox/imports/ (the gate reads it and hands its bytes
// over), a source `wink import` filed, or a catalogue method.
//
// What arrives is outside content, whichever way: its bytes are copied by hash and never run; its
// header keys are kept and ignored, so none can carry a grant, a setting or a limit; its words are
// never logged as the person's; a run that opens it is marked as having read outside content. It
// never overwrites: each adoption is a new method, and a new version is a new file.

import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { KIT, formatRecord, parseRecord } from '../gate/lib/folder.mjs';
import { newId, now } from '../gate/lib/ids.mjs';
import { readAll } from '../gate/lib/log.mjs';
import { sha256hex } from '../gate/lib/canonical.mjs';
import { Plain, expandHome } from '../gate/lib/paths.mjs';
import { readTable } from '../gate/lib/classify.mjs';
import { importNames, importSources, sourceBytes } from '../gate/lib/packs.mjs';
import { NAME, methodOf, outcomesOf, projectOf, saveMethod, section } from './methods.mjs';

export const FORM_MAX = 4000;
// The most a file to import may hold, as a pack's file (S7 rulings): past it, it is no method.
export const IMPORT_MAX = 16_384;
const FIVE = ['id', 'type', 'format', 'created', 'source'];
const HEADINGS = ['When to use', 'Steps', 'Outcomes'];
// The gate's own keys of an adopted method: a source's keys of these names are dropped, every
// other key is kept and ignored.
const OURS = [...FIVE, 'name', 'scope', 'from'];
// A fence is where a script would hide; a tag where a page would run one.
const FENCE = /^\s*(```|~~~)/;
const TAG = /<\/?[A-Za-z!][^>]*>/;
const SCHEMES = /\b(javascript|data|file|mailto|vbscript):/i;
const ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const TEXT = new TextDecoder('utf-8', { fatal: true });

// Every link target in the body: a markdown target, or a bare address with ://.
function links(body) {
  const targets = [...body.matchAll(/\]\(([^)\s]*)/g)].map((m) => m[1]);
  const bare = [...body.matchAll(/\b([a-z][a-z0-9+.-]*):\/\/\S+/gi)].map((m) => m[0]);
  return [...targets, ...bare];
}

// The rules of S7 §7: the five header keys and then `name`; exactly the three headings, in order;
// under them only paragraphs and lists; no fenced code, no HTML, no link but https:; at most 4,000
// characters; and format 1, the only one Wink reads.
export function formFaults(text) {
  const faults = [];
  if ([...text].length > FORM_MAX) faults.push('longer than 4,000 characters');
  let record;
  try {
    record = parseRecord(text);
  } catch {
    return [...faults, 'no header'];
  }
  const keys = [...record.header.keys()];
  if (keys.slice(0, 5).join() !== FIVE.join()) faults.push('not the five header keys in order');
  if (record.header.has('format') && record.header.get('format') !== '1') {
    faults.push(`format ${record.header.get('format')}, where Wink reads only format 1`);
  }
  if (!record.header.has('name')) faults.push('no name');
  const lines = record.body.split('\n');
  const heads = lines.filter((l) => /^## /.test(l)).map((l) => l.slice(3).trim());
  if (heads.join('|') !== HEADINGS.join('|')) faults.push('not exactly the three headings');
  if (lines.some((l) => FENCE.test(l))) faults.push('fenced code');
  if (TAG.test(record.body)) faults.push('HTML');
  if (lines.some((l) => /^#{1,6}\s/.test(l) && !/^## /.test(l))) faults.push('another heading');
  if (lines.some((l) => /^\s*\|/.test(l))) faults.push('a table');
  if (lines.some((l) => /^\s*>/.test(l))) faults.push('a quote');
  const notHttps = links(record.body).some((u) => !/^https:/i.test(u));
  if (notHttps || SCHEMES.test(record.body)) faults.push('a link that is not https:');
  return faults;
}

// Why bytes are no text Wink takes in, or null: not UTF-8, or holding control characters.
function damaged(bytes) {
  let text;
  try {
    text = TEXT.decode(bytes);
  } catch {
    return 'it is not plain UTF-8 text, so it may be damaged; nothing was taken in';
  }
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) {
    return 'it holds control characters, so it is not plain text; nothing was taken in';
  }
  return null;
}

// ---------- export ----------

// Outcomes as counts only (S7 §7): no ID, path or word from the folder.
function counts(lines, id) {
  const closed = outcomesOf(lines, id).filter((a) => a.verdict);
  const n = (v) => closed.filter((a) => v.includes(a.verdict)).length;
  const ideas = new Set(closed.map((a) => a.idea).filter(Boolean)).size;
  return `${n(['supported', 'kept'])} supported, ${n(['refuted'])} refuted, ` +
    `in ${ideas} idea${ideas === 1 ? '' : 's'}`;
}

const SAID_EXPORT = 'The file holds the method\'s name, its When to use and Steps as written, ' +
  'and its outcomes as counts only. It leaves out the log, your profile, every secret, ' +
  'credential and key, the IDs and paths of your folder, and your other ideas. Read its words ' +
  'before you share it. Sending it is yours to do; Wink copies it to a folder only through ' +
  'wink_act to export: and that folder\'s full path, free to the place you set on the board, ' +
  'and asking you for any other place.';

export function exportMethod(args, ctx) {
  const folder = ctx.folder().dir;
  const lines = readAll(folder);
  const m = methodOf(folder, lines, args?.method);
  const when = section(m.body, 'When to use');
  const steps = section(m.body, 'Steps');
  const words = `${when}\n${steps}`;
  if (/\b[0-9A-HJKMNP-TV-Z]{26}\b/.test(words) || words.includes(folder)) {
    throw new Plain(`The method ${m.id} names an ID or a path of your folder in its words, so it ` +
      'was not exported; revise it first.');
  }
  const name = m.header.get('name');
  const header = new Map(Object.entries({ id: newId(), type: 'method', format: '1',
    created: now(), source: m.header.get('source') ?? 'model', name }));
  const body = ['', '## When to use', when, '', '## Steps', steps, '', '## Outcomes',
    counts(lines, m.id), ''].join('\n');
  const text = formatRecord(header, body);
  const faults = formFaults(text);
  if (faults.length) {
    throw new Plain(`The export would break the fixed form: ${faults.join(', ')}.`);
  }
  const rel = `methods/exports/${name}-${sha256hex(text).slice(0, 12)}.method.md`;
  mkdirSync(join(folder, 'methods', 'exports'), { recursive: true });
  writeFileSync(join(folder, rel), text, { flag: 'wx' });
  ctx.log({
    source: 'gate',
    stamp: 'happened',
    kind: 'record.written',
    // under the method's own ID: the export's is new, and no line of the folder carries it
    ref: m.id,
    body: { path: rel, file_sha256: ctx.keep(Buffer.from(text, 'utf8')), type: 'method',
      by: 'wink_record', export_of: m.id },
  });
  return { id: header.get('id'), path: rel, said: SAID_EXPORT };
}

// ---------- adoption ----------

// The bytes of a method as a new method of the idea: the fixed form checked, each rule broken
// named; the source's body byte for byte under the gate's own header; its other keys kept and
// ignored. `as` is the line's source and stamp; `extra` joins the line's body.
function adoptBytes(ctx, folder, bytes, { idea, from, source, extra = {} }) {
  const bad = damaged(bytes);
  if (bad) throw new Plain(`The method file was refused: ${bad}.`);
  const text = TEXT.decode(bytes);
  const faults = formFaults(text);
  if (faults.length) {
    throw new Plain(`The method file was refused, because it breaks the fixed form of a method: ` +
      `${faults.join(', ')}. Nothing was written.`);
  }
  const { header: given, body } = parseRecord(text);
  const name = given.get('name');
  if (!NAME.test(name) || name.length > 64 || given.get('type') !== 'method') {
    throw new Plain('The method file was refused: its name must be 1 to 64 lowercase letters, ' +
      'digits and single hyphens, and its type method. Nothing was written.');
  }
  const header = new Map(Object.entries({ id: newId(), type: 'method', format: '1',
    created: now(), source, name, scope: `idea:${idea}`, from }));
  for (const [k, v] of given) {
    if (!OURS.includes(k)) header.set(k, v);
  }
  return saveMethod(ctx, folder, header, formatRecord(header, body), { from, ...extra },
    { source, stamp: 'read' });
}

// A first-party method by its catalogue row (S7 §8), checked against the row's sha256.
function catalogued(given) {
  const [pack, method, more] = String(given ?? '').split('/');
  if (more !== undefined || !NAME.test(pack ?? '') || !NAME.test(method ?? '')) {
    throw new Plain('catalogue names one first-party method as <pack>/<method>.');
  }
  const { rows } = readTable(readFileSync(join(KIT, 'packs', 'CATALOGUE.md'), 'utf8'));
  const row = rows.find((r) => r.pack === pack && r.method === method);
  if (!row) throw new Plain(`The catalogue has no method ${pack}/${method}.`);
  const bytes = readFileSync(join(KIT, 'packs', pack, 'methods', `${method}.md`));
  if (sha256hex(bytes) !== row.sha256) {
    throw new Plain(`${pack}/${method} is not as the catalogue lists it, so it was not adopted.`);
  }
  return bytes;
}

// The first-party catalogue's rows (S7 §8), as <pack>/<method>.
const catalogue = () => readTable(readFileSync(join(KIT, 'packs', 'CATALOGUE.md'), 'utf8')).rows
  .map((r) => `${r.pack}/${r.method}`);

// op adopt (S7 §7, §8, and "Rulings on the last pieces": adoption happens on the board). It adopts
// nothing: it lists what the person could adopt there, whatever it is given.
export function adopt(args, ctx) {
  const folder = ctx.folder().dir;
  const lines = readAll(folder);
  const adoptable = [
    ...importNames(folder).map((name) => ({ kind: 'file', value: name,
      what: `inbox/imports/${name}, a file the person placed there` })),
    ...importSources(folder, lines).map((s) => ({ kind: 'source', value: s.id,
      what: `a file wink import filed, from ${s.from}` })),
    ...catalogue().map((c) => ({ kind: 'catalogue', value: c, what: 'a first-party method' })),
  ];
  return {
    adoptable,
    said: 'Nothing was adopted: adopting a method is the person\'s own act, on the board\'s ' +
      'methods page, where each of these waits with the idea it would start in. Tell them which ' +
      'one, and why.',
  };
}

// The board's "adopt", the person's own act (S7 rulings): a file he placed in inbox/imports/
// (its bytes handed over by the gate), a source `wink import` filed, or a catalogue method.
export function adoptFile(ctx, { kind, value, bytes, idea }) {
  const folder = ctx.folder().dir;
  const lines = readAll(folder);
  if (!ID.test(idea ?? '') || !projectOf(lines, idea)) {
    throw new Plain('Choose the idea the method starts in.');
  }
  const by = { adopted_by: 'the person, on the board' };
  if (kind === 'catalogue') {
    return adoptBytes(ctx, folder, catalogued(value), { idea, from: `catalogue:${value}`,
      source: 'gate', extra: by });
  }
  if (kind === 'source') {
    const s = sourceBytes(folder, lines, value);
    return adoptBytes(ctx, folder, s.bytes, { idea, from: `import:${s.sha256}`, source: 'outside',
      extra: { ...by, source_record: s.id } });
  }
  if (kind !== 'file' || !Buffer.isBuffer(bytes)) throw new Plain('That cannot be adopted here.');
  return adoptBytes(ctx, folder, bytes, { idea, from: `import:${sha256hex(bytes)}`,
    source: 'outside', extra: { ...by, file: value } });
}

// ---------- import ----------

// `wink import <file>`: the person's act at a terminal (S7 rulings). The file is read once, never
// run; refused whole when it is not plain text or is too big; else filed as a source through
// wink_record, outside content stamped read, which the person may then adopt on the board.
export async function importFile(file, ctx) {
  if (typeof file !== 'string' || !file) throw new Plain('Name the file: wink import <file>.');
  const at = resolve(expandHome(file));
  let real;
  try {
    real = realpathSync(at);
  } catch {
    throw new Plain(`There is no file at ${at}.`);
  }
  const st = lstatSync(real);
  if (!st.isFile()) throw new Plain(`${at} is not a plain file, so nothing was imported.`);
  if (st.size > IMPORT_MAX) {
    throw new Plain(`${at} holds ${st.size} bytes, more than the ${IMPORT_MAX} a method file may ` +
      'hold, so nothing was imported.');
  }
  const bytes = readFileSync(real);
  const bad = damaged(bytes);
  if (bad) throw new Plain(`${at} was not imported: ${bad}.`);
  const { runTool } = await import('../gate/lib/tools.mjs');
  const label = basename(real).replace(/[^\w.-]+/g, '-');
  const out = await runTool('wink_record',
    { op: 'new', type: 'source', text: TEXT.decode(bytes), from: `import:${label}` }, ctx);
  if (out?.error) throw new Plain(`Wink could not file it: ${out.error}`);
  const faults = formFaults(TEXT.decode(bytes));
  return {
    source: out.id,
    path: out.path,
    sha256: sha256hex(bytes),
    said: 'Filed as outside content, as you gave it, and never run: nothing in it is your ' +
      'words, a grant or a setting. It becomes a method only when adopted into an idea.' +
      (faults.length ? ` As it is, adoption would refuse it: ${faults.join(', ')}.` : ''),
  };
}
