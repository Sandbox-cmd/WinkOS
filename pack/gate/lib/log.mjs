// The log (CONTRACT sections 5 and 6): one file per writer, each line chained to the one
// before by `prev` and `hash`, flushed to disk before the call returns, its head kept in the
// state directory. Also reading every writer's lines merged, and `verify`.

import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { canonical, hashOf, sha256hex } from './canonical.mjs';
import { newId, now } from './ids.mjs';
import { readHeads, writeAtomic, writeHead } from './anchor.mjs';
import { Plain } from './paths.mjs';

export const ZEROS = '0'.repeat(64);
const KINDS = new Set([
  'gate.start', 'gate.stop', 'gate.fault', 'said', 'host.call', 'run.tainted', 'effect',
  'receipt', 'draft', 'knock.raised', 'knock.answered', 'grant.created', 'grant.ended',
  'policy.approved', 'record.written', 'bench',
  // stage 2 §8: a said line the host started, taken back; a tainted record the person read
  'said.struck', 'cleared',
  // stage 3 §3
  'claim.closed', 'record.deleted', 'same_as',
  // stage 4 §4: a run of Wink's runner is these two lines
  'run.started', 'run.ended',
  // stage 5 §10: a backup's restore test
  'backup.tested',
  // stage 6 §11: what arrived, a duty fired, standing work ended, an idea woken, the night's plan
  // written, a notice shown; and the week's sample drawn (rulings while the pieces were built)
  'arrival', 'duty.fired', 'standing.ended', 'idea.woken', 'plan.written', 'notice',
  'sample.drawn',
  // S2 §19: the person froze outward acts on the board, or lifted the freeze
  'freeze',
  // S2, after the yes reading: something entered the board with its single-use address
  'board.entered',
  // the thinking page, a beta (stages/9-beta-thinking): started on the person's asking, and ended
  'beta.thinking.started', 'beta.thinking.ended',
]);
const BLOB = /^[0-9a-f]{64}$/;
const SOURCES = new Set(['user', 'gate', 'model', 'outside']);
const STAMPS = new Set(['happened', 'said', 'measured', 'read', 'guessed']);

// One writer: one gate process or one `wink call`. Its file is made at its first line.
export class Writer {
  constructor(folder, state) {
    Object.assign(this, {
      folder,
      state,
      id: newId(),
      seq: 0,
      prev: ZEROS,
      fd: null,
      broken: null,
    });
  }

  // `id` is given only when the body must name the line's own ID (a `said` line's words file);
  // it comes from newId() just before, so IDs still never go backwards in the file.
  append({ id = newId(), source, stamp, kind, ref = null, body }) {
    if (this.broken) {
      throw new Error(`the log writer stopped after a failed append: ${this.broken}`);
    }
    if (!KINDS.has(kind) || !SOURCES.has(source) || !STAMPS.has(stamp)) {
      throw new Error(`not a log line Wink knows: kind ${kind}, source ${source}, stamp ${stamp}`);
    }
    const line = { v: 1, id, seq: this.seq + 1, at: now(), writer: this.id,
      source, stamp, kind, ref, body, prev: this.prev };
    line.hash = hashOf(line);
    const bytes = Buffer.from(canonical(line) + '\n', 'utf8');
    try {
      if (this.fd === null) {
        mkdirSync(join(this.folder, 'log'), { recursive: true });
        this.fd = openSync(join(this.folder, 'log', `${this.id}.jsonl`), 'a');
      }
      if (writeSync(this.fd, bytes) !== bytes.length) throw new Error('short write');
      fsyncSync(this.fd);
    } catch (err) {
      this.broken = err.message;
      throw err;
    }
    this.seq = line.seq;
    this.prev = line.hash;
    // only once the line is on disk
    writeHead(this.state, this.id, { folder: this.folder, seq: line.seq, hash: line.hash });
    return line;
  }

  close() {
    if (this.fd !== null) closeSync(this.fd);
    this.fd = null;
  }
}

// Bytes kept by their hash in log/blobs/<sha256>, written once and never rewritten, so a log line
// can name a version of a record by hash without holding it. Returns the hash.
export function keep(folder, bytes) {
  const hash = sha256hex(bytes);
  const file = join(folder, 'log', 'blobs', hash);
  if (!existsSync(file)) writeAtomic(file, bytes); // a new name, then a rename: never half a blob
  return hash;
}

