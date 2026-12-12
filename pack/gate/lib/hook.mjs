// wink_hook: turns one host hook event into pass, ask or deny, with `host`, the exact answer
// the host's hook reads (CONTRACT section 8), and logs it: `said` for a prompt, one `host.call`
// per watched tool, `run.tainted` once per session; after a write it hands the event to
// pack/work/.
// Stage 2 adds who typed a prompt (§5) and separation (§9), both below.
// It never reads a shell command's text: from a shell call it reads only the flag to leave the
// sandbox.

import {
  closeSync,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  readlinkSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Plain, expandHome } from './paths.mjs';
import { fingerprint, sha256hex } from './canonical.mjs';
import { OWN_PREFIX, REQUEST, canon, entryOf, marked, stamps } from './hosts.mjs';
import { newId } from './ids.mjs';
import { approvedSettings } from './anchor.mjs';
import { newestSaid, personsJudge, readAll } from './log.mjs';
import { parseRecord } from './folder.mjs';
import { afterWrite, BENCH_OWN } from '../../work/after-write.mjs';
import { firstPrompt } from '../../work/kit.mjs';
import { ideaNamed } from '../../work/ideas.mjs';
import { openThinking } from '../../work/thinking.mjs';
import { entryFor } from '../../memory/shown.mjs';
import { sandboxReading } from './sandbox.mjs';
import { readsPack } from './packs.mjs';
import { runStart } from './runlines.mjs';
import { standingHint, watchedGlobs, watches } from './attend.mjs';
import { pageHint } from './thinkpage.mjs';
// the board's "I have read it" calls it here (S2 §9)
export { clearTainted } from '../../work/ideas.mjs';

const PACK = fileURLToPath(new URL('../../', import.meta.url));
const WRITES = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const SHELLS = new Set(['Bash', 'PowerShell']);
const READS_OUTSIDE = new Set(['WebFetch', 'WebSearch']);
// Wink's own tools, under the prefix hosts.mjs reads from the pack's own files; wink_hook itself
// is denied
const OWN_TOOLS = new Set([
  'wink_status',
  'wink_setup',
  'wink_act',
  'wink_approve',
  'wink_record',
  'wink_bench',
]);
const isWinksOwn = (tool) =>
  tool.startsWith(OWN_PREFIX) && OWN_TOOLS.has(tool.slice(OWN_PREFIX.length));
// Permission modes in which the host answers for the person, so an `ask` would reach nobody.
const NOBODY_ASKED = new Set(['bypassPermissions', 'dontAsk']);
// A yes is always the person's (S2 §19). The approval tool is asked for by this hook in each mode
// in which the host's documentation says a hook's ask reaches the person's prompt, and refused in
// any other: one where nobody is asked, or a mode Wink does not know. The board is then the way.
const ASKS_THE_PERSON = new Set(['default', 'acceptEdits', 'plan', 'auto']);
const APPROVE = 'A yes to a knock is the person\'s alone, so Wink asks them here first.';
const approveRefused = (mode) => 'A yes to a knock is the person\'s alone, and in ' +
  `${mode ? `${mode} mode` : 'a mode the host did not name'} Wink cannot be sure the host asks ` +
  'them, so it refuses it here: the person answers the knock on Wink\'s board, which they ' +
  'open by typing wink board in a terminal.';
const isApproval = (tool) => isWinksOwn(tool) && tool.endsWith('__wink_approve');
const MODEL_CALLED_HOOK = "wink_hook is for the host's hooks only; it is not a tool for the model.";
// The rungs of stage 5 §5, as ruled after S5.0, in the words the log and the model read.
const MARKED = "wink_hook is for the host's hooks only, and the app marked this call as one the " +
  'model made, so Wink refused it and kept nothing it said.';
const NOT_STAMPED = 'In this app Wink cannot tell your words from words the model sends, ' +
  'so it keeps none of them as yours.';
const NEVER_FIRE = (client) => `${client} is recorded as an app whose hooks never reach Wink, ` +
  'so a call to wink_hook there comes from the model, and Wink refuses it.';
// Prompts the host writes itself open this way, after any white space (S1 §4, §13): a sub-agent's
// report handed back, a task's notice, a message from another session. They are not the person's
// words.
const MACHINE_OPENINGS = [
  '<agent-message',
  '<task-notification',
  '<system-reminder',
  '[SYSTEM NOTIFICATION',
  'Another Claude session sent a message',
  // the sixth (S4 §5): Wink's runner writes the whole prompt of an unattended run
  '[Wink runner]',
];
// Sparks, attempts and decisions are made only through wink_record, which stamps them (S1 §4); so
// is a decision waiting for the person under waiting/ (the owner's answer 16), and an idea's
// thinking (the owner's answers 18 and 23).
const RECORD_ONLY =
  /^projects\/[^/]+\/ideas\/[^/]+\/(spark\.md$|thinking\.md$|attempts\/|decisions\/|waiting\/)/;
// S3 §8: the relationship, preferences and choices
const ABOUT_THE_PERSON = /^(projects\/[^/]+\/)?you\//;
// The pages Wink derives from its log and rebuilds (S3 §17)
const DERIVED = /^index(\/|$)/;
// S6 §3, §9: what arrived, and each project's sources, kept untouched as they came
const ARRIVED = /^(inbox|projects\/[^/]+\/sources)(\/|$)/;
const ARRIVED_WHO = 'written only by Wink, as it came from outside';
// Wink's kept bytes, among them what arrived, whole
const BLOBS = 'log/blobs';
// Events the gate only notes in what the run was shown (S3 §7), deciding nothing; the host reads
// {}.
const NOTED = new Set(['PostToolUse', 'UserPromptExpansion', 'InstructionsLoaded', 'PostCompact']);

