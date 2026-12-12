// The thinking page, a beta (the owner's answers 22 to 25, stages/OWNER-ANSWERS-2026-12-11.md;
// stages/9-beta-thinking/CONTRACT.md): the gate's part, and the one place that judges whether the
// person asked for it. Off always: no setting turns it on. It starts in two ways, each the person
// asking. Through the gate, by wink_record with op page (which the skill wink-think-page and plain
// words both reach): only in the long-running gate a host session runs, never in a run Wink's
// runner started, and only when the person's newest typed line in that session, by the log's one
// test (newestSaid), holds a phrase of kit/think-page-phrases.txt. From a terminal, by `wink
// think`: only outside a shell Claude Code started. Either way an idea must exist, and its spark
// must still count as the person's words. Nothing the page sends is ever the person's words to
// Wink: the page writes no said line, closes no thinking and answers no knock. The page's own part,
// pack/beta/thinking/, is loaded only once a start is allowed.

import { readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fingerprint } from './canonical.mjs';
import { KIT, parseRecord } from './folder.mjs';
import { newestSaid, personsLine, readAll } from './log.mjs';
import { Plain } from './paths.mjs';
import { runStarts } from './runlines.mjs';
import { ideasStatus } from '../../work/ideas.mjs';

// What leaves the machine while the page runs, said once when it starts: in the terminal, in the
// model's answer, on the page itself and in the check-up.
export const LEAVES = 'While the thinking page runs, search words made from your idea go to web ' +
  'search and to Wikimedia Commons, and the pages it quotes are opened from this Mac.';

// The refusals, in the words the person or the model reads.
const NOT_ASKED = 'Not started: the thinking page is a beta, off unless asked for, and it starts ' +
  'only when the person asks for it in the line they typed last (words such as "thinking page", ' +
  'listed in kit/think-page-phrases.txt, or the skill wink-think-page called by name); their ' +
  'newest line does not. Keep thinking the idea through in the terminal.';
const ONLY_HOST = 'Only the gate the host runs starts the thinking page, so wink call cannot; ' +
  'the person types wink think in a terminal of their own.';
const RUNNER = 'Not started: this is a run Wink\'s runner started, with nobody watching, and the ' +
  'thinking page, a beta, starts only for the person, when they ask for it.';
const SHELL = 'wink think starts the thinking page, a beta, only from your own terminal, ' +
  'not from a shell Claude Code started: type it in a terminal of yours, or ask Claude for ' +
  'the thinking page in your own words.';
const NO_IDEA = 'There is no idea yet to think through on the page: an idea begins with a ' +
  'line you type in Claude, which Wink keeps as its spark.';
const STRUCK = 'That idea\'s spark is not the person\'s own typed words (the app started that ' +
  'line), so the thinking page does not open on it.';
const OPENED = 'that the page opened in their browser.';
const UNOPENED = 'that no browser opened from here: they end it with wink think stop and start ' +
  'it again with wink think in a terminal, which prints its address.';
const RUNS = (r) => `A thinking page already runs (on ${r.name ?? r.idea}); it ends when you ` +
  'say go on it, type wink think stop in a terminal, or leave it for ten minutes.';

