// Domain packs, the gate's share (stage 7's contract, "S7 §n", §2 and §4, and the rulings of 11
// December 2026, which win). A pack is a folder of text and tool manifests under packs/<name>/,
// read by pack/share/, which never reads policy/ or the state directory: the gate reads the pins
// and the settings and hands them over. A pack counts only once the person pinned it, first-party
// ones included; until then nothing in it is loaded, and a host's read of it marks the session.
//
// The pins. S7 §4 wrote them as one table, policy/packs.md; the rulings give each pack its own pin
// file, policy/packs/<name>.md, so an update to one pack leaves the others loaded. Only the person
// writes one: on the board's pin screen, which records it approved, or by hand, approved on the
// board's screen for a file changed outside it. Its header names the pack, its identity (every
// byte of every file) and whether it is on; its table keeps each file it pinned, so the board can
// show an update as the files added, removed and changed.

import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FORMAT, KIT, formatRecord, parseRecord } from './folder.mjs';
import { approvedSettings, approveFile, isApproved, writeAtomic } from './anchor.mjs';
import { adapterUrl, readTable } from './classify.mjs';
import { sha256hex } from './canonical.mjs';
import { newId, now } from './ids.mjs';
import { Plain } from './paths.mjs';
import { accountOf } from './secret.mjs';
import { ideaNamed } from '../../work/ideas.mjs';
import { packIdentity, pointersOf, readPacks, stepsIn } from '../../share/index.mjs';

export const PINS = join('policy', 'packs');
const list = (v) => String(v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const dirsIn = (dir) => {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory())
      .map((e) => e.name).sort();
  } catch {
    return [];
  }
};
const json = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

// Every pin file: { pack, sha256, on, approved, path, files }; a file that is not a pin for the
// pack it is named after is no pin.
export function readPins(folder, state) {
  const dir = join(folder, PINS);
  let names = [];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith('.md')).sort();
  } catch {
    return [];
  }
  return names.flatMap((n) => {
    const file = join(dir, n);
    try {
      const bytes = readFileSync(file);
      const { header, body } = parseRecord(bytes.toString('utf8'), `${PINS}/${n}`);
      if (header.get('type') !== 'pin' || header.get('pack') !== basename(n, '.md')) return [];
      return [{
        pack: header.get('pack'),
        sha256: header.get('sha256'),
        on: header.get('on') ?? 'no',
        approved: isApproved(state, file, sha256hex(bytes)),
        path: `${PINS}/${n}`,
        files: readTable(body).rows,
      }];
    } catch {
      return [];
    }
  });
}

// What the share is handed of the kit (pack/share/manifest.mjs names each field): the schemes the
// kit's own manifests hold, the adapters there are, the kinds of act, the skills, the first-party
// credentials, and each first-party pack's identity as it shipped.
export function kitFacts() {
  const tools = {};
  const named = {};
  const credentials = [];
  const lendable = [];
  for (const f of readdirSync(join(KIT, 'tools')).filter((n) => n.endsWith('.json'))) {
    const m = json(join(KIT, 'tools', f));
    if (!m?.scheme || !m.name) continue;
    tools[m.scheme] = m.name;
    named[m.name] = m.scheme;
    if (accountOf(m.credential)) credentials.push(accountOf(m.credential));
    if (m.lendable === true && existsSync(fileURLToPath(adapterUrl(m.name)))) lendable.push(m.name);
  }
  const schema = readFileSync(join(KIT, 'schema.md'), 'utf8');
  return {
    // how a tool names its credential, before the account (S2 §10)
    store: 'keychain:winkos/',
    tools,
    named,
    // the adapters a pack's manifest may name: only those whose kit manifest says lendable (S7,
    // "Rulings on the last pieces"), in v1 the test stand-in alone
    adapters: lendable,
    kinds: readTable(schema).rows.map((r) => r.kind),
    skills: dirsIn(join(KIT, 'method')),
    credentials,
    shipped: Object.fromEntries(dirsIn(join(KIT, 'packs'))
      .map((n) => [n, packIdentity(join(KIT, 'packs', n))])),
  };
}

// Every pack's state for the folder, or for one project's ideas (its packs_off joined to the
// folder's, S7 §3), or under the settings an act is bound by:
// [{ name, loaded, why, shipped, ... }].
export function packsState(folder, state, project, settings) {
  const bound = settings ?? approvedSettings(folder, state, project);
  return loadPacks(readPacks(folder, kitFacts()), readPins(folder, state), list(bound.packs_off));
}

