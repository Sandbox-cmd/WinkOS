// The board's page, rendered on the server as plain HTML (CONTRACT section 9; S2 §11). No script
// runs on it: every change is a form post. Every value that comes from the folder or the log is
// escaped. It draws only from the view object the gate hands it, and reads only its own
// stylesheet.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { logSentences } from './log-words.mjs';

const CSS = readFileSync(new URL('./board.css', import.meta.url), 'utf8');
// The page's one <style>, allowed by its hash in the Content-Security-Policy.
export const STYLE_HASH = `'sha256-${createHash('sha256').update(CSS).digest('base64')}'`;

export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const when = (at) => esc(String(at ?? '').slice(0, 16).replace('T', ' '));
const hidden = (name, value) => `<input type="hidden" name="${name}" value="${esc(value)}">`;
const form = (v, action, inner) =>
  `<form method="post" action="${action}">${hidden('form_token', v.token)}${inner}</form>`;
const problem = (v, where) => (v.problem?.where === where
  ? `<p class="problem" role="alert">${esc(v.problem.text)}</p>`
  : '');
const list = (items, none) =>
  (items.length ? `<ul>${items.join('')}</ul>` : `<p>${none}</p>`);

export function page(main) {
  return '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="color-scheme" content="light dark">' +
    `<title>Wink board</title><style>${CSS}</style></head>` +
    `<body><main>${main}</main></body></html>`;
}

export const refusal = (text) => page(`<h1>Wink board</h1><p>${esc(text)}</p>`);

// Stage 4's parked work (S4 §10): v.parked is { knocks, ideas } from parkedWork in
// pack/run/view.mjs. One line per parked idea, each of its knocks linked to where it is answered.
const parkedOf = (v) => v.parked ?? { knocks: [], ideas: [] };
const PARKED_GLOSS = '<p class="gloss">Parked means a run, Claude working on one of your ' +
  'ideas on its own while you are away,\nstopped to wait for you: it needs your yes or no to a ' +
  'knock, Wink asking before one exact act.\nEach link above leads to where you answer it. A ' +
  'knock you leave unanswered counts as a no once it lapses.</p>';

function parkedIdea(p, idea) {
  const mine = p.knocks.filter((k) => k.idea === idea.idea);
  const links = mine.map((k, n) => `<a href="#knock-${esc(k.knock)}">knock ${n + 1}</a>`);
  const first = mine.map((k) => k.lapses_at).sort((a, b) => Date.parse(a) - Date.parse(b))[0];
  const what = mine.length === 1
    ? `one knock (${links[0]}), which counts as a no at ${when(first)}`
    : `${mine.length} knocks (${links.join(', ')}); the earliest counts as a no at ${when(first)}`;
  // how its run ended and that it waits, in the words wink runs and the notice use (S4, rulings)
  const says = idea.says ? ` ${esc(idea.says)}` : '';
  return `<dd><strong>${esc(idea.name)}</strong>${says}: parked since ${when(idea.since)}, ` +
    `waiting on ${what}.</dd>\n`;
}

// An idea being thought through, which waits for the person's go (the owner's answers 18 and 23).
const THINKING = 'being thought through with you in Claude; nothing is made for it until you ' +
  'say go.';

// Each idea (S5 §7), by name; a parked one in stage 4's words, one being thought through saying
// so, and one parked that the list lacks still shown.
function ideaLines(v, p) {
  const ids = new Set((v.ideas ?? []).map((i) => i.id));
  const parked = new Map(p.ideas.map((i) => [i.idea, i]));
  const says = (i) => (i.thinking === 'open' ? `: ${THINKING}` : '');
  const named = (v.ideas ?? []).map((i) => (parked.has(i.id)
    ? parkedIdea(p, parked.get(i.id))
    : `<dd><strong>${esc(i.name)}</strong>${says(i)}</dd>\n`));
  const rest = p.ideas.filter((i) => !ids.has(i.idea)).map((i) => parkedIdea(p, i));
  const all = [...named, ...rest];
  return `<dt>Ideas</dt>\n${all.length ? all.join('') : '<dd>none yet</dd>\n'}`;
}

