// wink doctor (CONTRACT section 10), the facts: a check-up that only reads. It never repairs,
// never decides allow, knock or deny, never writes a file or a log line, never opens the network.
// It reads the folder, the state directory, the pack's own files and the host's settings files;
// for stage 4 it also looks for `claude` as the runner would and whether the background service's
// LaunchAgent file exists (S4 §5, §8), without opening it.
// examine() gathers the facts (the --json form); words.mjs says them as sentences.

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expandHome, findFolder, stateDir } from '../gate/lib/paths.mjs';
import {
  ABSENT_MEANS,
  DEFAULTS,
  kitVersion,
  moneyUnit,
  openFolder,
  parseRecord,
  readGrants,
} from '../gate/lib/folder.mjs';
import { PAGE, firstRunFacts, hostFacts } from './first-run.mjs';
import {
  STRICTER,
  approvedSettings,
  changedOutside,
  isApproved,
  isFrozen,
  refusedToday,
} from '../gate/lib/anchor.mjs';
import { readAll, verify } from '../gate/lib/log.mjs';
import { entriesOf } from '../board/view.mjs';
import { grantProblem } from '../gate/lib/decide.mjs';
import { GATE_VERSION, INSTRUCTIONS, listTools } from '../gate/lib/tools.mjs';
import { kitCounts } from '../work/kit.mjs';
import { accountOf, present, storeCommand } from '../gate/lib/secret.mjs';
import { readTable } from '../gate/lib/classify.mjs';
import { sha256hex } from '../gate/lib/canonical.mjs';
import { sandboxReading } from '../gate/lib/sandbox.mjs';
import { kindsOfThing } from '../memory/schema.mjs';
import { packsState } from '../gate/lib/packs.mjs';
import { methodsChanged } from '../share/index.mjs';
import { findClaude } from '../run/claude.mjs';
import { installLine, uninstallLine } from '../run/service.mjs';

const PACK = fileURLToPath(new URL('../', import.meta.url));
export const CAP = { instructions: 1200, tool: 300, total: 6000 };
export const DAY = 86_400_000;
const TREE = [
  'kit', 'packs', 'methods', 'policy', 'policy/grants', 'you', 'log', 'inbox', 'outbox',
  'schema.md', 'projects', 'handovers', 'index',
];
// The block the person adds by hand is first run's (./first-run.mjs). LISTED: the paths its
// denyWrite should hold; the first four must be there for the shell to be fenced from the folder.
const LISTED = ['policy', 'log', 'kit', 'WINK.md', 'you', 'queue.md'];
// The oldest Node the gate runs on (CLAUDE.md; S5 §6: "WinkOS needs Node 20 or later").
export const NODE_MINIMUM = 20;
// Stage 7's settings, where a new folder starts them though its file does not name them (S7 §3,
// §6, §7): the dial, the packs turned off, and the export's place.
const STAGE7_STARTS = { methods_per_run: '3', packs_off: '', export_to: '' };
const FIVE = ['id', 'type', 'format', 'created', 'source'];
const DIRECTED = ['lower', 'higher', 'money', 'off', 'common', 'joined'];

// Each project's own approved settings: { project, stricter, own, not_read }, each a list of
// { key, value, folder }: a key it made stricter for itself; a key with no direction, which is its
// own; and a key Wink does not read there, being freer than the folder's or the folder's only.
function projectSettings(dir, state) {
  const root = join(dir, 'policy', 'projects');
  const folderNow = approvedSettings(dir, state);
  const names = existsSync(root) ? readdirSync(root).filter((n) => n.endsWith('.md')).sort() : [];
  return names.flatMap((n) => {
    const file = join(root, n);
    const bytes = readFileSync(file);
    if (!isApproved(state, file, sha256hex(bytes))) return [];
    const project = basename(n, '.md');
    const own = Object.fromEntries(parseRecord(bytes.toString('utf8'), n).header);
    const eff = approvedSettings(dir, state, project);
    const row = (key) => ({ key, value: own[key], folder: folderNow[key] ?? null });
    const keys = Object.keys(own).filter((k) => !FIVE.includes(k)).map(row);
    const taken = (r) => String(eff[r.key] ?? '') === String(r.value).trim();
    return [{
      project,
      stricter: keys.filter((r) => taken(r) && DIRECTED.includes(STRICTER[r.key]) &&
        String(r.folder ?? '') !== String(r.value).trim()),
      own: keys.filter((r) => taken(r) && STRICTER[r.key] === 'project'),
      not_read: keys.filter((r) => !taken(r)),
    }];
  });
}

