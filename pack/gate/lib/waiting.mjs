// What waits for the person, read in one place (found on the walk of the owner's first sitting, 11
// December 2026: the handover left out a waiting duty and a decision, and the board listed a duty
// under "Files changed outside the board" while it said nothing waited). The status answer gives
// it as `waiting_for_you`, which the handover skill reads first; the board's "Waiting for your
// answer" shows the same things, so "Nothing is waiting" is said only when this is empty. Each item
// is { kind, what, ... }, `what` one plain sentence a handover can copy:
//   knock           an act held as a draft until the person's yes or no (S2 §7)
//   duty, interest  standing work, which does nothing until approved on the board (S6 §2)
//   packs           the packs Wink proposed for an idea, until the person chooses (S7)
//   decision        a decision Wink objected to, or that rests on something nobody checked, until
//                   the person's next line (the owner's answer 16, pack/work/waiting.mjs)
//   outside         a record written after outside content, until the person reads it (S2 §9)

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseRecord } from './folder.mjs';
import { unclearedTainted } from './log.mjs';
import { lapseMs, onRecord } from './act.mjs';
import { standingFiles } from './attend.mjs';
import { chosenPacks, proposedPacks } from './packs.mjs';
import { ideasStatus } from '../../work/ideas.mjs';
import { waitingDecisions } from '../../work/waiting.mjs';

// The first line of a draft's body: the request the knock asked, or null.
function requestOf(dir, file) {
  try {
    const { body } = parseRecord(readFileSync(join(dir, file), 'utf8'), file);
    return body.split('\n').find((l) => l.trim()) ?? null;
  } catch {
    return null;
  }
}

// Knocks raised on a draft, on record, unanswered and not lapsed, as the board reads them.
function knocksWaiting(dir, state, lines) {
  const vouched = onRecord(dir, state, lines);
  const lapse = lapseMs(dir, state);
  const answered = new Set(vouched.filter((l) => l.kind === 'knock.answered').map((l) => l.ref));
  const drafts = new Map(vouched.filter((l) => l.kind === 'draft').map((l) => [l.id, l.body]));
  return vouched
    .filter((l) => l.kind === 'knock.raised' && drafts.has(l.ref) && !answered.has(l.id))
    .filter((l) => Date.now() - Date.parse(l.at) <= lapse)
    .map((l) => {
      const d = drafts.get(l.ref);
      const asked = requestOf(dir, d.file) ?? `Wink asks to ${d.verb} to ${d.target}.`;
      return {
        kind: 'knock',
        knock: l.id,
        since: l.at,
        lapses_at: new Date(Date.parse(l.at) + lapse).toISOString(),
        what: `${asked} A yes on the board sends it once; a no stops it.`,
      };
    });
}

const times = (n) => (String(n) === '1' ? 'once' : `${n} times`);
const STANDING_SAYS = {
  duty: (h) => `A duty Wink proposed (${h.trigger}: ${h.action}). It does nothing until ` +
    'approved on the board; approved, it acts each time its trigger fires, at most ' +
    `${times(h.limit_count)} a ${h.limit_period}, until ${String(h.expires).slice(0, 10)}.`,
  interest: (h) => `An interest Wink proposed (${h.subject}, from ${h.sources}). It does ` +
    'nothing until approved on the board; approved, Wink notices what arrives about it until ' +
    `${String(h.expires).slice(0, 10)}.`,
};
const ARTICLE = { duty: 'A duty', interest: 'An interest' };

// Duties and interests that wait for the person's approval: new, or changed since it.
function standingWaiting(dir, state, lines) {
  return standingFiles(dir, state, lines).filter((f) => !f.approved && !f.ended).map((f) => {
    let what = `${ARTICLE[f.kind]} at ${f.path}, which does nothing until approved on the board.`;
    if (f.header && !f.edited) what = STANDING_SAYS[f.kind](f.header);
    if (f.edited) {
      what = `${ARTICLE[f.kind]} at ${f.path}, changed since you approved it, so it does ` +
        'nothing until you approve it again on the board.';
    }
    return { kind: f.kind, path: f.path, sha256: f.sha256, what };
  });
}

// The packs Wink proposed for an idea that the person has not chosen.
function packsWaiting(dir, state, lines, ideas) {
  return ideas.flatMap((i) => {
    const proposed = proposedPacks(dir, lines, i.id);
    const chosen = chosenPacks(dir, state, i.id);
    if (!proposed || proposed.join() === chosen.join()) return [];
    return [{
      kind: 'packs',
      idea: i.id,
      packs: proposed,
      what: `Wink proposed the packs ${proposed.join(', ')} for ${i.name}. Nothing changes ` +
        'until they are chosen on the board\'s packs page; chosen there, Wink offers those ' +
        'packs\' ways of working to this idea.',
    }];
  });
}

// Records written after the session read outside content, which Wink does not build on until the
// person reads them.
const outsideWaiting = (lines) => [...unclearedTainted(lines)].map((path) => ({
  kind: 'outside',
  path,
  what: `${path} was written in a session that read outside content, so Wink does not build on ` +
    'it until it is read and cleared on the board ("I have read it").',
}));

export function waitingForYou(dir, state, lines) {
  const ideas = ideasStatus(dir);
  return [
    ...knocksWaiting(dir, state, lines),
    ...waitingDecisions(dir, lines, ideas),
    ...standingWaiting(dir, state, lines),
    ...packsWaiting(dir, state, lines, ideas),
    ...outsideWaiting(lines),
  ];
}