function standing(v) {
  const live = v.grants.filter((g) => g.state === 'live').map((g) => g.name || g.id);
  const p = parkedOf(v);
  let grants = 'none yet';
  if (live.length) grants = esc(live.join(', '));
  else if (v.grants.length) grants = 'none live';
  return '<section id="standing"><h2>Where things stand</h2><dl>\n' +
    `<dt>Folder</dt><dd>${esc(v.folder)}</dd>` +
    `<dt>Versions</dt><dd>gate ${esc(v.gate)}, kit ${esc(v.kit)}</dd>\n` +
    ideaLines(v, p) +
    `<dt>Grants</dt><dd>${grants}</dd>\n` +
    `<dt>Outward acts</dt><dd>${v.frozen ? '<strong>Frozen</strong>' : 'Flowing'}</dd>\n` +
    `<dt>Today</dt><dd>${esc(v.today?.knocks ?? 0)} knocks, ` +
    `and Claude asked you ${esc(v.today?.asks ?? 0)} times</dd>\n</dl>\n` +
    `${p.ideas.length ? PARKED_GLOSS : ''}\n` +
    '<p class="gloss">Frozen means nothing leaves this computer: every outward act is held as a ' +
    'draft (the exact thing it\n' +
    'would send, kept in the folder) until you lift the freeze.</p>' +
    `${problem(v, 'freeze')}\n` +
    `${form(v, '/freeze', hidden('frozen', v.frozen ? 'off' : 'on') +
      `<button>${v.frozen ? 'Lift the freeze' : 'Freeze outward acts'}</button>`)}</section>`;
}

// The grant form, empty or filled in from a knock ("Make a grant like this").
function grantForm(v, preset = {}) {
  const val = (k) => esc(preset[k] ?? v.fields?.get(k));
  const field = (label, name, extra = '') =>
    `<label>${label}<input name="${name}" value="${val(name)}"${extra}></label>`;
  const week = (preset.limit_period ?? v.fields?.get('limit_period')) === 'week'
    ? ' selected'
    : '';
  return form(v, '/grants', [
    field('Name, for you to recognise it', 'name', ' required'),
    field('What it may do: a verb, such as send or print', 'verb', ' required'),
    field(
      'Where: a target, such as mail:team; end it with * to cover every target that starts the ' +
      'same',
      'target',
      ' required',
    ),
    field('How many times', 'limit_count', ' inputmode="numeric" required'),
    '<label>Per<select name="limit_period"><option value="day">day</option>' +
      `<option value="week"${week}>week</option></select></label>`,
    field('Most per act, if it has an amount (optional)', 'limit_amount', ' inputmode="decimal"'),
    field('Unit of that amount, such as pages or your money unit (optional)', 'limit_unit'),
    field('Last day it holds', 'expires', ' type="date" required'),
    // S6 §7: a dry run, in which each act is recorded as what it would have done and nothing goes
    field('Practice only until (optional): acts until this day are recorded, never sent',
      'dry_run_until', ' type="date"'),
    '<button>Make this grant</button>',
  ].join('\n'));
}

// A knock a runner's run raised: its idea, the run's start, and when the knock lapses (S4 §10).
const parkedMeta = (v, k) => {
  const p = parkedOf(v).knocks.find((x) => x.knock === k.id);
  return p
    ? `<p class="meta"><strong>Parked:</strong> a run on <strong>${esc(p.name)}</strong>, ` +
      `started ${when(p.run_at)}, stopped to wait for this answer. If you have not answered ` +
      `by ${when(p.lapses_at)}, it counts as a no.</p>\n`
    : '';
};