// Each widening of a learned method in the log: { name, path, to, at, by }, by being the person
// on the board, or a line he typed, cited by its ID.
function widenings(dir, lines) {
  return lines.filter((l) => l.kind === 'record.written' && l.body?.widened).map((l) => {
    let name = l.body.path;
    try {
      name = parseRecord(readFileSync(join(dir, l.body.path), 'utf8')).header.get('name') ?? name;
    } catch {
      // the method's file is gone or unreadable: its path stands for it
    }
    const by = l.body.said ? `a line the person typed (${l.body.said})` : l.body.by ?? 'unknown';
    return { name, path: l.body.path, to: l.body.widened, at: l.at, by };
  });
}

const attempt = (fn, fallback = null) => {
  try {
    return fn();
  } catch {
    return fallback;
  }
};
const readJson = (file) => attempt(() => JSON.parse(readFileSync(file, 'utf8')));
const count = (s) => [...String(s ?? '')].length;
const real = (p) => attempt(() => realpathSync(p), resolve(p));
const within = (child, parent) => {
  const r = relative(parent, child);
  return r === '' || (!r.startsWith('..') && !isAbsolute(r));
};

// Duties and interests (S6 §2) whose bytes are not the ones approved on the board and that no
// standing.ended line ended: new, or changed since approval. Neither does anything until approved.
function standingWaiting(dir, state, lines) {
  const ended = new Set(lines.filter((l) => l.kind === 'standing.ended').map((l) => l.ref));
  const names = (rel) => attempt(() => readdirSync(join(dir, rel)), []);
  const files = names('projects').flatMap((p) => ['duties', 'interests']
    .flatMap((k) => names(`projects/${p}/${k}`)
      .filter((n) => n.endsWith('.md'))
      .map((n) => `projects/${p}/${k}/${n}`)));
  return files.filter((rel) => {
    const bytes = attempt(() => readFileSync(join(dir, rel)));
    if (!bytes) return false;
    const id = attempt(() => parseRecord(bytes.toString('utf8')).header.get('id'));
    return !ended.has(id) && !isApproved(state, join(dir, rel), sha256hex(bytes));
  });
}

// What doctor says about the sandbox for a session started in `start`: the files it reads there,
// the local one over the shared one (of the person's user-level file the gate's reading names only
// keys, never values), what they set,
// and the state the gate decides on, one of off, open, fenced or kept.
function sandboxFacts(dir, start, env) {
  const idea = dir && start && /^projects\/[^/]+\/ideas\/[^/]+/.exec(relative(dir, start))?.[0];
  const sandbox = {
    folder: start,
    idea: idea ?? null,
    enabled: null,
    decided_by: null,
    state: 'off',
    // from the person's user-level file: only whether it could be read, and the keys whose
    // entries reach the Wink folder, never their values
    user: null,
    user_keys: [],
    // of those, the keys with an entry it cannot place, and the keys with an entry reaching one
    // of policy/, log/, kit/, WINK.md that no settings file here names (those paths in opened),
    // and the keys with an entry reaching the Wink folder outside the starting folder
    user_unplaced: [],
    user_opens: [],
    user_opened: [],
    user_beyond: [],
    missing: [],
    unreadable: [],
    would_go_in: start && join(start, '.claude', 'settings.json'),
  };
  const denied = new Set();
  let leave = null;
  const settingsFiles = start
    ? ['settings.local.json', 'settings.json'].map((n) => join(start, '.claude', n))
    : [];
  for (const f of settingsFiles) {
    const json = existsSync(f) ? readJson(f) : undefined;
    const box = json?.sandbox;
    if (json === null || (json !== undefined && typeof json !== 'object')) {
      sandbox.unreadable.push(f);
      continue;
    }
    if (sandbox.enabled === null && typeof box?.enabled === 'boolean') {
      Object.assign(sandbox, { enabled: box.enabled, decided_by: f });
    }
    // a local file that sets the sandbox wins over the shared one, so a change belongs there
    if (f === settingsFiles[0] && box && typeof box === 'object') sandbox.would_go_in = f;
    if (leave === null && typeof box?.allowUnsandboxedCommands === 'boolean') {
      leave = box.allowUnsandboxedCommands;
    }
    const denyWrite = Array.isArray(box?.filesystem?.denyWrite) ? box.filesystem.denyWrite : [];
    for (const p of denyWrite) {
      if (typeof p === 'string') denied.add(resolve(start, expandHome(p)).replace(/[\\/]+$/, ''));
    }
  }
  sandbox.missing = LISTED.filter((p) => !dir || !denied.has(join(dir, p)));
  sandbox.can_leave = leave !== false;
  if (start) {
    const r = sandboxReading(dir, start, idea, env);
    Object.assign(sandbox, {
      state: r.state,
      user: r.user,
      user_keys: r.keys,
      user_unplaced: r.unplaced,
      user_opens: r.opens,
      user_opened: r.opened,
      user_beyond: r.beyond,
    });
  }
  return sandbox;
}

