// The bench's git path (stage 1 contract, section 5): exact snapshots kept in one private git
// directory per idea, <idea>/snapshots/git/. Moved unchanged from pack/work/bench.mjs in S5.1.
// Never touched, by any command here: the work's own .git, a nested repository, a media file.

import { execFileSync } from 'node:child_process';
import { accessSync, constants, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join, relative } from 'node:path';
import { newId } from '../gate/lib/ids.mjs';
import { sha256hex } from '../gate/lib/canonical.mjs';
import { Plain } from '../gate/lib/paths.mjs';
import {
  CASE_FREE, EXCLUDE, ID, copyIn, four, measure, posix, refuseOver, there,
} from './files.mjs';

const NO_GIT = 'The bench needs git, and none is ready on this machine. On a Mac, run ' +
  'xcode-select --install once, then try again.';

// Which git (S1 §5), through the PATH: on macOS a git outside /usr/bin, or /usr/bin/git once
// `xcode-select -p` succeeds (before that the /usr/bin/git shim opens an installer); elsewhere one
// that runs.
export function findGit(env = process.env) {
  const onPath = (name) => (env.PATH ?? '')
    .split(delimiter)
    .filter(Boolean)
    .map((d) => join(d, name))
    .find((p) => {
      try {
        accessSync(p, constants.X_OK);
        return statSync(p).isFile();
      } catch {
        return false;
      }
    });
  const runs = (cmd, args) => {
    try {
      execFileSync(cmd, args, { stdio: 'ignore', timeout: 10_000 });
      return true;
    } catch {
      return false;
    }
  };
  const git = onPath('git');
  const xs = onPath('xcode-select');
  if (git && process.platform !== 'darwin' && runs(git, ['--version'])) return git;
  if (
    git &&
    process.platform === 'darwin' &&
    (dirname(git) !== '/usr/bin' || (xs && runs(xs, ['-p'])))
  ) return git;
  throw new Plain(NO_GIT);
}

