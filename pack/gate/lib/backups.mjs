// Backups through the gate (S5 §10): `wink backup <where>` and `wink backup --check <where>`, and
// the gate's quiet minute. Copying is pack/bench/backup.mjs's; what is the gate's is here: the
// act, `verify` on the copied anchor, opening the pages a person reads, and the backup.tested line.

import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Plain, expandHome } from './paths.mjs';
import { now } from './ids.mjs';
import { readAll, verify } from './log.mjs';
import { writeHead } from './anchor.mjs';
import { openFolder, parseRecord } from './folder.mjs';
import { runFaults } from './runs.mjs';
import { syncNote } from './classify.mjs';
import { copyForTest, findBackup } from '../../bench/backup.mjs';

const QUIET_MS = 60_000;
const WEEK_MS = 7 * 86_400_000;
// the local date, as a backup's folder is named and as its act's payload
const today = () => now().slice(0, 10);

// What a backup through wink_act takes (S5, rulings after the real host), told to the model in the
// status answer: the place as file: and a full path, and the day's date as the payload.
export const BACKUP_TAKES = {
  target: 'file:<full path of a folder>',
  payload: 'today\'s date, as yyyy-mm-dd',
  free_to: 'the place the person set on the board as backup_to; any other place asks them first',
};

// A backup call's shape, read before it is classed, so a call its adapter would refuse is never
// asked of the person: null when it is right, else the sentence that says what is right.
export function backupProblem(a) {
  if (a.verb !== 'backup') return null;
  const full = /^file:\/./.test(a.target);
  if (full && /^\d{4}-\d{2}-\d{2}$/.test(a.payload)) return null;
  return 'A backup through wink_act takes the target file: and the full path of a folder, ' +
    `such as file:/Users/you/Backups, and the payload today's date, written as ${today()}. ` +
    'Nothing was asked or written; ask again with those.';
}
const ls = (d) => {
  try {
    return readdirSync(d);
  } catch {
    return [];
  }
};

