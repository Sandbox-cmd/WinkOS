// First run (S5 §7, and the rulings at that contract's end): what wink_setup tells the person the
// first time, as facts and as words, and what `wink doctor first-run` says again on request. The
// facts are read here; the words are the owner's to pick, kept in one data file,
// pack/kit/templates/first-run.json, which this module only fills in. Like the rest of the
// check-up it only reads: the gate makes the folder before it asks, and nothing here writes a
// file, installs anything or edits a host setting.
//
//   firstRunFacts({ dir, made, state, env, client, project }) -> facts
//     dir the Wink folder; made the names first run made in it ([] when it was there already,
//     null when that is not known); client the name the host gave when it connected, or null for
//     no host (the terminal); project the folder the session that ran first run started in, as
//     the host names it to the gate (CLAUDE_PROJECT_DIR), or null.
//   firstRunWords(facts) -> the words shown word for word, one place per paragraph; with made
//     null, the folder's place is left out
//   showLine({ page, board }) -> the one line to the model: the page's path and the board
//   PAGE: the page in the Wink folder that keeps first run's words, written once by the gate
//   hostFacts(client) -> the gate's hostReading, with `none`: no words kept as the person's there
//   seenClient(state) -> the host's name as seen.json last kept it, or null

import { readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ABSENT_MEANS, DEFAULTS, HARD_LIST } from '../gate/lib/folder.mjs';
import { sandboxReading, settingsFiles } from '../gate/lib/sandbox.mjs';
import { hostReading } from '../gate/lib/hosts.mjs';

const PACK = fileURLToPath(new URL('../', import.meta.url));
export const WORDS = join(PACK, 'kit', 'templates', 'first-run.json');
// First run's words, whole, in a plain file at the Wink folder's root (S5, rulings after the real
// host). The gate writes it once and never over a file there; it is the person's to delete.
export const PAGE = 'WELCOME.md';
// The block the person adds by hand (S2 §9, as S2.0 found it), with ./you (S3 §8) and ./queue.md
// (S4 §7). Printed by first run and by the check-up; written by neither.
export const DENY = ['./policy', './log', './you', './kit', './WINK.md', './queue.md'];
export const SANDBOX_BLOCK = [
  '{',
  '  "sandbox": {',
  '    "enabled": true,',
  '    "failIfUnavailable": true,',
  '    "allowUnsandboxedCommands": false,',
  '    "autoAllowBashIfSandboxed": true,',
  `    "filesystem": { "denyWrite": [${DENY.map((p) => `"${p}"`).join(', ')}] }`,
  '  }',
  '}',
];
const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

// A path under the home folder as the person types it, from ~.
const short = (p) => (p.startsWith(`${homedir()}/`) ? `~${p.slice(homedir().length)}` : p);

export const seenClient = (state) => readJson(join(state, 'seen.json'))?.host?.name ?? null;

// What the table of hosts says of the app (S5 §3 to §5), as the gate reads it: an unknown client,
// or one where no rung the gate builds holds, has hook_caller none, and keeps no words as the
// person's; `hooks_fire` false is the entry's own mark that its hooks never fire.
export function hostFacts(client) {
  if (!client) return null;
  const reading = hostReading(client);
  return { ...reading, none: reading.hook_caller === 'none' };
}

// Where the person would put the block for a session started at the Wink folder's root: the file
// the host reads there that already sets the sandbox, highest first (as the gate reads them), else
// the folder's own .claude/settings.json.
function settingsFile(dir) {
  const sets = (f) => readJson(f)?.sandbox != null;
  return settingsFiles(dir).find(sets) ?? join(dir, '.claude', 'settings.json');
}

// The session first run ran in, when it started somewhere other than the Wink folder: its folder
// and the state the gate reads for it (S5, rulings after the real host: first run speaks of the
// Wink folder, and of the session only when that session is fenced by its own project).
function sessionFacts(dir, project, env) {
  if (typeof project !== 'string' || !isAbsolute(project)) return null;
  const real = (p) => {
    try {
      return realpathSync(p);
    } catch {
      return p;
    }
  };
  if (real(project) === real(dir)) return null;
  return { folder: project, sandbox: sandboxReading(dir, project, null, env).state };
}

