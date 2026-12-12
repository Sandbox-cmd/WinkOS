// wink_act and wink_approve around the decision (stage 0 §7; S2 §3, §6, §7, §8): the operation
// key, the order of checks, tickets, held acts in the outbox, effect lines and receipts, undo and
// reconciling. The outside is reached only through an adapter in pack/reach/, found by the
// target's scheme (a backup's is pack/bench/backup.mjs, which reads the folder, S5 §10), and an
// act is `confirmed` only when that adapter's check reads it in the outside's own record. Every
// act that is not let through is held as a draft and asked of the person (a knock).

import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { Plain } from './paths.mjs';
import { hashOf, sha256hex } from './canonical.mjs';
import { newId, now as timeNow } from './ids.mjs';
import { FOLDER_UNIT, LIMITS, moneyUnit, readGrants } from './folder.mjs';
import { runStart } from './runlines.mjs';
import {
  approvedSettings,
  isApproved,
  isFrozen,
  readHeads,
  strictest,
  writeAtomic,
} from './anchor.mjs';
import { readAll, verify } from './log.mjs';
import {
  dryRun,
  grantProblem,
  keyHistory,
  knockFor,
  limit,
  nightStart,
  onHardList,
  operatesProblem,
  overLimit,
  pickGrant,
  targetMatches,
  toolUnit,
  undoProblem,
  unitProblem,
} from './decide.mjs';
import {
  adapterUrl,
  classify,
  floored,
  floorManifest,
  listedIn,
  objectFact,
  placeIs,
  toolFor,
} from './classify.mjs';
import { packTool } from './packs.mjs';
import { readAfterSend, workedIdea } from './hook.mjs';
import { release, standing, take } from './claims.mjs';
import { claim, reconcile, seconds, sleep, unclaim, writerGone } from './reconcile.mjs';
import { backupProblem } from './backups.mjs';

const sha = (text) => sha256hex(Buffer.from(text, 'utf8'));
// the class of a call no row classes, sent on a yes
const WORST = { restore: 'neither', seen: true, egress: true };
const timers = new Map(); // held acts this process sends when their time comes, by key
// The projects whose settings bind an act (S7 §3, and S2 §19: never the model's choice): the
// project of the idea its session works, as the hook fixed it or the session's own lines name it;
// for a duty's own act, the project its duty record lies in; and the project inside the Wink
// folder its target names by path. The model's `intent` chooses none. Where two apply, the stricter
// of both holds, for every limit. `act`: { session, target, intent, unattended }. The act path, a
// held act's send and Check again all ask actSettings, so an act is bound the same way throughout.
const projectIn = (path) => /^projects\/([^/]+)\//.exec(path ?? '')?.[1] ?? null;
export function actSettings(ctx, dir, act, lines = readAll(dir)) {
  return strictest(dir, ctx.state, projectsOf(ctx, dir, act, lines));
}
function projectsOf(ctx, dir, a, lines) {
  const duty = a.unattended === true && lines.find((l) => l.kind === 'record.written' &&
    l.ref === a.intent &&
    l.body?.type === 'duty');
  const folder = `${dir.replace(/\/+$/, '')}/projects/`;
  const at = a.target.indexOf(folder);
  const named = at < 0 ? null : a.target.slice(at + folder.length).split('/')[0] || null;
  return [...new Set([
    projectIn(workedIdea(ctx, dir, a.session, lines)?.path),
    duty ? projectIn(duty.body.path) : null,
    named,
  ].filter(Boolean))];
}
// The tool a target's scheme names: the kit's, else one a loaded pack brings (S7 §2), its
// manifest held to the floor beyond its rows: money counted, no undo its adapter lacks (rulings).
async function toolOf(dir, state, target, settings) {
  const tool = toolFor(target) ?? packTool(dir, state, target, settings);
  if (!tool?.pack) return tool;
  const adapter = await import(adapterUrl(tool.adapter));
  return { ...tool, manifest: floorManifest(tool.manifest, typeof adapter.undo === 'function') };
}

// [verb, target, sha256(payload), intent, step], canonical bytes, sha256; a missing intent or step
// is null.
export function operationKey({ verb, target, payload, intent, step }) {
  return hashOf([verb, target, sha(payload), intent ?? null, step ?? null]);
}

// Live, approved grants, each as { id, file, ...header }: wink_status lists these, wink_act acts
// on them.
export function liveGrants(dir, state, now = Date.now()) {
  let lines = null; // read once, and only for a grant on a tool that operates
  const read = () => (lines ??= onRecord(dir, state, readAll(dir)));
  return readGrants(dir)
    .filter((e) => !grantWhy(e, state, now, read))
    .map((e) => ({ ...e.grant, id: e.grant.id ?? basename(e.file, '.md'), file: e.file }));
}

// Why one grant file is not a live grant, or null: decide.mjs's reasons, then, on a tool whose
// manifest says `operates: true`, its week of dry run (S6 §7), read from the simulated effects on
// what its target covers in `lines()`, the log's lines a head vouches for. The board asks it too.
export function grantWhy(e, state, now, lines) {
  const why = grantProblem(e, isApproved(state, e.file, e.sha256), now);
  if (why || toolFor(e.grant.target)?.manifest?.operates !== true) return why;
  return operatesProblem(e.grant, simulatedSpan(e.grant.target, lines()));
}

// How long simulated effects on what a grant's target covers already span, in milliseconds.
function simulatedSpan(target, lines) {
  const tried = lines
    .filter((l) => l.kind === 'effect' && l.body.state === 'simulated')
    .filter((l) => targetMatches(target, String(l.body.target)))
    .map((l) => Date.parse(l.at));
  return tried.length ? Math.max(...tried) - Math.min(...tried) : 0;
}

// What the board's grant form asks before it writes a grant (S6 §7, and the rulings after the
// real host: a dry run shorter than the least is refused, not made and then listed as lapsed): the
// sentence why not, or null. `g` holds the target and the dry_run_until the form was given, as
// times the grant would carry; `created` is now when it is not given.
export function newGrantProblem(dir, state, g, now = Date.now()) {
  if (toolFor(String(g.target ?? ''))?.manifest?.operates !== true) return null;
  const made = { ...g, created: g.created ?? timeNow(new Date(now)) };
  const span = simulatedSpan(String(g.target), onRecord(dir, state, readAll(dir)));
  if (!operatesProblem(made, span)) return null;
  const least = timeNow(new Date(Date.parse(made.created) + 7 * 86_400_000)).slice(0, 10);
  return `A grant on ${g.target} acts on something running, so it starts with a practice run ` +
    `(a dry run) of at least seven days. Set the last day of practice to ${least} or later; ` +
    'nothing was made.';
}

