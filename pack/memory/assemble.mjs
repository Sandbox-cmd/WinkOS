// The per-project tier (S3 §7, §8): what wink_status with idea gives the model, in full to 8,000
// characters and then named pointers, with the profile block when the setting is on.
//
// Exports (fixed here; a later piece replaces the bodies, never the names or arguments):
//   assemble(idea, ctx, folder, lines, { profile, answered })
//       idea: the idea's ID. profile: 'on' or 'off', handed over by the gate, which reads the
//       setting. answered: the gate's reader of the knocks answered since the idea's last run
//       ended (pack/gate/lib/answered.mjs), called with the idea's ID (S4, rulings).
//       -> { context, pointers, you, answered }, merged into wink_status's answer.
//          context: pieces given in full, each { path, text }; pointers: the rest, each { path,
//          size } (size in bytes, as the saved case reads it), never a silent cut; you: 'off', or
//          the profile block (from you.mjs's profileBlock). An uncleared tainted record is only
//          ever a pointer, marked tainted: true. Each piece is also a manifest entry, through
//          ctx.shown. attached: the gate's reader of what a brief's watch phrases attached to the
//          idea since its last run (S6 §3), answered as `attached`, each { arrival, key, source }.
// It reads no session times or counts: the profile block is the same over one session or fifty.
//
// What comes in full, in this order while it fits: the state page, the brief, each open attempt
// (its Expected holds the sealed pass mark), each flagged decision followed by the records it
// rests on, then the spark. Every other record of the idea is a pointer. A piece that would pass
// the budget becomes a pointer whole, never a cut text, and a later, smaller piece may still come
// in full.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Plain } from '../gate/lib/paths.mjs';
import { unclearedTainted } from '../gate/lib/log.mjs';
import { ideasStatus } from '../work/ideas.mjs';
import { withFlags } from './walk.mjs';
import { profileBlock } from './you.mjs';

const BUDGET = 8000;
const chars = (s) => [...s].length;
// the bench's own folders hold no records
const BENCH = new Set(['work', 'snapshots', 'proposals']);

// Every record of the idea (a page whose header opens with its id), by its path from the folder.
function records(folder, dir) {
  return readdirSync(join(folder, dir), { withFileTypes: true }).flatMap((d) => {
    const p = `${dir}/${d.name}`;
    if (d.isDirectory()) return BENCH.has(d.name) ? [] : records(folder, p);
    try {
      const isRecord = d.name.endsWith('.md') &&
        readFileSync(join(folder, p), 'utf8').startsWith('---\nid: ');
      return isRecord ? [p] : [];
    } catch {
      return [];
    }
  });
}

export const assemble = (idea, ctx, folder, lines, { profile, answered, attached } = {}) => {
  const it = ideasStatus(folder).find((i) => (
    i.id === idea || i.name.toLowerCase() === String(idea).trim().toLowerCase()
  ));
  if (!it) {
    throw new Plain(`Wink holds no idea ${JSON.stringify(String(idea))}. ` +
      'wink_status with ideas lists each idea with its ID.');
  }
  const written = (id) => lines.filter((l) => l.kind === 'record.written' && l.ref === id);
  const pathOf = (id) => written(id).at(-1)?.body.path;
  const premises = (id) => (
    written(id).find((l) => Array.isArray(l.body.premises))?.body.premises ?? []
  ).filter((p) => typeof p === 'string');
  const flags = withFlags([{ ...it }], lines, folder)[0]?.flagged ?? [];
  const tier = new Set([
    `${it.path}/state.md`,
    `${it.path}/brief.md`,
    ...it.open.map((o) => pathOf(o.attempt)),
    ...flags.flatMap((f) => [pathOf(f.decision), ...premises(f.decision).map(pathOf)]),
    // The person's own words, and short: last, so it never displaces the pieces above (ruling of
    // 10 December 2026, after 23 of 36 sessions opened the spark the answer only named).
    `${it.path}/spark.md`,
  ].filter(Boolean));
  // Stage 2 §9: a record written in a session that read outside content, until the person clears
  // it, judged by the gate's one rule.
  const marked = unclearedTainted(lines);
  const tainted = (p) => marked.has(p);
  const context = [];
  const pointers = [];
  let used = 0;
  for (const path of new Set([...tier, ...records(folder, it.path)])) {
    if (!existsSync(join(folder, path))) continue;
    const bytes = readFileSync(join(folder, path));
    const text = bytes.toString('utf8');
    const n = chars(text);
    const marked = tainted(path);
    if (tier.has(path) && !marked && used + n <= BUDGET) {
      used += n;
      context.push({ path, text });
      // named by its version, a kept blob
      ctx.shown({ what: 'record', path, chars: n, sha256: ctx.keep(bytes) });
    } else {
      pointers.push({ path, size: bytes.length, ...(marked ? { tainted: true } : {}) });
      ctx.shown({ what: 'pointer', path });
    }
  }
  return {
    context,
    pointers,
    you: profile === 'on' ? you(ctx, folder, lines, it.path.split('/')[1]) : 'off',
    // the person's answers to the idea's knocks since its last run ended, as the gate read them
    answered: answered ? answered(it.id) : [],
    // what a brief's watch phrases attached to the idea since its last run, as the gate read it
    // from standing work (S6 §3)
    attached: attached ? attached(it.id) : [],
  };
};

// The profile block (S3 §8): you.mjs puts it under the fixed line, in full to 2,000 characters,
// then pointers. Each piece it gives is a profile entry in the manifest, each it names a pointer
// entry.
function you(ctx, folder, lines, project) {
  const block = profileBlock(folder, lines, project);
  for (const p of block.pieces) {
    ctx.shown({ what: 'profile', path: p.path, chars: p.chars, sha256: p.sha256 });
  }
  for (const p of block.pointers) ctx.shown({ what: 'pointer', path: p.path });
  return {
    text: block.text,
    pointers: block.pointers.map((p) => ({
      path: p.path,
      size: statSync(join(folder, p.path)).size,
    })),
  };
}