// One thing that waits for the person besides a knock (pack/gate/lib/waiting.mjs): its sentence,
// then what answers it. A duty or interest is approved here, on the bytes shown; packs are chosen
// on the packs page; a decision Wink objected to is answered in Claude, by the person's next line.
const APPROVE = { duty: 'Yes, approve this duty', interest: 'Yes, approve this interest' };
const awaitingItem = (v) => (w) => {
  let answer = '<p class="meta">Answer Wink in Claude: once you reply, it records this, with ' +
    'your reply as its basis.</p>';
  if (w.kind === 'packs') {
    answer = '<p class="meta"><a href="/packs">Choose on the packs page</a>, where each pack ' +
      'shows what it holds.</p>';
  }
  if (APPROVE[w.kind]) {
    answer = `<p class="meta"><code>${esc(w.path)}</code></p>\n` +
      `<details><summary>What it says now</summary><pre>${esc(w.text)}</pre></details>\n` +
      form(v, '/policy/approve', hidden('path', w.path) + hidden('sha', w.sha256) +
        `<button>${APPROVE[w.kind]}</button>`);
  }
  return `<li><p>${esc(w.choice ?? w.what)}</p>\n${answer}</li>`;
};

function knocks(v) {
  const items = v.knocks.map((k) => `<li id="knock-${esc(k.id)}">${parkedMeta(v, k)}<p>${k.intact
    ? esc(k.request)
    : '<strong>The draft was changed after Wink asked</strong>, so its words are not shown ' +
      'and Yes is not offered.'}</p>\n` +
    `<p class="meta">Draft: <code>${esc(k.draft)}</code>, asked ${when(k.at)}; ` +
    `it knocked ${esc(k.week)} time${k.week === 1 ? '' : 's'} this week</p>\n` +
    `${form(v, '/knocks', hidden('knock', k.id) +
      (k.intact ? '<button name="answer" value="yes">Yes, this once</button>' : '') +
      '<button class="quiet" name="answer" value="no">No</button>')}\n` +
    '<details><summary>Make a grant like this</summary>' +
    `${grantForm(v, { name: `${k.verb} to ${k.target}`, verb: k.verb, target: k.target })}` +
    '</details></li>');
  const tainted = v.tainted.map((t) => `<li><p><code>${esc(t.path)}</code> was written in a ` +
    'session that read outside\n' +
    "content (a web page, another server's tool, or something that arrived in Wink's inbox), so " +
    'Wink does not build on it until you ' +
    'have read it.</p>\n' +
    `${form(v, '/tainted/clear',
      hidden('path', t.path) + '<button>I have read it</button>')}</li>`);
  const others = (v.awaiting ?? []).map(awaitingItem(v));
  // true when shown: files changed outside the board also wait, further down (found on the
  // owner's first sitting, 11 December 2026)
  const none = v.changed?.length
    ? 'Nothing is waiting here; the files changed outside the board are listed further down.'
    : 'Nothing is waiting.';
  return '<section id="knocks"><h2>Waiting for your answer</h2>\n' +
    '<p class="gloss">A knock is Wink asking before one exact act that no grant covers. Yes lets ' +
    'that one act go once;\n' +
    'No stops it. Below the knocks: work Wink proposed that waits for your yes, and decisions ' +
    `it holds until you answer its objection.</p>${problem(v, 'knocks')}` +
    `${list([...items, ...tainted, ...others], none)}</section>`;
}

function outbox(v) {
  const items = v.held.map((h) =>
    `<li><p>${esc(h.request ?? `${h.verb ?? 'an act'} to ${h.target}`)}</p>\n` +
    `<p class="meta">To <code>${esc(h.target)}</code>; goes at ${when(h.until)}</p>\n` +
    `${form(v, '/outbox/cancel',
      hidden('key', h.key) + '<button class="quiet">Cancel</button>')}</li>`);
  return '<section id="outbox"><h2>Outbox</h2><p class="gloss">Acts a grant lets through that ' +
    'others would see wait\n' +
    `here first, so you can stop one before it goes.</p>${problem(v, 'outbox')}` +
    `${list(items, 'Nothing is waiting to go.')}</section>`;
}

