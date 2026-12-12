// Closing a claim (S3 §3): Wink's close through wink_record op close_claim, and the person's on the
// board, each logged claim.closed with the reason kept only as why_sha256. Piece S3.2 fills it; its
// assumption IDs and held_from belong in pack/work/ (records.mjs, seal.mjs).
//
// Exports (fixed here; a later piece replaces the bodies, never the names or arguments):
//   closeClaim(args, ctx, folder, lines, who = 'model')
//       args: claim*, as* ('ended' | 'wrong'), why* (one line), held_until, replaced_by.
//       who 'model': op close_claim, source model, stamp guessed, tainted: true from a tainted
//       session.
//       who 'user': the board's close, source user, stamp said. held_until given none is the
//       close's time.
//       -> { id, stamp, flagged }
//   closes(lines)       -> Map: a claim's ID -> the claim.closed line that stands for it (a close
//                          itself closed as wrong does not stand)
//   claimOf(lines, id)  -> { id, stamp, at } from the line that recorded the claim, or null
//   claimWords(folder, lines) -> (id) => { kind, words }: a claim's own words for a person to
//                          read, cut to about 80 characters; words null when deleted, undefined
//                          when not found. kind: said, assumption, close, or the record's type.
//   read(file), section(text, heading), day(at): a file's text or null, one `## ` section's
//                          text, a date as "10 December 2026"; shared by the map and /you.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Plain } from '../gate/lib/paths.mjs';
import { now } from '../gate/lib/ids.mjs';
import { flagsOf } from './walk.mjs';

