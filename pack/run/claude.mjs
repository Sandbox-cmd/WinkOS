// claude.mjs: the Claude Code seat (S4 §5 and the rulings after T1): where `claude` is, the
// command line, the child's environment, the settings block given on the command line, the
// runner's prompt, the three stream events read, and the guards on the tools and model offered.
// Nothing here spawns; runner.mjs does. The one file written here is claude-path in the state
// directory, by rememberClaude.
//
//   findClaude(env, state) -> path | null
//     WINK_CLAUDE (the saved cases' stand-in), else `claude` on env.PATH, else the path kept in
//     <state>/claude-path. It only reads: the check-up asks it too.
//   rememberClaude(env, state, program)
//     keeps the program a run started from as <state>/claude-path (never the stand-in).
//   seatArgs({ prompt, pack, model, turns, folder, ideaDir, session, settingsFile, kind })
//       -> string[]
//     the arguments after the program's name, in the contract's order. ideaDir is the idea's
//     folder (absolute) for a run on an idea, else null: then no shell is offered, and Write and
//     Edit reach only handovers/ for a handover and projects/ for new work (orchestrator's
//     ruling 4). settingsFile is the block's file, given to every run.
//   seatSettings({ folder, ideaDir }) -> object
//     the sandbox block with absolute paths only (denyRead keeping the shell out of what
//     arrived, S6), the idea-scoped Write and Edit rules and claudeMdExcludes, which runner.mjs
//     writes to a file in the state directory.
//   seatTools(ideaDir) -> string[]
//     every tool system/init may offer: the built-ins named in --tools and the gate's seven.
//   seatEnv(env, { folder, state }) -> object
//     the child's environment: WINK_FOLDER and WINK_STATE set, CLAUDECODE and
//     CLAUDE_CODE_ENTRYPOINT removed.
//   promptFor({ run, kind, idea, name, said, words }) -> string
//     the three lines opening with [Wink runner]; kind 'new' | 'idea' | 'handover' | 'errand'.
//     Words with no said line are a queue line's work.
//   streamReader() -> { take(line), facts() }
//     reads system/init, result and rate_limit_event, and counts turns as the host does: the
//     top-level user events plus one (ruling after T1), or, where the stream stops on tool results
//     no model turn answered (the host's cap), its requests to the model plus one (R8); take
//     answers the event read, or null. facts() answers { init, model, tools, session, turns,
//     host_turns, subtype, tokens, cost, refused, plan_week }, a missing field null.
//   guard(init, { model, tools }) -> null | reason
//     why a run falls short at once: a tool offered it did not ask for, another model, or no
//     system/init ("your Claude Code's output changed shape").

import { accessSync, constants, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { readdirSync } from 'node:fs';
import { delimiter, isAbsolute, join, resolve } from 'node:path';
import { sha256hex } from '../gate/lib/canonical.mjs';
import { now } from '../gate/lib/ids.mjs';
import { GUARDED } from '../gate/lib/sandbox.mjs';

export const OWN = 'mcp__plugin_winkos_gate__';
const BUILT_INS = ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'Skill', 'ToolSearch'];
// The four Wink tools a run uses; the pack also offers wink_approve, wink_setup and wink_hook,
// which are never allowed (S4 §5).
const RUN_TOOLS = ['wink_status', 'wink_record', 'wink_bench', 'wink_act'];
const GATE_TOOLS = [...RUN_TOOLS, 'wink_approve', 'wink_setup', 'wink_hook'];
// The names under the Wink folder a command may never write, given as absolute paths: the four
// the gate fences (stage 2 §9; sandbox.mjs owns the list), then ./you (stage 3 §8) and
// ./queue.md (S4 §7), which a run adds.
const DENIED = [...GUARDED, 'you', 'queue.md'];
// Where a run at the folder's root may write with Write and Edit: a handover only in handovers/;
// new work in projects/, because the take-in skill edits the new idea's brief and state page.
// An errand's run (S6 §3) starts at the root too, and may write under projects/, where its record
// and the work it asks for lie.
const ROOT_WRITES = { handover: 'handovers', new: 'projects', errand: 'projects' };
// Under an idea's own folder, what only wink_record and wink_bench write (S1 §4): the shell, kept
// to the idea, is denied these too.
const RECORD_ONLY = 'spark.md attempts decisions snapshots'.split(' ');
// T1 reading 5: these kept every instruction file out of a run (r5b).
const NO_INSTRUCTIONS = ['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', '.claude/rules/**']
  .map((p) => `**/${p}`);

