// The local-repo adapter (S7 §5, with the rulings after S7.0 and on the last pieces, which put it
// with the bench, the part that already runs git and owns its environment; the gate's own list of
// adapters names it). It carries a bench proposal back as a new branch, wink/<id>, of a git
// repository on this computer, so a change reaches the person's own code with no step by hand.
// Merging the branch is his decision. Verb `propose`; target `repo:<absolute path>#wink/<id>`,
// <id> the bench branch whose proposal `payload` names (the path wink_bench op propose answered,
// inside the Wink folder).
//
// It does exactly S7.0's sequence and no other (stages/7-packs-and-sharing/S7.0-FINDINGS.md):
// every git call has the repository's hooks cut off, --no-optional-locks and the bench's
// environment (no GIT_ variable from outside, no system or global configuration, a fixed
// author), with no signing and no file-system monitor; the commit is built in a private index,
// in a temporary folder of its own removed after, from the repository's current commit plus the
// bench's patch (git apply --cached), never by swapping in whole files, so a line the person has
// not committed never rides into Wink's commit; the reference is made with an old value of all
// zeros, so git refuses a name that exists. The working tree, the index and HEAD are never
// written; the working tree is read only to see whether the files copied at the
// import still stand. Applying to the private index runs none of the repository's own filters
// (read on a scratch repository with a clean and a smudge filter that leave marks; a case holds
// it).
// It refuses: a path that is not the top of a repository; one mid-rebase, mid-merge,
// mid-cherry-pick, mid-revert or mid-bisect; a linked worktree or a submodule; a HEAD (of any
// worktree) already on the branch; a branch that exists; a branch not copied from this
// repository's top; a patch whose bytes are not the ones the bench recorded when it made the
// proposal; and an original whose included files changed since the import (stage 1 §5,
// original_changed), read from the import snapshot in the idea's own bench. A refusal after git
// wrote objects says so: they are unreachable, and git's own collection removes them. `check`
// reads the reference back; `undo` deletes it (and its reflog) only while it still points at
// Wink's commit, so a commit of his is never destroyed.
//
// It runs one program, git, the bench's own, with its arguments as a list (no shell). It reads
// the Wink folder only for the proposal, the bench's own lines about the branch and the idea's
// own bench.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { sha256hex } from '../gate/lib/canonical.mjs';
import { readAll } from '../gate/lib/log.mjs';
import { Plain } from '../gate/lib/paths.mjs';
import { findGit } from './git.mjs';

const ID = '[0-9A-HJKMNP-TV-Z]{26}';
const TARGET = new RegExp(`^repo:(/[^#\\x00-\\x1f\\x7f]*)#wink/(${ID})$`);
const PROPOSAL = new RegExp(`^projects/[a-z0-9][a-z0-9-]*/ideas/(${ID})/branches/(${ID})/` +
  `proposals/(${ID})\\.patch$`);
const ZERO = '0'.repeat(40);
const PATCH_MAX = 64 * 2 ** 20;
// a repository in the middle of something: HEAD is not "its current commit" in his sense
const BUSY = ['rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD',
  'BISECT_LOG'];
const SETTINGS = [
  '--no-optional-locks',
  '-c', 'core.hooksPath=/dev/null',
  '-c', 'core.autocrlf=false',
  '-c', 'core.fsmonitor=false',
  '-c', 'commit.gpgSign=false',
  '-c', 'apply.whitespace=nowarn',
];
const NOTHING_LEFT = 'Nothing was written in the repository';

class Refused extends Error {}
const refuse = (why) => {
  throw new Refused(why);
};

// The bench's git (S1 §5); refused in its sentence when none is ready.
function gitPath() {
  try {
    return findGit(process.env);
  } catch (err) {
    if (err instanceof Plain) return refuse(err.message.replace(/\.$/, ''));
    throw err;
  }
}

// The bench's environment: no GIT_ variable from outside, no system or global configuration, a
// fixed author; `own` adds GIT_DIR, GIT_WORK_TREE and GIT_INDEX_FILE.
function environment(own) {
  const quiet = Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_'));
  return {
    ...Object.fromEntries(quiet),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'Wink',
    GIT_AUTHOR_EMAIL: 'wink@localhost',
    GIT_COMMITTER_NAME: 'Wink',
    GIT_COMMITTER_EMAIL: 'wink@localhost',
    ...own,
  };
}

