// The tools the gate serves (CONTRACT section 7), and the context they run in. The tool server
// and `wink call` both run a tool through runTool, so the two always answer the same.

import { readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { Plain, expandHome, findFolder, stateDir } from './paths.mjs';
import { init, openFolder } from './folder.mjs';
import { VERSION } from './version.mjs';
import {
  approveFile,
  approvedSettings,
  isFrozen,
  recordNewFolder,
  saveFolder,
} from './anchor.mjs';
import {
  Writer,
  forgettable,
  keep,
  newestSaid,
  personsLine,
  readAll,
  unclearedTainted,
  verify,
} from './log.mjs';
import { hook, keepHeld } from './hook.mjs';
import { act, actSettings, actsStatus, approve, atStart, liveGrants } from './act.mjs';
import { answeredFor } from './answered.mjs';
import { limit } from './decide.mjs';
import { WORK_INSTRUCTIONS, WORK_TOOLS } from '../../work/tools.mjs';
import { ideaNamed, ideasStatus } from '../../work/ideas.mjs';
import { withFlags } from '../../memory/walk.mjs';
import { assemble } from '../../memory/assemble.mjs';
import { search } from '../../memory/search.mjs';
import { runsPage } from '../../memory/shown.mjs';
import { EMPTY, openRun, runFaults } from './runs.mjs';
import { PAGE, firstRun, seenClient, showLine } from '../../doctor/first-run.mjs';
import { hiddenFromModel } from './hosts.mjs';
import { approvedStanding, claim, poll } from './attend.mjs';
import { TOOL_FOR, toolFor } from './classify.mjs';
// the board opening by itself when something waits (the owner's answer 7, 11 December 2026)
import { afterWriteOpens, openByItself } from './byitself.mjs';
import { BACKUP_TAKES } from './backups.mjs';
import { waitingForYou } from './waiting.mjs';
import { ideaPacks, methodPointers, packsState, proposePacks } from './packs.mjs';
// stage 7's part (S7 §9): wink_record's ops for methods, and the learned methods' pointers
import { adopt, exportMethod, learnedPointers, newMethod, widen } from '../../share/index.mjs';
// the thinking page, a beta: started only on the person's asking, judged in thinkpage.mjs
import { pageOp } from './thinkpage.mjs';

// the release's own version, from the plugin's manifest (stage 8: one version, one place)
export const GATE_VERSION = VERSION;

export const INSTRUCTIONS = [
  'Wink is the person\'s local gate. ' +
    'Every outward act (sending, posting, buying, printing, deploying) and every',
  'backup of the Wink folder goes through wink_act, ' +
    'which does it under a grant, holds it as a draft and',
  'asks the person (a knock), or refuses it; wink_status lists each act and what it takes. ' +
    'A grant is',
  'the person\'s written permission for one kind of act, with a limit and an expiry, made only ' +
    'by the',
  'person on the board (Wink\'s local page, which wink_status can open). ' +
    'wink_hook is for the host\'s hooks,',
  'not for the model. If no Wink folder is set, wink_status says so and wink_setup chooses one.',
  // the method's share (S1 §4), kept in pack/work/ with its tools' descriptions
  WORK_INSTRUCTIONS,
  'Asked what you were shown, give the person runs_page from wink_status.', // S3 §7
].join(' ');

const NO_FOLDER = 'No Wink folder is set yet. ' +
  'Call wink_setup with the folder Wink should keep its files in.';

// What one process carries between calls: where things are, and its one log writer. With `run`,
// the long-running gate's, it also keeps the run's manifest (S3 §7); a `wink call` is no run and
// keeps none.
export function makeContext({ folderFlag, env = process.env, run = false } = {}) {
  let writer = null, manifest = null;
  const writerFor = () => {
    const { dir } = ctx.folder();
    if (writer?.folder !== dir) {
      writer?.close();
      writer = new Writer(dir, ctx.state);
    }
    return writer;
  };
  const ctx = {
    env,
    // the long-running gate a host talks to, as against one `wink call`
    served: run,
    state: stateDir(env),
    folderPath: () => findFolder(folderFlag, env),
    // A folder that is set but cannot be read is damaged: every tool refuses, and says how to look.
    folder() {
      const path = ctx.folderPath();
      if (!path) throw new Plain(NO_FOLDER);
      try {
        return openFolder(path);
      } catch (err) {
        throw new Plain(`${String(err.message).replace(/\.?$/, '.')} ` +
          'Run wink doctor to see what is wrong.');
      }
    },
    log(line) {
      const dir = writerFor().folder;
      // A record written in a session that read outside content carries the mark (S2 §9), whoever
      // wrote it.
      if (line.kind === 'record.written' &&
          ctx.session &&
          readAll(dir).some((l) => l.kind === 'run.tainted' && l.body.session === ctx.session)) {
        line = { ...line, body: { ...line.body, tainted: true } };
      }
      // Each said line and gate.stop is bound to what the run was shown so far (S3 §7, ruling 5).
      if (line.kind === 'said' || line.kind === 'gate.stop') {
        line = { ...line, body: { ...line.body, shown_before: ctx.shownBefore() } };
      }
      const out = writer.append(line);
      // The session this gate serves is the one its hook lines last named (one gate per session,
      // S1 §8).
      if ((line.kind === 'said' || line.kind === 'host.call') && line.body.session) {
        ctx.session = line.body.session;
      }
      // A gate's start is when it settles what a gate before it left: held acts and lost
      // dispatches (S2 §7, §8).
      if (line.kind === 'gate.start') {
        setImmediate(() => atStart(ctx).catch((err) =>
          process.stderr.write(`wink: settling at start faulted: ${err.message}\n`)));
      }
      return out;
    },
    // Whose words are the person's, by the log's one test (S2 §19), for a part that never reads
    // the state directory itself (pack/memory/): the said line that counts, and the newest one.
    personsLine: (id, lines) => personsLine(ctx.folder().dir, ctx.state, id, lines),
    newestWords: (lines) => newestSaid(ctx.folder().dir, ctx.state, lines),
    // log/blobs/ is the gate's: pack/work/ keeps bytes only through this
    keep: (bytes) => keep(ctx.folder().dir, bytes),
    // the approved settings, handed to a part that may not read policy/ itself (pack/run/, S4 §2)
    settings: () => approvedSettings(ctx.folder().dir, ctx.state),
    // A delete (S3 §5), the person's act on the board: the record.deleted line first, then exactly
    // the files it names, so the chain verifies whether or not each removal lands. Nothing else
    // removes.
    forget({ ref, blobs, files }) {
      if (!/^[0-9A-HJKMNP-TV-Z]{26}$/.test(ref ?? '')) {
        throw new Plain('A delete names the record it removes by its ID.');
      }
      const targets = forgettable(ctx.folder().dir, { blobs, files });
      const line = ctx.log({
        source: 'user',
        stamp: 'said',
        kind: 'record.deleted',
        ref,
        body: { blobs, files },
      });
      for (const file of targets) {
        try {
          if (file) unlinkSync(file);
        } catch (err) {
          if (err.code !== 'ENOENT') throw err;
        }
      }
      return line;
    },
    // What a run was shown (S3 §7), appended to log/runs/<writer id>.jsonl by the gate alone; the
    // entry gets its time and its turn, the newest said line this gate logged. Noting never stops
    // the work.
    shown(entry) {
      try {
        if (run && manifest?.writer !== writerFor().id) {
          manifest?.close();
          manifest = openRun(writer.folder, writer.id);
        }
        if (run) manifest.add(entry, ctx.lastSaid);
      } catch (err) {
        if (!(err instanceof Plain)) {
          process.stderr.write(`wink: noting what the run was shown faulted: ${err.message}\n`);
        }
      }
    },
    shownBefore: () => (manifest && manifest.writer === writer?.id
      ? manifest.before()
      : EMPTY),
    writerId: () => writerFor().id,
    // Stage 6 (§3, §11), for pack/attend/, which never reads policy/ or the approvals itself: a
    // create that fails if <state>/<name> exists, holding this process's ID (takeOver: replace one
    // whose process is gone); the duties and interests the person approved; an adapter's poll.
    claim: (name, opts) => claim(ctx.state, name, opts),
    approvedStanding: (lines) => approvedStanding(ctx.folder().dir, ctx.state, lines),
    poll: (tool) => poll(ctx, tool),
    close() {
      writer?.close();
      manifest?.close();
    },
  };
  return ctx;
}

// A log line that must not stop the call: no folder means nothing to log; any other failure is a
// fault.
export function tryLog(ctx, line) {
  try {
    return ctx.log(line);
  } catch (err) {
    if (!(err instanceof Plain)) {
      process.stderr.write(`wink: could not write to the log: ${err.message}\n`);
    }
    return null;
  }
}

// What wink_act can do (S5, rulings after the real host): each tool of the kit, its verbs and the
// form of its target, and what a backup takes, so a model asked for a backup finds Wink's own. It
// decides nothing: wink_act still classes every call, and refuses a target out of its form.
function actsOffered() {
  return Object.entries(TOOL_FOR).flatMap(([scheme, tool]) => {
    const m = toolFor(scheme)?.manifest;
    if (!m) return [];
    const one = { tool, verbs: m.verbs ?? [], target: `${scheme}…` };
    // each verb's target form, where the manifest gives one (S6, rulings after the real host)
    if (m.targets && typeof m.targets === 'object') one.targets = m.targets;
    // whether each verb needs a grant, in a plain word, read from the manifest's own rows as
    // classify reads them (S6, rulings after the second round; S7, rulings after the real host:
    // reading only `reads` called the repository tool's free propose "needed")
    one.grant = Object.fromEntries(one.verbs.map((v) => [v, grantWord(m, v).word]));
    const when = one.verbs.map((v) => [v, grantWord(m, v).when]).filter(([, w]) => w);
    if (when.length) one.free_when = Object.fromEntries(when);
    return [tool === 'backup' ? { ...one, ...BACKUP_TAKES } : one];
  });
}

// A verb's grant word from its manifest's rows, in order: the first row with no condition but
// the verb decides, "free" when it classes the call restorable, unseen and with no egress (as
// wink_act lets such a call through with no grant), "needed" otherwise; a reading the manifest
// names is free. Rows before it that free the verb only under a condition are said in `when`.
const FREE_UNDER = {
  place: (k) => `to the place the person set on the board as ${k}`,
  object: () => 'for an act Wink made',
  listed: (k) => `to a target listed in ${k}`,
  target: (k) => `to a target of the form ${k}`,
};
function grantWord(m, verb) {
  if (Array.isArray(m.reads) && m.reads.includes(verb)) return { word: 'free', when: null };
  const free = (t) => t?.restore === 'restorable' && t.seen === false && t.egress === false;
  const under = [];
  for (const row of (m.classify ?? []).filter((r) => (r?.when?.verb ?? verb) === verb)) {
    const conds = Object.entries(row.when ?? {}).filter(([k]) => k !== 'verb');
    if (!conds.length) {
      const word = free(row.then) ? 'free' : 'needed';
      const when = word === 'needed' && under.length ? `free ${under.join(', or ')}` : null;
      return { word, when };
    }
    const said = conds.map(([k, v]) => FREE_UNDER[k]?.(v));
    if (free(row.then) && said.every(Boolean)) under.push(said.join(' and '));
  }
  return { word: 'needed', when: under.length ? `free ${under.join(', or ')}` : null };
}

// With open_board, only the long-running gate (which sets ctx.board) opens the board, and only on
// a folder that is set and readable; a damaged folder answers with its plain reason, as every tool
// does.
async function status(args, ctx) {
  const path = ctx.folderPath();
  const base = {
    gate: GATE_VERSION,
    node: process.version,
    grants: [],
    frozen: false,
    acts: actsOffered(),
  };
  if (!path) {
    return {
      folder: null,
      format: null,
      kit: null,
      ...base,
      note: NO_FOLDER + (args.open_board ? ' The board opens once a folder is set.' : ''),
    };
  }
  const { dir, header } = ctx.folder();
  const out = {
    folder: dir,
    format: Number(header.get('format')),
    kit: header.get('kit') ?? null,
    ...base,
    grants: liveGrants(dir, ctx.state).map((g) => g.name ?? g.id),
    frozen: isFrozen(ctx.state),
  };
  const lines = readAll(dir);
  // the person's newest words, struck lines skipped, for a record to cite (S1 §14, S2 §5)
  const said = newestSaid(dir, ctx.state, lines);
  out.last_said = said ? { id: said.id, at: said.at } : null;
  // the acts that can still be undone, and how (S7, rulings after the real host), and one plain
  // line on where an undo goes (S7 RESULT, fault J: asked in plain words, a model went to git)
  out.undoable = undoable(lines);
  out.undo_say = UNDO_SAY;
  // what this run was shown, on the board and under index/ (S3 §7)
  out.runs_page = runsPage(ctx.writerId());
  // With ideas (S1 §4): each idea and its open attempts, from pack/work/, its flags from
  // pack/memory/ (S3 §4), and whether the log verifies; and for the handover (S2 §8): acts held
  // and unknown, what turns permanent within a day, parked ideas, and records written in a session
  // that read outside content, not yet cleared.
  if (args.ideas) {
    Object.assign(out, {
      // what waits for the person, in one place, first (found on the owner's first sitting)
      waiting_for_you: waitingForYou(dir, ctx.state, lines),
      ideas: withFlags(ideasStatus(dir, ctx), lines, dir),
      verifies: verify(dir, ctx.state).clean && !runFaults(dir, lines).length,
      ...actsStatus(lines),
      parked: parked(dir, ctx),
      tainted: [...unclearedTainted(lines)],
    });
  }
  // Stage 3 (§7, §10), from pack/memory/: with idea, what Wink holds on it, the gate handing over
  // the one setting it needs; with search, the plain scan.
  if (args.idea !== undefined) {
    const attend = await import('../../attend/index.mjs');
    const found = ideaNamed(dir, { idea: args.idea }) ??
      ideasStatus(dir).find((i) => i.name === args.idea);
    const project = projectOf(found?.path);
    Object.assign(out, assemble(args.idea, ctx, dir, lines, {
      // what a brief's watch phrases attached to the idea (S6 §3), read by pack/attend/
      attached: (id) => attend.attached(ctx, id, { lines }),
      profile: approvedSettings(dir, ctx.state, project).profile ?? 'off',
      // the knocks answered since the idea's last run ended, read by the gate (S4, rulings)
      answered: (id) => answeredFor(dir, ctx.state, lines, id),
    }));
    Object.assign(out, methodsFor(dir, ctx, found?.id ?? args.idea, project, lines));
    // what waits for the person on this idea: a decision Wink proposed, packs it proposed
    const mine = waitingForYou(dir, ctx.state, lines).filter((w) => w.idea === found?.id);
    if (!args.ideas) out.waiting_for_you = mine;
  }
  if (args.search !== undefined) out.found = search(args.search, dir, lines);
  // Stage 6 (§9, §11), from pack/attend/: with standing, what standing work did and holds; with
  // lineage, how many independent sources the given ones are.
  if (args.standing || args.lineage !== undefined) {
    const attend = await import('../../attend/index.mjs');
    if (args.standing) out.standing = await attend.standing(ctx, { lines, now: Date.now() });
    if (args.lineage !== undefined) {
      const ids = args.lineage;
      if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string')) {
        throw new Plain('lineage takes a list of source IDs.');
      }
      out.lineage = await attend.lineage(ctx, ids, { lines });
    }
  }
  // Opened in the person's browser by the gate; the answer holds no address (S2 §19).
  if (args.open_board) {
    Object.assign(out, ctx.board ? await ctx.board.open()
      : {
        board_opened: false,
        note: 'Only the gate the host runs opens the board, so wink call cannot. The person ' +
          'opens it by typing wink board in a terminal.',
      });
  }
  return out;
}

