// pack/bench/, the bench, a part of its own since stage 5 (S5 §12). Its written rule:
//   It snapshots, restores, copies and backs up. It never decides allow, knock or deny, and never
//   reads or writes the person's approved rules or the state directory's approvals; only a backup
//   copies them, byte for byte and unread (backup.mjs). It appends to the log only through
//   ctx.log. It writes only in an idea's branches/*/work/ and snapshots/, a backup only at the
//   place the gate hands it, and a restore test only in the state directory's scratch place.
//
// The bench (stage 1 contract, section 5, with section 13's rulings; S5 §9): a branch's own work
// folder, with exact snapshots kept per idea by one of two paths, fixed by the idea's first
// snapshot: git, in one private git directory (git.mjs), or plain copies where git is not ready
// (copy.mjs). An undo only: it fences nothing in.
//
// The three entry points are fixed, so the records (S1.2) and the seal (S1.3) can call them:
//   makeWorkspace(ctx, { ideaDir, branch, from, copy_of, include })
//       makes <ideaDir>/branches/<branch>/work/ (empty, forked from a snapshot, or copied from an
//       existing folder), takes its first snapshot, logs one `bench` line, and returns
//       { snapshot, tree, files, bytes, left_behind, via }.
//   snapshot(ctx, { ideaDir, branch })
//       returns { snapshot, tree, files, bytes, ms, changed, via } and logs one `bench` line.
//   benchTool(args, ctx)
//       the wink_bench tool: op snapshot, restore or propose, for a branch ID.
// Each refuses with a Plain error, one sentence (benchTool answers it as `error`). Every answer
// and every `bench` line says `via`: git or copy.

import { mkdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readAll } from '../gate/lib/log.mjs';
import { Plain, expandHome, stateDir } from '../gate/lib/paths.mjs';
import { ID, copyIn, four, ls, real, there, within } from './files.mjs';
import { gitReady, gitStore } from './git.mjs';
import { copyStore } from './copy.mjs';

// which git the bench would use, or a refusal naming xcode-select --install; the check-up reads it
export { findGit } from './git.mjs';

const PACK = resolve(fileURLToPath(new URL('..', import.meta.url)));
const logBench = (ctx, branch, body) =>
  ctx.log({ source: 'gate', stamp: 'happened', kind: 'bench', ref: branch, body });

// The idea's path: the one its first snapshot took, or, for an idea with none, git where it is
// ready and copies where it is not (S5 §9). One idea never mixes them.
function storeFor(ctx, ideaDir, work, index) {
  const snaps = join(ideaDir, 'snapshots');
  let copy = Boolean(there(join(snaps, 'copy')));
  if (!copy && !there(join(snaps, 'git', 'HEAD'))) copy = !gitReady(ctx.env);
  return copy ? copyStore(ideaDir, work) : gitStore(ctx, ideaDir, work, index);
}

// S1 §13: copy_of never brings the home folder, Wink's own places or private settings into the
// folder.
function refusePrivate(ctx, src) {
  const at = real(src);
  const home = real(homedir());
  const kept = [
    ['the Wink folder', ctx.folder().dir],
    ["Wink's state directory", stateDir(ctx.env)],
    ['the pack', PACK],
  ];
  const hit = kept.find(([, p]) => within(at, real(p)) || within(real(p), at));
  let why = null;
  if (within(home, at)) {
    why = 'is the home folder, or holds it';
  } else if (hit) {
    why = `is, holds or lies inside ${hit[0]}`;
  } else if (
    ['.ssh', '.aws', '.gnupg', '.config', 'Library'].some((d) => within(at, join(home, d)))
  ) {
    why = 'lies inside ~/.ssh, ~/.aws, ~/.gnupg, ~/.config or ~/Library, where keys and ' +
      'settings live';
  }
  if (why) {
    throw new Plain(
      `The bench will not copy ${src}: it ${why}. Name the project's own folder instead.`,
    );
  }
}