// Every record a person reads in the restored copy opens: WINK.md as a Wink folder, and each other
// page that begins with a header, outside log/, kit/, snapshots and work folders.
function openPages(root) {
  let count = 0;
  let bad = null;
  try {
    openFolder(root);
  } catch {
    return { count, bad: 'WINK.md' };
  }
  const skip = /^(log|kit)$|(^|\/)snapshots$|(^|\/)branches\/[^/]+\/work$/;
  const visit = (rel) => {
    for (const e of readdirSync(join(root, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory() && !skip.test(r)) visit(r);
      if (!e.isFile() || !e.name.endsWith('.md')) continue;
      const text = readFileSync(join(root, r), 'utf8');
      if (!text.startsWith('---\n')) continue;
      try {
        parseRecord(text, r);
        count += 1;
      } catch {
        bad ??= r;
      }
    }
  };
  visit('');
  return { count, bad };
}

// The copied heads are aimed at the copy, the one change made to them, so `verify` checks the
// copied log against them as it would the folder's own.
function examine(t) {
  if (!t.list) return { verifies: false, opens: false, broken: ['BACKUP.json cannot be read.'] };
  let aimed = 0;
  for (const name of ls(join(t.state, 'heads'))) {
    try {
      const head = JSON.parse(readFileSync(join(t.state, 'heads', name), 'utf8'));
      if (head.folder !== t.list.folder) continue;
      writeHead(t.state, name, { ...head, folder: t.folder });
      aimed += 1;
    } catch {
      // a head that cannot be read is left as it is, and verify names it
    }
  }
  const v = verify(t.folder, t.state);
  const broken = [...v.broken, ...runFaults(t.folder)];
  if (!aimed && v.files.length) {
    broken.push('No head in the backup names the folder it came from, so a cut at the end of ' +
      'the log would not show.');
  }
  const pages = openPages(t.folder);
  const opens = !pages.bad;
  return { verifies: !broken.length, broken, opens, pages: pages.count, page: pages.bad };
}

// The restore test (S5 §10): the backup put back into a scratch place in the state directory,
// every hash compared, the copied anchor verified, the pages opened, the scratch place removed,
// and backup.tested logged when there is a folder to log in.
export function testBackup(ctx, where) {
  const found = findBackup(resolve(expandHome(where)));
  if (!found) {
    throw new Plain(`There is no Wink backup at ${where}: no BACKUP.json there, and no ` +
      'wink-backup-<date> folder inside it.');
  }
  let dir = null;
  try {
    dir = ctx.folder().dir;
  } catch {
    // a lost folder: the backup is still tested, and nothing is logged
  }
  const made = dir && readAll(dir).findLast((l) => l.kind === 'effect' &&
    l.body.state === 'confirmed' &&
    l.body.evidence?.backup === found);
  const t = copyForTest(ctx.state, found, made?.body.evidence.sha256);
  let r;
  try {
    r = { backup: found, files: t.files, matched: !t.differs, differs: t.differs, ...examine(t) };
  } finally {
    t.remove();
  }
  const { backup, files, matched, verifies, opens, differs } = r;
  const body = { backup, files, matched, verifies, opens, differs: differs ?? null };
  if (dir) ctx.log({ source: 'gate', stamp: 'happened', kind: 'backup.tested', body });
  return { ...r, logged: Boolean(made) };
}

// What the check prints, in plain sentences.
export function checkText(r) {
  const out = [];
  if (r.matched) {
    out.push(`The backup at ${r.backup} is whole: its ${r.files} files match the fingerprints ` +
      'in its BACKUP.json.');
  } else {
    out.push(`The backup at ${r.backup} does not match what Wink wrote: ${r.differs} differs ` +
      'from its BACKUP.json, so it was changed or damaged after it was made. Do not count on ' +
      'it; make a new one with wink backup <place>.');
  }
  if (r.verifies) {
    out.push('Put back in a temporary folder, its log checks out with the copied record of ' +
      'where the log ended.');
  } else {
    out.push(`Put back in a temporary folder, its log does not check out: ${r.broken[0]}`);
  }
  if (r.opens) out.push(`Its ${r.pages} pages open.`);
  else out.push(`${r.page} does not open as a page, so the restored folder is not whole.`);
  out.push('The temporary folder was removed.');
  return out;
}

// The gate's quiet minute (S5 §10): with backup_to set, the day's backup as an act (the payload is
// the date, so a repeat is the same act), then a restore test unless one ran this week. Asked with
// no session, so a session that read outside content does not hold it back as a knock.
export async function quietMinute(ctx) {
  let place;
  try {
    place = ctx.settings().backup_to;
  } catch {
    return null;
  }
  if (!place) return null;
  const { act } = await import('./act.mjs');
  const own = Object.create(ctx, { session: { value: null } });
  const a = await act({
    verb: 'backup',
    target: `file:${place}`,
    summary: 'the day\'s backup of the Wink folder',
    payload: today(),
  }, own);
  if (a.verdict !== 'done') return a;
  const since = Date.now() - WEEK_MS;
  const lines = readAll(ctx.folder().dir);
  if (lines.some((l) => l.kind === 'backup.tested' && Date.parse(l.at) > since)) return a;
  return testBackup(ctx, place);
}

// Once per gate process: the quiet minute's timer, started again by each tool call.
export function quietTimer(ctx, ms = QUIET_MS) {
  let timer = null;
  let fired = false;
  const fire = () => {
    fired = true;
    quietMinute(ctx).catch((err) => {
      if (err instanceof Plain) return;
      process.stderr.write(`wink: the backup faulted: ${err.message}\n`);
    });
  };
  const touch = () => {
    if (fired) return;
    clearTimeout(timer);
    timer = setTimeout(fire, ms);
    timer.unref();
  };
  touch();
  return { touch, stop: () => clearTimeout(timer) };
}

// `wink backup <where>` and `wink backup --check <where>`. The person's own command, so its backup
// goes anywhere (by: terminal), with a sentence when the place syncs. Exit 0 when the backup was
// made or is whole, 1 when the check found it is not, 2 when refused, 3 when it waits on the
// person.
export async function main(args, ctx) {
  const say = (text) => process.stdout.write(`${text}\n`);
  const check = args[0] === '--check';
  const where = check ? args[1] : args[0];
  if (!where) {
    throw new Plain('Name the place: wink backup <folder>, or wink backup --check <backup>.');
  }
  if (check) {
    const r = testBackup(ctx, where);
    for (const text of checkText(r)) say(text);
    return r.matched && r.verifies && r.opens ? 0 : 1;
  }
  const { act } = await import('./act.mjs');
  const place = resolve(expandHome(where));
  const a = await act({
    verb: 'backup',
    target: `file:${place}`,
    summary: 'a backup the person asked for in the terminal',
    payload: today(),
  }, ctx, { by: 'terminal' });
  const note = syncNote(ctx.settings(), place);
  if (note) say(note);
  const name = join(place, `wink-backup-${today()}`);
  if (a.verdict === 'done' && a.repeat) {
    say(`Today's backup is already at ${name}; nothing was written again.`);
  } else if (a.verdict === 'done') {
    say(`Backed up the Wink folder to ${name}. Check it with: wink backup --check "${name}"`);
  } else {
    say(a.reason);
  }
  if (a.verdict === 'done') return 0;
  return a.verdict === 'deny' ? 2 : 3;
}