// How long a knock waits before it lapses (a no): knock_lapse_minutes, or a day. The board reads
// it too.
export function lapseMs(dir, state) {
  const minutes = Number(approvedSettings(dir, state).knock_lapse_minutes);
  return (Number.isSafeInteger(minutes) && minutes > 0 ? minutes : 1440) * 60_000;
}

// Lines whose writer's head in the state directory already records them. A line past its head,
// or in a file with no head, could have been written by anything that can reach the folder,
// so a person's yes is believed only from these.
export function onRecord(dir, state, lines) {
  const heads = readHeads(state, dir);
  return lines.filter((l) => (heads.get(l.writer)?.seq ?? 0) >= l.seq);
}

function checkAct(a) {
  for (const k of ['verb', 'target', 'summary', 'payload']) {
    if (typeof a[k] !== 'string') throw new Plain(`wink_act needs ${k} as text.`);
  }
  if (!a.verb.trim() || !a.target.trim()) {
    throw new Plain('wink_act needs a verb and a target that are not empty.');
  }
  if (/[\x00-\x1f\x7f]/.test(a.verb + a.target)) {
    throw new Plain('The verb and the target must each be one line, with no control characters.');
  }
  if (a.amount !== undefined && !Number.isFinite(a.amount)) {
    throw new Plain('amount, when given, must be a number.');
  }
  if (a.intent !== undefined && typeof a.intent !== 'string') {
    throw new Plain('intent, when given, must be an ID as text.');
  }
  if (a.step !== undefined && typeof a.step !== 'string' && !Number.isSafeInteger(a.step)) {
    throw new Plain('step, when given, must be text or a whole number.');
  }
  if (a.verb === 'undo' && a.undoes && !/^[0-9a-f]{64}$/.test(a.undoes)) {
    throw new Plain(`undoes takes the key of the act to put back, 64 letters and digits as ` +
      `wink_act answered it, and ${a.undoes} is not one. wink_status lists each act that can ` +
      'still be undone under undoable, with exactly what to pass.');
  }
  if ((a.verb === 'undo') !== /^[0-9a-f]{64}$/.test(a.undoes ?? '')) {
    throw new Plain('An undo, and only an undo, gives undoes: ' +
      'the key of the act it puts back, as wink_act answered it.');
  }
  return a;
}

// What an act is, as the person reads it: "back up the Wink folder to <target>" for a backup,
// else "<verb> to <target>".
export const doing = (verb, target) => (verb === 'backup'
  ? `back up the Wink folder to ${target}`
  : `${verb} to ${target}`);

// The sentence a person reads before saying yes, and whose sha256 the knock records.
function requestText(a, draft) {
  const summary = a.summary.replace(/\s+/g, ' ').trim();
  const amount = a.amount === undefined ? '' : ` Amount: ${a.amount}.`;
  return `Wink asks to ${doing(a.verb, a.target)}: ${summary}.${amount} ` +
    `The exact payload is in ${draft} in the Wink folder.`;
}

// The night an act made with no person present falls in (S6 §8 as ruled after S6.1), for its
// ticket: { night: the window's start } for a duty's own act (`unattended`, given only by
// pack/attend/, with the time it was handed) and for an act of a run the service started, whose
// time is this gate's clock, since a tool call carries none; {} for any other act, which
// night_acts never counts.
function nightOf(ctx, dir, lines, settings, given) {
  const service = runStart(dir, ctx.state, ctx.session, lines)?.body.started_by === 'service';
  if (given.unattended !== true && !service) return {};
  const at = Number.isFinite(given.now) ? given.now : Date.now();
  const night = nightStart(settings.night_window || LIMITS.night_window, at);
  return night === null ? {} : { night };
}

// Whether this verb's amount is money the tool would move, counted against money_per_day and
// money_per_week, is decide.mjs's toolUnit: the manifest names a unit in `consumes`, and, where it
// lists `spends`, the verb is one of them (S6 §8, as ruled after S6.9: a new price is not money
// moved).

// Why a knock over a limit is asked, in words; a money limit names the tool's own unit, never
// the folder's (the owner's answer 8).
function overWords(over, own, settings) {
  const set = `${over}, a limit the person set on the board`;
  if (!/^money_per_/.test(over)) return `it would pass ${set}`;
  // a tool that spends in the folder's unit names none while none is chosen
  const unit = own.unit === FOLDER_UNIT ? '' : ` ${own.unit}`;
  const spend = `it would spend ${own.amount ?? 'an amount'}${unit}`;
  if (!moneyUnit(settings).unit) {
    return `${spend}, and ${over} is 0 while no money unit is chosen on the board ` +
      '(a limit above 0 also waits for a lawyer\'s review)';
  }
  return `${spend}, past ${set}`;
}

