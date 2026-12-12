// The bench's copy path (S5 §9, decision 08's second path), for a machine where git is not ready:
// a snapshot copies work/ to <idea>/snapshots/copy/<id>/ with fs.cpSync, as APFS clones where the
// disk offers them, and keeps its identity beside it in <id>.identity.
//
// The copy identity is the sha256 of the canonical list [[path, mode, sha256], …] sorted by path:
// the path relative to work/ with forward slashes; for a file its whole st_mode as a number (type
// and permission bits) and the sha256 of its bytes; for a symbolic link the number 0o120000 and the
// sha256 of the text it points to. Folders are not in the list, as git keeps none; a restore still
// puts empty folders back and removes those added since.
//
// Left out, as on the git path, so neither saved nor removed: .git entries at any depth, media by
// name, and each nested repository (a folder below the top holding .git), whole.

import {
  chmodSync,
  constants,
  copyFileSync,
  cpSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  rmdirSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, join, relative } from 'node:path';
import { hashOf, sha256hex } from '../gate/lib/canonical.mjs';
import { newId } from '../gate/lib/ids.mjs';
import { Plain } from '../gate/lib/paths.mjs';
import { ID, SKIP, ls, measure, nestedRepo, posix, refuseOver, there } from './files.mjs';

// a clone where the disk offers one (APFS), else a plain copy
const CLONE = constants.COPYFILE_FICLONE;
const LINK = 0o120000;
const NO_PATCH = 'This idea keeps its snapshots as plain copies, because git was not ready when ' +
  'it began, so the bench cannot write a patch for the original. On a Mac, run xcode-select ' +
  '--install once; ideas begun after that can write one.';

// Files, folders and links only: a socket or a pipe is neither saved nor removed.
const plain = (st) => st.isFile() || st.isDirectory() || st.isSymbolicLink();
const leftOut = (top, p, st) =>
  !plain(st) || (p !== top && SKIP(basename(p))) || nestedRepo(top, p, st);

// The copy identity of a folder, walked without following a link.
export function identityOf(root) {
  const rows = [];
  const visit = (dir) => {
    for (const name of ls(dir)) {
      const p = join(dir, name);
      const st = lstatSync(p);
      const rel = posix(relative(root, p));
      if (leftOut(root, p, st)) continue;
      if (st.isDirectory()) visit(p);
      else if (st.isSymbolicLink()) rows.push([rel, LINK, sha256hex(readlinkSync(p))]);
      else rows.push([rel, st.mode, sha256hex(readFileSync(p))]);
    }
  };
  visit(root);
  rows.sort((a, b) => (a[0] < b[0] ? -1 : Number(a[0] > b[0])));
  return hashOf(rows);
}

// A snapshot: work/ copied whole but for what is left out, then pictured twice, the copy and the
// work folder, which must agree, so a file changed during the copy is never kept as the picture.
function save(dir, work) {
  const m = measure(work);
  refuseOver(m);
  const snapshot = newId();
  const dest = join(dir, snapshot);
  mkdirSync(dir, { recursive: true });
  cpSync(work, dest, {
    recursive: true,
    verbatimSymlinks: true,
    errorOnExist: true,
    force: false,
    mode: CLONE,
    filter: (src) => !leftOut(work, src, lstatSync(src)),
  });
  const tree = identityOf(dest);
  if (tree !== identityOf(work)) {
    throw new Plain('The work folder changed while the bench was copying it; snapshot again.');
  }
  writeFileSync(join(dir, `${snapshot}.identity`), `${tree}\n`);
  return { snapshot, tree, files: m.files, bytes: m.bytes };
}

// A snapshot's identity as it was taken, once its copy is seen to still give it.
function recorded(dir, id) {
  const copy = join(dir, String(id));
  const file = join(dir, `${id}.identity`);
  if (!ID.test(id ?? '') || !there(copy)?.isDirectory() || !there(file)?.isFile()) {
    throw new Plain(
      `This idea has no snapshot called ${id ?? '(none given)'}; name one of the snapshot IDs ` +
      'the bench gave.',
    );
  }
  const want = readFileSync(file, 'utf8').trim();
  if (identityOf(copy) !== want) {
    throw new Plain(
      `Snapshot ${id} was changed after the bench took it, so it no longer pictures the work ` +
      'folder; restore another snapshot.',
    );
  }
  return want;
}

// Removes from work/ every file and link that is not left out, and every folder the snapshot does
// not hold once it is empty. A folder is entered, never removed whole, so a media file or a
// repository inside it stays.
function prune(src, work, dir) {
  for (const name of ls(dir)) {
    const p = join(dir, name);
    const st = lstatSync(p);
    if (leftOut(work, p, st)) continue;
    if (!st.isDirectory()) {
      unlinkSync(p);
      continue;
    }
    prune(src, work, p);
    const kept = there(join(src, relative(work, p)))?.isDirectory();
    if (!kept && !ls(p).length) rmdirSync(p);
  }
}

// Puts every entry of the snapshot into work/, folders first, modes kept, links as links. Every
// parent it writes in is a folder it made or found as a folder, never a link.
function putBack(src, work, rel = '') {
  for (const name of ls(join(src, rel))) {
    const r = join(rel, name);
    const from = join(src, r);
    const to = join(work, r);
    const st = lstatSync(from);
    if (st.isDirectory()) {
      if (!there(to)) mkdirSync(to);
      putBack(src, work, r);
      chmodSync(to, st.mode & 0o7777);
    } else if (st.isSymbolicLink()) {
      symlinkSync(readlinkSync(from), to);
    } else {
      copyFileSync(from, to, CLONE);
      chmodSync(to, st.mode & 0o7777);
    }
  }
}

// A restore: the present saved first, then work/ made equal to the snapshot; `matched` compares
// the work folder's identity afterwards with the snapshot's as it was taken.
function restore(dir, work, to) {
  const target = recorded(dir, to);
  const src = join(dir, to);
  const clash = measure(work).nested.filter((n) => there(join(src, n)));
  if (clash.length) {
    throw new Plain(
      `Snapshot ${to} holds files in ${clash.join(', ')}, where a git repository of its own now ` +
      'stands, which the bench leaves alone; move it out of the work folder, then restore again.',
    );
  }
  const first = save(dir, work);
  try {
    prune(src, work, work);
    putBack(src, work);
  } catch (err) {
    throw new Plain(
      `The restore stopped part way (${err.code ?? err.message}); the work folder as it was is ` +
      `kept as snapshot ${first.snapshot}, which puts it back.`,
    );
  }
  const m = measure(work);
  const tree = identityOf(work);
  return {
    snapshot: to,
    tree,
    files: m.files,
    bytes: m.bytes,
    to,
    saved_first: first.snapshot,
    matched: tree === target,
  };
}

// The copy path as the bench's entry module uses either path.
export function copyStore(ideaDir, work) {
  const dir = join(ideaDir, 'snapshots', 'copy');
  return {
    via: 'copy',
    save: () => save(dir, work),
    identity: (id) => recorded(dir, id),
    checkout: (id) => putBack(join(dir, id), work),
    restore: (to) => restore(dir, work, to),
    propose: () => {
      throw new Plain(NO_PATCH);
    },
  };
}
