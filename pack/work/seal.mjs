// The seal (stage 1 contract, section 3 "The five lines and the pass mark", and section 4): an
// attempt opens with its plan sealed as canonical bytes kept by hash and its work snapshotted; it
// closes only while its file, its sealed plan and a ratchet's check are as they were sealed; a
// check adds fresh eyes; and the `won` rule for a decision.

import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { canonical, sha256hex } from '../gate/lib/canonical.mjs';
import { formatRecord, parseRecord } from '../gate/lib/folder.mjs';
import { Plain } from '../gate/lib/paths.mjs';
import { snapshot } from '../bench/bench.mjs';
import { packsState, readPins } from '../gate/lib/packs.mjs';
import { ID, byTool, fileSha, fill, header, ideaPath, need, put, save } from './records.mjs';

const VERDICTS = {
  test: ['supported', 'refuted', 'inconclusive', 'did-not-run'],
  ratchet: ['kept', 'discarded', 'did-not-run'],
  explore: ['none'],
};
const testLines = (plan) => [
  `Assumption: ${plan[1]}`,
  `Test: ${plan[2]}`,
  `Pass mark: ${plan[3]}`,
];

// A sealed plan read back from the bytes the gate kept; bytes that no longer give their name are
// refused.
function sealedPlan(folder, hash) {
  const bytes = existsSync(join(folder, 'log', 'blobs', hash))
    ? readFileSync(join(folder, 'log', 'blobs', hash))
    : null;
  if (!bytes || sha256hex(bytes) !== hash) {
    throw new Plain(
      `The sealed plan ${hash} is missing or was changed after it was sealed, so this attempt ` +
      'cannot go on; run wink verify, and open a new attempt.',
    );
  }
  return JSON.parse(bytes.toString('utf8'));
}

// The bytes of a file inside a branch's work/ folder, given relative to it; a link must stay
// inside.
function fromWork(work, given, what) {
  let real = null;
  try { real = realpathSync(resolve(work, given ?? '')); } catch { /* not there */ }
  if (real?.startsWith(realpathSync(work) + sep) && statSync(real).isFile()) {
    return readFileSync(real);
  }
  throw new Plain(
    `${what} must name a file inside the branch's work/ folder, relative to it, such as ` +
    `output.txt; ${given} is not one.`,
  );
}

// One attempt as wink_record left it. Its file must still be the bytes of the newest wink_record
// line about it, or nothing may close or check it: a hand edit cannot move a sealed claim.
function attemptOf(folder, lines, id) {
  const made = byTool(lines, id);
  const path = made[0]?.body.path;
  if (made[0]?.body.type !== 'attempt') {
    throw new Plain(
      `There is no attempt ${id} made through wink_record in this folder; open one with op new, ` +
      'type attempt.',
    );
  }
  if (fileSha(folder, path) !== made.at(-1).body.file_sha256) {
    throw new Plain(
      `The attempt ${id} was changed outside wink_record after it was last logged, so it cannot ` +
      'be closed or checked; a changed claim is a new attempt.',
    );
  }
  const { header: h, body } = parseRecord(readFileSync(join(folder, path), 'utf8'));
  const ideaDir = dirname(dirname(path));
  return {
    id,
    path,
    header: h,
    body,
    ideaDir,
    mode: h.get('mode'),
    opened: made[0],
    closed: made.find((l) => 'verdict' in l.body),
    checks: made.filter((l) => 'agrees' in l.body),
    work: join(folder, ideaDir, 'branches', h.get('branch'), 'work'),
  };
}

// S7 §4: a ratchet's check may name a check file of a loaded pack, packs/<name>/checks/<file>.md.
// A loaded pack's files are the ones the person pinned; the bytes are read only when they hash to
// the pinned row for that file (the pin's own table when it keeps one), else refused.
const PACK_CHECK = /^packs\/([a-z0-9]+(?:-[a-z0-9]+)*)\/checks\/([a-z0-9-]+\.md)$/;
function checkBytes(ctx, folder, work, given, what) {
  const m = PACK_CHECK.exec(given ?? '');
  if (!m) return fromWork(work, given, what);
  const project = /^projects\/([^/]+)\//.exec(relative(folder, work))?.[1];
  const pack = packsState(folder, ctx.state, project).find((p) => p.name === m[1] && p.loaded);
  const row = pack?.files.find((x) => x.path === `checks/${m[2]}`);
  const pinned = readPins(folder, ctx.state).find((p) => p.pack === m[1])?.files
    .find((r) => r.file === `checks/${m[2]}`);
  if (!row || (pinned && pinned.sha256 !== row.sha256)) {
    throw new Plain(`${what} names ${given}, which is no check of a pack loaded here; pin the ` +
      'pack on the board first, or name a file in work/.');
  }
  const bytes = readFileSync(join(folder, given));
  if (sha256hex(bytes) !== row.sha256) {
    throw new Plain(`${given} is not as the pack was pinned, so it cannot be sealed or read.`);
  }
  return bytes;
}