const UNDER = (r) => {
  if (r.grant) return `under the grant ${r.grant}`;
  if (r.free && r.undo) return 'free: nobody else sees it';
  if (r.free) return 'free: it can be put back and nobody else sees it';
  return 'on your yes';
};

// A simulated act (S6 §7): what it would have done, under which grant, until when; never Undo.
const META = (r) => (r.simulated
  ? `would have done this, ${esc(UNDER(r))}, in a dry run until ${when(r.simulated.until)}; ` +
    'nothing was sent'
  : `${esc(UNDER(r))}; ` +
    `${r.until ? `can be put back until ${when(r.until)}` : esc(r.words)}; ${esc(r.state)}`);

function receipts(v) {
  const items = v.receipts.map((r) => `<li><p>${esc(r.what)}</p>\n` +
    `<p class="meta">${META(r)}</p>\n` +
    `${r.until
      ? form(v, '/receipts/undo', hidden('key', r.key) + '<button class="quiet">Undo</button>')
      : ''}\n` +
    `${r.check
      ? form(v, '/receipts/check',
        hidden('key', r.key) + '<button class="quiet">Check again</button>')
      : ''}</li>`);
  const creds = v.credentials.map((c) => {
    let present;
    if (c.present === true) present = 'present';
    else if (c.present === false) present = 'missing';
    else if (c.present === null) present = 'unknown: the keychain did not answer';
    else present = 'not checked yet';
    return `<li><p><strong>${esc(c.tool)}</strong>: its credential is ${present}.</p>\n` +
      '<p class="meta">Wink looks at most once a minute, and only whether it is there, never at ' +
      'the secret.</p><p class="meta">To store or replace it, run this in your own\n' +
      'terminal, outside Claude, and paste the token when asked: ' +
      `<code>${esc(c.store)}</code></p></li>`;
  });
  return '<section id="receipts"><h2>Receipts</h2><p class="gloss">What Wink did, newest first, ' +
    'read back from the\n' +
    'place it went. Undo puts an act back while its window is open.</p>' +
    `${problem(v, 'receipts')}${list(items, 'Nothing done yet.')}\n` +
    '<h3>Credentials</h3><p class="gloss">The keys outside tools need, kept in your macOS ' +
    'keychain, never in the folder.\n' +
    'When the keychain asks, choose Allow, never Always Allow.</p>' +
    `${list(creds, 'No tool needs one.')}</section>`;
}

function limits(v) {
  const items = v.limits.map((l) => `<li><p><code>${esc(l.key)}</code>: ` +
    `${esc(l.value === '' ? '(none)' : l.value)}${l.readout ? `, ${esc(l.readout)}` : ''}</p>\n` +
    `${l.look_again
      ? `<p class="meta">You chose to look again on ${esc(l.look_again)}</p>`
      : ''}\n` +
    `${form(v, '/settings', hidden('key', l.key) +
      `<label>New value<input name="value" value="${esc(l.value)}"></label>` +
      '<label>Look again on<input name="look_again" type="date" required></label>' +
      // the backup's place and the export's (S7 rulings): a place that syncs is saved only once
      // the person ticks this
      (l.key === 'backup_to' || l.key === 'export_to'
        ? '<label><input name="synced" type="checkbox" value="yes">Save it anyway</label>'
        : '') +
      '<button class="quiet">Change</button>')}</li>`);
  return '<section id="limits"><h2>Limits</h2><p class="gloss">Ceilings on what Wink does ' +
    'unasked. A yes you give to a\n' +
    "knock passes them. Money stays at 0 until the lawyer's review, in the currency you choose " +
    'under money_unit.</p>' +
    `${problem(v, 'limits')}${list(items, 'No limits are set.')}</section>`;
}