// What a delete may remove (S3 §5): a record's file, the person's words, a kept version, each by
// its exact path. All are checked before anything is logged or removed, so a refusal removes
// nothing. Answers the absolute paths, null for one whose folder is already gone.
const FORGETTABLE = new RegExp([
  String.raw`^((projects|handovers|you)\/[^\\\0]+`,
  String.raw`|log\/said\/[0-9A-HJKMNP-TV-Z]{26}\.txt`,
  String.raw`|log\/blobs\/[0-9a-f]{64})$`,
].join(''));
export function forgettable(folder, { blobs, files }) {
  if (!Array.isArray(blobs) || !Array.isArray(files)) {
    throw new Plain('A delete names what it removes as two lists, blobs and files.');
  }
  const root = realpathSync(folder);
  return [...blobs.map((b) => `log/blobs/${b}`), ...files].map((p) => {
    if (typeof p !== 'string' ||
        !FORGETTABLE.test(p) ||
        p.split('/').some((s) => ['', '.', '..'].includes(s))) {
      throw new Plain(`Wink removes only a record's file, the person's words or a kept version, ` +
        `each named by its exact path inside the folder; ${JSON.stringify(p)} is not one.`);
    }
    const file = join(root, ...p.split('/'));
    let parent;
    try {
      parent = realpathSync(dirname(file));
    } catch {
      return null;
    }
    if (parent !== dirname(file)) {
      throw new Plain(`${p} lies behind a link that leads elsewhere, so Wink will not remove it.`);
    }
    if (existsSync(file) && !lstatSync(file).isFile()) {
      throw new Plain(`${p} is not a single file, so Wink will not remove it.`);
    }
    return file;
  });
}

// One log file read: its whole lines in order, and whether a part line trails them.
export function readFile(file) {
  const parts = readFileSync(file, 'utf8').split('\n');
  const tail = parts.pop();
  const lines = parts.map((raw, i) => {
    try {
      return { n: i + 1, raw, obj: JSON.parse(raw) };
    } catch {
      return { n: i + 1, raw, obj: null };
    }
  });
  return { file, writer: basename(file, '.jsonl'), lines, torn: tail !== '' };
}

export function logFiles(folder) {
  const dir = join(folder, 'log');
  let names = [];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names.filter((n) => n.endsWith('.jsonl')).sort().map((n) => join(dir, n));
}

// Every whole line from every writer, ordered by `at`, then `id`.
export function readAll(folder) {
  const all = logFiles(folder)
    .flatMap((f) => readFile(f).lines.map((l) => l.obj).filter(Boolean));
  return all.sort((a, b) => {
    const byTime = Date.parse(a.at) - Date.parse(b.at);
    if (byTime) return byTime;
    if (a.id < b.id) return -1;
    if (a.id > b.id) return 1;
    return 0;
  });
}

// ---------- whose words are the person's: one test, asked by every part (S2 §5, §19) ----------
// A said line counts as the person's words when the person is its source, a writer's head in the
// state directory vouches for it (a line planted in log/ is nobody's words), no said.struck line
// takes it back, its origin is one the gate writes when it knows who spoke (a prompt's opening, or
// a terminal; lines from before origins were written carry none), and the words kept beside the
// log still hash to what the line recorded. A line logged pending (the transcript rung, built for
// no host) never counts: nothing the log can hold confirms it, and a kind the log does not know is
// not read as one.
const SPOKEN = new Set(['opening', 'terminal']);
const WORDS = /^log\/said\/[0-9A-HJKMNP-TV-Z]{26}\.txt$/;
// The sentence each refusal resting on a said line gives; `struck` is stage 2 §5's own.
export const NOT_HIS = {
  struck: 'That line was started by the host, not typed by the person; point to the person\'s ' +
    'own words.',
  unsure: 'Wink cannot tell that line holds the person\'s own words: nothing on record vouches ' +
    'for it as theirs; point to the person\'s own words.',
  changed: 'The person\'s words for that line were changed or removed after the gate kept them; ' +
    'point to the person\'s own words.',
};

// The IDs of said lines a said.struck line took back.
export const struckSaid = (lines) => new Set(lines
  .filter((l) => l.kind === 'said.struck')
  .map((l) => l.ref));

// Whether the words a said line names are still the bytes it recorded.
function wordsKept(folder, line) {
  const file = line.body?.file;
  if (typeof file !== 'string' || !WORDS.test(file)) return false;
  try {
    return sha256hex(readFileSync(join(folder, file))) === line.body.text_sha256;
  } catch {
    return false;
  }
}

// The one test: a function of a line that answers null when it counts as the person's, else why
// not, as a key of NOT_HIS.
export function personsJudge(folder, state, lines) {
  const heads = readHeads(state, folder);
  const struck = struckSaid(lines);
  return (l) => {
    if (l?.kind !== 'said' || l.source !== 'user') return 'unsure';
    if (struck.has(l.id)) return 'struck';
    const origin = l.body?.origin;
    if (origin !== undefined && !SPOKEN.has(origin)) return 'unsure';
    if ((heads.get(l.writer)?.seq ?? 0) < l.seq) return 'unsure';
    return wordsKept(folder, l) ? null : 'changed';
  };
}

