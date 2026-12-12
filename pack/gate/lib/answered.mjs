// The knocks a person answered, for the next run on an idea (S4, rulings after the rehearsal): the
// status answer for an idea carries each knock raised in a run on that idea and answered since
// its last run ended, with the answer and, for a yes, what became of the act. Read from the log
// alone; it decides nothing. The assembler places it in wink_status's answer.

import { isFrozen } from './anchor.mjs';
import { keyHistory } from './decide.mjs';
import { onRecord } from './act.mjs';
import { runStarts } from './runlines.mjs';

const UNKNOWN = 'sent, but whether it arrived is not known yet';
const BECAME = {
  confirmed: (h) => `sent; its receipt is ${h.receipt}`,
  held: (h) => `held in the outbox until ${h.last.body.until}, when it goes unless the person ` +
    'cancels it',
  dispatched: () => UNKNOWN,
  unknown: () => UNKNOWN,
  failed: () => 'sending it failed, and nothing arrived',
  cancelled: () => 'cancelled before it went',
};

// What became of the act a knock asked for, in words. A no is refused if asked again; a knock that
// lapsed is a no for that knock only, and the same act asked again is a new knock (S2 §19).
const NOT_YES = {
  no: 'it never went: the person said no, so asking for it again is refused',
  lapsed: 'it never went: the knock lapsed unanswered, which counts as a no; asked for again, ' +
    'it is a new knock',
};
function became(lines, key, answer, frozen) {
  if (answer !== 'yes') return NOT_YES[answer] ?? NOT_YES.no;
  const h = keyHistory(lines, key);
  const said = BECAME[h.state]?.(h);
  if (said) return said;
  return frozen ? 'not sent, because outward acts are frozen' : 'not sent yet';
}

// answeredFor(dir, state, lines, idea) -> [{ knock, answer, at, act, draft, became }]
export function answeredFor(dir, state, lines, idea) {
  const runs = runStarts(dir, state, lines).filter((l) => l.ref === idea);
  const ids = new Set(runs.map((l) => l.id));
  const ends = lines.filter((l) => l.kind === 'run.ended' && ids.has(l.ref));
  if (!ends.length) return [];
  const since = Math.max(...ends.map((l) => Date.parse(l.at)));
  const sessions = new Set(runs.map((l) => l.body.session));
  // the run's seat names its session on its own lines; the runner's two lines are not the seat's
  const writers = new Set(lines
    .filter((l) => !l.kind.startsWith('run.') && sessions.has(l.body?.session))
    .map((l) => l.writer));
  const drafts = new Map(lines
    .filter((l) => l.kind === 'draft' && writers.has(l.writer))
    .map((l) => [l.id, l.body]));
  const raised = new Map(lines
    .filter((l) => l.kind === 'knock.raised' && drafts.has(l.ref))
    .map((l) => [l.id, drafts.get(l.ref)]));
  const frozen = isFrozen(state);
  // only answers the heads vouch for, as a yes is believed (S2 §7)
  return onRecord(dir, state, lines)
    .filter((l) => l.kind === 'knock.answered' && raised.has(l.ref))
    .filter((l) => Date.parse(l.at) >= since)
    .map((l) => {
      const d = raised.get(l.ref);
      return {
        knock: l.ref,
        answer: l.body.answer,
        at: l.at,
        act: `${d.verb} to ${d.target}`,
        draft: d.file,
        became: became(lines, d.key, l.body.answer, frozen),
      };
    });
}
