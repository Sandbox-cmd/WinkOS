// Which of the runner's run.started lines the gate believes (stage 4). pack/run/ writes these lines
// through the gate's own append (ctx.log); the gate decides with them (sandbox.mjs, keptByRun).

import { readHeads } from './anchor.mjs';
import { readAll } from './log.mjs';

// A run.started line as the runner's append leaves it, believed only when on record. The runner
// appends through ctx.log, as every gate writer does, so the line is kind run.started, source
// gate, stamp happened, and its writer's head in the state directory reaches it. No tool a model
// can call writes this kind, and a line planted in log/ by anything that can write the folder but
// not the state directory has no head, so it is not believed (as a person's yes is not, S2 §7).
export function runStarts(folder, state, lines = readAll(folder)) {
  const heads = readHeads(state, folder);
  return lines.filter((l) => l.kind === 'run.started' &&
    l.source === 'gate' &&
    l.stamp === 'happened' &&
    (heads.get(l.writer)?.seq ?? 0) >= l.seq);
}

// The believed run.started line of the run under way in a host session, or null: none once a
// run.ended points at it, so after its end a session is judged like any other.
export function runStart(folder, state, session, lines = readAll(folder)) {
  if (typeof session !== 'string' || !session) return null;
  const start = runStarts(folder, state, lines).findLast((l) => l.body.session === session);
  const ended = start && lines.some((l) => l.kind === 'run.ended' && l.ref === start.id);
  return start && !ended ? start : null;
}
