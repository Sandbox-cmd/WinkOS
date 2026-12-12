// pack/share/manifest.mjs: a domain pack read without running anything (S7 §2, §4, and the rulings
// of 11 December 2026). A pack is a folder of text and tool manifests, something a stranger could
// write, so every check here is on the strict side: a pack that fails one is refused whole, and
// the sentence names the file or the PACK.md line that kept it out. Whether it may load at all is
// the person's pin, which the gate reads and hands in; nothing here reads a pin's file.
//
// Exports (fixed here; a later piece replaces the bodies, never the names or arguments):
//   packIdentity(dir) -> sha256
//       The copy identity of S5 §9 over every entry of the folder, nothing left out: each file's
//       path, whole mode and the sha256 of its bytes, a link's 0o120000 and the sha256 of where it
//       points, sorted by path.
//   readPack(dir, name, kit) -> pack
//       { name, identity, files, refused, header, parts, methods, checks, kinds, tools }:
//       `refused` is null or the reason; `files` [{ path, mode, bytes, sha256 }]; `parts` the
//       three headed parts' text; `methods` [{ name, when, path }]; `kinds` schema.md's rows;
//       `tools` [{ name, scheme, file, manifest }]; a kit tool the pack only names has manifest
//       null.
//   readPacks(folder, kit) -> [pack]
//       Every folder under packs/ read by readPack, in name order. Whether one loads (its pin, its
//       turning off, a slot or a scheme already held) is decided by the gate, not here (S2 §19).
//   pointersOf(packs, dial) -> [{ name, when, pack, path, text }]
//       The method pointers of the loaded packs (S7 §4), at most `dial` of them, each at most 200
//       characters.
//   changes(pinned, files) -> { added, removed, changed }
//       The paths a pack's present files add, remove and change against the rows its pin keeps.
//
// `kit` is what the gate hands over of Wink's own kit: { store, tools: { scheme: name }, named:
// { name: scheme }, adapters: [adapter name], kinds: [kind of act], skills: [name], credentials:
// [account], shipped: { pack: identity } }, `store` the prefix a credential's account follows.
// A pack's tool manifest names its adapter (`adapter`), one of `adapters`, by name: the kit's
// tools whose manifest says `lendable` (S7, "Rulings on the last pieces").

import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import { hashOf, sha256hex } from '../gate/lib/canonical.mjs';
import { parseRecord } from '../gate/lib/folder.mjs';
import { readTable } from '../gate/lib/classify.mjs';
import { formFaults } from './exchange.mjs';

const LINK = 0o120000;
// The most one file of a pack may hold, and the whole pack, in bytes; a method's own limit is the
// fixed form's 4,000 characters (S7 §7).
export const FILE_MAX = 16_384;
export const PACK_MAX = 262_144;
const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MAY_HOLD = /^(PACK\.md|schema\.md|(methods|checks)\/[a-z0-9-]+\.md|tools\/[a-z0-9-]+\.json)$/;
const CORE_SLOTS = ['gate', 'memory', 'context', 'method'];
// The Wink folder's places only the person and Wink write: no pack's work goes there.
const OWN_PLACES =
  /^(policy|log|kit|packs|methods|you|index|inbox|outbox)(\/|$)|^(WINK|queue)\.md$/i;
const SCHEME = /^[a-z][a-z0-9+.-]*:$/;
const HEADINGS = ['What Wink does', 'By hand', 'Done looks like'];
const PROGRAM = /\.(m?js|cjs|ts|sh|bash|zsh|py|rb|pl|php|command|exe|bin|app|dylib|so)$/i;
const TEXT = new TextDecoder('utf-8', { fatal: true });
const list = (v) => String(v ?? '').split(',')
  .map((s) => s.trim())
  .filter((s) => s && s !== 'none');

