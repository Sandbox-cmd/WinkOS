// The gate's side of standing work (S6 §2, §3, §11): what pack/attend/ may not do for itself.
// Claims in the state directory (ctx.claim); the duties and interests whose present bytes are the
// ones the person approved on the board, and those still waiting for that approval; an adapter's
// poll; and the minute timer that ticks attend inside a live gate. It decides no allow, knock or
// deny: matching, firing and planning are pack/attend/'s, and its acts go through act.mjs.

import {
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { Plain } from './paths.mjs';
import { sha256hex } from './canonical.mjs';
import { isApproved, readPolicy } from './anchor.mjs';
import { KIT, parseRecord } from './folder.mjs';
import { readAll } from './log.mjs';
import { onRecord } from './act.mjs';
import { accountOf, readSecret, unavailable } from './secret.mjs';
import {
  parseSources,
  parseTrigger,
  phraseIn,
  standingProblem,
  wild,
} from '../../attend/triggers.mjs';

const MINUTE = 60_000;
// a claim's name inside the state directory: parts of letters, digits, dot, dash and underscore,
// none starting with a dot, so it cannot leave the directory
const CLAIM = /^[A-Za-z0-9_-][\w.-]*(\/[A-Za-z0-9_-][\w.-]*)*$/;
const KINDS = { duties: 'duty', interests: 'interest' };
const ls = (d) => {
  try {
    return readdirSync(d).sort();
  } catch {
    return [];
  }
};
const quiet = (fn) => {
  try {
    return fn();
  } catch {
    return null;
  }
};

// Whether a process runs. A claim whose text is not yet a process ID is still being written, so
// it counts as held.
function alive(text) {
  const pid = Number(text);
  if (!(pid > 0)) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

// One create that fails if the file exists, holding this process's ID.
function create(file) {
  try {
    writeFileSync(file, String(process.pid), { flag: 'wx' });
    return true;
  } catch (err) {
    if (err.code === 'EEXIST') return false;
    throw err;
  }
}

// ctx.claim (S6 §3): true when this process made <state>/<name>, false when it was there. With
// takeOver, a claim whose process no longer runs is replaced: it is renamed away first, which only
// one process can do, and put back if what was renamed is not the claim that was read, so a live
// claim is never taken. Whether a claim may be taken over (no duty.fired line for it) is the
// caller's to judge.
export function claim(state, name, { takeOver = false } = {}) {
  if (typeof name !== 'string' || !CLAIM.test(name)) {
    throw new Plain('A claim is named by a path inside the state directory, such as fired/<hash>.');
  }
  const file = join(state, ...name.split('/'));
  mkdirSync(dirname(file), { recursive: true });
  if (create(file)) return true;
  const held = quiet(() => readFileSync(file, 'utf8'));
  if (!takeOver || held === null || alive(held)) return false;
  const gone = `${file}.${process.pid}.gone`;
  try {
    renameSync(file, gone);
  } catch {
    return false; // another process took it over first
  }
  const was = quiet(() => readFileSync(gone, 'utf8'));
  if (was !== held) quiet(() => linkSync(gone, file));
  quiet(() => unlinkSync(gone));
  return was === held && create(file);
}

// Every duty and interest file under projects/*/duties/ and projects/*/interests/ (S6 §2): its
// path, bytes' hash, header (null when it does not parse) and body; `approved` while its present
// bytes are the ones in policy.json, `edited` when policy.json holds other bytes for it, and
// `ended` when a standing.ended line names its ID.
export function standingFiles(dir, state, lines = readAll(dir)) {
  const ended = new Set(lines.filter((l) => l.kind === 'standing.ended').map((l) => l.ref));
  const policy = readPolicy(state);
  const out = [];
  for (const project of ls(join(dir, 'projects'))) {
    for (const [folder, kind] of Object.entries(KINDS)) {
      for (const name of ls(join(dir, 'projects', project, folder))) {
        if (!name.endsWith('.md')) continue;
        const path = `projects/${project}/${folder}/${name}`;
        const file = join(dir, path);
        const bytes = quiet(() => readFileSync(file));
        if (!bytes) continue;
        const rec = quiet(() => parseRecord(bytes.toString('utf8'), path));
        const sha256 = sha256hex(bytes);
        const approved = isApproved(state, file, sha256);
        const before = policy[quiet(() => realpathSync(file))];
        const header = rec && Object.fromEntries(rec.header);
        out.push({
          kind,
          path,
          file,
          sha256,
          header,
          body: rec?.body ?? null,
          approved,
          edited: !approved && typeof before === 'string',
          ended: Boolean(header?.id) && ended.has(header.id),
        });
      }
    }
  }
  return out;
}

// When the present approval of a standing file was made (rulings while the pieces were built: an
// arrival is judged against the duties approved when it arrived): the board's policy.approved line
// for exactly these bytes, on record; else, for an approval the board did not log, the time
// policy.json was last written, which is never earlier than the approval.
function approvedAt(state, vouched, path, sha256) {
  const line = vouched.findLast((l) => l.kind === 'policy.approved' &&
    l.source === 'user' &&
    l.body?.path === path &&
    l.body?.file_sha256 === sha256);
  if (line) return Date.parse(line.at);
  return quiet(() => statSync(join(state, 'policy.json')).mtimeMs) ?? 0;
}

// What the gate hands pack/attend/ (S6 §11): the approved duties and interests, not ended, each as
// { ...its header, path, sha256, body, approved_at }. A file of the wrong type in a folder is not
// one. approved_at is in milliseconds.
export function approvedStanding(dir, state, lines = readAll(dir)) {
  const vouched = onRecord(dir, state, lines);
  const live = standingFiles(dir, state, lines)
    .filter((f) => f.approved && !f.ended && f.header?.type === f.kind)
    .map((f) => ({ kind: f.kind, ...f.header, path: f.path, sha256: f.sha256, body: f.body,
      approved_at: approvedAt(state, vouched, f.path, f.sha256) }));
  return {
    duties: live.filter((f) => f.kind === 'duty'),
    interests: live.filter((f) => f.kind === 'interest'),
  };
}

// The rulings (S6, "an outsider can choose when an approved duty fires", widened while the pieces
// were built): a duty whose trigger is a tool's arrivals or a file, with or without a phrase,
// fires when something outside chooses, so it needs a count limit and an expiry before it is
// approved. And a duty or interest the code cannot read is never approved: the sentence says
// what it must read (rulings after the real host). The sentence why not, or null.
export const OUTSIDE_TRIGGER = /^(from\s+(tool:\S+|file)(\s|$)|file\s)/;
export function approvalProblem(header) {
  const unread = standingProblem(header);
  if (unread) return `This cannot be approved, because Wink could never act on it. ${unread}`;
  if (header?.type !== 'duty' || !OUTSIDE_TRIGGER.test(String(header.trigger ?? '').trim())) {
    return null;
  }
  const counted = /^[1-9][0-9]*$/.test(header.limit_count ?? '');
  if (counted && !Number.isNaN(Date.parse(header.expires))) return null;
  return 'This duty fires when something outside Wink chooses (a tool\'s arrivals or a file), ' +
    'so it needs a limit_count and an expires before it can be approved.';
}

// The places an approved duty's file trigger or an approved interest's file sources watch, as the
// globs they are written in, inside the Wink folder (S6, rulings after the second round: a file a
// standing record watches is outside content where it lies, so a host's read of it marks the
// session and a run's shell may not read it).
export function watchedGlobs(dir, state, lines = readAll(dir)) {
  const { duties, interests } = approvedStanding(dir, state, lines);
  const fromDuty = duties.map((d) => quiet(() => parseTrigger(d.trigger)))
    .filter((t) => t?.kind === 'file')
    .map((t) => t.path);
  const fromInterest = interests.flatMap((i) => parseSources(i.sources))
    .filter((s) => s.kind === 'file')
    .map((s) => s.path);
  return [...new Set([...fromDuty, ...fromInterest])];
}

// Whether a path inside the folder (`at`, with / between parts, '' for the folder itself) lies in
// what a glob watches: a file it names, or, for a search, a folder at or above one it names.
export function watches(glob, at, { search = false } = {}) {
  const g = glob.split('/');
  const p = at === '' ? [] : at.split('/');
  if (p.length > g.length) return false;
  if (p.length < g.length && !search) return false;
  return p.every((part, i) => wild(g[i], part));
}

// What a run's shell may not read for each watched glob: the folder above its first part with a *,
// or, where that is the Wink folder itself or holds the idea's own folder, the files it names now.
export function watchedRoots(dir, globs, ideaDir = null) {
  const own = ideaDir ? `${ideaDir}/` : null;
  return [...new Set(globs.flatMap((glob) => {
    const parts = glob.split('/');
    const star = parts.findIndex((p) => p.includes('*'));
    const fixed = star < 0 ? parts : parts.slice(0, star);
    const root = join(dir, ...fixed);
    const tooWide = root === dir || (own !== null && own.startsWith(`${root}/`));
    return tooWide ? filesOf(dir, parts) : [root];
  }))];
}

// The files a glob names in the folder now, part by part.
function filesOf(dir, parts) {
  let found = [dir];
  for (const part of parts) {
    found = found.flatMap((at) => (part.includes('*')
      ? ls(at).filter((n) => !n.startsWith('.') && wild(part, n)).map((n) => join(at, n))
      : [join(at, part)]));
  }
  return found;
}

// The record under inbox/ of the arrival that fired a duty's queue line, or null (S6, rulings after
// the second round: a run is told which arrival fired it). Found from the duty.fired line on record
// whose outcome names the line's hash, then the newest inbox record holding that line's key: a path
// the gate made, never text from the arrival. A clock's or a typed line's firing has no record.
const RECORD = /^[0-9A-HJKMNP-TV-Z]{26}\.md$/;
export function arrivalOf(dir, state, lines, queueLine) {
  if (typeof queueLine !== 'string' || !queueLine) return null;
  const sha = sha256hex(Buffer.from(queueLine, 'utf8'));
  const fired = onRecord(dir, state, lines)
    .findLast((l) => l.kind === 'duty.fired' && l.body?.outcome?.line_sha256 === sha);
  const key = fired?.body?.key;
  if (typeof key !== 'string') return null;
  const text = (name) => readFileSync(join(dir, 'inbox', name), 'utf8');
  const keyOf = (name) => quiet(() => parseRecord(text(name)).header.get('key'));
  const name = ls(join(dir, 'inbox'))
    .filter((n) => RECORD.test(n))
    .findLast((n) => keyOf(n) === key);
  return name ? `inbox/${name}` : null;
}

// The phrases that make a typed prompt read as a standing wish (S6, rulings after the second
// round), a list the person can read: the folder's copy of the kit's file, else the pack's own.
// Each line is one phrase, matched case-folded as whole words (phraseIn); # lines are notes.
export const PHRASES = 'standing-phrases.txt';
export function phrasesFile(dir) {
  const copy = dir ? join(dir, 'kit', PHRASES) : null;
  return copy && quiet(() => statSync(copy).isFile()) ? copy : join(KIT, PHRASES);
}
export function standingPhrases(dir) {
  const text = quiet(() => readFileSync(phrasesFile(dir), 'utf8')) ?? '';
  return text.split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
}

// The one sentence the prompt hook adds when a typed prompt holds a phrase from the list: a hint,
// never a refusal, naming the phrase it found, and said as a condition, because a phrase can be in
// a message that asks for nothing standing. Null when none is found.
export function standingHint(dir, prompt) {
  const found = standingPhrases(dir).find((p) => phraseIn(p, prompt));
  if (!found) return null;
  return `Wink's gate: if this message asks for something done again and again (it says ` +
    `"${found}"), Wink keeps that in this folder as a duty the person approves on Wink's ` +
    'board, while the app\'s own scheduled tasks or hooks would run it outside Wink\'s gate, so ' +
    'open the winkos:wink-take-in skill for it; otherwise carry on as asked.';
}

// An adapter's poll (S6 §3, `tool:<name>`), which pack/attend/ asks for and may not call itself:
// the tool's manifest from the kit, its credential read as an act's is, and poll(call, secret).
// Answers an array; anything else, or a poll that outlasts the manifest's timeout_seconds,
// answers []. A tool with no poll, or no credential, is refused in a plain sentence.
export async function poll(ctx, name) {
  const manifest = /^[a-z][a-z0-9-]*$/.test(String(name)) &&
    quiet(() => JSON.parse(readFileSync(join(KIT, 'tools', `${name}.json`), 'utf8')));
  if (!manifest) throw new Plain(`Wink has no tool called ${name} to look at.`);
  const adapter = await import(`../../reach/${name}.mjs`);
  if (typeof adapter.poll !== 'function') {
    throw new Plain(`${name} has nothing to look at: its adapter has no poll.`);
  }
  const needs = manifest.credential && manifest.credential !== 'none';
  const secret = needs ? await readSecret(manifest.credential, ctx.env).catch(() => null) : null;
  if (needs && !secret) throw new Plain(unavailable(accountOf(manifest.credential) ?? name));
  const call = {
    verb: 'poll',
    target: manifest.scheme ?? `${name}:`,
    home: ctx.state,
    folder: ctx.folder().dir,
  };
  const ms = (Number(manifest.timeout_seconds) > 0 ? Number(manifest.timeout_seconds) : 30) * 1000;
  const late = new Promise((r) => setTimeout(r, ms, []).unref());
  const items = await Promise.race([adapter.poll(call, secret), late]);
  return Array.isArray(items) ? items : [];
}

// One tick of pack/attend/ (S6 §3): the service calls it each minute with service: true, and the
// minute timer below with service: false. It never throws: a plain refusal (no folder yet, a
// piece not built) stays quiet, any other fault is one line on stderr; it answers the tick's own
// answer, or null.
export async function tickOnce(ctx, { now = Date.now(), service = false } = {}) {
  try {
    const attend = await import('../../attend/index.mjs');
    return await attend.tick(ctx, { now, service });
  } catch (err) {
    if (!(err instanceof Plain)) {
      process.stderr.write(`wink: the minute's standing work faulted: ${err?.message ?? err}\n`);
    }
    return null;
  }
}

// The minute timer of a live gate (S6 §3, "Who ticks"): each minute while the gate runs, one tick
// of pack/attend/ with a context of its own (`make()`, made once), which names no session, so a
// duty's act is never taken for the session's. A tick still running skips the next; it is never
// awaited by a hook or a tool call, and nothing it throws reaches the gate: a plain refusal (no
// folder yet, a piece not built) stays quiet, and any other fault goes to stderr.
export function minuteTimer(make, ms = MINUTE) {
  let ctx = null;
  let busy = false;
  const beat = async () => {
    if (busy) return;
    busy = true;
    try {
      ctx ??= make();
      await tickOnce(ctx, { now: Date.now(), service: false });
    } catch (err) {
      // make() itself refused: no folder yet
      if (!(err instanceof Plain)) {
        process.stderr.write(`wink: the minute's standing work faulted: ${err?.message ?? err}\n`);
      }
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(beat, ms);
  timer.unref();
  return {
    stop() {
      clearInterval(timer);
      ctx?.close();
    },
  };
}
