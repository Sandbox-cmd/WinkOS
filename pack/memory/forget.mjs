// What a delete removes and lists (S3 §5): the person's act on the board, asked twice. This module
// only works out the list; the gate's ctx.forget logs record.deleted and removes. Piece S3.8 fills
// it.
//
// Exports (fixed here; a later piece replaces the bodies, never the names or arguments):
//   deletePlan(id, folder, lines)
//       -> { ref, blobs, files, kept, flagged, mentions }
//          ref: the record's ID. blobs: hashes of its kept versions and of the reasons of closes
//          about it or an assumption inside it. files: paths from the folder: the record's file,
//          its words under log/said/, and copies made from it (a spark from a deleted said
//          line). kept: blobs another standing record names, which stay, and the page says so.
//          flagged: decisions resting on it, flagged "deleted on <date>", each with its words.
//          mentions: pages that mention it, listed, never edited.
//       The board shows the plan, asks twice, then hands { ref, blobs, files } to ctx.forget, and
//       index/ is rebuilt. A delete does not reach the bench's snapshots.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Plain } from '../gate/lib/paths.mjs';
import { claimWords } from './claims.mjs';
import { flagsOf } from './walk.mjs';

const HASHES = /\b[0-9a-f]{64}\b/g;
const named = (l) => JSON.stringify(l.body ?? {}).match(HASHES) ?? [];
// the bench's, which a delete never reaches (ruling 12)
const BENCH = new Set(['work', 'snapshots', 'proposals']);

// Every page in the person's records: Markdown under projects/, handovers/ and you/, the bench's
// apart.
const pages = (folder, dir) => {
  if (!existsSync(join(folder, dir))) return [];
  return readdirSync(join(folder, dir), { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) return BENCH.has(e.name) ? [] : pages(folder, `${dir}/${e.name}`);
    if (e.isFile() && e.name.endsWith('.md')) return [`${dir}/${e.name}`];
    return [];
  });
};

export function deletePlan(id, folder, lines) {
  const said = lines.find((l) => l.kind === 'said' && l.id === id);
  if (!said && !lines.some((l) => l.kind === 'record.written' && l.ref === id)) {
    throw new Plain(`There is no record ${id} to delete; a delete takes a record in this folder ` +
      'or a line of the person\'s words, by its ID. An assumption goes with its decision.');
  }
  if (lines.some((l) => l.kind === 'record.deleted' && l.ref === id)) {
    throw new Plain(`${id} was already deleted.`);
  }
  // What goes with it: copies of its words (a spark or a stated preference copied from a said
  // line), the assumptions written inside a decision, and every close about any of them, closes
  // of those closes included, so no reason given about it stays (ruling of 10 December 2026).
  const gone = new Set([id]);
  const records = new Set([id]);
  for (const l of lines) {
    if (l.kind === 'record.written' && l.ref === id) {
      for (const p of [l.body?.premises ?? []].flat().filter((x) => x?.id)) {
        gone.add(p.id);
        records.add(p.id);
      }
    }
    if (
      l.kind === 'record.written' &&
      ['spark', 'preference'].includes(l.body?.type) &&
      gone.has(l.body?.said)
    ) {
      gone.add(l.ref);
      records.add(l.ref);
    }
    if (l.kind === 'claim.closed' && gone.has(l.ref)) gone.add(l.id);
  }
  const about = lines.filter((l) => gone.has(l.ref) || gone.has(l.id));
  const files = [...new Set([
    said?.body?.file,
    ...about.filter((l) => l.kind === 'record.written').map((l) => l.body?.path),
  ].filter(Boolean))];
  // A blob another standing line names stays: one not about what goes, nor about a record deleted
  // before.
  const before = new Set(lines.filter((l) => l.kind === 'record.deleted').map((l) => l.ref));
  const elsewhere = new Set(lines
    .filter((l) => (
      l.kind !== 'record.deleted' && !gone.has(l.ref) && !gone.has(l.id) && !before.has(l.ref)
    ))
    .flatMap(named));
  const there = [...new Set(about.flatMap(named))]
    .filter((h) => existsSync(join(folder, 'log', 'blobs', h)));
  const plan = {
    id: '~planned',
    kind: 'record.deleted',
    source: 'user',
    ref: id,
    at: new Date().toISOString(),
    body: {},
  };
  return {
    ref: id,
    blobs: there.filter((h) => !elsewhere.has(h)),
    files,
    kept: there.filter((h) => elsewhere.has(h)),
    flagged: flagsOf([...lines, plan], folder)
      .filter((f) => f.event === plan.id)
      .map(({ event, ...f }) => ({ ...f, words: claimWords(folder, lines)(f.decision).words })),
    mentions: ['projects', 'handovers', 'you']
      .flatMap((d) => pages(folder, d))
      .filter((p) => !files.includes(p) && [...records].some((r) => (
        readFileSync(join(folder, p), 'utf8').includes(r)
      ))),
  };
}
