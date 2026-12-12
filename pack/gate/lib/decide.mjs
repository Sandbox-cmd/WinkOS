// The gate's decisions for wink_act as pure functions over what was already read: the hard
// list, whether a grant is live, whether it covers an act (verb, target, amount, count per
// period), and what the log says about one operation key and its knock. Nothing here reads or
// writes a file; act.mjs gathers the inputs and carries out the verdict (CONTRACT section 7).

import { FOLDER_UNIT, HARD_LIST, LIMITS, moneyMost, moneyUnit } from './folder.mjs';

const PERIOD_MS = { day: 86_400_000, week: 7 * 86_400_000 };

// A limit from the approved settings as a number, or its default when it is missing or not a
// number.
export function limit(settings, key) {
  const v = Number(settings[key]);
  return settings[key] !== undefined && settings[key] !== '' && Number.isFinite(v)
    ? v
    : Number(LIMITS[key]);
}

// The limit this act would pass (S2 §6), named by its setting's key, or null. `prior`: the tickets
// standing before its own; `own`: its ticket. The grant's own limit_count is counted the same way.
export function overLimit(prior, own, grant, settings, now) {
  const within = (period) => prior.filter((t) => now - Date.parse(t.at) < PERIOD_MS[period]);
  const byGrant = within(grant.limit_period).filter((t) => t.grant === grant.id);
  if (byGrant.length >= Number(grant.limit_count)) {
    return `the limit_count of the grant ${grant.name ?? grant.id}`;
  }
  for (const [key, period] of [['acts_per_day', 'day'], ['acts_per_week', 'week']]) {
    if (within(period).length >= limit(settings, key)) return key;
  }
  if (own.session &&
      prior.filter((t) => t.session === own.session).length >= limit(settings, 'run_acts')) {
    return 'run_acts';
  }
  // S6 §8 as ruled after S6.1: acts made with no person present, in one night's window; `night`
  // is the window's start, set on the ticket only for such an act (act.mjs)
  if (typeof own.night === 'number' &&
      prior.filter((t) => t.night === own.night).length >= limit(settings, 'night_acts')) {
    return 'night_acts';
  }
  // money, in the tool's own unit: with no folder unit every limit is 0 (the owner's answer 8); a
  // tool in another unit than the folder's is refused before this (act.mjs), and meets it here
  const { unit } = moneyUnit(settings);
  for (const [key, period] of [['money_per_day', 'day'], ['money_per_week', 'week']]) {
    if (own.unit === null) break; // the tool spends nothing
    const spent = within(period)
      .filter((t) => t.unit === own.unit)
      .reduce((n, t) => n + (t.amount ?? 0), own.amount ?? 0);
    if ((unit && unit !== own.unit) || !(spent <= moneyMost(settings, key))) return key;
  }
  return null;
}

// The unit a tool spends in: its manifest's `consumes` up to any ";" (after which a manifest
// names its provider's own limit, S6 §8), or null when the verb moves no money. A manifest that
// says "folder" spends in the folder's unit; while none is chosen, the marker stands for it.
export function toolUnit(m, verb, settings = {}) {
  const named = typeof m?.consumes === 'string' ? m.consumes.split(';')[0].trim() : '';
  if (!named || named === 'none') return null;
  if (Array.isArray(m.spends) && !m.spends.includes(verb)) return null;
  return named === FOLDER_UNIT ? moneyUnit(settings).unit ?? FOLDER_UNIT : named;
}

// Why a spend in the tool's unit is refused in this folder, or null (the owner's answer 8): a
// folder unit set, and the tool's another. Nothing converts one into the other.
export function unitProblem(toolsUnit, settings) {
  const { unit } = moneyUnit(settings);
  if (toolsUnit === null || toolsUnit === FOLDER_UNIT) return null;
  if (!unit || unit === toolsUnit) return null;
  return `it spends in ${toolsUnit}, and the person's money limits are in ${unit}; Wink never ` +
    'converts one into the other, so it neither counts nor sends a spend in another unit';
}
const WHOLE = /^[1-9][0-9]*$/;
const NUMBER = /^[0-9]+(\.[0-9]+)?$/;

// Case, spaces and underscores do not get a verb off the hard list: "Create_Account" is
// create-account.
export const onHardList = (verb) =>
  HARD_LIST.includes(verb.trim().toLowerCase().replace(/[\s_]+/g, '-'));

// Why one grant file is not a live grant, or null when it is. `approved`: its exact bytes are in
// policy.json.
export function grantProblem(entry, approved, now) {
  if (entry.error) return entry.error;
  const g = entry.grant;
  if (!approved) return 'it was changed outside the board, or never approved there';
  if (g.type !== 'grant') return 'its type is not grant';
  if (!g.verb || !g.target) return 'it names no verb or no target';
  if (!g.expires) return 'it has no expires, and a grant with no expiry is not a grant';
  const ends = Date.parse(g.expires);
  if (Number.isNaN(ends)) return `its expires (${g.expires}) is not a time`;
  if (ends <= now) return `it expired at ${g.expires}`;
  if (!WHOLE.test(g.limit_count ?? '')) return 'it has no limit_count, a whole number of acts';
  if (!PERIOD_MS[g.limit_period]) return 'its limit_period is not day or week';
  if (g.limit_amount !== undefined && !NUMBER.test(g.limit_amount)) {
    return 'its limit_amount is not a number';
  }
  if (g.dry_run_until !== undefined && Number.isNaN(Date.parse(g.dry_run_until))) {
    return `its dry_run_until (${g.dry_run_until}) is not a time`;
  }
  return null;
}