// The plan an attempt seals, and its lines under Expected. An explore seals nothing.
function planOf(args, ctx, folder, lines, work) {
  if (args.repeat_of !== undefined) {
    if (
      args.mode !== 'test' ||
      ['assumption', 'test', 'pass_mark'].some((k) => args[k] !== undefined)
    ) {
      throw new Plain(
        'repeat_of is for a test only, and copies its sealed plan: leave out assumption, test ' +
        'and pass_mark.',
      );
    }
    const hash = byTool(lines, args.repeat_of)[0]?.body.plan_sha256;
    const plan = hash ? sealedPlan(folder, hash) : null;
    if (plan?.[0] !== 'test') {
      throw new Plain(
        `There is no sealed test ${args.repeat_of} to repeat; name an earlier test attempt.`,
      );
    }
    return { plan, expected: [...testLines(plan), `Repeats: ${args.repeat_of}`] };
  }
  if (args.mode === 'test') {
    need(args, ['assumption', 'test', 'pass_mark'], 'A test attempt');
    const plan = ['test', args.assumption, args.test, args.pass_mark];
    return { plan, expected: testLines(plan) };
  }
  if (args.mode !== 'ratchet') return { plan: null, expected: ['Exploring: nothing is sealed.'] };
  need(args, ['metric', 'to_beat', 'check'], 'A ratchet attempt');
  const plan = [
    'ratchet',
    args.metric,
    args.to_beat,
    sha256hex(checkBytes(ctx, folder, work, args.check, 'check')),
  ];
  return {
    plan,
    expected: [
      `Metric: ${args.metric}`,
      `To beat: ${args.to_beat}`,
      `Check file: ${args.check}`,
    ],
  };
}

// op new, type attempt: the plan sealed, the work snapshotted, then the record and its stamp.
export function openAttempt(args, ctx, folder, lines) {
  need(args, ['idea', 'branch', 'mode'], 'op new, type attempt');
  if (args.methods?.some((m) => !ID.test(m))) {
    throw new Plain('methods names the methods this attempt uses, each by its ID.');
  }
  const dir = ideaPath(folder, args.idea);
  if (
    !ID.test(args.branch) ||
    !existsSync(join(folder, dir, 'branches', args.branch, 'branch.md'))
  ) {
    throw new Plain(
      `There is no branch ${args.branch} in this idea; make a branch first, with op new, ` +
      'type branch.',
    );
  }
  const { plan, expected } = planOf(
    args,
    ctx,
    folder,
    lines,
    join(folder, dir, 'branches', args.branch, 'work'),
  );
  const snap = snapshot(ctx, { ideaDir: join(folder, dir), branch: args.branch });
  const sealed = plan ? ctx.keep(Buffer.from(canonical(plan), 'utf8')) : null;
  const h = header('attempt', { branch: args.branch, mode: args.mode });
  const body = fill('attempt', {
    expected: [...expected, ...(sealed ? [`Sealed: ${sealed}`] : [])].join('\n'),
  });
  const made = save(
    ctx,
    folder,
    `${dir}/attempts/${h.get('id')}.md`,
    formatRecord(h, body),
    {
      plan_sha256: sealed,
      state_sha256: fileSha(folder, `${dir}/state.md`),
      snapshot: snap.snapshot,
      repeat_of: args.repeat_of ?? null,
      // S7 §6: the methods it used, which their widening and staleness read from the log
      ...(args.methods ? { methods: args.methods } : {}),
    },
  );
  return { ...made, snapshot: snap.snapshot, sealed };
}

