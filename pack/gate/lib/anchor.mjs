// The anchor: what the state directory keeps outside the folder (CONTRACT section 6).
// The saved folder and the heads (piece P2); policy.json, the hashes of the policy files the
// person approved, and the freeze (piece P3). A policy file whose bytes do not hash to what
// policy.json records is "changed outside the board", and the gate never acts on it.

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { stateDir } from './paths.mjs';
import { sha256hex } from './canonical.mjs';
import { DEFAULTS, moneyUnit, parseRecord } from './folder.mjs';

// Write a new file beside the old one, then rename it over: a reader never sees half a file.
export function writeAtomic(file, text) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, file);
}

export function saveFolder(folder, state = stateDir()) {
  writeAtomic(join(state, 'folder'), folder + '\n');
}

// A head is { folder, seq, hash }: `folder` (beyond the CONTRACT's seq and hash) keeps a
// state directory that has served two folders from mixing their heads.
export function writeHead(state, writer, head) {
  writeAtomic(join(state, 'heads', writer), JSON.stringify(head) + '\n');
}

// Every head that belongs to this folder, by writer ID. A head that cannot be read maps to
// null: heads are replaced whole, so only a hand or a failing disk leaves one like that.
export function readHeads(state, folder) {
  const dir = join(state, 'heads');
  const heads = new Map();
  let names = [];
  try {
    names = readdirSync(dir);
  } catch {
    return heads;
  }
  for (const name of names) {
    if (name.endsWith('.tmp')) continue;
    try {
      const head = JSON.parse(readFileSync(join(dir, name), 'utf8'));
      if (head.folder === folder) heads.set(name, head);
    } catch {
      heads.set(name, null);
    }
  }
  return heads;
}

// ---------- policy.json ----------
// { "<real path of a file under policy/>": "<sha256 the person approved>" }

const policyKey = (file) => realpathSync(file); // two spellings of one file share one approval

// A policy.json that cannot be read approves nothing.
export function readPolicy(state) {
  try {
    return JSON.parse(readFileSync(join(state, 'policy.json'), 'utf8'));
  } catch {
    return {};
  }
}

// Records the file's bytes as approved, replacing policy.json whole, and returns their hash. The
// board passes the hash of exactly the bytes the person looked at, so a change after that is not
// approved with them; without one, the file's present bytes are approved.
export function approveFile(state, file, sha = sha256hex(readFileSync(file))) {
  const policy = readPolicy(state);
  policy[policyKey(file)] = sha;
  writeAtomic(join(state, 'policy.json'), JSON.stringify(policy, null, 2) + '\n');
  return sha;
}

export function isApproved(state, file, sha) {
  try {
    return readPolicy(state)[policyKey(file)] === sha;
  } catch {
    return false;
  }
}

// Files under the folder's policy/ whose bytes are not the ones approved, relative to the folder.
export function changedOutside(state, folder) {
  const found = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, e.name);
      if (e.isDirectory()) walk(file);
      else if (e.isFile() && !isApproved(state, file, sha256hex(readFileSync(file)))) {
        found.push(relative(folder, file));
      }
    }
  };
  walk(join(folder, 'policy'));
  return found;
}

// A policy file's header as an object, only while its bytes are the ones the person approved.
function approvedHeader(folder, state, rel) {
  const file = join(folder, rel);
  try {
    const bytes = readFileSync(file);
    if (!isApproved(state, file, sha256hex(bytes))) return {};
    return Object.fromEntries(parseRecord(bytes.toString('utf8'), rel).header);
  } catch {
    return {};
  }
}