// Whether acts under this grant are only simulated now (S6 §7): its dry_run_until is still ahead.
export const dryRun = (g, now) => Date.parse(g?.dry_run_until ?? '') > now;

// The start of the night window `at` falls in (S6 §8, night_window as HH:MM-HH:MM, local time), in
// milliseconds, or null outside it.
export function nightStart(window, at) {
  const m = /^(\d\d):(\d\d)-(\d\d):(\d\d)$/.exec(String(window ?? '').trim());
  if (!m) return null;
  const [h, min] = [Number(m[1]), Number(m[2])];
  const to = Number(m[3]) * 60 + Number(m[4]);
  const length = ((to - h * 60 - min + 1440) % 1440 || 1440) * 60_000;
  const d = new Date(at);
  const today = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, min).getTime();
  return [today, today - PERIOD_MS.day].find((s) => at >= s && at < s + length) ?? null;
}

// Why a grant on a tool that acts on a running thing (a manifest's `operates: true`) is refused,
// or null (S6 §7): its dry run must last seven days after it was made, unless simulated effects
// on its target already span seven days. `span`: that span in milliseconds.
export function operatesProblem(g, span) {
  const dry = Date.parse(g.dry_run_until ?? '') - Date.parse(g.created ?? '');
  if (dry >= PERIOD_MS.week || span >= PERIOD_MS.week) return null;
  return 'its tool acts on something running, so a grant on it starts with a dry run of at ' +
    'least seven days, and this one has none that long';
}

// A target ending in * covers every target that starts with what comes before the *.
export const targetMatches = (pattern, target) =>
  pattern.endsWith('*') ? target.startsWith(pattern.slice(0, -1)) : pattern === target;

// Whether a live grant covers this act's verb, target and amount. Under a limit_amount, an act that
// states no amount is not covered. Its limit_count is counted on the tickets (overLimit), so two
// gates racing for its last place cannot both go.
export function covers(g, act) {
  if (g.verb !== act.verb || !targetMatches(g.target, act.target)) return false;
  return g.limit_amount === undefined || (
    typeof act.amount === 'number' &&
    act.amount >= 0 &&
    act.amount <= Number(g.limit_amount)
  );
}

// The first live grant that covers the act, or null. `grants` are live ones: { id, ...header }.
export const pickGrant = (grants, act) => grants.find((g) => covers(g, act)) ?? null;

// What the log says about one key: its newest effect state (or null) and line, and its first
// receipt's ID.
export function keyHistory(lines, key) {
  let state = null, receipt = null, last = null;
  for (const l of lines) {
    if (l.body?.key !== key) continue;
    if (l.kind === 'effect') {
      state = l.body.state;
      last = l;
    }
    if (l.kind === 'receipt') receipt ??= l.id;
  }
  return { state, receipt, last };
}

// Why the gate will not undo the act whose key is `undoes` (S2 §8), or null with its confirmed
// line: it must be confirmed, on the same target, not undone already, and inside its undo window.
export function undoProblem(lines, undoes, target, now) {
  const done = lines.find((l) => l.kind === 'effect' &&
    l.body.key === undoes &&
    l.body.state === 'confirmed' &&
    l.body.verb !== 'undo');
  const simulated = lines.some((l) => l.kind === 'effect' &&
    l.body.key === undoes &&
    l.body.state === 'simulated');
  if (simulated) {
    return {
      why: 'That act was only simulated under a dry run: nothing was sent, ' +
        'so there is nothing to put back.',
    };
  }
  if (!done) {
    return {
      why: 'Wink has no confirmed act with that key to undo. ' +
        'Name the key of an act whose answer was done.',
    };
  }
  if (done.body.target !== target) {
    return {
      why: `That act went to ${done.body.target}; its undo must name the same target.`,
    };
  }
  const undone = lines.some((l) => l.kind === 'effect' &&
    l.body.undoes === undoes &&
    l.body.state === 'confirmed');
  if (undone) return { why: 'That act was already undone; nothing is left to put back.' };
  if (!done.body.undo_until) {
    return { why: 'That act cannot be undone: its class says it is permanent.' };
  }
  if (now > Date.parse(done.body.undo_until)) {
    return {
      why: `That act is now permanent: the undo window closed at ${done.body.undo_until}.`,
    };
  }
  return { done };
}

// The newest knock raised for this key: its ID, draft, request hash, and its answer (yes, no,
// lapsed) or null while it waits. An unanswered knock older than lapseMs is lapsed, a no.
export function knockFor(lines, key, lapseMs, now) {
  const drafts = new Map(lines
    .filter((l) => l.kind === 'draft' && l.body.key === key)
    .map((l) => [l.id, l]));
  const raised = lines.filter((l) => l.kind === 'knock.raised' && drafts.has(l.ref)).at(-1);
  if (!raised) return null;
  const answered = lines.find((l) => l.kind === 'knock.answered' && l.ref === raised.id);
  const answer = answered?.body.answer ??
    (now - Date.parse(raised.at) > lapseMs ? 'lapsed' : null);
  return {
    id: raised.id,
    draft: drafts.get(raised.ref).body.file,
    request_sha256: raised.body.request_sha256,
    answer,
  };
}