const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/;
const given = (v) => v !== undefined && v !== null && v !== '';
export const read = (file) => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};
export const section = (text, heading) => (text ?? '')
  .split(/^## /m)
  .find((s) => s.startsWith(`${heading}\n`))
  ?.slice(heading.length + 1)
  .trim() ?? '';
export const day = (at) => new Date(at).toLocaleDateString('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});
const cut = (s) => {
  const one = s?.trim().split('\n')[0].trim();
  if (!one) return undefined;
  return [...one].length > 80 ? `${[...one].slice(0, 79).join('').trimEnd()}…` : one;
};
// A record's words: its title, a decision's choice, or its body's first line.
const title = (page) => {
  const body = page?.slice(page.indexOf('\n---\n') + 5) ?? '';
  const chosen = section(body, 'Chosen');
  const line = body.split('\n').find((l) => l.trim() && !l.startsWith('## '));
  return cut(chosen ? `Chose ${chosen}` : line?.replace(/^# /, ''));
};

// Flags and the map name a claim by its own words first, then its ID (fix of 10 December 2026):
// a typed line's words from beside the log, an assumption's sentence from its decision's
// Premises line, a close's reason, a record's title. One pass indexes the log; each claim's words
// are read once.
export function claimWords(folder, lines) {
  const byId = new Map(); // said lines and closes
  const made = new Map();
  const holder = new Map();
  const gone = new Set();
  for (const l of lines) {
    if (l.kind === 'said' || l.kind === 'claim.closed') byId.set(l.id, l);
    if (l.kind === 'record.deleted') {
      for (const x of [l.ref, ...[l.body?.files ?? []].flat()]) gone.add(x);
    }
    if (l.kind !== 'record.written') continue;
    made.set(l.ref, l);
    for (const p of [l.body?.premises ?? []].flat()) {
      if (p?.id && !holder.has(p.id)) holder.set(p.id, l);
    }
  }
  const memo = new Map();
  const at = (...p) => read(join(folder, ...p));
  const find = (id) => {
    const l = byId.get(id);
    const words = l?.kind === 'said' && !gone.has(id) ? cut(at(l.body.file)) : null;
    if (l?.kind === 'said') return { kind: 'said', words };
    if (l) return { kind: 'close', words: cut(at('log', 'blobs', l.body?.why_sha256 ?? '-')) };
    const m = made.get(id);
    if (m) {
      const deleted = gone.has(id) || gone.has(m.body.path);
      return { kind: m.body.type, words: deleted ? null : title(at(m.body.path)) };
    }
    const h = holder.get(id);
    if (!h) return { kind: 'record', words: undefined };
    if (gone.has(h.ref)) return { kind: 'assumption', words: null };
    const line = new RegExp(`^- (.*) \\(${id}\\)$`, 'm').exec(at(h.body.path) ?? '');
    return { kind: 'assumption', words: cut(line?.[1]) };
  };
  return (id) => memo.get(id) ?? memo.set(id, find(id)).get(id);
}

// A claim is anything that already has an ID (S3 §3): a said line, a close, a record wink_record
// made (an attempt, a spark, a decision, a profile record) or the board wrote for the person (a
// kept preference, a put-back), or an assumption named in a decision's premises. A host write is
// not one.
export function claimOf(lines, id) {
  for (const l of lines) {
    if (l.id === id && (l.kind === 'said' || l.kind === 'claim.closed')) {
      return { id, stamp: l.stamp, at: l.at };
    }
    if (l.kind !== 'record.written' || !['wink_record', 'board'].includes(l.body?.by)) continue;
    if (l.ref === id) return { id, stamp: l.stamp, at: l.at };
    if ([l.body.premises].flat().some((p) => p?.id === id)) {
      return { id, stamp: 'guessed', at: l.at };
    }
  }
  return null;
}

// The close that stands for each claim, the newest one standing. A close stands until a standing
// close names it as wrong; that is the only way back, so there is no reopen.
export function closes(lines) {
  const all = lines.filter((l) => l.kind === 'claim.closed');
  const undone = new Map();
  const memo = new Map();
  for (const c of all) {
    if (c.body?.as === 'wrong') undone.set(c.ref, [...(undone.get(c.ref) ?? []), c]);
  }
  const stands = (c) => {
    if (!memo.has(c.id)) {
      memo.set(c.id, true);
      memo.set(c.id, !(undone.get(c.id) ?? []).some(stands));
    }
    return memo.get(c.id);
  };
  return new Map(all.filter(stands).map((c) => [c.ref, c]));
}

export function closeClaim(args, ctx, folder, lines, who = 'model') {
  const { claim, as, why, held_until: until, replaced_by: by } = args ?? {};
  const model = who !== 'user';
  if (!claimOf(lines, claim)) {
    throw new Plain(`There is no claim ${claim} in this folder; a claim is named by its ID: ` +
      'a said line, a spark, an attempt, a decision, an assumption or a close.');
  }
  if (!['ended', 'wrong'].includes(as)) {
    throw new Plain('A claim closes as ended (it held, then stopped) ' +
      'or as wrong (it never held). A close is undone by closing the close as wrong.');
  }
  if (model && !given(why)) {
    throw new Plain('Give why: one line saying why the claim stopped holding or never held.');
  }
  if (given(why) && (typeof why !== 'string' || /[\r\n]/.test(why))) {
    throw new Plain('why is one line.');
  }
  if (given(until) && (as !== 'ended' || !TIME.test(until))) {
    throw new Plain('held_until goes with ended, as a time with its zone, ' +
      'such as 2026-12-03T09:00:00Z; a claim closed as wrong never held.');
  }
  if (given(by) && (by === claim || !claimOf(lines, by))) {
    throw new Plain('replaced_by names the newer claim that took this one\'s place, by its ID; ' +
      `${by} is not one.`);
  }
  // A model's close from a session that read outside content carries the mark (S3 §3, stage 2
  // §9).
  const tainted = model && ctx.session && lines.some((l) => (
    l.kind === 'run.tainted' && l.body?.session === ctx.session
  ));
  let heldUntil = null;
  if (as === 'ended') heldUntil = given(until) ? until : now();
  const line = ctx.log({
    source: model ? 'model' : 'user',
    stamp: model ? 'guessed' : 'said',
    kind: 'claim.closed',
    ref: claim,
    body: {
      as,
      held_until: heldUntil,
      replaced_by: given(by) ? by : null,
      why_sha256: given(why) ? ctx.keep(Buffer.from(why, 'utf8')) : null,
      ...(tainted ? { tainted: true } : {}),
    },
  });
  const flagged = flagsOf([...lines, line], folder)
    .filter((f) => f.event === line.id)
    .map(({ event, ...f }) => f);
  return { id: line.id, stamp: line.stamp, flagged };
}
