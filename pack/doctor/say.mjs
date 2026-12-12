// What `wink log` and `wink verify` print for a person (stage 0 §2), as plain lines made from what
// the gate already read and checked. Like the rest of the check-up it only reports: it reads no
// file, writes nothing and decides nothing. The gate prints the lines; `--json` output stays the
// gate's.

import { logSentences } from '../board/log-words.mjs';

/**
 * `wink log --raw`: one line per log line (its time, kind, who and stamp, what it is about, then
 * its body), as `wink log` printed it before its plain view.
 */
export function logText(dir, lines) {
  if (!lines.length) return [`The log in ${dir} is empty.`];
  const who = (l) => `${l.source}, ${l.stamp}${l.ref ? `, about ${l.ref}` : ''}`;
  return lines.map((l) => `${l.at}  ${l.kind}  ${who(l)}  ${JSON.stringify(l.body)}`);
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
  'September', 'October', 'November', 'December'];

// The day a line was written, as a heading: read from its own time, the clock where it was written.
function dayOf(at) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(at));
  if (!m) return 'A day the log does not give';
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return `${DAYS[new Date(Date.UTC(y, mo - 1, d)).getUTCDay()]} ${d} ${MONTHS[mo - 1]} ${y}`;
}

const clockOf = (at) => /T(\d{2}:\d{2}:\d{2})/.exec(String(at))?.[1] ?? '--:--:--';
const sentence = (s) => `${s[0].toUpperCase()}${s.slice(1)}.`;

const FOOTER = [
  'Who: you; Wink; Claude, the model in the app; the gate, the part of Wink every act passes',
  'through. A knock is Wink asking you before one exact act. Times are the clock where each line',
  'was written.',
  'The words you typed are kept beside the log, in log/said/; the log holds only how long they',
  'are, so they never show here.',
  'The raw record, every field of every line, is wink log --raw; wink verify checks the chain.',
];

/**
 * `wink log`: one plain sentence per log line, oldest first: the day once as a heading, then the
 * clock time and the sentence; a footer last. `ideas`: [{ id, name, path }], to name an idea.
 */
export function logPlain(dir, lines, { ideas = [] } = {}) {
  if (!lines.length) return [`The log in ${dir} is empty.`];
  const said = logSentences(lines, { ideas, ties: true });
  const out = [];
  let day = null;
  lines.forEach((l, i) => {
    if (dayOf(l.at) !== day) {
      day = dayOf(l.at);
      out.push(...(out.length ? [''] : []), day);
    }
    out.push(`  ${clockOf(l.at)}  ${sentence(said[i])}`);
  });
  return [...out, '', ...FOOTER];
}

/** `wink verify`: each fault, then each note, then one sentence for the whole log. */
export function verifyText({ clean, files, broken, notes }) {
  const count = files.reduce((n, f) => n + f.lines, 0);
  const whole = `${files.length} log files, ${count} lines: ` +
    'every chain is whole and matches its head.';
  const places = `${broken.length} place${broken.length === 1 ? '' : 's'}`;
  return [...broken, ...notes, clean ? whole : `The log is broken in ${places}.`];
}