function grants(v) {
  const items = v.grants.map((g) =>
    `<li><p><strong>${esc(g.name || g.id)}</strong>: may ${esc(g.verb)} to\n` +
    `<code>${esc(g.target)}</code>, ${esc(g.limit_count)} times a ${esc(g.limit_period)}` +
    `${g.limit_amount
      ? `, at most ${esc(g.limit_amount)} ${esc(g.limit_unit)} each time`
      : ''}` +
    `; ends ${when(g.expires)}.</p>\n` +
    `<p class="meta">${STATES[g.state]}${g.state === 'lapsed' ? `: ${esc(g.why)}` : ''}</p>\n` +
    `${g.state === 'live'
      ? form(v, '/grants/end',
        hidden('id', g.id) + '<button class="quiet">End this grant now</button>')
      : ''}</li>`).join('');
  return '<section id="grants"><h2>Grants</h2>\n' +
    '<p class="gloss">A grant is your standing permission for one kind of act, with a limit and ' +
    'an end date. Wink does\n' +
    'what a live grant covers without asking you.</p>' +
    `${items ? `<ul>${items}</ul>` : '<p>No grants yet.</p>'}\n` +
    `<h3>Make a grant</h3>${problem(v, 'grants')}${grantForm(v)}</section>`;
}

const STATES = {
  live: 'Live',
  lapsed: 'Lapsed',
  ended: 'Ended on the board',
  changed: 'Changed outside the board, so not in force',
};

// S6 §5: each shelved idea and what would wake it, in a sentence each.
const UNTIL = { until: 'its time to wake has passed', limit: 'it has woken as often as you allowed',
  cooldown: 'it woke lately and is resting' };
function shelvedIdeas(v) {
  const items = (v.shelved ?? []).map((s) => {
    const wakes = s.outside_text_wakes
      ? (s.phrase ? `Something arriving that says "${s.phrase}" wakes it` : 'Only you wake it')
      : 'Text from outside never wakes it, because Wink chose to shelve it; only you do';
    const held = s.held_now ? ` It cannot wake now: ${UNTIL[s.held_now] ?? s.held_now}.` : '';
    const times = `It has woken ${s.woken} of ${s.wake_limit} times` +
      `${s.wake_until ? `, until ${String(s.wake_until).slice(0, 10)}` : ''}.`;
    return `<li><p><strong>${esc(s.name)}</strong>: ${esc(wakes)}. ${esc(times)}${esc(held)}</p>` +
      `${s.comes_back_if ? `<p class="meta">Comes back if ${esc(s.comes_back_if)}</p>` : ''}</li>`;
  });
  return '<section id="shelved"><h2>Shelved ideas</h2><p class="gloss">Ideas set aside, each ' +
    'with what would bring it back.</p>' + list(items, 'None.') + '</section>';
}

function changed(v) {
  const items = v.changed.map((c) => `<li><p><code>${esc(c.path)}</code></p>\n` +
    `<details><summary>What it says now</summary><pre>${esc(c.text)}</pre></details>\n` +
    `${form(v, '/policy/approve', hidden('path', c.path) + hidden('sha', c.sha) +
      '<button>Approve this file as it is now</button>')}</li>`).join('');
  return '<section id="policy"><h2>Files changed outside the board</h2>\n' +
    '<p class="gloss">These files hold rules Wink follows, under <code>policy/</code>. ' +
    'Duties and interests, work Wink may take up on its own, wait above, under Waiting for your ' +
    'answer. Something other than this page\n' +
    'wrote or changed them, so Wink ignores them. Approving a file gives it authority: if you ' +
    'did not write it yourself, read it\n' +
    `first, because whoever wrote it decides what Wink may do.</p>${problem(v, 'policy')}\n` +
    `${items ? `<ul>${items}</ul>` : '<p>None.</p>'}</section>`;
}

