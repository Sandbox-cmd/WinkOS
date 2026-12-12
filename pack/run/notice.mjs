// notice.mjs: the one interrupt (S4 §9). A knock that would lapse before the next handover line is
// due, or any knock when there is none, is raised once, at the run's end, through
// /usr/bin/osascript (WINK_OSASCRIPT names a stand-in, for the saved cases only): "WinkOS: <idea>
// finished, and it waits for your answer to 1 knock; answer before <time>. Open with: wink
// board", in the words run.ended and every view use (S4, rulings after the rehearsal).
//
//   notice(ctx, { name, says, knocks, queue, lapse, env }) -> Promise<boolean>
//     name the idea's name; says the run's waiting words (waitsWords in view.mjs); knocks the
//     run's unanswered knock.raised lines; queue as readQueue
//     answers it; lapse how long a knock waits, in milliseconds (lapseMs in
//     pack/gate/lib/act.mjs). Answers whether a notice was raised.
//
// The sentence carries the idea's name and a time, nothing else: no knock's words, no act, no
// model's text. The script given to osascript is fixed; the sentence reaches it only as an
// argument (`item 1 of argv`), so nothing typed into an idea's name can become script, and the
// program is started from a list of arguments, never through a shell. The name loses its control
// and format characters (a new line, a direction override) and is cut to NAME_MAX characters.
// A notice that cannot be shown is one line on stderr; it never fails the run, and waits at most
// WAIT_MS for the program.

//
// Stage 6 (§6) adds two calls for pack/attend/, which may import this file and no other of
// pack/run/:
//   showNotice(text, env) -> Promise<boolean>
//     one notice of attend's own sentence, through the same program and the same fixed script,
//     the sentence made one plain line and cut to TEXT_MAX characters.
//   stopForPremise(ctx, { idea, claim, lines }) -> run ID | null
//     the person closed a claim a decision in `idea` rests on, and a run on it is live: its stop
//     file, stop/<run id> in the state directory, names the premise, and the owning runner ends
//     the run within a second, by: premise. Null when no run on the idea is live.
//   stopFile(state, runId) -> path; readStop(file) -> true | { by: 'premise', claim }

import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { dueAt } from './queue.mjs';
import { at, liveStarts } from './view.mjs';

const OSASCRIPT = '/usr/bin/osascript';
const SCRIPT = ['on run argv', 'display notification (item 1 of argv)', 'end run'];
const NAME_MAX = 60;
const TEXT_MAX = 200;
const WAIT_MS = 3_000;

// The next handover line's due time (dueAt, as the queue reads it), or Infinity when the queue
// holds none.
function nextHandover(queue, now) {
  const times = (queue?.lines ?? [])
    .filter((l) => l.idea === 'handover')
    .map((l) => dueAt(l.when, now))
    .filter((t) => t !== null);
  return Math.min(Infinity, ...times);
}

// Text as the notice shows it: one line, no control or format characters, cut short.
function plain(text, most, none) {
  const flat = String(text ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ');
  const chars = [...flat.replace(/\s+/g, ' ').trim()];
  if (!chars.length) return none;
  if (chars.length <= most) return chars.join('');
  return `${chars.slice(0, most - 1).join('').trimEnd()}…`;
}
const plainName = (name) => plain(name, NAME_MAX, 'an idea');

// Why the program showed nothing, in words.
function why(program, err) {
  if (typeof err.code === 'number') return `${program} ended with code ${err.code}`;
  if (err.code === 'ENOENT') return `${program} was not found`;
  if (err.signal) return `${program} took longer than ${WAIT_MS / 1000} seconds and was stopped`;
  return `${program} failed: ${err.code ?? err.message}`;
}

const KNOCK_WAITS = 'the knock is waiting for your answer on the board: wink board';

function show(program, sentence, after = KNOCK_WAITS) {
  const args = [...SCRIPT.flatMap((line) => ['-e', line]), sentence];
  return new Promise((resolve) => {
    execFile(program, args, { timeout: WAIT_MS, windowsHide: true }, (err) => {
      if (err) {
        const reason = why(program, err);
        process.stderr.write(`Wink could not show a notice on this screen (${reason}); ${after}\n`);
      }
      resolve(!err);
    });
  });
}

export async function notice(ctx, { name, says, knocks, queue, lapse, env }) {
  if (!Number.isFinite(lapse) || lapse <= 0) return false;
  const now = Date.now();
  const next = nextHandover(queue, now);
  const lapses = (knocks ?? [])
    .map((k) => Date.parse(k?.at) + lapse)
    .filter((t) => Number.isFinite(t) && t < next);
  if (!lapses.length) return false;
  // how the run ended and that it waits, in the words every view uses (S4, rulings)
  const sentence = `WinkOS: ${plainName(name)} ${says ?? 'needs your answer'}; answer before ` +
    `${at(Math.min(...lapses))}. Open with: wink board`;
  return show(env?.WINK_OSASCRIPT || OSASCRIPT, sentence);
}

export async function showNotice(text, env) {
  const sentence = plain(text, TEXT_MAX, null);
  if (!sentence) return false;
  return show(env?.WINK_OSASCRIPT || OSASCRIPT, sentence, 'the handover lists it');
}

export const stopFile = (state, runId) => join(state, 'stop', runId);

// What a stop file asks: a premise's stop names it; anything else is the person's `wink stop`.
export function readStop(file) {
  try {
    const asked = JSON.parse(readFileSync(file, 'utf8'));
    return asked?.by === 'premise' ? { by: 'premise', claim: String(asked.claim) } : true;
  } catch {
    return true;
  }
}

export function stopForPremise(ctx, { idea, claim, lines }) {
  const run = liveStarts(lines, ctx.state).find((l) => l.ref === idea);
  if (!run) return null;
  const file = stopFile(ctx.state, run.id);
  mkdirSync(dirname(file), { recursive: true });
  // whole by a rename: the runner, watching for the file, never reads it half written
  const next = `${file}.${process.pid}.new`;
  writeFileSync(next, `${JSON.stringify({ by: 'premise', claim })}\n`);
  renameSync(next, file);
  return run.id;
}