// The said line `id` when it counts as the person's words, else null.
export function personsLine(folder, state, id, lines = readAll(folder)) {
  const line = lines.find((l) => l.kind === 'said' && l.id === id);
  return line && !personsJudge(folder, state, lines)(line) ? line : null;
}

// The person's newest words: the newest said line that counts, within one session when one is
// named, or null. wink_status's last_said and a record's default `said` both rest on it.
export function newestSaid(folder, state, lines, session) {
  const why = personsJudge(folder, state, lines);
  return lines.findLast((l) => l.kind === 'said' &&
    (session === undefined || l.body?.session === session) &&
    !why(l)) ?? null;
}

// The paths of records written in a session that read outside content and not cleared since
// (stage 2 §9), as a Set. A mark and a clearing are taken in the order of the merged log, as
// readAll gives it, so the status answer, the board, a premise and the assembler judge alike.
export function unclearedTainted(lines) {
  const marked = new Set();
  for (const l of lines) {
    const path = l.body?.path;
    if (typeof path !== 'string') continue;
    if (l.kind === 'record.written' && l.body.tainted === true) marked.add(path);
    if (l.kind === 'cleared') marked.delete(path);
  }
  return marked;
}

// Proposals of a decision still open (the owner's answer 16, built in pack/work/waiting.mjs): each
// one wink_record made, oldest first, unless a decision made after it names it, or answers the same
// question in its idea (the same options), which settles it. Read here, from the lines alone, so
// the runner's end, the status answer and the board judge alike.
export function openProposals(lines) {
  const made = lines.filter((l) => l.kind === 'record.written' && l.body?.by === 'wink_record');
  return made.filter((p, i) => p.body.type === 'proposal' &&
    !made.slice(i + 1).some((l) => l.body.type === 'decision' &&
      (l.body.proposal === p.ref || l.body.question_sha256 === p.body.question_sha256)));
}

// The first fault in one file's chain, or null.
function chainFault(f) {
  let prev = ZEROS;
  for (const l of f.lines) {
    const where = `line ${l.n}`;
    if (!l.obj || typeof l.obj !== 'object') return `${where} is not JSON`;
    const { hash, ...rest } = l.obj;
    try {
      if (canonical(l.obj) !== l.raw) return `${where} is not in canonical bytes`;
      if (hash !== hashOf(rest)) return `${where} does not match its own hash`;
    } catch (err) {
      return `${where} holds a value the log does not allow (${err.message})`;
    }
    const body = l.obj.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return `${where} carries no body, or a body that is not an object, as every line must`;
    }
    if (l.obj.prev !== prev) return `${where} does not follow the line before it`;
    if (l.obj.seq !== l.n) return `${where} says it is number ${l.obj.seq}`;
    if (l.obj.writer !== f.writer) return `${where} names another writer`;
    prev = hash;
  }
  return null;
}

// Checks every chain against its head. `broken` lists what fails; `notes` what is only worth
// saying.
export function verify(folder, state) {
  const heads = readHeads(state, folder);
  const files = [], broken = [], notes = [], all = [];
  for (const file of logFiles(folder)) {
    const f = readFile(file);
    all.push(...f.lines.map((l) => l.obj).filter((o) => o && typeof o === 'object'));
    const name = basename(file);
    const head = heads.get(f.writer);
    heads.delete(f.writer);
    const fault = chainFault(f);
    let problem = fault && `${name}: ${fault}.`;
    if (!problem && head === null) {
      problem = `${name}: its head in the state directory cannot be read.`;
    }
    if (!problem && head && !(Number.isSafeInteger(head.seq) && head.seq >= 1)) {
      problem = `${name}: its head in the state directory is damaged: ` +
        'it does not give the number of the last line written, so the end of the file cannot be ' +
        'checked.';
    }
    if (!problem && head && f.lines.length < head.seq) {
      problem = `${name} holds ${f.lines.length} whole lines, ` +
        `but its head says ${head.seq}: lines were cut away.`;
    }
    if (!problem && head && f.lines[head.seq - 1].obj.hash !== head.hash) {
      problem = `${name}: line ${head.seq} is not the line its head recorded.`;
    }
    if (problem) broken.push(problem);
    if (f.torn) {
      notes.push(`${name} ends in a torn tail: ` +
        'part of a line left by a writer that stopped mid-append. ' +
        'It is skipped, and the chain before it is whole.');
    }
    if (head === undefined && f.lines.length) {
      notes.push(`${name} has no head in the state directory, so a cut at its end would not show.`);
    }
    files.push({ file: name, lines: f.lines.length, torn: f.torn, verifies: !problem });
  }
  for (const [writer, head] of heads) {
    if (head) {
      broken.push(`${writer}.jsonl is missing, though its head says it held ${head.seq} lines.`);
    }
  }
  // A kept blob is named by the hash of its bytes; one that no longer matches was changed after
  // Wink kept it.
  const blobs = join(folder, 'log', 'blobs');
  const kept = existsSync(blobs)
    ? readdirSync(blobs).filter((n) => BLOB.test(n)).sort()
    : [];
  for (const name of kept) {
    if (sha256hex(readFileSync(join(blobs, name))) !== name) {
      broken.push(`log/blobs/${name}: its bytes no longer match its name, ` +
        'so the version it kept was changed after Wink kept it.');
    }
  }
  broken.push(...namedFaults(folder, all), ...simulatedFaults(all));
  return { clean: broken.length === 0, files, broken, notes };
}