// S7 §4, §6 and the rulings after the real host: each method the idea may use, as a pointer (its
// name, when to use it, and its full path on disk, since a path from the folder was read against
// the plugin), the learned ones and those of the packs the idea works under, capped by the dial;
// one line saying to read an offered method before its work; the idea's packs, chosen, choosable
// and proposed; and the chosen packs' hand steps with their IDs. Never in the always-loaded text.
function methodsFor(dir, ctx, idea, project, lines) {
  const learned = learnedPointers({ folder: dir, idea, lines, now: Date.now() });
  const { steps, ...packs } = ideaPacks(dir, ctx.state, idea, project, lines);
  const methods = methodPointers(dir, ctx.state, project, learned, packs.works_under)
    .map((m) => ({ ...m, path: join(dir, m.path) }));
  return {
    methods,
    read_methods: methods.length
      ? 'Before the work a method\'s When to use names, read that method whole at its path: ' +
        'its steps are how that work is done here.'
      : 'No method is offered to this idea.',
    packs: {
      ...packs,
      say: packs.works_under.length
        ? `This idea works under ${packs.works_under.join(', ')}.`
        : 'This idea works under no pack yet, so no pack\'s method is offered. The person ' +
          'chooses on the board\'s packs page; you may propose one that fits with wink_record, ' +
          'op packs, idea and packs.',
    },
    hand_steps: steps,
    ...(steps.length
      ? { hand_steps_say: 'A "Needs you:" line asking the person for one of these begins with ' +
          `its ID in brackets, such as [${steps[0].id}].` }
      : {}),
  };
}

