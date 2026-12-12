// Effect class per call (S2 §3). Each outside tool has a manifest, pack/kit/tools/<name>.json,
// whose `classify` rows are tried in order: the first whose `when` holds decides, and its number
// from 1 is logged as `rule`. A row's `then` is a class { restore, seen, egress }, "knock", or
// { hard: <verb> }.
// Also readTable, the one reader of markdown pipe tables, which stage 3's schema uses.

import { readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { KIT } from './folder.mjs';
import { targetMatches } from './decide.mjs';

// The one lookup from a target's scheme to its tool: kit/tools/<name>.json and
// pack/reach/<name>.mjs (the backup's adapter is pack/bench/backup.mjs, S5 §10).
// The store's tool (S6 §10, as ruled after S6.9) is `store`, read only. A pack's own tool is not
// here: its manifest names its adapter, and the gate keeps no entry per pack (S7 rulings).
export const TOOL_FOR = {
  'test:': 'test',
  'gh:': 'github-file',
  'file:': 'backup',
  'store:': 'store',
  // S7 §5: a bench proposal carried back as a branch of a repository on this computer
  'repo:': 'local-repo',
  // S7 §7 and its rulings: an exported method copied to a folder, under the backup's rule
  'export:': 'export',
};
const RESTORE = ['restorable', 'compensable', 'neither'];
// A row naming made-by-wink also holds for made-this-run, which is the narrower fact.
const OBJECTS = {
  'made-this-run': ['made-this-run'],
  'made-by-wink': ['made-this-run', 'made-by-wink'],
  'existed-before': ['existed-before'],
};

// The tool a target's scheme names: { name, manifest }, manifest null when its file does not parse.
// Null when no tool has that scheme or its manifest is missing: such a call is denied.
export function toolFor(target) {
  const scheme = /^[a-z][a-z0-9+.-]*:/.exec(target)?.[0];
  // a scheme no tool has names no file: never kit/tools/undefined.json
  if (!scheme || !Object.hasOwn(TOOL_FOR, scheme)) return null;
  const name = TOOL_FOR[scheme];
  let text;
  try {
    text = readFileSync(join(KIT, 'tools', `${name}.json`), 'utf8');
  } catch {
    return null;
  }
  try {
    return { name, manifest: JSON.parse(text) };
  } catch {
    return { name, manifest: null };
  }
}

// Who made the target, from the log alone: a confirmed, not undone effect whose capture found
// nothing there. This session's: made-this-run; another's: made-by-wink; else existed-before.
export function objectFact(lines, target, session) {
  const effects = lines.filter((l) => l.kind === 'effect');
  const confirmed = effects.filter((l) => l.body.state === 'confirmed');
  const done = new Set(confirmed.map((l) => l.body.key));
  const undone = new Set(confirmed.map((l) => l.body.undoes).filter(Boolean));
  const makers = effects.filter((l) => l.body.state === 'intended' &&
    l.body.target === target &&
    !l.body.undoes &&
    l.body.capture?.exists === false &&
    done.has(l.body.key) &&
    !undone.has(l.body.key));
  if (session && makers.some((l) => l.body.session === session)) return 'made-this-run';
  return makers.length ? 'made-by-wink' : 'existed-before';
}

// The full path a target names, for the two tools that write to a place on this computer: a
// backup's file: and an export's export: (S7 rulings: "an export follows the backup's rule").
const PLACE = /^(?:file|export):(\/.*)$/;

// The gate's own list of adapters that live outside pack/reach/, by tool name, as paths under the
// pack: the backup's reads the whole folder (S5 §10); the repository tool's runs git, so it lives
// with the bench (S7, "Rulings on the last pieces"). Every other tool's is pack/reach/<name>.mjs.
export const ADAPTER_AT = {
  backup: 'bench/backup.mjs',
  'local-repo': 'bench/local-repo.mjs',
};
// The module of a tool's adapter, as an address to import.
export const adapterUrl = (name) =>
  new URL(`../../${ADAPTER_AT[name] ?? `reach/${name}.mjs`}`, import.meta.url).href;

// A place target's path as given and as its real path, each with a closing /, so a pattern
// `<place>/*` holds for the place itself and for everything inside it.
function pathsOf(target) {
  const given = PLACE.exec(target)?.[1];
  if (!given) return [];
  let real = given;
  try {
    real = realpathSync(given);
  } catch {
    // not there: the path as given
  }
  return [...new Set([given, real])].map((p) => (p.endsWith('/') ? p : `${p}/`));
}

// Whether the target matches a pattern in the named setting, patterns separated by commas. A
// pattern that is a path (it starts with /, as synced_places' do, S5 §10) is matched against a
// place target's path.
export const listedIn = (settings, target) => (name) =>
  String(settings[name] ?? '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
    .some((p) => targetMatches(p, target) ||
      (p.startsWith('/') && pathsOf(target).some((x) => targetMatches(p, x))));

// Whether a place target is the place a setting names, both read as full paths (the ruling of 10
// December 2026, "Where a backup may go": backup_to is the one place a model's backup is free;
// export_to the one place an export is, by stage 7's rulings).
export const placeIs = (settings, target) => (name) => {
  const set = String(settings[name] ?? '').trim();
  const given = PLACE.exec(target)?.[1];
  return Boolean(set && given) && resolve(set) === resolve(given);
};

// The sentence the board and `wink backup` say when a place lies under a synced folder, or null.
export function syncNote(settings, place, what = 'a backup') {
  const synced = listedIn(settings, `file:${place}`)('synced_places');
  if (!synced) return null;
  let product = 'a sync service';
  if (/com~apple~CloudDocs/.test(place)) product = 'iCloud Drive';
  else if (/dropbox/i.test(place)) product = 'Dropbox';
  else if (/google ?drive/i.test(place)) product = 'Google Drive';
  return `This folder is copied to ${product} by your Mac, so ${what} there leaves this computer.`;
}

// The first row whose `when` holds, read: { rule, cls } or { rule, knock } or { rule, hard }; null
// when none holds. A fact the gate does not know never holds; a `then` it cannot read knocks.
export function classify(manifest, call, facts) {
  const rows = Array.isArray(manifest?.classify) ? manifest.classify : [];
  const holds = ([k, v]) => {
    if (k === 'verb') return v === call.verb;
    if (k === 'target') return typeof v === 'string' && targetMatches(v, call.target);
    if (k === 'listed') return facts.listed(v);
    if (k === 'place') return Boolean(facts.place?.(v));
    if (k === 'by') return v === facts.by;
    if (k === 'object') return (OBJECTS[v] ?? []).includes(facts.object);
    return false;
  };
  const i = rows.findIndex((r) => Object.entries(r?.when ?? {}).every(holds));
  if (i < 0) return null;
  const then = rows[i].then;
  if (typeof then?.hard === 'string') return { rule: i + 1, hard: then.hard };
  if (!RESTORE.includes(then?.restore) ||
      typeof then.seen !== 'boolean' ||
      typeof then.egress !== 'boolean') {
    return { rule: i + 1, knock: true };
  }
  return { rule: i + 1, cls: { restore: then.restore, seen: then.seen, egress: then.egress } };
}

// A restriction always wins (S3 §9, and stage 7's rulings of 11 December 2026). The kit's schema
// gives each kind of act a default class; a pack's row may class a call of that kind only as
// strictly or more, and where the two differ, the stricter holds, field by field. A verb no kind
// names has no default, so a pack's row for it is classed at worst. The kit's own manifests are
// held to their rows, as stage 2 built them.
const WORST = { restore: 'neither', seen: true, egress: true };
export function kindClass(verb) {
  const text = readFileSync(join(KIT, 'schema.md'), 'utf8');
  const row = readTable(text).rows.find((r) => r.kind === verb);
  if (!row || !RESTORE.includes(row.restore)) return null;
  return { restore: row.restore, seen: row.seen !== 'no', egress: row.egress !== 'no' };
}
export const stricter = (a, b) => ({
  restore: RESTORE[Math.max(RESTORE.indexOf(a.restore), RESTORE.indexOf(b.restore))],
  seen: a.seen || b.seen,
  egress: a.egress || b.egress,
});
export function floored(hit, verb) {
  if (!hit?.cls) return hit;
  return { ...hit, cls: stricter(hit.cls, kindClass(verb) ?? WORST) };
}

// The same floor for what a pack's manifest says beyond its rows (S7, "Rulings after the cases
// were written", 11 December 2026): it may make an act count for more or be undone for longer,
// never count for less or claim an undo its adapter does not have. A spend always counts as money,
// in the manifest's unit or, where it names none, a unit no money limit holds, so it meets every
// one.
export function floorManifest(m, canUndo) {
  const real = typeof m?.consumes === 'string' && !['', 'none'].includes(m.consumes.trim());
  const spends = real && !Array.isArray(m.spends)
    ? m.spends
    : [...new Set([...(real ? m.spends : []), 'spend'])];
  return {
    ...m,
    consumes: real ? m.consumes : 'an unstated unit',
    spends,
    undo_window_minutes: canUndo ? m.undo_window_minutes : 0,
  };
}

// A markdown pipe table as { columns, rows }, each row an object keyed by the header's cells.
export function readTable(text) {
  const lines = text.split('\n').filter((l) => /^\s*\|.*\|\s*$/.test(l));
  const cells = (l) => l.trim().slice(1, -1).split('|').map((c) => c.trim());
  const columns = lines.length ? cells(lines[0]) : [];
  const body = lines.slice(1).filter((l) => !/^\s*\|[\s:|-]+\|\s*$/.test(l));
  return {
    columns,
    rows: body.map((l) => Object.fromEntries(cells(l).map((c, i) => [columns[i], c]))),
  };
}
