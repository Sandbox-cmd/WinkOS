// The thinking step (the owner's answers 18 and 23: "Every new idea, until I say go"; "Think in
// the terminal first"). A spark opens its idea's thinking: a record, thinking.md beside the spark,
// which wink_record alone writes and the model adds to with op think as the talk goes on, stamped
// as the model's own (guessed). While it is open nothing is made for the idea: wink_record makes
// no branch and no attempt in it (holdForThinking), and the hook holds the host's own writes, shell
// and reaches outside (pack/gate/lib/hook.mjs). It closes only by op go, and only when the person's
// newest typed line, by the log's one test (personsJudge, through newestSaid), came after the
// thinking was first shown and says go by the phrase list in kit/go-phrases.txt. A spark made in a
// run Wink's runner started opens none, a runner's run is never held, and an idea from before this
// change has no thinking record: none of them is held.

import { readFileSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fingerprint } from '../gate/lib/canonical.mjs';
import { formatRecord, KIT, parseRecord } from '../gate/lib/folder.mjs';
import { now } from '../gate/lib/ids.mjs';
import { newestSaid } from '../gate/lib/log.mjs';
import { Plain } from '../gate/lib/paths.mjs';
import { runStart } from '../gate/lib/runlines.mjs';
import { fill, header, need, put, save } from './records.mjs';

// The refusals, each in the words the model reads and passes on.
export const NOT_YET = 'Not yet: the person has not said go on this idea, so Wink makes nothing ' +
  'for it while it is being thought through. Show them your thinking in a few short lines (keep ' +
  'it with wink_record, op think, and the idea) and stop; once they type go, call wink_record ' +
  'with op go and the idea, then begin.';
const NOT_SHOWN = 'Wink has not kept any thinking on this idea yet, so the person has not seen ' +
  'it: keep it with wink_record, op think, show it to them in the terminal, and wait for their ' +
  'reply.';
const NOT_AFTER = 'The person has typed nothing since Wink showed its thinking, so their go is ' +
  'not given yet: a line typed before the thinking was shown never counts. Wait for their reply.';
const NOT_GO = 'The person\'s newest line does not say go, so the thinking stays open: answer ' +
  'what they said in a few short lines (a choice of theirs is recorded as their decision) and ' +
  'wait. Only their own typed go, after they read the thinking, begins the making.';
const CLOSED = 'The thinking on this idea is closed: the person said go. Record what follows ' +
  'as branches, attempts and decisions.';
const NONE = 'This idea has no thinking record (it began before Wink thought ideas through ' +
  'first), so nothing waits for a go: work it as before.';

// The lines wink_record logged about thinking records, oldest first.
const thinkingLines = (lines) => lines.filter((l) => l.kind === 'record.written' &&
  l.body?.by === 'wink_record' &&
  l.body.type === 'thinking');

// Every idea whose thinking is open, as { idea, path, ref, session, shown }: the idea's ID and
// folder, the thinking record's ID, the session its spark came from, and the line that first kept
// what was shown (null until then).
export function openThinking(lines) {
  const mine = thinkingLines(lines);
  const closed = new Set(mine.filter((l) => l.body.thinking === 'closed').map((l) => l.ref));
  return mine.filter((l) => l.body.thinking === 'open' && !closed.has(l.ref)).map((l) => ({
    idea: basename(dirname(l.body.path)),
    path: dirname(l.body.path),
    ref: l.ref,
    session: l.body.session ?? null,
    shown: mine.find((s) => s.ref === l.ref && s.body.thinking === 'shown') ?? null,
  }));
}

// Whether a session is one Wink's runner started, which is never held.
const byRunner = (ctx, folder, session, lines) =>
  Boolean(session) && Boolean(runStart(folder, ctx.state, session, lines));

// A spark's thinking, opened with the idea: none in a run Wink's runner started. Answers its path,
// or null.
export function openFor(ctx, folder, lines, { dir, name, said }) {
  const session = lines.find((l) => l.kind === 'said' && l.id === said)?.body.session ?? null;
  if (byRunner(ctx, folder, session, lines)) return null;
  const text = formatRecord(header('thinking'), fill('thinking', { name }));
  return save(ctx, folder, `${dir}/thinking.md`, text, { thinking: 'open', session }).path;
}

// wink_record refuses to make a branch or an attempt in an idea whose thinking is open, except in
// a run Wink's runner started.
export function holdForThinking(args, ctx, folder, lines) {
  if (byRunner(ctx, folder, ctx.session, lines)) return;
  if (openThinking(lines).some((t) => t.idea === args.idea)) throw new Plain(NOT_YET);
}

