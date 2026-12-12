// pack/share/hands.mjs: the By hand lists (S7 §5, §10): each pack's hand-step IDs, and the
// "Needs you:" lines of a state page that cite one. Built by S7.7.
//
// Exports (fixed here; a later piece replaces the bodies, never the names or arguments):
//   handSteps(packMd) -> [{ id, text }]
//       The By hand list of one PACK.md's text, each step's ID and its words, in order.
//   citations(statePage, steps) -> [{ line, id, known }]
//       Each "Needs you:" line of a state page, the ID it begins with (null for none) and whether
//       the pack's list holds it.
//
// A hand step is work the person does with his hands, or in an account Wink has no tool for, up
// to the point where a grant or a knock decides. A "Needs you:" line that asks for one begins
// with its ID, `Needs you: [hw-wire] wire the panel`; one that asks only for a decision carries
// none, and is listed for the person to class.

import { parseRecord } from '../gate/lib/folder.mjs';

const STEP = /^\s*[-*]\s*\[([a-z0-9]+(?:-[a-z0-9]+)+)\]\s*(.*)$/;
const NEEDS = /Needs you:\s*(?:\[([a-z0-9]+(?:-[a-z0-9]+)+)\])?\s*(.*)$/;

// The lines under one `## ` heading of a body, up to the next.
function under(body, heading) {
  const lines = body.split('\n');
  const at = lines.findIndex((l) => l.startsWith('## ') && l.slice(3).trim() === heading);
  if (at < 0) return [];
  const end = lines.findIndex((l, i) => i > at && l.startsWith('## '));
  return lines.slice(at + 1, end < 0 ? undefined : end);
}

export function handSteps(packMd) {
  const { body } = parseRecord(String(packMd), 'PACK.md');
  return stepsIn(under(body, 'By hand').join('\n'));
}

// The steps of a By hand part already read (S7, rulings after the real host: the status answer
// lists an idea's packs' hand steps with their IDs, from the packs the gate loaded).
export function stepsIn(byHand) {
  return String(byHand).split('\n')
    .map((l) => STEP.exec(l))
    .filter(Boolean)
    .map(([, id, text]) => ({ id, text: text.trim() }));
}

export function citations(statePage, steps) {
  const known = new Set((steps ?? []).map((s) => s.id));
  return String(statePage).split('\n')
    .map((l) => ({ l, m: NEEDS.exec(l) }))
    .filter(({ m }) => m)
    .map(({ l, m }) => ({
      line: l.trim(),
      id: m[1] ?? null,
      known: Boolean(m[1]) && known.has(m[1]),
    }));
}