// Each log line in plain words, the sentence `wink log` prints too (log-words.mjs), so the board
// and the terminal never say it two ways. Newest first here, so no line says "the knock above".
function log(v) {
  const said = logSentences(v.log, { ideas: v.ideas ?? [] });
  const items = v.log.map((l, i) => `<li><time>${when(l.at)}</time> ` +
    `<code>${esc(l.kind)}</code> ${esc(said[i])}</li>`);
  return '<section id="log"><h2>Newest in the log</h2><p class="gloss">The log is Wink\'s record ' +
    'of what happened,\n' +
    `newest first.</p>${items.length ? `<ol>${items.join('')}</ol>` : '<p>Nothing yet.</p>'}` +
    '</section>';
}

// First run's page (S5, rulings after the real host), shown first until the person closes it: v.
// welcome is { text, file } or null. Each paragraph as written; the lines after a paragraph's
// first (the sandbox block) kept as they are.
function welcome(v) {
  if (!v.welcome) return '';
  const paras = v.welcome.text.trim().split(/\n\s*\n/).map((p) => {
    const [first, ...rest] = p.split('\n');
    return `<p>${esc(first)}</p>${rest.length ? `<pre>${esc(rest.join('\n'))}</pre>` : ''}`;
  });
  return '<section id="welcome"><h2>What Wink told you when it set up your folder</h2>\n' +
    `<p class="gloss">Kept in <code>${esc(v.welcome.file)}</code>, a file that is yours to ` +
    'keep or delete.</p>\n' +
    `${paras.join('\n')}\n` +
    `${form(v, '/welcome/close', '<button>I have read it: close this</button>')}</section>`;
}

// When the board was last entered before this visit (S2, after the yes reading): one sentence,
// first, so an entry that was not the person's shows.
const entered = (v) => (v.entered ? `<p id="entered">${esc(v.entered)}</p>` : '');

// v: { entered, welcome, folder, gate, kit, frozen, today, grants, knocks, ideas, parked,
// tainted, held, receipts, credentials, limits, changed, log, token, problem, fields }
export const board = (v) => page(
  '<h1>Wink board</h1><p class="gloss">Where you decide what Wink may do. A change here\n' +
  'takes effect at once.</p><p>Also here: <a href="/map">the map</a> of your ideas, decisions ' +
  'and what they rest on;\n' +
  '<a href="/runs">the runs</a>, what each session was shown; ' +
  '<a href="/packs">the packs</a>, what each one holds and whether you pinned it; ' +
  '<a href="/methods">the methods</a>, which you adopt and widen; and ' +
  '<a href="/you">how Wink works with you</a>.</p>\n' +
  `${[entered, welcome, standing, knocks, outbox, receipts, limits, grants, shelvedIdeas, changed,
    log].map((s) => s(v)).join('\n')}`,
);

// Stage 3's pages (S3 §5, §7, §8, §10): a view shaped by pack/memory/, { title, gloss, sections:
// [{ heading, gloss, items }] }. An item is { text, meta, sub, links, offers }; each offer becomes
// its form here.
const button = (name, value, label) =>
  `<button class="quiet" name="${name}" value="${value}">${esc(label)}</button>`;
