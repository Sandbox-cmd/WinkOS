// Reconciling (S2 §8): an act whose last state is `dispatched` or `unknown` is settled from the
// outside's own record, read by the adapter's `check`, before anything is sent again. One process
// settles a key at a time, by claiming keys/<key>.check. A dispatch whose writer is gone, or older
// than the manifest's lost_after_seconds, is lost and logged `unknown`. The check runs no sooner
// than timeout_seconds after `dispatched`, so a request still in flight cannot land after it.

import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
export const seconds = (v, fallback) => (Number(v) > 0 ? Number(v) : fallback) * 1000;

// Claims keys/<name> in the state directory for this process, writing its process ID; false if
// taken.
export function claim(state, name) {
  mkdirSync(join(state, 'keys'), { recursive: true });
  try {
    writeFileSync(join(state, 'keys', name), String(process.pid), { flag: 'wx' });
    return true;
  } catch (err) {
    if (err.code === 'EEXIST') return false;
    throw err;
  }
}
export const unclaim = (state, name) => {
  try {
    unlinkSync(join(state, 'keys', name));
  } catch {
    /* already gone */
  }
};

// Whether the process named in keys/<name> no longer runs, or `since` is more than `afterMs` ago.
export function writerGone(state, name, since, afterMs) {
  if (Date.now() - since > afterMs) return true;
  let pid;
  try {
    pid = Number(readFileSync(join(state, 'keys', name), 'utf8'));
  } catch {
    return true;
  }
  if (!(pid > 0)) return false; // its writer is still writing it
  try {
    process.kill(pid, 0);
    return false;
  } catch (err) {
    return err.code !== 'EPERM';
  }
}

// Settles one key. `job` is act.mjs's: its loggers, its adapter call and the manifest; `seen` the
// state the caller read; `since` when it was dispatched; `again` asks the act anew once it failed.
export async function reconcile(job, seen, since, again) {
  const { ctx, key, manifest } = job;
  const check = `${key}.check`;
  if (!claim(ctx.state, check)) {
    if (!writerGone(ctx.state, check, Date.now(), Infinity)) {
      return job.unknown('Another Wink process is checking this act right now.');
    }
    unclaim(ctx.state, check);
    if (!claim(ctx.state, check)) {
      return job.unknown('Another Wink process is checking this act right now.');
    }
  }
  try {
    const state = job.history().state; // another settler may have finished first: then ask anew
    if (state === seen) {
      const lost = writerGone(ctx.state, key, since, seconds(manifest.lost_after_seconds, 120));
      if (state === 'dispatched' && !lost) {
        return job.deny('This exact act is being sent right now by another Wink process; ' +
          'ask again in a minute.');
      }
      if (state === 'dispatched') job.effect('unknown', { by: 'lost' });
      await sleep(since + seconds(manifest.timeout_seconds, 30) - Date.now());
      const found = await job.check();
      if (found.found !== 'absent') return job.settle(found, { reconciled: true });
      job.settle(found); // failed: nothing arrived, so the act goes once, asked anew
    }
  } finally {
    unclaim(ctx.state, check);
  }
  return again();
}
