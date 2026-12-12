// Search (S3 §10): a plain scan of the folder's records, nothing stored; its worth over the host's
// Grep is the stamps and closures. Piece S3.6 fills it.
//
// Exports (fixed here; a later piece replaces the bodies, never the names or arguments):
//   search(text, folder, lines)
//       -> at most 20 [{ id, type, path, line, stamp, closed }]: line is the one line that
//          matched; kept versions, the log and the bench's work and snapshots are skipped. The
//          gate puts the list in wink_status's answer as `found`.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Plain } from '../gate/lib/paths.mjs';
import { sha256hex } from '../gate/lib/canonical.mjs';
import { parseRecord } from '../gate/lib/folder.mjs';
import { closes } from './claims.mjs';

const MOST = 20;
// Records live only here; the log, the kit, index/ and the person's settings are never scanned.
const ROOTS = ['projects', 'handovers', 'you'];
// The bench's copies: a branch's work and proposals, an idea's snapshots.
const BENCH = /\/branches\/[^/]+\/(work|proposals)$|\/ideas\/[^/]+\/snapshots$/;

function* records(folder, dir) {
  for (const e of readdirSync(join(folder, dir), { withFileTypes: true })) {
    const path = `${dir}/${e.name}`;
    if (e.isDirectory() && !e.name.startsWith('.') && !BENCH.test(path)) {
      yield* records(folder, path);
    } else if (e.isFile() && e.name.endsWith('.md')) yield path;
  }
}

export const search = (text, folder, lines) => {
  const needle = typeof text === 'string' ? text.trim().toLowerCase() : '';
  if (!needle || /[\r\n]/.test(needle)) {
    throw new Plain('search takes one word or phrase on one line.');
  }
  // each path's newest
  const written = new Map(lines
    .filter((l) => l.kind === 'record.written')
    .map((l) => [l.body?.path, l]));
  const closed = closes(lines);
  const found = [];
  for (const root of ROOTS.filter((r) => existsSync(join(folder, r)))) {
    for (const path of records(folder, root)) {
      const bytes = readFileSync(join(folder, path));
      const whole = bytes.toString('utf8');
      if (!whole.toLowerCase().includes(needle)) continue;
      let id, type;
      try {
        const { header } = parseRecord(whole);
        [id, type] = [header.get('id'), header.get('type')];
      } catch {
        continue;
      }
      if (!id) continue;
      // The stamp of the line that wrote these very bytes; a record with no such line reads as
      // guessed (SPEC, "Memory").
      const l = written.get(path);
      const stamp = l && l.body.file_sha256 === sha256hex(bytes) ? l.stamp : 'guessed';
      const line = whole.split('\n').find((x) => x.toLowerCase().includes(needle)).trim();
      found.push({ id, type: type ?? null, path, line, stamp, closed: closed.has(id) });
      if (found.length === MOST) return found;
    }
  }
  return found;
};