const OFFERS = {
  close: (v, o) => form(
    v,
    '/claims/close',
    hidden('claim', o.close) + hidden('back', v.path) + (o.as
      ? button('as', o.as, o.label)
      : '<label>Why, in one sentence (optional)<input name="why"></label>' +
        `${button('as', 'ended', 'This stopped holding')}` +
        `${button('as', 'wrong', 'This never held')}`),
  ),
  keep: (v, o, i) => form(v, '/you/keep', hidden('guess', o.keep) +
    `<label>Keep it, in your own words<input name="text" value="${esc(i.text)}"></label>` +
    '<button>Keep</button>'),
  putBack: (v, o) => form(v, '/you/put-back',
    hidden('change', o.putBack) + '<button class="quiet">Put back</button>'),
  sameAs: (v, o) => form(v, '/same-as', hidden('a', o.sameAs.a) + hidden('b', o.sameAs.b) +
    button('answer', 'same', 'The same') + button('answer', 'different', 'Not the same')),
  confirm: (v, o) => form(v, '/delete', hidden('id', o.confirm) + hidden('step', o.step) +
    (o.once ? hidden('once', o.once) : '') +
    `<button>${o.step === 2 ? 'Yes, delete it for good' : 'Delete it'}</button>`),
  // S7 §4: pin a pack on the files shown, or turn a loaded one off
  pin: (v, o) => form(v, '/packs/pin', hidden('pack', o.pin) + hidden('identity', o.identity) +
    hidden('on', o.on) +
    `<button>${o.on === 'no' ? 'Turn this pack off' : 'Pin this pack as it is now'}</button>`),
  delete: (v, o) =>
    `<p class="meta"><a href="/delete?id=${esc(o.delete)}">Delete this record</a></p>`,
  // S7 rulings: a method file from outside, adopted by the person's own press, into one idea
  adopt: (v, o) => form(v, '/methods/adopt', hidden('kind', o.adopt.kind) +
    hidden('value', o.adopt.value) + '<label>The idea it starts in<select name="idea">' +
    o.adopt.ideas.map((i) => `<option value="${esc(i.id)}">${esc(i.name)}</option>`).join('') +
    '</select></label><button>Adopt this method</button>'),
  // S7, "Rulings on the last pieces": widening a method is the person's act, here
  widen: (v, o) => form(v, '/methods/widen', hidden('method', o.widen) +
    (o.project ? button('to', 'project', 'Use it in the whole project') : '') +
    button('to', 'global', 'Use it in every project')),
  // S7, rulings after the real host: the packs an idea works under, the person's choice, and his
  // yes to a proposal of Wink's
  ideaPacks: (v, o) => form(v, '/ideas/packs', hidden('idea', o.ideaPacks.idea) +
    `<label>Packs, by commas<input name="packs" value="${esc(o.ideaPacks.packs)}"></label>` +
    '<button>Work under these packs</button>') +
    (o.ideaPacks.proposed
      ? form(v, '/ideas/packs', hidden('idea', o.ideaPacks.idea) +
        hidden('packs', o.ideaPacks.proposed.join(', ')) +
        `<button>Yes, work under ${esc(o.ideaPacks.proposed.join(', '))}</button>`)
      : ''),
};
const item = (v, i) => `<li><p>${esc(i.text)}</p>` +
  `${i.meta ? `<p class="meta">${esc(i.meta)}</p>` : ''}\n` +
  `${(i.links ?? [])
    .map(([href, text]) => `<a href="${esc(href)}">${esc(text)}</a>`)
    .join(' ')}\n` +
  `${Object.keys(OFFERS)
    .filter((k) => i.offers?.[k])
    .map((k) => OFFERS[k](v, i.offers, i))
    .join('')}` +
  `${i.sub?.length ? `<ul>${i.sub.map((s) => item(v, s)).join('')}</ul>` : ''}</li>`;
// On /you, the one setting that loads any of it (S3 §8): off until the person turns it on here.
const profile = (v, on = v.profile === 'on') => '<section><h2>Loading it</h2>' +
  `<p>The profile setting is <strong>${on ? 'on' : 'off'}</strong>. ${on
    ? 'When Wink picks up an idea it is given the relationship file and what you said you ' +
      'prefer, under a line saying they shape form only.'
    : 'Wink is given none of this. It starts off because a loaded profile has been seen to ' +
      'make models agree with their user more.'}</p>\n` +
  `${form(v, '/settings', hidden('key', 'profile') + hidden('value', on ? 'off' : 'on') +
    '<label>Look again on<input name="look_again" type="date" required></label>' +
    `<button>${on ? 'Turn it off' : 'Turn it on'}</button>`)}</section>`;
