// What a run was shown (S3 §7): the manifest entry for each hook event, typed skills and
// instruction files among them; the runs list; and one run's page in sentences. The gate's own
// share is in pack/gate/lib/runs.mjs (ctx.shown, the running hash, shown_before): only the gate
// writes log/runs/.
//
// Exports (fixed here; a later piece replaces the bodies, never the names or arguments):
//   entryFor(event, folder)       -> { agent, what, name, path, chars, sha256 }, or null for an
//                                    event that adds none; ctx.shown adds `at` and `turn`. A path
//                                    outside the folder makes an `outside` entry with no name and
//                                    no path.
//   runsList(folder, lines)       -> sessions newest first: [{ session, writers, at, opening,
//                                    ideas, quiet }]
//   runPage(folder, lines, writer) -> the page in sentences, as text: the board's /runs/<writer>,
//                                    and the file index/runs/<writer>.md written when the gate
//                                    stops
//   runsPage(writer)              -> { board, file }: the runs_page every wink_status answer
//                                    carries
//
// No content enters an entry: never what a tool returned, Grep's pattern, what the person typed
// after a skill's name, or a compaction's summary; only names, paths inside the folder, sizes and
// hashes.

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { sha256hex } from '../gate/lib/canonical.mjs';
import { ideasStatus } from '../work/ideas.mjs';
import { read } from './claims.mjs';

const WRITES = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
// a larger file is named but not measured, so a hook stays well within its 5 seconds
const BIG = 8 * 1024 * 1024;
const RUN = /^[0-9A-HJKMNP-TV-Z]{26}\.jsonl$/;
// the manifest's words for a file given, named, opened, searched or written
const TOUCHED = new Set(['record', 'pointer', 'profile', 'read', 'search', 'outside', 'wrote']);
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const PAGES = new Map([
  ['state.md', 'the state page'],
  ['brief.md', 'the brief'],
  ['spark.md', 'the spark'],
]);
const CAVEATS = "A helper's reads are marked as its own, " +
  'and a message sent while Wink works can arrive before the reads the earlier one asked for, ' +
  'so "while you were on" a message does not mean "because of" it. ' +
  'Instruction files loaded when the session started are never seen by Wink, ' +
  'because they load before any hook of the pack exists.';
const NOT_SEEN = "Not seen by Wink: the app's own instructions and other plugins, " +
  'which descriptions reached the model, files named with @, ' +
  'the conversation and its summaries, and anything read through the shell.';

// A host's word, kept only when it is a plain short name, never free text.
const plain = (s) => (typeof s === 'string' && /^[\w .:@-]{1,100}$/.test(s) ? s : null);

// A path's place from the folder, or null when it lies outside it: then it is only counted
// (ruling 4).
function inFolder(folder, file) {
  let real = file;
  try {
    real = realpathSync.native(file);
  } catch {
    /* not there now: taken as given */
  }
  const rel = relative(folder, real);
  if (rel === '') return '.';
  if (rel.startsWith('..') || isAbsolute(rel)) return null;
  return rel.split(sep).join('/');
}

// A file's size in characters (counted by UTF-8 lead bytes) and its sha256, as it stood when the
// hook came.
function measure(file) {
  try {
    const st = statSync(file);
    if (!st.isFile() || st.size > BIG) return {};
    const bytes = readFileSync(file);
    let chars = 0;
    for (const b of bytes) if ((b & 0xc0) !== 0x80) chars++;
    return { chars, sha256: sha256hex(bytes) };
  } catch {
    return {};
  }
}

export function entryFor(event, folder) {
  const agent = event.agent_id ? plain(event.agent_id) ?? 'a helper' : ''; // "" on the main thread
  // the whole event, from wink call
  const input = event.tool_input && typeof event.tool_input === 'object' ? event.tool_input : {};
  const at = (given, what, name, measured) => {
    if (typeof given !== 'string' || !given) return null;
    const path = inFolder(folder, resolve(event.cwd || folder, given));
    if (path === null) return { agent, what: 'outside' };
    return { agent, what, name, path, ...(measured ? measure(join(folder, path)) : {}) };
  };
  const tool = event.tool_name;
  switch (event.hook_event_name) {
    case 'PostToolUse':
      if (tool === 'Skill') {
        return { agent, what: 'skill', name: plain(event.skill ?? input.skill) };
      }
      if (tool === 'Read' || WRITES.has(tool)) {
        const file = event.file_path ?? event.notebook_path ??
          input.file_path ?? input.notebook_path;
        return at(file, tool === 'Read' ? 'read' : 'wrote', tool, true);
      }
      // no path is the working folder
      if (tool === 'Grep' || tool === 'Glob') {
        return at(event.path ?? input.path ?? event.cwd, 'search', tool, false);
      }
      return null;
    case 'UserPromptExpansion': // a skill the person typed
      return plain(event.command_name) && { agent, what: 'skill', name: plain(event.command_name) };
    case 'InstructionsLoaded':
      return at(event.file_path, 'instruction-file', plain(event.memory_type), true);
    case 'PostCompact':
      return { agent, what: 'compacted', name: plain(event.trigger) };
    default:
      return null;
  }
}