// One git call: { ok, out, err }. Never throws; nothing it prints reaches anyone but the caller.
function run(git, own, args, input) {
  try {
    const out = execFileSync(git, [...SETTINGS, ...args], {
      env: environment(own),
      cwd: own.GIT_WORK_TREE,
      input,
      encoding: 'utf8',
      maxBuffer: 2 ** 28,
      timeout: 25_000,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    return { ok: true, out: out.trim(), err: '' };
  } catch (err) {
    const first = String(err.stderr || err.message).trim().split('\n')[0];
    return { ok: false, out: '', err: first };
  }
}

// The target in its parts, or refused: an absolute path, real, with nothing that climbs.
function parse(call) {
  const m = TARGET.exec(String(call.target ?? ''));
  if (!m) {
    refuse(`${call.target} is not a local-repo target; it reads repo:<the repository's full ` +
      'path>#wink/<the bench branch\'s ID>');
  }
  const [, given, id] = m;
  if (given.split('/').some((p) => p === '..' || p === '.')) {
    refuse(`the path ${given} climbs; give the repository's own full path`);
  }
  return { given, id, ref: `refs/heads/wink/${id}` };
}

// The repository at the target: its top folder holds a .git folder of its own (not a file, as a
// linked worktree's or a submodule's is), and it is in the middle of nothing.
function repository(t) {
  let top;
  try {
    top = realpathSync(t.given);
  } catch {
    refuse(`there is no folder at ${t.given}`);
  }
  const dotGit = join(top, '.git');
  let st;
  try {
    st = lstatSync(dotGit);
  } catch {
    refuse(`${t.given} is not a git repository: it has no .git folder at its top`);
  }
  if (!st.isDirectory()) {
    refuse(`${t.given} is a linked worktree or a submodule, which local-repo does not write to`);
  }
  const busy = BUSY.find((name) => existsSync(join(dotGit, name)));
  if (busy) refuse(`${t.given} is in the middle of something (${busy} is there); finish it first`);
  return { top, dir: dotGit };
}

// What git sees of the repository, in a private place: HEAD's branch, the base commit, whether
// the branch exists. Refused when HEAD (of the repository or any linked worktree) names it.
function guard(git, r, t, own) {
  if (!run(git, own, ['check-ref-format', t.ref]).ok) refuse(`${t.ref} is not a name git takes`);
  if (!run(git, own, ['rev-parse', '--git-dir']).ok) {
    refuse(`${t.given} is not a git repository git can open`);
  }
  const heads = [join(r.dir, 'HEAD'), ...worktreeHeads(r.dir)];
  if (heads.some((f) => readText(f).trim() === `ref: ${t.ref}`)) {
    refuse(`the repository is on wink/${t.id} already, so Wink will not make it`);
  }
  if (run(git, own, ['rev-parse', '--verify', '-q', t.ref]).ok) {
    refuse(`the branch wink/${t.id} already exists; Wink proposes only on a new branch`);
  }
  if (run(git, own, ['rev-parse', '--verify', '-q', 'refs/heads/wink']).ok) {
    refuse('a branch named wink exists, so no branch can be made under wink/');
  }
  const base = run(git, own, ['rev-parse', '--verify', '-q', 'HEAD^{commit}']);
  if (!base.ok) refuse(`the repository at ${t.given} has no commit yet to build on`);
  return base.out;
}

const readText = (file) => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
};
const worktreeHeads = (dir) => {
  try {
    return readdirSync(join(dir, 'worktrees')).map((n) => join(dir, 'worktrees', n, 'HEAD'));
  } catch {
    return [];
  }
};

// The proposal the payload names, inside the Wink folder, and its branch's import, from the
// bench's own lines: { bytes, ideaDir, snapshot, from }. The branch must be the one the target
// names, and the patch's bytes the ones the bench recorded when it made the proposal.
function proposal(call, t) {
  const rel = String(call.payload ?? '');
  const m = PROPOSAL.exec(rel);
  if (!m) {
    refuse('the payload is the proposal\'s path as wink_bench op propose gave it, such as ' +
      'projects/<p>/ideas/<idea>/branches/<branch>/proposals/<snapshot>.patch');
  }
  if (m[2] !== t.id) {
    refuse(`the proposal is branch ${m[2]}'s, and the target names wink/${t.id}; name the same`);
  }
  const folder = realpathSync(call.folder);
  const file = join(folder, rel);
  const inside = (p) => p.startsWith(folder + sep);
  let real;
  try {
    real = realpathSync(file);
  } catch {
    refuse(`there is no proposal at ${rel}; make it again with wink_bench op propose`);
  }
  const st = lstatSync(real);
  if (!inside(real) || !st.isFile() || st.size > PATCH_MAX) {
    refuse(`${rel} is not a proposal Wink made in this folder`);
  }
  const ideaDir = join(folder, rel.split('/').slice(0, 4).join('/'));
  const lines = readAll(folder);
  const bench = (op) => lines.filter((l) => l.kind === 'bench' && l.ref === t.id &&
    l.body?.op === op);
  const imp = bench('import')[0]?.body;
  if (!imp?.snapshot) refuse(`branch ${t.id} was not copied from a folder, so it has no original`);
  const made = bench('propose').findLast((l) => l.body?.proposal === rel)?.body;
  const bytes = readFileSync(real);
  if (!made?.patch_sha256 || sha256hex(bytes) !== made.patch_sha256) {
    refuse('the patch is not the one the bench recorded when it made the proposal, so nothing ' +
      'was proposed; make the proposal again with wink_bench op propose');
  }
  return { bytes, ideaDir, snapshot: imp.snapshot, from: imp.from };
}

// git's name for a file's bytes, as its object store would hold them, in the format
// of the snapshot it is compared with.
const blobId = (bytes, long) => createHash(long ? 'sha256' : 'sha1')
  .update(Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), bytes]))
  .digest('hex');