// Where an undo goes, said once beside the list.
const UNDO_SAY = 'To put back something Wink did, pass that entry\'s undo to wink_act exactly ' +
  'as listed; never undo it by hand, through git or another tool, which Wink cannot see.';

// The acts that can still be undone, newest first, each with exactly what wink_act takes to undo
// it (S7, rulings after the real host: a later session must find an act's key).
const UNDOABLE_MOST = 10;
function undoable(lines, now = Date.now()) {
  const undone = new Set(lines.filter((l) => l.kind === 'effect' && l.body.state === 'confirmed' &&
    l.body.undoes).map((l) => l.body.undoes));
  const last = new Map(lines.filter((l) => l.kind === 'effect').map((l) => [l.body.key, l]));
  return [...last.values()]
    .filter((l) => l.body.state === 'confirmed' && l.body.verb !== 'undo' &&
      !undone.has(l.body.key) && Date.parse(l.body.undo_until) > now)
    .reverse()
    .slice(0, UNDOABLE_MOST)
    .map(({ body: b }) => ({
      key: b.key,
      what: `${b.verb} to ${b.target}`,
      undo_until: b.undo_until,
      undo: { verb: 'undo', target: b.target, summary: `put back ${b.verb} to ${b.target}`,
        payload: '', undoes: b.key },
    }));
}

