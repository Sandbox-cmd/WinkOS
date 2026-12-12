// The stand-in for the outside world (S2 §4, §16), for the saved cases: a `test:` act "arrives" as
// sink/<key>, a file holding the payload's bytes, under the folder the gate hands it as
// `call.home`, and each arrival is noted in sink/arrivals.jsonl. Its undo removes that file while
// it still holds the bytes Wink sent. It needs no credential, and reads and writes nothing outside
// sink/.

import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const sink = (call, name = '') => join(call.home, 'sink', name);
const arrived = (call, key) => appendFileSync(
  sink(call, 'arrivals.jsonl'),
  JSON.stringify({ key, verb: call.verb, target: call.target }) + '\n',
);

// Before a send: was something sent to this target and still there? Before an undo: does the sink
// still hold exactly what Wink sent? If not, the undo is refused, so it never destroys later work.
export function capture(call) {
  try {
    if (!call.undoes) {
      const sent = readFileSync(sink(call, 'arrivals.jsonl'), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l));
      return {
        exists: sent.some((a) => a.target === call.target
          && check(call, null, a.key).found === 'present'),
        token: null,
        refuse: null,
      };
    }
    const now = sha(readFileSync(sink(call, call.undoes.key)));
    if (now !== call.undoes.evidence?.sha256) {
      return {
        exists: true,
        token: null,
        refuse: 'the sink no longer holds what Wink sent there, so undoing it would destroy ' +
          'later work',
      };
    }
    return { exists: true, token: { sha256: now }, refuse: null };
  } catch (err) {
    if (err.code !== 'ENOENT') {
      return { exists: null, token: null, refuse: `the sink could not be read (${err.code})` };
    }
    return call.undoes
      ? { exists: false, token: null, refuse: 'what Wink sent is already gone from the sink' }
      : { exists: false, token: null, refuse: null };
  }
}

// What the stand-in refuses before anything is sent, heard before a knock (S7, rulings after the
// real host): its capture's refusal, since its capture reads only this computer.
export function shape(call) {
  const c = capture(call);
  return c.refuse ?? (c.exists == null ? 'it cannot tell what is there now' : null);
}

export function dispatch(call, secret, key) {
  try {
    mkdirSync(sink(call), { recursive: true });
    writeFileSync(sink(call, key), call.payload);
  } catch (err) {
    return { sent: 'no', detail: err.code };
  }
  arrived(call, key);
  return { sent: 'yes', detail: 'written to the sink' };
}

// A send is present when sink/<key> is there; an undo when the file it removed is gone.
export function check(call, secret, key) {
  try {
    const bytes = readFileSync(sink(call, call.undoes ? call.undoes.key : key));
    return call.undoes
      ? { found: 'absent', evidence: null }
      : { found: 'present', evidence: { file: key, sha256: sha(bytes) } };
  } catch (err) {
    if (err.code !== 'ENOENT') return { found: 'cannot-tell', evidence: { error: err.code } };
    return call.undoes
      ? { found: 'present', evidence: { removed: call.undoes.key } }
      : { found: 'absent', evidence: null };
  }
}

export function undo(call, token, secret, key) {
  try {
    unlinkSync(sink(call, call.undoes.key));
  } catch (err) {
    return { sent: 'no', detail: err.code };
  }
  arrived(call, key);
  return { sent: 'yes', detail: 'removed from the sink' };
}
