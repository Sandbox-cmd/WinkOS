// The board's new screens (S2 §11) shaped from what the gate already read: log lines, grant names,
// the requests in drafts, the approved settings, the standing tickets and the records still marked
// as written after outside content. Pure: it reads no file,
// writes nothing and decides nothing; the gate hands it values and draws the page from the result.

const DAY = 86_400_000;
const KEY = /^[0-9a-f]{64}$/;

// A limit as a number, or its default when it is missing or not a number (as the gate counts it).
const number = (settings, defaults, k) => (
  settings[k] !== undefined && settings[k] !== '' && Number.isFinite(Number(settings[k]))
    ? Number(settings[k])
    : Number(defaults[k])
);

// The money limits' readouts (the owner's answer 8): the currency they are in, or that none is
// chosen yet, and where the unit came from.
function moneyReadouts({ unit, from }) {
  if (!unit) {
    return {
      money_per_day: 'in no currency yet',
      money_per_week: 'in no currency yet',
      money_unit: 'no currency chosen yet, so every spending limit stays at 0. Choose one here ' +
        'when a limit first needs it: a short code such as the three letters a bank statement ' +
        'shows. A limit above 0 also waits for a lawyer\'s review',
    };
  }
  const said = from === 'money_unit'
    ? 'the currency you chose here'
    : `so Wink counts in ${unit}, the currency this folder's limits were written in when it ` +
      `was made (${from}); choosing one here takes its place`;
  return {
    money_per_day: `in ${unit}`,
    money_per_week: `in ${unit}`,
    money_unit: `${said}; Wink never converts another currency into it`,
  };
}

/**
 * { today, receipts, tainted, limits } for page.mjs. `requests`: key -> the request sentence of
 * its draft.
 */
export function shape(lines, {
  at = Date.now(),
  names = new Map(),
  requests = new Map(),
  settings = {},
  defaults = {},
  money = { unit: null, from: null },
  tickets = [],
  tainted = [],
} = {}) {
  const today = (l) => at - Date.parse(l.at) < DAY;
  const effects = lines.filter((l) => l.kind === 'effect' && KEY.test(l.body?.key ?? ''));
  const last = new Map(effects.map((l) => [l.body.key, l]));
  const undone = new Set(effects
    .filter((l) => l.body.state === 'confirmed' && l.body.undoes)
    .map((l) => l.body.undoes));
  // newest first in the order of the merged log, as the gate reads it (by `at`, then ID)
  const place = new Map(effects.map((l, i) => [l, i]));
  const receipts = [...last.values()]
    .filter((l) => !['held', 'cancelled'].includes(l.body.state))
    .sort((x, y) => place.get(y) - place.get(x))
    .slice(0, 30)
    .map(({ body: b }) => {
      const receipt = {
        key: b.key,
        what: requests.get(b.key) ?? `${b.verb} to ${b.target}`,
        grant: b.grant ? names.get(b.grant) ?? b.grant : null,
        free: !b.grant && b.class?.restore === 'restorable' && !b.class.seen && !b.class.egress,
        state: b.state,
        check: ['unknown', 'dispatched'].includes(b.state),
        until: (
          b.state === 'confirmed' &&
          b.verb !== 'undo' &&
          !undone.has(b.key) &&
          Date.parse(b.undo_until) > at
        ) ? b.undo_until : null,
        // S6 §7: recorded under a dry run, never sent, so never undone or checked
        simulated: b.state === 'simulated' ? { until: b.dry_run_until ?? null } : null,
      };
      if (receipt.simulated && b.would) receipt.what = b.would;
      // an undo puts back an earlier act and is not undone itself (S7 RESULT, fault 13)
      receipt.undo = b.verb === 'undo';
      if (receipt.undo) {
        receipt.words = 'it put back an earlier act';
      } else if (undone.has(b.key)) {
        receipt.words = 'put back';
      } else if (b.state === 'confirmed' || b.class?.restore === 'neither') {
        receipt.words = 'permanent';
      } else {
        receipt.words = 'can be put back once it is done';
      }
      return receipt;
    });
  const look = new Map(lines.filter((l) => l.kind === 'policy.approved' && l.body?.look_again)
    .flatMap((l) => Object.keys(l.body.changed ?? {}).map((k) => [k, l.body.look_again])));
  const readout = {
    acts_per_day: `${tickets.filter(today).length} of ` +
      `${number(settings, defaults, 'acts_per_day')} today`,
    acts_per_week: `${tickets.filter((t) => at - Date.parse(t.at) < 7 * DAY).length} of ` +
      `${number(settings, defaults, 'acts_per_week')} this week`,
    // the owner's answer 7 (11 December 2026), said plainly beside its value
    board_opens_by_itself: (settings.board_opens_by_itself ?? 'on') === 'off'
      ? 'so this page opens only when you ask for it'
      : 'so when something waits for your answer or approval, Wink opens this page in your ' +
        'browser by itself, at most once in ten minutes; a run Wink started tells you by its ' +
        'notice instead',
    // the owner's answer 8: no currency until the person chooses one
    ...moneyReadouts(money),
  };
  return {
    today: {
      knocks: lines.filter((l) => l.kind === 'knock.raised' && today(l)).length,
      asks: lines
        .filter((l) => l.kind === 'host.call' && l.body?.verdict === 'ask' && today(l))
        .length,
    },
    receipts,
    // Records written in a session that read outside content, not cleared since (S2 §9): the gate
    // judges them by the one rule its status answer also uses, and hands the paths here.
    tainted: tainted.map((p) => ({ path: p })),
    limits: Object.keys(defaults).map((k) => ({
      key: k,
      value: settings[k] ?? defaults[k],
      readout: readout[k] ?? null,
      look_again: look.get(k) ?? null,
    })),
  };
}

