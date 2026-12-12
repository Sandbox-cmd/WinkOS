// afterWrite: logs `record.written` for a record the host's file tools wrote, after the write
// (stage 1 contract, section 4): a version history only, stamped guessed, its bytes kept by hash.
// Only a file in the Wink folder under projects/ or handovers/, with an id in its header, and
// outside the bench's own folders (work/, snapshots/, proposals/). The gate answers {} whatever
// happens.

import { readFileSync, realpathSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { parseRecord } from '../gate/lib/folder.mjs';

export const BENCH_OWN =
  /^projects\/[^/]+\/ideas\/[^/]+\/(snapshots|branches\/[^/]+\/(work|proposals))\//;

// event: the hook's event, `tool_input` already parsed when it came whole; folder: the Wink folder.
export function afterWrite(event, ctx, folder) {
  const given = event.file_path
    || event.notebook_path
    || event.tool_input?.file_path
    || event.tool_input?.notebook_path;
  if (typeof given !== 'string' || !given) return;
  let file;
  try {
    file = realpathSync(resolve(event.cwd || folder, given));
  } catch {
    return; // nothing there to keep
  }
  const path = relative(folder, file).split(sep).join('/');
  if (!/^(projects|handovers)\//.test(path) || BENCH_OWN.test(path)) return;
  const bytes = readFileSync(file);
  let header;
  try {
    header = parseRecord(bytes.toString('utf8')).header;
  } catch {
    return; // no header: not a record
  }
  if (!header.get('id')) return;
  ctx.log({
    source: 'model',
    stamp: 'guessed',
    kind: 'record.written',
    ref: header.get('id'),
    body: {
      path,
      file_sha256: ctx.keep(bytes),
      type: header.get('type') ?? null,
      by: String(event.tool_name || 'host'),
    },
  });
}