export function makeWorkspace(ctx, { ideaDir, branch, from, copy_of, include }) {
  if (!ID.test(branch ?? '')) {
    throw new Plain('The bench makes a work folder only for a branch with a Wink ID.');
  }
  const dir = join(ideaDir, 'branches', branch);
  const work = join(dir, 'work');
  // the path first: on git's, with none ready, nothing is made
  const store = storeFor(ctx, ideaDir, work, branch);
  if (ls(work).length) {
    throw new Plain(
      `Branch ${branch} already has a work folder with files in it; the bench fills only a new ` +
      'one.',
    );
  }
  const src = copy_of ? resolve(expandHome(copy_of)) : null;
  if (src) refusePrivate(ctx, src);
  if (src && !there(real(src))?.isDirectory()) {
    throw new Plain(`There is no folder at ${src} to copy.`);
  }
  const made = !there(dir);
  try {
    let m;
    if (src) {
      m = copyIn(src, include, work);
    } else {
      mkdirSync(work, { recursive: true });
      m = { left: [] };
    }
    // the source's identity (git needs work/ to exist)
    const fork = !src && from && from !== 'empty' ? store.identity(from) : null;
    // the snapshot, into this branch's own work tree and index
    if (fork) store.checkout(from);
    const s = store.save();
    if (fork && s.tree !== fork) {
      throw new Plain(
        `The new work folder did not come out equal to snapshot ${from}, so the branch was not ` +
        'made.',
      );
    }
    const via = store.via;
    if (src) {
      logBench(ctx, branch, {
        op: 'import',
        ...four(s),
        from: src,
        ...(include ? { include } : {}),
        left_behind: m.left,
        via,
      });
    } else {
      logBench(ctx, branch, {
        op: fork ? 'fork' : 'snapshot',
        ...four(s),
        from: fork ? from : 'empty',
        via,
      });
    }
    return { ...four(s), left_behind: m.left, via };
  } catch (err) {
    // only what this call made
    rmSync(made ? dir : work, { recursive: true, force: true });
    throw err;
  }
}

// `changed`: whether work/ differs from the tree of the branch's newest bench line, null with none,
// so a session can tell that an earlier one left work there unsaved (T0's sixth finding).
export function snapshot(ctx, { ideaDir, branch }) {
  const t0 = Date.now();
  const work = join(ideaDir, 'branches', branch, 'work');
  const last = readAll(ctx.folder().dir)
    .findLast((l) => l.kind === 'bench' && l.ref === branch && l.body?.tree)?.body.tree;
  const store = storeFor(ctx, ideaDir, work, branch);
  const s = four(store.save());
  logBench(ctx, branch, { op: 'snapshot', ...s, via: store.via });
  return { ...s, ms: Date.now() - t0, changed: last ? s.tree !== last : null, via: store.via };
}

function propose(store, b) {
  const imp = readAll(b.folder)
    .find((l) => l.kind === 'bench' && l.ref === b.branch && l.body?.op === 'import')?.body;
  if (!imp) {
    throw new Plain(
      'This branch was not copied from a folder with copy_of, so there is no original to write ' +
      'a patch for.',
    );
  }
  return store.propose(b, imp);
}

// A branch's folders, found from its ID inside the Wink folder.
function findBranch(ctx, branch) {
  if (!ID.test(branch ?? '')) {
    throw new Plain('wink_bench needs a branch ID, as wink_record gave it.');
  }
  const folder = ctx.folder().dir;
  const projects = join(folder, 'projects');
  for (const p of ls(projects)) {
    for (const i of ls(join(projects, p, 'ideas'))) {
      const ideaDir = join(projects, p, 'ideas', i);
      const dir = join(ideaDir, 'branches', branch);
      if (there(join(dir, 'work'))?.isDirectory()) {
        return { folder, ideaDir, branch, dir, work: join(dir, 'work') };
      }
    }
  }
  throw new Plain(`No branch ${branch} with a work folder is in this Wink folder.`);
}

export function benchTool(args, ctx) {
  try {
    const t0 = Date.now();
    const b = findBranch(ctx, args?.branch);
    const op = args?.op;
    if (op === 'snapshot') return snapshot(ctx, b);
    if (op !== 'restore' && op !== 'propose') {
      throw new Plain('wink_bench takes op snapshot, restore or propose.');
    }
    const store = storeFor(ctx, b.ideaDir, b.work, b.branch);
    const via = store.via;
    const r = op === 'restore' ? store.restore(args.snapshot) : propose(store, b);
    const { to, saved_first, matched, proposal, original_changed, patch_sha256 } = r;
    logBench(ctx, b.branch, {
      op,
      ...four(r),
      ...(op === 'restore'
        ? { to, saved_first, matched }
        : { proposal, original_changed, patch_sha256 }),
      via,
    });
    return { ...r, ms: Date.now() - t0, via };
  } catch (err) {
    if (err instanceof Plain) return { error: err.message };
    throw err;
  }
}