// ---------- who entered the board (S2, after the yes reading) ----------
// Every entry is a board.entered line; tries the board refused are only counted, per day, and the
// gate hands the count here. The board's first page and the check-up say the same sentence.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
  'September', 'October', 'November', 'December'];
const pad = (n) => String(n).padStart(2, '0');
const startOfDay = (at) => new Date(at).setHours(0, 0, 0, 0);
const times = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/**
 * { last, today, refused, visit, at }: the newest entry before the visit being drawn (`visit`,
 * that entry's line ID; null for the check-up, which is no visit), and the entries since midnight.
 */
export function entriesOf(lines, { at = Date.now(), visit = null, refused = 0 } = {}) {
  const all = lines.filter((l) => l.kind === 'board.entered');
  const mine = all.findIndex((l) => l.id === visit);
  const before = mine < 0 ? all : all.slice(0, mine);
  const since = startOfDay(at);
  return {
    last: before.at(-1) ?? null,
    today: all.filter((l) => Date.parse(l.at) >= since).length,
    refused,
    visit: visit !== null,
    at,
  };
}

// When, as a person says it: today at 14:02, or on 10 December at 09:15.
function whenSaid(ms, at) {
  const d = new Date(ms);
  const clock = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (ms >= startOfDay(at)) return `today at ${clock}`;
  return `on ${d.getDate()} ${MONTHS[d.getMonth()]} at ${clock}`;
}

/** The one sentence, from entriesOf. */
export function enteredSentence(e) {
  const visit = e.visit ? ', this visit included' : '';
  const today = `today it was entered ${times(e.today, 'time', 'times')}${visit}, ` +
    `and refused ${times(e.refused, 'try', 'tries')} to get in`;
  const lead = e.visit ? 'Before this visit, ' : '';
  if (!e.last) {
    const none = `${lead}the log holds no entry into the board`;
    return `${none[0].toUpperCase()}${none.slice(1)}; ${today}.`;
  }
  const b = e.last.body ?? {};
  const how = b.browser_opened === true
    ? 'in a browser Wink opened'
    : 'with an address Wink printed in a terminal';
  const who = b.agent ? `by a program that named itself "${b.agent}"` : 'by a program with no name';
  const last = `${lead}the board was last entered ${whenSaid(Date.parse(e.last.at), e.at)}`;
  return `${last[0].toUpperCase()}${last.slice(1)}, ${how}, ${who}; ${today}.`;
}