// First run's page (S5, rulings after the real host): its words whole, written once and never over
// a file already there, its bytes recorded with the anchor so the board shows it only as first run
// wrote it. True when it was written.
function writePage(file, words, state) {
  try {
    writeFileSync(file, `${words}\n`, { flag: 'wx' });
  } catch (err) {
    if (err.code === 'EEXIST') return false;
    throw err;
  }
  approveFile(state, file);
  return true;
}

// First run (S5 §7): the folder, ~/Wink unless the person names another, made and remembered;
// then what first run tells the person, read by pack/doctor/first-run.mjs, which the check-up
// also says again on request. `made` lists what was made, empty for a folder already there. The
// words also go whole to the page, the board opens with the page first, and `show` tells the
// model to give the person both (S5, rulings after the real host).
async function setup(args, ctx) {
  const set = ctx.folderPath();
  if (set) {
    throw new Plain(`A Wink folder is already set: ${set}. ` +
      'Moving to another folder is done by the person, on the board.');
  }
  const given = typeof args.folder === 'string' && args.folder.trim()
    ? args.folder.trim()
    : '~/Wink';
  const target = expandHome(given);
  if (!isAbsolute(target)) {
    throw new Plain('Give the folder as a full path, starting with / or ~, for example ~/Wink.');
  }
  const { made } = init(target);
  const { dir } = openFolder(target); // refuses a folder whose format this gate does not know
  if (made) recordNewFolder(dir, ctx.state);
  saveFolder(dir, ctx.state);
  // the host that connected, as the gate's trace kept it; a `wink call` has none
  const client = ctx.served ? seenClient(ctx.state) : null;
  // the folder the host started the session in, as it names it to the servers it starts
  const project = ctx.env.CLAUDE_PROJECT_DIR || null;
  const what = made ? readdirSync(dir).sort() : [];
  const answer = firstRun({ dir, made: what, state: ctx.state, env: ctx.env, client, project });
  const page = join(dir, PAGE);
  const wrote = writePage(page, answer.first_run, ctx.state);
  if (made) answer.made = readdirSync(dir).sort();
  // the message that asked for set-up, held while there was no folder, kept now as the person's
  // words (S2, after the yes reading), so a thought typed in it can still become a spark
  const character = keepHeld(ctx, dir);
  // first run opens no browser, since nothing waits for the person yet (the owner's answer 7 opens
  // the board by itself only then), and no answer holds the board's way in (S2 §19): the line
  // says how the person opens it. No answer names the state
  // directory either (S2, after the yes reading): nothing a model does needs it, and the board's
  // address file would lie there; the check-up names it, for the person at a terminal.
  return {
    ...answer,
    page: wrote ? page : null,
    show: showLine({ page: wrote ? page : null }),
    ...(character ? { character } : {}),
  };
}

