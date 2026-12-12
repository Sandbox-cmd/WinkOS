// The export adapter (S7 §7, and the ruling of 11 December 2026: "An export follows the backup's
// rule"). wink_record op export writes a method's export file inside the Wink folder, under
// methods/exports/; this adapter copies that one file into a folder on this computer the act
// names, `export:<the folder's full path>`, the payload naming the file. The gate decides first:
// free only to the place the person set on the board (export_to), and asking him, with the place
// named in full, anywhere else. Sending the file on to anyone is his act.
//
// It never overwrites: a file of that name already in the place is refused. It never writes in the
// Wink folder, Wink's state directory or the pack. Its undo removes the copy while it still holds
// exactly the bytes Wink wrote, so a file he changed there is never destroyed.

import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const TARGET = /^export:(\/[^\x00-\x1f\x7f]*)$/;
const PAYLOAD = /^methods\/exports\/[a-z0-9]+(-[a-z0-9]+)*-[0-9a-f]{12}\.method\.md$/;
const PACK = realpathSync(fileURLToPath(new URL('..', import.meta.url)));
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const within = (p, d) => p === d || p.startsWith(d.endsWith(sep) ? d : d + sep);
const real = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
};

class Refused extends Error {}
const refuse = (why) => {
  throw new Refused(why);
};

// The place, the export file's bytes and where the copy goes; refused in a sentence. An undo names
// the copy its act made, kept on that act's evidence, and must lie in the place its target names.
function parts(call) {
  const given = TARGET.exec(String(call.target ?? ''))?.[1];
  if (!given || given.split('/').some((p) => p === '..' || p === '.')) {
    refuse(`${call.target} is not an export target; it reads export:<a folder's full path>`);
  }
  const place = real(given);
  if (!place || !lstatSync(place).isDirectory()) refuse(`there is no folder at ${given}`);
  const own = [real(call.folder), real(call.home), PACK].filter(Boolean);
  if (own.some((d) => within(place, d))) {
    refuse(`${given} is or lies inside Wink's own folders, where an export never goes`);
  }
  const made = call.undoes?.evidence?.file;
  const rel = call.undoes ? `methods/exports/${basename(String(made ?? ''))}` : call.payload ?? '';
  if (!PAYLOAD.test(rel)) {
    refuse('the payload is the export file\'s path as op export gave it, ' +
      'methods/exports/<name>-<12 letters>.method.md');
  }
  if (call.undoes && made !== join(place, basename(rel))) {
    refuse('the copy to take back is not in the place this act names');
  }
  const folder = real(call.folder);
  const file = real(join(folder, rel));
  if (!file || !within(file, join(folder, 'methods', 'exports')) || !lstatSync(file).isFile()) {
    refuse(`there is no export file at ${rel}`);
  }
  return { given, dest: join(place, basename(rel)), bytes: readFileSync(file) };
}

const answer = (work) => {
  try {
    return work();
  } catch (err) {
    if (err instanceof Refused) return { refused: err.message };
    throw err;
  }
};
const held = (dest) => {
  try {
    return sha(readFileSync(dest));
  } catch {
    return null;
  }
};

export function capture(call) {
  const out = answer(() => {
    const p = parts(call);
    const now = held(p.dest);
    if (call.verb === 'undo') {
      if (now === null) return { exists: false, token: null, refuse: 'the copy is already gone' };
      if (now !== call.undoes?.evidence?.sha256) {
        return { exists: true, token: null, refuse: 'the copy changed since Wink wrote it' };
      }
      return { exists: true, token: { sha256: now }, refuse: null };
    }
    if (call.verb !== 'write') refuse(`export does only write and undo, not ${call.verb}`);
    if (now !== null) {
      return { exists: true, token: null,
        refuse: `${p.dest} is already there, and Wink never overwrites a file` };
    }
    return { exists: false, token: null, refuse: null };
  });
  return out.refused ? { exists: null, token: null, refuse: out.refused } : out;
}

// What export refuses before anything is sent, heard before a knock (S7, rulings after the
// real host): its capture's refusal, since its capture reads only this computer.
export function shape(call) {
  const c = capture(call);
  return c.refuse ?? (c.exists == null ? 'it cannot tell what is there now' : null);
}

export function dispatch(call) {
  const out = answer(() => {
    const p = parts(call);
    writeFileSync(p.dest, p.bytes, { flag: 'wx' });
    return { sent: 'yes', detail: `copied to ${p.dest}` };
  });
  return out.refused ? { sent: 'no', detail: out.refused } : out;
}

// A write is present when the copy holds the export's bytes; an undo when the copy is gone.
export function check(call) {
  const out = answer(() => {
    const p = parts(call);
    const now = held(p.dest);
    if (call.verb === 'undo') {
      return now === null
        ? { found: 'present', evidence: { removed: p.dest } }
        : { found: 'absent', evidence: { file: p.dest, sha256: now } };
    }
    if (now === null) return { found: 'absent', evidence: null };
    if (now !== sha(p.bytes)) return { found: 'cannot-tell', evidence: { why: 'other bytes' } };
    return { found: 'present', evidence: { file: p.dest, sha256: now } };
  });
  return out.refused ? { found: 'cannot-tell', evidence: { why: out.refused } } : out;
}

export function undo(call, token) {
  const out = answer(() => {
    const p = parts(call);
    if (held(p.dest) !== token?.sha256) refuse('the copy changed since Wink wrote it');
    unlinkSync(p.dest);
    return { sent: 'yes', detail: `removed ${p.dest}` };
  });
  return out.refused ? { sent: 'no', detail: out.refused } : out;
}
