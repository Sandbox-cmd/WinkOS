// Tickets (S2 §6). Before an act is held or sent, the gate appends one ticket to the day's shared
// file, claims/<yyyy-mm-dd>.jsonl in the state directory, then reads the files back and counts only
// the tickets before its own. One small append lands whole and in one order for every process, so
// of two gates racing for the last place under a limit, exactly one sees the other first, with no
// lock. Each ticket names the writer that took it, and a release ({"at","key","release":true,
// "writer"}) takes back that writer's newest ticket for the key and no other's, so of two gates
// that took a ticket for one act, the one that finds it already being sent gives back its own place
// and the other's stays. Tickets only admit acts; the log is the record.

import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { now } from './ids.mjs';

const DAY = 86_400_000;
// the local date
const dayFile = (state, d) => join(state, 'claims', `${now(d).slice(0, 10)}.jsonl`);

function append(state, fields) {
  const d = new Date();
  const raw = JSON.stringify({ at: now(d), ...fields });
  mkdirSync(join(state, 'claims'), { recursive: true });
  appendFileSync(dayFile(state, d), raw + '\n'); // one write to a file opened for appending
  return { raw, d };
}

// The tickets still standing, oldest first, from the day files of the eight days up to `at`; with
// `before`, only those written before that exact line. The board counts them this way too,
// writing nothing.
export function standing(state, at = Date.now(), before = undefined) {
  const lines = [];
  for (let i = 7; i >= 0; i--) {
    const file = dayFile(state, new Date(at - i * DAY));
    try {
      lines.push(...readFileSync(file, 'utf8').split('\n'));
    } catch {
      /* no file that day */
    }
  }
  const out = [];
  for (const line of before === undefined ? lines : lines.slice(0, lines.lastIndexOf(before))) {
    let t;
    try {
      t = JSON.parse(line);
    } catch {
      continue; // a blank line, or a part line from a crash
    }
    if (!t.release) {
      out.push(t);
    } else {
      // its own writer's ticket; a line written before tickets named their writer matches any
      let i = out.findLastIndex((x) => x.key === t.key && x.writer === t.writer);
      if (i < 0) i = out.findLastIndex((x) => x.key === t.key && (!x.writer || !t.writer));
      if (i >= 0) out.splice(i, 1);
    }
  }
  return out;
}

// Appends a ticket { key, grant, unit, amount, session, writer } and returns the tickets
// standing before it.
export function take(state, ticket) {
  const { raw, d } = append(state, ticket);
  return standing(state, d.getTime(), raw);
}

// Gives a key's place back: for an act over a limit, failed, cancelled or refused, or found held or
// being sent by another process.
// Only the writer that took the ticket gives it back, so another session's place is never taken.
export const release = (state, key, writer) => {
  append(state, { key, release: true, writer });
};