// The paths no write or edit may touch, as one list. `under`: the path and everything below it,
// with who changes it when that is not the person alone. `anywhere`: a folder or file of that
// name at any depth.
const ONLY_THE_PERSON = 'which only the person changes, by hand or on Wink\'s board';
function protectedPaths(folder, state) {
  const home = homedir();
  const startUp = [
    '.zshrc',
    '.zprofile',
    '.zshenv',
    '.zlogin',
    '.bashrc',
    '.bash_profile',
    '.bash_login',
    '.profile',
    '.config/fish',
  ];
  return {
    under: [
      [join(folder, 'policy'), "the Wink folder's policy"],
      [join(folder, 'log'), "the Wink folder's log"],
      [join(folder, 'kit'), "the Wink folder's kit"],
      [join(folder, 'WINK.md'), "the Wink folder's WINK.md"],
      // S4 §7: so a model cannot queue work for itself
      [
        join(folder, 'queue.md'),
        "the Wink folder's queue.md",
        'written only by wink run and by the person',
      ],
      // S6 §3: what arrived from outside, kept as it came
      [join(folder, 'inbox'), "the Wink folder's inbox", ARRIVED_WHO],
      // S7 §4, §6: the packs the person pins, and the methods only wink_record writes
      [join(folder, 'packs'), "the Wink folder's packs"],
      [join(folder, 'methods'), "the Wink folder's methods", 'written only through wink_record'],
      [state, "Wink's state directory"],
      [PACK, "Wink's own pack"],
      ...startUp.map((name) => [join(home, name), 'a shell start-up file']),
      [join(home, '.claude.json'), "the host's own settings"],
      [
        join(home, '.claude', 'projects'),
        "the host's own record of its sessions, which tells who typed each prompt",
      ],
    ],
    // the host keeps writing its own memory and session files elsewhere in .claude/
    anywhere: [
      ['.git/hooks', "a git repository's hooks"],
      ['.git/config', "a git repository's settings, which can point git at other hooks"],
      ['.claude/settings.json', "the host's settings"],
      ['.claude/settings.local.json', "the host's settings"],
      ['.claude/hooks', "the host's hooks"],
      ['.claude/plugins', "the host's plugins"],
      ['.mcp.json', "the host's tool server settings"],
    ],
  };
}

// The real path a write would land on: ~ expanded, a relative path taken from the event's cwd,
// and symbolic links followed where the path exists (a link that points nowhere, too).
function realTarget(p, cwd, depth = 0) {
  let at = resolve(cwd || process.cwd(), expandHome(p));
  const rest = [];
  const present = (q) => {
    try {
      lstatSync(q);
      return true;
    } catch {
      return false;
    }
  };
  while (!present(at) && dirname(at) !== at) {
    rest.unshift(basename(at));
    at = dirname(at);
  }
  try {
    at = realpathSync.native(at);
  } catch {
    if (depth < 8) {
      try {
        return realTarget(join(resolve(dirname(at), readlinkSync(at)), ...rest), '/', depth + 1);
      } catch {
        /* not a link */
      }
    }
  }
  return join(at, ...rest);
}

// What protected place the path falls in, or null. Compared without case on macOS and Windows,
// whose disks usually treat .ZSHRC and .zshrc as one file.
const fold = (p) => (process.platform === 'darwin' || process.platform === 'win32'
  ? p.toLowerCase()
  : p);
function protectedHit(file, cwd, folder, state) {
  const target = fold(realTarget(file, cwd));
  const { under, anywhere } = protectedPaths(folder, state);
  for (const [root, what, who = ONLY_THE_PERSON] of under) {
    const r = fold(realTarget(root, '/')).replace(/[\\/]+$/, '');
    if (target === r || target.startsWith(r + sep)) return `${what}, ${who}`;
  }
  const slashed = '/' + target.split(sep).join('/') + '/';
  for (const [name, what] of anywhere) {
    if (slashed.includes('/' + name + '/')) return `${what}, ${ONLY_THE_PERSON}`;
  }
  return null;
}

// A path as it lies in the Wink folder, with / between parts, compared without case where the disk
// ignores it.
const inFolderOf = (file, cwd, folder) =>
  relative(fold(realTarget(folder, '/')), fold(realTarget(file, cwd))).split(sep).join('/');

// The event arrives whole (from `wink call`), or as the host's hook sends it: only the fields
// the hook's `input` names, `tool_input` as a JSON string, an absent field as "".
export function normalise(args = {}) {
  const event = {};
  for (const [k, v] of Object.entries(args)) {
    if (v !== '' && v !== undefined) event[k] = v;
  }
  if (typeof event.tool_input === 'string') {
    try {
      event.tool_input = JSON.parse(event.tool_input);
    } catch {
      /* kept as the string it was */
    }
  }
  return event;
}