// The phrase list: the folder's own copy under kit/ when it has one, else the pack's.
const FILE = 'think-page-phrases.txt';
export function pagePhrasesFile(dir) {
  const copy = dir ? join(dir, 'kit', FILE) : null;
  try {
    if (copy && statSync(copy).isFile()) return copy;
  } catch {
    // no copy in this folder: the pack's list
  }
  return join(KIT, FILE);
}
// Words as the list reads them: capital letters ignored, apostrophes dropped ("don't" is "dont"),
// anything else not a letter or a digit a space.
const words = (s) => String(s ?? '').toLowerCase()
  .replace(/['’]/g, '')
  .replace(/[^\p{L}\p{N}]+/gu, ' ')
  .trim()
  .split(' ')
  .filter(Boolean);

// The list's rows: its phrases; the words that, standing a few words before a phrase, take the
// ask back ("not:"); and how many words before count ("within:").
function pageList(dir) {
  const rows = readFileSync(pagePhrasesFile(dir), 'utf8').split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
  const tagged = (tag) => rows.filter((l) => l.startsWith(`${tag}:`))
    .flatMap((l) => words(l.slice(tag.length + 1)));
  const within = Number(tagged('within')[0]);
  return {
    phrases: rows.filter((l) => !/^(not|within):/.test(l)),
    not: new Set(tagged('not')),
    within: Number.isSafeInteger(within) && within >= 0 ? within : 5,
  };
}
export const pagePhrases = (dir) => pageList(dir).phrases;

// Whether words ask for the page: no question mark, and a phrase of the list as whole words with
// none of the "not:" words in the few words before it.
function asksIn(dir, text) {
  if (String(text ?? '').includes('?')) return false;
  const { phrases, not, within } = pageList(dir);
  const w = words(text);
  return phrases.map(words).filter((p) => p.length).some((p) => w.some((_, i) =>
    p.every((x, k) => w[i + k] === x) &&
    !w.slice(Math.max(0, i - within), i).some((x) => not.has(x))));
}

// The one test: the person's newest typed line in the session (or in the folder, with none
// named), by the log's one test, when it asks for the page; else null.
export function askingLine(dir, state, lines, session) {
  const said = newestSaid(dir, state, lines, session ?? undefined);
  if (!said) return null;
  let text = '';
  try {
    text = readFileSync(join(dir, said.body.file), 'utf8');
  } catch {
    return null;
  }
  return asksIn(dir, text) ? said : null;
}

// The one sentence the prompt hook adds when a typed line asks for the page: a hint, deciding
// nothing, since wink_record still asks the one test above.
export function pageHint(dir, prompt) {
  if (!asksIn(dir, String(prompt ?? ''))) return null;
  return 'Wink\'s gate: this message asks for the thinking page, a beta. To start it, call ' +
    'wink_record with op page and the idea (the newest idea when none is named), then tell the ' +
    'person in one line what its answer gives as leaves; if it refuses, say why in a line.';
}

// The idea to open: one named by its ID or its exact name (case ignored), else the newest spark's.
// Answers { id, name, path, spark } or throws a plain refusal.
function ideaFor(dir, state, lines, given) {
  const sparks = lines.filter((l) => l.kind === 'record.written' && l.body?.by === 'wink_record' &&
    l.body.type === 'spark');
  if (!sparks.length) throw new Plain(NO_IDEA);
  const ideas = ideasStatus(dir);
  const want = typeof given === 'string' ? given.trim().toLowerCase() : '';
  const newest = dirname(sparks.at(-1).body.path);
  const found = want
    ? ideas.find((i) => i.id.toLowerCase() === want || String(i.name).toLowerCase() === want)
    : ideas.find((i) => i.path === newest);
  if (!found) {
    throw new Plain(`No one idea is called ${JSON.stringify(given)}; give an idea's ID or its ` +
      'name exactly, or nothing for the newest idea.');
  }
  const line = sparks.findLast((l) => l.body.path === `${found.path}/spark.md`);
  if (!line || !personsLine(dir, state, line.body.said, lines)) throw new Plain(STRUCK);
  const text = readFileSync(join(dir, found.path, 'spark.md'), 'utf8');
  return { ...found, spark: parseRecord(text).body };
}

// Starts the page on an idea, opens it in the person's browser unless WINK_NO_BROWSER is set,
// and logs the start. Answers { idea, name, address, opened, pid }.
async function begin(ctx, dir, idea, { asked, session }) {
  const page = await import('../../beta/thinking/launch.mjs');
  const now = page.running(ctx.state);
  if (now) throw new Plain(RUNS(now));
  const started = await page.start({
    folder: dir,
    state: ctx.state,
    env: ctx.env,
    idea: { id: idea.id, name: idea.name, path: idea.path, spark: idea.spark },
    session,
  });
  ctx.log({
    source: 'gate',
    stamp: 'happened',
    kind: 'beta.thinking.started',
    ref: idea.id,
    body: { asked, session: session ?? null, pid: started.pid },
  });
  const browse = async (at) => (await import('./board.mjs')).launch(at);
  const opened = ctx.env.WINK_NO_BROWSER === '1' ? false : await browse(started.address);
  return { ...started, idea: idea.id, name: idea.name, opened, page };
}

// A refusal of op page, logged as a call the gate refused, then thrown in its plain words.
function refuse(ctx, dir, args, why) {
  if (dir) {
    ctx.log({
      source: 'model',
      stamp: 'happened',
      kind: 'host.call',
      body: {
        tool: 'wink_record',
        op: 'page',
        idea: typeof args.idea === 'string' ? args.idea : null,
        input_sha256: fingerprint(args),
        verdict: 'deny',
        reason: why,
        session: ctx.session ?? null,
      },
    });
  }
  throw new Plain(why);
}

// wink_record, op page: the model starts the page, only on the person's asking.
export async function pageOp(args, ctx) {
  if (args.idea !== undefined && typeof args.idea !== 'string') {
    throw new Plain('idea must be a string.');
  }
  const { dir } = ctx.folder();
  if (!ctx.served) refuse(ctx, dir, args, ONLY_HOST);
  const lines = readAll(dir);
  const session = ctx.session ?? null;
  if (session && runStarts(dir, ctx.state, lines).some((l) => l.body?.session === session)) {
    refuse(ctx, dir, args, RUNNER);
  }
  const said = askingLine(dir, ctx.state, lines, session);
  if (!said) refuse(ctx, dir, args, NOT_ASKED);
  const idea = ideaFor(dir, ctx.state, lines, args.idea);
  const out = await begin(ctx, dir, idea, { asked: said.id, session });
  // the session's end ends the page this gate started (wink.mjs, the gate's stop), with the
  // part already loaded, since a gate stopping by a signal leaves no time to load it
  const ending = { pid: out.pid, wait: false };
  ctx.pageEnd = () => out.page.stop(ctx.state, 'the session ended', ending);
  return {
    page: 'started',
    idea: out.idea,
    name: out.name,
    page_opened: out.opened,
    leaves: `Beta: ${LEAVES}`,
    say: `Tell the person in one line what leaves says, and ${out.opened ? OPENED : UNOPENED} ` +
      'It is a beta. A go on the page ends the page and starts nothing: when it ends, read the ' +
      'outcome it left in the idea\'s thinking-page folder, tell them in three short lines what ' +
      'came out, and wait for their go typed here.',
  };
}

const HELP = [
  'wink think: the thinking page, a beta. A live page in your browser where several voices of',
  'Claude think one idea through in small pieces: rival directions, pictures, photographs and',
  'quotes checked against real pages. It is off unless you ask, and it may change or go.',
  '',
  '  wink think               the page on your newest idea',
  '  wink think <idea>        the page on an idea, by its ID or its name',
  '  wink think stop          ends it (so do a go on the page, and ten quiet minutes)',
  '',
  'In Claude you can also ask for "the thinking page", or call the skill wink-think-page.',
  `Beta: ${LEAVES}`,
  'Nothing typed or clicked on the page counts as your words: Wink makes nothing for the idea',
  'until you type go in Claude.',
].join('\n');

// `wink think`, typed in a terminal: answers the exit code (0 started or stopped, 2 refused).
export async function terminal(args, ctx, say) {
  if (args[0] === '--help' || args[0] === 'help') {
    say(HELP);
    return 0;
  }
  if (ctx.env.CLAUDECODE || ctx.env.CLAUDE_CODE_ENTRYPOINT) throw new Plain(SHELL);
  if (args[0] === 'stop' && args.length === 1) {
    const page = await import('../../beta/thinking/launch.mjs');
    const stopped = await page.stop(ctx.state, 'stopped');
    say(stopped
      ? 'Stopped the thinking page and every voice it started; what came out is in the idea\'s ' +
        'thinking-page folder.'
      : 'No thinking page is running.');
    return 0;
  }
  const { dir } = ctx.folder();
  const lines = readAll(dir);
  const idea = ideaFor(dir, ctx.state, lines, args.join(' ') || undefined);
  const out = await begin(ctx, dir, idea, { asked: 'terminal', session: null });
  say(`Beta: ${LEAVES}`);
  say(`${out.opened ? 'Opened' : 'Started'} the thinking page on ${out.name} at ${out.address}` +
    `${out.opened ? ' in your browser' : ''}. A go typed on the page ends it; Wink makes nothing ` +
    'for the idea until you type go in Claude. To end it now: wink think stop.');
  return 0;
}