// Stage 6 (§7): an act simulated under a dry run sent nothing, so no later effect line may say it
// went (dispatched, confirmed, and the rest), and no undo may name it.
function simulatedFaults(lines) {
  const effects = lines.filter((l) => l.kind === 'effect' && typeof l.body?.key === 'string');
  const simulated = new Set(effects
    .filter((l) => l.body.state === 'simulated')
    .map((l) => l.body.key));
  const after = new Set();
  return effects.flatMap((l) => {
    const { key, state, undoes } = l.body;
    const was = after.has(key);
    if (state === 'simulated') after.add(key);
    if (simulated.has(undoes)) {
      return [`effect line ${l.id} undoes ${undoes}, which was only simulated and never sent.`];
    }
    if (!was || state === 'simulated') return [];
    return [`effect line ${l.id} says ${state} for ${key}, ` +
      'which was only simulated under a dry run and can never be sent.'];
  });
}

// Stage 3 (§5, §6): a kept version or the person's words that a line names must be there, unless
// a record.deleted line names it; a same_as line pairs two IDs of one type, in one of three states.
// Stage 4 (§4): a run's prompt and arguments are kept as blobs; a run.ended points at its start.
const NAMES_BLOB = {
  'record.written': ['file_sha256', 'plan_sha256', 'output_sha256', 'prev_sha256'],
  'claim.closed': ['why_sha256'],
  'run.started': ['prompt_sha256', 'args_sha256'],
};
function namedFaults(folder, lines) {
  const excused = new Set(lines
    .filter((l) => l.kind === 'record.deleted')
    .flatMap((l) => [
      ...[l.body?.blobs ?? []].flat().map((b) => `log/blobs/${b}`),
      ...[l.body?.files ?? []].flat(),
    ]));
  // An assumption's ID lives only in its decision's premises (S3 §3), so its type is read from
  // there.
  const typeOf = (id) =>
    lines.find((l) => l.kind === 'record.written' && l.ref === id)?.body?.type ??
    lines.find((l) => l.id === id)?.kind ??
    (lines.some((l) => l.kind === 'record.written' &&
      [l.body?.premises].flat().some((p) => p?.id === id)) ? 'assumption' : undefined);
  return lines.flatMap((l) => {
    const named = [
      ...(NAMES_BLOB[l.kind] ?? [])
        .map((k) => l.body?.[k])
        .filter((h) => BLOB.test(h))
        .map((h) => `log/blobs/${h}`),
      ...(l.kind === 'said' ? [l.body?.file] : []),
    ];
    const out = named
      .filter((p) => typeof p === 'string' && !excused.has(p) && !existsSync(join(folder, p)))
      .map((p) => `${p} is missing, though line ${l.id} names it ` +
        'and no record.deleted line says it was deleted.');
    if (l.kind === 'run.ended' && !lines.some((s) => s.kind === 'run.started' && s.id === l.ref)) {
      out.push(`run.ended line ${l.id} points at ${l.ref}, which is no run.started line.`);
    }
    if (l.kind !== 'same_as') return out;
    const { a, b, state } = l.body ?? {};
    if (!['pending', 'confirmed', 'rejected'].includes(state)) {
      out.push(`same_as line ${l.id} gives the state ${JSON.stringify(state)}; ` +
        'a pair is pending, confirmed or rejected.');
    }
    if (!typeOf(a) || typeOf(a) !== typeOf(b)) {
      out.push(`same_as line ${l.id} pairs ${a} (${typeOf(a) ?? 'unknown'}) ` +
        `with ${b} (${typeOf(b) ?? 'unknown'}); ` +
        'only two records of one type can be the same thing.');
    }
    return out;
  });
}
