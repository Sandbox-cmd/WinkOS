// The method's two tools, wink_record and wink_bench (stage 1 contract, section 4): their
// descriptions, input schemas and dispatch by `op`. The gate serves them; the records are made in
// records.mjs and seal.mjs, the bench's work in pack/bench/.

import { readAll } from '../gate/lib/log.mjs';
import { Plain } from '../gate/lib/paths.mjs';
import { benchTool } from '../bench/bench.mjs';
import { NEW } from './records.mjs';
import { STANDING, closeErrand, endStanding, sampleAnswer } from './standing.mjs';
import { checkAttempt, checkWon, closeAttempt, openAttempt } from './seal.mjs';
import { closeClaim } from '../memory/claims.mjs';
import { goAhead, holdForThinking, think } from './thinking.mjs';
import { choice, preference, relationship } from '../memory/you.mjs';

// What the method adds to the gate's server instructions, word for word from the contract
// (490 characters).
export const WORK_INSTRUCTIONS = [
  'Ideas live in the Wink folder under projects/. Make every record with wink_record, ' +
    'never by hand: it gives the ID and the stamp.',
  'Work only inside a branch\'s work/ folder; snapshot it with wink_bench before a risky ' +
    'change. The method is in six skills:',
  'wink-take-in for a new thought, wink-attempt, wink-land, wink-check, wink-handover, ' +
    'wink-resume. Outward acts go through',
  'wink_act; physical steps are the person\'s. If Wink\'s tools stop answering, ask the ' +
    'person to choose Reconnect in /mcp.',
].join(' ');

const str = { type: 'string' };
const list = { type: 'array', items: str };
const oneOf = (...values) => ({ type: 'string', enum: values });

// Every input of every op, from the contract's tables; which ones an op needs is checked when it
// runs.
const whole = { type: 'integer' };
const yesNo = { type: 'boolean' };
const RECORD_INPUT = {
  op: oneOf(
    'new', 'close', 'check', 'close_claim', 'relationship', 'end', 'sample',
    // S7 §6, §7: the ops on methods, which the gate hands to pack/share/
    'revise', 'widen', 'export', 'adopt',
    // S7, rulings after the real host: the packs an idea works under, which the gate handles
    'packs',
    // the thinking step (the owner's answers 18 and 23): what was shown, and the person's go
    'think', 'go',
    // the thinking page, a beta, which the gate starts only on the person's asking
    'page',
  ),
  type: oneOf(
    'spark', 'branch', 'attempt', 'decision', 'project', 'handover', 'preference', 'choice',
    'errand', 'duty', 'interest', 'source', 'method',
  ),
  // spark (name also for a project); said, words and project also for a preference
  name: str, project: str, said: str, words: str,
  // branch; from is a list for a guessed preference
  idea: str, angle: str,
  from: { type: ['string', 'array'], items: str },
  copy_of: str, include: list,
  // attempt
  branch: str, mode: oneOf('explore', 'test', 'ratchet'),
  assumption: str, test: str, pass_mark: str,
  metric: str, to_beat: str, check: str, repeat_of: str,
  // decision
  options: list, chosen: str, chosen_by: oneOf('person', 'wink'), premises: list,
  taste: { type: 'boolean' },
  comes_back_if: str, won: str,
  objection: str, // objection: Wink's disagreement, one or two sentences
  // close
  attempt: str, done: str, result: str, next: oneOf('continue', 'change', 'stop'), output: str,
  lands: str,
  verdict: oneOf(
    'supported', 'refuted', 'inconclusive', 'did-not-run', 'kept', 'discarded', 'none',
    'done', 'failed',
  ),
  agrees: { type: 'boolean' }, opened: list, note: str, // check
  held_from: str, // close of a test or ratchet (S3 §3)
  // close_claim (S3 §3)
  claim: str, as: oneOf('ended', 'wrong'), why: str, held_until: str, replaced_by: str,
  // relationship (S3 §8)
  heading: oneOf('Length', 'Structure', 'Humour', 'Timing'), add: str, remove: str, basis: list,
  // a guessed preference; a choice, with chosen and said (S3 §8)
  guess: str, about: str, a: str, b: str,
  // standing work (S6 §2): a duty; an interest; a source (with from); an errand (with said, and
  // closed with errand, verdict done or failed, and output); a shelving decision's bounds
  trigger: str, action: str, limit_count: whole, limit_period: oneOf('day', 'week'), expires: str,
  subject: str, sources: str, explores_per_week: whole,
  text: str, repeats: str,
  errand: str,
  shelve: yesNo, wake_until: str, wake_limit: whole, wake_cooldown_days: whole,
  // end: the duty's or interest's ID, and said; sample: an arrival with missed, or a notice with
  // worth, and said
  id: str, arrival: str, missed: yesNo, notice: str, worth: yesNo,
  // S7 §6: a method (name, idea, when, steps), revised or widened by `method` and `to`; and the
  // methods an attempt used, by their IDs
  when: str, steps: str, method: str, to: oneOf('project', 'global'), methods: list,
  // the packs an idea works under, by their names
  packs: { type: ['string', 'array'], items: str },
  // op think: what Wink showed the person while thinking the idea through
  thinking: str,
};

