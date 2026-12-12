// One log line in plain words (the owner's first sitting, 11 December 2026): the one sentence the
// board's "Newest in the log" and `wink log` both say, so the two never say it two ways. Each
// sentence opens with who did it (you, Wink, Claude, the gate) and gives the one or two facts that
// matter: never the words the person typed, no hash, and no whole ID. Pure: it reads no file,
// writes nothing and decides nothing; it shapes the lines it is handed.

/** What a kind with no sentence of its own prints after its kind, so a case can catch it. */
export const NO_WORDING = '(no plain wording yet)';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
  'September', 'October', 'November', 'December'];

// "18 December", read from a time as the log writes it: the clock where it was written.
function day(at) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(at ?? ''));
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}` : String(at ?? 'a later day');
}

// "23:34", the same way.
const clock = (at) => /T(\d{2}:\d{2})/.exec(String(at ?? ''))?.[1] ?? String(at ?? 'later');

const text = (v, none) => (typeof v === 'string' && v !== '' ? v : none);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const article = (word) => (/^[aeiou]/i.test(word) ? `an ${word}` : `a ${word}`);
const noStop = (s) => String(s).trim().replace(/[.\s]+$/, '');

// A tool as a person reads it: Wink's own without its server's prefix, another server's with it.
function toolName(raw) {
  const name = text(raw, 'a tool');
  if (!name.startsWith('mcp__')) return name;
  const [, server = '', tool = name] = name.split('__');
  if (tool.startsWith('wink_')) return tool;
  return `${tool} (from ${server.replace(/^plugin_/, '')})`;
}

// One act in words: its verb and where it goes.
const act = (b) => (b.verb && b.target ? `${b.verb} to ${b.target}` : 'an act');

const WHO = { user: 'you', model: 'Claude', gate: 'Wink', outside: 'something from outside' };
const who = (l) => WHO[l.source] ?? 'Wink';

// The idea a record's path lies in, or the idea an ID names, by its name.
function ideaOf(c, { path, id }) {
  const found = c.ideas.find((i) => i.id === id ||
    (typeof path === 'string' && typeof i.path === 'string' && path.startsWith(`${i.path}/`)));
  return found?.name ?? null;
}

// How a tie to an earlier line reads: next to it, or by a short form of its ID; null untied.
function tie(c, l, noun) {
  const t = c.ties.get(l);
  if (!t) return null;
  return t.above ? `the ${noun} above` : `${noun} #${t.tag}`;
}
const tied = (c, l, noun) => (c.ties.has(l) ? ` (${tie(c, l, noun)})` : '');

const VERDICT = { pass: 'let through', ask: 'asked you first', deny: 'refused' };

const EFFECT = {
  intended: (b) => `Wink meant to ${act(b)}${b.grant ? ', under a grant of yours' : ''}`,
  dispatched: (b) => `Wink sent it: ${act(b)}`,
  confirmed: (b) => `Wink confirmed it arrived, by checking the receiving side's own record: ` +
    `${act(b)}${b.reconciled ? ', after the gate that sent it had stopped' : ''}`,
  failed: (b) => (b.by === 'check'
    ? `Wink checked and found it never arrived, so it counts as failed: ${act(b)}`
    : `Wink's sending failed and nothing arrived: ${act(b)}` +
      `${b.detail ? ` (${noStop(b.detail)})` : ''}`),
  unknown: (b) => `Wink cannot tell whether it arrived, and sends nothing more until that is ` +
    `settled: ${act(b)}`,
  held: (b) => `Wink held it in the outbox, to go ${b.until ? `at ${clock(b.until)}` : 'later'} ` +
    `unless you cancel it: ${act(b)}`,
  cancelled: (b, l) => (l.source === 'user'
    ? `you cancelled it, so it never goes: ${act(b)}`
    : `Wink cancelled it when its knock lapsed, so it never goes: ${act(b)}`),
  simulated: (b) => `Wink practised it under a dry run, so nothing was sent: ${act(b)}`,
};

function receipt(b) {
  const what = text(b.what, 'an act');
  if (b.from === 'simulated') return `Wink kept the receipt: ${what}; practice only, nothing sent`;
  const back = b.undo_until
    ? `can be put back until ${day(b.undo_until)}`
    : 'it cannot be put back';
  return `Wink kept the receipt: ${what}; ${back}`;
}

function approved(b) {
  const [key, change] = Object.entries(b.changed ?? {})[0] ?? [];
  if (key) return `you changed the setting ${key} from ${change?.from} to ${change?.to}`;
  if (b.pack) return `you ${b.on === false ? 'turned off' : 'pinned'} the pack ${b.pack}`;
  if (Array.isArray(b.packs)) {
    return `you chose the packs an idea works under: ${b.packs.join(', ') || 'none'}`;
  }
  return `you approved ${text(b.path, 'a file of rules')}`;
}

