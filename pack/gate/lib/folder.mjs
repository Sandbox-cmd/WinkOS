// The person's Wink folder (CONTRACT section 4): `wink init`, record headers that keep keys the
// gate does not know and refuse a format it does not know, and reading the grant files.
// Deciding what a grant allows is piece P3's work, not this module's.

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { newId, now } from './ids.mjs';
import { Plain } from './paths.mjs';
import { sha256hex } from './canonical.mjs';
import { seedFolder } from '../../work/records.mjs';
import { RUN_SETTINGS } from '../../run/view.mjs';
import { copyShipped } from './packs.mjs';
import { VERSION } from './version.mjs';

export const FORMAT = '1';
export const KIT = fileURLToPath(new URL('../../kit/', import.meta.url));
const DIRS = [
  'packs',
  'methods',
  'you',
  'log',
  'inbox',
  'outbox',
  'projects',
  'handovers',
  'index',
  'policy/grants',
];
export const HARD_LIST = [
  'type-password',
  'accept-terms',
  'create-account',
  'change-wink-permissions',
  'delete-preexisting',
];
// The limits of S2 §6 as `wink init` writes them; the gate falls back to these when one is
// unreadable. Money is 0 with no currency: the unit is the person's to set, as `money_unit` (the
// owner's answer 8, 11 December 2026).
export const LIMITS = {
  acts_per_day: '10',
  acts_per_week: '40',
  money_per_day: '0',
  money_per_week: '0',
  run_acts: '5',
  idea_attempts_per_day: '12',
  attempt_minutes: '240',
  outbox_delay_minutes: '10',
  unseen_targets: '',
  // S6 §8: budgets for standing work. The gate counts night_acts and hands price_floor_pct to an
  // adapter in `call`; pack/attend/ reads the others through ctx.settings().
  night_window: '23:00-07:00',
  night_runs: '4',
  night_acts: '3',
  night_split: '60, 25, 15',
  sample_size: '5',
  price_floor_pct: '10',
};
// A new folder's settings (S5 §8), each a header key of policy/settings.md as `wink init` writes
// it: nothing allowed for other servers' tools, the limits above, the runner's five (S4 §6) and no
// place to back up to (S5 §10). `profile` is not written: absent means off (S3 §8, S5 rulings);
// nor is `board_opens_by_itself`: absent means on (the owner's answer 7, 11 December 2026); nor is
// `money_unit`: absent means none chosen yet (the owner's answer 8).
export const DEFAULTS = {
  host_tools_allowed: '',
  ...LIMITS,
  ...RUN_SETTINGS,
  backup_to: '',
};
export const ABSENT_MEANS = { profile: 'off', board_opens_by_itself: 'on', money_unit: '' };

// A money unit as the board takes it: a short code of three to five letters, upper-cased.
export const UNIT = /^[A-Z]{3,5}$/;
// What a manifest's `consumes` says for a tool with no unit of its own, such as the kit's generic
// store: it spends in the folder's unit, whichever the person chose (the owner's answer 8).
export const FOLDER_UNIT = 'folder';
// The folder's money unit (the owner's answer 8): `money_unit` as set on the board; else, for a
// folder written before that ruling, the unit its money limits were written in (a code after the
// amount), read as it stands and never rewritten; else none. `from` names the setting it came from.
export function moneyUnit(settings = {}) {
  const set = String(settings.money_unit ?? '').trim();
  if (UNIT.test(set)) return { unit: set, from: 'money_unit' };
  for (const key of ['money_per_day', 'money_per_week']) {
    const old = String(settings[key] ?? '').trim().split(/\s+/)[1];
    if (old) return { unit: old, from: key };
  }
  return { unit: null, from: null };
}
// The most a money limit lets go, as a number in the folder's unit: its amount where the folder
// has a unit and the limit names none or that one; 0 where the folder has none, or the limit is
// written in another unit, since Wink never converts.
export function moneyMost(settings, key) {
  const [amount, written] = String(settings[key] || LIMITS[key]).trim().split(/\s+/);
  const { unit } = moneyUnit(settings);
  const most = Number(amount);
  return unit && (written ?? unit) === unit && Number.isFinite(most) ? most : 0;
}

// The person's synced folders (S5 §10), where macOS keeps them today, each ending `*`: iCloud
// Drive, and every Dropbox and Google Drive folder under CloudStorage or at the top of home.
export function syncedPlaces(home = homedir()) {
  const cloud = join(home, 'Library', 'CloudStorage');
  const under = (d, re) => {
    try {
      return readdirSync(d).filter((n) => re.test(n)).sort().map((n) => join(d, n));
    } catch {
      return [];
    }
  };
  const found = [
    join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs'),
    ...under(cloud, /^(Dropbox|GoogleDrive)/),
    ...under(home, /^(Dropbox|Google Drive)$/),
  ];
  return found.filter((p) => existsSync(p)).map((p) => `${p}/*`);
}

// A header is the block between two `---` lines, one `key: value` per line. Keys stay in order.
export function parseRecord(text, name = 'the record') {
  const lines = text.split(/\r?\n/);
  const end = lines.indexOf('---', 1);
  if (lines[0] !== '---' || end < 0) {
    throw new Plain(`${name} does not start with a header between two --- lines.`);
  }
  const header = new Map();
  for (const line of lines.slice(1, end)) {
    const m = /^([^:\s][^:]*):\s?(.*)$/.exec(line);
    if (!m) {
      throw new Plain(`${name} has a header line that is not "key: value": ` +
        `${JSON.stringify(line)}.`);
    }
    header.set(m[1], m[2]);
  }
  return { header, body: lines.slice(end + 1).join('\n') };
}

export function formatRecord(header, body = '') {
  const lines = [...header].map(([k, v]) => `${k}: ${v}`);
  return ['---', ...lines, '---', body].join('\n');
}