// The attempt counters (S2 §6), which the gate checks because pack/work/ reads no settings: an
// idea with too many attempts opened in a day, or one open past attempt_minutes, is parked by that
// counter. Exported for pack/run/, whose `parked` end is computed as wink_status computes it
// (S4 §4).
export function parked(dir, ctx) {
  const opened = readAll(dir).filter((l) => l.kind === 'record.written' &&
    l.body.type === 'attempt' &&
    'state_sha256' in l.body &&
    Date.now() - Date.parse(l.at) < 86_400_000);
  return ideasStatus(dir, ctx).flatMap(({ id, path, open }) => {
    // each idea's limits through its project's rung of the scope ladder (S7 §3)
    const settings = approvedSettings(dir, ctx.state, projectOf(path));
    const today = opened.filter((l) => l.body.path.startsWith(`${path}/`)).length;
    if (today >= limit(settings, 'idea_attempts_per_day')) {
      return [{ idea: id, counter: 'idea_attempts_per_day' }];
    }
    return open.some((o) => o.age_minutes >= limit(settings, 'attempt_minutes'))
      ? [{ idea: id, counter: 'attempt_minutes' }]
      : [];
  });
}

// The project of an idea's path, projects/<p>/ideas/<id>, or null.
const projectOf = (path) => /^projects\/([^/]+)\//.exec(path ?? '')?.[1] ?? null;