// The inputs held to the schema, since `wink call` sends them unchecked: known names, the right
// kind, enum values. Only words, done, result and a choice's two options may run over lines, and no
// line of those may open a `## ` heading, so no input can forge a section of the record it fills.
const MULTI = new Set(['done', 'result', 'a', 'b', 'when', 'steps', 'thinking']);
function checked(args) {
  const out = Object.fromEntries(
    Object.entries(args).filter(([, v]) => v !== null && v !== undefined),
  );
  for (const [k, v] of Object.entries(out)) {
    const s = RECORD_INPUT[k];
    const multi = MULTI.has(k);
    const types = [s?.type].flat();
    if (!s) throw new Plain(`wink_record takes no input called ${k}.`);
    const fits = types.some((t) => {
      if (t === 'array') return Array.isArray(v) && v.every((x) => typeof x === 'string');
      if (t === 'integer') return Number.isSafeInteger(v);
      return typeof v === t;
    }) && (!s.enum || s.enum.includes(v));
    if (!fits) {
      let want;
      if (s.enum) {
        want = `one of: ${s.enum.join(', ')}`;
      } else {
        want = types.map((t) => (t === 'array' ? 'a list of strings' : `a ${t}`)).join(' or ');
      }
      throw new Plain(`${k} must be ${want}.`);
    }
    // a source's text is kept as its own bytes, never inside a record's body
    const free = k === 'words' || k === 'text';
    if (!free && [v].flat().some((x) => (multi ? /^## /m : /[\r\n]/).test(x))) {
      throw new Plain(multi
        ? `No line of ${k} may start with "## ", which would open a section of its own.`
        : `${k} must be one line.`);
    }
    if (/^(held_|expires$|wake_until$)/.test(k) && !TIME.test(v)) {
      throw new Plain(`${k} is a time with its zone, such as 2026-12-03T09:00:00Z.`);
    }
  }
  return out;
}
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/;

// Stage 3's four ops (S3 §3, §8) are pack/memory/'s, checked against the same list.
const MEMORY_OPS = { close_claim: closeClaim, relationship };
const MEMORY_TYPES = { preference, choice };

// wink_record: one maker per op and type, all reading the log once.
function recordTool(raw, ctx) {
  const args = checked(raw);
  const folder = ctx.folder().dir;
  const lines = readAll(folder);
  const memory = MEMORY_OPS[args.op] ?? (args.op === 'new' ? MEMORY_TYPES[args.type] : undefined);
  if (memory) return memory(args, ctx, folder, lines);
  // standing work's ops (S6 §2, §3, §6): an errand's close, end, and the person's sampled answer
  if (args.op === 'close' && args.errand !== undefined) {
    return closeErrand(args, ctx, folder, lines);
  }
  if (args.op === 'end') return endStanding(args, ctx, folder, lines);
  if (args.op === 'sample') return sampleAnswer(args, ctx, folder, lines);
  if (args.op === 'close') return closeAttempt(args, ctx, folder, lines);
  if (args.op === 'check') return checkAttempt(args, ctx, folder, lines);
  if (args.op === 'think') return think(args, ctx, folder, lines);
  if (args.op === 'go') return goAhead(args, ctx, folder, lines);
  if (args.op !== 'new' || !args.type) {
    throw new Plain(
      'wink_record needs op (new, close, check, think, go, close_claim, relationship, end or ' +
      'sample), and ' +
      'with new a type: spark, branch, attempt, decision, project, handover, preference, ' +
      'choice, errand, duty, interest or source.',
    );
  }
  if (STANDING[args.type]) return STANDING[args.type](args, ctx, folder, lines);
  // nothing is made for an idea being thought through until the person says go
  if (['branch', 'attempt'].includes(args.type)) holdForThinking(args, ctx, folder, lines);
  if (args.type === 'attempt') return openAttempt(args, ctx, folder, lines);
  if (args.type === 'decision' && args.won) checkWon(args, folder, lines);
  return NEW[args.type](args, ctx, folder, lines);
}

export const WORK_TOOLS = [
  {
    name: 'wink_record',
    description: "Makes and closes Wink's records so the gate can stamp them: a new idea " +
      "from the person's own words, a branch, an attempt (a test's pass mark is sealed " +
      'when planned), a decision (needs premises, or marked taste), a handover, a closed ' +
      'claim, a preference, a choice. Fill bodies with your file tools.',
    inputSchema: {
      type: 'object',
      properties: RECORD_INPUT,
      required: ['op'],
      additionalProperties: false,
    },
    run: recordTool,
  },
  {
    name: 'wink_bench',
    description: "Keeps a branch's work folder safe to change: snapshot it, restore it exactly, " +
      'or write what changed since the import as a patch the person applies to the original. ' +
      'Snapshot before a risky change; restore rather than repair by hand. An undo only: it ' +
      'fences nothing in.',
    inputSchema: {
      type: 'object',
      required: ['op', 'branch'],
      additionalProperties: false,
      properties: { op: oneOf('snapshot', 'restore', 'propose'), branch: str, snapshot: str },
    },
    run: benchTool,
  },
];
