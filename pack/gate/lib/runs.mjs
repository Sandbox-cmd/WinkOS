// What a run was shown, the gate's share (S3 §7). A run is one gate process, one log writer. Its
// manifest, log/runs/<writer id>.jsonl, is appended by the gate alone, through ctx.shown: one
// canonical JSON object per line, names, paths, sizes and hashes, never content. A running hash of
// its bytes is what each said line and gate.stop carry as shown_before, so a later edit to an entry
// fails wink verify. At gate.stop the run's page is written to index/runs/.
// pack/memory/shown.mjs makes the entries and the page; only this file writes the manifest's bytes.

import { createHash } from 'node:crypto';
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  writeSync,
} from 'node:fs';
import { join } from 'node:path';
import { canonical, sha256hex } from './canonical.mjs';
import { now } from './ids.mjs';
import { writeAtomic } from './anchor.mjs';
import { readAll } from './log.mjs';
import { runPage } from '../../memory/shown.mjs';

export const EMPTY = sha256hex(''); // shown_before of a run that was shown nothing yet
const RUNS = /^[0-9A-HJKMNP-TV-Z]{26}(?=\.jsonl$)/;
const file = (folder, writer) => join(folder, 'log', 'runs', `${writer}.jsonl`);

// One run's manifest. `add` fills what an entry leaves out (null, and agent "" for the main
// thread), counts and hashes a `text` it is handed instead of keeping it, then appends and flushes
// the line. An `outside` entry keeps only its time, turn and agent.
export function openRun(folder, writer) {
  const hash = createHash('sha256');
  let fd = null;
  return {
    writer,
    before: () => hash.copy().digest('hex'),
    add({ text, ...entry }, turn) {
      if (typeof text === 'string') {
        Object.assign(entry, { chars: [...text].length, sha256: sha256hex(text) });
      }
      const blank = entry.what === 'outside'
        ? {}
        : { name: null, path: null, chars: null, sha256: null };
      const bytes = Buffer.from(canonical({
        ...blank,
        ...entry,
        agent: entry.agent ?? '',
        at: now(),
        turn: turn ?? null,
      }) + '\n', 'utf8');
      if (fd === null) {
        mkdirSync(join(folder, 'log', 'runs'), { recursive: true });
        fd = openSync(file(folder, writer), 'a');
      }
      if (writeSync(fd, bytes) !== bytes.length) throw new Error('short write');
      fsyncSync(fd);
      hash.update(bytes);
    },
    close() {
      if (fd !== null) closeSync(fd);
      fd = null;
    },
  };
}

// For wink verify: each run whose manifest no longer matches a shown_before that bound it, in a
// sentence. A said line must name the bytes up to some line's end; gate.stop must name them all.
export function runFaults(folder, lines = readAll(folder)) {
  const bound = lines.filter((l) => typeof l.body?.shown_before === 'string');
  return [...new Set(bound.map((l) => l.writer))].flatMap((writer) => {
    // A run never shown anything has no file: then only the empty hash matches.
    const bytes = existsSync(file(folder, writer))
      ? readFileSync(file(folder, writer))
      : Buffer.alloc(0);
    const hash = createHash('sha256');
    const ends = new Set([EMPTY]);
    let from = 0;
    let i = bytes.indexOf(10);
    while (i >= 0) {
      ends.add(hash.update(bytes.subarray(from, i + 1)).copy().digest('hex'));
      from = i + 1;
      i = bytes.indexOf(10, from);
    }
    const bad = bound.find((l) => l.writer === writer && !(l.kind === 'gate.stop'
      ? l.body.shown_before === sha256hex(bytes)
      : ends.has(l.body.shown_before)));
    return bad
      ? [`log/runs/${writer}.jsonl: what this run was shown no longer matches line ${bad.id} ` +
        'of the log, which bound it, so it was changed after Wink wrote it.']
      : [];
  });
}

// At gate.stop: this run's page, and the page of any run missing from index/runs/, rebuilt from
// its manifest.
export function writePages(folder, writer) {
  const dir = join(folder, 'log', 'runs'), lines = readAll(folder);
  const names = existsSync(dir) ? readdirSync(dir) : [];
  for (const run of names.map((n) => RUNS.exec(n)?.[0]).filter(Boolean)) {
    const page = join(folder, 'index', 'runs', `${run}.md`);
    if (run === writer || !existsSync(page)) writeAtomic(page, runPage(folder, lines, run));
  }
}