// wink_record's ops on methods (S7 §6, §7), handed to pack/share/; null for any other op.
function shareOp(args) {
  if (args?.op === 'new' && args.type === 'method') return newMethod;
  // the packs an idea works under: a proposal only, which the person decides on the board (S2
  // §19); handled by the gate, which reads the pins
  const ops = { widen, export: exportMethod, adopt, revise: newMethod, packs: proposePacks };
  return Object.hasOwn(ops, args?.op ?? '') ? ops[args.op] : null;
}

// wink_record, with the counters checked before a new attempt is handed to pack/work/, and the
// ops on methods handed to pack/share/.
function record(tool) {
  return {
    ...tool,
    async run(args, ctx) {
      if (args?.op === 'page') return pageOp(args, ctx);
      const share = shareOp(args);
      // the packs proposed for an idea wait for the person's choice on the board (answer 7)
      if (share === proposePacks) return proposedOpens(ctx, share(args, ctx));
      if (share) return share(args, ctx);
      const hit = args?.op === 'new' &&
        args.type === 'attempt' &&
        parked(ctx.folder().dir, ctx).find((p) => p.idea === args.idea);
      if (hit) {
        const until = hit.counter === 'attempt_minutes'
          ? 'until its open attempt closes'
          : 'for now';
        throw new Plain(`parked: ${hit.counter}. ` +
          'This idea reached a limit the person set on the board, ' +
          `so no new attempt opens in it ${until}; ` +
          'work on another idea, or close what is open.');
      }
      const out = await tool.run(args, ctx);
      if (args?.op === 'new' && args.type === 'spark' && out?.idea) return sparkAnswer(ctx, out);
      // a decision that waits for the person's next line is answered in Claude, not on the board
      if (!out?.waits || out.recorded === false) return out;
      // a duty or an interest waits for the person's approval: the board opens by itself
      const settings = approvedSettings(ctx.folder().dir, ctx.state, projectOf(out.path));
      const told = await openByItself(ctx, { session: ctx.session, settings,
        what: `this ${args.type}` });
      return { ...out, waits: BOARD_WAITS, ...told };
    },
  };
}

