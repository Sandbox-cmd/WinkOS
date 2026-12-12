// ideasStatus: the `ideas` answer of wink_status (stage 1 contract, section 4): one object per idea
// with id, name and path, and its open attempts as { attempt, age_minutes }; `spark_struck: true`
// when the host, not the person, started the line its spark copied (stage 2 §5); `thinking: open`
// while it is being thought through and waits for the person's go (thinking.mjs). Nothing wider.
// Also, for separation (stage 2 §9): the idea a call names, and clearing a tainted record.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readAll, struckSaid } from '../gate/lib/log.mjs';
import { sha256hex } from '../gate/lib/canonical.mjs';
import { ID } from './records.mjs';
import { openThinking } from './thinking.mjs';

// An idea's name: the first "# " line of its brief, or of its state page.
function nameOf(dir) {
  for (const page of ['brief.md', 'state.md']) {
    const m = existsSync(join(dir, page))
      && /^# (.+)$/m.exec(readFileSync(join(dir, page), 'utf8'));
    if (m) return m[1].trim();
  }
  return null;
}

// Every idea in the folder, as { id, path } with the path from the folder.
function allIdeas(folder) {
  const projects = join(folder, 'projects');
  return (existsSync(projects) ? readdirSync(projects) : []).flatMap((project) => {
    const root = join(projects, project, 'ideas');
    return (existsSync(root) ? readdirSync(root).filter((n) => ID.test(n)) : [])
      .map((id) => ({ id, path: `projects/${project}/ideas/${id}` }));
  });
}

// A shelved idea woken since its last run goes first, the newest woken first, so the handover's
// "Needs you" opens with it (S6 §5); the others keep their order.
function byWaking(ideas, lines) {
  const at = (kind, id) => lines.findLast((l) => l.kind === kind && l.ref === id)?.at ?? '';
  const woken = (i) => {
    const w = at('idea.woken', i.id);
    return w && Date.parse(w) > (Date.parse(at('run.started', i.id)) || 0) ? Date.parse(w) : 0;
  };
  return ideas
    .map((i, n) => ({ i, n, w: woken(i) }))
    .sort((x, y) => (y.w - x.w) || (x.n - y.n))
    .map((x) => x.i);
}

export function ideasStatus(folder) {
  const lines = readAll(folder);
  const mine = lines.filter((l) => l.kind === 'record.written' && l.body.by === 'wink_record');
  const attempts = mine.filter((l) => l.body.type === 'attempt');
  // A spark whose said line the gate struck after it was made (stage 2 §5): the host's words, not
  // the person's.
  const struck = struckSaid(lines);
  const sparkStruck = new Set(mine
    .filter((l) => l.body.type === 'spark' && struck.has(l.body.said))
    .map((l) => l.body.path));
  const closed = new Set(attempts.filter((l) => 'verdict' in l.body).map((l) => l.ref));
  // an idea being thought through, which waits for the person's go (thinking.mjs)
  const thinking = new Set(openThinking(lines).map((t) => t.path));
  return byWaking(allIdeas(folder), lines).map(({ id, path }) => {
    const open = attempts
      .filter((l) => 'state_sha256' in l.body
        && l.body.path.startsWith(`${path}/`)
        && !closed.has(l.ref))
      .map((l) => ({
        attempt: l.ref,
        age_minutes: Math.floor((Date.now() - Date.parse(l.at)) / 60_000),
      }));
    return {
      id,
      name: nameOf(join(folder, path)) ?? id,
      path,
      open,
      ...(sparkStruck.has(`${path}/spark.md`) ? { spark_struck: true } : {}),
      ...(thinking.has(path) ? { thinking: 'open' } : {}),
    };
  });
}

// The idea a wink_record or wink_bench call names: its `idea`, or the idea holding the branch or
// attempt it names. Null when it names none this folder holds (a spark, a project, a handover).
export function ideaNamed(folder, input = {}) {
  const ideas = allIdeas(folder);
  if (typeof input.idea === 'string') return ideas.find((i) => i.id === input.idea) ?? null;
  const id = [input.branch, input.attempt].find((v) => typeof v === 'string' && ID.test(v));
  return (id && ideas.find((i) => existsSync(join(folder, i.path, 'branches', id))
    || existsSync(join(folder, i.path, 'attempts', `${id}.md`)))) ?? null;
}

// The person read a record written in a session that read outside content (stage 2 §9), and says
// so on the board ("I have read it"): logs `cleared` with the file's hash as he read it. The mark
// on the record's own lines stays. Answers the cleared line or, refused, the sentence that says
// why, which the board shows: a path that carries no such mark, or a file no longer there.
export function clearTainted(ctx, path, where = 'board') {
  const folder = ctx.folder().dir;
  const marked = readAll(folder).findLast((l) =>
    l.kind === 'record.written' && l.body.path === path && l.body.tainted === true);
  if (!marked) {
    return `${path} is not a record written in a session that read outside content, so there ` +
      'is nothing to clear.';
  }
  if (!existsSync(join(folder, path))) {
    return `${path} is no longer in the folder, so there is nothing to read and clear.`;
  }
  return ctx.log({
    source: 'user',
    stamp: 'said',
    kind: 'cleared',
    ref: marked.ref,
    body: { path, file_sha256: sha256hex(readFileSync(join(folder, path))), where },
  });
}