export const viewPage = (v) => page(
  '<p class="meta"><a href="/">Back to the board</a></p>' +
  `<h1>${esc(v.title)}</h1><p class="gloss">${esc(v.gloss)}</p>\n` +
  `${v.problem ? `<p class="problem" role="alert">${esc(v.problem.text)}</p>` : ''}` +
  `${v.profile ? profile(v) : ''}` +
  `${v.sections.map((s) => `<section><h2>${esc(s.heading)}</h2>\n` +
    `${s.gloss ? `<p class="gloss">${esc(s.gloss)}</p>` : ''}` +
    `${list(s.items.map((i) => item(v, i)), 'Nothing yet.')}</section>`).join('\n')}`,
);

const day = (at) => new Date(at).toLocaleString('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});
// runs: [{ session, writers, at, opening, ideas, quiet }] from pack/memory/shown.mjs, newest
// first. The quiet ones, where nobody wrote and no file was touched, are one closing line.
const quietLine = (n) => ({
  text: `${n} other session${n === 1 ? '' : 's'} started and did nothing: nobody wrote in ` +
    `${n === 1 ? 'it' : 'them'}, and Wink saw no file given, opened, searched or written.`,
});
export const runsView = (runs) => ({
  title: 'Runs',
  gloss: 'A run is one session of Claude working with Wink. Newest first; open one to read, in ' +
    'sentences, what Wink gave it, what it opened, and what Wink cannot see.',
  sections: [{
    heading: 'Sessions',
    items: [
      ...runs.filter((r) => !r.quiet).map((r) => ({
        text: `${day(r.at)}: ${r.opening ? `“${r.opening}”` : 'no message from you'}`,
        links: (r.writers ?? []).map((w, n) => [
          `/runs/${w}`,
          `What it was shown${r.writers.length > 1 ? ` (part ${n + 1})` : ''}`,
        ]),
        meta: r.ideas?.length
          ? `Ideas touched: ${r.ideas.map((x) => x?.name ?? x).join(', ')}`
          : 'No idea touched',
      })),
      ...(runs.some((r) => r.quiet) ? [quietLine(runs.filter((r) => r.quiet).length)] : []),
    ],
  }],
});
export const runPage = (text) => page(
  '<p class="meta"><a href="/runs">All runs</a></p><h1>What one run was shown</h1>' +
  `${String(text).split(/\n\s*\n/).map((p) => `<p>${esc(p)}</p>`).join('')}`,
);

// plan: { ref, blobs, files, kept, flagged, mentions } from pack/memory/forget.mjs. He confirms
// twice; `once`, the value the first answer issued, rides in the second form.
const named = (x) => String(x?.path ?? x?.decision ?? x);
export const deleteView = (plan, step, once) => ({
  title: step === 2 ? 'Delete it for good?' : 'Delete a record',
  gloss: step === 2
    ? 'This cannot be undone. The log keeps a dated line saying a record was deleted, without ' +
      'its words.'
    : 'Deleting removes the record, every version Wink kept of it, and copies made from it. It ' +
      'does not reach the snapshots Wink keeps of a branch\'s work folder.',
  sections: [
    {
      heading: 'What will go',
      items: [
        ...plan.files.map((f) => ({ text: f })),
        {
          text: `${plan.blobs.length} kept version${plan.blobs.length === 1 ? '' : 's'} ` +
            'and reasons',
        },
      ],
    },
    {
      heading: 'What stays, because another standing record names it',
      items: (plan.kept ?? []).map((k) => ({ text: named(k) })),
    },
    {
      heading: 'Decisions that rested on it, flagged as deleted',
      // by its words first, as the map names it, then its ID; the path below
      items: (plan.flagged ?? []).map((d) => ({
        text: d.words ? `“${d.words}” (${d.decision})` : named(d),
        meta: d.words ? d.path : null,
      })),
    },
    {
      heading: 'Pages that mention it, listed and left as they are',
      items: (plan.mentions ?? []).map((m) => ({ text: named(m) })),
    },
    {
      heading: step === 2 ? 'Last chance' : 'Your answer',
      items: [{ text: `The record ${plan.ref}`, offers: { confirm: plan.ref, step, once } }],
    },
  ],
});
