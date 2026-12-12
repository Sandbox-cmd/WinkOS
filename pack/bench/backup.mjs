// The backup (S5 §10): the adapter the gate reaches for a `file:` target, verb backup or undo, and
// the copy a restore test works on. It lives in the bench, not in pack/reach/, because it reads the
// Wink folder and the state directory, which an adapter there never may.
//
// A backup of the folder into <place> is <place>/wink-backup-<date>/, <date> the act's payload:
//   every file, folder and symbolic link of the Wink folder but index/ (pages Wink draws again),
//   at its own path, byte for byte; a link is copied as a link and never followed;
//   wink-state/heads/ and wink-state/policy.json: the state directory's, byte for byte and never
//   read, only hashed, since the anchor lives outside the folder;
//   BACKUP.json, written last: each file's path, sha256 and mode, each link's target, each folder,
//   each anchor file, and what was left out.
// It is written into <place>/wink-backup-<date>.unfinished-<id>/ and renamed whole when complete,
// so a backup that is there is never half one. It never writes inside the Wink folder or the state
// directory, refuses a place inside either, and never writes over a backup.

import {
  chmodSync,
  constants,
  copyFileSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, normalize } from 'node:path';
import { sha256hex } from '../gate/lib/canonical.mjs';
import { newId, now } from '../gate/lib/ids.mjs';
import { ls, posix, real, there, within } from './files.mjs';

// a clone where the disk offers one (APFS), else a plain copy
const CLONE = constants.COPYFILE_FICLONE;
const DATE = /^\d{4}-\d\d-\d\d$/;
export const BACKUP_NAME = /^wink-backup-\d{4}-\d\d-\d\d$/;
const LIST = 'BACKUP.json';
const ANCHOR = 'wink-state';
// the one anchor file besides heads/
const APPROVALS = 'policy.json';
const hashFile = (file) => sha256hex(readFileSync(file));
const refused = (refuse) => ({ exists: true, token: null, refuse });

// The place a target names, as a real folder, or a refusal in a few words.
function placeOf(call) {
  const given = String(call.target).slice('file:'.length);
  if (!isAbsolute(given)) {
    return { refuse: `a backup's place is a full path, such as file:/Users/you/Backups` };
  }
  const at = real(given);
  if (!there(at)?.isDirectory()) {
    return { refuse: `there is no folder at ${given}; make it first, or name another place` };
  }
  const kept = [['the Wink folder', call.folder], ["Wink's state directory", call.home]];
  for (const [what, p] of kept) {
    if (!p || within(at, real(p))) {
      return { refuse: `${given} lies inside ${what}, and a backup is kept apart from it` };
    }
  }
  return { at };
}

// The backup's name: wink-backup-<date>, the date being the payload, so a repeat is the same act.
const nameOf = (call) => (DATE.test(call.payload) ? `wink-backup-${call.payload}` : null);

// The backup an undo names: the folder its act's check found, inside the same place.
function madeDir(call) {
  const p = placeOf(call);
  if (p.refuse) return p;
  const dir = call.undoes?.evidence?.backup;
  if (typeof dir !== 'string' || !BACKUP_NAME.test(basename(dir)) || dirname(dir) !== p.at) {
    return { refuse: 'the act it undoes names no backup Wink made in that place' };
  }
  return { dir };
}

export function capture(call) {
  try {
    if (call.undoes) {
      const m = madeDir(call);
      if (m.refuse) return refused(m.refuse);
      if (!there(m.dir)) return refused('the backup Wink made is already gone');
      const first = differs(m.dir, call.undoes.evidence.sha256);
      if (first) {
        return refused(`the backup changed after Wink wrote it (first at ${first}), so ` +
          'removing it would destroy later work');
      }
      return { exists: true, token: { backup: m.dir }, refuse: null };
    }
    const p = placeOf(call);
    if (p.refuse) return refused(p.refuse);
    const name = nameOf(call);
    if (!name) return refused('a backup\'s payload is the day\'s date, written as 2026-12-10');
    if (there(join(p.at, name))) {
      return refused(`a backup named ${name} is already in ${p.at}, and Wink never writes ` +
        'over one');
    }
    return { exists: false, token: null, refuse: null };
  } catch (err) {
    return { exists: null, token: null, refuse: `the place could not be read (${err.code})` };
  }
}

// What a backup refuses before anything is sent, heard before a knock (S7, rulings after the
// real host): its capture's refusal, since its capture reads only this computer.
export function shape(call) {
  const c = capture(call);
  return c.refuse ?? (c.exists == null ? 'it cannot tell what is there now' : null);
}

