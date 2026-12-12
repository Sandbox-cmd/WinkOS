// queue.mjs: queue.md at the top of the Wink folder (S4 §7, §8), the one file pack/run/ writes in
// the folder. One line per piece of work, `when | idea | work`; blank and # lines skipped; a line
// that does not read never runs. A missing file is an empty queue.
//
//   readQueue(folder) -> { bytes, lines, unread }
//     bytes the file as read (null when missing); lines [{ n, text, sha256, when, idea, name,
//     work }], idea the idea's ID or 'handover', sha256 of the line's text without its newline;
//     unread [{ n, text, why }].
//   dueLines(queue, lines, now) -> { due, missed }
//     due the lines to start now, the earlier in the file first, with the catch-up after a gap;
//     missed those due longer than 24 hours ago; `lines` is the log, for the run.started lines
//     that carry a line's hash.
//   dueAt(when, now) -> ms | null
//     when a line next falls due: a daily line at its next slot, a dated one at its time (at once
//     if missed within the past 24 hours, never if longer ago), `next` at once.
//   whenReads(when) -> boolean
//   named(ideas, given) -> { id, name } | null
//   appendLine(folder, { when, idea, work }) -> the line's text
//     what `wink run … --when` adds, keeping every earlier byte.
//   dropLine(folder, bytes, line) -> boolean
//     removes a started one-off line by a new file and a rename, only if the file still holds
//     `bytes`.
//   queueView(folder, lines, now) -> { next, unread, missed }
//     what `wink runs` shows of the queue.

//
// Stage 6 (§3, §4): `tonight` is a `when` too, due at the first free slot inside the night window
// (night_window), and only while fewer than night_runs runs of tonight's lines have started this
// night; the `idea` field also takes an open errand's ID, and an interest's ID with work: new
// work Wink queued for an interest with no idea, named `explore:<interest ID>` (rulings after the
// real host), whose words are the line's own and never the person's; a duty's `[a:<tag>]` is cut
// from the work a run is given. A line naming `new` stays unread: no line starts a new idea
// (S4 §7). dueLines and dueAt take the night as { window, runs } from the approved settings;
// without it a tonight line is never due.

import { appendFileSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sha256hex } from '../gate/lib/canonical.mjs';
import { nightStart } from '../gate/lib/decide.mjs';
import { now as timeOf } from '../gate/lib/ids.mjs';
import { errandsIn, ideasIn, interestsIn } from './view.mjs';

const DAY = 86_400_000;
const DAILY = /^daily ([01]\d|2[0-3]):([0-5]\d)$/;
const DATED = /^(\d{4})-(\d{2})-(\d{2}) ([01]\d|2[0-3]):([0-5]\d)$/;
// the tag a duty's line ends with (S6 §3)
const TAG = /\s*\[a:[0-9a-f]{12}\]$/;
const fileOf = (folder) => join(folder, 'queue.md');

// A dated line's time, local, or null when it is no real date (2026-02-30 does not read).
function datedAt(when) {
  const m = DATED.exec(when);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const at = new Date(y, mo - 1, d, h, mi);
  return at.getMonth() === mo - 1 && at.getDate() === d ? at.getTime() : null;
}

// Today's slot of a daily line, local time.
function todayAt(when, now) {
  const [, h, mi] = DAILY.exec(when).map(Number);
  const at = new Date(now);
  at.setHours(h, mi, 0, 0);
  return at.getTime();
}

export const whenReads = (when) => ['next', 'tonight'].includes(when) ||
  DAILY.test(when) ||
  datedAt(when) !== null;

// The night a time falls in, as the start of its window, as a time the log writes; null outside.
export function nightOf(window, now) {
  const start = nightStart(window, now);
  return start === null ? null : timeOf(new Date(start));
}

// When a tonight line next falls due: now inside the window, else when the window next opens.
function tonightAt(window, now) {
  if (nightStart(window, now) !== null) return now;
  const m = /^(\d\d):(\d\d)-/.exec(String(window ?? ''));
  if (!m) return null;
  const at = new Date(now);
  at.setHours(Number(m[1]), Number(m[2]), 0, 0);
  return at.getTime() > now ? at.getTime() : at.getTime() + DAY;
}

export function dueAt(when, now, night = {}) {
  if (when === 'next') return now;
  if (when === 'tonight') return tonightAt(night.window, now);
  if (DAILY.test(when)) {
    const at = todayAt(when, now);
    return at < now ? at + DAY : at;
  }
  const at = datedAt(when);
  return at === null || at < now - DAY ? null : Math.max(at, now);
}

// The idea a line names: handover, or an idea's ID or its name (case ignored) matching only one;
// `wink run` reads its <idea> the same way.
export function named(ideas, given, errands = []) {
  if (given === 'handover') return { id: 'handover', name: 'a handover' };
  const byName = ideas.filter((i) => i.name.toLowerCase() === given.toLowerCase());
  const byId = ideas.find((i) => i.id === given.toUpperCase());
  // an open errand by its ID, or an interest's explore by explore:<its ID> (S6 §3, rulings)
  const asked = given.startsWith('explore:') ? `explore:${given.slice(8).toUpperCase()}`
    : given.toUpperCase();
  const errand = errands.find((e) => e.id === asked);
  return byId ?? errand ?? (byName.length === 1 ? byName[0] : null);
}

