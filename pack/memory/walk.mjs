// The premise walk (S3 §4): the edges a decision rests on, read from record.written lines by
// wink_record, walked breadth-first to the decisions a closed or deleted claim reaches. Piece S3.3
// fills it.
//
// Exports (fixed here; a later piece replaces the bodies, never the names or arguments):
//   edges(lines)             -> Map: an ID -> the IDs it rests on (S3 §4's five edges; never what
//                               a run was shown, same-as links or mere mentions)
//   flagged(lines)           -> [{ decision, because, closed_by ('person' | 'wink'), tainted, at,
//                               path }], computed when asked, never written
//   withFlags(ideas, lines)  -> wink_status's `ideas`, each idea given `flagged`: its own flags.
//                               The gate calls it on every answer with ideas, so the stub hands
//                               the ideas back unchanged, and the cases read the walk as not
//                               built.
// Like every module here, it never decides allow, knock or deny, and appends only through ctx.log.
// Also flagsOf(lines), the same flags each with `event`, the ID of the close or delete that raised
// it, for close_claim's answer and the delete's plan. Each of the three takes the folder as a last,
// optional argument: given it, `because` names each claim by its own words before its ID.

import { claimWords, closes } from './claims.mjs';

// "the assumption “we both open a browser…” (01M9…)", or the ID alone without the folder.
function naming(folder, lines) {
  if (!folder) return (id) => id;
  const of = claimWords(folder, lines);
  return (id) => {
    const { kind, words } = of(id);
    const what = kind === 'said' ? 'a line the person typed' : `the ${kind}`;
    if (words === null) return `${what} (${id}; its words were deleted)`;
    return words ? `${what} “${words}” (${id})` : `${what} (${id})`;
  };
}

const push = (map, key, value) => {
  if (value) (map.get(key) ?? map.set(key, []).get(key)).push(value);
};

// One pass over the log: what each ID rests on, the place in the log where each was recorded, and
// each decision's path. Only wink_record's lines count; a host write makes no edge.
function graph(lines) {
  const rests = new Map();
  const born = new Map();
  const decisions = new Map();
  const branchOf = new Map();
  const tests = [];
  const won = [];
  const supported = new Set();
  lines.forEach((l, i) => {
    if (l.kind === 'said' || l.kind === 'claim.closed') born.set(l.id, i);
    if (l.kind === 'bench' && l.body?.snapshot) branchOf.set(l.body.snapshot, l.ref);
    if (l.kind !== 'record.written' || l.body?.by !== 'wink_record') return;
    const b = l.body;
    const first = !born.has(l.ref);
    if (first) born.set(l.ref, i);
    // 1. a decision rests on its premises, assumptions included
    if (b.type === 'decision' && first) {
      decisions.set(l.ref, b.path);
      for (const p of [b.premises ?? []].flat()) {
        if (p?.id) born.set(p.id, i);
        push(rests, l.ref, typeof p === 'string' ? p : p?.id);
      }
      if (b.won) won.push([l.ref, b.won]);
    }
    // 3. a repeat
    if (b.type === 'attempt' && 'state_sha256' in b) {
      push(rests, l.ref, b.repeat_of);
      tests.push({ id: l.ref, plan: b.plan_sha256, branch: branchOf.get(b.snapshot) });
    }
    if (b.type === 'attempt' && b.verdict === 'supported') supported.add(l.ref);
    // 4. a spark rests on the said line it copied
    if (b.type === 'spark' && first) push(rests, l.ref, b.said);
  });
  // 2. A won decision rests on its branch's supported tests that share a sealed plan.
  for (const [d, branch] of won) {
    const mine = tests.filter((t) => t.plan && t.branch === branch && supported.has(t.id));
    for (const t of mine) {
      if (mine.filter((u) => u.plan === t.plan).length > 1) push(rests, d, t.id);
    }
  }
  return { rests, born, decisions };
}

export const edges = (lines) => graph(lines).rests;

// Each standing close and each delete, newest first, walked breadth-first back through everything
// recorded before it (5. transitively). A decision it reaches is flagged unless it is itself
// closed or deleted, or a decision recorded after the event names it, which answers the flag.
export function flagsOf(lines, folder) {
  const { rests, born, decisions } = graph(lines);
  const name = naming(folder, lines);
  const on = new Map();
  const place = new Map(lines.map((l, i) => [l.id, i]));
  for (const [id, list] of rests) for (const x of list) push(on, x, id);
  const standing = closes(lines);
  const deleted = new Map(lines.filter((l) => l.kind === 'record.deleted').map((l) => [l.ref, l]));
  const events = [...standing.values(), ...deleted.values()]
    .sort((a, b) => place.get(b.id) - place.get(a.id));
  const out = new Map();
  for (const e of events) {
    const before = place.get(e.id);
    const via = new Map([[e.ref, null]]);
    const queue = [e.ref];
    for (const id of queue) {
      for (const d of on.get(id) ?? []) {
        if (via.has(d) || !(born.get(d) < before)) continue;
        via.set(d, id);
        queue.push(d);
        const answered = (on.get(d) ?? []).some((x) => decisions.has(x) && born.get(x) > before);
        if (!decisions.has(d) || out.has(d) || standing.has(d) || deleted.has(d) || answered) {
          continue;
        }
        out.set(d, {
          decision: d,
          because: because(d, via, e, name),
          closed_by: e.source === 'user' ? 'person' : 'wink',
          tainted: e.body?.tainted === true,
          at: e.at,
          path: decisions.get(d),
          event: e.id,
        });
      }
    }
  }
  return [...out.values()];
}

// The chain in one sentence: "It rests on D1, which rests on T1, which Wink guessed never held."
function because(d, via, e, name) {
  const chain = [];
  for (let x = via.get(d); x != null; x = via.get(x)) chain.push(name(x));
  let what;
  if (e.kind === 'record.deleted') what = `the person deleted on ${e.at.slice(0, 10)}`;
  else {
    const who = e.source === 'user' ? 'the person said' : 'Wink guessed';
    const how = e.body?.as === 'ended' ? 'stopped holding' : 'never held';
    const where = e.body?.tainted ? ', in a session that had read outside content' : '';
    what = `${who} ${how}${where}`;
  }
  return `It rests on ${chain.join(', which rests on ')}, which ${what}.`;
}

export const flagged = (lines, folder) => flagsOf(lines, folder).map(({ event, ...f }) => f);

export function withFlags(ideas, lines, folder) {
  const all = flagged(lines, folder);
  return ideas.map((i) => ({ ...i, flagged: all.filter((f) => f.path?.startsWith(`${i.path}/`)) }));
}