function recorded(b, l, c) {
  const type = text(b.type, 'record');
  const path = text(b.path, 'the folder');
  const idea = ideaOf(c, { path: b.path });
  const after = b.tainted ? ', written after the session read outside content' : '';
  if (b.by === 'board') return `you kept ${article(type)} on the board, in ${path}`;
  if (b.by !== 'wink_record') return `Claude wrote ${path}, with ${toolName(b.by)}${after}`;
  const what = idea ? `the ${type} of ${idea}` : article(type);
  return `Wink recorded ${what}, in ${path}${after}`;
}

const BENCH = {
  snapshot: 'took a snapshot of a branch\'s work',
  fork: 'started a branch from a snapshot',
  import: 'started a branch from files you named',
  restore: 'put a branch\'s work back to a snapshot',
  propose: 'proposed a branch\'s work back to where it came from',
};

const ENDED = {
  finished: 'finished',
  parked: 'parked, waiting for you',
  'out-of-time': 'ran out of time',
  'out-of-turns': 'ran out of turns',
  'fell-short': 'fell short',
};

const NOTICE = {
  premise: 'a run stopped because a claim it rested on no longer holds',
  arrival: 'something arrived that cannot wait',
};

function answered(b, l, c) {
  const raised = c.byId.get(l.ref);
  const draft = raised && c.byId.get(raised.ref);
  const what = draft ? `: ${act(draft.body ?? {})}` : '';
  const knock = tie(c, l, 'knock') ?? 'a knock';
  if (b.answer === 'lapsed') {
    return `Wink counted it as a no: ${knock} waited too long and lapsed${what}`;
  }
  const where = { board: 'on the board', host: 'in the app' }[b.where] ?? 'where Wink asked';
  return `you answered ${text(b.answer, 'it')}, ${where}, to ${knock}${what}`;
}

function raised(b, l, c) {
  const draft = c.byId.get(l.ref);
  const what = draft ? `: ${act(draft.body ?? {})}` : '';
  return `Wink asked you before it acts (a knock)${what}`;
}

function backupTested(b) {
  const held = b.matched && b.verifies && b.opens;
  const files = Number.isFinite(b.files) ? ` of ${plural(b.files, 'file', 'files')}` : '';
  return `Wink tested a backup${files} by restoring a copy: ` +
    (held ? 'it matched, its log checked out and it opened' : 'it did not hold up');
}

// How the thinking page ended, in words.
const PAGE_ENDED = {
  go: 'a go typed on the page, which starts nothing',
  stopped: 'stopped by wink think stop',
  'the session ended': 'the Claude session that started it ended',
  idle: 'ten quiet minutes',
  fault: 'a fault',
};