// The packs proposed for an idea, which wait for the person's choice on the board: the board
// opens by itself as for any record that waits (the owner's answer 7).
async function proposedOpens(ctx, out) {
  const { dir } = ctx.folder();
  const project = projectOf(ideaNamed(dir, { idea: out.idea })?.path);
  const told = await openByItself(ctx, { session: ctx.session,
    settings: approvedSettings(dir, ctx.state, project), what: 'the packs you proposed' });
  return { ...out, ...told };
}

// wink_act: a knock waits for the person's answer, so the board opens by itself (the owner's
// answer 7), under the settings that bind the act.
async function actAndOpen(args, ctx) {
  const out = await act(args, ctx);
  if (out?.verdict !== 'knock') return out;
  const { dir } = ctx.folder();
  const settings = actSettings(ctx, dir, { session: ctx.session, target: String(args.target),
    intent: args.intent });
  const told = await openByItself(ctx, { session: ctx.session, settings, what: 'this act' });
  return { ...out, ...told };
}

// wink_hook: after a host's write that leaves a file waiting for the person's approval, the
// board opens by itself; the hook's answer is unchanged, so nothing of it reaches the model.
async function hookAndOpen(args, ctx) {
  const out = hook(args, ctx);
  try {
    await afterWriteOpens(args, ctx);
  } catch (err) {
    if (!(err instanceof Plain)) {
      process.stderr.write(`wink: opening the board after a write faulted: ${err.message}\n`);
    }
  }
  return out;
}

// A new idea's answer (S7, rulings after the real host): the pinned packs the idea could work
// under, for the model to propose one; the person chooses on the board, and only there (S2 §19).
function sparkAnswer(ctx, out) {
  const { dir } = ctx.folder();
  const project = projectOf(`${out.path ?? ''}`);
  const pinned = packsState(dir, ctx.state, project).filter((p) => p.loaded).map((p) => p.name);
  if (!pinned.length) return out;
  return {
    ...out,
    packs: {
      could_choose: pinned,
      say: 'The idea works under no pack until the person chooses one on the board\'s packs ' +
        'page. If one of these fits the thought, propose it with wink_record, op packs, idea ' +
        'and packs, and tell them it waits for their choice there.',
    },
  };
}

// A duty or an interest waits for the person's approval on the board (S6, rulings after the second
// round: its own answer says so, whatever the model then does). No answer holds the board's way in
// (S2 §19): it says how the person opens the board, in their own browser.
const BOARD_WAITS = 'It does nothing until the person approves it on the board, Wink\'s page in ' +
  'their browser. Tell them it waits there; they open the board by asking you to (wink_status ' +
  'with open_board opens it in their browser) or by typing wink board in a terminal.';

const str = { type: 'string' };

