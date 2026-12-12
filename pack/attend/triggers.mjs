// Triggers, matched in plain code (S6 §3, "Match"). Filled by S6.3.
// The forms a duty's `trigger` takes, any of which may end `urgent <minutes>`:
//   daily HH:MM            weekly <mon…sun> HH:MM
//   file <path, * allowed> said "<phrase>"
//   from <source> ["<phrase>"]
// A phrase matches case-folded, as whole words. An interest's `subject` (words, by commas) is
// matched the same way; its `sources` names where its arrivals come from, written as triggers
// write them (`file <path>`, `tool:<name>`), by commas.
// Nothing here compiles a pattern from a trigger or an arrival: a phrase is found by indexOf, a
// path by splitting at `/` and `*`; the only patterns are the fixed ones below.
//
//   parseTrigger(text) -> { kind, at?, day?, path?, phrase?, from?, urgent? }
//     kind one of daily, weekly, file, said, from; urgent in minutes or null. A text it cannot
//     read is refused with a plain sentence (Plain).
//   matches(trigger, arrival) -> boolean
//     a parsed trigger against an arrival { from, key, path?, text? }. A clock trigger matches
//     every clock arrival; the tick pairs a clock arrival with the duty its key names.
//   latestSlot(trigger, now) -> milliseconds | null
//     a clock trigger's latest slot at or before `now`, within 24 hours.
//   phraseIn(phrase, text) -> boolean
//     the phrase in the text, case-folded, as whole words.
// Also: wild(pattern, name), pathMatches(glob, path), parseSources(text), quoted(text),
// subjectIn(subject, text), safePath(path).
//
// What the code can read, said when a record is written and when it is approved (S6, rulings
// after the real host: a record the code cannot read is refused with a sentence that shows the
// right form, so the refusal teaches):
//   parseAction(text) -> { kind: 'run', idea, work } | { kind: 'act', verb, target, summary }
//     a plain refusal (Plain), with the forms, for an action it cannot read.
//   standingProblem(header) -> sentence | null
//     a duty's trigger and action, an interest's subject and sources, read as the tick reads
//     them; the sentence names what was given and shows the form it must take.

import { Plain } from '../gate/lib/paths.mjs';
import { DAY } from './read.mjs';

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const SOURCE = /^(file|said|clock|tool:[a-z][a-z0-9-]*)$/;
const URGENT = /\s+urgent\s+([1-9]\d{0,4})$/;
const WORD = /[\p{L}\p{N}_]/u;
const CONTROL = /[\p{Cc}\p{Cf}]/u;
const TOKEN = /^[A-Za-z0-9][\w.-]*$/;
const TARGET = /^[a-z][a-z0-9-]*:\S+$/;
// an interest's subject word or phrase is matched whole; past this many words it matches nearly
// nothing
const MOST_WORDS = 4;

// The words between the first pair of double quotes, or null.
export function quoted(text) {
  const s = String(text ?? '');
  const a = s.indexOf('"');
  const b = a < 0 ? -1 : s.indexOf('"', a + 1);
  return b > a + 1 ? s.slice(a + 1, b) : null;
}

// A path inside the Wink folder: relative, forward slashes, no `..`, no empty part.
export function safePath(path) {
  const parts = String(path ?? '').split('/');
  return path !== '' &&
    !CONTROL.test(path) &&
    !path.includes('\\') &&
    parts.every((p) => p !== '' && p !== '.' && p !== '..');
}

// A phrase alone in its text: in double quotes, with at least one word in it.
function phraseOnly(text) {
  const p = quoted(text);
  const whole = p !== null && text.trim() === `"${p}"`;
  return whole && WORD.test(p) && !CONTROL.test(p) ? p : null;
}