// The state directory's heads/ and policy.json, copied and hashed, never read for what they say.
// They are copied before the folder, so the log copied after them holds every line a head names.
function copyAnchor(state, part, list) {
  const heads = ls(join(state, 'heads'))
    .filter((n) => !n.endsWith('.tmp'))
    .map((n) => join('heads', n));
  for (const rel of [...heads, APPROVALS]) {
    const from = join(state, rel);
    const to = join(part, ANCHOR, rel);
    if (!there(from)?.isFile()) continue;
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
    list.anchor.push({ path: posix(join(ANCHOR, rel)), sha256: hashFile(to) });
  }
}

// The folder, walked without following a link; index/ and anything that is not a file, folder or
// link are left out, and so is a top-level entry whose name the backup's own two take.
function copyFolder(root, part, list, rel = '') {
  for (const name of ls(join(root, rel)).sort()) {
    const r = join(rel, name);
    const from = join(root, r);
    const to = join(part, r);
    const st = lstatSync(from);
    if (!rel && name === 'index') continue;
    if (!rel && (name === LIST || name === ANCHOR)) {
      list.left_out.push(posix(r));
    } else if (st.isDirectory()) {
      mkdirSync(to);
      list.folders.push(posix(r));
      copyFolder(root, part, list, r);
    } else if (st.isSymbolicLink()) {
      symlinkSync(readlinkSync(from), to);
      list.links.push({ path: posix(r), to: readlinkSync(to) });
    } else if (st.isFile()) {
      copyFileSync(from, to, CLONE);
      chmodSync(to, st.mode & 0o7777);
      list.files.push({ path: posix(r), sha256: hashFile(to), mode: st.mode & 0o7777 });
    } else {
      list.left_out.push(posix(r));
    }
  }
}

export function dispatch(call) {
  const p = placeOf(call);
  const name = nameOf(call);
  if (p.refuse || !name) return { sent: 'no', detail: p.refuse ?? 'the payload is not a date' };
  const dest = join(p.at, name);
  const part = `${dest}.unfinished-${newId()}`;
  try {
    mkdirSync(part);
  } catch (err) {
    return { sent: 'no', detail: err.code };
  }
  try {
    const list = {
      format: 1,
      type: 'backup',
      made: now(),
      date: call.payload,
      folder: real(call.folder),
      files: [],
      links: [],
      folders: [],
      anchor: [],
      left_out: [],
    };
    copyAnchor(call.home, part, list);
    copyFolder(list.folder, part, list);
    writeFileSync(join(part, LIST), JSON.stringify(list, null, 2) + '\n');
    if (there(dest)) throw new Error(`${name} appeared while it was written`);
    renameSync(part, dest);
    return { sent: 'yes', detail: `${list.files.length} files written` };
  } catch (err) {
    // only the unfinished folder this call made, by its exact path
    rmSync(part, { recursive: true, force: true });
    return { sent: 'no', detail: err.code ?? err.message };
  }
}

// A backup is present once its BACKUP.json is; an undo once the backup is gone.
export function check(call) {
  try {
    if (call.undoes) {
      const m = madeDir(call);
      if (m.refuse) return { found: 'cannot-tell', evidence: null };
      if (there(m.dir)) return { found: 'absent', evidence: null };
      return { found: 'present', evidence: { removed: m.dir } };
    }
    const p = placeOf(call);
    const name = nameOf(call);
    if (p.refuse || !name) return { found: 'absent', evidence: null };
    const dir = join(p.at, name);
    if (!there(join(dir, LIST))?.isFile()) return { found: 'absent', evidence: null };
    const files = readList(dir).files.length;
    const sha256 = hashFile(join(dir, LIST));
    return { found: 'present', evidence: { backup: dir, files, sha256 } };
  } catch (err) {
    return { found: 'cannot-tell', evidence: { error: err.code ?? err.message } };
  }
}

export function undo(call, token) {
  const m = madeDir(call);
  if (m.refuse || token?.backup !== m.dir) return { sent: 'no', detail: 'no backup named' };
  try {
    // exactly the backup folder this undo's capture found unchanged
    rmSync(m.dir, { recursive: true });
  } catch (err) {
    return { sent: 'no', detail: err.code };
  }
  return { sent: 'yes', detail: 'the backup was removed' };
}

// BACKUP.json, read only when every path it names stays inside the backup: relative, written
// plainly, never through `..`; the anchor's under wink-state/, the folder's never.
const plainPath = (p) => typeof p === 'string' && p !== '' && !isAbsolute(p) &&
  normalize(p) === p && !p.split('/').includes('..');