// git for one branch's work/ (or a scratch folder), in the idea's private directory. Every call has
// the contract's environment and -c settings, a fixed author, and no global or system
// configuration.
function gitFor(ctx, ideaDir, work, index) {
  const gitPath = findGit(ctx.env);
  const dir = join(ideaDir, 'snapshots', 'git');
  const none = join(dir, 'wink-no-excludes');
  const quiet = {
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_'))),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null', // his global config turns on LFS filters
  };
  const env = {
    ...quiet,
    GIT_DIR: dir,
    GIT_WORK_TREE: work,
    GIT_INDEX_FILE: join(dir, `index-${index}`),
    GIT_AUTHOR_NAME: 'Wink',
    GIT_AUTHOR_EMAIL: 'wink@localhost',
    GIT_COMMITTER_NAME: 'Wink',
    GIT_COMMITTER_EMAIL: 'wink@localhost',
  };
  const run = (args, e, cwd) => {
    try {
      return execFileSync(gitPath, args, {
        env: e,
        cwd,
        encoding: 'utf8',
        maxBuffer: 2 ** 30,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      throw new Error(`the bench's git ${args.find((a) => /^[a-z][a-z-]+$/.test(a))} failed: ` +
        `${String(err.stderr || err.message).trim().split('\n')[0]}`);
    }
  };
  if (!there(join(dir, 'HEAD'))) {
    // once per idea: bare, and without GIT_WORK_TREE, which git refuses here
    run(['init', '-q', '--bare', dir], quiet);
    // core.excludesFile: an empty list, so nobody's ignore rules apply
    writeFileSync(none, '');
    // attributes that outrank the work's own: bytes go in and come back unchanged
    mkdirSync(join(dir, 'info'), { recursive: true });
    writeFileSync(
      join(dir, 'info', 'attributes'),
      '* -text -eol -filter -ident -working-tree-encoding\n',
    );
  }
  const settings = [
    '-c', 'core.hooksPath=/dev/null',
    '-c', 'core.autocrlf=false',
    '-c', `core.excludesFile=${none}`,
  ];
  // pathspecs are read from work/, once it exists
  return (...args) => run([...settings, ...args], env, there(work) ? work : dir);
}

// The tree of work/ as it is now, in the branch's own index; refused past the size limits.
function takeTree(g, work) {
  const m = measure(work);
  refuseOver(m);
  // the index starts from nothing, so the picture is exactly what work/ holds now
  g('read-tree', '--empty');
  // --force, so the work's .gitignore cannot drop .env; media and each nested repository excluded
  // by pathspec
  g('add', '--all', '--force', '--', '.', ...EXCLUDE,
    ...m.nested.map((n) => `:(exclude,top,literal)${n}`));
  return { ...m, tree: g('write-tree').trim() };
}

// A snapshot: the tree, held by a commit under refs/wink/snap/<id>. HEAD and branches are never
// used.
function save(g, work) {
  const t = takeTree(g, work);
  const id = newId();
  const commit = g('commit-tree', t.tree, '-m', id).trim();
  g('update-ref', `refs/wink/snap/${id}`, commit);
  return { ...t, snapshot: id };
}

function snapTree(g, id) {
  try {
    if (ID.test(id ?? '')) {
      return g('rev-parse', '--verify', '-q', `refs/wink/snap/${id}^{tree}`).trim();
    }
  } catch { /* none */ }
  throw new Plain(
    `This idea has no snapshot called ${id ?? '(none given)'}; name one of the snapshot IDs the ` +
    'bench gave.',
  );
}

function restore(g, work, to) {
  const target = snapTree(g, to);
  const { nested } = measure(work);
  // A folder that became a repository of its own since the snapshot: putting files back would
  // write inside it.
  const clash = nested.length
    ? g('ls-tree', '--name-only', '-z', target, '--', ...nested).split('\0').filter(Boolean)
    : [];
  if (clash.length) {
    throw new Plain(
      `Snapshot ${to} holds files in ${clash.join(', ')}, where a git repository of its own now ` +
      'stands, which the bench leaves alone; move it out of the work folder, then restore again.',
    );
  }
  // the present, saved first, so the restore itself can be undone
  const first = save(g, work);
  // changed and deleted files back, modes and links kept, added files removed
  g('read-tree', '--reset', '-u', `refs/wink/snap/${to}`);
  // anything still untracked; one -f never enters a nested repository
  g('clean', '-d', '-f', '-x', ...CASE_FREE, '--', '.');
  // the tree again: matched compares tree IDs
  const now = { ...takeTree(g, work), snapshot: to };
  return { ...four(now), to, saved_first: first.snapshot, matched: now.tree === target };
}

// Whether the original's included files still give the import's tree: copied again (only read)
// into a scratch folder beside the private directory, pictured with an index of its own, then
// removed.
function originalChanged(ctx, b, imp) {
  const id = newId();
  const tmp = join(b.ideaDir, 'snapshots', `check-${id}`);
  try {
    copyIn(imp.from, imp.include, tmp);
    return takeTree(gitFor(ctx, b.ideaDir, tmp, `check-${id}`), tmp).tree !== imp.tree;
  } catch {
    // gone, moved, grown past the limits or unreadable: it no longer gives the import's tree
    return true;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
    rmSync(join(b.ideaDir, 'snapshots', 'git', `index-check-${id}`), { force: true });
  }
}

// The patch from the import snapshot to the present, for the person to apply to the original.
function propose(ctx, b, g, imp) {
  // the present is the latest snapshot
  const s = save(g, b.work);
  const patch = g(
    'diff',
    '--binary',
    '--no-ext-diff',
    `refs/wink/snap/${imp.snapshot}`,
    `refs/wink/snap/${s.snapshot}`,
  );
  const file = join(b.dir, 'proposals', `${s.snapshot}.patch`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, patch);
  return {
    ...four(s),
    proposal: posix(relative(b.folder, file)),
    // the bytes the repository tool will refuse to carry if they change (S7 rulings)
    patch_sha256: sha256hex(Buffer.from(patch, 'utf8')),
    files_changed: (patch.match(/^diff --git /gm) ?? []).length,
    original_changed: originalChanged(ctx, b, imp),
  };
}

// The git path as the bench's entry module uses either path: save, the identity of a snapshot
// (git's tree ID), checkout into an empty work/, restore, propose.
export function gitStore(ctx, ideaDir, work, index) {
  const g = gitFor(ctx, ideaDir, work, index);
  return {
    via: 'git',
    save: () => save(g, work),
    identity: (id) => snapTree(g, id),
    checkout: (id) => g('read-tree', '--reset', '-u', `refs/wink/snap/${id}`),
    restore: (to) => restore(g, work, to),
    propose: (b, imp) => propose(ctx, b, g, imp),
  };
}

// Whether git is ready, for an idea whose first snapshot is still to be taken.
export function gitReady(env) {
  try {
    return Boolean(findGit(env));
  } catch {
    return false;
  }
}