const runnable = (file) => {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
};

const savedClaude = (state) => {
  try {
    return readFileSync(join(state, 'claude-path'), 'utf8').trim();
  } catch {
    return null;
  }
};

// Only reads, so the check-up can ask it too.
export function findClaude(env, state) {
  if (env.WINK_CLAUDE) return runnable(env.WINK_CLAUDE) ? resolve(env.WINK_CLAUDE) : null;
  const dirs = String(env.PATH ?? '').split(delimiter).filter(Boolean);
  const found = dirs.map((d) => resolve(d, 'claude')).find(runnable);
  if (found) return found;
  const saved = savedClaude(state);
  return saved && isAbsolute(saved) && runnable(saved) ? saved : null;
}

// What `wink run` does with the program it found: kept as claude-path for a later start whose
// PATH is bare, such as the background service's (S4 §5, §8).
export function rememberClaude(env, state, program) {
  if (env.WINK_CLAUDE || savedClaude(state) === program) return;
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, 'claude-path'), `${program}\n`);
}

// Write(//abs/**): the // writes an absolute path out (T1 proposal 4).
const rules = (dir) => ['Write', 'Edit'].map((t) => `${t}(/${dir}/**)`);

export function seatArgs({ prompt, pack, model, turns, folder, ideaDir, session, settingsFile,
  kind }) {
  // the shell only for a run on an idea, fenced by the block the runner gives (ruling after T1)
  const shell = ideaDir ? ['Bash'] : [];
  const allowed = [
    ...RUN_TOOLS.map((t) => OWN + t),
    'Skill',
    'ToolSearch',
    'Read',
    'Glob',
    'Grep',
    // a run on an idea keeps Write and Edit to its folder by the rules in its settings file
    ...(ideaDir ? [] : rules(join(folder, ROOT_WRITES[kind]))),
    ...shell,
  ];
  return [
    '-p', prompt,
    '--plugin-dir', pack,
    '--model', model,
    '--setting-sources', 'project,local',
    '--settings', settingsFile,
    '--session-id', session,
    '--permission-mode', 'manual',
    '--permission-prompts', 'none',
    '--tools', [...BUILT_INS, ...shell].join(','),
    '--allowedTools', allowed.join(','),
    '--disallowedTools', 'mcp__claude_ai_*',
    '--output-format', 'stream-json',
    '--verbose',
    '--include-hook-events',
    '--no-session-persistence',
    '--max-turns', String(turns),
  ];
}