// op close: Done and Result written, the raw output kept, the pass mark quoted from the sealed
// plan.
export function closeAttempt(args, ctx, folder, lines) {
  need(args, ['attempt', 'done', 'result', 'next', 'verdict'], 'op close');
  const a = attemptOf(folder, lines, args.attempt);
  const { verdict, lands, output } = args;
  const sealing = a.mode !== 'explore';
  if (a.closed) {
    throw new Plain(`The attempt ${a.id} is already closed; a changed claim is a new attempt.`);
  }
  if (a.mode === 'explore' && verdict !== 'none') {
    throw new Plain('An exploring attempt closes with the verdict none, ' +
      'whether it ran or not; say in result what happened, and that it never ran if so.');
  }
  if (!VERDICTS[a.mode].includes(verdict)) {
    throw new Plain(`A ${a.mode} attempt closes with one of: ${VERDICTS[a.mode].join(', ')}.`);
  }
  if (args.done.split('\n').length > 5) {
    throw new Plain('done is five lines at most; put the rest under result.');
  }
  const plan = a.opened.body.plan_sha256 ? sealedPlan(folder, a.opened.body.plan_sha256) : null;
  if (
    plan?.[0] === 'ratchet' &&
    sha256hex(checkBytes(ctx, folder, a.work, /^Check file: (.*)$/m.exec(a.body)?.[1],
      'The sealed check')) !==
      plan[3]
  ) {
    throw new Plain(
      'The ratchet\'s check file has changed since it was sealed, so this attempt cannot ' +
      'close; put the check back as it was, or open a new attempt with the new check.',
    );
  }
  if (sealing && verdict !== 'did-not-run' && !output) {
    throw new Plain(
      'Give output: the file in work/ that holds the raw output this verdict rests on. If it ' +
      'never ran, the verdict is did-not-run.',
    );
  }
  if (sealing && !lands) {
    throw new Plain(
      'A test or ratchet closes with lands: state, once the state page says what was found, ' +
      'or "no change: <reason>".',
    );
  }
  // held_from (S3 §3): when the world the result describes began, if not now ("these figures are
  // last week's").
  if (args.held_from !== undefined && !sealing) {
    throw new Plain(
      'held_from says when a test\'s or ratchet\'s figures were true; an explore has no ' +
      'figures to date.',
    );
  }
  if (lands !== undefined && lands !== 'state' && !/^no change: \S/.test(lands)) {
    throw new Plain('lands is state, or "no change: " followed by the reason.');
  }
  if (
    lands === 'state' &&
    fileSha(folder, `${a.ideaDir}/state.md`) === a.opened.body.state_sha256
  ) {
    throw new Plain(
      'lands: state needs the state page rewritten since the attempt opened, and state.md is ' +
      'as it was then; rewrite it first, or give lands as "no change: <reason>".',
    );
  }
  const out = output ? ctx.keep(fromWork(a.work, output, 'output')) : null;
  const snap = snapshot(ctx, { ideaDir: join(folder, a.ideaDir), branch: a.header.get('branch') });
  let sealedLines = [];
  if (plan?.[0] === 'test') {
    sealedLines = [`Sealed pass mark: ${plan[3]}`];
  } else if (plan) {
    sealedLines = [`Sealed: beat ${plan[2]} on ${plan[1]}, by the sealed check.`];
  }
  const result = [
    `Verdict: ${verdict}. Next: ${args.next}.`,
    ...sealedLines,
    `Output: ${output ? `${output} (sha256 ${out})` : 'none'}`,
    ...(lands ? [`Lands: ${lands}`] : []),
    '',
    args.result,
  ].join('\n');
  const made = save(
    ctx,
    folder,
    a.path,
    formatRecord(a.header, put(put(a.body, 'Done', args.done), 'Result', result)),
    {
      verdict,
      output_sha256: out,
      lands: lands ?? null,
      snapshot: snap.snapshot,
      ...(args.held_from ? { held_from: args.held_from } : {}),
    },
  );
  return { ...made, verdict, lands: lands ?? null, snapshot: snap.snapshot };
}

// op check: a fresh-eyes line under Fresh eyes; same_session when this gate process closed it.
export function checkAttempt(args, ctx, folder, lines) {
  need(args, ['attempt', 'agrees', 'opened'], 'op check');
  const a = attemptOf(folder, lines, args.attempt);
  if (!a.closed || a.mode === 'explore') {
    throw new Plain(
      `Fresh eyes check a closed test or ratchet, and ${a.id} is ` +
      `${a.closed ? 'an explore' : 'still open'}.`,
    );
  }
  const same = a.closed.writer === ctx.recordWriter;
  const line = `- ${args.agrees ? 'Agrees' : 'Disagrees'}, ` +
    `from ${same ? 'the session that closed it' : 'a fresh session'}. ` +
    `Opened: ${args.opened.join(', ')}.${args.note ? ` ${args.note}` : ''}`;
  const made = save(
    ctx,
    folder,
    a.path,
    formatRecord(a.header, put(a.body, 'Fresh eyes', line, true)),
    { agrees: args.agrees, same_session: same },
  );
  return { ...made, agrees: args.agrees, same_session: same };
}

// `won` (section 4): the branch has two closed tests with one sealed plan, both supported, and a
// fresh-eyes line on one of them that agrees. Nothing more. An attempt changed by hand is not
// counted.
export function checkWon(args, folder, lines) {
  const dir = ideaPath(folder, args.idea);
  const ids = new Set(lines
    .filter((l) => l.kind === 'record.written'
      && l.body.type === 'attempt'
      && l.body.path?.startsWith(`${dir}/`))
    .map((l) => l.ref));
  const supported = [...ids]
    .map((id) => {
      try {
        return attemptOf(folder, lines, id);
      } catch {
        return null;
      }
    })
    .filter((a) => a?.mode === 'test'
      && a.header.get('branch') === args.won
      && a.closed?.body.verdict === 'supported');
  const same = (a) => supported.filter((b) =>
    b.opened.body.plan_sha256 === a.opened.body.plan_sha256);
  if (supported.some((a) => same(a).length >= 2
    && same(a).some((b) => b.checks.some((c) => c.body.agrees === true)))) return;
  throw new Plain(
    'A branch is won only on two closed tests with the same sealed plan, both supported, and a ' +
    `fresh-eyes check on one of them that agrees; ${args.won} has not got that yet. Repeat the ` +
    'test with repeat_of, then check it with op check.',
  );
}
