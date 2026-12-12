// The host's shell sandbox as the gate reads it (stage 2 §9, §18). The host reads its project
// settings only from the folder a session starts in, so the gate reads the same files: that
// folder's .claude/settings.local.json over its .claude/settings.json, and, when the folder lies
// inside a git repository, the local file at the repository's root above both, where the host
// keeps it today (its settings page). From the person's user-level file it reads only the keys
// that add a place a command may write, because the host merges those lists across files; it
// never logs or prints their values. What the gate cannot see (a setting given on the command
// line, a managed setting, a folder added with --add-dir or /add-dir) it does not assume; a file
// it cannot read, or a setting it does not understand, reads as not fenced. pack/doctor/ reports
// through this same reading.
//
// Four states:
//   off     the sandbox is not on for that folder
//   open    on, but a command may leave it, or the Wink folder's policy, log, kit or WINK.md can
//           be written by a command
//   fenced  on, no command may leave it (allowUnsandboxedCommands false, no excluded command),
//           and each of those four is denied by name or lies outside the starting folder with
//           no added write directory reaching it
//   kept    fenced, and the session started inside the folder of the idea it works, with no
//           added write directory reaching the Wink folder outside the starting folder: the
//           sandbox itself keeps a command out of every other idea; or kept by a run (below)

import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { expandHome, stateDir } from './paths.mjs';
import { runStart } from './runlines.mjs';

export const GUARDED = ['policy', 'log', 'kit', 'WINK.md'];
const fold = (p) => (process.platform === 'darwin' || process.platform === 'win32'
  ? p.toLowerCase()
  : p);

// A path made absolute, its existing part's links followed, without a trailing separator.
function real(p) {
  let at = resolve(p);
  const rest = [];
  while (!existsSync(at) && dirname(at) !== at) {
    rest.unshift(basename(at));
    at = dirname(at);
  }
  try {
    at = realpathSync.native(at);
  } catch {
    /* kept as resolved */
  }
  return fold(join(at, ...rest)).replace(/[\\/]+$/, '') || sep;
}
const inside = (p, d) => p === d || p.startsWith(d.endsWith(sep) ? d : d + sep);

// The settings files the host reads for a session started in `start`, highest first.
export function settingsFiles(start) {
  const own = ['settings.local.json', 'settings.json'].map((n) => join(start, '.claude', n));
  let at = start;
  while (!existsSync(join(at, '.git')) && dirname(at) !== at) at = dirname(at);
  const repo = existsSync(join(at, '.git')) && at !== start && at !== homedir();
  return repo ? [join(at, '.claude', 'settings.local.json'), ...own] : own;
}