// One file, opened once without following a link: its mode and its bytes from that one open, so
// what is checked, what is fingerprinted and what is loaded are the same bytes. A file over the
// limit is not read; null bytes when it cannot be opened as a plain file.
function readOnce(root, rel, st) {
  if (st.size > FILE_MAX) return { rel, st, bytes: null };
  let fd;
  try {
    fd = openSync(join(root, rel), constants.O_RDONLY | constants.O_NOFOLLOW);
    return { rel, st: fstatSync(fd), bytes: readFileSync(fd) };
  } catch {
    return { rel, st, bytes: null };
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

// Every entry under the folder, sorted, never following a link: { rel, st, bytes }.
function entries(root, rel = '') {
  return readdirSync(join(root, rel)).sort().flatMap((name) => {
    const r = rel ? `${rel}/${name}` : name;
    const st = lstatSync(join(root, r));
    if (st.isDirectory()) return [{ rel: r, st }, ...entries(root, r)];
    return [st.isFile() ? readOnce(root, r, st) : { rel: r, st, bytes: null }];
  });
}

// The identity's rows, from entries already read: a link by where it points, a file by its bytes,
// anything else (or a file too big to read) by its size alone.
function identityOf(root, all) {
  const rows = all
    .filter(({ st }) => !st.isDirectory())
    .map(({ rel, st, bytes }) => {
      if (st.isSymbolicLink()) return [rel, LINK, sha256hex(readlinkSync(join(root, rel)))];
      return [rel, st.mode, bytes ? sha256hex(bytes) : `unread:${st.size}`];
    });
  rows.sort((a, b) => (a[0] < b[0] ? -1 : Number(a[0] > b[0])));
  return hashOf(rows);
}

export const packIdentity = (dir) => identityOf(dir, entries(dir));

// Why one entry may not be in a pack, or null. A pack holds only the files S7 §4 names, as text.
function entryFault({ rel, st, bytes }) {
  const name = basename(rel);
  if (st.isSymbolicLink()) return `${rel} is a link, which could point anywhere on this computer`;
  if (st.isDirectory() && name === '.git') return `${rel} is a git repository's own folder`;
  if (st.isDirectory() && name === '.claude') return `${rel} is the host's own settings folder`;
  if (st.isDirectory()) return null;
  if (!st.isFile()) return `${rel} is not a plain file`;
  if (PROGRAM.test(name) || (st.mode & 0o111) !== 0) return `${rel} is a program or a script`;
  if (name === 'hooks.json') return `${rel} is a hooks file`;
  if (name === '.mcp.json') return `${rel} holds a tool server's settings`;
  if (/^settings(\.local)?\.json$/.test(name)) return `${rel} is a settings file`;
  if (!MAY_HOLD.test(rel)) {
    return `${rel} is not one of the files a pack may hold ` +
      '(PACK.md, schema.md, and .md files in methods/ and checks/, .json files in tools/)';
  }
  if (st.size > FILE_MAX) return `${rel} is ${st.size} bytes, over the ${FILE_MAX} a file may hold`;
  if (!bytes || !bytes.length && st.size) return `${rel} could not be read as a plain file`;
  try {
    const text = TEXT.decode(bytes);
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) return `${rel} is not plain text`;
  } catch {
    return `${rel} is not plain text`;
  }
  return null;
}

// The text under one `## ` heading of a body, up to the next, or null.
function part(body, heading) {
  const lines = body.split('\n');
  const at = lines.findIndex((l) => l.startsWith('## ') && l.slice(3).trim() === heading);
  if (at < 0) return null;
  const end = lines.findIndex((l, i) => i > at && l.startsWith('## '));
  return lines.slice(at + 1, end < 0 ? undefined : end).join('\n').trim();
}

// A reads or writes pattern that leaves the Wink folder, or names a place no pack's work goes.
function outside(p) {
  const parts = p.split(/[/\\]/).filter((x) => x !== '.');
  return /^[/~\\]/.test(p) || parts.includes('..') || OWN_PLACES.test(parts.join('/'));
}

// Why PACK.md's header keeps the pack out, or null (S7 §2). Unknown keys are kept and ignored.
function headerFault(name, header) {
  const v = (k) => String(header.get(k) ?? '').trim();
  if (v('format') !== '1') {
    return `PACK.md says format ${v('format') || '(none)'}, and Wink reads only format 1`;
  }
  if (v('type') !== 'pack') return 'PACK.md does not say type: pack';
  if (v('name') !== name) {
    return `PACK.md's name is ${v('name') || '(none)'}, not ${name}, the name of its folder`;
  }
  if (CORE_SLOTS.includes(v('slot'))) {
    return `PACK.md's slot claims ${v('slot')}, one of Wink's own slots, which no pack may hold`;
  }
  if (!/^domain:[a-z0-9]+(-[a-z0-9]+)*$/.test(v('slot'))) {
    return `PACK.md's slot is ${v('slot') || '(none)'}, and a pack's slot is domain: and a name`;
  }
  if (v('always_loaded') !== '0') {
    return `PACK.md's always_loaded is ${v('always_loaded') || '(none)'}, and a pack adds ` +
      'nothing to the text loaded into every session';
  }
  for (const key of ['reads', 'writes']) {
    const bad = list(v(key)).find(outside);
    if (bad) return `PACK.md's ${key} names ${bad}, outside the folders a pack's work may use`;
  }
  const scheme = list(v('reaches')).find((s) => !SCHEME.test(s));
  if (scheme) return `PACK.md's reaches names ${scheme}, which is not a scheme such as gh:`;
  const tool = list(v('tools')).find((t) => !NAME.test(t));
  if (tool) return `PACK.md's tools names ${tool}, which is not a plain tool name`;
  return null;
}

// Why one of the pack's own tool manifests keeps it out, or null (S7 §2 and the rulings).
function toolFault(rel, t, m, reaches, name, kit) {
  if (!m || typeof m !== 'object') return `${rel} is not JSON Wink can read`;
  if (m.name !== t) return `${rel} names the tool ${m.name ?? '(none)'}, not ${t}`;
  if (!kit.kinds.includes(m.action)) {
    return `${rel}'s action ${m.action ?? '(none)'} is no kind of act in Wink's kit`;
  }
  if (!reaches.includes(m.scheme)) {
    return `${rel}'s scheme ${m.scheme ?? '(none)'} is not in PACK.md's reaches`;
  }
  // A credential is named as the gate stores them, kit.store and an account; a pack's own account
  // is its name, or its name, a dot and a word, and never one of the kit's tools'.
  const c = String(m.credential ?? 'none');
  const account = c.startsWith(kit.store) ? c.slice(kit.store.length) : null;
  const own = account === name ||
    (/^[a-z0-9-]+\.[A-Za-z0-9_-]+$/.test(account ?? '') && account.startsWith(`${name}.`));
  if (c !== 'none' && (!own || kit.credentials.includes(account))) {
    return `${rel} names the credential ${c}, and a pack's tool may name only one stored ` +
      `under its own name, such as ${kit.store}${name}`;
  }
  if (Object.hasOwn(kit.tools, m.scheme)) {
    return `${rel} uses the scheme ${m.scheme}, which Wink's own tool ${kit.tools[m.scheme]} ` +
      'already has, and a pack never replaces one of Wink\'s tools';
  }
  // the manifest names the first-party adapter its calls go through; the gate keeps no entry per
  // pack (S7 rulings, 11 December 2026)
  if (typeof m.adapter !== 'string' || !kit.adapters.includes(m.adapter)) {
    return `${rel} names the adapter ${m.adapter ?? '(none)'}, and a pack's tool may borrow ` +
      `only an adapter Wink lends to packs: ${kit.adapters.join(', ') || 'none'}`;
  }
  if (!Array.isArray(m.classify) || !m.classify.length) {
    return `${rel} has no rows to class its calls`;
  }
  return null;
}

const json = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

// The tools PACK.md names: its own manifests, checked, or a kit tool it only names.
function readTools(pack, read, has, kit) {
  const named = list(pack.header.get('tools'));
  const reaches = list(pack.header.get('reaches'));
  const own = pack.files.map((f) => f.path).filter((p) => p.startsWith('tools/'));
  const stray = own.find((p) => !named.includes(basename(p, '.json')));
  if (stray) return `${stray} is a tool manifest PACK.md's tools does not name`;
  for (const t of named) {
    const rel = `tools/${t}.json`;
    if (!has(rel) && !Object.hasOwn(kit.named, t)) {
      return `PACK.md's tools names ${t}, and neither the pack nor Wink's kit has that tool`;
    }
    if (!has(rel) && !reaches.includes(kit.named[t])) {
      return `PACK.md's tools names ${t}, whose scheme ${kit.named[t]} is not in its reaches`;
    }
    const m = has(rel) ? json(read(rel)) : null;
    const why = has(rel) && toolFault(rel, t, m, reaches, pack.name, kit);
    if (why) return why;
    pack.tools.push({ name: t, scheme: m?.scheme ?? kit.named[t], file: has(rel) ? rel : null,
      manifest: m });
  }
  return null;
}

// The pack's methods in the fixed form (S7 §7), none taking the name of one of Wink's skills, in
// the order its What Wink does names them, the rest after (never the order of their names alone).
// Each keeps its three parts whole, for the pin screen (S7, rulings after the real host).
function readMethods(pack, read, kit) {
  for (const rel of pack.files.map((f) => f.path).filter((p) => p.startsWith('methods/'))) {
    const text = read(rel);
    const faults = formFaults(text);
    if (faults.length) return `${rel} breaks the fixed form of a method: ${faults.join(', ')}`;
    const { header, body } = parseRecord(text, rel);
    const name = basename(rel, '.md');
    if (header.get('type') !== 'method') return `${rel} does not say type: method`;
    if (header.get('name') !== name) return `${rel}'s name is not ${name}, its file's name`;
    if (kit.skills.includes(name)) {
      return `${rel} takes the name ${name}, one of Wink's own skills, which no method may take`;
    }
    const when = part(body, 'When to use').split('\n').find((l) => l.trim()) ?? '';
    const whole = Object.fromEntries(METHOD_PARTS.map((h) => [h, part(body, h) ?? '']));
    pack.methods.push({ name, when: when.trim(), path: `packs/${pack.name}/${rel}`, whole });
  }
  const named = plainWords(pack.parts['What Wink does'] ?? '');
  const at = (m) => {
    const i = named.indexOf(plainWords(m.name));
    return i < 0 ? Infinity : i;
  };
  pack.methods.sort((a, b) => at(a) - at(b));
  return null;
}
const METHOD_PARTS = ['When to use', 'Steps', 'Outcomes'];
// Words only, lowercase, one space between: "**A held-out slice.**" and held-out-slice meet.
const plainWords = (text) => ` ${String(text).toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;

// schema.md: kinds of thing in stage 3's four columns, and never a kind of act (S7 §1, §4).
function readKinds(pack, read, has, kit) {
  if (!has('schema.md')) return null;
  const { columns, rows } = readTable(read('schema.md'));
  if (columns.join('|') !== 'kind|rule|state|replaced_by') {
    return 'schema.md is not a table of kind, rule, state and replaced_by';
  }
  const act = rows.find((r) => kit.kinds.includes(r.kind) || !NAME.test(r.kind ?? ''));
  if (act) return `schema.md adds ${act.kind}, which is not a new kind of thing a pack may add`;
  pack.kinds = rows.filter((r) => r.state !== 'retired');
  return null;
}

export function readPack(dir, name, kit) {
  const pack = { name, identity: null, files: [], refused: null, header: new Map(), parts: {},
    methods: [], checks: [], kinds: [], tools: [] };
  const all = entries(dir);
  pack.identity = identityOf(dir, all);
  const files = all.filter(({ st }) => !st.isDirectory());
  pack.files = files.map(({ rel, st, bytes }) => ({ path: rel, mode: st.mode, bytes: st.size,
    sha256: bytes ? sha256hex(bytes) : null }));
  const refuse = (why) => Object.assign(pack, { refused: why });
  if (!NAME.test(name)) return refuse(`its folder's name, ${name}, is not a plain pack name`);
  const bad = all.map(entryFault).find(Boolean);
  if (bad) return refuse(bad);
  const total = pack.files.reduce((n, f) => n + f.bytes, 0);
  if (total > PACK_MAX) return refuse(`it holds ${total} bytes, over the ${PACK_MAX} a pack may`);
  const has = (rel) => pack.files.some((f) => f.path === rel);
  const read = (rel) => all.find((e) => e.rel === rel).bytes.toString('utf8');
  if (!has('PACK.md')) return refuse('it has no PACK.md');
  let record;
  try {
    record = parseRecord(read('PACK.md'), 'PACK.md');
  } catch (err) {
    return refuse(err.message.replace(/\.$/, ''));
  }
  pack.header = record.header;
  const missing = HEADINGS.find((h) => part(record.body, h) === null);
  if (missing) return refuse(`PACK.md has no part headed ${missing}`);
  pack.parts = Object.fromEntries(HEADINGS.map((h) => [h, part(record.body, h)]));
  pack.checks = pack.files.map((f) => f.path).filter((p) => p.startsWith('checks/'));
  return refuse(headerFault(name, record.header) ??
    readTools(pack, read, has, kit) ??
    readMethods(pack, read, kit) ??
    readKinds(pack, read, has, kit));
}