export function readQueue(folder) {
  let bytes;
  try {
    bytes = readFileSync(fileOf(folder));
  } catch (err) {
    if (err.code === 'ENOENT') return { bytes: null, lines: [], unread: [] };
    throw err;
  }
  const ideas = ideasIn(folder);
  const errands = [...errandsIn(folder), ...interestsIn(folder)];
  const lines = [], unread = [];
  bytes.toString('utf8').split('\n').forEach((raw, i) => {
    const text = raw.replace(/\r$/, '');
    if (!text.trim() || text.trim().startsWith('#')) return;
    const [when, idea = ''] = text.split('|').map((s) => s.trim());
    // a duty's tag stays in the file, for firing once, and never reaches a run's words (rulings)
    const work = text.split('|').slice(2).join('|').trim().replace(TAG, '');
    const found = named(ideas, idea, errands);
    let why = null;
    if (!whenReads(when)) why = 'its time does not read';
    else if (!found) why = 'it names no one idea of this folder';
    else if (found.id === 'handover' && work) why = 'a handover takes no work';
    else if (found.fresh && !work) why = 'new work needs its words';
    const n = i + 1;
    if (why) unread.push({ n, text, why });
    else lines.push({ n, text, sha256: sha256hex(text), when, idea: found.id, name: found.name,
      work, ...(found.errand ? { errand: true } : {}), ...(found.fresh ? { fresh: true } : {}) });
  });
  return { bytes, lines, unread };
}

// Whether tonight's lines may start a run now: inside the window, under night_runs runs of
// tonight's lines started this night (each run.started of one carries its night).
function nightFree(lines, night, now) {
  const at = nightOf(night.window, now);
  if (!at) return false;
  const started = lines.filter((l) => l.kind === 'run.started' && l.body?.night === at).length;
  return started < (Number(night.runs) || 0);
}

export function dueLines(queue, lines, now, night = {}) {
  // the newest start of the past 24 hours that carries each line's hash (S4 §7)
  const started = new Map();
  for (const l of lines) {
    const at = Date.parse(l.at);
    const sha = l.kind === 'run.started' ? l.body?.queue_line_sha256 : null;
    if (sha && now - at < DAY) started.set(sha, Math.max(at, started.get(sha) ?? 0));
  }
  const due = [], missed = [];
  for (const l of queue.lines) {
    const last = started.get(l.sha256) ?? null;
    if (DAILY.test(l.when)) {
      // once for its latest slot, which always lies within the past 24 hours (S4 §8)
      const today = todayAt(l.when, now);
      const slot = today <= now ? today : today - DAY;
      if (last === null || last < slot) due.push(l);
      continue;
    }
    if (l.when === 'tonight') {
      // once a night: a line of the same words started last night may run again tonight
      const since = Date.parse(nightOf(night.window, now) ?? '');
      if (!(last >= since) && nightFree(lines, night, now)) due.push(l);
      continue;
    }
    const at = l.when === 'next' ? now : datedAt(l.when);
    if (at > now) continue;
    if (now - at > DAY) missed.push(l);
    else if (last === null) due.push(l);
  }
  return { due, missed };
}

export function appendLine(folder, { when, idea, work }) {
  const text = [when, idea, work].filter(Boolean).join(' | ');
  let before = '';
  try {
    before = readFileSync(fileOf(folder), 'utf8');
  } catch {
    before = '';
  }
  // a hand-written last line without its newline keeps its own line
  const lead = before && !before.endsWith('\n') ? '\n' : '';
  appendFileSync(fileOf(folder), `${lead}${text}\n`);
  return text;
}

export function dropLine(folder, bytes, line) {
  const file = fileOf(folder);
  let now;
  try {
    now = readFileSync(file);
  } catch {
    return false;
  }
  if (!bytes || !now.equals(bytes)) return false;
  const rows = now.toString('utf8').split('\n');
  if (rows[line.n - 1]?.replace(/\r$/, '') !== line.text) return false;
  rows.splice(line.n - 1, 1);
  const next = `${file}.${process.pid}.new`;
  writeFileSync(next, rows.join('\n'));
  renameSync(next, file);
  return true;
}

export function queueView(folder, lines, now) {
  const queue = readQueue(folder);
  const { missed } = dueLines(queue, lines, now);
  const late = new Set(missed.map((l) => l.n));
  const next = queue.lines.filter((l) => !late.has(l.n)).slice(0, 5).map((l) => {
    const at = dueAt(l.when, now);
    const due = at === null ? null : new Date(at).toISOString();
    return { n: l.n, when: l.when, name: l.name, work: l.work, due_at: due };
  });
  return { next, unread: queue.unread, missed: missed.map(({ n, text }) => ({ n, text })) };
}
