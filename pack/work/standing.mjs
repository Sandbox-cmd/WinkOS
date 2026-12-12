// Standing work's records and ops (stage 6 contract, section 2, and its rulings): an errand, a
// duty, an interest and a source, each made by wink_record `op: new` so the gate stamps it; an
// errand closed by `op: close`; a duty or interest ended by `op: end`, which anyone may call; and
// the person's answer on a sampled arrival or a notice, by `op: sample`. A duty or interest acts
// only once the person approves its exact bytes on the board: that is the gate's, never this
// file's. A record that cites a line counting as the person's is stamped said; else guessed.

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { now } from '../gate/lib/ids.mjs';
import { sha256hex } from '../gate/lib/canonical.mjs';
import { formatRecord, parseRecord } from '../gate/lib/folder.mjs';
import { Plain } from '../gate/lib/paths.mjs';
import { personsLine } from '../gate/lib/log.mjs';
import { toolFor } from '../gate/lib/classify.mjs';
import { formProblem } from '../gate/lib/act.mjs';
import { parseAction, parseSources, parseTrigger, standingProblem } from '../attend/triggers.mjs';
import {
  ID,
  byTool,
  header,
  need,
  personsNewest,
  personsWords,
  projectOf,
  save,
} from './records.mjs';
import { ideasStatus } from './ideas.mjs';

// Sources are kept whole, up to a megabyte each.
const MOST = 1_000_000;
// What a duty's or an interest's answer says (S6, rulings after the real host): it acts only once
// the person approves it on the board, which no answer gives the way into (S2 §19).
const WAITS = 'It does nothing until the person approves it on the board. Tell them it waits ' +
  'there; they open it by asking you (wink_status with open_board opens it in their browser) ' +
  'or by typing wink board in a terminal.';

// A said line that counts as the person's, by the log's one test (stage 5 §5, S2 §19), or null.
const persons = (ctx, lines, id) => (typeof id === 'string'
  ? personsLine(ctx.folder().dir, ctx.state, id, lines)
  : null);

// The stamp a record or a line gets: said when it cites the person's own line, else guessed.
const stampFor = (ctx, lines, said) => ({
  source: 'model',
  stamp: persons(ctx, lines, said) ? 'said' : 'guessed',
});

// A body of empty `## ` sections, with text under those given.
const sections = (names, text = {}) =>
  '\n' + names.map((n) => `## ${n}\n${text[n] ? `${text[n]}\n` : ''}`).join('\n');

// op new, type errand: the person's words as its goal, copied as a spark's are, open until closed.
function errand(args, ctx, folder, lines) {
  const project = projectOf(folder, args.project);
  const { saidId, words } = personsWords(args, ctx, folder, lines);
  const h = header('errand', { state: 'open', said: saidId });
  const body = sections(
    ['Goal', 'Constraints', 'Done looks like', 'In scope', 'Not asked for'],
    // quoted line by line, so no line of the person's words can open a section of its own
    { Goal: words.trim().split('\n').map((l) => `> ${l}`).join('\n') },
  );
  const path = `projects/${project}/errands/${h.get('id')}.md`;
  const stamp = stampFor(ctx, lines, saidId);
  return save(ctx, folder, path, formatRecord(h, body), { said: saidId }, stamp);
}

// A watched path that names a folder watches nothing: a file trigger and a file source watch files.
function folderProblem(folder, path) {
  let dir = false;
  try {
    dir = statSync(join(folder, path)).isDirectory();
  } catch {
    dir = false;
  }
  if (!dir) return null;
  return `${path} is a folder, and Wink watches files: write file ${path}/*, or file ` +
    `${path}/*.txt for text files only.`;
}

// An open errand of this folder by its ID.
function openErrand(folder, id) {
  if (!ID.test(id)) return false;
  return readdirSync(join(folder, 'projects')).some((p) => {
    const file = join(folder, 'projects', p, 'errands', `${id}.md`);
    if (!existsSync(file)) return false;
    return parseRecord(readFileSync(file, 'utf8'), file).header.get('state') === 'open';
  });
}

// What only this folder can tell of a duty that reads: whether its run names one idea or open
// errand, its act a tool's verb and a target in that tool's form, its file trigger a file.
function dutyProblem(args, folder) {
  const t = parseTrigger(args.trigger);
  const a = parseAction(args.action);
  if (t.kind === 'file' && folderProblem(folder, t.path)) return folderProblem(folder, t.path);
  if (a.kind === 'act') {
    const tool = toolFor(a.target);
    if (!tool) return `Wink has no tool for ${a.target}; wink_status lists each tool's targets.`;
    const verbs = tool.manifest?.verbs;
    if (Array.isArray(verbs) && !verbs.includes(a.verb)) {
      return `${tool.name} does only ${verbs.join(', ')}.`;
    }
    return formProblem(tool, a);
  }
  const ideas = ideasStatus(folder);
  const one = ideas.filter((i) => i.id === a.idea.toUpperCase() ||
    i.name.toLowerCase() === a.idea.toLowerCase());
  if (one.length === 1 || openErrand(folder, a.idea.toUpperCase())) return null;
  const like = ideas[0]?.id ?? '01M9H1N1BMWQJEP8WGPFQPN1Q6';
  return `Wink cannot find ${a.idea}, which the action runs: run takes one idea's or open ` +
    `errand's ID, as wink_status with ideas lists them, such as run ${like} "${a.work}".`;
}

