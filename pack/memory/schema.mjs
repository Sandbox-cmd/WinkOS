// Kinds of thing (S3 §9): the rows of the person's root schema.md, read through stage 2's one table
// parser (readTable, in pack/gate/lib/classify.mjs). No code decision rests on a kind. Piece S3.6
// fills it.
//
// Exports (fixed here; a later piece replaces the bodies, never the names or arguments):
//   kindsOfThing(folder, { approved })
//       approved: whether schema.md's bytes are the ones the person accepted, handed over by the
//       gate.
//       -> [{ kind, rule, state ('accepted' | 'pending' | 'retired'), replaced_by }]; while the
//          file is not accepted, a row the model added reads as pending, waiting on the person.
//       Each kind of thing a loaded pack adds (S7 §4) follows, accepted, marked with its pack's
//       name, unless the person's own schema already names it.
//   handPackKinds(fn)
//       The gate hands over the loaded packs' kinds: fn(folder) -> [{ kind, rule, pack }]. This
//       module never reads which packs are loaded; that rests on the pins, which are policy.
// Kinds of action (pack/kit/schema.md) are the gate's to read, not this module's.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readTable } from '../gate/lib/classify.mjs';
import { readAll } from '../gate/lib/log.mjs';

// The ten kinds a new folder starts with, as the kit ships them (wink init writes this body).
const SEED = new URL('../kit/templates/schema.md', import.meta.url);
const STATES = ['accepted', 'pending', 'retired'];
const rowsOf = (text) => readTable(text).rows.filter((r) => r.kind);
const same = (a, b) => ['kind', 'rule', 'state', 'replaced_by'].every((k) => (
  (a[k] ?? '') === (b[k] ?? '')
));

// The rows of the version the person last accepted: the bytes kept when he approved schema.md on
// the board, else the ten a new folder starts with.
function acceptedRows(folder) {
  const ok = readAll(folder).findLast((l) => (
    l.kind === 'policy.approved' && l.body?.path === 'schema.md'
  ));
  const kept = ok && join(folder, 'log', 'blobs', String(ok.body.file_sha256));
  return rowsOf(readFileSync(kept && existsSync(kept) ? kept : SEED, 'utf8'));
}

let handed = () => [];
export const handPackKinds = (fn) => {
  handed = fn;
};

// The loaded packs' kinds, as the gate handed them, after the person's own.
function packRows(folder, own) {
  let rows = [];
  try {
    rows = handed(folder);
  } catch {
    rows = [];
  }
  return rows
    .filter((r) => r.kind && !own.some((o) => o.kind === r.kind))
    .map((r) => ({
      kind: r.kind,
      rule: `${r.rule ?? ''} (from the pack ${r.pack})`,
      state: 'accepted',
      replaced_by: null,
      pack: r.pack,
    }));
}

export const kindsOfThing = (folder, { approved } = {}) => {
  const file = join(folder, 'schema.md');
  if (!existsSync(file)) return [];
  const base = approved ? [] : acceptedRows(folder);
  const own = rowsOf(readFileSync(file, 'utf8')).map((r) => {
    // Accepted as a whole file, a pending row is accepted with it; else only a row as he accepted
    // it stands.
    let state;
    if (approved || base.some((b) => same(b, r))) {
      state = r.state === 'pending' ? 'accepted' : r.state;
    } else state = 'pending';
    if (!STATES.includes(state)) state = 'pending';
    return { kind: r.kind, rule: r.rule ?? '', state, replaced_by: r.replaced_by || null };
  });
  return [...own, ...packRows(folder, own)];
};