// given: { key } when a yes on the board asks the act again (actOnYes): the key the draft
// recorded, since a draft keeps no intent or step; { by: 'terminal' } from `wink backup`;
// { unattended: true, now } for a duty's own act, from pack/attend/.
export async function act(args, ctx, given = {}) {
  const a = checkAct(args);
  const { dir } = ctx.folder();
  const key = given.key ?? operationKey(a);
  const all = readAll(dir);
  const settings = actSettings(ctx, dir, { session: ctx.session, target: a.target,
    intent: a.intent, unattended: given.unattended === true }, all);
  const deny = (reason) => ({ verdict: 'deny', key, reason });

  // 1. The hard list: denied, always, whatever a grant or setting says.
  if (onHardList(a.verb)) {
    return deny(`"${a.verb}" is on Wink's hard list, which nothing unlocks. ` +
      'If it must be done, the person does it by hand, outside Wink.');
  }
  // 2. The tool the target's scheme names, and the verbs it does.
  const tool = await toolOf(dir, ctx.state, a.target, settings);
  if (!tool) {
    return deny(`Wink has no tool for ${a.target}: no manifest in its kit or in a pack you ` +
      'pinned names that scheme, so nothing can reach it. Nothing was sent.');
  }
  const m = tool.manifest ?? {};
  if (Array.isArray(m.verbs) && !m.verbs.includes(a.verb)) {
    return deny(`${tool.name} does only ${m.verbs.join(', ')}. Nothing was sent.`);
  }
  // A backup's target and payload, and any target out of the form its manifest gives, before it
  // is classed: a call its adapter would refuse is never asked of the person (S5, and S6, rulings
  // after the real host).
  const shape = (tool.name === 'backup' ? backupProblem(a) : null) ?? formProblem(tool, a);
  if (shape) return deny(shape);
  const reading = Array.isArray(m.reads) && m.reads.includes(a.verb);
  if (reading) return readOutside(ctx, dir, a, key, tool, settings, all);
  // What lets an act through (a yes, what Wink made, what may be undone) is read only from lines a
  // head vouches for; what may already have gone out is read from every line, so nothing goes
  // twice.
  const lines = onRecord(dir, ctx.state, all);
  const now = Date.now();
  // 3. The class: the first row of the manifest whose `when` holds (S2 §3); a pack's row never
  // classes a call more freely than the schema's default for its kind (S7, rulings).
  const classed = classify(m, a, {
    object: objectFact(lines, a.target, ctx.session),
    listed: listedIn(settings, a.target),
    // the place the person set (a backup's backup_to), and who asked: `by: terminal` only from
    // the person's own `wink backup` command, never from a tool call
    place: placeIs(settings, a.target),
    by: given.by === 'terminal' ? 'terminal' : 'model',
  });
  const hit = tool.pack ? floored(classed, a.verb) : classed;
  if (hit?.hard) {
    return deny(`Row ${hit.rule} of ${tool.name}'s manifest puts this call on Wink's hard list ` +
      `(${hit.hard}), which nothing unlocks. ` +
      'If it must be done, the person does it by hand, outside Wink.');
  }
  const job = makeJob(ctx, dir, a, key, tool, hit, lines, settings);

  // 4. A repeat: a confirmed act answers with its first receipt; one whose outcome is not known is
  // reconciled from the outside's own record before anything is sent again (S2 §8).
  const h = keyHistory(all, key);
  if (h.state === 'confirmed') return repeated(h, key);
  // a simulated act asked again answers as it did, and is never sent (S6 §7)
  if (h.state === 'simulated') return simulatedAnswer(h.last.body);
  if (h.state === 'dispatched' || h.state === 'unknown') {
    job.base = { ...h.last.body }; // the act's own grant, class and session
    job.ticket = ticketOf(ctx.state, all, key);
    return reconcile(job, h.state, dispatchedAt(all, key), () => act(args, ctx, given));
  }
  // A new undo needs a confirmed act on the same target, not undone, inside its undo window
  // (S2 §8).
  const undo = a.verb === 'undo' ? undoProblem(lines, a.undoes, a.target, now) : {};
  if (undo.why) return deny(`${undo.why} Nothing was sent.`);
  // The tool's own refusals, heard before anything asks the person or holds a draft (S7, rulings
  // after the real host): what its adapter can tell on this computer, reaching nothing outside.
  const refused = h.state === 'held' ? null : await shapeProblem(job);
  if (refused) return deny(`${tool.name} will not do this: ${refused}. Nothing was asked or sent.`);
  // A spend in another unit than the folder's is refused, never asked: nothing converts (the
  // owner's answer 8).
  const mixed = h.state === 'held' ? null : unitProblem(toolUnit(m, a.verb, settings), settings);
  if (mixed) return deny(`${tool.name} cannot do this here: ${mixed}. Nothing was asked or sent.`);
  const knock = knockFor(lines, key, lapseMs(dir, ctx.state), now);
  // The person's yes to this exact request (S2 §19): it sends the act, whatever the session read.
  const yes = saidYes(knock, a, key);
  // 5. Frozen, or 6. a session that read outside content (S2 §9): held as a draft, and asked.
  if (isFrozen(ctx.state)) {
    return holdBack(ctx, dir, a, key, knock, FROZEN);
  }
  if (!yes && ctx.session &&
      lines.some((l) => l.kind === 'run.tainted' && l.body.session === ctx.session)) {
    return holdBack(ctx, dir, a, key, knock,
      'This session opened, or tried to open, content from outside (a web page, another ' +
      'server\'s tool, something that arrived in Wink\'s inbox, or a pack or a method that ' +
      'did not ship with Wink), so Wink holds this act as a draft and asks the person (a ' +
      'knock).');
  }
  // A held act asked again: waiting in a live gate, or come back as a knock whose answer decides
  // (S2 §7).
  if (h.state === 'held') {
    const k = knock && knock.id > h.last.id ? knock : null;
    if (k?.answer === 'yes') {
      job.ticket = h.last.writer; // the gate that held it took its ticket
      return send(job);
    }
    if (k?.answer) {
      cancelHeld(ctx, key, k.answer === 'no' ? 'knock' : 'lapse');
      return deny('The person did not say yes to this held act, ' +
        'so it was cancelled and never went.');
    }
    if (k) {
      return {
        verdict: 'knock',
        key,
        knock: k.id,
        draft: k.draft,
        reason: 'This held act came back as a knock and waits for the person\'s answer.',
      };
    }
    const until = h.last.body.until;
    if (!writerGone(ctx.state, key, Date.parse(until), seconds(m.lost_after_seconds, 120))) {
      return {
        verdict: 'held',
        key,
        until,
        draft: `outbox/${key}.md`,
        reason: `It goes at ${until} unless the person cancels it on the board.`,
      };
    }
    return returnAsKnock(ctx, dir, all, key) ??
      deny('This held act already came back as a knock; the person answers it on the board.');
  }
  // 7. Free: restorable, not seen and no egress, so no grant and no ticket.
  const cls = hit?.cls;
  if (cls?.restore === 'restorable' && !cls.seen && !cls.egress) return send(job);
  // 8. A live grant that covers the act, and a ticket inside every limit (S2 §6); a seen act is
  // held first.
  const grant = cls && pickGrant(liveGrants(dir, ctx.state, now), a);
  const own = {
    key,
    grant: grant?.id ?? null,
    unit: toolUnit(m, a.verb, settings),
    amount: a.amount ?? null,
    session: ctx.session ?? null,
    writer: ctx.writerId(),
    ...nightOf(ctx, dir, all, settings, given),
  };
  // A spend a grant would let go states its amount (S2 §19): with none it is refused, never counted
  // as nothing spent against money_per_day. Asked of the person instead, the person sees it.
  if (grant && !yes && own.unit !== null && own.amount === null) {
    const named = own.unit === FOLDER_UNIT ? '' : ` in ${own.unit}`;
    return deny(`${a.verb} spends money${named}, so under a grant it must give its ` +
      'amount; with none Wink would count it as nothing spent. Nothing was sent; ask again ' +
      'with amount.');
  }
  const over = grant && overLimit(take(ctx.state, own), own, grant, settings, now);
  if (grant && !over && !yes) {
    job.base.grant = grant.id;
    job.ticket = own.writer;
    // under a dry run it goes down send's path to the point of sending, and is not held first
    if (dryRun(grant, now)) job.dry = { until: grant.dry_run_until, unit: own.unit };
    return cls.seen && !job.dry ? hold(job, settings) : send(job);
  }
  // 9. The person said yes to this exact act when it knocked: it goes at once, past any ceiling.
  if (yes) {
    if (!grant) take(ctx.state, own);
    job.ticket = own.writer;
    // never held, on the board or through wink_approve: the yes was the person's look (S2 §7)
    return send(job);
  }
  if (over) release(ctx.state, key, own.writer);
  if (knock?.answer === 'no') {
    return deny('The person said no to this exact act. ' +
      'Do not ask again; change the act or talk to the person.');
  }
  // 10. Anything else becomes a draft in outbox/ and a knock.
  let why;
  if (over) why = overWords(over, own, settings);
  else if (cls) why = 'no live grant covers it';
  else if (hit && tool.name === 'backup' && a.verb === 'backup') {
    why = 'it goes somewhere other than the place the person set for backups on the board ' +
      '(backup_to), or none is set';
  } else if (hit) why = `row ${hit.rule} of ${tool.name}'s manifest says to ask`;
  else why = `no rule in ${tool.name}'s manifest classes this call`;
  return holdBack(ctx, dir, a, key, knock,
    `This act is held as a draft and the person is asked (a knock), because ${why}. ` +
    `They answer with wink_approve or on the board. ${YES_IS_ENOUGH}`);
}