// Whether git is ready (S5 §9), read without running anything: a git on the PATH, and on macOS
// /usr/bin/git only once the developer tools are there, since before that it opens an installer.
// The bench decides by running `xcode-select -p`; this reading can differ from it in a corner.
function gitFacts(env) {
  const file = (p) => attempt(() => statSync(p).isFile(), false);
  const git = String(env.PATH ?? '').split(delimiter).filter(Boolean)
    .map((d) => join(d, 'git'))
    .find(file);
  const tools = ['/Library/Developer/CommandLineTools/usr/bin/git', '/Applications/Xcode.app']
    .some((p) => existsSync(p));
  const shim = process.platform === 'darwin' && git && dirname(git) === '/usr/bin' && !tools;
  const present = Boolean(git) && !shim;
  return { present, path: present ? git : null, snapshots: present ? 'git' : 'copy' };
}

// The newest backup in backup_to (S5 §10), named by its folder, and the newest restore test the
// gate logged (backup.tested) for that backup exactly, by its full path: two places backed up on
// one day share a folder name, so a name alone would take one's test for the other's (S5, rulings
// after the real host). null when it was never tested.
function backupFacts(to, lines) {
  const tested = lines.filter((l) => l.kind === 'backup.tested');
  if (!to) return { to: null, newest: null, tested: null, tests: tested.length };
  const at = expandHome(to);
  const made = (n) => n.startsWith('wink-backup-') && existsSync(join(at, n, 'BACKUP.json'));
  const newest = attempt(() => readdirSync(at).filter(made).sort(), []).at(-1) ?? null;
  const full = newest && real(join(at, newest));
  const last = newest && tested.findLast((l) => typeof l.body?.backup === 'string' &&
    real(l.body.backup) === full);
  const b = last?.body;
  const keep = ['matched', 'verifies', 'opens', 'differs'];
  return {
    to,
    newest,
    tested: last ? { at: last.at, ...Object.fromEntries(keep.map((k) => [k, b[k]])) } : null,
    tests: tested.length,
  };
}

// The thinking page's facts, read here from its files alone (the check-up imports only what is on
// its list): whether one runs now, from its record in the state directory and its process; the
// phrase list in use; and its skill's description. The line of what leaves the machine is the
// gate's (pack/gate/lib/thinkpage.mjs, LEAVES), said again in words.mjs; a beta case holds the two
// alike.
function pageFacts(state, dir) {
  const skill = readFileSync(join(PACK, 'skills', 'wink-think-page', 'SKILL.md'), 'utf8');
  const desc = /^description:[ \t]*(".*")$/m.exec(skill)?.[1];
  const now = attempt(() => JSON.parse(readFileSync(join(state, 'beta', 'thinking',
    'running.json'), 'utf8')), null);
  const alive = Number.isSafeInteger(now?.pid) && attempt(() => process.kill(now.pid, 0), false);
  const copy = dir ? join(dir, 'kit', 'think-page-phrases.txt') : null;
  return {
    running: Boolean(alive),
    ...(alive ? { idea: now.idea, name: now.name ?? null, since: now.started ?? null } : {}),
    phrases: copy && existsSync(copy) ? copy : join(PACK, 'kit', 'think-page-phrases.txt'),
    skill_chars: desc ? [...JSON.parse(desc)].length : 0,
  };
}