// Whether each pack the sharing part read loads (S7 §2, §4, and S2 §19: the verdict is the gate's):
// refused for what it holds, then for its pin, then for a slot or a scheme another pack already
// holds, first come in name order; and each pin naming no folder. `pins` as readPins gives them,
// `off` the pack names packs_off turns off.
function loadPacks(read, pins, off) {
  const kit = kitFacts();
  const slots = new Map();
  const schemes = new Map();
  for (const p of read) {
    const pin = pins.find((x) => x.pack === p.name);
    p.shipped = Boolean(p.identity) && kit.shipped[p.name] === p.identity;
    const why = verdict(p, pin, off, slots, schemes);
    Object.assign(p, { loaded: !why, why: why || null });
    if (why) continue;
    slots.set(p.header?.get('slot'), p.name);
    for (const t of p.tools.filter((x) => x.file)) schemes.set(t.scheme, p.name);
  }
  const lost = pins.filter((x) => !read.some((p) => p.name === x.pack)).map((x) => ({
    name: x.pack, loaded: false, files: [], methods: [], tools: [], kinds: [],
    why: `A pin names the pack ${x.pack}, and there is no folder packs/${x.pack}.`,
  }));
  return [...read, ...lost];
}

// Why one pack does not load, or null.
function verdict(p, pin, off, slots, schemes) {
  const slot = p.header?.get('slot');
  const taken = p.tools.map((t) => t.file && t.scheme).find((s) => s && schemes.has(s));
  if (p.refused) return `The pack ${p.name} is refused whole: ${p.refused}.`;
  if (!pin) {
    return `The pack ${p.name} is not pinned, so nothing in it is used; it loads once you pin ` +
      'it on the board, where you see every file it holds.';
  }
  if (!pin.approved) {
    return `The pin of ${p.name}, ${pin.path}, was changed outside the board, so Wink ignores ` +
      'it until you approve it there.';
  }
  if (pin.sha256 !== p.identity) {
    return `The pack ${p.name} changed since you pinned it, so it waits until you pin it ` +
      'again on the board, which shows the files added, removed and changed.';
  }
  if (!/^(yes|on|true)$/i.test(pin.on)) {
    return `The pack ${p.name} is pinned, and its pin says it is off.`;
  }
  if (off.includes(p.name)) {
    return `The pack ${p.name} is turned off by packs_off in your settings.`;
  }
  if (slots.has(slot)) {
    return `The pack ${p.name} claims the slot ${slot}, which the pack ${slots.get(slot)} ` +
      'already holds, and a slot holds one pack.';
  }
  if (taken) {
    return `The pack ${p.name} brings a tool for ${taken}, which the pack ` +
      `${schemes.get(taken)} already brings.`;
  }
  return null;
}

// The tool a loaded pack brings for a target's scheme, as classify.mjs's toolFor answers for the
// kit's: { name, adapter, manifest, pack }, or null. Only a scheme no kit tool has gets here, and
// the adapter is the one the pack's own manifest names, checked against the kit's before the pack
// loaded (S7 rulings: the gate keeps no entry per pack). `settings`: those the act is bound by.
export function packTool(folder, state, target, settings) {
  const scheme = /^[a-z][a-z0-9+.-]*:/.exec(target)?.[0];
  if (!scheme) return null;
  for (const p of packsState(folder, state, null, settings).filter((x) => x.loaded)) {
    const t = p.tools.find((x) => x.file && x.scheme === scheme);
    if (t) return { name: t.name, adapter: t.manifest.adapter, manifest: t.manifest, pack: p.name };
  }
  return null;
}

// The method pointers for an idea of `project` (S7 §4, §6): the learned ones in use first, in the
// order pack/share/ gives (the idea's own, then the most recently used), then the methods of the
// packs the idea works under, then the stale learned ones last; at most methods_per_run in all, 3
// when it is unset (the dial caps a pack's methods too, by the rulings). The packs come only from
// `chosen`, the person's choice for the idea (S7, rulings after the real host), taken in turn in
// the order he chose them, one method of each before a second of any: never in the order of their
// names, and no pack he did not choose.
export function methodPointers(folder, state, project, learned = [], chosen = []) {
  const settings = approvedSettings(folder, state, project);
  const n = Number(settings.methods_per_run);
  const dial = settings.methods_per_run !== undefined && Number.isSafeInteger(n) && n >= 0 ? n : 3;
  const states = packsState(folder, state, project);
  const each = chosen.map((name) => pointersOf(states.filter((p) => p.name === name), Infinity));
  const most = Math.max(0, ...each.map((x) => x.length));
  const packs = Array.from({ length: most }, (_, i) => each.map((x) => x[i])).flat()
    .filter(Boolean);
  const fresh = learned.filter((m) => !m.stale);
  return [...fresh, ...packs, ...learned.filter((m) => m.stale)].slice(0, dial);
}