// What the person does, said beside a knock (found on the walk of the owner's first sitting, 11
// December 2026: frozen, the model told him to lift the freeze and grant the send).
const YES_IS_ENOUGH = 'Their yes sends it once; no grant is needed for that: a grant is only ' +
  'for acts they want to go without being asked.';
const FROZEN = 'Outward acts are frozen by the person, so nothing goes out: this act is held as ' +
  'a draft and waits for them (a knock). To send it, they lift the freeze on the board, then say ' +
  `yes to this knock there. ${YES_IS_ENOUGH}`;

// Whether the person said yes to the knock for exactly this request, as the draft asked it.
const saidYes = (knock, a, key) => knock?.answer === 'yes' &&
  knock.request_sha256 === sha(requestText(a, `outbox/${key}.md`));

// What the act's adapter refuses before anything is sent, from its `shape`, which reads only this
// computer (a target out of its form, a place that is not there, a repository on that branch, a
// patch changed): the sentence, or null. An adapter with no `shape` refuses only when it sends.
async function shapeProblem(job) {
  const adapter = await job.adapter();
  if (typeof adapter.shape !== 'function') return null;
  return (await adapter.shape(job.call)) || null;
}

// A target in the form a manifest gives for a verb (S6, rulings after the real host): the text
// between the `<name>` parts as written, and each `<name>` one run of letters, digits, dot,
// underscore and dash.
const PART = /^[A-Za-z0-9._-]{1,64}$/;
function inForm(form, target) {
  const fixed = form.split(/<[^<>]*>/);
  let at = 0;
  for (let i = 0; i < fixed.length; i += 1) {
    if (!target.startsWith(fixed[i], at)) return false;
    at += fixed[i].length;
    if (i === fixed.length - 1) return at === target.length;
    const end = fixed[i + 1] ? target.indexOf(fixed[i + 1], at + 1) : target.length;
    if (end < 0 || !PART.test(target.slice(at, end))) return false;
    at = end;
  }
  return true;
}

// Why a target is out of its tool's form, in a sentence that shows the form, or null.
export function formProblem(tool, { verb, target }) {
  const form = tool?.manifest?.targets?.[verb];
  if (typeof form !== 'string' || inForm(form, target)) return null;
  const tail = target.slice(target.indexOf(':') + 1).split('/').pop();
  const example = form.replace(/<[^<>]*>/g, PART.test(tail) ? tail : 'ABC-1');
  return `${tool.name} cannot take the target ${target}: ${verb} goes to a target of the form ` +
    `${form}, such as ${example}. Nothing was asked or sent; ask again with the target in ` +
    'that form.';
}

// A session's mark for having opened content from outside (S2 §9), once per session.
function markSession(ctx, dir, by) {
  const marked = readAll(dir).some((l) => l.kind === 'run.tainted' &&
    l.body.session === ctx.session);
  if (marked) return;
  ctx.log({ source: 'gate', stamp: 'happened', kind: 'run.tainted',
    body: { session: ctx.session, by } });
}

// A reading through a tool (S6, rulings after the real host: the store can be read): free, it
// reaches outside and changes nothing there, and the session that asks is marked before it
// reads, as a web fetch marks it. A freeze stops it, as it stops every outward act. In a session
// that works an idea and already sent something it is asked of the person, as the hook asks a
// web fetch there (S2 §19, one order for reading and sending), and reads on his yes.
async function readOutside(ctx, dir, a, key, tool, settings, all) {
  const job = makeJob(ctx, dir, a, key, tool, null, [], settings);
  if (isFrozen(ctx.state)) {
    return job.deny('Outward acts are frozen by the person, and a reading reaches outside, so ' +
      'nothing was read. The person lifts the freeze on the board.');
  }
  const mixed = ctx.session && readAfterSend(ctx, dir, ctx.session, all);
  const knock = mixed && knockFor(onRecord(dir, ctx.state, all), key, lapseMs(dir, ctx.state),
    Date.now());
  if (mixed && !saidYes(knock, a, key)) {
    return holdBack(ctx, dir, a, key, knock, `${mixed}, so Wink holds this reading as a draft ` +
      'and asks the person (a knock). They answer with wink_approve or on the board.');
  }
  const adapter = await job.adapter();
  if (typeof adapter.read !== 'function') return job.deny(`${tool.name} has nothing to read.`);
  const secret = await job.secret();
  if (secret === undefined) {
    return job.deny('The keychain did not give Wink the ' +
      `${String(job.manifest.credential).split('/').pop()} credential; nothing was read.`);
  }
  if (ctx.session) markSession(ctx, dir, `wink_act ${a.verb}`);
  const got = await adapter.read(job.call, secret);
  if (got?.refuse) {
    return job.deny(`${tool.name} will not do this: ${got.refuse}. Nothing was read.`);
  }
  return {
    verdict: 'read',
    key,
    found: got?.found === true,
    read: String(got?.said ?? ''),
    ...(got?.product ? { product: got.product } : {}),
    reason: 'What a tool reads is outside content, so this session is now marked as having ' +
      'opened it: its outward acts are asked of the person from here on.',
  };
}