// Each kind's sentence: (body, line, context) -> words, with no full stop at the end.
const SAY = {
  'gate.start': () => 'the gate started',
  'gate.stop': () => 'the gate stopped',
  'gate.fault': (b) => `the gate met a fault in ${text(b.what, 'one of its tools')}`,
  said: (b) => (Number.isFinite(b.chars)
    ? `you wrote ${plural(b.chars, 'character', 'characters')}`
    : 'you wrote a message'),
  'said.struck': (b, l, c) => 'Wink stopped counting a line as yours: the app started it, not ' +
    `you${tied(c, l, 'line')}`,
  'run.tainted': (b) => `Wink noted the session read outside content, through ${toolName(b.by)}` +
    `${typeof b.path === 'string' ? `: ${b.path}` : ''}`,
  'host.call': (b) => `Claude called ${toolName(b.as ?? b.tool)}: ` +
    `${VERDICT[b.verdict] ?? text(b.verdict, 'noted')}${b.reason ? ` (${noStop(b.reason)})` : ''}`,
  effect: (b, l) => (EFFECT[b.state]?.(b, l) ?? `Wink: ${act(b)}, ${text(b.state, 'noted')}`),
  receipt,
  draft: (b) => `Wink held Claude's request as a draft: ${act(b)}`,
  'knock.raised': raised,
  'knock.answered': answered,
  'grant.created': (b) => `you made the grant "${text(b.name, 'unnamed')}", a standing yes`,
  'grant.ended': (b) => `you ended the grant "${text(b.name, 'unnamed')}"`,
  'policy.approved': approved,
  'record.written': recorded,
  bench: (b) => `Wink ${BENCH[b.op] ?? `did ${text(b.op, 'work')} on the bench`}`,
  cleared: (b) => `you read ${text(b.path, 'a record')}, so it no longer waits for your reading`,
  'claim.closed': (b, l) => `${who(l)} closed a claim as ${text(b.as, 'done')}`,
  'record.deleted': (b, l) => {
    const files = Array.isArray(b.files) ? b.files : [];
    const kept = Array.isArray(b.blobs) ? b.blobs.length : 0;
    return `${who(l)} deleted a record${files.length ? `: ${files.join(', ')}` : ''}` +
      `${kept ? `, and ${plural(kept, 'kept version', 'kept versions')}` : ''}`;
  },
  same_as: (b) => ({
    confirmed: 'you said two records are the same thing',
    rejected: 'you said two records are different things',
  }[b.state] ?? 'Wink asked whether two records are the same thing'),
  'run.started': (b, l, c) => {
    const idea = ideaOf(c, { id: l.ref });
    return `Wink started a run, Claude working on its own${idea ? `, on ${idea}` : ''}`;
  },
  'run.ended': (b, l, c) => `the run ended: ${ENDED[b.ended] ?? text(b.ended, 'it ended')}` +
    `${b.reason ? `, ${noStop(b.reason)}` : ''}${tied(c, l, 'run')}`,
  'backup.tested': backupTested,
  arrival: (b) => `Wink took in something that arrived from ${text(b.from, 'outside')}`,
  'duty.fired': (b) => `Wink did a duty you set: ${text(b.action, 'its work')}` +
    `${b.outcome ? `; ${noStop(b.outcome)}` : ''}`,
  'standing.ended': (b, l) => `${who(l)} ended standing work, ${text(b.path, 'a duty')}`,
  'idea.woken': (b, l, c) => `Wink woke ${ideaOf(c, { id: l.ref }) ?? 'a shelved idea'}` +
    `${b.because ? `, because ${noStop(b.because)}` : ''}`,
  'plan.written': (b) => `Wink wrote the night's plan${b.night ? ` for ${b.night}` : ''}`,
  notice: (b) => `Wink showed you a notice: ${NOTICE[b.why] ?? text(b.why, 'something new')}`,
  'sample.drawn': (b) => `Wink drew this week's sample of ` +
    `${plural(Array.isArray(b.arrivals) ? b.arrivals.length : 0, 'arrival', 'arrivals')} for you`,
  freeze: (b) => (b.frozen ? 'you froze outward acts' : 'you lifted the freeze on outward acts'),
  'board.entered': (b) => `the board was entered, ${b.browser_opened
    ? 'in a browser Wink opened'
    : 'with an address Wink printed in a terminal'}`,
  // the thinking page, a beta: never the person's words, so no sentence quotes the page
  'beta.thinking.started': (b, l, c) => {
    const idea = ideaOf(c, { id: l.ref });
    const how = b.asked === 'terminal' ? 'as you typed in a terminal' : 'as you asked in Claude';
    return `Wink started the thinking page (a beta)${idea ? ` on ${idea}` : ''}, ${how}`;
  },
  'beta.thinking.ended': (b) => 'the thinking page (a beta) ended' +
    `${b.ended ? `: ${PAGE_ENDED[b.ended] ?? noStop(b.ended)}` : ''}` +
    `${typeof b.outcome === 'string' ? `; what came out is in ${b.outcome}` : ''}`,
};

// The lines a later line ties back to: a knock to its answer, a line to its strike, a run's start
// to its end. With `ties`, each is next to it ("above") or named by a short form of its ID on both;
// the earlier line's noun, by its kind.
const TIES = ['knock.answered', 'said.struck', 'run.ended'];
const NOUN = { 'knock.raised': 'knock', said: 'line', 'run.started': 'run' };

function tiesOf(lines) {
  const ties = new Map();
  const tagged = new Map();
  const at = new Map(lines.map((l, i) => [l.id, i]));
  lines.forEach((l, i) => {
    if (!TIES.includes(l.kind) || !at.has(l.ref)) return;
    const j = at.get(l.ref);
    const tag = String(l.ref).slice(-6);
    ties.set(l, { above: j === i - 1, tag });
    if (j !== i - 1) tagged.set(lines[j], tag);
  });
  return { ties, tagged };
}

/**
 * One sentence for each line, in the order given. `ideas`: [{ id, name, path }], to name an idea;
 * `ties`: true where the lines are read oldest first, one after another (the terminal), so an
 * answer can say "the knock above"; the board, newest first, leaves ties out.
 */
export function logSentences(lines, { ideas = [], ties = false } = {}) {
  const c = {
    ideas: Array.isArray(ideas) ? ideas : [],
    byId: new Map(lines.map((l) => [l.id, l])),
    ...(ties ? tiesOf(lines) : { ties: new Map(), tagged: new Map() }),
  };
  return lines.map((l) => {
    const say = SAY[l.kind];
    if (!say) return `a line of the kind ${l.kind} ${NO_WORDING}`;
    const words = say(l.body ?? {}, l, c);
    const tag = c.tagged.get(l);
    return tag ? `${words} (${NOUN[l.kind] ?? 'line'} #${tag})` : words;
  });
}