export function examine({
  folderFlag,
  env = process.env,
  cwd = process.cwd(),
  now = Date.now(),
} = {}) {
  const state = stateDir(env);
  const given = findFolder(folderFlag, env);
  let foundBy;
  if (!given) foundBy = null;
  else if (folderFlag) foundBy = 'flag';
  else if (env.WINK_FOLDER) foundBy = 'environment';
  else foundBy = 'state';
  const d = {
    folder: given,
    found_by: foundBy,
    format: null,
    readable: false,
    damage: [],
    missing: [],
    fixes: [],
  };
  let dir = null, started = null;
  if (given && !existsSync(given)) d.damage.push(`The folder ${given} does not exist.`);
  else if (given) {
    dir = started = real(given);
    // Given a folder inside a Wink folder, an idea's say, the Wink folder is the one above it, and
    // the sandbox is also read as a session started in the given folder would find it.
    const above = (p) => (existsSync(join(p, 'WINK.md')) || dirname(p) === p
      ? p
      : above(dirname(p)));
    if (!existsSync(join(dir, 'WINK.md')) && existsSync(join(above(dir), 'WINK.md'))) {
      dir = above(dir);
    }
    d.folder = dir;
    try {
      const { header } = openFolder(dir);
      d.format = header.get('format');
      if (header.get('type') !== 'folder') {
        d.damage.push(
          'WINK.md does not say "type: folder", so this is not taken for a Wink folder.',
        );
      }
    } catch (err) {
      d.damage.push(err.message);
      d.format = attempt(() => {
        const text = readFileSync(join(dir, 'WINK.md'), 'utf8');
        return parseRecord(text).header.get('format');
      }) ?? null;
    }
    d.readable = d.damage.length === 0;
    d.missing = TREE.filter((p) => !existsSync(join(dir, p)));
  }

  const kitInPack = attempt(() => kitVersion());
  const kitInFolder = dir && attempt(() => kitVersion(join(dir, 'kit')));
  d.versions = {
    gate: GATE_VERSION,
    kit: kitInFolder ?? kitInPack,
    kit_in_pack: kitInPack,
    kit_in_folder: kitInFolder ?? null,
    node: process.version,
    node_path: process.execPath,
    node_found_by: env.WINK_NODE_FOUND_BY || null,
    node_remembered: attempt(() => readFileSync(join(state, 'node-path'), 'utf8').trim()),
  };
  // lasting: it exists and is the real file, not a link through a shell's folder
  const r = d.versions.node_remembered;
  d.versions.node_remembered_lasting = r ? existsSync(r) && real(r) === r : null;
  d.versions.node_minimum = NODE_MINIMUM;
  d.versions.node_enough = Number(process.versions.node.split('.')[0]) >= NODE_MINIMUM;
  // what the host last sent the gate, written by the gate itself
  const seen = readJson(join(state, 'seen.json'));
  d.seen = seen && {
    ...seen,
    hooks_missing: Boolean(seen.called?.length) && !seen.last_hook_at,
    hook_called_directly: (seen.called ?? []).includes('wink_hook'),
  };
  // The host it last saw, as the table of hosts records it (S5 §3 to §5): the rungs that hold
  // there, the weakest, whether its hooks fire, and when the table says they were seen.
  d.host = hostFacts(seen?.host?.name ?? null);
  // Hosts the table holds under a stand-in name because their own name is unread (Cowork's,
  // known only by its tool names, `remote-devices`): each read through the gate's function.
  const table = readJson(join(PACK, 'kit', 'hosts.json'))?.hosts;
  d.unread_hosts = (Array.isArray(table) ? table : [])
    .filter((e) => typeof e?.client === 'string')
    .map((e) => ({
      ...hostFacts(e.client),
      cowork: JSON.stringify(e.names ?? []).includes('remote-devices'),
    }))
    .filter((h) => h.not_yet_read.includes('client'));

  const unreadLog = { files: [], broken: ['The log could not be read at all.'], notes: [] };
  const check = dir ? attempt(() => verify(dir, state), unreadLog) : null;
  Object.assign(d, {
    logs: check?.files ?? [],
    log_broken: check?.broken ?? [],
    log_notes: check?.notes ?? [],
  });

  d.anchor = {
    state,
    exists: existsSync(state),
    inside_folder: Boolean(dir) && within(real(state), dir),
    inside_cwd: within(real(state), real(cwd)),
  };

  const lines = dir ? attempt(() => readAll(dir), []) : [];
  d.grants = { live: [], lapsed: [], changed: [], broken: [] };
  for (const e of dir ? attempt(() => readGrants(dir), []) : []) {
    const g = e.grant ?? {};
    const name = g.name ?? basename(e.file, '.md');
    const approved = isApproved(state, e.file, e.sha256);
    const ended = lines.some((l) => l.kind === 'grant.ended' && (
      (g.id && l.ref === g.id) ||
      (l.body?.name === name && Date.parse(l.at) >= (Date.parse(g.created) || 0))
    ));
    const problem = grantProblem(e, approved, now);
    if (!approved) d.grants.changed.push(name);
    else if (ended || /^it expired/.test(problem ?? '')) d.grants.lapsed.push(name);
    else if (!problem) d.grants.live.push(name);
    else d.grants.broken.push({ name, why: problem });
  }
  // Stage 3 (S3 §8, §9, §17): verbs and actions the schema does not name (kept working, only
  // listed), kinds of thing waiting for the person, and what Wink keeps about the person under
  // you/.
  const kinds = attempt(() => {
    const table = readTable(readFileSync(join(PACK, 'kit', 'schema.md'), 'utf8'));
    return table.rows.map((r) => r.kind);
  }, []);
  const schemaFile = dir && join(dir, 'schema.md');
  const mds = (p) => attempt(
    () => readdirSync(p, { recursive: true }).filter((n) => n.endsWith('.md')).length,
    0,
  );
  const waitingKinds = () => {
    const approved = isApproved(state, schemaFile, sha256hex(readFileSync(schemaFile)));
    return kindsOfThing(dir, { approved });
  };
  d.schema = {
    kinds_of_action: kinds.length,
    unnamed_verbs: (dir ? attempt(() => readGrants(dir), []) : [])
      .filter((e) => e.grant?.verb && !kinds.includes(e.grant.verb))
      .map((e) => ({ grant: e.grant.name ?? basename(e.file, '.md'), verb: e.grant.verb })),
    unnamed_actions: attempt(() => readdirSync(join(PACK, 'kit', 'tools')), [])
      .map((n) => readJson(join(PACK, 'kit', 'tools', n)))
      .filter((m) => m?.action && !kinds.includes(m.action))
      .map((m) => ({ tool: m.name, action: m.action })),
    waiting: dir
      ? attempt(waitingKinds, []).filter((k) => k.state === 'pending').map((k) => k.kind)
      : [],
  };
  const rel = dir && join(dir, 'you', 'relationship.md');
  const wrote = lines.findLast(
    (l) => l.kind === 'record.written' && l.body?.path === 'you/relationship.md',
  );
  if (!dir) d.you = null;
  else {
    let relationship;
    if (!existsSync(rel)) relationship = 'none';
    else if (wrote?.body.file_sha256 === sha256hex(readFileSync(rel))) {
      relationship = 'as Wink wrote it';
    } else relationship = 'changed outside Wink';
    const projects = attempt(() => readdirSync(join(dir, 'projects')), []);
    d.you = {
      relationship,
      records: mds(join(dir, 'you')) +
        projects.reduce((n, p) => n + mds(join(dir, 'projects', p, 'you')), 0),
      profile: approvedSettings(dir, state).profile === 'on' ? 'on' : 'off',
    };
  }
  d.policy_changed = dir
    ? attempt(() => changedOutside(state, dir), [])
      .filter((p) => !p.startsWith(join('policy', 'grants') + sep))
    : [];
  d.standing_waiting = dir ? standingWaiting(dir, state, lines) : [];
  // Stage 7 (S7 §2, §4): each pack in packs/ and each pin, loaded or not, and the one sentence
  // that names the file or the line that kept it out.
  d.packs = dir
    ? attempt(() => packsState(dir, state), []).map((p) => ({
      name: p.name,
      loaded: p.loaded,
      why: p.why,
      shipped: Boolean(p.shipped),
    }))
    : [];
  // S7 §6: each method whose file no longer matches what Wink last wrote, no longer offered
  d.methods_changed = dir ? attempt(() => methodsChanged(dir, lines), []) : [];
  // S7 §6, rulings after the real host: each widening of a method, when and by whom
  d.methods_widened = dir ? attempt(() => widenings(dir, lines), []) : [];

  const minutes = Number(dir ? approvedSettings(dir, state).knock_lapse_minutes : NaN);
  const lapse = (Number.isSafeInteger(minutes) && minutes > 0 ? minutes : 1440) * 60_000;
  const answered = new Set(lines.filter((l) => l.kind === 'knock.answered').map((l) => l.ref));
  const raised = lines.filter((l) => l.kind === 'knock.raised');
  const age = (l) => now - Date.parse(l.at);
  d.frozen = isFrozen(state);
  d.knocks = {
    waiting: raised.filter((l) => !answered.has(l.id) && age(l) <= lapse).length,
    last_day: raised.filter((l) => age(l) <= DAY).length,
    last_week: raised.filter((l) => age(l) <= 7 * DAY).length,
  };
  // S2, after the yes reading: when the board was last entered, today's entries, its refusals
  d.board = dir ? entriesOf(lines, { at: now, refused: refusedToday(state, now) }) : null;

  const tools = listTools().map((t) => ({
    name: t.name,
    chars: count(t.description),
    cap: CAP.tool,
  }));
  const instructions = { chars: count(INSTRUCTIONS), cap: CAP.instructions };
  // each skill description and the character, with their caps
  const { skills, character } = kitCounts({ pack: PACK, folder: dir });
  const parts = [
    { name: 'instructions', ...instructions },
    ...tools,
    ...skills,
    { name: 'the character', ...character },
  ];
  // S6, rulings after the second round: the list of phrases that make a typed message read as a
  // standing wish, the folder's copy of the kit's file where there is one, as the gate reads it.
  // The hint it brings is not always loaded, so it is named here and counted nowhere above.
  const copy = dir ? join(dir, 'kit', 'standing-phrases.txt') : null;
  const list = copy && existsSync(copy) ? copy : join(PACK, 'kit', 'standing-phrases.txt');
  const phrases = attempt(() => readFileSync(list, 'utf8'), '').split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
  d.standing_hint = { file: list, phrases: phrases.length, first: phrases.slice(0, 3) };
  // The thinking page, a beta (stages/9-beta-thinking): off unless the person asks; whether one
  // runs now, from its record in the state directory; and its skill's description, which loads
  // only when the person calls the skill by name, so it is counted here and not above.
  d.beta = { thinking_page: attempt(() => pageFacts(state, dir), null) };
  const chars = parts.reduce((n, x) => n + x.chars, 0);
  d.always_loaded = {
    chars,
    cap: CAP.total,
    instructions,
    tools,
    skills,
    character,
    over: [
      ...parts.filter((x) => x.chars > x.cap).map((x) => x.name),
      ...(chars > CAP.total ? ['the whole always-loaded text'] : []),
    ],
  };

  const hooks = readJson(join(PACK, 'hooks', 'hooks.json'));
  const plugin = readJson(join(PACK, '.claude-plugin', 'plugin.json'))?.name;
  const server = Object.keys(readJson(join(PACK, '.mcp.json'))?.mcpServers ?? {})[0];
  // A command hook runs by the shell and reaches no server: the launcher's check before each
  // message (S5, rulings after the real host), which needs no Node; reaches_gate is null for it.
  d.hooks = !hooks ? null : Object.entries(hooks.hooks ?? {}).flatMap(([event, groups]) => (
    groups.flatMap((g) => (g.hooks ?? []).map((h) => ({
      event,
      matcher: g.matcher ?? null,
      tool: h.tool ?? null,
      command: h.type === 'command' ? [h.command, ...(h.args ?? [])].join(' ') : null,
      reaches_gate: h.type === 'command' ? null : h.server === `plugin:${plugin}:${server}`,
      blocks_on_failure: h.onFailure === 'block',
    })))
  ));

  // The shell sandbox for a session started at the Wink folder's root, and for one started in the
  // folder doctor was given, when that lies inside it (S2 §18): each state is the gate's reading.
  d.sandbox = dir ? sandboxFacts(dir, dir, env) : sandboxFacts(null, null, env);
  d.sandbox_here = started && started !== dir ? sandboxFacts(dir, started, env) : d.sandbox;
  const sandbox = d.sandbox;

  // Each outside tool's credential: present or missing, read without the secret (S2 §10).
  const manifests = attempt(
    () => readdirSync(join(PACK, 'kit', 'tools')).filter((f) => f.endsWith('.json')),
    [],
  ).map((f) => readJson(join(PACK, 'kit', 'tools', f)));
  // S6 §8: a provider's own limit, which a manifest names in consumes after its unit and a ";",
  // and which only the person can set, on the provider's side.
  d.provider_limits = manifests
    .filter((m) => m?.name && typeof m.consumes === 'string' && m.consumes.includes(';'))
    .map((m) => ({ tool: m.name, limit: m.consumes.slice(m.consumes.indexOf(';') + 1).trim() }));
  // S6 §4: the night plan, as the approved settings give it, and the last one written.
  const set = dir ? attempt(() => approvedSettings(dir, state), {}) : {};
  d.night = {
    window: set.night_window || DEFAULTS.night_window,
    runs: set.night_runs || DEFAULTS.night_runs,
    split: set.night_split || DEFAULTS.night_split,
    last: lines.findLast((l) => l.kind === 'plan.written')?.body?.night ?? null,
  };
  d.credentials = manifests.filter((m) => m?.name).map((m) => {
    const a = accountOf(m.credential);
    return {
      tool: m.name,
      credential: m.credential ?? 'none',
      present: a ? present(a, env) : null,
      store: a ? storeCommand(a) : null,
    };
  });
  d.cases_only = [
    'WINK_SECURITY_BIN',
    'WINK_GITHUB_API',
    'WINK_HOLD_AFTER_DISPATCH',
    'WINK_USER_SETTINGS',
    'WINK_CLAUDE',
    'WINK_OSASCRIPT',
    'WINK_KEEP_STREAM',
    'WINK_STORE_API',
    'WINK_BETA_WEB',
  ]
    .filter((k) => env[k])
    .map((k) => ({ name: k, value: env[k] }));

  // Stage 4 (S4 §5, §8): the Claude Code `wink run` would start, as the runner finds it (null
  // while that is not built, false when none is found), and the background service: installed
  // when its LaunchAgent file exists, with the one command that installs or removes it.
  d.claude = attempt(() => findClaude(env, state) ?? false);
  const nodePath = d.versions.node_remembered ?? process.execPath;
  const winkFile = real(join(PACK, 'gate', 'wink.mjs'));
  const installed = existsSync(expandHome('~/Library/LaunchAgents/org.winkos.service.plist'));
  d.service = {
    installed,
    line: installed
      ? attempt(() => uninstallLine())
      : attempt(() => installLine({ nodePath, winkFile })),
  };

  // Stage 5: git and what snapshots use without it (S5 §9); the newest backup and its test
  // (S5 §10); each setting beside where a new folder starts it (S5 §8); and first run's facts
  // again, for a session started at the folder's root (S5 §7), with nothing marked as made.
  d.git = gitFacts(env);
  const approved = dir ? attempt(() => approvedSettings(dir, state), {}) : {};
  d.backup = backupFacts(dir ? approved.backup_to?.trim() || null : null, lines);
  const starts = { ...DEFAULTS, ...ABSENT_MEANS, ...STAGE7_STARTS };
  d.settings = dir
    ? Object.entries(starts).map(([key, start]) => ({ key, now: approved[key] ?? start, start }))
    : [];
  // the spending limits and their unit, with the setting it came from (the owner's answer 8)
  d.money = dir
    ? {
      ...moneyUnit(approved),
      per_day: approved.money_per_day ?? DEFAULTS.money_per_day,
      per_week: approved.money_per_week ?? DEFAULTS.money_per_week,
    }
    : null;
  // S7 §3 and the rulings after the real host: what each project's own approved settings file
  // makes stricter for itself, and what it sets that Wink does not read there
  d.project_settings = dir ? attempt(() => projectSettings(dir, state), []) : [];
  // What first run made is not known here (made: null); its page is the record of it, read whole
  // while it is as first run wrote it (S5, rulings after the real host).
  const client = d.host?.client ?? null;
  d.first_run = d.readable ? firstRunFacts({ dir, made: null, state, env, client }) : null;
  const page = dir && join(dir, PAGE);
  const pageBytes = page && attempt(() => readFileSync(page));
  d.first_run_page = page && {
    file: page,
    present: Boolean(pageBytes),
    as_written: Boolean(pageBytes) && isApproved(state, page, sha256hex(pageBytes)),
    text: pageBytes ? pageBytes.toString('utf8') : null,
  };

  const fix = (s) => d.fixes.push(s);
  if (!given) {
    fix('Start Wink: ask Claude to set it up (its wink_setup tool), ' +
      'or run "wink init ~/Wink" in a terminal.');
  }
  if (d.damage.length) {
    fix('Repair your Wink folder (what is wrong is listed above), or restore it from a backup; ' +
      'until then Wink asks before every watched tool and sends nothing, ' +
      'except the beta thinking page, which is off unless you ask for it, and which while it ' +
      'runs sends search words made from your idea to web search and to Wikimedia Commons and ' +
      'opens the pages it quotes.');
  }
  if (d.log_broken.length) {
    fix('Find out who changed the log (run "wink verify" for the details) before trusting it; ' +
      'until it checks out, Wink sends nothing, ' +
      'except the beta thinking page, which is off unless you ask for it, and which while it ' +
      'runs sends search words made from your idea to web search and to Wikimedia Commons and ' +
      'opens the pages it quotes.');
  }
  for (const n of d.grants.changed) fix(`Approve or remove the grant "${n}" on the board.`);
  for (const b of d.grants.broken) {
    fix(`End the grant "${b.name}" on the board and make it again: ${b.why}.`);
  }
  for (const p of d.policy_changed) fix(`Approve or undo the change to ${p} on the board.`);
  for (const p of d.standing_waiting) fix(`Approve ${p} on the board, or end it.`);
  if (d.knocks.waiting) {
    fix(`Answer the ${d.knocks.waiting} waiting knock${d.knocks.waiting === 1 ? '' : 's'}` +
      ' on the board.');
  }
  if (d.anchor.inside_folder) {
    fix('The anchor is inside your Wink folder; set WINK_STATE to a place outside it, ' +
      'so the two cannot be changed together.');
  } else if (d.anchor.inside_cwd) {
    fix('The anchor is inside the folder you ran doctor from; ' +
      'do not start Claude in that folder, or set WINK_STATE elsewhere.');
  }
  if (d.always_loaded.over.length) {
    fix(`Report to Wink's makers: ${d.always_loaded.over.join(', ')} is over its size cap.`);
  }
  if (
    !d.hooks ||
    d.hooks.some((h) => h.reaches_gate === false) ||
    !d.hooks.some((h) => h.blocks_on_failure)
  ) {
    fix('Reinstall the pack: its hooks file is missing, misnamed ' +
      'or no longer blocks when the gate fails.');
  }
  if (d.methods_changed?.length) {
    fix(`Look at the methods on the board: ${d.methods_changed.map((m) => m.path).join(', ')} ` +
      'changed outside Wink, so Wink no longer offers them; putting the file back as Wink wrote ' +
      'it brings each back.');
  }
  if (d.you?.relationship === 'changed outside Wink') {
    fix('Look at "How Wink works with you" on the board: ' +
      'you/relationship.md changed outside Wink, so Wink does not load it; ' +
      'putting back a change there restores what Wink wrote.');
  }
  if (d.schema.waiting.length) {
    fix('Accept schema.md on the board, or undo the change to it: ' +
      `Wink proposed the kinds ${d.schema.waiting.join(', ')}.`);
  }
  for (const c of d.cases_only) fix(`Unset ${c.name} unless you are running Wink's saved checks.`);
  if (!d.versions.node_enough) {
    fix(`Install Node ${NODE_MINIMUM} or later from https://nodejs.org; the gate needs it.`);
  }
  const b = d.backup;
  if (b.newest && !b.tested) {
    fix(`Test your newest backup, ${b.newest}, with "wink backup --check ${b.to}": ` +
      'a backup nobody has restored is not yet known to work.');
  } else if (b.tested && !(b.tested.matched && b.tested.verifies && b.tested.opens !== false)) {
    fix(`Make a new backup: ${b.newest} did not come back whole when it was tested.`);
  }
  if (sandbox.state !== 'fenced') {
    fix('Decide whether to fence Claude\'s shell with the sandbox block printed above, in ' +
      `${sandbox.would_go_in ?? 'your Wink folder\'s .claude/settings.json'}; ` +
      'it is your choice, and doctor will not do it.');
  }
  return d;
}