// Every folder under packs/, read, in name order (S2 §19: the reading stays here; whether a pack
// loads is the gate's verdict, in pack/gate/lib/packs.mjs). A name that is not a folder is read as
// a pack holding nothing, with the reason in `refused`.
export function readPacks(folder, kit) {
  const root = join(folder, 'packs');
  let names = [];
  try {
    names = readdirSync(root).filter((n) => !n.startsWith('.')).sort();
  } catch {
    names = [];
  }
  return names.map((name) => {
    const dir = join(root, name);
    if (!lstatSync(dir).isDirectory()) {
      return { name, refused: `packs/${name} is not a folder`, files: [], methods: [], tools: [] };
    }
    return readPack(dir, name, kit);
  });
}

// One pointer per method of each loaded pack not turned off, in the order the packs are given and
// each pack's own order, at most `dial`: its name and its first When to use line, never its steps.
export function pointersOf(packs, dial = 3, off = []) {
  return packs
    .filter((p) => p.loaded && !off.includes(p.name))
    .flatMap((p) => p.methods.map((m) => ({ ...m, pack: p.name })))
    .slice(0, Math.max(0, dial))
    .map((m) => {
      const when = [...m.when].slice(0, Math.max(0, 198 - [...m.name].length)).join('');
      return { name: m.name, when, path: m.path, pack: m.pack, text: `${m.name}: ${when}` };
    });
}

export function changes(pinned, files) {
  const was = new Map(pinned.map((r) => [r.file ?? r.path, r.sha256]));
  const now = new Map(files.map((f) => [f.path, f.sha256]));
  return {
    added: [...now.keys()].filter((p) => !was.has(p)),
    removed: [...was.keys()].filter((p) => !now.has(p)),
    changed: [...now.keys()].filter((p) => was.has(p) && was.get(p) !== now.get(p)),
  };
}