export function firstRunFacts({ dir, made, state, env = process.env, client = null, project }) {
  // the state for a session started at the folder's root, where the person starts sessions
  const { state: sandbox } = sandboxReading(dir, dir, null, env);
  const fenced = ['fenced', 'kept'].includes(sandbox);
  return {
    folder: dir,
    made,
    sandbox,
    session: sessionFacts(dir, project ?? null, env),
    may_add: fenced ? null : { file: settingsFile(dir), lines: SANDBOX_BLOCK, by_wink: false },
    sessions: {
      yours: `started by you, at the folder's root: ${dir}`,
      runs: 'started by wink run, each kept to its idea with no settings file',
    },
    host: hostFacts(client),
    words_go_to: 'Anthropic',
    installed: [],
    host_settings_edited: [],
    defaults: {
      written_in: 'policy/settings.md',
      settings: { ...DEFAULTS, ...ABSENT_MEANS },
      absent: Object.keys(ABSENT_MEANS),
      grants: [],
      hard_list: HARD_LIST,
    },
  };
}

// The words, one place per paragraph, in the data file's lines. A host whose hooks never fire
// replaces the fence's first line (S5 §4); a session fenced by its own project, where the folder
// is not, adds its sentence (S5, rulings after the real host); a host with no rung adds its own
// (S5 §5); the block is shown only where the shell is not fenced.
export function firstRunWords(f) {
  const w = readJson(WORDS);
  if (!w) return `Your Wink folder is ${f.folder}. The words for this first run could not be read.`;
  const fill = (s) => s
    .replaceAll('{folder}', short(f.folder))
    .replaceAll('{host}', f.host?.client ?? 'this app')
    .replaceAll('{file}', short(f.may_add?.file ?? ''))
    .replaceAll('{project}', short(f.session?.folder ?? ''))
    .replaceAll('{block}', SANDBOX_BLOCK.join('\n'));
  const unchecked = f.host?.hooks_fire === false;
  const fenced = (s) => ['fenced', 'kept'].includes(s);
  let folder = null;
  if (f.made) folder = f.made.length ? w.folder.made : w.folder.found;
  const places = [
    folder,
    w.unasked.line,
    w.words.line,
    `${unchecked ? w.unchecked.line : w.fence[f.sandbox]} ${w.fence.reading}`,
    fenced(f.session?.sandbox) && !fenced(f.sandbox) && w.session?.line,
    f.host?.none && w.no_rung.line,
    f.may_add && w.add.line,
    w.start.line,
    w.limits.line,
    w.untouched.line,
  ];
  return places.filter(Boolean).map(fill).join('\n\n');
}

// The line to the model once the page is written: its path, and how the person opens the board.
// It never holds the board's address (S2 §19): the gate opens the board in the person's browser
// when they ask, or they type wink board in a terminal.
export function showLine({ page }) {
  const w = readJson(WORDS) ?? {};
  const where = 'it opens in their browser when they ask you to open it (wink_status with ' +
    'open_board), or when they type wink board in a terminal';
  // a page already there is the person's, so the line then names only the board
  if (!page) return `Give the person the board, Wink's page in their browser: ${where}.`;
  const line = w.show ?? 'Give the person the page {page} and the board: {board}.';
  return line.replaceAll('{page}', short(page)).replaceAll('{board}', where);
}

// The line to the model for a thought typed with "set Wink up" (S2, after the yes reading): the
// gate kept that message as the person's words once the folder was made, so it is taken in now,
// not asked for again. Fixed, like `show`, not one of the owner's picks.
export const SAME_MESSAGE = 'If the person\'s set-up message also held a thought, take it in ' +
  'from that same message now with wink-take-in, instead of asking next\'s question: Wink kept ' +
  'it as their words, so the spark copies the thought.';

// What wink_setup adds to its answer: the facts, the words, and the lines for the model.
export function firstRun(input) {
  const facts = firstRunFacts(input);
  const w = readJson(WORDS) ?? {};
  const fill = (s) => String(s ?? '').replaceAll('{folder}', short(facts.folder));
  return {
    ...facts,
    first_run: firstRunWords(facts),
    same_message: SAME_MESSAGE,
    next: fill(w.next ?? 'Ask the person, in these words: What are you thinking about?'),
    connect: fill(w.connect ?? `Open Claude Code in ${facts.folder}.`),
  };
}
