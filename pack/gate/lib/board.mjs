// The board (CONTRACT section 9): the person's page, served by the long-running gate on
// 127.0.0.1 at a free port. It is entered through a single-use address that lives 30 seconds and
// is swapped for a cookie the page's scripts cannot read. That address goes only to the person's
// browser, opened by the gate, and never into an answer a model reads (S2 §19). Every request must
// name the board's own host; every change must be a POST with the cookie, the board's own Origin
// and the session's form token. Tokens and cookies live only in this process's memory: never in
// the log, on stderr or on disk, save the saved cases' stand-in for a browser (open(), below).

import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  unlinkSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import { Plain } from './paths.mjs';
import { sha256hex } from './canonical.mjs';
import { newId, now } from './ids.mjs';
import {
  FORMAT,
  KIT,
  LIMITS,
  UNIT,
  formatRecord,
  moneyUnit,
  parseRecord,
  readGrants,
} from './folder.mjs';
import {
  approvedSettings,
  approveFile,
  changedOutside,
  countRefused,
  isApproved,
  isFrozen,
  refusedToday,
  writeAtomic,
} from './anchor.mjs';
import { readAll, unclearedTainted } from './log.mjs';
import { grantProblem, onHardList } from './decide.mjs';
import { GATE_VERSION } from './tools.mjs';
import { SETTING as OPENS } from './byitself.mjs';
import { actsStatus, cancelHeld, checkAgain, lapseMs, onRecord, undoAct } from './act.mjs';
import { actOnYes, doing, grantWhy, newGrantProblem } from './act.mjs';
// S6 §5: every shelved idea with what would wake it, from pack/attend/, which draws nothing
import { shelved } from '../../attend/index.mjs';
import { PAGE } from '../../doctor/first-run.mjs';
import { approvalProblem, standingFiles } from './attend.mjs';
import { standing } from './claims.mjs';
import { TOOL_FOR, readTable, syncNote, toolFor } from './classify.mjs';
import { accountOf, presence, storeCommand } from './secret.mjs';
import { runStarts } from './runlines.mjs';
import { waitingForYou } from './waiting.mjs';
// the board's "I have read it", from the separation piece (S2 §9)
import { clearTainted } from './hook.mjs';
import {
  board as render,
  deleteView,
  refusal,
  runPage as runHtml,
  runsView,
  STYLE_HASH,
  viewPage,
} from '../../board/page.mjs';
import { enteredSentence, entriesOf, shape } from '../../board/view.mjs';
// stage 4's share (S4 §6, §10): the run settings' table, and parked work with its knocks
import { RUN_RULES, RUN_SETTINGS, parkedWork } from '../../run/view.mjs';
import { ideasStatus } from '../../work/ideas.mjs';
// stage 3's views and acts (S3 §5, §7, §8, §10)
import { mapView, toMarkdown, writeIndex } from '../../memory/map.mjs';
import { keepGuess, putBack, youView } from '../../memory/you.mjs';
import { closeClaim } from '../../memory/claims.mjs';
import { deletePlan } from '../../memory/forget.mjs';
import { runPage, runsList } from '../../memory/shown.mjs';
import { handPackKinds, kindsOfThing } from '../../memory/schema.mjs';
// stage 7's share (S7 §4, rulings): the pin screen, and the loaded packs' kinds for the map
import {
  importNames,
  importSources,
  chosenPacks,
  choosable,
  packKinds,
  packsState,
  proposedPacks,
  readPins,
  writeIdeaPacks,
  writePin,
} from './packs.mjs';
import {
  adoptFile,
  changes,
  formFaults,
  methodsNow,
  pointersOf,
  widenOnBoard,
} from '../../share/index.mjs';

const BODY_MAX = 8192;
// What else waits for the person, shown beside the knocks (waiting.mjs), by kind
const AWAITING = new Set(['duty', 'interest', 'packs', 'decision']);
const CONTROL = /[\x00-\x1f\x7f]/;
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
const HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'x-frame-options': 'DENY',
  // not no-referrer: a browser then sends `Origin: null` on the board's own forms, and they are
  // refused
  'referrer-policy': 'same-origin',
  'x-content-type-options': 'nosniff',
  'content-security-policy': `default-src 'none'; style-src ${STYLE_HASH}; ` +
    `form-action 'self'; frame-ancestors 'none'; base-uri 'none'`,
};
const NO_ENTRY = 'This board only opens from Wink itself: ask Claude to open the board, or ' +
  'type wink board in a terminal. The address it opens works once, for 30 seconds.';
// What the model reads when the board was opened, or could not be (S2 §19): never the address.
const OPENING = 'The board is opening in the person\'s browser. If it did not open, they type ' +
  'wink board in a terminal.';
const NO_BROWSER = 'Wink could not open a browser from here. The person opens the board by ' +
  'typing wink board in a terminal.';
const REFUSED = 'The board refused this request and changed nothing: ' +
  'it did not come from the board\'s own page.';

// What an entry's line keeps of the request (S2, after the yes reading): its user-agent, control
// characters removed, cut to this many characters.
const AGENT_MAX = 80;
const agentOf = (req) => [...String(req.headers['user-agent'] ?? '')
  .replace(/[\x00-\x1f\x7f-\x9f]/g, '')]
  .slice(0, AGENT_MAX)
  .join('');

const random = () => randomBytes(32).toString('base64url');
const same = (a, b) => typeof a === 'string' &&
  Buffer.byteLength(a) === Buffer.byteLength(b) &&
  timingSafeEqual(Buffer.from(a), Buffer.from(b));

// The person's browser, started on the address, never through a shell: true once it started.
export function launch(address) {
  let cmd, args, opts;
  if (process.platform === 'darwin') {
    [cmd, args, opts] = ['/usr/bin/open', [address]];
  } else if (process.platform === 'win32') {
    [cmd, args, opts] = ['cmd', ['/c', 'start', '""', address], { windowsVerbatimArguments: true }];
  } else {
    [cmd, args, opts] = ['xdg-open', [address]];
  }
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true, ...opts });
    child.once('spawn', () => {
      child.unref();
      resolve(true);
    });
    child.once('error', (err) => {
      process.stderr.write(`wink: could not open the browser: ${err.message}\n`);
      resolve(false);
    });
  });
}

// A form's date (yyyy-mm-dd, the last day it holds, here) or a full RFC 3339 time, as
// milliseconds; null if neither.
function expiry(s) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y, m - 1, d + 1).getTime();
  }
  return RFC3339.test(s) ? Date.parse(s) : null;
}

const DAY = 86_400_000;
const KEY = /^[0-9a-f]{64}$/;
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

// A draft's request sentence (the first line of its body) and the sha256 of all its bytes; nulls
// when unreadable.
function readDraft(dir, file) {
  try {
    if (!/^outbox\/[0-9a-f]{64}\.md$/.test(file)) return { request: null, sha: null };
    const bytes = readFileSync(join(dir, file));
    return {
      request: parseRecord(bytes.toString('utf8')).body.split('\n').find((x) => x.trim()) ?? null,
      sha: sha256hex(bytes),
    };
  } catch {
    return { request: null, sha: null };
  }
}

