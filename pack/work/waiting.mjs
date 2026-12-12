// A decision that waits for the person (the owner's answer 16, 11 December 2026: "A decision with
// an objection waits for your next line"). A call to record a decision that carries an objection,
// or rests on something nobody has checked, is not recorded. Unchecked, in the contract's own words
// (S1 §3, "Premises and taste"): a premise is either the ID of a record the tool checks exists, or
// a sentence beginning "Assumed:", which no record backs; so an "Assumed:" premise is the unchecked
// thing. The proposal is kept as a record of its own, `type: proposal` in the idea's waiting/
// folder, which never counts as a decision, and the answer tells Wink to say the objection and
// stop. The same decision asked for again is recorded once a line that counts as the person's own
// typed words (personsJudge, the log's one test, S2 §5, §19) was logged after the proposal, with
// that line as its basis. Its words stay in its file and its kept version; its log line holds
// hashes only, as a decision's does (stage 3 ruling 9).

import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { hashOf, sha256hex } from '../gate/lib/canonical.mjs';
import { formatRecord, parseRecord } from '../gate/lib/folder.mjs';
import { openProposals, personsJudge } from '../gate/lib/log.mjs';
import { header, save } from './records.mjs';

export const ASSUMED = /^Assumed:\s*\S/;

// What makes a decision wait: its objection, its unchecked premises, or both; null for neither.
export function waitsFor(args, premises) {
  const objection = typeof args.objection === 'string' && args.objection.trim() !== '';
  const assumed = premises.some((p) => ASSUMED.test(p));
  if (objection && assumed) return 'both';
  if (objection) return 'objection';
  return assumed ? 'assumed' : null;
}

// The question a decision answers, in its idea: its options. A later decision on the same question
// settles a proposal still open on it.
export const questionOf = (dir, options) => hashOf({ idea: dir, options: [...options].sort() });

// A proposal's identity: the hash of everything the decision would say, so the same words asked
// again find it, and other words make a new one.
const keyOf = (dir, args, premises) => hashOf({
  idea: dir,
  options: args.options,
  chosen: args.chosen,
  chosen_by: args.chosen_by,
  premises,
  taste: args.taste === true,
  objection: (args.objection ?? '').trim(),
  comes_back_if: args.comes_back_if ?? '',
  won: args.won ?? null,
  shelve: args.shelve === true,
  wake: [args.wake_until ?? null, args.wake_limit ?? null, args.wake_cooldown_days ?? null],
});

const WHY = {
  objection: 'carries your objection',
  assumed: 'rests on something nobody has checked (an "Assumed:" premise)',
  both: 'carries your objection and rests on something nobody has checked (an "Assumed:" premise)',
};
const TELL = {
  objection: 'your objection',
  assumed: 'what it rests on that nobody has checked',
  both: 'your objection and what nobody has checked',
};
const DROP = {
  objection: 'the objection',
  assumed: 'the assumption',
  both: 'the objection or the assumption',
};

// The one plain instruction a waiting decision answers with, the same each time it is asked.
const waits = (why) => `Not recorded yet: this decision ${WHY[why]}, so it waits for the ` +
  `person. Tell them ${TELL[why]} in a sentence or two, say what you would record, and stop: ` +
  'end your turn here. After they reply, call wink_record again with the same fields; it is ' +
  `recorded then, with their reply as its basis. Never drop ${DROP[why]} to get it recorded.`;

const answer = (line, why) => ({
  recorded: false,
  proposal: line.ref ?? line.id,
  path: line.body?.path ?? line.path,
  waits: waits(why),
});

// The person's first line after the proposal that counts as their own typed words, or null.
function reply(ctx, folder, lines, proposal) {
  const judge = personsJudge(folder, ctx.state, lines);
  const at = lines.indexOf(proposal);
  return lines.slice(at + 1).find((l) => l.kind === 'said' && !judge(l)) ?? null;
}

// A body of `## ` sections, each with its text.
const sections = (parts) => `\n${parts.map(([h, t]) => `## ${h}\n${t}\n`).join('\n')}`;