// What arrived from outside (S6, rulings of 10 December, night): the inbox and every project's
// sources/, which the shell may not read, so the Read tool, whose reads the gate sees and marks,
// is the only way a run reads them. Projects made after the run starts are not listed. The log's
// kept bytes (log/blobs/) too: they hold what arrived, whole (rulings after the real host).
function arrivedPlaces(folder) {
  let projects = [];
  try {
    projects = readdirSync(join(folder, 'projects'), { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
  } catch {
    projects = [];
  }
  return [
    join(folder, 'inbox'),
    join(folder, 'log', 'blobs'),
    ...projects.map((p) => join(folder, 'projects', p, 'sources')),
  ];
}

// watched: the places an approved duty or interest watches, absolute (S6, rulings after the second
// round): a file there is outside content where it lies, so the shell may not read it either.
export function seatSettings({ folder, ideaDir, watched = [] }) {
  const deny = [
    ...DENIED.map((name) => join(folder, name)),
    ...(ideaDir ? RECORD_ONLY.map((name) => join(ideaDir, name)) : []),
  ];
  const denyRead = [...new Set([...arrivedPlaces(folder), ...watched])];
  return {
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      allowUnsandboxedCommands: false,
      autoAllowBashIfSandboxed: true,
      filesystem: { denyWrite: deny, denyRead },
    },
    ...(ideaDir ? { permissions: { allow: rules(ideaDir) } } : {}),
    claudeMdExcludes: NO_INSTRUCTIONS,
  };
}

export const seatTools = (ideaDir) => [
  ...BUILT_INS,
  ...(ideaDir ? ['Bash'] : []),
  ...GATE_TOOLS.map((t) => OWN + t),
];

export function seatEnv(env, { folder, state }) {
  const out = { ...env, WINK_FOLDER: folder, WINK_STATE: state };
  delete out.CLAUDECODE;
  delete out.CLAUDE_CODE_ENTRYPOINT;
  // the host's own memory off for a run (T1 proposal 7); whether it holds is for the first runs
  out.CLAUDE_CODE_DISABLE_AUTO_MEMORY = '1';
  for (const key of Object.keys(out)) {
    if (out[key] === undefined) delete out[key];
  }
  return out;
}

const UNATTENDED = 'No person is watching, and nobody can answer a question or a permission ' +
  'prompt. Whatever needs the person goes on the idea\'s state page as a "Needs you:" line, ' +
  'and then you end.';
// a run for new work or a handover names its kind where an idea's name would go (S4, rulings)
const ON = { new: 'new work (new)', handover: 'a handover (handover)' };
const DONE = {
  idea: 'a record about this idea written through wink_record or wink_bench, and no attempt ' +
    'this run opened left open.',
  new: 'a spark made through wink_record from said {said}, and a first attempt opened on its ' +
    'idea with its snapshot.',
  handover: 'one handover made through wink_record in this run, whose file still begins with ' +
    'the header wink_record gave it.',
  errand: 'the errand closed through wink_record with op close, verdict done or failed, and ' +
    'its output.',
};

// A queue line's work is quoted but never stamped as the person's: the file is not his log. The
// run is never sent to read queue.md, whose line the service has already taken out (S6, rulings
// after the second round).
const QUEUED = 'work Wink queued';
const QUEUED_DONE = 'at least one record written through wink_record in this run.';
// The arrival that fired a duty's line, by its record's path, which the Read tool opens (the
// shell may not); reading it marks the run as having opened outside content.
const ARRIVED = (at) => ` What arrived and fired this work is ${at}: open it with the Read tool.`;

export function promptFor({ run, kind, idea, name, said, words, arrival = null }) {
  // the person's words quoted on one line, exactly as JSON writes them
  const quoted = typeof words === 'string' ? JSON.stringify(words) : null;
  const fired = /^inbox\/[0-9A-HJKMNP-TV-Z]{26}\.md$/.test(arrival ?? '') ? ARRIVED(arrival) : '';
  const work = {
    idea: quoted ? `${quoted}, ${said ? `the person's own words (said ${said})` : QUEUED}.`
      : 'Pick up the idea.',
    new: said
      ? `Take in a new idea from the person's words, ${quoted}: make its spark with ` +
        `wink_record from said ${said}, then open a first attempt on it.`
      // a queued line for new work: Wink's words, so nothing becomes the person's idea
      : `Work Wink queued: ${quoted}. These are not the person's words, so make no spark; ` +
        'keep what you find as a source or a record through wink_record, and put anything ' +
        'the person must decide in your last reply.',
    handover: 'Write one handover covering every idea.',
    errand: `Do the errand ${idea}, exactly what it asks and nothing more` +
      `${quoted ? `; ${QUEUED}: ${quoted}` : ''}.`,
  }[kind];
  return [
    `[Wink runner] Unattended run ${run} on ${ON[kind] ?? `${name} (${idea})`}. ${UNATTENDED}`,
    `The work: ${work}${fired}`,
    `Done means: ${(kind === 'new' && !said ? QUEUED_DONE : DONE[kind]).replace('{said}', said)}`,
  ].join('\n');
}

const whole = (n) => (Number.isFinite(n) ? Math.round(n) : 0);

// Turns, as the host counts them. At an end of its own the host's num_turns is the stream's
// top-level user events plus one (the ruling after T1, 16 of 16 and 13 of 13 in R8). Its cap,
// --max-turns, counts requests to the model instead: a model that batches calls in one request
// makes more user events than requests (R8, run …2J2R9C: seven user events, three requests), and
// the host stops before its next request with num_turns at its requests plus one. That stop shows
// in the stream as tool results no model turn answered, so the count follows the requests there.
const counted = ({ users, requests, unanswered }) => (unanswered ? requests + 1 : users + 1);
const requestOf = (ev) => ev.request_id ?? ev.message?.id ?? null;
const answersTool = (ev) => Array.isArray(ev.message?.content) &&
  ev.message.content.some((b) => b?.type === 'tool_result');

export function streamReader() {
  let init = null, result = null, week = null, users = 0, unanswered = false;
  const requests = new Set();
  const take = (line) => {
    let ev;
    try {
      ev = JSON.parse(line);
    } catch {
      return null;
    }
    if (!ev || typeof ev !== 'object') return null;
    if (ev.type === 'system' && ev.subtype === 'init') init ??= ev;
    if (ev.type === 'result') result = ev;
    // the nested field T1 names; the top level carries no utilization (T1 reading 9)
    const seven = ev.rate_limit_info?.unifiedWindows?.seven_day;
    if (ev.type === 'rate_limit_event' && Number.isFinite(seven?.utilization)) week = seven;
    if (ev.parent_tool_use_id) return ev;
    if (ev.type === 'user') {
      users += 1;
      // a skill's own text (isSynthetic) follows its tool result and answers nothing
      unanswered = answersTool(ev) || (ev.isSynthetic === true && unanswered);
    }
    if (ev.type === 'assistant') {
      requests.add(requestOf(ev));
      unanswered = false;
    }
    return ev;
  };
  const facts = () => {
    const u = result?.usage;
    const denials = result?.permission_denials;
    return {
      init,
      model: typeof init?.model === 'string' ? init.model : null,
      tools: Array.isArray(init?.tools) ? init.tools : null,
      session: init?.session_id ?? result?.session_id ?? null,
      turns: init || users ? counted({ users, requests: requests.size, unanswered }) : 0,
      // the host's own figure, when its result gives one
      host_turns: Number.isSafeInteger(result?.num_turns) ? result.num_turns : null,
      subtype: typeof result?.subtype === 'string' ? result.subtype : null,
      tokens: u ? {
        in: whole(u.input_tokens) +
          whole(u.cache_read_input_tokens) +
          whole(u.cache_creation_input_tokens),
        out: whole(u.output_tokens),
      } : null,
      cost: Number.isFinite(result?.total_cost_usd) ? result.total_cost_usd : null,
      // kept by tool and hash: an input may hold file contents, and keys the log does not allow
      refused: Array.isArray(denials) ? denials.map((d) => ({
        tool_name: String(d?.tool_name),
        tool_use_id: String(d?.tool_use_id ?? ''),
        input_sha256: sha256hex(JSON.stringify(d?.tool_input ?? null)),
      })) : null,
      plan_week: week ? {
        used: whole(week.utilization * 100),
        resets_at: Number.isFinite(week.resetsAt) ? now(new Date(week.resetsAt * 1000)) : null,
      } : null,
    };
  };
  return { take, facts };
}

// The model asked for, an alias aside: `sonnet` is answered as claude-sonnet-5-5 (T1 reading 9).
const sameModel = (answered, asked) => typeof answered === 'string' &&
  (answered === asked || (/^[a-z]+$/.test(asked) && answered.startsWith(`claude-${asked}-`)));

export function guard(init, { model, tools }) {
  if (!init || !Array.isArray(init.tools)) {
    return 'your Claude Code\'s output changed shape: its stream did not open with the line ' +
      'naming its model and tools, so the runner stopped it';
  }
  const extra = init.tools.filter((t) => !tools.includes(t));
  if (extra.length) {
    return `Claude Code offered ${extra.join(', ')}, which the runner did not ask for, so the ` +
      'runner stopped it before it could be used';
  }
  if (!sameModel(init.model, model)) {
    return `Claude Code answered as ${init.model ?? 'no model'}, not the ${model} the run asked ` +
      'for, so the runner stopped it';
  }
  return null;
}