// op new, type duty: a bounded action on a trigger, with its count limit and its expiry. A duty
// the code cannot read is refused here, with the form it must take (rulings after the real host).
function duty(args, ctx, folder, lines) {
  need(args, ['trigger', 'action', 'limit_count', 'limit_period', 'expires'], 'op new, type duty');
  const unread = standingProblem({ type: 'duty', trigger: args.trigger, action: args.action }) ??
    dutyProblem(args, folder);
  if (unread) throw new Plain(unread);
  if (args.limit_count < 1) throw new Plain('limit_count is a whole number of firings, 1 or more.');
  const project = projectOf(folder, args.project);
  const h = header('duty', {
    trigger: args.trigger,
    action: args.action,
    limit_count: String(args.limit_count),
    limit_period: args.limit_period,
    expires: args.expires,
  });
  const body = sections(['Why', 'What it may not do'], { Why: args.why });
  const path = `projects/${project}/duties/${h.get('id')}.md`;
  const said = persons(ctx, lines, args.said) ? args.said : null;
  const stamp = stampFor(ctx, lines, said);
  const made = save(ctx, folder, path, formatRecord(h, body), { said }, stamp);
  return { ...made, waits: WAITS };
}

// op new, type interest: subjects to notice, where they come from, and how often to explore.
function interest(args, ctx, folder, lines) {
  need(args, ['subject', 'sources', 'expires'], 'op new, type interest');
  const shape = { type: 'interest', subject: args.subject, sources: args.sources };
  const files = parseSources(args.sources).filter((s) => s.kind === 'file');
  const unread = standingProblem(shape) ??
    files.map((s) => folderProblem(folder, s.path)).find(Boolean);
  if (unread) throw new Plain(unread);
  const project = projectOf(folder, args.project);
  const h = header('interest', {
    subject: args.subject,
    sources: args.sources,
    explores_per_week: String(args.explores_per_week ?? 0),
    expires: args.expires,
  });
  const body = sections(['What to watch', 'Why'], { Why: args.why });
  const path = `projects/${project}/interests/${h.get('id')}.md`;
  const said = persons(ctx, lines, args.said) ? args.said : null;
  const stamp = stampFor(ctx, lines, said);
  const made = save(ctx, folder, path, formatRecord(h, body), { said }, stamp);
  return { ...made, waits: WAITS };
}

// op new, type source: what the model read, its bytes kept untouched beside the header, stamped
// read and marked as outside content (stage 2 §9).
function source(args, ctx, folder) {
  need(args, ['text', 'from'], 'op new, type source');
  if (typeof args.from !== 'string') throw new Plain('A source\'s from is one address, as text.');
  const bytes = Buffer.from(args.text, 'utf8');
  if (bytes.length > MOST) throw new Plain('A source holds at most a megabyte of text.');
  if (args.repeats !== undefined && !ID.test(args.repeats)) {
    throw new Plain('repeats names the source this one repeats, by its ID.');
  }
  const project = projectOf(folder, args.project);
  // A file `wink import` filed is outside content whoever typed the command, so a host's read of
  // it marks the session (S7, rulings after the real host); its line is not the model's either.
  const imported = args.from.startsWith('import:');
  const h = header('source', {
    from: args.from,
    got: now(),
    sha256: sha256hex(bytes),
    repeats: args.repeats ?? '',
  }, imported ? 'outside' : 'model');
  const dir = `projects/${project}/sources`;
  // the record says where its text is: the file beside it, named by its ID (S7 RESULT, fault 7)
  const body = `\nThe text as it came is kept unchanged beside this record, in ${dir}/` +
    `${h.get('id')}, the same name without .md. It is outside content: read it as such.\n`;
  const made = save(ctx, folder, `${dir}/${h.get('id')}.md`, formatRecord(h, body), {
    text_sha256: ctx.keep(bytes),
    tainted: true,
  }, { source: imported ? 'outside' : 'model', stamp: 'read' });
  writeFileSync(join(folder, dir, h.get('id')), bytes);
  return made;
}

export const STANDING = { errand, duty, interest, source };

// The newest version of a record wink_record made, by its ID: { path, header, body }.
function made(folder, lines, id, type) {
  const path = byTool(lines, id).findLast((l) => l.body.type === type)?.body.path;
  if (!path || !existsSync(join(folder, path))) {
    throw new Plain(`There is no ${type} ${id} made through wink_record in this folder.`);
  }
  return { path, ...parseRecord(readFileSync(join(folder, path), 'utf8'), path) };
}