// ---------- the packs an idea works under (S7, rulings after the real host) ----------
// The person's choice is policy/idea-packs/<idea>.md, written only on the board (S2 §19: never by
// a line he typed, which can name a pack he rejects), and recorded approved, so a host's write
// (refused under policy/) or a hand edit chooses nothing. The model may only propose: its
// proposal is a record in the idea's folder, shown on the board for his yes.

export const IDEA_PACKS = join('policy', 'idea-packs');
const IDEA = /^[0-9A-HJKMNP-TV-Z]{26}$/;

// The packs the person chose for an idea, in his order: the names in its approved file.
export function chosenPacks(folder, state, idea) {
  if (!IDEA.test(idea ?? '')) return [];
  const rel = `${IDEA_PACKS}/${idea}.md`;
  try {
    const bytes = readFileSync(join(folder, rel));
    if (!isApproved(state, join(folder, rel), sha256hex(bytes))) return [];
    const { header } = parseRecord(bytes.toString('utf8'), rel);
    if (header.get('type') !== 'packs' || header.get('idea') !== idea) return [];
    return list(header.get('packs'));
  } catch {
    return [];
  }
}

// The names given, each a pack loaded for the idea's project (pinned, on, not turned off there),
// without repeats; refused in a sentence for one that is not.
export function choosable(folder, state, project, given) {
  const names = Array.isArray(given) ? given.map((x) => String(x).trim()) : list(given);
  const loaded = packsState(folder, state, project).filter((p) => p.loaded).map((p) => p.name);
  const bad = names.find((n) => !loaded.includes(n));
  if (bad) {
    throw new Plain(`${bad} is not a pack pinned and on for this idea, so it cannot be chosen; ` +
      `the ones that can are: ${loaded.join(', ') || 'none yet (pin one on the board first)'}.`);
  }
  return [...new Set(names)];
}

// The person's choice for an idea, written and recorded approved. Answers its path and sha256.
export function writeIdeaPacks(folder, state, idea, names) {
  const rel = `${IDEA_PACKS}/${idea}.md`;
  const header = new Map(Object.entries({
    id: newId(),
    type: 'packs',
    format: FORMAT,
    created: now(),
    source: 'user',
    idea,
    packs: names.join(', '),
  }));
  const text = formatRecord(header, '\nThe packs this idea works under, chosen by the person. ' +
    'Wink offers their methods to the idea, and no other pack\'s.\n');
  writeAtomic(join(folder, rel), text);
  return { path: rel, sha256: approveFile(state, join(folder, rel), sha256hex(text)) };
}

// The model's newest proposal for an idea, while its record is as Wink wrote it: the names, or
// null.
export function proposedPacks(folder, lines, idea) {
  const made = lines.findLast((l) => l.kind === 'record.written' && l.body?.type === 'packs' &&
    l.body?.idea === idea && l.body?.by === 'wink_record');
  if (!made) return null;
  try {
    const bytes = readFileSync(join(folder, made.body.path));
    return sha256hex(bytes) === made.body.file_sha256 ? made.body.proposed : null;
  } catch {
    return null;
  }
}

// What the status answer says of an idea's packs: the ones it works under, the pinned ones it
// could, the model's proposal still waiting, and each chosen pack's hand steps with their IDs.
export function ideaPacks(folder, state, idea, project, lines) {
  const states = packsState(folder, state, project).filter((p) => p.loaded);
  const chosen = chosenPacks(folder, state, idea).filter((n) => states.some((p) => p.name === n));
  const proposed = proposedPacks(folder, lines, idea);
  const waiting = proposed && proposed.join() !== chosen.join() ? proposed : null;
  const steps = chosen.flatMap((n) => stepsIn(states.find((p) => p.name === n).parts['By hand'])
    .map((s) => ({ id: s.id, pack: n, text: s.text })));
  return {
    works_under: chosen,
    could_choose: states.map((p) => p.name).filter((n) => !chosen.includes(n)),
    ...(waiting ? { proposed: waiting } : {}),
    steps,
  };
}