// A setting's value as the board accepts it, or the sentence that says why not.
const SETTING_RULES = {
  unseen_targets: [
    /^[^\x00-\x1f\x7f]*$/,
    'Write the patterns on one line, separated by commas.',
  ],
  // the amount alone; its unit is money_unit (the owner's answer 8); above 0 is refused apart
  money_per_day: [
    /^[0-9]+(\.[0-9]+)?$/,
    'Write the limit as a plain number, such as 0; its currency is money_unit, set on this page.',
  ],
  // a currency's short code, upper-cased before it is checked
  money_unit: [
    UNIT,
    'Write the money unit as a short code of three to five letters, such as the three letters ' +
      'a bank statement shows for your currency.',
  ],
  outbox_delay_minutes: [
    /^[1-9][0-9]*$/,
    'Write the delay as a whole number of minutes, at least 1.',
  ],
};
SETTING_RULES.money_per_week = SETTING_RULES.money_per_day;
// loads what Wink keeps about the person (S3 §8); off by default
SETTING_RULES.profile = [/^(on|off)$/, 'The profile is on or off.'];
// the runner's five settings (S4 §6, §10), under Limits through the same form
Object.assign(SETTING_RULES, RUN_RULES);
// where the backup goes (S5 §10): a full path, or empty for none; the one place a model's backup
// is free (the ruling of 10 December 2026, "Where a backup may go")
SETTING_RULES.backup_to = [
  /^(|\/.*)$/,
  'Write the backup place as a full path, starting with /, or leave it empty for none.',
];
// S6 §8: the two of the six budgets for standing work that are not a whole number
SETTING_RULES.night_window = [
  /^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/,
  'Write the night window as two times of day, like 23:00-07:00.',
];
SETTING_RULES.night_split = [
  /^\d{1,3}, ?\d{1,3}, ?\d{1,3}$/,
  'Write the split as three whole numbers, like 60, 25, 15.',
];
// where an exported method may go unasked (S7 rulings: an export follows the backup's rule)
SETTING_RULES.export_to = [
  /^(|\/.*)$/,
  'Write the export place as a full path, starting with /, or leave it empty for none.',
];
// S7, rulings after the real host: the dial and the packs turned off are set here too
SETTING_RULES.packs_off = [
  /^([a-z0-9]+(-[a-z0-9]+)*(, ?[a-z0-9]+(-[a-z0-9]+)*)*)?$/,
  'Write the packs to turn off by their names, separated by commas, or leave it empty for none.',
];
// the owner's answer 7 (11 December 2026): the board opens by itself when something waits; on
// until the person turns it off
SETTING_RULES[OPENS] = [/^(on|off)$/, 'The board opening by itself is on or off.'];
const SETTINGS = {
  ...LIMITS,
  money_unit: '',
  ...RUN_SETTINGS,
  backup_to: '',
  export_to: '',
  methods_per_run: '3',
  packs_off: '',
  [OPENS]: 'on',
};
// Why a money limit that is a number is still not taken, or null (the owner's answer 8): above 0
// it needs a money unit chosen first, and it waits for a lawyer's review either way.
function moneyProblem(key, value, present) {
  if (!/^money_per_/.test(key) || Number(value) === 0) return null;
  if (!moneyUnit(present).unit) {
    return 'A spending limit above 0 needs a money unit first: choose one under money_unit on ' +
      'this page. Even then, a limit above 0 waits for a lawyer\'s review, so it stays 0 for now.';
  }
  return 'Money stays at 0 until a lawyer\'s review, so a spending limit above 0 is not taken yet.';
}

// the places a setting names, which the board says plainly when a sync service copies them away
const PLACES = { backup_to: 'a backup', export_to: 'an exported method' };

// What a yes on the board did, in one sentence (S4, rulings after the rehearsal): sent with its
// receipt, held until its time, or not sent and why, in the first sentence of the act's reason.
function went(k, r) {
  const what = doing(k.verb, k.target);
  if (r.verdict === 'done') return `Sent: ${what}, with receipt ${r.receipt}.`;
  if (r.verdict === 'held') {
    return `Held in the outbox: ${what} goes at ${r.until} unless you cancel it there.`;
  }
  // a reading you allowed after a send (S2 §19): the session reads it when it asks again
  if (r.verdict === 'read') {
    return `Read: ${what}; the session that asked has it when it asks again.`;
  }
  const why = String(r.reason ?? 'Wink gave no reason.').split(/(?<=\.)\s/)[0];
  return `Not sent: ${what}; ${why}`;
}

// The pin screen (S7 §4, and the rulings of 11 December 2026): each pack in packs/, what it holds
// (its three headed parts, its files with their sizes, its tools and what each reaches) and
// whether it is loaded; for a pack that changed since its pin, the files added, removed and
// changed. Pinning is the person's act, here, on the bytes he was shown. Each method is shown
// whole, its steps included, since that is the text Wink will read as instructions (rulings after
// the real host); a refused pack shows only that it is refused, and its files. Below the packs,
// the packs each idea works under, which the person chooses here.
function packsView(dir, state) {
  const pins = readPins(dir, state);
  const sections = packsState(dir, state).filter((p) => p.files).map((p) => {
    const pin = pins.find((x) => x.pack === p.name);
    const diff = pin?.approved && pin.sha256 !== p.identity ? changes(pin.files, p.files) : null;
    const mark = (path) => [['added', 'added since you pinned it'],
      ['changed', 'changed since you pinned it']].find(([k]) => diff?.[k].includes(path))?.[1];
    const files = [
      ...p.files.map((x) => ({ text: `${x.path}, ${x.bytes} bytes`, meta: mark(x.path) })),
      ...(diff?.removed ?? []).map((x) => ({ text: x, meta: 'removed since you pinned it' })),
    ];
    if (p.refused) return refusedSection(p, files);
    const parts = Object.entries(p.parts ?? {}).map(([heading, text]) => ({
      text: `${heading}: ${text || '(nothing written)'}`,
    }));
    const tools = p.tools.map((t) => ({
      text: `${t.name} reaches ${t.scheme}`,
      meta: t.file ? t.manifest?.touches : 'one of Wink\'s own tools, which the pack only names',
    }));
    // the text the pack puts before the model, whole, as it will be given (S7, "Rulings after
    // the cases were written", 11 December 2026): what the person says yes to with his pin
    const read = [
      ...pointersOf([{ ...p, loaded: true }], Infinity).map((m, i) => ({
        text: m.text,
        sub: methodWhole(p.methods[i]),
      })),
      ...(p.kinds ?? []).map((k) => ({ text: `${k.kind}: ${k.rule ?? ''}` })),
    ];
    return {
      heading: `The pack ${p.name}${p.shipped ? ', as it shipped with Wink' : ''}`,
      gloss: p.loaded ? 'Loaded: Wink offers its methods to the ideas you put under it.' : p.why,
      items: [
        ...parts,
        {
          text: 'Text Wink will read as instructions once you pin this pack: ' +
            'each written way of working whole, its steps included, and each kind of ' +
            'thing it adds. Read it as you would a note telling Wink what to do.',
          sub: read.length ? read : [{ text: 'None.' }],
        },
        { text: `Its files, ${p.files.length}`, sub: files },
        { text: `Its tools, ${p.tools.length}`, sub: tools },
        {
          text: p.loaded ? 'Pinned as it is now.' : 'Not loaded.',
          offers: { pin: p.name, identity: p.identity, on: p.loaded ? 'no' : 'yes' },
        },
      ],
    };
  });
  return {
    title: 'The packs',
    gloss: 'A pack teaches Wink one kind of work: written ways of working, checks, kinds of ' +
      'thing, and tools over adapters Wink already has. Anyone can write one, so none is used ' +
      'until you pin it here, on the exact files you see; a pack that changes waits for your ' +
      'pin again. A pack never holds code and never changes what Wink may do.',
    sections: [...sections, ideaPacksSection(dir, state)],
  };
}