// Whether a file the import copied is no longer as it was in the original: gone, another kind,
// another mode, or other bytes. Read in plain code, so no filter of the repository's runs.
function differs(top, entry) {
  const [mode, oid, path] = entry;
  const at = join(top, ...path.split('/'));
  let st;
  try {
    st = lstatSync(at);
  } catch {
    return true;
  }
  const long = oid.length === 64;
  if (mode === '120000') {
    return !st.isSymbolicLink() || blobId(Buffer.from(readlinkSync(at)), long) !== oid;
  }
  if (!st.isFile()) return true;
  const exec = (st.mode & 0o100) !== 0;
  if ((mode === '100755') !== exec) return true;
  return blobId(readFileSync(at), long) !== oid;
}

// stage 1 §5's original_changed, at the moment of the act: every file the import copied, read from
// the import snapshot in the idea's own bench, still stands in the repository's working tree as it
// was copied. The working tree is only read.
function originalChanged(git, r, p) {
  const bench = join(p.ideaDir, 'snapshots', 'git');
  const own = { GIT_DIR: bench, GIT_WORK_TREE: p.tmp, GIT_INDEX_FILE: join(p.tmp, 'none') };
  const listed = run(git, own, ['ls-tree', '-r', '-z', '--full-tree',
    `refs/wink/snap/${p.snapshot}`]);
  if (!listed.ok) refuse('the import\'s snapshot could not be read from the idea\'s bench');
  const entries = listed.out.split('\0').filter(Boolean).map((e) => {
    const [meta, path] = e.split('\t');
    const [mode, , oid] = meta.split(' ');
    return [mode, oid, path];
  });
  return entries.some((e) => differs(r.top, e));
}