// wink_record op packs: the model proposes the packs an idea works under. It only proposes (S2
// §19): the person chooses on the board's packs page, and a `said` line is not taken as a choice,
// since "do not use X" names X as surely as "use X" does.
export function proposePacks(args, ctx) {
  const { dir } = ctx.folder();
  const idea = ideaNamed(dir, { idea: args.idea });
  if (!idea) throw new Plain('op packs takes idea, the ID wink_record gave the idea.');
  const project = /^projects\/([^/]+)\//.exec(idea.path)[1];
  const names = choosable(dir, ctx.state, project, args.packs);
  if (!names.length) {
    throw new Plain('op packs takes packs: the names of one or more pinned packs.');
  }
  return proposeOnly(ctx, dir, idea, names);
}

// The model's proposal, a record in the idea's folder, logged as wink_record logs every record.
function proposeOnly(ctx, dir, idea, names) {
  const rel = `${idea.path}/packs.md`;
  const header = new Map(Object.entries({ id: newId(), type: 'packs', format: FORMAT,
    created: now(), source: 'model', idea: idea.id, packs: names.join(', ') }));
  const text = formatRecord(header, '\nWink proposed these packs for this idea. The packs it ' +
    'works under are the ones the person chose on the board, which wink_status gives under ' +
    'packs, works_under.\n');
  writeAtomic(join(dir, rel), text);
  ctx.log({ source: 'model', stamp: 'guessed', kind: 'record.written', ref: header.get('id'),
    body: { path: rel, file_sha256: ctx.keep(Buffer.from(text, 'utf8')), type: 'packs',
      by: 'wink_record', idea: idea.id, proposed: names } });
  return {
    idea: idea.id,
    proposed: names,
    said: 'Nothing is chosen yet: the person chooses on the board\'s packs page, and only there. ' +
      'Tell them which you proposed, and why.',
  };
}

// The kinds of thing the loaded packs add (S7 §4), each marked with its pack's name, for the map.
export const packKinds = (folder, state) => packsState(folder, state)
  .filter((p) => p.loaded)
  .flatMap((p) => p.kinds.map((k) => ({ ...k, pack: p.name })));

// Whether a host's read of `at` (a path in the folder, with /) takes in a pack that does not count
// as Wink's own: one not loaded, or loaded but not as it shipped. `many`: a search, which reads
// every pack below the place it names.
export function readsPack(folder, state, at, many = false) {
  const one = /^packs\/([^/]+)/.exec(at)?.[1];
  if (!one && !(many && (at === '' || at === 'packs'))) return false;
  const ours = (p) => p.loaded && p.shipped;
  const states = packsState(folder, state);
  return one
    ? !states.some((p) => p.name === one && ours(p))
    : states.some((p) => !ours(p));
}

// ---------- what the gate hands pack/share/ for methods (S7 §6, §7, §9) ----------
// The share reads packs and methods only; what lies elsewhere (the person's words, a run's reads,
// a source's bytes, the state directory's heads) the gate reads here and hands over.

