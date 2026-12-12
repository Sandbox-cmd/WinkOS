// Sources and lineage (S6 §9). Filled by S6.6.
// A source is projects/<p>/sources/<id>.md (type source, keys from, got, sha256, repeats), its
// raw bytes beside it as <id>, untouched. pack/attend/ writes none itself: it asks wink_record
// (op new, type source) through the gate's own runTool, as a tool call would, so the records
// part makes and stamps it. A source filed from the inbox names where it came from in `from`,
// with the arrival line's ID as the address's fragment (`<path>#<arrival>`; `#<arrival>/<idea>`
// when a brief's watch attached it to an idea), which is how the sample finds what was filed
// quietly; lineage reads addresses without the fragment, so it changes no count.
// Lineage is computed, never stored: two sources are one lineage when their sha256 is equal, when
// their `from` addresses match without the fragment, or by following `repeats`. A lineage's root
// is its oldest source that repeats nothing.
//
//   fileSource(ctx, { project, from, bytes, got, repeats }) -> Promise<{ id, path }>
//     the record and its bytes beside it, by wink_record; `got` is the time the op stamps.
//   lineage(ctx, ids, { lines }) -> { roots, count }
//     wink_status's `lineage`: the root source of each lineage the given IDs fall in, and how
//     many there are. The gate has already checked that `ids` is a list of text.
// Also: allSources(dir) -> Map of ID to { id, from, sha256, repeats, path }.

import { join } from 'node:path';
import { Plain } from '../gate/lib/paths.mjs';
import { runTool } from '../gate/lib/tools.mjs';
import { ID, names, readHeader } from './read.mjs';

export async function fileSource(ctx, { project, from, bytes, repeats } = {}) {
  const text = Buffer.from(bytes ?? '').toString('utf8');
  const args = { op: 'new', type: 'source', project, text, from, ...(repeats ? { repeats } : {}) };
  const out = await runTool('wink_record', args, ctx);
  if (out?.error) throw new Plain(`Wink could not file a source: ${out.error}`);
  return { id: out.id, path: out.path };
}

export function allSources(dir) {
  const out = new Map();
  for (const p of names(join(dir, 'projects'))) {
    for (const n of names(join(dir, 'projects', p, 'sources'))) {
      const id = n.replace(/\.md$/, '');
      const path = `projects/${p}/sources/${n}`;
      const h = n.endsWith('.md') && ID.test(id) ? readHeader(dir, path) : null;
      if (h?.type === 'source') out.set(id, { id, from: h.from ?? '', sha256: h.sha256 ?? '',
        repeats: h.repeats ?? '', path });
    }
  }
  return out;
}

export const address = (from) => String(from ?? '').split('#')[0];

export function lineage(ctx, ids, { lines } = {}) {
  if (ids.length === 0) return { roots: [], count: 0 };
  const all = allSources(ctx.folder().dir);
  const missing = ids.find((id) => !all.has(id));
  if (missing) throw new Plain(`Wink has no source called ${missing}.`);
  const parent = new Map([...all.keys()].map((id) => [id, id]));
  const find = (x) => {
    while (parent.get(x) !== x) x = parent.get(x);
    return x;
  };
  const union = (a, b) => parent.set(find(a), find(b));
  const first = new Map();
  const same = (key, id) => (first.has(key) ? union(id, first.get(key)) : first.set(key, id));
  for (const s of all.values()) {
    if (s.sha256) same(`sha256 ${s.sha256}`, s.id);
    if (address(s.from)) same(`from ${address(s.from)}`, s.id);
    if (all.has(s.repeats)) union(s.id, s.repeats);
  }
  // each lineage's root: the oldest of its sources that repeats nothing, else its oldest
  const rootOf = new Map();
  for (const s of [...all.values()].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const g = find(s.id);
    const held = rootOf.get(g);
    if (!held || (all.get(held).repeats && !s.repeats)) rootOf.set(g, s.id);
  }
  const roots = [...new Set(ids.map((id) => rootOf.get(find(id))))];
  return { roots, count: roots.length };
}