// The thinking of the idea named, open, or a refusal saying why there is none to work on.
function openOf(args, lines) {
  need(args, ['idea'], `op ${args.op}`);
  const open = openThinking(lines).find((t) => t.idea === args.idea);
  if (open) return open;
  const any = thinkingLines(lines).some((l) => basename(dirname(l.body.path)) === args.idea);
  throw new Plain(any ? CLOSED : NONE);
}

// The record as wink_record last kept it, read back so a section can be added.
function current(folder, t) {
  const text = readFileSync(join(folder, t.path, 'thinking.md'), 'utf8');
  const { header: h, body } = parseRecord(text);
  return { h, body };
}

// op think: what the model showed the person, added under Shown with its time, stamped guessed.
export function think(args, ctx, folder, lines) {
  need(args, ['idea', 'thinking'], 'op think');
  const t = openOf(args, lines);
  const { h, body } = current(folder, t);
  const added = put(body, 'Shown', `${now()}\n${args.thinking.trim()}\n`, true);
  const made = save(ctx, folder, `${t.path}/thinking.md`, formatRecord(h, added), {
    thinking: 'shown',
  });
  return { ...made, idea: t.idea, thinking: 'open' };
}

// The phrase list: the folder's own copy under kit/ when it has one, else the pack's. Each phrase
// and each word on the "around:" line read as plain words.
const FILE = 'go-phrases.txt';
const words = (s) => s.toLowerCase()
  .replace(/['’]/g, '')
  .replace(/[^\p{L}\p{N}]+/gu, ' ')
  .trim()
  .split(' ')
  .filter(Boolean);
export function goPhrases(folder) {
  const copy = join(folder, 'kit', FILE);
  let file = join(KIT, FILE);
  try {
    if (statSync(copy).isFile()) file = copy;
  } catch {
    // no copy in this folder: the pack's list
  }
  const rows = readFileSync(file, 'utf8').split('\n').map((l) => l.trim());
  const kept = rows.filter((l) => l && !l.startsWith('#'));
  const around = kept.filter((l) => l.startsWith('around:'));
  return {
    phrases: kept.filter((l) => !l.startsWith('around:')).map(words).filter((p) => p.length),
    around: new Set(around.flatMap((l) => words(l.slice('around:'.length)))),
  };
}

// Whether a line says go: no question mark, and its words are phrases of the list and small words
// around them, at least one phrase. Read word by word, so "good" is not "go".
export function saysGo(text, { phrases, around }) {
  if (text.includes('?')) return false;
  const w = words(text);
  // reach[i]: -1 not reached, 0 reached by small words alone, 1 reached with a phrase
  const reach = new Array(w.length + 1).fill(-1);
  reach[0] = 0;
  for (let i = 0; i < w.length; i++) {
    if (reach[i] < 0) continue;
    if (around.has(w[i])) reach[i + 1] = Math.max(reach[i + 1], reach[i]);
    for (const p of phrases) {
      if (p.every((x, k) => w[i + k] === x)) reach[i + p.length] = 1;
    }
  }
  return reach[w.length] === 1;
}

// Why the person's newest line does not close the thinking, or null when it does: their newest
// typed line, by the log's one test, after the thinking was first shown, saying go.
function notGo(ctx, folder, lines, t) {
  if (!t.shown) return { why: NOT_SHOWN };
  const said = newestSaid(folder, ctx.state, lines);
  if (!said || lines.indexOf(said) < lines.indexOf(t.shown)) return { why: NOT_AFTER };
  const text = readFileSync(join(folder, said.body.file), 'utf8');
  return saysGo(text, goPhrases(folder)) ? { said } : { why: NOT_GO };
}

// op go: closes the thinking on the person's typed go, with that line as its basis, stamped said;
// refused otherwise, and the refusal logged as a call the gate refused.
export function goAhead(args, ctx, folder, lines) {
  const t = openOf(args, lines);
  const { why, said } = notGo(ctx, folder, lines, t);
  if (why) {
    ctx.log({
      source: 'model',
      stamp: 'happened',
      kind: 'host.call',
      body: {
        tool: 'wink_record',
        op: 'go',
        idea: t.idea,
        input_sha256: fingerprint(args),
        verdict: 'deny',
        reason: why,
        session: ctx.session ?? null,
      },
    });
    throw new Plain(why);
  }
  const { h, body } = current(folder, t);
  const closed = put(body, 'Go', `The person said go (said ${said.id}), ${now()}.`);
  const made = save(ctx, folder, `${t.path}/thinking.md`, formatRecord(h, closed), {
    thinking: 'closed',
    go: said.id,
  }, { source: 'user', stamp: 'said' });
  return { ...made, idea: t.idea, thinking: 'closed', go: said.id };
}