// One act's working parts: the call its adapter receives, the fields every effect line carries,
// and the loggers. `call.home` is the state directory, under which the test: stand-in keeps its
// sink (S2 §16); `call.folder` is the Wink folder, which only the backup reads; other adapters
// ignore both.
function makeJob(ctx, dir, a, key, tool, hit, lines, settings) {
  const bound = settings ?? approvedSettings(dir, ctx.state);
  const original = a.undoes && lines.findLast((l) => l.kind === 'effect' &&
    l.body.key === a.undoes &&
    l.body.state === 'confirmed');
  const capture = original && lines.findLast((l) => l.kind === 'effect' &&
    l.body.key === a.undoes &&
    l.body.state === 'intended')?.body.capture;
  const job = {
    ctx,
    dir,
    a,
    key,
    tool,
    manifest: tool.manifest ?? {},
    ticket: null, // the writer whose ticket this act holds, or null for one that took none
    base: {
      verb: a.verb,
      target: a.target,
      grant: null,
      class: hit?.cls ?? WORST,
      rule: hit?.rule ?? null,
      session: ctx.session ?? null,
      ...(a.undoes ? { undoes: a.undoes } : {}),
    },
    call: {
      verb: a.verb,
      target: a.target,
      summary: a.summary,
      payload: a.payload,
      // S6 §8, §10: the amount, and the floor a store adapter holds a price to
      amount: a.amount ?? null,
      price_floor_pct: limit(bound, 'price_floor_pct'),
      home: ctx.state,
      folder: dir,
      undoes: original
        ? { key: a.undoes, capture: capture ?? null, evidence: original.body.evidence ?? null }
        : null,
    },
    // a pack's tool goes through the first-party adapter its scheme names (S7 §2)
    adapter: () => import(adapterUrl(tool.adapter ?? tool.name)),
    // The tool's credential (S2 §10), read by secret.mjs and handed to the adapter only as an
    // argument; undefined when the keychain did not give it.
    async secret() {
      const c = job.manifest.credential;
      if (!c || c === 'none') return null;
      try {
        return (await (await import('./secret.mjs')).readSecret(c, ctx.env)) || undefined;
      } catch {
        return undefined;
      }
    },
    history: () => keyHistory(readAll(dir), key),
    effect: (state, extra = {}) => ctx.log({
      source: 'gate',
      stamp: 'happened',
      kind: 'effect',
      body: { ...job.base, ...extra, state, key },
    }),
    deny: (reason) => ({ verdict: 'deny', key, reason }),
    unknown: (why) => ({
      verdict: 'unknown',
      key,
      settle: job.manifest.outcome ?? null,
      reason: `${why} Wink sends nothing more until it is settled; ` +
        `the person can look for this: ${job.manifest.outcome}. The board offers Check again.`,
    }),
    async check() {
      const secret = await job.secret();
      if (secret === undefined) return { found: 'cannot-tell', evidence: null };
      return (await job.adapter()).check(job.call, secret, key);
    },
    settle: (found, extra) => settle(job, found, extra),
  };
  return job;
}

// WINK_HOLD_AFTER_DISPATCH=before:<ms> or after:<ms> (S2 §8), for the saved cases: it only waits.
async function holdKnob(env, when) {
  const m = /^(before|after):(\d+)$/.exec(env.WINK_HOLD_AFTER_DISPATCH ?? '');
  if (m?.[1] === when) await sleep(Number(m[2]));
}

// Sends one act through its adapter (S2 §8): the key claimed, so two processes cannot both send
// it; the credential read; what is there now captured and kept on `intended`; `dispatched`
// written before the first byte leaves; then the check decides. A refusal before `intended` gives
// the place back.
async function send(job, claimed = false) {
  const { ctx, dir, a, key, tool } = job;
  // a place is given back only by a path that took one: a free act took none
  const giveBack = () => {
    if (job.ticket) release(ctx.state, key, job.ticket);
  };
  const refuse = (reason) => {
    giveBack();
    unclaim(ctx.state, key);
    return job.deny(reason);
  };
  const logged = verify(dir, ctx.state);
  if (!logged.clean) {
    giveBack();
    return job.deny(`Wink's log does not check out (${logged.broken[0]}), ` +
      'so it acts on nothing until the person runs wink verify and looks.');
  }
  if (!claimed && !claim(ctx.state, key)) {
    // another process holds the key and counts the act: the ticket taken here goes back
    giveBack();
    const again = job.history();
    if (again.state === 'confirmed') return repeated(again, key);
    return job.deny('This exact act is already being sent by another Wink process, ' +
      'so it sends nothing now. Ask again in a minute.');
  }
  const secret = await job.secret();
  if (secret === undefined) {
    return refuse('The keychain did not give Wink the ' +
      `${String(job.manifest.credential).split('/').pop()} credential; nothing was sent.`);
  }
  const adapter = await job.adapter();
  const cap = await adapter.capture(job.call, secret);
  if (cap?.refuse || cap?.exists == null) {
    return refuse(`${tool.name} will not do this: ` +
      `${cap?.refuse ?? 'it cannot tell what is there now'}. Nothing was sent.`);
  }
  if (job.dry) return simulate(job, adapter, cap);
  // an adapter with nothing to send with (the store's, S6 §10) can only practise under a dry run
  if (typeof adapter[a.verb === 'undo' ? 'undo' : 'dispatch'] !== 'function') {
    return refuse(`${tool.name} can only practise in a dry run; this act would be real, so ` +
      'Wink refused it. Nothing was sent.');
  }
  job.effect('intended', { capture: { exists: cap.exists, token: cap.token ?? null } });
  job.effect('dispatched');
  await holdKnob(ctx.env, 'before');
  const out = await (a.verb === 'undo'
    ? adapter.undo(job.call, cap.token ?? null, secret, key)
    : adapter.dispatch(job.call, secret, key));
  await holdKnob(ctx.env, 'after');
  if (out?.sent === 'no') {
    job.effect('failed', { detail: String(out.detail ?? '') });
    return refuse(`Sending to ${a.target} failed (${out.detail ?? 'no detail'}); ` +
      'nothing arrived. It can be asked again.');
  }
  if (out?.sent !== 'yes') {
    job.effect('unknown', { by: 'dispatch' });
    return job.unknown('Wink cannot tell whether this arrived.');
  }
  return settle(job, await adapter.check(job.call, secret, key));
}