export function checkFormat(header, name) {
  const format = header.get('format');
  if (format !== FORMAT) {
    throw new Plain(`${name} says format ${format ?? '(none)'}, ` +
      `and this gate reads only format ${FORMAT}, ` +
      'so Wink will not act in this folder until a gate that knows that format is installed.');
  }
}

function newHeader(type, extra = {}) {
  return new Map(Object.entries({
    id: newId(),
    type,
    format: FORMAT,
    created: now(),
    source: 'gate',
    ...extra,
  }));
}

// The kit's version (stage 8: one version, read from one place). The pack's own kit is the
// release's version. A folder's copy is byte for byte the kit it came from, so its version is the
// one its KIT.md names (kits before 1.0.0 named one), or else the one WINK.md recorded at init.
export function kitVersion(kit = KIT) {
  if (kit === KIT) return VERSION;
  const own = parseRecord(readFileSync(join(kit, 'KIT.md'), 'utf8'), 'the kit\'s KIT.md')
    .header.get('version');
  if (own) return own;
  const wink = readFileSync(join(kit, '..', 'WINK.md'), 'utf8');
  return parseRecord(wink, 'WINK.md').header.get('kit');
}

// A Wink folder is one whose WINK.md has a header saying `type: folder`.
export function isWinkFolder(dir) {
  try {
    return parseRecord(readFileSync(join(dir, 'WINK.md'), 'utf8')).header.get('type') === 'folder';
  } catch {
    return false;
  }
}

// The folder, read and checked: its real path (so two spellings of one folder share their
// heads) and its WINK.md header, or a plain refusal.
export function openFolder(path) {
  const file = join(path, 'WINK.md');
  if (!existsSync(file)) throw new Plain(`${path} is not a Wink folder: it has no WINK.md.`);
  const { header } = parseRecord(readFileSync(file, 'utf8'), file);
  checkFormat(header, 'The folder\'s WINK.md');
  return { dir: realpathSync(path), header };
}

function copyTree(from, to) {
  mkdirSync(to, { recursive: true });
  for (const e of readdirSync(from, { withFileTypes: true })) {
    if (e.isDirectory()) copyTree(join(from, e.name), join(to, e.name));
    else if (e.isFile()) copyFileSync(join(from, e.name), join(to, e.name));
  }
}

// Makes a Wink folder. Returns { made: false } for a folder that already is one; refuses any
// other non-empty folder. WINK.md is written last, so a folder cut short is never taken for one.
export function init(target) {
  const dir = resolve(target);
  if (existsSync(dir)) {
    if (!statSync(dir).isDirectory()) throw new Plain(`${dir} is a file, not a folder.`);
    if (isWinkFolder(dir)) return { folder: dir, made: false };
    if (readdirSync(dir).length) {
      throw new Plain(`${dir} already holds files and is not a Wink folder, ` +
        'so wink init leaves it alone. Choose an empty or new folder.');
    }
  }
  for (const d of DIRS) mkdirSync(join(dir, d), { recursive: true });
  copyTree(KIT, join(dir, 'kit'));
  // the first-party packs into packs/<name>/ by the gate's share, each file's mode kept, as a
  // pack's identity holds it; none is pinned, since only the person pins (S7 §4, rulings)
  copyShipped(dir, { fresh: true });
  seedFolder(dir); // the method's first records, from pack/work/: projects/main/PROJECT.md (S1 §3)
  const write = (name, header, body) => writeFileSync(join(dir, name), formatRecord(header, body));
  // kinds of thing; kinds of action ship in kit/schema.md (S3 §9)
  write('schema.md',
    newHeader('schema'),
    readFileSync(join(KIT, 'templates', 'schema.md'), 'utf8'));
  const synced = syncedPlaces().join(', ');
  write('policy/settings.md', newHeader('settings', { ...DEFAULTS, synced_places: synced }),
    '\nThe person\'s settings, changed on the board. ' +
    '`host_tools_allowed` names, separated by commas, ' +
    'the tools of other servers that need no asking. ' +
    'The limits bound only what Wink does unasked. ' +
    'The spending limits are 0, in no currency yet: `money_unit` is absent until you choose ' +
    'one on the board, and a limit above 0 waits for a lawyer\'s review. ' +
    '`profile` is off while it is absent. ' +
    '`synced_places` names the folders this computer syncs elsewhere, found when the folder ' +
    'was made; a backup there leaves the machine.\n');
  write('policy/hard-list.md', newHeader('hard-list'),
    '\nActs Wink never does, whatever a grant or setting says. ' +
    'The list is held in the gate\'s code; this page is for reading.\n\n' +
    HARD_LIST.map((v) => `- ${v}`).join('\n') + '\n');
  write('WINK.md', newHeader('folder', { kit: kitVersion() }),
    '\nThis is a Wink folder: ' +
    'everything Wink knows and is allowed to do, in plain files you own.\n');
  return { folder: dir, made: true };
}

// Every grant file: its header as an object, the sha256 of its bytes, or why it cannot be read.
export function readGrants(dir) {
  const grantsDir = join(dir, 'policy', 'grants');
  let names = [];
  try {
    names = readdirSync(grantsDir).filter((n) => n.endsWith('.md')).sort();
  } catch {
    return [];
  }
  return names.map((name) => {
    const file = join(grantsDir, name);
    const bytes = readFileSync(file);
    try {
      const { header } = parseRecord(bytes.toString('utf8'), `policy/grants/${name}`);
      checkFormat(header, `policy/grants/${name}`);
      return { file, sha256: sha256hex(bytes), grant: Object.fromEntries(header) };
    } catch (err) {
      return { file, sha256: sha256hex(bytes), error: err.message };
    }
  });
}