// A path given in a sandbox or permission setting, as an absolute path; a relative one anchors at
// the starting folder. An Edit or Write rule's path may also open with // (absolute) or /
// (the project, here the starting folder). Null for one the gate cannot place.
function placed(p, start, rule = false) {
  if (typeof p !== 'string' || !p) return null;
  let path = p;
  if (rule && path.startsWith('//')) path = path.slice(1);
  else if (rule && path.startsWith('/')) path = `.${path}`;
  // a pattern counts from the folder before its first wildcard
  const cut = path.search(/[*?[{]/);
  if (cut >= 0) path = path.slice(0, cut).replace(/[^/]*$/, '') || '.';
  return real(isAbsolute(expandHome(path)) ? expandHome(path) : resolve(start, path));
}

// What one settings file says, or null when it cannot be read as an object.
function readSettings(file) {
  let json;
  try {
    json = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    return err.code === 'ENOENT' ? {} : null;
  }
  return json && typeof json === 'object' && !Array.isArray(json) ? json : null;
}

const list = (v) => (v === undefined ? [] : [v].flat());

// The places one settings file adds for a command to write, each { key, dir }: the sandbox's
// allowWrite, permissions.additionalDirectories and Edit or Write allow rules. A relative sandbox
// path anchors at `anchor` (the folder the file belongs to); a rule's path at the starting folder.
// dir is null for one the gate cannot place, such as a bare tool name.
function writeDirs(json, from, anchor) {
  const out = [];
  for (const p of list(json.sandbox?.filesystem?.allowWrite)) {
    out.push({ key: 'sandbox.filesystem.allowWrite', dir: placed(p, anchor) });
  }
  for (const p of list(json.permissions?.additionalDirectories)) {
    out.push({ key: 'permissions.additionalDirectories', dir: placed(p, anchor) });
  }
  // a rule naming no path adds no place a sandboxed command may write (the real host, 11 December
  // 2026: with only such rules reaching a folder, a write to its parent was refused); one naming
  // a path counts by that path, and one whose form the gate cannot read counts as reaching
  for (const rule of list(json.permissions?.allow)) {
    const m = /^(Edit|Write|MultiEdit|NotebookEdit)(\((.*)\))?$/.exec(String(rule));
    const named = m && m[2] !== undefined;
    if (named) out.push({ key: 'permissions.allow', dir: placed(m[3], from, true) });
  }
  return out;
}

// The person's user-level settings file: settings.json in CLAUDE_CONFIG_DIR when it is set, where
// the host keeps it then, else ~/.claude/settings.json. WINK_USER_SETTINGS names another file, for
// the saved cases only, so no case reads the person's own.
export function userFile(env = process.env) {
  if (env.WINK_USER_SETTINGS) return env.WINK_USER_SETTINGS;
  const config = env.CLAUDE_CONFIG_DIR ? expandHome(env.CLAUDE_CONFIG_DIR) : null;
  return join(config ?? join(homedir(), '.claude'), 'settings.json');
}

// Kept by a run (S4, rulings after T1). Wink's runner gives the sandbox block on the host's command
// line, which the gate cannot read, picks the session's ID, and names that session and the idea it
// keeps it to (`kept_to`) in its run.started line. Such a session is kept to that idea when that
// line, as the runner wrote it (runlines.mjs), names it, until a run.ended points at it, and the
// folder it started in (`from`, which the hook takes from the class on the record) lies inside that
// idea's folder. Nothing else makes a session kept without a settings file the gate can read; a
// session a run's shell starts has another ID.
function keptByRun(folder, from, ideaPath, env, session) {
  if (!session || typeof ideaPath !== 'string' || !ideaPath) return false;
  const run = runStart(folder, stateDir(env), session);
  return run?.body.kept_to === basename(ideaPath) &&
    inside(from, real(join(real(folder), ideaPath)));
}

// The state for a session started in `start` that works the idea at `ideaPath` (relative to the
// Wink folder, or none).
export const sandboxState = (folder, start, ideaPath, env) =>
  sandboxReading(folder, start, ideaPath, env).state;

// The same, with what the person's user-level file did: `user` is 'unreadable' when it exists but
// cannot be read, and `keys` names each of its keys whose entry reaches the Wink folder (the key,
// never its value). `unplaced` names those with an entry the gate cannot place; `opens` those
// with an entry reaching one of GUARDED that no denyWrite here names, and `opened` those paths;
// `beyond` those with an entry reaching the Wink folder outside the starting folder.
// A path the starting folder's own settings deny by name stays refused inside a wider user-level
// allowance (the real host, 11 December 2026), so an entry reaching a named path opens nothing.
// With `session`, the hook's, a session Wink's runner started can read as kept.
export function sandboxReading(folder, start, ideaPath, env = process.env, session = null) {
  let more = { unplaced: [], opens: [], opened: [], beyond: [] };
  const said = (state, user = null, keys = []) => ({ state, user, keys, ...more });
  if (typeof start !== 'string' || !isAbsolute(start)) return said('off');
  const from = real(start);
  // its user-level settings do not reach it (--setting-sources project,local, S4 §5)
  if (keptByRun(folder, from, ideaPath, env, session)) return said('kept');
  let enabled = null, leave = null, unsure = false;
  const denied = [], added = [];
  for (const file of settingsFiles(from)) {
    const json = readSettings(file);
    if (!json) {
      unsure = true;
      continue;
    }
    const box = json.sandbox ?? {};
    if (enabled === null && typeof box.enabled === 'boolean') enabled = box.enabled;
    if (leave === null && typeof box.allowUnsandboxedCommands === 'boolean') {
      leave = box.allowUnsandboxedCommands;
    }
    if (list(box.excludedCommands).length) unsure = true; // commands that run outside it
    for (const p of list(box.filesystem?.denyWrite)) denied.push(placed(p, from));
    added.push(...writeDirs(json, from, from));
  }
  // the person's user-level file: only the keys that add a place to write, which the host merges
  // with the project's (ruling of 10 December 2026); nothing else in it is read
  const user = readSettings(userFile(env));
  const theirs = user ? writeDirs(user, from, dirname(userFile(env))) : [];
  added.push(...theirs);
  const root = real(folder);
  // an added place reaches the Wink folder when one holds the other; one it cannot place does
  const reaches = (d) => !d || inside(d, root) || inside(root, d);
  const keysOf = (es) => [...new Set(es.map((e) => e.key))];
  const keys = keysOf(theirs.filter((e) => reaches(e.dir)));
  const named = (p) => denied.some((d) => d && inside(p, d));
  const touches = (p, d) => !d || inside(p, d) || inside(d, p);
  const open = GUARDED.filter((n) => !named(join(root, fold(n))));
  const opening = theirs.filter((e) => open.some((n) => touches(join(root, fold(n)), e.dir)));
  more = {
    unplaced: keysOf(theirs.filter((e) => !e.dir)),
    opens: keysOf(opening),
    opened: open.filter((n) => opening.some((e) => touches(join(root, fold(n)), e.dir))),
    beyond: keysOf(theirs.filter((e) => reaches(e.dir) && !(e.dir && inside(e.dir, from)))),
  };
  if (enabled !== true) return said('off', null, keys);
  if (!user) return said('open', 'unreadable', keys);
  if (unsure || leave !== false) return said('open', null, keys);
  const guarded = GUARDED.map((n) => join(root, fold(n))).every((p) => named(p) ||
    (!inside(p, from) && added.every(({ dir: d }) => d && !touches(p, d))));
  if (!guarded) return said('open', null, keys);
  const idea = typeof ideaPath === 'string' && ideaPath ? real(join(root, ideaPath)) : null;
  const kept = idea &&
    inside(from, idea) &&
    added.every(({ dir: d }) => !reaches(d) || (d && inside(d, from)));
  return said(kept ? 'kept' : 'fenced', null, keys);
}