// A dry run (S6 §7), at the point where send() would write `intended`: everything before it ran
// (class, counters, ticket, the key's claim, the credential, the adapter's capture and its
// refusals), and here the act stops. One effect line in state `simulated` and a receipt from
// "simulated"; nothing reaches the adapter's dispatch, and the ticket stands, so the act counts
// against every ceiling as if it had gone. The adapter's sentence of what it would send is kept on
// the line, so a repeat answers the same. An amount is kept as text: a log line holds no fractions.
async function simulate(job, adapter, cap) {
  const { ctx, a, key } = job;
  const amount = a.amount === undefined ? '' : ` (amount ${a.amount})`;
  const would = String(cap.would ?? (await adapter.would?.(job.call, cap)) ??
    `${a.verb} to ${a.target}${amount}`);
  job.effect('simulated', {
    capture: { exists: cap.exists, token: cap.token ?? null },
    dry_run_until: job.dry.until,
    ...(a.amount === undefined ? {} : { amount: String(a.amount), unit: job.dry.unit }),
    would,
  });
  ctx.log({
    source: 'gate',
    stamp: 'happened',
    kind: 'receipt',
    body: {
      key,
      what: `${a.verb} to ${a.target}`,
      grant: job.base.grant,
      shown: false,
      from: 'simulated',
      evidence: null,
    },
  });
  return simulatedAnswer({ key, grant: job.base.grant, would, dry_run_until: job.dry.until });
}

// The answer to a simulated act, the first time and every time it is asked again, with the
// sentence that nothing was sent (S6 RESULT, fault 7: a model told the person to check the store).
const simulatedAnswer = (b) => ({
  verdict: 'simulated',
  key: b.key,
  grant: b.grant,
  would: b.would,
  reason: 'Nothing was sent: this was practice under the grant\'s dry run, which lasts until ' +
    `${b.dry_run_until}, so the outside is as it was. It counts against the grant's limits as ` +
    'if it had gone.',
});

// A confirmed act asked again: its first receipt, nothing sent. If it was settled by reconciling,
// whether here or by a gate at its start, the answer says so, as its confirmed line does (S2 §8).
function repeated(h, key) {
  return {
    verdict: 'done',
    key,
    receipt: h.receipt,
    repeat: true,
    ...(h.last.body.reconciled ? { reconciled: true } : {}),
  };
}

// What the check found decides (S2 §8). Present: confirmed, with `undo_until` while the class
// allows an undo, and a receipt from the check. Absent: failed, and the place is given back.
// Cannot tell: unknown, with the sentence that settles it.
function settle(job, found, extra = {}) {
  const { ctx, key, a, manifest: m } = job;
  if (found?.found === 'present') {
    const undoable = a.verb !== 'undo' &&
      job.base.class.restore !== 'neither' &&
      Number(m.undo_window_minutes) > 0;
    const until = undoable
      ? { undo_until: timeNow(new Date(Date.now() + Number(m.undo_window_minutes) * 60_000)) }
      : {};
    const evidence = found.evidence ?? null;
    // extra: reconciled, when a lost act was settled
    job.effect('confirmed', { by: 'check', evidence, ...until, ...extra });
    const r = ctx.log({
      source: 'gate',
      stamp: 'happened',
      kind: 'receipt',
      body: {
        key,
        what: `${a.verb} to ${a.target}`,
        grant: job.base.grant,
        shown: false,
        from: 'check',
        evidence,
        ...until,
      },
    });
    return { verdict: 'done', key, receipt: r.id, ...until, ...extra };
  }
  if (found?.found === 'absent') {
    job.effect('failed', { by: 'check' });
    if (job.ticket) release(ctx.state, key, job.ticket);
    unclaim(ctx.state, key);
    return job.deny(`Wink sent this, but the check found nothing at ${a.target}, ` +
      'so it counts as failed and its place is given back. It can be asked again.');
  }
  if (job.history().state !== 'unknown') job.effect('unknown', { by: 'check' });
  return job.unknown('Wink cannot tell whether this arrived.');
}

// The draft in outbox/: the request a person reads, then the payload exactly as it would be sent.
// Its line records the request's hash, so a knock raised from it later asks the same question, and
// the whole file's hash, so the board refuses a yes when anything in the draft was changed after
// it was written.
function writeDraft(ctx, dir, a, key) {
  const file = `outbox/${key}.md`;
  const request = requestText(a, file);
  const header = [
    '---',
    `id: ${newId()}`,
    'type: draft',
    'format: 1',
    `created: ${timeNow()}`,
    'source: model',
    `verb: ${a.verb}`,
    `target: ${a.target}`,
    ...(a.amount === undefined ? [] : [`amount: ${a.amount}`]),
    `key: ${key}`,
    '---',
  ];
  const text = [
    ...header,
    '',
    request,
    '',
    'Payload, exactly as it would be sent:',
    '',
    a.payload,
  ].join('\n');
  writeAtomic(join(dir, file), text);
  const line = ctx.log({
    source: 'model',
    stamp: 'happened',
    kind: 'draft',
    body: {
      key,
      verb: a.verb,
      target: a.target,
      file,
      ...(a.undoes ? { undoes: a.undoes } : {}),
      request_sha256: sha(request),
      file_sha256: sha(text),
    },
  });
  return { file, request, line };
}

// A draft and a knock. A knock still waiting (or already yes) for the same request is given back,
// not raised twice.
function holdBack(ctx, dir, a, key, knock, reason) {
  const request = requestText(a, `outbox/${key}.md`);
  if (knock &&
      (knock.answer === null || knock.answer === 'yes') &&
      knock.request_sha256 === sha(request)) {
    return { verdict: 'knock', key, knock: knock.id, draft: knock.draft, request, reason };
  }
  const d = writeDraft(ctx, dir, a, key);
  const k = ctx.log({
    source: 'gate',
    stamp: 'happened',
    kind: 'knock.raised',
    ref: d.line.id,
    body: { request_sha256: sha(d.request) },
  });
  return { verdict: 'knock', key, knock: k.id, draft: d.file, request: d.request, reason };
}

// A seen act under a grant waits in the outbox (S2 §7): its draft, `held` with `until`, and a timer
// that sends it then, after checking again that nothing is frozen, the grant is live and nobody
// cancelled it. The key is claimed now, so a later gate can tell whether this one is gone.
function hold(job, settings) {
  const { ctx, dir, a, key } = job;
  if (!claim(ctx.state, key)) {
    release(ctx.state, key, job.ticket); // the other process's ticket counts the act
    return job.deny('This exact act is already held or being sent by another Wink process, ' +
      'so it is not held twice.');
  }
  const until = timeNow(new Date(Date.now() +
    Math.max(1, limit(settings, 'outbox_delay_minutes')) * 60_000));
  const draft = writeDraft(ctx, dir, a, key);
  job.effect('held', { until });
  const goes = async () => {
    timers.delete(key);
    if (job.history().state !== 'held') return; // cancelled meanwhile
    const live = liveGrants(dir, ctx.state).some((g) => g.id === job.base.grant);
    if (isFrozen(ctx.state) || !live) return returnAsKnock(ctx, dir, readAll(dir), key);
    await send(job, true);
  };
  const timer = setTimeout(
    () => goes().catch((err) =>
      process.stderr.write(`wink: a held act could not be sent: ${err.message}\n`)),
    Date.parse(until) - Date.now());
  // a `wink call` that held an act ends; its act comes back as a knock at the next start
  timer.unref();
  timers.set(key, timer);
  return {
    verdict: 'held',
    key,
    until,
    draft: draft.file,
    reason: `It goes at ${until} unless the person cancels it on the board.`,
  };
}