export const runsPage = (writer) => ({ board: `/runs/${writer}`, file: `index/runs/${writer}.md` });

function manifest(folder, writer) {
  const text = read(join(folder, 'log', 'runs', `${writer}.jsonl`)) ?? ''; // none kept
  return text.split('\n').flatMap((raw) => {
    try {
      return raw ? [JSON.parse(raw)] : [];
    } catch {
      return [];
    }
  });
}
const uniq = (xs) => [...new Set(xs)];
const ideaOf = (p) => /^projects\/[^/]+\/ideas\/[^/]+/.exec(p ?? '')?.[0];
const ideaNames = (folder) => new Map(ideasStatus(folder).map((i) => [i.path, i.name]));
const ideasIn = (entries, names) => uniq(entries
  .map((e) => names.get(ideaOf(e.path)))
  .filter(Boolean));

// The first prompt's opening words, for the board's list only; they are never written into a page.
const opening = (folder, said) => read(join(folder, String(said.body?.file)))
  ?.trim()
  .split(/\s+/)
  .slice(0, 8)
  .join(' ') ?? null;

// Sessions newest first. A gate started again mid-session is a second writer of the same session.
// A session in which nobody wrote and no file was given, named, opened, searched or written is
// marked quiet: the board folds those into one line, because most are gates that started and
// stopped (the board's own, a check-up) and would bury the sessions the person is looking for.
export function runsList(folder, lines) {
  const dir = join(folder, 'log', 'runs');
  const names = ideaNames(folder);
  const sessions = new Map();
  const files = existsSync(dir) ? readdirSync(dir).filter((n) => RUN.test(n)) : [];
  for (const writer of files.sort().map((n) => n.slice(0, 26))) {
    const entries = manifest(folder, writer);
    const said = lines.find((l) => l.kind === 'said' && l.writer === writer);
    const key = said?.body.session ?? writer;
    if (!sessions.has(key)) {
      sessions.set(key, {
        session: said?.body.session ?? null,
        writers: [],
        at: entries[0]?.at ?? said?.at ?? null,
        opening: said ? opening(folder, said) : null,
        ideas: [],
        quiet: true,
      });
    }
    const s = sessions.get(key);
    Object.assign(s, {
      writers: [...s.writers, writer],
      ideas: uniq([...s.ideas, ...ideasIn(entries, names)]),
      quiet: s.quiet && !said && !entries.some((e) => TOUCHED.has(e.what)),
    });
  }
  return [...sessions.values()].sort((a, b) => Date.parse(b.at ?? 0) - Date.parse(a.at ?? 0));
}

// Written from the time as the log wrote it, so a page rebuilt later in another time zone reads
// the same.
const when = (at) => (at
  ? `${Number(at.slice(8, 10))} ${MONTHS[Number(at.slice(5, 7)) - 1]} ${at.slice(0, 4)} ` +
    `at ${at.slice(11, 16)}`
  : 'a time not kept');