// A method's three parts, each line as written, the markdown stars left out.
const methodWhole = (m) => Object.entries(m?.whole ?? {}).map(([heading, text]) => ({
  text: `${heading}:`,
  sub: text.split('\n').map((l) => l.replace(/\*\*/g, '').trim()).filter(Boolean)
    .map((l) => ({ text: l })),
}));

// A pack refused for what it holds: nothing in it is read, so only the reason and its files.
const refusedSection = (p, files) => ({
  heading: `The pack ${p.name}`,
  gloss: p.why,
  items: [
    { text: 'Refused whole: nothing in it is read, offered to an idea or pinned.' },
    { text: `Its files, ${p.files.length}`, sub: files },
  ],
});

// Each idea, the packs it works under, and a proposal of Wink's waiting for the person's yes.
function ideaPacksSection(dir, state) {
  const lines = readAll(dir);
  const items = ideasStatus(dir).map((i) => {
    const chosen = chosenPacks(dir, state, i.id);
    const proposed = proposedPacks(dir, lines, i.id);
    const waiting = proposed && proposed.join() !== chosen.join() ? proposed : null;
    return {
      text: `${i.name}: works under ${chosen.join(', ') || 'no pack yet'}`,
      meta: waiting ? `Wink proposes ${waiting.join(', ')} for it.` : null,
      offers: { ideaPacks: { idea: i.id, packs: chosen.join(', '), proposed: waiting } },
    };
  });
  return {
    heading: 'The packs each idea works under',
    gloss: 'Wink offers an idea the methods of the packs you choose for it here, and no ' +
      'other pack\'s. Name pinned packs by commas, in the order you want them offered.',
    items,
  };
}

// S7 rulings: an import is the person's act. A file he placed in inbox/imports/ is listed on
// /methods, each with what adoption would make of it, and adopted only by his press of "Adopt"
// there; nothing else reads that folder, and standing work never looks there.
const IMPORT_MAX = 16_384;
function importBytes(dir, name) {
  const root = join(dir, 'inbox', 'imports');
  if (!/^[^/\\]+$/.test(name ?? '') || CONTROL.test(name) || name.startsWith('.')) {
    throw new Plain('That is not a file in inbox/imports/.');
  }
  let real;
  try {
    real = realpathSync(join(root, name));
  } catch {
    throw new Plain(`There is no file ${name} in inbox/imports/.`);
  }
  const st = lstatSync(real);
  if (!real.startsWith(`${realpathSync(root)}/`) || !st.isFile()) {
    throw new Plain(`${name} is not a plain file in inbox/imports/, so it cannot be adopted.`);
  }
  if (st.size > IMPORT_MAX) {
    throw new Plain(`${name} holds ${st.size} bytes, more than the ${IMPORT_MAX} a method ` +
      'file may hold.');
  }
  return readFileSync(real);
}

// /methods (S7 §6, §7, §8, and "Rulings on the last pieces"): what the person may adopt (a file
// he placed in inbox/imports/, a file `wink import` filed, a first-party catalogue method) into an
// idea he chooses, and his learned methods, which he alone widens.
function methodsView(dir) {
  const lines = readAll(dir);
  const ideas = ideasStatus(dir).map((i) => ({ id: i.id, name: i.name }));
  const offer = (kind, value) => (ideas.length ? { adopt: { kind, value, ideas } } : null);
  const files = importNames(dir).sort().map((name) => {
    let why = null;
    try {
      const faults = formFaults(importBytes(dir, name).toString('utf8'));
      why = faults.length ? `Adoption would refuse it: ${faults.join(', ')}.` : null;
    } catch (err) {
      if (!(err instanceof Plain)) throw err;
      why = err.message;
    }
    return { text: name, meta: why ?? 'A method in the fixed form, from outside.',
      offers: why ? null : offer('file', name) };
  });
  const sources = importSources(dir, lines).map((s) => ({
    text: s.from.replace(/^import:/, ''),
    meta: 'Filed by wink import: text from outside, which no run uses until you adopt it.',
    offers: offer('source', s.id),
  }));
  const shipped = readTable(readFileSync(join(KIT, 'packs', 'CATALOGUE.md'), 'utf8')).rows
    .map((r) => ({ text: `${r.pack}/${r.method}: ${r['when to use']}`,
      offers: offer('catalogue', `${r.pack}/${r.method}`) }));
  const learned = methodsNow(dir, lines).map((m) => ({
    text: `${m.name}, used ${m.scope === 'global' ? 'in every project' : `in ${m.scope}`}`,
    meta: m.tainted
      ? 'Written after Wink read something from outside: read it and clear it first.'
      : `From ${m.source === 'outside' ? 'outside' : m.source === 'gate' ? 'a pack' : 'Wink'}.`,
    offers: m.tainted || m.scope === 'global'
      ? null
      : { widen: m.id, project: !/^project:/.test(m.scope) },
  }));
  return {
    title: 'Methods',
    gloss: 'A method is a written way of doing a piece of work. Wink offers one to an idea only ' +
      'when it learned it there or you put it there: adopting one, or widening one to a whole ' +
      'project or to every project, is yours to do, here. A method from outside stays text from ' +
      'outside: Wink never runs it, nothing in it is a grant or a setting, and a run that opens ' +
      'it is marked as having read content from outside.',
    sections: [
      { heading: 'Waiting in inbox/imports/', items: files },
      { heading: 'Filed by wink import', items: sources },
      { heading: 'The first-party catalogue', items: shipped },
      { heading: 'Learned and adopted methods', items: learned },
    ],
  };
}