// A held act whose gate is gone, or whose grant ended or was frozen before its time, comes back as
// a knock at its draft line, asking the question the draft recorded; it goes only on a yes (S2 §7).
function returnAsKnock(ctx, dir, lines, key) {
  const draft = lines.findLast((l) => l.kind === 'draft' && l.body.key === key);
  if (!draft || lines.some((l) => l.kind === 'knock.raised' && l.ref === draft.id)) return null;
  unclaim(ctx.state, key);
  const k = ctx.log({
    source: 'gate',
    stamp: 'happened',
    kind: 'knock.raised',
    ref: draft.id,
    body: { request_sha256: draft.body.request_sha256 },
  });
  return {
    verdict: 'knock',
    key,
    knock: k.id,
    draft: draft.body.file,
    reason: 'This act was held to go later and the gate holding it stopped, ' +
      'so it goes only if the person says yes.',
  };
}

// Cancels a held act: the board's Cancel (S2 §7), or a no to the knock it came back as. It never
// goes, and its ticket is released. The board calls this with the key; false when it is not held.
export function cancelHeld(ctx, key, where = 'board') {
  const { dir } = ctx.folder();
  const h = keyHistory(readAll(dir), key);
  if (h.state !== 'held') return false;
  clearTimeout(timers.get(key));
  timers.delete(key);
  const person = where !== 'lapse';
  ctx.log({
    source: person ? 'user' : 'gate',
    stamp: person ? 'said' : 'happened',
    kind: 'effect',
    body: { ...h.last.body, state: 'cancelled', where },
  });
  release(ctx.state, key, h.last.writer); // the gate that held it took its ticket
  unclaim(ctx.state, key);
  return true;
}

// Undo and Check again, for the board (S2 §11): an undo is its own act, asked as the model would
// ask it, with the original's key in `undoes`; Check again asks the same act again, which
// reconciles it.
export function undoAct(ctx, key) {
  const { dir } = ctx.folder();
  const done = keyHistory(readAll(dir), key).last;
  if (!done) return { verdict: 'deny', key, reason: 'Wink has no act with that key.' };
  return act({
    verb: 'undo',
    target: done.body.target,
    summary: `put back ${done.body.verb} to ${done.body.target}`,
    payload: '',
    undoes: key,
  }, ctx);
}

export async function checkAgain(ctx, key) {
  const { dir } = ctx.folder();
  const lines = readAll(dir);
  const h = keyHistory(lines, key);
  if (h.state !== 'unknown' && h.state !== 'dispatched') {
    return { verdict: 'deny', key, reason: 'That act is not waiting to be settled.' };
  }
  const settings = actSettings(ctx, dir, h.last.body, lines);
  const tool = await toolOf(dir, ctx.state, h.last.body.target, settings);
  if (!tool) {
    return {
      verdict: 'deny',
      key,
      reason: `Wink has no tool for ${h.last.body.target} any more, so it cannot check it; ` +
        'the person looks by hand.',
    };
  }
  const job = makeJob(ctx, dir, { ...h.last.body, summary: '', payload: '' },
    key, tool, null, lines, settings);
  job.base = { ...h.last.body };
  job.ticket = ticketOf(ctx.state, lines, key);
  return reconcile(job, h.state, dispatchedAt(lines, key),
    () => job.deny('The check found it never arrived; ask for the act again to send it.'));
}

// Who holds the ticket of an act being settled: the writer that logged its `intended`, while that
// writer's ticket for the key still stands; null for an act that took none, such as a free one.
function ticketOf(state, lines, key) {
  const writer = lines.findLast((l) => l.kind === 'effect' &&
    l.body.key === key &&
    l.body.state === 'intended')?.writer;
  return standing(state).some((t) => t.key === key && t.writer === writer) ? writer : null;
}

// When the act with this key was last dispatched, in milliseconds: reconciling waits from then.
const dispatchedAt = (lines, key) =>
  Date.parse(lines.findLast((l) => l.kind === 'effect' &&
    l.body.key === key &&
    l.body.state === 'dispatched').at);

// Each key's newest effect line, by key.
const lastEffects = (lines) => new Map(lines
  .filter((l) => l.kind === 'effect')
  .map((l) => [l.body.key, l]));

// A live background service (S4 §8): service.pid in the state directory names a process that runs.
const serviceLive = (state) => !writerGone(state, '../service.pid', Date.now(), Infinity);

// What a gate settles when it starts (S2 §7, §8): each held act whose gate is gone comes back as a
// knock, unless a live service is there to send it (orchestrator's rule of 10 December 2026), and
// each dispatch whose writer is gone is checked, so nothing is ever sent twice.
export async function atStart(ctx) {
  const { dir } = ctx.folder();
  const lines = readAll(dir);
  const sender = serviceLive(ctx.state);
  for (const [key, l] of lastEffects(lines)) {
    const lost = seconds(toolFor(l.body.target)?.manifest?.lost_after_seconds, 120);
    const gone = writerGone(ctx.state, key, Date.parse(l.body.until), lost);
    if (l.body.state === 'held' && !sender && gone) {
      returnAsKnock(ctx, dir, lines, key);
    }
    if (l.body.state === 'dispatched' && writerGone(ctx.state, key, Date.parse(l.at), lost)) {
      await checkAgain(ctx, key);
    }
  }
}

// Held acts with no app open (S4 §8), for the service's gate each minute. A held act past its time
// whose gate is gone is sent after the checks hold() makes at its time, by the one gate that claims
// keys/<key>.held, so two services never both send it; a draft changed since it was written, a
// grant no longer live or a freeze brings it back as a knock instead. Without the service it comes
// back as a knock at a gate's next start, as before. Answers what each act did.
export async function sendHeld(ctx) {
  const { dir } = ctx.folder();
  const out = [];
  for (const [key, l] of lastEffects(readAll(dir))) {
    if (l.body.state !== 'held' || Date.parse(l.body.until) > Date.now()) continue;
    if (!writerGone(ctx.state, key, Date.now(), Infinity)) continue; // its own gate sends it
    if (!claimHeld(ctx.state, `${key}.held`)) continue;
    try {
      out.push(await sendOneHeld(ctx, dir, key));
    } finally {
      unclaim(ctx.state, `${key}.held`);
    }
  }
  return out.filter(Boolean);
}