// Whether a host write would change an existing record's header, the lines from the first ---
// through the closing ---, where its ID is (T0 found a handover Written whole without it, so
// nothing counted it). Only records afterWrite logs; a Write must begin with the same bytes, an
// Edit's old_string must lie below.
function touchesHeader(tool, input, target, inFolder) {
  if (!/^(projects|handovers)\//.test(inFolder) || BENCH_OWN.test(inFolder)) return false;
  let text;
  try {
    text = readFileSync(target, 'utf8');
    if (!parseRecord(text).header.get('id')) return false;
  } catch {
    return false; // new, or not a record
  }
  const header = /^---\r?\n[\s\S]*?\r?\n---(\r?\n|$)/.exec(text)[0];
  if (tool === 'Write') {
    return typeof input.content !== 'string' || !input.content.startsWith(header);
  }
  let olds;
  if (tool === 'MultiEdit') {
    olds = (Array.isArray(input.edits) ? input.edits : []).map((e) => e?.old_string);
  } else {
    olds = [input.old_string];
  }
  return olds.some((s) => typeof s === 'string' &&
    s !== '' &&
    text.indexOf(s) >= 0 &&
    text.indexOf(s) < header.length);
}

// The verdict for one watched tool call, as [verdict, reason].
function judge(tool, input, cwd, folder, state, project) {
  if (WRITES.has(tool)) {
    const file = input?.file_path ?? input?.notebook_path;
    if (typeof file !== 'string' || !file) {
      return ['deny', `Wink could not tell which file this ${tool} would change, ` +
        'so it refuses it. Give the file\'s path.'];
    }
    const hit = protectedHit(file, cwd, folder, state);
    if (hit) {
      return ['deny', `${tool} to ${file} is refused by Wink: it is ${hit}.`];
    }
    const inFolder = inFolderOf(file, cwd, folder);
    if (RECORD_ONLY.test(inFolder)) {
      return ['deny', `${tool} to ${file} is refused by Wink: ` +
        'sparks, attempts and decisions are made only through wink_record, which stamps them.'];
    }
    if (ABOUT_THE_PERSON.test(inFolder)) {
      return ['deny', `${tool} to ${file} is refused by Wink: ` +
        'what Wink keeps about the person and how they like to work ' +
        'is changed only through wink_record or on the board.'];
    }
    if (ARRIVED.test(inFolder)) {
      return ['deny', `${tool} to ${file} is refused by Wink: it is a project's sources, ` +
        `${ARRIVED_WHO}.`];
    }
    // S3 §17: refused always, in every session, whatever it read
    if (DERIVED.test(inFolder)) {
      return ['deny', `${tool} to ${file} is refused by Wink: ` +
        'the pages under index/ are written only by Wink, which rebuilds them from its log, ' +
        'so a change made there would be lost and could mislead the person.'];
    }
    if (touchesHeader(tool, input, realTarget(file, cwd), inFolder)) {
      return ['deny', `${tool} to ${file} is refused by Wink: ` +
        'it would change the record\'s header, which carries the record\'s ID, ' +
        'and a page without it is no longer the record. ' +
        'Change the body with Edit, or write the file again ' +
        'beginning with its header exactly as it is.'];
    }
    return ['pass', 'an ordinary file write'];
  }
  if (SHELLS.has(tool)) {
    const leaves = input?.dangerouslyDisableSandbox === true ||
      input?.dangerouslyDisableSandbox === 'true';
    return leaves
      ? ['ask', 'This shell call asks to run outside the sandbox, so Wink asks the person first.']
      : ['pass', 'a shell call that does not ask to run outside the host\'s sandbox, ' +
        'where one is on; Wink does not read shell commands'];
  }
  if (READS_OUTSIDE.has(tool)) {
    return ['pass', 'reading the web; the session is marked as having opened, or tried to open, ' +
      'content from outside'];
  }
  if (tool.startsWith('mcp__')) {
    if (isApproval(tool)) return ['ask', APPROVE];
    if (isWinksOwn(tool)) return ['pass', "one of Wink's own tools, which decides for itself"];
    const allowed = String(approvedSettings(folder, state, project).host_tools_allowed ?? '')
      .split(',')
      .map((s) => s.trim());
    if (allowed.includes(tool)) {
      return ['pass', 'named under host_tools_allowed in the approved settings'];
    }
    return ['ask', `${tool} belongs to another tool server and is not named under ` +
      'host_tools_allowed in Wink\'s approved settings, so Wink asks the person first.'];
  }
  return ['pass', 'nothing for Wink to decide'];
}

export function hook(args, ctx) {
  const event = normalise(args);
  const name = event.hook_event_name ?? null;
  // What the tool channel saw of the call (stage 5 §5); `wink call`, the person's terminal, has
  // none and is not a host.
  const request = args?.[REQUEST];
  // marked: the app marks every call its model makes, and no hook's call (S5.0, reading 2)
  if (request && marked(request.meta)) refuseMarked(ctx, event);
  // none, where the table records that the app's hooks never fire: every call is the model's
  if (request && entryOf(request.client)?.hooks_fire === false) {
    throw new Plain(NEVER_FIRE(request.client));
  }
  const raw = String(event.tool_name ?? '');
  // the app's names in the gate's own (S5 §3); the terminal's and an unknown app's stay as given
  const { tool, input } = canon(request?.client, raw, event.tool_input, event.mcp_server);
  // refused: by the app's name or the gate's, letter case ignored
  const modelCalledHook = name === 'PreToolUse' && [raw, tool].some((t) => /__wink_hook$/i.test(t));
  // A folder never set: Wink is not in use, so it stays out of the way and logs nothing. A folder
  // set but unreadable: every watched tool is asked, so breaking the folder cannot switch Wink
  // off. The model calling wink_hook is refused in both.
  let folder = null, damage = null;
  if (ctx.folderPath()) {
    try {
      folder = ctx.folder().dir;
    } catch (err) {
      damage = err.message;
    }
  }
  if (!folder) {
    if (modelCalledHook) return answer(name, 'deny', MODEL_CALLED_HOOK);
    if (!damage && name === 'UserPromptSubmit') hold(ctx, event, request);
    if (!damage || name !== 'PreToolUse') {
      return answer(name, 'pass',
        damage ?? 'No Wink folder is in use, so Wink stays out of the way.');
    }
    return answer(name, ...nobodyAsked([
      'ask',
      `Wink's folder cannot be read, so Wink asks before every watched tool. ${damage}`,
    ], event));
  }
  const session = event.session_id ?? null;
  // who typed the session's last prompt, now that the host has had time to record it
  recheck(ctx, folder, session);
  // where it started, from its first prompt or tool call, before either is logged
  if (['UserPromptSubmit', 'PreToolUse'].includes(name)) startOf(ctx, folder, session, event.cwd);
  if (name === 'UserPromptSubmit') {
    const prompt = typeof event.prompt === 'string' ? event.prompt : '';
    if (MACHINE_OPENINGS.some((m) => prompt.trimStart().startsWith(m))) {
      return answer(name, 'pass', 'a prompt the host wrote, not the person\'s words');
    }
    // An app where no rung holds (S5 §5, none, and any app the table does not name): no said line.
    if (request && !stamps(request.client)) return answer(name, 'pass', NOT_STAMPED);
    // the newest said line this gate logged; a spark copies it by default
    // a hook's call comes over the tool channel; a `wink call` was typed at a terminal
    ctx.lastSaid = said(ctx, folder, prompt, session, request ? 'opening' : 'terminal', true);
    toCheck(ctx, session, event);
    // The character rides on a session's first prompt (S1 §4): pack/work/ says whether this is
    // it, and with what text.
    const character = firstPrompt({ folder, session, said: ctx.lastSaid, ctx });
    if (character) ctx.shown({ what: 'character', path: 'kit/character.md', text: character });
    // S6, rulings after the second round: a host's prompt that reads as a standing wish gets one
    // sentence pointing the model to Wink's way of keeping it; a hint, deciding nothing.
    const hint = request ? standingHint(folder, prompt) : null;
    if (hint) ctx.shown({ what: 'answer', name: 'wink_hook', text: hint });
    // the thinking page, a beta: a typed line asking for it gets one sentence on how it starts
    const page = request ? pageHint(folder, prompt) : null;
    if (page) ctx.shown({ what: 'answer', name: 'wink_hook', text: page });
    const added = [character, hint, page].filter(Boolean).join('\n\n');
    return answer(name, 'pass', 'said', added || null);
  }
  // After a write (S1 §4): pack/work/ logs the version, and only after a write tool, or a read of
  // a record would be logged as written (S3 §7). Every noted event, reads and writes alike, is
  // entered in what the run was shown. The host always reads {}, because a lost line after the
  // fact must not stop work; a fault goes to stderr, where the host keeps it.
  if (NOTED.has(name)) { // only PostToolUse carries a tool_name
    try {
      // the app's own name: what a write's hook names after Cowork's file tool is not yet read
      if (WRITES.has(raw)) afterWrite(event, ctx, folder);
    } catch (err) {
      process.stderr.write(`wink: logging a write faulted: ${err.message}\n`);
    }
    try {
      const entry = entryFor(event, folder);
      if (entry) ctx.shown(entry);
    } catch (err) {
      process.stderr.write(`wink: noting a ${name} faulted: ${err.message}\n`);
    }
    // Stage 6's ruling: reading what arrived from outside marks the session as a web fetch does,
    // so stage 2's separation applies from here on.
    const reads = (tool === 'Read' || tool === 'Grep') &&
      (readsArrived(folder, tool, event, input) ||
        readsWatched(ctx, folder, tool, event, input) ||
        readsOutsidePack(ctx, folder, tool, event, input));
    // the mark says what was read, as the host named it (S7, rulings after the real host)
    const what = event.file_path || input?.file_path || event.path || input?.path || null;
    if (reads) taint(ctx, folder, session, raw, what);
    return answer(name, 'pass', WRITES.has(raw)
      ? 'a write, noted after the fact'
      : 'noted in what this run was shown');
  }
  if (name !== 'PreToolUse') {
    return answer(name, 'pass', 'Wink decides only on prompts and tool calls.');
  }
  const seen = { ...event, tool_input: input };
  const [verdict, reason] = nobodyAsked(approvalOnly(tool, event,
    modelCalledHook
      ? ['deny', MODEL_CALLED_HOOK]
      : thinkingHold(ctx, folder, seen, tool, separate(ctx, folder, seen, tool,
        judge(tool, input, event.cwd, folder, ctx.state, projectOf(ctx.works?.get(session)))))),
    event);
  ctx.log({
    source: 'model',
    stamp: 'happened',
    kind: 'host.call',
    body: {
      tool: raw,
      // the gate's own name, where the app's differs
      ...(tool !== raw ? { as: tool } : {}),
      input_sha256: fingerprint(event.tool_input ?? null),
      verdict,
      reason,
      session,
      ...startedIn(ctx, session),
      // the idea it works, for a gate started again
      ...(ctx.works?.get(session)?.id ? { idea: ctx.works.get(session).id } : {}),
    },
  });
  // another server's tool: what it returns is outside content
  const other = tool.startsWith('mcp__') && !isWinksOwn(tool);
  if (verdict !== 'deny' && (READS_OUTSIDE.has(tool) || other)) {
    taint(ctx, folder, session, raw);
  }
  if (verdict === 'ask' && (SHELLS.has(tool) || other)) {
    (ctx.sends ??= new Set()).add(session); // a way out, put to the person
  }
  return answer(name, verdict, reason);
}

// Separation (stage 2 §9). A session always holds private material, so without the person it may
// read outside content or send, never both. The table binds in full only in a session that works
// an idea: the idea a wink_record or wink_bench call last named before the session read outside
// content, or the first it named after, fixed from then on. Only a pass is tightened; a deny
// stays.
// The mark is set before the tool runs, even one the host then refuses, so the words say "tried".
const OPENED = 'This session opened, or tried to open, content from outside';
const REFUSED = `${OPENED}; work on another idea in a fresh session.`;
// fixed to no idea: it may take none up, and otherwise follows the rules for a session working
// none
const NO_IDEA = { id: null };
function separate(ctx, folder, event, tool, judged) {
  const session = event.session_id ?? null;
  const input = event.tool_input ?? {};
  const lines = readAll(folder);
  const outside = lines.some((l) => l.kind === 'run.tainted' && l.body.session === session);
  const method = isWinksOwn(tool) && /__wink_(record|bench)$/.test(tool);
  const named = method ? ideaNamed(folder, input) : null;
  const works = (ctx.works ??= new Map());
  const met = (ctx.met ??= new Set());
  // A session this gate meets already tainted (a gate started again, or a run whose first act the
  // gate saw was a read of its arrival): its idea comes back from the run.started that keeps it,
  // else from the `idea` its host.call lines carry, or, with neither, it is fixed to no idea, so it
  // can take none up (S6 RESULT, third round, fault F: the run's own idea was taken for none).
  if (!met.has(session)) {
    met.add(session);
    const was = outside && ideaNamed(folder, { idea: recalled(ctx, folder, session, lines) });
    if (outside) works.set(session, was ?? NO_IDEA);
  }
  // A session Wink's runner started works the idea its run.started keeps it to, from its first
  // event (S6 RESULT, fault 11: a run whose first act was a read of what arrived was taken as
  // working no idea, so its shell was judged as unfenced).
  const kept = !works.has(session) && runStart(folder, ctx.state, session, lines)?.body.kept_to;
  if (kept) works.set(session, ideaNamed(folder, { idea: kept }) ?? NO_IDEA);
  if (named && !(outside && works.has(session))) works.set(session, named);
  const idea = works.get(session);
  const file = WRITES.has(tool) && (input.file_path ?? input.notebook_path);
  const at = typeof file === 'string' && file ? inFolderOf(file, event.cwd, folder) : null;
  const ask = (why) => ['ask', `${why}, so Wink asks the person first.`];
  const home = atHome(ctx, session, event.cwd, folder);
  // the shell's fence, read from the settings of the folder the session started in (S2 §18), or
  // from the runner's run.started line for a session Wink's runner started (S4)
  const start = startFolder(folder, startOf(ctx, folder, session, event.cwd).cls);
  const fence = (ideaPath) => sandboxReading(folder, start, ideaPath, ctx.env, session);
  if (judged[0] === 'deny') return judged;
  if (method) {
    if (outside && idea && (
      (named?.id !== undefined && named.id !== idea.id) ||
      (input.op === 'new' && ['spark', 'project'].includes(input.type)))) {
      return ['deny', REFUSED];
    }
    return judged;
  }
  if (!idea || idea === NO_IDEA) {
    if (outside && /^(projects|handovers|you|methods)\//.test(at ?? '')) {
      return ask(`${OPENED}, ` +
        'and a write here would reach the person\'s records');
    }
    // A session working in the Wink folder is Wink work, idea or no idea (ruling of 10 December
    // 2026): after outside content its shell, other servers' tools and unsaid fetches ask.
    if (!outside || !home) return judged;
    if (tool === 'WebFetch' && !saidHas(ctx, folder, lines, session, input.url)) {
      return ask('No words the person typed in this session contain this address');
    }
    if (tool.startsWith('mcp__') && !isWinksOwn(tool)) {
      return ask(`${tool} belongs to another tool server, and ${OPENED.replace('This', 'this')}`);
    }
    return SHELLS.has(tool) ? ask(shellWhy(fence(null))) : judged; // never kept to an idea
  }
  const reached = sentBy(ctx, lines, session, outside);
  const sends = reached !== null;
  if (tool === 'WebFetch' && !sends && saidHas(ctx, folder, lines, session, input.url)) {
    return judged;
  }
  if (READS_OUTSIDE.has(tool) && (sends || tool === 'WebFetch')) {
    return ask(sends
      ? mixes(reached)
      : 'No words the person typed in this session contain this address');
  }
  if (tool.startsWith('mcp__') && !isWinksOwn(tool) && (outside || sends)) {
    return ask(`${tool} belongs to another tool server, and this session ` +
      `${outside ? 'opened, or tried to open, content from outside' : reached}`);
  }
  if (!outside) return judged;
  if (at !== null && !at.startsWith(fold(idea.path) + '/')) {
    return ask('This write lies outside the idea this session works, ' +
      'and the session opened, or tried to open, content from outside');
  }
  // after outside content the shell passes unasked only when the sandbox keeps it to the idea
  const reading = SHELLS.has(tool) ? fence(idea.path) : null;
  if (reading && reading.state !== 'kept') return ask(shellWhy(reading));
  return judged;
}
// The thinking step (pack/work/thinking.mjs; the owner's answers 18 and 23): while an idea is
// being thought through, nothing is made for it until the person says go. A write inside its
// folder lands only on its brief or its state page. A session that thinks it through (the one its
// spark came from, or one whose wink_record or wink_bench calls named it) writes nothing but
// records already in the Wink folder (a handover, another idea's pages), runs no command, reaches
// nothing outside and calls no tool but Wink's own that only talk or record. A session Wink's
// runner started is not held. Only a pass or an ask is tightened.
const NOT_YET = 'Not yet: the person has not said go on the idea being thought through, so Wink ' +
  'makes nothing for it: no file but its brief and state page, no command, nothing from ' +
  'outside. Talk it through in a few short lines and wait for their go; then call wink_record ' +
  'with op go.';
const TALKS = /__wink_(status|record|approve|setup)$/;
function thinkingHold(ctx, folder, event, tool, judged) {
  if (judged[0] === 'deny') return judged;
  const lines = readAll(folder);
  const session = event.session_id ?? null;
  const open = openThinking(lines);
  if (!open.length || runStart(folder, ctx.state, session, lines)) return judged;
  const input = event.tool_input ?? {};
  const file = WRITES.has(tool) && (input.file_path ?? input.notebook_path);
  const at = typeof file === 'string' && file ? inFolderOf(file, event.cwd, folder) : null;
  const into = at === null ? null : open.find((t) => at.startsWith(`${fold(t.path)}/`));
  const kept = into && [`${into.path}/brief.md`, `${into.path}/state.md`].map(fold).includes(at);
  if (into && !kept) return ['deny', NOT_YET];
  const worked = session ? workedIdea(ctx, folder, session, lines)?.id : null;
  const held = session && open.find((t) => t.session === session || t.idea === worked);
  if (!held || kept) return judged;
  if (WRITES.has(tool) && !into && aRecord(file, event.cwd, at)) return judged;
  if (isWinksOwn(tool) && TALKS.test(tool)) return judged;
  const makes = WRITES.has(tool) || SHELLS.has(tool) || READS_OUTSIDE.has(tool);
  return makes || tool.startsWith('mcp__') ? ['deny', NOT_YET] : judged;
}

// Whether a write lands on a record already in the Wink folder, under projects/ or handovers/ and
// outside the bench's own folders: a file there with an ID in its header.
function aRecord(file, cwd, at) {
  if (at === null || !/^(projects|handovers)\//.test(at) || BENCH_OWN.test(at)) return false;
  try {
    return Boolean(parseRecord(readFileSync(realTarget(file, cwd), 'utf8')).header.get('id'));
  } catch {
    return false;
  }
}

// What a session already sent, in words, or null: an effect of its own dispatched, or a question
// for the shell or another server's tool, which counts as a send because Wink cannot see the
// answer; the sentence says which happened.
function sentBy(ctx, lines, session, outside) {
  const sent = lines.some((l) => l.kind === 'effect' &&
    l.body.session === session &&
    l.body.state === 'dispatched');
  if (sent) return 'already sent something';
  if (!ctx.sends?.has(session)) return null;
  const after = outside ? ' after opening, or trying to open, content from outside' : '';
  return `already tried to reach outside${after}, and Wink cannot see whether that went`;
}
const mixes = (reached) => `This session ${reached}; opening outside content now would mix the two`;

// The idea a session's own lines name: the run.started that keeps it, else the newest host.call
// line that names one; undefined for none.
const recalled = (ctx, folder, session, lines) =>
  runStart(folder, ctx.state, session, lines)?.body.kept_to ??
  lines.findLast((l) => l.kind === 'host.call' && l.body.session === session && l.body.idea)
    ?.body.idea;

// The idea a session works, as the hook fixed it in this process, else as its own lines name it,
// or null for none: for the act path, whose limits and reading follow it (S2 §19).
export function workedIdea(ctx, folder, session, lines = readAll(folder)) {
  if (typeof session !== 'string' || !session) return null;
  const known = ctx.works?.get(session);
  if (known) return known.id ? known : null;
  return ideaNamed(folder, { idea: recalled(ctx, folder, session, lines) });
}

// One order for reading and sending (S2 §9, §19): in a session that works an idea and already sent
// something, opening outside content is the person's to allow. The sentence why, or null. The
// hook asks a fetch or a search with it; the act path asks a reading through a tool.
export function readAfterSend(ctx, folder, session, lines = readAll(folder)) {
  if (!workedIdea(ctx, folder, session, lines)) return null;
  const reached = sentBy(ctx, lines, session, false);
  return reached && mixes(reached);
}

// Why the shell asks after outside content, in plain words, from the sandbox's reading.
function shellWhy({ state, user, keys }) {
  if (user === 'unreadable') {
    return `${OPENED}, and Wink could not read your user-level Claude settings file, ` +
      'so it cannot tell whether they let a command write into the Wink folder';
  }
  if (keys.length) {
    return `${OPENED}, and your user-level Claude settings (${keys.join(', ')}) let a command ` +
      'write into the Wink folder';
  }
  return state === 'fenced'
    ? `${OPENED}. The sandbox protects your rules and your log here, ` +
      'but a command could still write into your other ideas; start the session inside the ' +
      'idea\'s own folder, with the sandbox on there, to let commands run unasked'
    : `${OPENED}, ` +
      'and the host\'s sandbox does not fence the Wink folder\'s rules and log from the shell, ' +
      'which leaves the shell a way out';
}

// Where a session started, as a class kept on the record, never as a path: `root` (the Wink folder
// itself), `idea:<ID>` (an idea's own folder), `inside` (anywhere else in it) or `elsewhere`. The
// host reads its settings only from that folder (S2 §18), and a hook's cwd follows a shell's cd, so
// the class is read from the first hook event this gate sees of a session the log has no line of,
// and written on the first line the gate logs for it (`started_in`, on a said or host.call line).
// A gate started again reads it back from there; a session whose first line carries none started
// elsewhere: never kept, never fenced by a settings file the gate cannot place.
// A prompt typed through `wink call wink_hook` is a terminal line that carries `started_in`; the
// runner's terminal lines carry none (S4).
const hookLine = (l) => l.kind === 'host.call' ||
  (l.kind === 'said' && (l.body.origin !== 'terminal' || 'started_in' in l.body));
function startOf(ctx, folder, session, cwd) {
  const starts = (ctx.starts ??= new Map());
  if (!session) return { cls: startClass(folder, cwd), logged: true };
  if (!starts.has(session)) {
    const first = readAll(folder).find((l) => hookLine(l) && l.body.session === session);
    starts.set(session, first
      ? { cls: first.body.started_in ?? 'elsewhere', logged: true }
      : { cls: startClass(folder, cwd), logged: false });
  }
  return starts.get(session);
}
// The class of a working folder.
function startClass(folder, cwd) {
  if (typeof cwd !== 'string' || !isAbsolute(cwd)) return 'elsewhere';
  const rel = inFolderOf(cwd, '/', folder);
  if (rel === '..' || rel.startsWith('../') || isAbsolute(rel)) return 'elsewhere';
  if (rel === '') return 'root';
  const idea = /^projects\/[^/]+\/ideas\/([0-9a-hjkmnp-tv-z]{26})$/i.exec(rel);
  return idea ? `idea:${idea[1].toUpperCase()}` : 'inside';
}
// `started_in` for the first line the gate logs of a session, once; {} after.
function startedIn(ctx, session) {
  const s = ctx.starts?.get(session);
  if (!session || !s || s.logged) return {};
  s.logged = true;
  return { started_in: s.cls };
}
// The folder whose settings files the host read for the session, or null where the class cannot
// place one.
function startFolder(folder, cls) {
  if (cls === 'root') return folder;
  const idea = cls.startsWith('idea:') && ideaNamed(folder, { idea: cls.slice(5) });
  return idea ? join(folder, idea.path) : null;
}

// Whether the session works in the Wink folder: its working folder (the hook's cwd) is the folder
// or inside it. Remembered once seen, so a later change of working folder does not undo it.
function atHome(ctx, session, cwd, folder) {
  const homes = (ctx.homes ??= new Set());
  if (typeof cwd === 'string' && cwd) {
    const rel = inFolderOf(cwd, '/', folder);
    if (rel !== '..' && !rel.startsWith('../') && !isAbsolute(rel)) {
      if (!session) return true;
      homes.add(session);
    }
  }
  return homes.has(session);
}

// Whether the person's own words in this session, by the log's one test (S2 §19), contain the
// address.
function saidHas(ctx, folder, lines, session, url) {
  const counts = personsJudge(folder, ctx.state, lines);
  return typeof url === 'string' && url !== '' && lines.some((l) => {
    if (l.kind !== 'said' || l.body.session !== session || counts(l)) return false;
    try {
      return readFileSync(join(folder, l.body.file), 'utf8').includes(url);
    } catch {
      return false;
    }
  });
}

// An `ask` in a mode where the host answers for the person would reach nobody, so it becomes a
// deny.
function nobodyAsked([verdict, reason], event) {
  if (verdict !== 'ask' || !NOBODY_ASKED.has(event.permission_mode)) return [verdict, reason];
  return ['deny', `${reason} But the host is in ${event.permission_mode} mode, ` +
    'where nobody is asked, so Wink refuses it: ' +
    'switch to a mode that asks, or do this step by hand.'];
}

// The approval tool where the host may not ask the person: refused, with the board as the way.
function approvalOnly(tool, event, judged) {
  if (!isApproval(tool) || judged[0] === 'deny') return judged;
  const mode = event.permission_mode;
  return ASKS_THE_PERSON.has(mode) ? judged : ['deny', approveRefused(mode)];
}

// The marked rung's refusal, before anything the call carries is used: one host.call line, naming
// no session (a model's call may name anyone's), with only the call's fingerprint; then a plain
// error, which the model reads.
function refuseMarked(ctx, event) {
  if (ctx.folderPath()) {
    try {
      ctx.log({
        source: 'model',
        stamp: 'happened',
        kind: 'host.call',
        body: {
          tool: 'wink_hook',
          input_sha256: fingerprint(event),
          verdict: 'deny',
          reason: MARKED,
          session: null,
        },
      });
    } catch (err) {
      if (!(err instanceof Plain)) {
        process.stderr.write(`wink: logging a refused call faulted: ${err.message}\n`);
      }
    }
  }
  throw new Plain(MARKED);
}

// The person's words go beside the log, in log/said/<line id>.txt, never inside the line, so
// deleting them later leaves the chain whole. `origin` says how the gate knows they are the
// person's: `opening`, a prompt no machine-written opening began (S2 §5); `terminal`, words he
// typed on `wink run`, which Wink's runner logs through here before its run starts (S4 §5), or
// as a hook event through `wink call` (stage 5's rulings: the terminal is not a host). `starts`:
// the line may be the first of its session, so it carries where the session started.
const ORIGINS = new Set(['opening', 'terminal']);
export function said(
  ctx,
  folder,
  text,
  session,
  origin = 'opening',
  starts = origin === 'opening',
) {
  if (!ORIGINS.has(origin)) throw new Error(`not a way Wink knows who spoke: ${origin}`);
  const id = newId();
  const file = `log/said/${id}.txt`;
  mkdirSync(join(folder, 'log', 'said'), { recursive: true });
  writeFileSync(join(folder, file), text);
  ctx.log({
    id,
    source: 'user',
    stamp: 'said',
    kind: 'said',
    body: {
      text_sha256: sha256hex(Buffer.from(text, 'utf8')),
      chars: [...text].length,
      session,
      file,
      origin,
      ...(starts ? startedIn(ctx, session) : {}),
    },
  });
  return id;
}

// The session's last prompt, to look for in the host's transcript at its later events (below).
function toCheck(ctx, session, event) {
  if (!event.transcript_path || !event.prompt_id) return;
  (ctx.unchecked ??= new Map()).set(session, {
    said: ctx.lastSaid,
    file: event.transcript_path,
    prompt: event.prompt_id,
  });
}

// A prompt typed before any folder is set (S2, after the yes reading), such as "set Wink up; I
// have been thinking about a kettle that…". Nothing is logged while there is no folder, so the
// gate holds the newest such prompt in this process's memory, under the same two tests a said line
// passes (not a machine's opening, and an app where Wink can tell the person's words), and
// wink_setup keeps it as the person's once the folder is there. It never leaves this process.
function hold(ctx, event, request) {
  const prompt = typeof event.prompt === 'string' ? event.prompt : '';
  const machine = MACHINE_OPENINGS.some((m) => prompt.trimStart().startsWith(m));
  ctx.held = machine || (request && !stamps(request.client))
    ? null
    : { prompt, event, origin: request ? 'opening' : 'terminal' };
}

// The held prompt logged as a said line in the folder just set, as the hook would have logged it.
// Answers the character, which rides on a session's first prompt (S1 §4) and so goes out with
// wink_setup's answer when the held prompt was that; else null.
export function keepHeld(ctx, folder) {
  const held = ctx.held;
  ctx.held = null;
  if (!held) return null;
  const session = held.event.session_id ?? null;
  startOf(ctx, folder, session, held.event.cwd);
  ctx.lastSaid = said(ctx, folder, held.prompt, session, held.origin, true);
  toCheck(ctx, session, held.event);
  return firstPrompt({ folder, session, said: ctx.lastSaid, ctx });
}

// Who typed it (stage 2 §5). At the hook the host's transcript never yet holds the prompt (S2.0),
// so the openings decide there and the said line is never rewritten. At the session's later
// events the gate looks for the prompt's entry, without ever waiting for it: one the host started
// gets a said.struck line, and the person's newest words fall back to the line before. Until the
// entry appears the check is kept; the session's next prompt replaces it, and an unchecked line
// stands.
function recheck(ctx, folder, session) {
  const open = ctx.unchecked?.get(session);
  const marks = open && hostStarted(open.file, open.prompt);
  // nothing to check, or the host has not recorded the prompt yet
  if (marks === undefined) return;
  ctx.unchecked.delete(session);
  if (!marks) return; // the entry says a person typed it: the line stands as the person's
  ctx.log({
    source: 'gate',
    stamp: 'happened',
    kind: 'said.struck',
    ref: open.said,
    body: marks,
  });
  if (ctx.lastSaid === open.said) {
    ctx.lastSaid = newestSaid(folder, ctx.state, readAll(folder), session)?.id;
  }
}

// Reads the host's file defensively, as it may be large and change shape: only its last 2 MB, by
// size, a part line at the cut and any line that does not parse skipped. 2 MB, not 256 KB, because
// S2.0 saw one turn write about 160 KB (the host keeps each request's body in the file), so a
// prompt's entry is soon further back than 256 KB; 2 MB still reads in milliseconds. Answers the
// strike's body when the prompt's own entry is not the person's, '' when it is, and undefined
// when it cannot tell (no file, no entry of the prompt's own), which keeps the check for later.
function hostStarted(file, promptId) {
  let text;
  try {
    const fd = openSync(file, 'r');
    try {
      const size = fstatSync(fd).size;
      const buf = Buffer.alloc(Math.min(size, 2 * 1024 * 1024));
      readSync(fd, buf, 0, buf.length, size - buf.length);
      text = buf.toString('utf8');
      if (size > buf.length) text = text.slice(text.indexOf('\n') + 1);
    } finally {
      closeSync(fd);
    }
  } catch {
    return undefined;
  }
  const entries = text.split('\n').flatMap((raw) => {
    try {
      const e = JSON.parse(raw);
      return e?.type === 'user' && e.promptId === promptId && promptsOwn(e) ? [e] : [];
    } catch {
      return [];
    }
  });
  if (!entries.length) return undefined;
  const bodies = entries.map(judgeEntry).filter(Boolean);
  return bodies[0] ?? '';
}

// The prompt's own entry, not one that shares its promptId: a tool result (S5.0 reading 4: it has
// toolUseResult, sourceToolAssistantUUID and tool_result blocks, and no marks) or a meta entry.
function promptsOwn(e) {
  if (e.isMeta || 'toolUseResult' in e || e.sourceToolAssistantUUID) return false;
  const content = e.message?.content;
  return !(Array.isArray(content) && content.some((b) => b?.type === 'tool_result'));
}

// Who typed it, from the host's two marks (S2.0; the owner's sitting on 2.1.345, 11 Dec 2026). A
// prompt is the person's when the host says a person typed it (`origin` absent, or `origin.kind`
// "human") AND `promptSource` is absent, "typed", or "sdk" (a prompt given to -p). Anything else
// the host marks is struck, a value the gate has never seen included (the safe side); the strike's
// body carries the values (origin, prompt_source), so the next reading can see them. Pasted text
// arrives as typed and stands. Answers '' for the person's, else the strike's body.
function judgeEntry(e) {
  const { origin, promptSource } = e;
  const kind = origin != null && typeof origin === 'object' ? origin.kind : origin;
  const human = origin == null || (typeof origin === 'object' && kind === 'human');
  const typed = promptSource == null || PERSONS_SOURCES.has(promptSource);
  if (human && typed) return '';
  const body = { origin: hostWord(origin == null ? promptSource : kind) };
  if (promptSource != null) body.prompt_source = hostWord(promptSource);
  return body;
}

const PERSONS_SOURCES = new Set(['typed', 'sdk']);

// The host's word, kept only when it is a plain short one.
const hostWord = (v) => (typeof v === 'string' && /^[A-Za-z][\w-]{0,39}$/.test(v) ? v : 'other');

// Whether a Read or a Grep took in something that arrived from outside (S6, rulings after the
// cases and after S6.1): a Read of a file under inbox/ or a project's sources/, or a Grep whose
// path lies there or above such a folder, since its answer carries matching lines. A Glob answers
// names only and is not asked. What came from outside is a record (the file itself, or the .md
// beside a source's bytes) whose source is outside; one that cannot be read there counts as such.
// Anything under log/blobs/, Wink's kept bytes, marks too, and a Grep reaching there: kept bytes
// can be what arrived, and the gate does not try to tell which (rulings after the real host).
function readsArrived(folder, tool, event, input) {
  const given = tool === 'Read'
    ? event.file_path ?? input?.file_path
    : event.path ?? input?.path ?? event.cwd;
  if (typeof given !== 'string' || !given) return false;
  const at = inFolderOf(given, event.cwd, folder);
  if (at === BLOBS || at.startsWith(`${BLOBS}/`)) return true;
  // S7 §7: an adopted method from outside is outside content, as its record's source says
  if (ARRIVED.test(at) || /^methods\/[^/]+\.md$/.test(at)) {
    return fromOutside(realTarget(given, event.cwd));
  }
  if (tool !== 'Grep' || at === '..' || at.startsWith('../') || isAbsolute(at)) return false;
  if ((at === '' || BLOBS.startsWith(`${at}/`)) && existsSync(join(folder, BLOBS))) return true;
  const projects = join(folder, 'projects');
  const places = ['inbox', 'methods', ...(existsSync(projects) ? readdirSync(projects) : [])
    .map((p) => `projects/${p}/sources`)];
  return places.some((p) => (at === '' || fold(p).startsWith(`${at}/`)) &&
    existsSync(join(folder, p)) &&
    fromOutside(join(folder, p)));
}
// Whether a Read or a Grep took in a file an approved duty or interest watches, where it lies (S6,
// rulings after the second round): a watched file can carry anything, as its copy under inbox/
// does. A Read of a file a watched glob names, or a Grep at or above one.
function readsWatched(ctx, folder, tool, event, input) {
  const given = tool === 'Read'
    ? event.file_path ?? input?.file_path
    : event.path ?? input?.path ?? event.cwd;
  if (typeof given !== 'string' || !given) return false;
  const at = inFolderOf(given, event.cwd, folder);
  if (at === '..' || at.startsWith('../') || isAbsolute(at)) return false;
  const search = tool === 'Grep';
  return watchedGlobs(folder, ctx.state).some((g) => watches(fold(g), at, { search }));
}
// Whether a Read or a Grep took in a pack that does not count as Wink's own (S7, rulings of 11
// December 2026): one the person has not pinned, or one not as it shipped with Wink, whose text
// came from outside like anything else that arrived.
function readsOutsidePack(ctx, folder, tool, event, input) {
  const given = tool === 'Read'
    ? event.file_path ?? input?.file_path
    : event.path ?? input?.path ?? event.cwd;
  if (typeof given !== 'string' || !given) return false;
  return readsPack(folder, ctx.state, inFolderOf(given, event.cwd, folder), tool === 'Grep');
}
// The project of the idea a session works, for its settings (S7 §3), or null.
const projectOf = (idea) => /^projects\/([^/]+)\//.exec(idea?.path ?? '')?.[1] ?? null;

function fromOutside(file) {
  let records;
  try {
    records = statSync(file).isDirectory()
      ? readdirSync(file).filter((n) => n.endsWith('.md')).map((n) => join(file, n))
      : [file.replace(/(\.md)?$/, '.md')];
  } catch {
    return true;
  }
  return records.some((r) => {
    try {
      return parseRecord(readFileSync(r, 'utf8')).header.get('source') === 'outside';
    } catch {
      return true;
    }
  });
}

// run.tainted once per session: remembered in this process, and looked up in the log for others.
function taint(ctx, folder, session, by, what = null) {
  ctx.tainted ??= new Set();
  if (ctx.tainted.has(session)) return;
  if (!readAll(folder).some((l) => l.kind === 'run.tainted' && l.body.session === session)) {
    const body = { session, by, ...(typeof what === 'string' ? { path: what } : {}) };
    ctx.log({ source: 'gate', stamp: 'happened', kind: 'run.tainted', body });
  }
  ctx.tainted.add(session);
}

// `{}` is the only pass: with onFailure "block", an answer that sets no hook field is a failure.
// A prompt's pass may carry added context, in the shape S1.0 saw the host give the model whole.
export function answer(event, verdict, reason, context) {
  const host = context
    ? { hookSpecificOutput: { hookEventName: event, additionalContext: context } }
    : {};
  if (verdict === 'pass' || event !== 'PreToolUse') return { verdict: 'pass', reason, host };
  return {
    verdict,
    reason,
    host: {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: verdict,
        permissionDecisionReason: reason,
      },
    },
  };
}