// The proposal as a record of its own, in the idea's waiting/ folder, logged as wink_record logs
// every record, with hashes only.
function propose(ctx, folder, w) {
  const { dir, args, premises, said, why, key } = w;
  const idea = basename(dir);
  const h = header('proposal', { idea, of: 'decision' });
  const by = said ? `the person (said ${said})` : 'Wink';
  const body = sections([
    ['What Wink would record', `${args.chosen}, chosen by ${by}.`],
    ['Options shown', args.options.map((o) => `- ${o}`).join('\n')],
    ['Premises', args.taste === true ? 'taste' : premises.map((p) => `- ${p}`).join('\n')],
    ['Objection', (args.objection ?? '').trim()],
    ['Comes back if', args.comes_back_if ?? ''],
    ['Waits for', 'The person\'s next line. Wink tells them its objection and stops; asked again ' +
      'after they reply, the same decision is recorded, with their reply as its basis.'],
  ]);
  return save(ctx, folder, `${dir}/waiting/${h.get('id')}.md`, formatRecord(h, body), {
    idea,
    proposal_sha256: key,
    question_sha256: questionOf(dir, args.options),
    objection: why !== 'assumed',
    assumed: premises.filter((p) => ASSUMED.test(p)).length,
    said: said ?? null,
  });
}

// A decision that waits: { answer } while the person has not replied, else what the record cites,
// { proposal, basis, said }.
export function awaitPerson(ctx, folder, lines, w) {
  const key = keyOf(w.dir, w.args, w.premises);
  const open = openProposals(lines).findLast((l) => l.body.proposal_sha256 === key);
  if (!open) return { answer: answer(propose(ctx, folder, { ...w, key }), w.why) };
  const line = reply(ctx, folder, lines, open);
  if (!line) return { answer: answer(open, w.why) };
  return { proposal: open.ref, basis: line.id, said: open.body.said ?? w.said };
}

// The text under one `## ` heading of a body.
function part(body, heading) {
  const lines = body.split('\n');
  const at = lines.indexOf(`## ${heading}`);
  if (at < 0) return '';
  const end = lines.findIndex((l, i) => i > at && l.startsWith('## '));
  return lines.slice(at + 1, end < 0 ? undefined : end).join('\n').trim();
}

// What a waiting decision says, in one sentence, from its file while it holds the bytes kept.
function sentence(folder, p, name) {
  let body = null;
  try {
    const bytes = readFileSync(join(folder, p.body.path));
    if (sha256hex(bytes) === p.body.file_sha256) body = parseRecord(bytes.toString('utf8')).body;
  } catch {
    body = null;
  }
  if (body === null) {
    return `Wink proposed a decision for ${name}, whose words were changed or deleted.`;
  }
  const record = part(body, 'What Wink would record').replace(/\.$/, '');
  const objection = part(body, 'Objection');
  const unchecked = part(body, 'Premises').split('\n').map((l) => l.replace(/^- /, ''))
    .filter((l) => ASSUMED.test(l));
  const against = [
    objection && `Wink objects: ${objection}`,
    unchecked.length && `It rests on something nobody has checked: ${unchecked.join(' ')}`,
  ].filter(Boolean).join(' ');
  return `For ${name}, Wink would record: ${record}. ${against}`;
}

// What happens to a waiting decision, said after it in the status answer; the board says it in
// the person's own terms.
const AFTER = 'It waits for the person\'s next line in Claude: once they reply, Wink records it, ' +
  'with their reply as its basis.';

// Every decision still waiting for the person, the newest proposal on each question, for the
// status answer and the board: { kind, idea, proposal, path, since, what, choice }; choice is what
// without the sentence on what happens next.
export function waitingDecisions(folder, lines, ideas = []) {
  const open = openProposals(lines);
  const newest = open.filter((p, i) =>
    !open.slice(i + 1).some((q) => q.body.question_sha256 === p.body.question_sha256));
  const names = new Map(ideas.map((i) => [i.id, i.name]));
  return newest.map((p) => ({
    kind: 'decision',
    idea: p.body.idea,
    proposal: p.ref,
    path: p.body.path,
    since: p.at,
    choice: sentence(folder, p, names.get(p.body.idea) ?? p.body.idea),
  })).map((d) => ({ ...d, what: `${d.choice} ${AFTER}` }));
}