export function makeBoard(ctx) {
  let server = null, port = 0;
  // the map's kinds of thing include the loaded packs' (S7 §4), which rest on the pins
  handPackKinds((folder) => packKinds(folder, ctx.state));
  // entry token -> { until, session, browser }; kept after use, so a second use can end the
  // session the first made. `browser`: the gate opened a browser on this address.
  const tokens = new Map();
  // cookie value -> { form, entry }: the form token every change must carry, and the ID of the
  // board.entered line its entry wrote
  const sessions = new Map();
  // record ID -> { value, until }: a delete's first answer, which its second must carry (S3 §5)
  const confirms = new Map();
  const ttl = Number(ctx.env.WINK_TOKEN_TTL_MS) > 0 ? Number(ctx.env.WINK_TOKEN_TTL_MS) : 30_000;
  // a browser shares cookies across ports, so each gate's board names its own
  const cookie = () => `wink_board_${port}`;

  const send = (res, status, html, extra = {}) => {
    res.writeHead(status, { ...HEADERS, ...extra });
    res.end(html);
  };
  const home = (res, extra = {}) => send(res, 303, '', { location: '/', ...extra });

  // A try to enter that the board refused (S2, after the yes reading): counted for the day in the
  // state directory, never a log line each. A count that cannot be written never stops a refusal.
  function refused() {
    try {
      countRefused(ctx.state);
    } catch (err) {
      process.stderr.write(`wink: a refused try at the board was not counted: ${err.message}\n`);
    }
  }

  // Every entry is a log line (S2, after the yes reading), written by the gate before the cookie is
  // handed back, so an entry the log cannot hold does not happen. Its body holds whether the gate
  // opened a browser on this address and the request's user-agent, never the token, the cookie or
  // the address; the time is the line's own.
  function enter(token, req, res) {
    const entry = token ? tokens.get(token) : undefined;
    if (!entry || entry.session || Date.now() > entry.until) {
      // Used twice: whoever came first may not be the person, so the session it made ends too.
      if (entry?.session) sessions.delete(entry.session);
      refused();
      return send(res, 401,
        refusal(`That board address was already used, or is too old. ${NO_ENTRY}`));
    }
    const line = ctx.log({
      source: 'gate',
      stamp: 'happened',
      kind: 'board.entered',
      body: { browser_opened: entry.browser, agent: agentOf(req) },
    });
    entry.session = random();
    sessions.set(entry.session, { form: random(), entry: line.id });
    home(res, { 'set-cookie': `${cookie()}=${entry.session}; HttpOnly; SameSite=Strict; Path=/` });
  }

  function sessionOf(req) {
    const pair = (req.headers.cookie ?? '')
      .split(/;\s*/)
      .find((c) => c.startsWith(`${cookie()}=`));
    return pair ? sessions.get(pair.slice(cookie().length + 1)) : undefined;
  }

  // The body as form fields, or null when it is not a small urlencoded form.
  function readForm(req) {
    if (!String(req.headers['content-type']).startsWith('application/x-www-form-urlencoded') ||
        Number(req.headers['content-length']) > BODY_MAX) {
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      const chunks = [];
      let size = 0;
      req.on('data', (c) => {
        size += c.length;
        if (size <= BODY_MAX) {
          chunks.push(c);
        } else {
          req.pause();
          resolve(null);
        }
      });
      req.on('end', () => resolve(new URLSearchParams(Buffer.concat(chunks).toString('utf8'))));
      req.on('error', () => resolve(null));
    });
  }

  // Knocks still waiting: raised, unanswered, not lapsed. `intact`: the draft still holds the
  // sentence that was asked and, where the draft line recorded the whole file's hash, exactly the
  // bytes it held then; else no Yes.
  function waitingKnocks(dir) {
    // Only lines the heads vouch for, as wink_approve reads them before it believes a yes.
    const lines = onRecord(dir, ctx.state, readAll(dir));
    const lapse = lapseMs(dir, ctx.state);
    const answered = new Set(lines.filter((l) => l.kind === 'knock.answered').map((l) => l.ref));
    const drafts = new Map(lines.filter((l) => l.kind === 'draft').map((l) => [l.id, l.body]));
    const raised = lines.filter((l) => l.kind === 'knock.raised' && drafts.has(l.ref));
    return raised
      .filter((l) => !answered.has(l.id) && Date.now() - Date.parse(l.at) <= lapse)
      .reverse()
      .map((l) => {
        const d = drafts.get(l.ref);
        const { request, sha } = readDraft(dir, d.file);
        const recorded = l.body.file_sha256 ?? d.file_sha256;
        const week = raised.filter((x) => Date.now() - Date.parse(x.at) <= 7 * DAY &&
          drafts.get(x.ref).verb === d.verb &&
          drafts.get(x.ref).target === d.target).length;
        return {
          id: l.id,
          at: l.at,
          draft: d.file,
          key: d.key,
          verb: d.verb,
          target: d.target,
          week,
          request,
          sha: l.body.request_sha256,
          intact: request !== null &&
            sha256hex(Buffer.from(request, 'utf8')) === l.body.request_sha256 &&
            (!recorded || recorded === sha),
        };
      });
  }

  // Files changed outside the board: under policy/, schema.md while it holds a kind Wink added
  // that the person has not accepted (S3 §9), and each duty or interest not ended whose bytes are
  // not the ones approved (S6 §2): new, or edited after approval.
  const standingWaiting = (dir) => standingFiles(dir, ctx.state)
    .filter((f) => !f.approved && !f.ended);
  const waiting = (dir, s = join(dir, 'schema.md')) => [
    ...changedOutside(ctx.state, dir),
    ...(existsSync(s) &&
      !isApproved(ctx.state, s, sha256hex(readFileSync(s))) &&
      kindsOfThing(dir, { approved: false }).some((k) => k.state === 'pending')
      ? ['schema.md']
      : []),
    ...standingWaiting(dir).map((f) => f.path),
  ];

  // Why a project's settings file cannot be approved for the money unit it names, or null (the
  // owner's answer 8): a project counts money in the folder's unit or names none.
  function projectUnit(dir, rel, bytes) {
    if (!/^policy\/projects\/[^/]+\.md$/.test(rel)) return null;
    let named;
    try {
      named = parseRecord(bytes.toString('utf8'), rel).header.get('money_unit')?.trim();
    } catch {
      return null;
    }
    const { unit } = moneyUnit(approvedSettings(dir, ctx.state));
    if (!named || named === unit) return null;
    const folders = unit ?? 'not chosen yet';
    return `${rel} names the money unit ${named}, and the folder's is ${folders}. ` +
      'A project counts money in the folder\'s unit only, since Wink never converts; take ' +
      'money_unit out of the project\'s file, or change the folder\'s under Limits.';
  }

  // First run's page (S5, rulings after the real host), shown first until the person closes it:
  // its text while it is as first run wrote it (its bytes recorded with the anchor) and not closed
  // on the board; else null. Closing writes `first-run-closed` in the state directory, naming the
  // page, as the freeze is a file there; neither is logged.
  const closedFile = () => join(ctx.state, 'first-run-closed');
  function welcome(dir) {
    const file = join(dir, PAGE);
    let bytes;
    try {
      bytes = readFileSync(file);
    } catch {
      return null;
    }
    if (!isApproved(ctx.state, file, sha256hex(bytes))) return null;
    let closed = '';
    try {
      closed = readFileSync(closedFile(), 'utf8');
    } catch {
      // not closed yet
    }
    return closed.split('\n')[0] === file ? null : { text: bytes.toString('utf8'), file };
  }

  // A stage 3 act (S3 §17): refused, the plain sentence beside it; done, index/map.md and
  // index/you.md are rebuilt (S3 §5, §10), as they are when the gate stops, and it answers the
  // page to go back to. A failed rebuild never stops it.
  function stage(where, act = () => {}) {
    try {
      act();
    } catch (err) {
      if (err instanceof Plain) return { where, text: err.message };
      throw err;
    }
    try {
      const { dir } = ctx.folder();
      const lines = readAll(dir);
      writeIndex(dir, 'map.md', toMarkdown(mapView(dir, lines)));
      writeIndex(dir, 'you.md', toMarkdown(youView(dir, lines)));
    } catch (err) {
      if (!(err instanceof Plain)) {
        process.stderr.write(`wink: index/ was not rebuilt: ${err.message}\n`);
      }
    }
    return where;
  }

  function writeGrant(dir, header, line) {
    const file = join(dir, 'policy', 'grants', `${header.get('id')}.md`);
    const text = formatRecord(header);
    writeAtomic(file, text);
    const sha = sha256hex(Buffer.from(text, 'utf8'));
    approveFile(ctx.state, file, sha);
    ctx.log({ source: 'user', stamp: 'said', ref: header.get('id'), ...line(sha) });
  }

  // Undo and Check again on a receipt (S2 §11): the act's own answer runs it; a verdict outside
  // `went` shows that answer's reason beside the receipts, or `otherwise` when it gives none.
  async function receipt(f, run, went, otherwise) {
    if (!KEY.test(f.get('key') ?? '')) {
      return { where: 'receipts', text: 'Wink has no act with that key.' };
    }
    const r = await run(ctx, f.get('key'));
    return went.includes(r.verdict) ? null : { where: 'receipts', text: r.reason ?? otherwise };
  }

  // Each action returns null when done, or { where, text }: a plain sentence shown beside its form.
  const ACTIONS = {
    '/grants'(f, dir) {
      const v = (k) => (f.get(k) ?? '').trim();
      const no = (text) => ({ where: 'grants', text });
      if ([...f.values()].some((x) => CONTROL.test(x.trim()))) {
        return no('Each answer must be a single line.');
      }
      if (!v('name') || !v('verb') || !v('target')) {
        return no('A grant needs a name, what it may do (a verb) and where (a target).');
      }
      if (onHardList(v('verb'))) {
        return no(`"${v('verb')}" is on Wink's hard list: ` +
          'Wink never does it, and no grant can change that.');
      }
      if (!/^[1-9][0-9]*$/.test(v('limit_count'))) {
        return no('Say how many times, as a whole number from 1 up.');
      }
      if (!['day', 'week'].includes(v('limit_period'))) return no('Choose per day or per week.');
      if (v('limit_amount') && !/^[0-9]+(\.[0-9]+)?$/.test(v('limit_amount'))) {
        return no('The most per act must be a number.');
      }
      const ends = expiry(v('expires'));
      if (ends === null || Number.isNaN(ends)) {
        return no('A grant needs a last day. Permission with no end is not a grant.');
      }
      if (ends <= Date.now()) {
        return no('That last day has already passed. Choose a day still to come.');
      }
      // S6 §7: until the end of this day, its acts are only simulated
      const dry = v('dry_run_until') ? expiry(v('dry_run_until')) : null;
      if (Number.isNaN(dry) || (v('dry_run_until') && dry === null)) {
        return no('The last day of practice must be a day, or left empty for none.');
      }
      const at = now();
      // S6 §7, the rulings after the real host: a dry run shorter than the least is refused here
      const short = newGrantProblem(dir, ctx.state, {
        target: v('target'),
        created: at,
        ...(dry === null ? {} : { dry_run_until: now(new Date(dry)) }),
      });
      if (short) return no(short);
      const header = new Map([
        ['id', newId()],
        ['type', 'grant'],
        ['format', FORMAT],
        ['created', at],
        ['source', 'user'],
        ...['name', 'verb', 'target', 'limit_count', 'limit_period'].map((k) => [k, v(k)]),
      ]);
      if (v('limit_amount')) header.set('limit_amount', v('limit_amount'));
      if (v('limit_amount') && v('limit_unit')) header.set('limit_unit', v('limit_unit'));
      header.set('expires', now(new Date(ends)));
      if (dry !== null) header.set('dry_run_until', now(new Date(dry)));
      header.set('approved_on', `board, ${at}`);
      writeGrant(dir, header, (sha) => ({
        kind: 'grant.created',
        body: { name: v('name'), file_sha256: sha, where: 'board' },
      }));
      return null;
    },
    // Ending a grant: its expires becomes now and an `ended` line says where; the new bytes are
    // approved.
    '/grants/end'(f, dir) {
      const e = readGrants(dir).find((x) => x.grant?.id === f.get('id'));
      if (!e || grantProblem(e, isApproved(ctx.state, e.file, e.sha256), Date.now())) {
        return { where: 'grants', text: 'That grant is not live, so there is nothing to end.' };
      }
      const { header } = parseRecord(readFileSync(e.file, 'utf8'));
      const at = now();
      header.set('expires', at).set('ended', `board, ${at}`);
      writeGrant(dir, header, (sha) => ({
        kind: 'grant.ended',
        body: { name: header.get('name') ?? '', file_sha256: sha, where: 'board' },
      }));
      return null;
    },
    // The person's answer to one knock, logged as wink_approve logs it, with where: board.
    async '/knocks'(f, dir) {
      const k = waitingKnocks(dir).find((x) => x.id === f.get('knock'));
      const answer = f.get('answer');
      if (!k) {
        return {
          where: 'knocks',
          text: 'That knock is no longer waiting: it was answered, or it lapsed.',
        };
      }
      if (answer === 'yes' && !k.intact) {
        return {
          where: 'knocks',
          text: 'The draft in outbox/ was changed after Wink asked, so Yes is refused: ' +
            'what you would read is not what Wink asked to do. ' +
            'Say No, and ask Claude to ask again.',
        };
      }
      if (answer !== 'no' && answer !== 'yes') {
        return { where: 'knocks', text: 'Choose Yes or No.' };
      }
      ctx.log({ source: 'user', stamp: 'said', kind: 'knock.answered', ref: k.id,
        body: { request_sha256: k.sha, answer, where: 'board' } });
      // a held act that came back as this knock never goes
      if (answer === 'no' && KEY.test(k.key ?? '')) cancelHeld(ctx, k.key);
      if (answer === 'no') return null;
      // A yes sends the act, by the key its draft recorded (S4, rulings after the rehearsal); the
      // person reads what happened in one sentence.
      return { where: 'knocks', text: went(k, await actOnYes(ctx, k.id)), told: true };
    },
    // The outbox, receipts and limits (S2 §11, §16). Each answers null when done, or the sentence
    // why not.
    '/outbox/cancel'(f) {
      return KEY.test(f.get('key') ?? '') && cancelHeld(ctx, f.get('key'))
        ? null
        : {
          where: 'outbox',
          text: 'That act is not waiting in the outbox any more: it went, or it was cancelled.',
        };
    },
    '/receipts/undo': (f) =>
      receipt(f, undoAct, ['done', 'held', 'knock'], 'The undo did not go.'),
    '/receipts/check': (f) =>
      receipt(f, checkAgain, ['done'], 'Wink still cannot tell whether it arrived.'),
    '/tainted/clear'(f) {
      const r = clearTainted(ctx, f.get('path') ?? '');
      return typeof r === 'string' ? { where: 'knocks', text: r } : null;
    },
    // A limit changed: settings.md rewritten with the one key, its new bytes approved,
    // policy.approved logged (S2 §6).
    '/settings'(f, dir) {
      const key = f.get('key') ?? '';
      const typed = (f.get('value') ?? '').trim();
      const value = key === 'money_unit' ? typed.toUpperCase() : typed;
      const look = (f.get('look_again') ?? '').trim();
      const no = (text) => ({ where: 'limits', text });
      if (!Object.hasOwn(SETTINGS, key) && key !== 'profile') {
        return no('That is not one of the limits on this page.');
      }
      const [rule, why] = SETTING_RULES[key] ?? [/^[0-9]+$/, `Write ${key} as a whole number.`];
      if (!rule.test(value)) return no(why);
      const present = approvedSettings(dir, ctx.state);
      const money = moneyProblem(key, value, present);
      if (money) return no(money);
      // a place under a synced folder is said in one sentence before it is saved
      const note = Object.hasOwn(PLACES, key) && value && syncNote(present, value, PLACES[key]);
      if (note && f.get('synced') !== 'yes') {
        return no(`${note} To keep it, tick "Save it anyway" and press Change again.`);
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(look) || Number.isNaN(expiry(look))) {
        return no('Choose the day you want to look at this limit again.');
      }
      const file = join(dir, 'policy', 'settings.md');
      const bytes = readFileSync(file);
      if (!isApproved(ctx.state, file, sha256hex(bytes))) {
        return no('policy/settings.md was changed outside the board. ' +
          'Approve or undo that change first, ' +
          'so nothing you have not read is approved with yours.');
      }
      const { header, body } = parseRecord(bytes.toString('utf8'), 'policy/settings.md');
      const from = header.get(key) ?? null;
      const text = formatRecord(header.set(key, value), body);
      const sha = sha256hex(Buffer.from(text, 'utf8'));
      writeAtomic(file, text);
      approveFile(ctx.state, file, sha);
      ctx.log({
        source: 'user',
        stamp: 'said',
        kind: 'policy.approved',
        body: {
          path: 'policy/settings.md',
          file_sha256: sha,
          changed: { [key]: { from, to: value } },
          look_again: look,
        },
      });
      return null;
    },
    '/policy/approve'(f, dir) {
      const rel = f.get('path');
      if (!waiting(dir).includes(rel)) {
        return { where: 'policy', text: 'That file is not waiting to be approved.' };
      }
      const file = join(dir, rel);
      // read once: the bytes whose hash is checked are the bytes kept and approved
      const bytes = readFileSync(file);
      if (sha256hex(bytes) !== f.get('sha')) {
        return {
          where: 'policy',
          text: `${rel} changed again since this page was shown, so nothing was approved. ` +
            'Read it again first.',
        };
      }
      const standing = standingWaiting(dir).find((s) => s.path === rel);
      const why = approvalProblem(standing?.header) ?? projectUnit(dir, rel, bytes);
      // a duty or interest is answered under what waits for the person
      if (why) return { where: standing ? 'knocks' : 'policy', text: why };
      // the bytes he approved, kept as a blob
      approveFile(ctx.state, file, ctx.keep(bytes));
      ctx.log({
        source: 'user',
        stamp: 'said',
        kind: 'policy.approved',
        body: { path: rel, file_sha256: f.get('sha') },
      });
      return null;
    },
    // A pack pinned, or turned off, by the person (S7 §4, rulings): its pin file written on the
    // bytes this page showed, recorded approved, and logged as his.
    '/packs/pin'(f, dir) {
      const no = (text) => ({ where: '/packs', text });
      const p = packsState(dir, ctx.state).find((x) => x.name === f.get('pack') && x.identity);
      if (!p) return no('Wink has no pack of that name in packs/.');
      if (p.refused) return no(`The pack ${p.name} cannot be pinned: ${p.refused}.`);
      if (p.identity !== f.get('identity')) {
        return no(`The pack ${p.name} changed since this page was shown, so nothing was ` +
          'pinned. Read it again first.');
      }
      const on = f.get('on') !== 'no';
      const pin = writePin(dir, ctx.state, p, on);
      ctx.log({
        source: 'user',
        stamp: 'said',
        kind: 'policy.approved',
        body: { path: pin.path, file_sha256: pin.sha256, pack: p.name, sha256: p.identity, on },
      });
      return stage('/packs');
    },
    // The packs an idea works under, chosen by the person (S7, rulings after the real host): his
    // press is the choice, written and recorded approved, logged as his.
    '/ideas/packs'(f, dir) {
      const idea = ideasStatus(dir).find((i) => i.id === f.get('idea'));
      if (!idea) return { where: '/packs', text: 'Wink has no such idea.' };
      return stage('/packs', () => {
        const project = /^projects\/([^/]+)\//.exec(idea.path)[1];
        const names = choosable(dir, ctx.state, project, f.get('packs') ?? '');
        const made = writeIdeaPacks(dir, ctx.state, idea.id, names);
        ctx.log({ source: 'user', stamp: 'said', kind: 'policy.approved',
          body: { path: made.path, file_sha256: made.sha256, idea: idea.id, packs: names } });
      });
    },
    // A method the person adopts from inbox/imports/ (S7 rulings): his press is the act; the file
    // is copied by hash into methods/, outside content, in the idea he chose.
    '/methods/adopt'(f, dir) {
      const [kind, value] = [f.get('kind') ?? '', f.get('value') ?? ''];
      return stage('/methods', () => adoptFile(ctx, {
        kind,
        value,
        bytes: kind === 'file' ? importBytes(dir, value) : undefined,
        idea: f.get('idea') ?? '',
      }));
    },
    // A learned method widened by the person (S7, "Rulings on the last pieces"): his press is the
    // act; to his project, or to every project.
    '/methods/widen': (f) => stage('/methods', () => widenOnBoard(ctx, {
      method: f.get('method') ?? '',
      to: f.get('to') ?? '',
    })),
    // First run's page closed: the board stops showing it first; the page stays in the folder.
    '/welcome/close'(f, dir) {
      writeAtomic(closedFile(), `${join(dir, PAGE)}\nClosed on the board at ${now()}.\n`);
      return null;
    },
    // The freeze is the file `frozen` in the state directory (CONTRACT section 12); freezing and
    // lifting it are the person's, each a log line (S2 §19).
    '/freeze'(f) {
      const file = join(ctx.state, 'frozen');
      const on = f.get('frozen');
      if (on === 'on') {
        writeAtomic(file, `Frozen on the board at ${now()}.\n`);
      } else if (on === 'off') {
        if (existsSync(file)) unlinkSync(file);
      } else {
        return { where: 'freeze', text: 'Choose to freeze or to lift the freeze.' };
      }
      ctx.log({ source: 'user', stamp: 'said', kind: 'freeze',
        body: { frozen: on === 'on', where: 'board' } });
      return null;
    },
    // Stage 3's four (S3 §17): close a claim, put back a relationship change (and keep a guess),
    // answer a same-as link, delete.
    '/claims/close': (f, dir) => stage(f.get('back') === '/you' ? '/you' : '/map', () =>
      closeClaim(
        { claim: f.get('claim'), as: f.get('as'), why: f.get('why')?.trim() || undefined },
        ctx, dir, readAll(dir), 'user')),
    '/you/put-back': (f, dir) =>
      stage('/you', () => putBack(f.get('change'), ctx, dir, readAll(dir))),
    '/you/keep': (f, dir) =>
      stage('/you', () => keepGuess(f.get('guess'), f.get('text'), ctx, dir, readAll(dir))),
    // only a pair waiting for him, so a line never pairs two kinds of record
    '/same-as'(f, dir) {
      const [a, b] = [f.get('a'), f.get('b')];
      const state = { same: 'confirmed', different: 'rejected' }[f.get('answer')];
      const last = readAll(dir).findLast((l) => l.kind === 'same_as' &&
        [l.body.a, l.body.b].sort().join() === [a, b].sort().join());
      if (last?.body.state === 'pending' && typeof state === 'string') {
        return stage('/map', () => ctx.log({
          source: 'user',
          stamp: 'said',
          kind: 'same_as',
          body: { a, b, state },
        }));
      }
      return { where: '/map', text: 'Those two are not waiting for your answer.' };
    },
    // Asked twice: the first answer leads to the second question; only the second deletes. The
    // first issues a single-use value for that record, held here and shown in the second form; the
    // second is refused without it, or with one used, replaced or two minutes old.
    '/delete'(f, dir) {
      const id = f.get('id') ?? '';
      if (f.get('step') !== '2') {
        confirms.set(id, { value: random(), until: Date.now() + 120_000 });
        return `/delete?step=2&id=${encodeURIComponent(id)}`;
      }
      const held = confirms.get(id);
      confirms.delete(id); // single use, whatever the answer
      if (!held || Date.now() > held.until || !same(f.get('once'), held.value)) {
        return {
          where: ULID.test(id) ? `/delete?id=${encodeURIComponent(id)}` : '/map',
          text: 'Nothing was deleted: the second answer must come from the page your first ' +
            'answer opened, within two minutes, and only once. Start again from the first answer.',
        };
      }
      return stage('/map', () => ctx.forget(deletePlan(id, dir, readAll(dir))));
    },
  };

  // Stage 3's pages (S3 §5, §7, §8, §10), drawn from the views pack/memory/ shapes; null at any
  // other address.
  function stagePage(session, url, problem = null) {
    const dir = ctx.folder().dir;
    const lines = readAll(dir);
    const id = url.searchParams.get('id') ?? '';
    const writer = /^\/runs\/([0-9A-HJKMNP-TV-Z]{26})$/.exec(url.pathname)?.[1];
    if (writer) return runHtml(runPage(dir, lines, writer));
    const views = {
      '/map': () => mapView(dir, lines),
      '/you': () => youView(dir, lines),
      '/runs': () => runsView(runsList(dir, lines)),
      '/packs': () => packsView(dir, ctx.state),
      '/methods': () => methodsView(dir),
      '/delete': () => {
        if (!ULID.test(id)) return null;
        const step = url.searchParams.get('step') === '2' ? 2 : 1;
        const held = step === 2 ? confirms.get(id) : null;
        const once = held && Date.now() <= held.until ? held.value : undefined;
        return deleteView(deletePlan(id, dir, lines), step, once);
      },
    };
    const v = views[url.pathname]?.();
    if (!v) return null;
    return viewPage({
      ...v,
      token: session.form,
      problem,
      path: url.pathname,
      profile: url.pathname === '/you' &&
        (approvedSettings(dir, ctx.state).profile === 'on' ? 'on' : 'off'),
    });
  }

  async function view(session, problem = null, fields = null) {
    // Each tool's credential, present or missing: the last reading, never a wait on a hung
    // keychain (S2 §10, §11).
    const credentials = await Promise.all(Object.keys(TOOL_FOR)
      .map((scheme) => toolFor(scheme)?.manifest)
      .filter((m) => accountOf(m?.credential))
      .map(async (m) => ({
        tool: m.name,
        present: await presence(accountOf(m.credential), ctx.env),
        store: storeCommand(accountOf(m.credential)),
      })));
    const { dir, header } = ctx.folder();
    let vouched = null; // the log a head vouches for, read once, for a tool that operates
    const grants = readGrants(dir).map((e) => {
      const approved = isApproved(ctx.state, e.file, e.sha256);
      const why = grantWhy(e, ctx.state, Date.now(),
        () => (vouched ??= onRecord(dir, ctx.state, readAll(dir))));
      let state;
      if (!approved) state = 'changed';
      else if (!why) state = 'live';
      else if (e.grant?.ended) state = 'ended';
      else state = 'lapsed';
      return { ...e.grant, id: e.grant?.id ?? basename(e.file, '.md'), state, why };
    });
    // Files really changed outside the board; a duty or interest waiting for approval is shown
    // with what else waits for the person (found on the owner's first sitting, 11 December 2026).
    const standingNow = new Set(standingWaiting(dir).map((f) => f.path));
    const changed = waiting(dir).filter((rel) => !standingNow.has(rel)).map((rel) => {
      const bytes = readFileSync(join(dir, rel));
      return { path: rel, sha: sha256hex(bytes), text: bytes.toString('utf8').slice(0, 4000) };
    });
    const lines = readAll(dir);
    // a duty, an interest, packs proposed for an idea, a decision Wink objected to (answer 16)
    const awaiting = waitingForYou(dir, ctx.state, lines)
      .filter((w) => AWAITING.has(w.kind))
      .map((w) => (w.sha256 ? { ...w, text: readFileSync(join(dir, w.path), 'utf8') } : w));
    const at = Date.now();
    // The newest hundred drafts' request sentences: what the receipts and the outbox show of an
    // act.
    const requests = new Map(lines
      .filter((l) => l.kind === 'draft' && KEY.test(l.body?.key ?? ''))
      .slice(-100)
      .map((l) => [l.body.key, readDraft(dir, l.body.file).request]));
    // The standing tickets (S2 §6), read as claims.mjs counts them; view.mjs counts them by day
    // and by week.
    const present = approvedSettings(dir, ctx.state);
    const shaped = shape(lines, {
      at,
      names: new Map(grants.map((g) => [g.id, g.name || g.id])),
      requests,
      settings: present,
      // the folder's money unit and where it came from (the owner's answer 8)
      money: moneyUnit(present),
      defaults: SETTINGS,
      tickets: standing(ctx.state, at),
      // the one rule for "cleared", which the status answer uses too (S2 §9)
      tainted: [...unclearedTainted(lines)],
    });
    const knocks = waitingKnocks(dir);
    // S2, after the yes reading: when the board was entered before this visit, and today's count
    const entered = entriesOf(lines, {
      at,
      visit: session.entry ?? null,
      refused: refusedToday(ctx.state, at),
    });
    return render({
      entered: enteredSentence(entered),
      // S5, rulings after the real host: first run's page, first, until the person closes it
      welcome: welcome(dir),
      folder: dir,
      gate: GATE_VERSION,
      kit: header.get('kit'),
      frozen: isFrozen(ctx.state),
      grants,
      ...shaped,
      knocks,
      // S5 §7: every idea under "Where things stand"
      ideas: ideasStatus(dir),
      // S6 §5: each shelved idea, with what would wake it
      shelved: shelved(ctx, { lines, now: at }),
      // S4 §10: knocks raised in a runner's run, and the ideas they park
      parked: parkedWork(lines, {
        starts: runStarts(dir, ctx.state, lines),
        knocks,
        lapse: lapseMs(dir, ctx.state),
        names: new Map(ideasStatus(dir).map((i) => [i.id, i.name])),
      }),
      held: actsStatus(lines, at).held.map((h) => ({ ...h, request: requests.get(h.key) ?? null })),
      credentials,
      changed,
      awaiting,
      log: lines.slice(-30).reverse(),
      token: session.form,
      problem,
      fields,
    });
  }

  async function handle(req, res) {
    const host = req.headers.host;
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
      refused();
      return send(res, 403, refusal(REFUSED));
    }
    const url = new URL(req.url, `http://${host}`);
    if (req.method === 'GET' && url.pathname === '/enter') {
      return enter(url.searchParams.get('t'), req, res);
    }
    const session = sessionOf(req);
    if (!session) {
      refused();
      return send(res, 401, refusal(NO_ENTRY));
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      const note = session.note ?? null;
      session.note = null;
      const html = url.pathname === '/' ? await view(session, note) : stagePage(session, url);
      return html
        ? send(res, 200, html)
        : send(res, 404, refusal('The board has no such page.'));
    }
    if (req.method !== 'POST' || req.headers.origin !== `http://${host}`) {
      refused();
      return send(res, 403, refusal(REFUSED));
    }
    const fields = await readForm(req);
    if (!fields) {
      res.on('finish', () => req.socket?.destroy()); // the rest of an oversized body is never read
      return send(res, 413,
        refusal('The board takes only its own small forms; ' +
          'this one was refused and changed nothing.'),
        { connection: 'close' });
    }
    if (!same(fields.get('form_token'), session.form)) {
      refused();
      return send(res, 403, refusal(REFUSED));
    }
    const action = ACTIONS[url.pathname];
    if (!action) return send(res, 404, refusal('The board has no such page.'));
    // null: done; an address: go there; else { where, text }
    const problem = await action(fields, ctx.folder().dir);
    if (typeof problem === 'string') return send(res, 303, '', { location: problem });
    if (!problem) return home(res);
    // done, with a sentence to show once on the page it goes back to
    if (problem.told) {
      session.note = problem;
      return home(res);
    }
    if (problem.where.startsWith('/')) {
      return send(res, 400, stagePage(session, new URL(problem.where, 'http://board'), problem));
    }
    return send(res, 400, await view(session, problem, fields));
  }

  const board = {
    // The board's single-use address, the board started on first use, and only for a folder that
    // is set and readable (ctx.folder() throws the reason). It opens nothing, and no tool's answer
    // carries it (S2 §19): open() hands it to the browser, `wink board` to the person's terminal.
    async address({ browser = false } = {}) {
      ctx.folder();
      if (!server) {
        const s = createServer((req, res) => handle(req, res).catch((err) => {
          const known = err instanceof Plain;
          if (!known) process.stderr.write(`wink: the board faulted: ${err.stack ?? err}\n`);
          if (!res.headersSent) {
            send(res, known ? 503 : 500,
              refusal(known ? err.message : 'The board met a fault and changed nothing.'));
          }
        }));
        await new Promise((resolve, reject) => {
          s.once('error', reject);
          s.listen(0, '127.0.0.1', resolve);
        });
        s.requestTimeout = 10_000;
        s.unref(); // the gate stops when the host closes stdin; the board never keeps it alive
        [server, port] = [s, s.address().port];
      }
      const token = random();
      tokens.set(token, { until: Date.now() + ttl, session: null, browser });
      return { board: `http://127.0.0.1:${port}/enter?t=${token}` };
    },
    // Opens the board in the person's browser on request, by wink_status's open_board or
    // `wink board`. The answer says only whether it opened (S2 §19). With WINK_NO_BROWSER (the
    // saved cases only) the "browser" is the file board-address in the state directory, which no
    // answer names and which the cases read.
    async open() {
      if (ctx.env.WINK_NO_BROWSER === '1') {
        const { board: address } = await board.address();
        writeAtomic(join(ctx.state, 'board-address'), `${address}\n`);
        return { board_opened: false, note: NO_BROWSER };
      }
      // its entry line says a browser the gate opened carried it
      const { board: address } = await board.address({ browser: true });
      const opened = await launch(address);
      return { board_opened: opened, note: opened ? OPENING : NO_BROWSER };
    },
    // Opens the board in the person's browser by itself, when something waits for the person (the
    // owner's answer 7; byitself.mjs decides when): true once the browser started. Its entry is
    // logged as one through a browser Wink opened. With WINK_NO_BROWSER the saved cases' browser
    // is the file board-address, as for open(); a file that cannot be written there is a browser
    // that could not be started.
    async byItself() {
      const { board: address } = await board.address({ browser: true });
      if (ctx.env.WINK_NO_BROWSER !== '1') return launch(address);
      try {
        writeAtomic(join(ctx.state, 'board-address'), `${address}\n`);
        return true;
      } catch {
        return false;
      }
    },
    // Whether the file at `rel`, a path in the folder, waits on the board for the person's yes.
    waits(rel) {
      const { dir } = ctx.folder();
      return waiting(dir).includes(rel);
    },
    close() {
      server?.closeAllConnections();
      server?.close();
      server = null;
      stage(null);
    },
  };
  return board;
}