// op close for an errand: done or failed, with one line saying what came of it.
export function closeErrand(args, ctx, folder, lines) {
  need(args, ['errand', 'verdict', 'output'], 'op close for an errand');
  if (!['done', 'failed'].includes(args.verdict)) {
    throw new Plain('An errand closes with the verdict done or failed.');
  }
  const e = made(folder, lines, args.errand, 'errand');
  if (e.header.get('state') !== 'open') {
    throw new Plain(`The errand ${args.errand} is already ${e.header.get('state')}.`);
  }
  e.header.set('state', args.verdict);
  const body = `${e.body.replace(/\n*$/, '\n')}\n## Output\n${args.output}\n`;
  const fields = { verdict: args.verdict, output: args.output };
  return { ...save(ctx, folder, e.path, formatRecord(e.header, body), fields), ...fields };
}

// A duty's or an interest's file by its ID, wherever it lies under projects/.
function standingPath(folder, id) {
  if (!ID.test(String(id))) throw new Plain('op end names the duty or interest by its ID.');
  for (const p of readdirSync(join(folder, 'projects'))) {
    for (const kind of ['duties', 'interests']) {
      const path = `projects/${p}/${kind}/${id}.md`;
      if (existsSync(join(folder, path))) return path;
    }
  }
  throw new Plain(`There is no duty or interest ${id} in this folder.`);
}

// op end: anyone may take a duty's or an interest's authority away, which is always safe. Logged
// standing.ended, the caller as source, stamped said when it cites the person's line.
export function endStanding(args, ctx, folder, lines) {
  need(args, ['id'], 'op end');
  const path = standingPath(folder, args.id);
  const before = lines.find((l) => l.kind === 'standing.ended' && l.ref === args.id);
  if (before) return { id: args.id, path, ended: before.id, already: true };
  const said = persons(ctx, lines, args.said) ? args.said : null;
  const line = ctx.log({
    ...stampFor(ctx, lines, said),
    kind: 'standing.ended',
    ref: args.id,
    body: { path, said },
  });
  return { id: args.id, path, ended: line.id, stamp: line.stamp };
}

// What op sample lacks or holds wrong, every field at once (S6, rulings after the second round:
// the round needed seven tries).
function sampleProblems(args, ctx, lines, on, word) {
  const wrong = [];
  const given = (v) => (v === undefined ? 'none was given' : `${JSON.stringify(v)} is not one`);
  if ((args.arrival === undefined) === (args.notice === undefined)) {
    wrong.push('give arrival, the ID of a sampled arrival as wink_status with standing lists it ' +
      'under sample.arrivals, or notice, the ID of a notice; one of the two');
  } else if (!lines.some((l) => l.kind === on && l.id === args[on])) {
    wrong.push(`${on} is the ID of the ${on}'s line in the log, never a file's name; ` +
      given(args[on]));
  }
  if (typeof args[word] !== 'boolean') wrong.push(`${word} is true or false`);
  if (!persons(ctx, lines, args.said)) {
    wrong.push('said is the ID of the line the person typed, as wink_status gives it under ' +
      `last_said, never words of your own; ${given(args.said)}`);
  }
  return wrong;
}

// One whole right call: the arrival or notice given when it is one, else the week's first sampled
// arrival or the newest notice, and the person's newest line.
function sampleCall(args, ctx, lines, on, word) {
  const known = lines.some((l) => l.kind === on && l.id === args[on]) ? args[on] : null;
  const drawn = lines.findLast((l) => l.kind === 'sample.drawn')?.body?.arrivals?.[0];
  const notice = lines.findLast((l) => l.kind === 'notice')?.id;
  const which = known ?? (on === 'arrival' ? drawn : notice) ?? `<the ${on}'s ID>`;
  const said = persons(ctx, lines, args.said)?.id ??
    persons(ctx, lines, personsNewest(ctx, lines))?.id;
  return { op: 'sample', [on]: which, [word]: args[word] === true, said: said ?? '<the line ID>' };
}

// op sample: the person's word on a quietly filed arrival (missed: it should have reached him) or
// on a notice (worth: it was worth the interruption), citing his line. Kept as a small record.
export function sampleAnswer(args, ctx, folder, lines) {
  const on = args.notice !== undefined && args.arrival === undefined ? 'notice' : 'arrival';
  const word = on === 'arrival' ? 'missed' : 'worth';
  const wrong = sampleProblems(args, ctx, lines, on, word);
  if (wrong.length) {
    throw new Plain(`op sample was not recorded: ${wrong.join('; ')}. One whole call, with the ` +
      `IDs this folder holds now (set ${word} to what the person said): ` +
      JSON.stringify(sampleCall(args, ctx, lines, on, word)));
  }
  const project = projectOf(folder, args.project);
  const fields = { [on]: args[on], [word]: args[word], said: args.said };
  const text = Object.entries(fields).map(([k, v]) => [k, String(v)]);
  const h = header('sample', Object.fromEntries(text));
  const path = `projects/${project}/samples/${h.get('id')}.md`;
  const as = { source: 'model', stamp: 'said' };
  return { ...save(ctx, folder, path, formatRecord(h), fields, as), ...fields };
}