// Each act's private place: a temporary folder of its own, removed by its exact path after.
function withPrivate(work) {
  const tmp = mkdtempSync(join(tmpdir(), 'wink-local-repo-'));
  try {
    return work(tmp);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

// Everything a propose is refused for, before any object is written; then the patch tried on the
// repository's current commit in the private index (`--check` writes nothing). Answers the parts
// dispatch needs.
function prepare(call, tmp) {
  const t = parse(call);
  const git = gitPath();
  const r = repository(t);
  const own = { GIT_DIR: r.dir, GIT_WORK_TREE: tmp, GIT_INDEX_FILE: join(tmp, 'index') };
  const base = guard(git, r, t, own);
  const p = { ...proposal(call, t), tmp };
  let from = null;
  try {
    from = realpathSync(p.from);
  } catch {
    from = null;
  }
  if (from !== r.top) {
    refuse(`branch ${t.id} was copied from ${p.from}, not from the top of ${t.given}`);
  }
  if (originalChanged(git, r, p)) {
    refuse('the repository\'s copy of the branch\'s files changed since Wink copied them, so ' +
      'the proposal could undo his newer work; copy them again into a new branch');
  }
  if (!run(git, own, ['read-tree', base]).ok) refuse('git could not read the current commit');
  const tried = run(git, own, ['apply', '--cached', '--check', '-'], p.bytes);
  if (!tried.ok) {
    refuse(`the change does not apply to the repository's current commit (${tried.err})`);
  }
  return { t, git, own, base, p };
}

const answer = (work) => {
  try {
    return work();
  } catch (err) {
    if (err instanceof Refused) return { refused: err.message };
    throw err;
  }
};

export function capture(call) {
  const out = answer(() => withPrivate((tmp) => {
    if (call.verb === 'undo') return undoCapture(call, tmp);
    if (call.verb !== 'propose') refuse(`local-repo does only propose and undo, not ${call.verb}`);
    prepare(call, tmp);
    return { exists: false, token: null, refuse: null };
  }));
  return out.refused ? { exists: null, token: null, refuse: out.refused } : out;
}

// What local-repo refuses before anything is sent, heard before a knock (S7, rulings after the
// real host): its capture's refusal, since its capture reads only this computer, and runs git
// only in a private place of its own.
export function shape(call) {
  const c = capture(call);
  return c.refuse ?? (c.exists == null ? 'it cannot tell what is there now' : null);
}

function undoCapture(call, tmp) {
  const t = parse(call);
  const git = gitPath();
  const r = repository(t);
  const own = { GIT_DIR: r.dir, GIT_WORK_TREE: tmp, GIT_INDEX_FILE: join(tmp, 'index') };
  const now = run(git, own, ['rev-parse', '--verify', '-q', t.ref]);
  if (!now.ok) return { exists: false, token: null, refuse: 'the branch is already gone' };
  if (now.out !== call.undoes?.evidence?.commit) {
    return { exists: true, token: null, refuse: 'the branch moved past the commit Wink made, ' +
      'so deleting it would destroy his work' };
  }
  return { exists: true, token: { commit: now.out }, refuse: null };
}

const message = (summary, key) =>
  `${[...String(summary ?? 'A proposal from Wink').split('\n')[0]].slice(0, 72).join('')}\n\n` +
  `Wink-Key: ${key}\n`;

export function dispatch(call, secret, key) {
  const out = answer(() => withPrivate((tmp) => {
    const { t, git, own, base, p } = prepare(call, tmp);
    const step = (args, input) => {
      const r = run(git, own, args, input);
      if (r.ok) return r.out;
      return refuse(`${r.err}. The objects git wrote are left unreachable, and git's own ` +
        'collection removes them');
    };
    step(['apply', '--cached', '-'], p.bytes);
    const tree = step(['write-tree']);
    const commit = step(['commit-tree', '--no-gpg-sign', tree, '-p', base, '-F', '-'],
      message(call.summary, key));
    step(['update-ref', '-m', `wink: proposal ${key.slice(0, 12)}`, t.ref, commit, ZERO]);
    return { sent: 'yes', detail: `wink/${t.id} made at ${commit}, on ${base}` };
  }));
  if (!out.refused) return out;
  const said = /unreachable/.test(out.refused) ? out.refused : `${out.refused}. ${NOTHING_LEFT}`;
  return { sent: 'no', detail: said };
}

// A propose is present once the branch's head carries the act's key as its last line; an undo
// once the branch is gone.
export function check(call, secret, key) {
  const out = answer(() => withPrivate((tmp) => {
    const t = parse(call);
    const git = gitPath();
    const r = repository(t);
    const own = { GIT_DIR: r.dir, GIT_WORK_TREE: tmp, GIT_INDEX_FILE: join(tmp, 'index') };
    const now = run(git, own, ['rev-parse', '--verify', '-q', t.ref]);
    if (call.verb === 'undo') {
      if (!now.ok) return { found: 'present', evidence: { ref: t.ref, removed: true } };
      return { found: now.out === call.undoes?.evidence?.commit ? 'absent' : 'cannot-tell',
        evidence: { ref: t.ref, commit: now.out } };
    }
    if (!now.ok) return { found: 'absent', evidence: { ref: t.ref } };
    const body = run(git, own, ['cat-file', 'commit', now.out]);
    const last = body.out.replace(/\n+$/, '').split('\n').at(-1);
    if (last !== `Wink-Key: ${key}`) {
      return { found: 'cannot-tell', evidence: { ref: t.ref, why: 'its head has another key' } };
    }
    return { found: 'present', evidence: { ref: t.ref, commit: now.out } };
  }));
  return out.refused ? { found: 'cannot-tell', evidence: { why: out.refused } } : out;
}

// The branch deleted with its old value given, so git refuses if it moved since the capture.
export function undo(call, token) {
  const out = answer(() => withPrivate((tmp) => {
    const t = parse(call);
    const git = gitPath();
    const r = repository(t);
    const own = { GIT_DIR: r.dir, GIT_WORK_TREE: tmp, GIT_INDEX_FILE: join(tmp, 'index') };
    if (!/^[0-9a-f]{40,64}$/.test(token?.commit ?? '')) refuse('there is no captured commit');
    const gone = run(git, own, ['update-ref', '-d', t.ref, token.commit]);
    if (!gone.ok) refuse(gone.err);
    return { sent: 'yes', detail: `wink/${t.id} deleted` };
  }));
  return out.refused ? { sent: 'no', detail: out.refused } : out;
}