const count = (n, one, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
const helped = (n, unit = 'of these') => (n ? `, ${count(n, unit, unit)} through a helper` : '');
const times = (n) => {
  if (n === 1) return 'once';
  if (n === 2) return 'twice';
  return `${n} times`;
};
const list = (xs) => (xs.length < 2
  ? xs.join('')
  : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const size = (e) => (typeof e.chars === 'number' ? ` (${count(e.chars, 'character')})` : '');
const total = (es) => es.reduce((n, e) => n + (e.chars ?? 0), 0);
const say = (s, lead, xs, tail = '') => {
  if (xs.length) s.push(`${lead} ${list(xs)}${tail}.`);
};

// The page: a paragraph for what came before the first message, then one per message of the
// person, by arrival, then what Wink cannot see. Markdown with no table, so it reads as sentences
// anywhere.
export function runPage(folder, lines, writer) {
  const entries = manifest(folder, writer);
  const names = ideaNames(folder);
  const out = [`# What Wink was shown in the session of ${when(entries[0]?.at)}`];
  if (!entries.length) out.push('Wink kept no record of what this session was shown.');
  for (const turn of uniq(entries.map((e) => e.turn))) {
    const group = entries.filter((e) => e.turn === turn);
    const of = (what) => group.filter((e) => e.what === what);
    const ideas = ideasIn(group, names);
    // "the state page", with the idea's name when the message touched more than one idea; else
    // the path.
    const named = (p) => {
      const page = ideaOf(p) && PAGES.get(p.slice(ideaOf(p).length + 1));
      if (!page) return p;
      return ideas.length === 1 ? page : `${page} of ${names.get(ideaOf(p)) ?? 'an idea'}`;
    };
    let first = 'Before your first message,';
    if (turn !== null) {
      const about = ideas.length ? ` about ${list(ideas)}` : '';
      first = `On ${when(lines.find((l) => l.id === turn)?.at)} you wrote to Wink${about}.`;
    }
    const s = [first];
    const tools = of('tool');
    const profile = of('profile');
    // A helper's share is said in the clause of what it did, so a read inside the folder is never
    // counted among the places outside it.
    const mine = (what) => of(what).filter((e) => e.agent);
    say(s, 'Wink offered the app', [
      ...of('instructions').map((e) => `its instructions${size(e)}`),
      ...(tools.length
        ? [`the descriptions of its ${count(tools.length, 'tool')} ` +
          `(${count(total(tools), 'character')} in all), ` +
          'which the app may or may not pass on to the model']
        : []),
    ]);
    say(s, 'Wink gave the model', [
      ...of('character').map((e) => `its character${size(e)}`),
      // the prompt hook's one sentence on a standing wish (S6, rulings after the second round)
      ...of('answer').map((e) => (e.name === 'wink_hook'
        ? `a hint that your message read as a standing wish${size(e)}`
        : `its answer to ${e.name}${size(e)}`)),
      ...of('record').map((e) => `${named(e.path)} as it stood then${size(e)}`),
      ...(profile.length
        ? ['how you like Wink to work with you, ' +
          `in ${count(profile.length, 'piece')}${size({ chars: total(profile) })}`]
        : []),
    ]);
    say(s, 'It named, without giving them,', of('pointer').map((e) => (
      named(e.path) ?? 'a piece of how you like to work'
    )));
    say(s, 'The session used', of('skill').map((e) => {
      const skill = String(e.name ?? 'unnamed').replace(/^.*:/, '').replace(/^wink-/, '');
      return `the ${skill} skill`;
    }));
    say(s, 'The app loaded', of('instruction-file').map((e) => (e.path
      ? `the instruction file ${e.path}`
      : 'an instruction file outside your folder')), ' while Wink worked');
    const wrote = uniq(of('wrote').map((e) => e.path))
      .map((p) => [named(p), of('wrote').filter((e) => e.path === p).length]);
    // What a search looked for is never kept, so one from the folder's top may have looked at
    // only part of it: it is not called the whole folder.
    const searched = (e) => (e.path === '.' ? 'from the top of your folder' : `in ${e.path}`);
    const opened = uniq(of('read').map((e) => e.path));
    say(s, 'While you were on that message it', [
      ...(opened.length
        ? [`opened ${count(opened.length, 'file')} in your folder ` +
          `(${list(uniq(of('read').map((e) => named(e.path))))})` +
          helped(uniq(mine('read').map((e) => e.path)).length, 'of them')]
        : []),
      ...(of('search').length
        ? [`searched ${list(of('search').map(searched))}${helped(mine('search').length)}`]
        : []),
      ...(of('outside').length
        ? [`opened or searched ${count(of('outside').length, 'place')} outside it ` +
          `(names not kept)${helped(mine('outside').length)}`]
        : []),
      ...(wrote.length
        ? [`wrote ${list(wrote.map(([p, n]) => `${p} ${times(n)}`))}` +
          helped(mine('wrote').length)]
        : []),
    ]);
    say(
      s,
      'The app shortened the conversation here',
      of('compacted').map((e) => `(${e.name ?? 'reason not given'})`),
      ", and what its summary kept is out of Wink's view",
    );
    out.push(s.join(' '));
  }
  return [...out, CAVEATS, NOT_SEEN].join('\n\n') + '\n';
}