function readForm(text) {
  const [word, ...more] = text.split(/\s+/);
  const tail = text.slice(word.length).trim();
  if (word === 'daily' && HHMM.test(tail)) return { kind: 'daily', at: tail };
  if (word === 'weekly' && more.length === 2 && DAYS.includes(more[0]) && HHMM.test(more[1])) {
    return { kind: 'weekly', day: more[0], at: more[1] };
  }
  if (word === 'file' && safePath(tail) && !/\s/.test(tail)) return { kind: 'file', path: tail };
  if (word === 'said' && phraseOnly(tail)) return { kind: 'said', phrase: phraseOnly(tail) };
  if (word !== 'from' || !SOURCE.test(more[0] ?? '')) return null;
  const rest = tail.slice(more[0].length).trim();
  if (!rest) return { kind: 'from', from: more[0], phrase: null };
  return phraseOnly(rest) ? { kind: 'from', from: more[0], phrase: phraseOnly(rest) } : null;
}

// The forms, each with an example a model can copy.
const TRIGGER_FORMS = 'Write it in one of these forms, with nothing else: daily 07:00; weekly ' +
  'mon 07:00; file projects/main/drop/*.txt; said "check the shop"; from tool:store "refund" ' +
  '(the phrase may be left out). Times are 24-hour on this Mac\'s clock, with no zone; any ' +
  'form may end urgent 30, in minutes.';
const ACTION_FORMS = 'Write run <ID> "<work>", where <ID> is one idea\'s or open errand\'s ID ' +
  'and nothing else stands before the quotes, such as run 01M9H1N1BMWQJEP8WGPFQPN1Q6 "Check ' +
  'stock and prices against cost"; or act <verb> <target> "<summary>", with the target in its ' +
  'tool\'s form as wink_status lists it.';
const SOURCE_FORMS = 'Name each place by commas, as file <path inside the Wink folder, * ' +
  'allowed>, such as file projects/main/drop/*.txt, or as tool:<name>, such as tool:store.';

export function parseTrigger(text) {
  let rest = String(text ?? '').trim();
  const u = URGENT.exec(rest);
  if (u) rest = rest.slice(0, u.index);
  const form = readForm(rest);
  if (!form) throw new Plain(`Wink cannot read the trigger "${text}". ${TRIGGER_FORMS}`);
  return { ...form, urgent: u ? Number(u[1]) : null };
}

export function parseAction(text) {
  const s = String(text ?? '').trim();
  const a = s.indexOf('"');
  const z = s.lastIndexOf('"');
  const words = (a < 0 ? s : s.slice(0, a)).trim().split(/\s+/);
  const said = z > a ? s.slice(a + 1, z).trim() : '';
  const clean = said && s.slice(z + 1).trim() === '' && !CONTROL.test(said);
  if (clean && words[0] === 'run' && words.length === 2 && TOKEN.test(words[1]) &&
      !said.includes('|')) {
    return { kind: 'run', idea: words[1], work: said };
  }
  if (clean && words[0] === 'act' && words.length === 3 && TOKEN.test(words[1]) &&
      TARGET.test(words[2])) {
    return { kind: 'act', verb: words[1], target: words[2], summary: said };
  }
  throw new Plain(`Wink cannot read the action "${text}". ${ACTION_FORMS}`);
}

// Why a text cannot be read by `read`, or null.
const problem = (read, text) => {
  try {
    read(text);
    return null;
  } catch (err) {
    if (err instanceof Plain) return err.message;
    throw err;
  }
};

// Each subject word or phrase, by commas, short enough to be found whole.
function subjectProblem(subject) {
  const items = String(subject ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!items.length) return 'An interest needs subject words, by commas, such as tins, restock.';
  const long = items.find((s) => s.split(/\s+/).length > MOST_WORDS);
  if (!long) return null;
  return `Each subject word or phrase is found only whole, so "${long}" would match only text ` +
    'holding all its words in that order. Give a few short words or phrases by commas, such as ' +
    'tins, restock, back in stock.';
}