// The claim, or the claim of a gate that died holding it.
function claimHeld(state, name) {
  if (claim(state, name)) return true;
  if (!writerGone(state, name, Date.now(), Infinity)) return false;
  unclaim(state, name);
  return claim(state, name);
}

async function sendOneHeld(ctx, dir, key) {
  const lines = readAll(dir);
  const h = keyHistory(lines, key);
  if (h.state !== 'held') return null; // sent or cancelled meanwhile
  const draft = lines.findLast((l) => l.kind === 'draft' && l.body.key === key);
  // a knock written after it was held means the person is being asked: it waits for the answer
  const asked = lines.slice(lines.indexOf(h.last))
    .some((l) => l.kind === 'knock.raised' && l.ref === draft?.id);
  if (asked) return null;
  // bound as it was when held: by the project of the idea its session worked (S2 §19)
  const settings = actSettings(ctx, dir, h.last.body, lines);
  const tool = await toolOf(dir, ctx.state, h.last.body.target, settings);
  const a = draft && tool && heldAct(dir, draft.body, h.last.body);
  const live = liveGrants(dir, ctx.state).some((g) => g.id === h.last.body.grant);
  if (!a || !live || isFrozen(ctx.state)) return returnAsKnock(ctx, dir, lines, key);
  const job = makeJob(ctx, dir, a, key, tool, null, lines, settings);
  const { until, state, ...base } = h.last.body;
  job.base = base;
  job.ticket = h.last.writer; // the gate that held it took its ticket
  unclaim(ctx.state, key); // its gate is gone; this gate holds the key from here
  if (!claim(ctx.state, key)) return null;
  return send(job, true);
}

// The act a draft in outbox/ holds, read back from its bytes only while they are the bytes its
// line recorded (a draft is bound whole, S2 §17); null otherwise.
function heldAct(dir, draft, body) {
  let text;
  try {
    text = readFileSync(join(dir, draft.file), 'utf8');
  } catch {
    return null;
  }
  const mark = '\n\nPayload, exactly as it would be sent:\n\n';
  const at = text.indexOf(mark);
  const request = text.slice(0, Math.max(at, 0)).split('\n').at(-1);
  const ask = `Wink asks to ${doing(body.verb, body.target)}: `;
  if (sha(text) !== draft.file_sha256 || at < 0 || !request.startsWith(ask)) return null;
  const said = request.slice(ask.length, request.lastIndexOf('. The exact payload is in '));
  const amount = /\. Amount: (\S+)$/.exec(said)?.[1];
  return {
    verb: body.verb,
    target: body.target,
    summary: said.replace(/\. Amount: \S+$/, ''),
    ...(amount === undefined ? {} : { amount: Number(amount) }),
    payload: text.slice(at + mark.length),
    ...(body.undoes ? { undoes: body.undoes } : {}),
  };
}

// What wink_status adds about acts (S2 §8): held, unknown, and what becomes permanent within a
// day.
export function actsStatus(lines, now = Date.now()) {
  const last = lastEffects(lines);
  const undone = new Set(lines
    .filter((l) => l.kind === 'effect' && l.body.state === 'confirmed' && l.body.undoes)
    .map((l) => l.body.undoes));
  const is = (state) => [...last.values()].filter((l) => l.body.state === state);
  const soon = (l) => !undone.has(l.body.key) &&
    Date.parse(l.body.undo_until) > now &&
    Date.parse(l.body.undo_until) - now < 86_400_000;
  return {
    held: is('held').map((l) => ({ key: l.body.key, target: l.body.target, until: l.body.until })),
    unknown: is('unknown').map((l) => ({
      key: l.body.key,
      target: l.body.target,
      since: l.at,
      settle: toolFor(l.body.target)?.manifest?.outcome ?? null,
    })),
    permanent_within_day: is('confirmed')
      .filter((l) => l.body.undo_until && soon(l))
      .map((l) => ({ key: l.body.key, target: l.body.target, undo_until: l.body.undo_until })),
  };
}

// wink_approve: the person's yes to one exact request, if `request` hashes to what was knocked.
export function approve(args, ctx) {
  if (typeof args.knock !== 'string' || typeof args.request !== 'string') {
    throw new Plain('wink_approve needs the knock ID and the request text, ' +
      'both exactly as wink_act gave them.');
  }
  const { dir } = ctx.folder();
  const lines = onRecord(dir, ctx.state, readAll(dir));
  const refused = (reason) => ({ answer: 'refused', reason });
  const raised = lines.find((l) => l.kind === 'knock.raised' && l.id === args.knock);
  if (!raised) return refused('Wink has no knock with that ID. Use the knock ID wink_act gave.');
  if (lines.some((l) => l.kind === 'knock.answered' && l.ref === raised.id)) {
    return refused('That knock was already answered. Ask wink_act again for a new one.');
  }
  const answered = (answer, stamp, source) => ctx.log({
    source,
    stamp,
    kind: 'knock.answered',
    ref: raised.id,
    body: { request_sha256: raised.body.request_sha256, answer, where: 'host' },
  });
  if (Date.now() - Date.parse(raised.at) > lapseMs(dir, ctx.state)) {
    answered('lapsed', 'happened', 'gate');
    return refused('That knock waited too long and lapsed, which counts as a no. ' +
      'Ask wink_act again for a new one.');
  }
  if (sha(args.request) !== raised.body.request_sha256) {
    return refused('The request text is not the one Wink knocked with. ' +
      'Pass it exactly as wink_act gave it.');
  }
  answered('yes', 'said', 'user');
  return { answer: 'yes', knock: raised.id };
}

// A yes on the board sends the act (S4, rulings after the rehearsal): read back from its draft,
// whose whole bytes must still be those its line recorded, and asked again by the key the draft
// recorded, down act()'s own path, where the yes now on record lets it through. Answers what
// act() answers.
export async function actOnYes(ctx, knockId) {
  const { dir } = ctx.folder();
  const lines = readAll(dir);
  const raised = lines.find((l) => l.kind === 'knock.raised' && l.id === knockId);
  const draft = raised && lines.find((l) => l.kind === 'draft' && l.id === raised.ref);
  const a = draft && heldAct(dir, draft.body, draft.body);
  if (!a) {
    return {
      verdict: 'deny',
      reason: 'its draft no longer holds the bytes Wink wrote, so nothing was sent',
    };
  }
  return act(a, ctx, { key: draft.body.key });
}