// When each path in the folder was last opened by a run, from the runs' own manifests (stage 3
// §7, `read` entries): a Map of path to milliseconds.
export function runReads(folder) {
  const dir = join(folder, 'log', 'runs');
  const out = new Map();
  for (const name of filesIn(dir).filter((n) => n.endsWith('.jsonl'))) {
    for (const raw of readFileSync(join(dir, name), 'utf8').split('\n')) {
      const e = jsonLine(raw);
      const at = Date.parse(e?.at ?? '');
      if (e?.what !== 'read' || typeof e.path !== 'string' || Number.isNaN(at)) continue;
      out.set(e.path, Math.max(out.get(e.path) ?? 0, at));
    }
  }
  return out;
}
const filesIn = (dir) => {
  try {
    return readdirSync(dir).sort();
  } catch {
    return [];
  }
};
const jsonLine = (raw) => {
  try {
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

// The files the person placed in inbox/imports/ for the board to adopt (S7 rulings), by name.
export const importNames = (folder) => filesIn(join(folder, 'inbox', 'imports'))
  .filter((n) => !n.startsWith('.'));

// The sources `wink import` filed (their from is import:<name>): [{ id, from }], newest last.
export function importSources(folder, lines) {
  return lines.filter((l) => l.kind === 'record.written' && l.body?.type === 'source' &&
    l.body?.by === 'wink_record').flatMap((l) => {
    try {
      const from = parseRecord(readFileSync(join(folder, l.body.path), 'utf8')).header.get('from');
      return String(from).startsWith('import:') ? [{ id: l.ref, from }] : [];
    } catch {
      return [];
    }
  });
}

// A source filed by wink_record (S6 §2) and its bytes, kept beside it, when they still hash to
// the sha256 its record names: { id, path, bytes, sha256 }. Refused in a sentence otherwise.
export function sourceBytes(folder, lines, id) {
  const made = lines.find((l) => l.kind === 'record.written' && l.ref === id &&
    l.body?.type === 'source' && l.body?.by === 'wink_record');
  const at = /^projects\/[a-z0-9][a-z0-9-]*\/sources\/[0-9A-HJKMNP-TV-Z]{26}\.md$/
    .exec(made?.body?.path ?? '')?.[0];
  if (!at) throw new Plain(`There is no source ${id} filed by Wink in this folder.`);
  let bytes;
  let header;
  try {
    header = parseRecord(readFileSync(join(folder, at), 'utf8'), at).header;
    bytes = readFileSync(join(folder, at.replace(/\.md$/, '')));
  } catch {
    throw new Plain(`The source ${id} can no longer be read whole, so nothing was adopted.`);
  }
  if (sha256hex(bytes) !== header.get('sha256')) {
    throw new Plain(`The source ${id}'s bytes changed since Wink filed them, so nothing was ` +
      'adopted.');
  }
  return { id, path: at, bytes, sha256: header.get('sha256') };
}

// The person's pin, from the board: the pack's identity and every file it holds, recorded
// approved, as the board records a grant it writes. Answers the file's path and sha256.
export function writePin(folder, state, pack, on) {
  const rel = `${PINS}/${pack.name}.md`;
  const header = new Map(Object.entries({
    id: newId(),
    type: 'pin',
    format: FORMAT,
    created: now(),
    source: 'user',
    pack: pack.name,
    sha256: pack.identity,
    on: on ? 'yes' : 'no',
  }));
  const rows = pack.files.map((f) => `| ${f.path} | ${f.mode} | ${f.bytes} | ${f.sha256} |`);
  const body = ['', 'Pinned by the person on the board: this pack loads while its files are ' +
    'exactly these.', '', '| file | mode | bytes | sha256 |', '|---|---|---|---|', ...rows, ''];
  const text = formatRecord(header, body.join('\n'));
  writeAtomic(join(folder, rel), text);
  return { path: rel, sha256: approveFile(state, join(folder, rel), sha256hex(text)) };
}

// A pack copied from the plugin, whole, its modes kept, replacing what was there only through a
// rename, so a reader never sees half a pack.
function copyPack(from, to) {
  // beside it, under a name no pack can have, so loading never takes it for one
  const fresh = join(dirname(to), `.${basename(to)}.${process.pid}.new`);
  const old = join(dirname(to), `.${basename(to)}.${process.pid}.old`);
  mkdirSync(dirname(to), { recursive: true });
  cpSync(from, fresh, { recursive: true, errorOnExist: true, force: false });
  if (existsSync(to)) renameSync(to, old);
  renameSync(fresh, to);
  rmSync(old, { recursive: true, force: true });
}

// The first-party packs into a folder (S7 §4): all of them at `wink init` (`fresh`), and at each
// gate's start, an update's. The folder's kit/packs/ keeps the copy last shipped to it. A pack
// whose shipped bytes differ from that copy is copied again into packs/<name>/ only while the
// person left that copy as it came, and then stays unloaded until he pins it again; a pack newly
// shipped is copied in, unpinned. A pack he copied in by hand is never touched. Answers the names.
export function copyShipped(folder, { fresh = false } = {}) {
  const copied = [];
  for (const name of dirsIn(join(KIT, 'packs'))) {
    const shipped = join(KIT, 'packs', name);
    const last = join(folder, 'kit', 'packs', name);
    const live = join(folder, 'packs', name);
    const now = packIdentity(shipped);
    const was = existsSync(last) ? packIdentity(last) : null;
    const untouched = existsSync(live) ? packIdentity(live) === was : was === null;
    if (fresh || (was !== now && untouched)) {
      copyPack(shipped, live);
      copied.push(name);
    }
    if (was !== now) copyPack(shipped, last);
  }
  return copied;
}