// Every place an interest's sources name, each in a form parseSources reads.
function sourcesProblem(sources) {
  const items = String(sources ?? '').split(',').map((s) => s.trim());
  const readable = items.every((s) => parseSources(s).length === 1);
  return readable ? null : `Wink cannot read the sources "${sources}". ${SOURCE_FORMS}`;
}

// Every unreadable field's sentence, one after another, so one refusal names them all (S6 RESULT,
// fault E).
export function standingProblem(h) {
  let found = [];
  if (h?.type === 'duty') {
    found = [problem(parseTrigger, h.trigger), problem(parseAction, h.action)];
  }
  if (h?.type === 'interest') found = [subjectProblem(h.subject), sourcesProblem(h.sources)];
  return found.filter(Boolean).join(' ') || null;
}

const fold = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ');

export function phraseIn(phrase, text) {
  const p = fold(phrase).trim();
  const t = fold(text);
  if (!p) return false;
  for (let i = t.indexOf(p); i >= 0; i = t.indexOf(p, i + 1)) {
    const before = i > 0 ? t[i - 1] : '';
    const after = t[i + p.length] ?? '';
    if (!WORD.test(before) && !WORD.test(after)) return true;
  }
  return false;
}

// Any one of an interest's subject words, by commas.
export const subjectIn = (subject, text) => String(subject ?? '').split(',')
  .map((s) => s.trim())
  .some((s) => s && phraseIn(s, text));

// `*` stands for any run of characters within one part of a path.
export function wild(pattern, name) {
  const parts = pattern.split('*');
  if (parts.length === 1) return pattern === name;
  const first = parts[0];
  const last = parts[parts.length - 1];
  const end = name.length - last.length;
  if (end < first.length || !name.startsWith(first) || !name.endsWith(last)) return false;
  let at = first.length;
  for (const mid of parts.slice(1, -1)) {
    const i = name.indexOf(mid, at);
    if (i < 0 || i + mid.length > end) return false;
    at = i + mid.length;
  }
  return true;
}

export function pathMatches(glob, path) {
  const g = glob.split('/');
  const p = String(path ?? '').split('/');
  return g.length === p.length && g.every((part, i) => wild(part, p[i]));
}

export function matches(trigger, arrival) {
  const a = arrival ?? {};
  if (trigger.kind === 'daily' || trigger.kind === 'weekly') return a.from === 'clock';
  if (trigger.kind === 'file') return a.from === 'file' && pathMatches(trigger.path, a.path);
  if (trigger.kind === 'said') return a.from === 'said' && phraseIn(trigger.phrase, a.text);
  if (trigger.kind !== 'from' || a.from !== trigger.from) return false;
  return !trigger.phrase || phraseIn(trigger.phrase, a.text);
}

// An interest's sources, by commas: `file <path>`, `tool:<name>` (or `from tool:<name>`), said.
export function parseSources(text) {
  return String(text ?? '').split(',').map((s) => s.trim()).flatMap((s) => {
    const path = s.startsWith('file ') ? s.slice(5).trim() : null;
    if (path !== null) return safePath(path) && !/\s/.test(path) ? [{ kind: 'file', path }] : [];
    const from = s.startsWith('from ') ? s.slice(5).trim() : s;
    return SOURCE.test(from) && from !== 'clock' ? [{ kind: 'from', from, phrase: null }] : [];
  });
}

export function latestSlot(trigger, now) {
  if (trigger?.kind !== 'daily' && trigger?.kind !== 'weekly') return null;
  const [h, m] = trigger.at.split(':').map(Number);
  const d = new Date(now);
  d.setHours(h, m, 0, 0);
  if (trigger.kind === 'weekly') {
    d.setDate(d.getDate() - ((d.getDay() - DAYS.indexOf(trigger.day) + 7) % 7));
  }
  if (d.getTime() > now) d.setDate(d.getDate() - (trigger.kind === 'daily' ? 1 : 7));
  return now - d.getTime() < DAY ? d.getTime() : null;
}