const TOOLS = [
  {
    name: 'wink_status',
    description: 'Where Wink stands: the folder, the gate and kit versions, live grants by name, ' +
      'and whether outward acts are frozen. ' +
      'With open_board, the gate opens the board ' +
      '(the local page where the person makes grants) in their browser. ' +
      'With idea, what Wink holds on it. Standing and lineage serve standing work.',
    inputSchema: {
      type: 'object',
      properties: {
        open_board: { type: 'boolean' },
        ideas: { type: 'boolean' },
        idea: str,
        search: str,
        standing: { type: 'boolean' },
        lineage: { type: 'array', items: str },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
    run: status,
  },
  {
    name: 'wink_setup',
    description: 'Makes the person\'s Wink folder (the plain files Wink keeps), ~/Wink unless ' +
      'they name another, and remembers it. It answers only while no folder is set, with ' +
      'first_run, words to show the person word for word, and next, what to ask them.',
    inputSchema: {
      type: 'object',
      properties: { folder: str },
      additionalProperties: false,
    },
    run: setup,
  },
  {
    name: 'wink_act',
    description: 'Does one outward act (send, post, buy, print) under the person\'s grant, ' +
      'holds it as a draft and asks them (a knock), or refuses it. ' +
      'Give verb, target, a one-line summary and the exact payload. ' +
      'To back up the Wink folder: verb backup, target file:<a folder\'s full path>, ' +
      'payload today\'s date.',
    inputSchema: {
      type: 'object',
      required: ['verb', 'target', 'summary', 'payload'],
      additionalProperties: false,
      properties: {
        verb: str,
        target: str,
        summary: str,
        payload: str,
        amount: { type: 'number' },
        intent: str,
        step: { type: ['string', 'integer'] },
        undoes: str,
      },
    },
    run: actAndOpen,
  },
  {
    name: 'wink_approve',
    description: 'Asks the person to say yes to one exact request Wink held back (a knock). ' +
      'The host must show it to the person every time; the model cannot approve it.',
    inputSchema: {
      type: 'object',
      properties: { knock: str, request: str },
      required: ['knock', 'request'],
      additionalProperties: false,
    },
    _meta: { 'anthropic/requiresUserInteraction': true },
    run: approve,
  },
  {
    name: 'wink_hook',
    description: 'For the host\'s hooks only: takes a hook event and answers pass, ask or deny. ' +
      'The model must not call it; such calls are refused.',
    inputSchema: { type: 'object', additionalProperties: true },
    run: hookAndOpen,
    // the host reads the text; for pass it is exactly {}
    text: (out) => JSON.stringify(out.host),
  },
  // the method's tools, from pack/work/ (S1 §2, §4)
  ...WORK_TOOLS.map((t) => (t.name === 'wink_record' ? record(t) : t)),
];

export const listTools = () => TOOLS;

// What the gate offers when the host connects (S3 §7): its instructions and each tool's
// description, entered once per run, before any turn. Offered, not seen: the host decides what
// reaches the model.
// A tool hidden from the model (the hook's, S5 rulings after S5.0) is never offered to it.
export const offer = (ctx) => [
  { what: 'instructions', text: INSTRUCTIONS },
  ...TOOLS
    .filter((t) => !hiddenFromModel(t.name))
    .map((t) => ({ what: 'tool', name: t.name, text: t.description })),
].forEach((e) => ctx.shown(e));

// Runs one tool. Always returns an object; when the tool cannot run, `error` is a plain sentence.
export async function runTool(name, args, ctx) {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) return { error: `Wink has no tool called ${name}.` };
  try {
    return await tool.run(args ?? {}, ctx);
  } catch (err) {
    if (err instanceof Plain) return { error: err.message };
    process.stderr.write(`wink: ${name} faulted: ${err.stack ?? err}\n`);
    tryLog(ctx, {
      source: 'gate',
      stamp: 'happened',
      kind: 'gate.fault',
      body: { what: name, detail: String(err.message ?? err) },
    });
    return { error: `${name} met a fault inside the gate: ${err.message ?? err}` };
  }
}
