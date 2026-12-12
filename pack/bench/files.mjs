// What the bench's two paths share (stage 1 contract, section 5; S5 §9): what is left out, the size
// limits, the walk that measures a work folder, and the copy that brings an existing folder in.

import { cpSync, lstatSync, mkdirSync, readdirSync, realpathSync } from 'node:fs';
import { basename, join, relative, resolve, sep } from 'node:path';
import { Plain } from '../gate/lib/paths.mjs';

const MEDIA = ['wav', 'mp3', 'm4a', 'aac', 'flac', 'ogg', 'webm', 'mp4', 'mov'];
export const IS_MEDIA = new RegExp(`\\.(${MEDIA.join('|')})$`, 'i');
export const EXCLUDE = MEDIA.map((x) => `:(exclude,top,icase,glob)**/*.${x}`);
export const CASE_FREE = MEDIA.flatMap((x) => [
  '-e',
  `*.${x.replace(/[a-z]/g, (c) => `[${c}${c.toUpperCase()}]`)}`,
]);
// A copy always leaves behind .git (any depth), .env, .env.*, key files and media (S1 §5, §13).
export const LEAVE = (name) =>
  /^(\.git|\.env|\.env\..*|id_rsa.*|id_ed25519.*|.*\.(pem|key|p12))$/i.test(name) ||
  IS_MEDIA.test(name);
// A snapshot neither saves nor removes a .git entry or media; nested repositories are found by
// walking.
export const SKIP = (name) => name === '.git' || IS_MEDIA.test(name);
const MAX_FILES = 2000;
const MAX_BYTES = 250e6;
export const ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

export const there = (p) => {
  try {
    return lstatSync(p);
  } catch {
    return null;
  }
};
export const ls = (d) => {
  try {
    return readdirSync(d);
  } catch {
    return [];
  }
};
export const real = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};
export const within = (p, d) => p === d || p.startsWith(d.endsWith(sep) ? d : d + sep);
export const posix = (p) => p.split(sep).join('/');
export const over = (m) => m.files > MAX_FILES || m.bytes > MAX_BYTES;
const size = (m) =>
  `${m.files.toLocaleString('en-US')} files and ${(m.bytes / 1e6).toFixed(1)} MB`;
export const four = (s) => ({ snapshot: s.snapshot, tree: s.tree, files: s.files, bytes: s.bytes });

// A folder below a work folder's top that holds a .git entry: a repository of its own, left alone.
export const nestedRepo = (top, p, st) =>
  p !== top && st.isDirectory() && Boolean(there(join(p, '.git')));

// The refusal of a snapshot past the size limits, on either path.
export function refuseOver(m) {
  if (!over(m)) return;
  throw new Plain(
    `This work folder now holds ${size(m)}; the bench holds at most 2,000 files and 250 MB. ` +
    'Move out what the branch does not need, then snapshot again.',
  );
}

// What a snapshot (copying false) or a copy (copying true) would hold, counted after the
// leave-behind list, a link counted as a file; and, for a snapshot, the nested repositories (a
// folder below the top holding .git).
export function measure(top, from = [top], copying = false) {
  const m = { files: 0, bytes: 0, nested: [], left: [] };
  const visit = (p) => {
    const st = lstatSync(p);
    const r = posix(relative(top, p));
    if (p !== top && (copying ? LEAVE : SKIP)(basename(p))) {
      if (copying) m.left.push(r);
      return;
    }
    if (!st.isDirectory()) {
      m.files += 1;
      m.bytes += st.size;
      return;
    }
    if (!copying && nestedRepo(top, p, st)) {
      m.nested.push(r);
      return;
    }
    for (const n of readdirSync(p)) visit(join(p, n));
  };
  from.forEach(visit);
  return m;
}

// Copies the included parts of a folder into dest with fs.cpSync, links kept as links, leaving
// behind what LEAVE names. The original is only read. Refused past the size limits before anything
// is copied.
export function copyIn(given, include, dest) {
  const src = real(given);
  const parts = (include?.length ? include : ['.']).map((p) => resolve(src, p));
  const bad = parts.find((p) => !there(p) || !within(real(p), src));
  if (bad) {
    throw new Plain(
      `include names ${relative(src, bad)}, which is not a path inside ${given}; name only paths ` +
      'inside the folder.',
    );
  }
  const m = measure(src, parts, true);
  if (over(m)) {
    throw new Plain(
      `This would bring ${size(m)} into the branch's work folder; the bench holds at most 2,000 ` +
      'files and 250 MB. Name only the parts you need with include.',
    );
  }
  mkdirSync(dest, { recursive: true });
  for (const p of parts) {
    cpSync(p, join(dest, relative(src, p)), {
      recursive: true,
      verbatimSymlinks: true,
      filter: (s) => s === src || !LEAVE(basename(s)),
    });
  }
  return m;
}
