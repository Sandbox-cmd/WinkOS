// The board opens by itself (the owner's answer 7, stages/OWNER-ANSWERS-2026-12-11.md): when a
// record waits for the person's approval (a duty, an interest, the packs proposed for an idea, a
// file changed outside the board) or a knock waits for the person's answer, the long-running gate
// opens the board in the person's own browser. Only in a session a person is in: never where the
// gate knows no session, never for a session a believed run.started line names (a run the runner
// or the service started tells the person by its notice), and never while the setting
// board_opens_by_itself is off, which a project can only turn off. At most once in ten minutes
// for the whole folder, however many gates are live: the last opening is the newer of the log's
// board.entered lines through a browser Wink opened and the state directory's board-opened; the
// gate that opens holds board-opening meanwhile, which is given up when its process is gone or it
// is a minute old. The model is handed whether the board opened and, if not, why: never its
// address, its port or its way in (S2 §19).

import { readFileSync, realpathSync, statSync, unlinkSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { approvedSettings, writeAtomic } from './anchor.mjs';
import { readAll } from './log.mjs';
import { claim } from './attend.mjs';
import { runStarts } from './runlines.mjs';

export const SETTING = 'board_opens_by_itself';
// at most one opening by itself in this long, for the whole folder
export const EVERY_MS = 10 * 60_000;
const LAST = 'board-opened';
const HELD = 'board-opening';
// a claim older than this is a gate that stopped while opening
const STALE_MS = 60_000;

const ASK = 'they open it by asking you (wink_status with open_board) or by typing wink board ' +
  'in a terminal';
// What the model reads, by what happened; `what` names what waits.
const WORDS = {
  opened: (what) => `Wink opened the board in the person's browser just now, where ${what} ` +
    'waits for them; tell them it is there. If it did not open, they type wink board in a ' +
    'terminal.',
  soon: (what) => 'Wink opened the board in the person\'s browser less than ten minutes ago, so ' +
    `it did not open it again; ${what} waits for them there. Tell them; if they closed it, ` +
    `${ASK}.`,
  off: (what) => 'The person turned off the board opening by itself, so Wink did not open it; ' +
    `${what} waits for them there. Tell them; ${ASK}.`,
  none: (what) => 'Wink could not open a browser from here, so the board did not open; ' +
    `${what} waits for them there. Tell them; they open it by typing wink board in a terminal.`,
};
const told = (opened, why, what) => ({ board_opened: opened, board_note: WORDS[why](what) });

const quiet = (fn) => {
  try {
    return fn();
  } catch {
    return null;
  }
};

// When Wink last opened the board in a browser, in milliseconds: the newest entry through a
// browser it opened, or the time an opening by itself was kept; 0 for never. A time ahead of now
// is not believed.
function lastOpened(state, lines, at) {
  const entered = lines
    .filter((l) => l.kind === 'board.entered' && l.body?.browser_opened === true)
    .map((l) => Date.parse(l.at));
  const kept = Date.parse(quiet(() => readFileSync(join(state, LAST), 'utf8'))?.trim());
  return Math.max(0, ...[kept, ...entered].filter((t) => t <= at));
}

// The opening, held by one gate at a time: false while another holds it.
function hold(state) {
  if (claim(state, HELD, { takeOver: true })) return true;
  const file = join(state, HELD);
  const age = Date.now() - (quiet(() => statSync(file).mtimeMs) ?? Date.now());
  if (age < STALE_MS) return false;
  quiet(() => unlinkSync(file));
  return claim(state, HELD);
}

// What this gate tells the model when `what` waits for the person in `session`, under the
// settings `settings` that bind it: { board_opened, board_note }, or null where it says nothing
// (no board in this process, no session known, or a session a run started). A fault here never
// costs the answer it rides on: it goes to stderr, and the answer says nothing of the board.
export async function openByItself(ctx, given) {
  try {
    return await opening(ctx, given);
  } catch (err) {
    process.stderr.write(`wink: opening the board by itself faulted: ${err.message}\n`);
    return null;
  }
}

async function opening(ctx, { session, settings, what }) {
  if (!ctx.board || typeof session !== 'string' || !session) return null;
  const { dir } = ctx.folder();
  if (runStarts(dir, ctx.state).some((l) => l.body?.session === session)) return null;
  if (settings?.[SETTING] === 'off') return told(false, 'off', what);
  const soon = () => Date.now() - lastOpened(ctx.state, readAll(dir), Date.now()) < EVERY_MS;
  if (soon() || !hold(ctx.state)) return told(false, 'soon', what);
  try {
    // again, once this gate holds the opening: another may have opened it meanwhile
    if (soon()) return told(false, 'soon', what);
    const opened = await ctx.board.byItself();
    if (opened) writeAtomic(join(ctx.state, LAST), `${new Date().toISOString()}\n`);
    return told(opened, opened ? 'opened' : 'none', what);
  } finally {
    quiet(() => unlinkSync(join(ctx.state, HELD)));
  }
}

// the host's file tools that write, as the hook's PostToolUse matcher names them
const WRITES = /^(Write|Edit|MultiEdit|NotebookEdit)$/;

// The project a path in the folder lies in, or undefined.
const projectOf = (path) => /^projects\/([^/]+)\//.exec(path ?? '')?.[1];

// After a host's write (a PostToolUse hook event): when the file it wrote now waits on the board
// for the person's approval, the board opens as for a record. The hook's answer says nothing of
// it, so nothing reaches the model.
export async function afterWriteOpens(event, ctx) {
  const given = event?.file_path || event?.tool_input?.file_path;
  if (event?.hook_event_name !== 'PostToolUse' || !WRITES.test(event.tool_name ?? '')) return;
  if (typeof given !== 'string' || !given) return;
  const dir = quiet(() => ctx.folder().dir);
  if (!dir || !ctx.board) return;
  const file = resolve(event.cwd || dir, given);
  const path = relative(dir, quiet(() => realpathSync(file)) ?? file).split(sep).join('/');
  if (!ctx.board.waits(path)) return;
  const settings = approvedSettings(dir, ctx.state, projectOf(path));
  await openByItself(ctx, { session: event.session_id, settings, what: 'a changed file' });
}