// The scope ladder (S7 §3, and the rulings of 11 December 2026): which way each setting is
// stricter, so a project's own file can only make a thing stricter for its ideas, never freer.
// `global`: read from the whole folder's settings only, as is any key this table does not name.
export const STRICTER = {
  // a number that caps: lower
  ...Object.fromEntries([
    'acts_per_day', 'acts_per_week', 'run_acts', 'night_runs', 'night_acts', 'methods_per_run',
    'idea_attempts_per_day', 'attempt_minutes', 'run_turns', 'run_minutes', 'runs_at_once',
    'plan_week_stop',
  ].map((k) => [k, 'lower'])),
  // money that caps: the lower amount, in one currency
  money_per_day: 'money',
  money_per_week: 'money',
  // a number where more is the stricter: a longer wait before a held act goes, a higher floor
  // under a price, more quietly filed arrivals put before the person each week
  outbox_delay_minutes: 'higher',
  price_floor_pct: 'higher',
  sample_size: 'higher',
  // on or off: off
  profile: 'off',
  // the board opening by itself when something waits (the owner's answer 7)
  board_opens_by_itself: 'off',
  // a list that allows: the two lists' common entries
  host_tools_allowed: 'common',
  unseen_targets: 'common',
  // a list that forbids: both lists joined
  packs_off: 'joined',
  // no direction: the project's value
  run_model: 'project',
  night_window: 'project',
  night_split: 'project',
  // where things go, and what the machine syncs: the whole folder's only
  backup_to: 'global',
  // the unit money is counted in: the whole folder's only, so a project names no other (the
  // owner's answer 8)
  money_unit: 'global',
  export_to: 'global',
  synced_places: 'global',
};
// The value a setting has while the folder's file does not set it, for the ladder's comparison.
const UNSET = { methods_per_run: '3', profile: 'off', board_opens_by_itself: 'on' };
const items = (v) => String(v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
// A money limit as [amount, unit]: a limit that names no unit is in the folder's, `unit`.
const money = (v, unit) => {
  const m = /^(\d+(?:\.\d+)?)(?:\s*([A-Za-z]{3,5}))?$/.exec(String(v ?? '').trim());
  return m && [Number(m[1]), m[2] ?? unit];
};

// The stricter of the folder's value `g` and a project's `p` for one key, by its direction.
// `unit`: the folder's money unit, or null (the owner's answer 8).
function ladder(direction, g, p, unit = null) {
  const [gn, pn] = [Number(g), Number(p)];
  const numbers = g !== '' && p !== '' && Number.isFinite(gn) && Number.isFinite(pn);
  if (direction === 'lower') return numbers && pn < gn ? p : g;
  if (direction === 'higher') return numbers && pn > gn ? p : g;
  if (direction === 'money') {
    const [a, b] = [money(g, unit), money(p, unit)];
    return a && b && a[1] === b[1] && b[0] < a[0] ? p : g;
  }
  if (direction === 'off') return g === 'off' || p === 'off' ? 'off' : g;
  if (direction === 'common') return items(g).filter((x) => items(p).includes(x)).join(', ');
  if (direction === 'joined') return [...new Set([...items(g), ...items(p)])].join(', ');
  return direction === 'project' ? p : g;
}

// The effective settings (S7 §3): the folder's approved settings.md, and, for a project, each key
// its own approved policy/projects/<project>.md sets, taken only where the table lets it be the
// stricter. An idea is never a scope. Every caller that knows its project passes it.
export function approvedSettings(folder, state, project) {
  const global = approvedHeader(folder, state, join('policy', 'settings.md'));
  if (typeof project !== 'string' || !/^[A-Za-z0-9][\w.-]*$/.test(project)) return global;
  const own = approvedHeader(folder, state, join('policy', 'projects', `${project}.md`));
  const out = { ...global };
  const { unit } = moneyUnit(global);
  for (const [key, value] of Object.entries(own)) {
    const direction = STRICTER[key];
    if (!direction || direction === 'global') continue;
    const base = global[key] ?? UNSET[key] ?? DEFAULTS[key] ?? '';
    out[key] = ladder(direction, String(base).trim(), String(value).trim(), unit);
  }
  return out;
}

// The settings that bind an act several projects could claim (S2 §19): each key the stricter of
// every project's effective value, by the same table; the folder's own with none.
export function strictest(folder, state, projects = []) {
  const sets = projects.map((p) => approvedSettings(folder, state, p));
  if (!sets.length) return approvedSettings(folder, state);
  return sets.reduce((a, b) => {
    const out = { ...a };
    for (const [key, direction] of Object.entries(STRICTER)) {
      if (direction === 'global' || (a[key] === undefined && b[key] === undefined)) continue;
      const base = (v) => String(v ?? UNSET[key] ?? DEFAULTS[key] ?? '').trim();
      out[key] = ladder(direction, base(a[key]), base(b[key]), moneyUnit(a).unit);
    }
    return out;
  });
}

// What `wink init` records (CONTRACT section 12): the two policy files the gate wrote itself,
// and, when the state directory names no folder yet, the new folder.
export function recordNewFolder(folder, state = stateDir()) {
  for (const name of ['settings.md', 'hard-list.md']) {
    approveFile(state, join(folder, 'policy', name));
  }
  if (!existsSync(join(state, 'folder'))) saveFolder(realpathSync(folder), state);
}

// The freeze is a file named `frozen` in the state directory, set and lifted on the board.
export const isFrozen = (state) => existsSync(join(state, 'frozen'));

// Tries to enter the board that it refused (S2, after the yes reading): counted per day in the
// state directory's `board-refused`, "<yyyy-mm-dd> <count>", never a log line each.
const pad = (n) => String(n).padStart(2, '0');
const dayOf = (at) => {
  const d = new Date(at);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
export function refusedToday(state, at = Date.now()) {
  let text;
  try {
    text = readFileSync(join(state, 'board-refused'), 'utf8');
  } catch {
    return 0;
  }
  const [day, count] = text.trim().split(' ');
  return day === dayOf(at) && /^\d+$/.test(count ?? '') ? Number(count) : 0;
}
export function countRefused(state, at = Date.now()) {
  const count = refusedToday(state, at) + 1;
  writeAtomic(join(state, 'board-refused'), `${dayOf(at)} ${count}\n`);
}