function readList(dir) {
  const list = JSON.parse(readFileSync(join(dir, LIST), 'utf8'));
  const own = [...list.files, ...list.links, ...list.folders.map((path) => ({ path }))];
  const inAnchor = (p) => p.startsWith(`${ANCHOR}/`);
  const ok = own.every((e) => plainPath(e?.path) && !inAnchor(e.path) && e.path !== LIST) &&
    list.anchor.every((e) => plainPath(e?.path) && inAnchor(e.path));
  if (!ok) throw new Error('BACKUP.json names a path outside the backup');
  return list;
}

// The first path at which a backup differs from its BACKUP.json, or null when it is whole: a file
// changed, missing or added, a link changed, a folder gone, or BACKUP.json itself unreadable or
// not the bytes whose sha256 the log kept (`listSha`, when the caller has it).
export function differs(dir, listSha) {
  const file = join(dir, LIST);
  let list;
  try {
    if (listSha && hashFile(file) !== listSha) return LIST;
    list = readList(dir);
  } catch {
    return LIST;
  }
  const want = new Map([[LIST, null]]);
  for (const f of list.files) want.set(f.path, `file:${f.sha256}:${f.mode}`);
  for (const f of list.anchor) want.set(f.path, `file:${f.sha256}`);
  for (const l of list.links) want.set(l.path, `link:${l.to}`);
  const have = new Map([[LIST, null]]);
  const visit = (rel) => {
    for (const name of ls(join(dir, rel))) {
      const r = rel ? `${rel}/${name}` : name;
      const full = join(dir, r);
      const st = lstatSync(full);
      const mode = r.startsWith(`${ANCHOR}/`) ? '' : `:${st.mode & 0o7777}`;
      if (r === LIST) continue;
      if (st.isDirectory()) visit(r);
      else if (st.isSymbolicLink()) have.set(r, `link:${readlinkSync(full)}`);
      else have.set(r, st.isFile() ? `file:${hashFile(full)}${mode}` : 'other');
    }
  };
  visit('');
  const paths = [...new Set([...want.keys(), ...have.keys()])].sort();
  const first = paths.find((p) => want.get(p) !== have.get(p));
  return first ?? list.folders.find((d) => !there(join(dir, d))?.isDirectory()) ?? null;
}

// The backup a person names: the folder itself when it holds BACKUP.json, else the newest
// wink-backup-<date> inside it, or null.
export function findBackup(where) {
  if (there(join(where, LIST))) return where;
  const names = ls(where).filter((n) => BACKUP_NAME.test(n)).sort();
  return names.length ? join(where, names.at(-1)) : null;
}

// A restore test's copy (S5 §10): the backup put back as a person would restore it, the folder
// into <state>/restore-test/<id>/folder/ and the anchor into .../state/, every copied file compared
// with its hash. `remove` takes away exactly the folder this call made: mkdirSync without
// `recursive` fails when anything is there already, so the path it removes is one it created.
export function copyForTest(state, backup, listSha) {
  const base = join(state, 'restore-test');
  mkdirSync(base, { recursive: true });
  const scratch = join(base, newId());
  mkdirSync(scratch);
  const t = {
    backup,
    folder: join(scratch, 'folder'),
    state: join(scratch, 'state'),
    files: 0,
    list: null,
    differs: differs(backup, listSha),
    remove: () => rmSync(scratch, { recursive: true, force: true }),
  };
  mkdirSync(t.folder);
  mkdirSync(t.state);
  try {
    t.list = readList(backup);
  } catch {
    return t;
  }
  const put = (from, to, sha, mode) => {
    try {
      copyFileSync(join(backup, from), to);
      if (mode !== undefined) chmodSync(to, mode);
      t.files += 1;
      if (hashFile(to) !== sha) t.differs ??= from;
    } catch {
      t.differs ??= from;
    }
  };
  for (const d of t.list.folders) mkdirSync(join(t.folder, d), { recursive: true });
  for (const f of t.list.files) put(f.path, join(t.folder, f.path), f.sha256, f.mode);
  for (const f of t.list.anchor) {
    const to = join(t.state, f.path.slice(ANCHOR.length + 1));
    mkdirSync(dirname(to), { recursive: true });
    put(f.path, to, f.sha256);
  }
  // links last, so no file is ever written through one
  for (const l of t.list.links) {
    try {
      symlinkSync(l.to, join(t.folder, l.path));
    } catch {
      t.differs ??= l.path;
    }
  }
  return t;
}
