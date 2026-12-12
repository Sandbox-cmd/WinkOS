// wink doctor (CONTRACT section 10), the words: render() says the facts examine() gathered as
// sentences a person who is not a programmer can follow. It reads nothing and writes nothing.

import { CAP } from './facts.mjs';
import { SANDBOX_BLOCK, firstRunWords } from './first-run.mjs';
import { enteredSentence } from '../board/view.mjs';

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const FOUND = {
  path: 'on the app\'s path',
  remembered: 'at the place it remembered',
  'login-shell': 'by asking your login shell',
  'known-place': 'in a usual install place',
};
const EVENTS = {
  UserPromptSubmit: 'When you send Claude a message',
  PreToolUse: 'Before a watched tool runs',
  PostToolUse: 'After a tool runs',
  UserPromptExpansion: 'When you type one of Wink\'s skills by name',
  InstructionsLoaded: 'When Claude loads an instruction file during a session (this is set up, ' +
    'but not yet seen to happen in a real session)',
  PostCompact: 'After Claude compacts the conversation',
};
// What the gate does with each: asked before, it answers; told after, it only records (S3 §7).
const tells = (h) => {
  if (['PreToolUse', 'UserPromptSubmit'].includes(h.event)) return 'Claude asks the gate.';
  if (/Read/.test(h.matcher ?? '')) {
    return 'Claude tells the gate, which records what was read: inside your folder its path, ' +
      'size and hash, outside it only a count, and never the contents.';
  }
  if (h.event === 'PostToolUse') return 'Claude tells the gate, which keeps the new version.';
  return 'Claude tells the gate, which records it and decides nothing.';
};
const paths = (xs, last = 'and') => xs
  .map((p) => (p.includes('.') ? p : `${p}/`))
  .join(', ')
  .replace(/, ([^,]*)$/, ` ${last} $1`);
const ORDER = ['policy', 'log', 'you', 'kit', 'WINK.md', 'queue.md'];
// What the person's user-level settings did to the fence: the keys only, never their values. A
// path the folder's own block denies by name stays refused inside a wider user-level allowance
// (the real host, 11 December 2026); where no settings file names it, the allowance opens it.
function userSays(s, root) {
  if (s.user === 'unreadable') {
    return ['Your user-level Claude settings file cannot be read, so Wink ' +
      'cannot tell whether it lets commands write into your Wink folder, and treats the shell as ' +
      'not fenced.'];
  }
  const keys = s.user_keys ?? [];
  if (s.state === 'off' || !keys.length) return [];
  const yours = (ks) => `Your user-level Claude settings (${ks.join(', ')})`;
  const opens = s.user_opens ?? [];
  const where = 'the folder this session starts in';
  if (opens.length && opens.every((k) => s.user_unplaced.includes(k))) {
    return ['Your user-level Claude settings hold an entry Wink cannot place ' +
      `(${opens.join(', ')}), so it counts it as reaching your Wink folder's own ` +
      `${paths(s.user_opened)}, ` +
      `which no settings file in ${where} names. For the fence to hold, give that entry ` +
      `in your user-level settings (${opens.join(', ')}) a path that does not reach your ` +
      'Wink folder.'];
  }
  if (opens.length) {
    return [`${yours(opens)} let commands write your Wink folder's own ` +
      `${paths(s.user_opened)}, because no settings file in ${where} names them. ` +
      `For the fence to hold, change that entry in your user-level settings ` +
      `(${opens.join(', ')}) so it does not reach your Wink folder.`];
  }
  if (s.state === 'kept') {
    return [`${yours(keys)} add places commands may write, all inside this idea's folder.`];
  }
  if (s.state === 'fenced' && root) {
    const named = ORDER.filter((p) => !s.missing.includes(p));
    return [`${yours(keys)} let commands write elsewhere in your Wink folder, such as your ` +
      `ideas; its ${paths(named)} stay refused, because the folder's own block names them.`];
  }
  const beyond = s.user_beyond ?? [];
  if (s.state === 'fenced' && s.idea && beyond.length) {
    return [`${yours(beyond)} let commands write elsewhere in your Wink folder, outside this ` +
      'idea\'s folder, so the session is not kept to this idea. For it to be kept, change that ' +
      `entry in your user-level settings (${beyond.join(', ')}) so it does not reach your ` +
      'Wink folder beyond this idea\'s folder.'];
  }
  if (s.state === 'fenced') {
    return [`${yours(keys)} let commands write elsewhere in your Wink folder, but not its ` +
      'policy/, log/, kit/ or WINK.md.'];
  }
  return [`${yours(keys)} let commands write elsewhere in your Wink folder; any path the ` +
    'folder\'s own block names stays refused.'];
}

// The sandbox's state for one starting folder, in a sentence: at the Wink folder's root, or in a
// folder inside it.
function fenceSays(s, root) {
  const setIn = s.decided_by ? `, set in ${s.decided_by}` : '';
  if (s.state === 'kept') {
    return `It is on${setIn}, and keeps commands inside this idea's folder: a command Claude ` +
      'runs cannot write anywhere else in your Wink folder, and cannot leave the sandbox.';
  }
  if (s.state === 'fenced' && root) {
    const fenced = ORDER.filter((p) => !s.missing.includes(p));
    return `It is on and fences your Wink folder${setIn}: ` +
      `a command Claude runs cannot write the folder's own ${paths(fenced, 'or')}, ` +
      'and cannot leave the sandbox. It can still write into your ideas.';
  }
  if (s.state === 'fenced') {
    const why = s.idea
      ? 'a setting lets it write elsewhere in your Wink folder, outside this idea\'s folder, ' +
        'so it is not kept to this idea'
      : 'this folder is not inside one idea\'s folder, so it is not kept to one idea';
    return `It is on${setIn}: a command Claude runs cannot write your Wink folder's policy/, ` +
      `log/, kit/ or WINK.md, nor leave the sandbox, but ${why}.`;
  }
  if (s.state === 'open') {
    const further = s.user_opens?.length
      ? `write your Wink folder's own ${paths(s.user_opened)}, through your user-level settings`
      : 'write further than this folder, through a setting there';
    const can = [
      s.missing.length && root && `write the folder's own ${paths(s.missing)}`,
      s.can_leave && 'ask to leave the sandbox',
    ].filter(Boolean).join(', and ') || further;
    return `It is on${setIn}, but it does not fence your Wink folder: ` +
      `a command Claude runs can still ${can}, ` +
      'so a model could change your rules, your log or what Wink keeps about you from the shell.';
  }
  return `It is off ${root ? 'for your Wink folder' : 'there'}` +
    `${setIn || ': neither of its own settings files turns it on'}. ` +
    'The pack is a guardrail, not a wall: it stops the ordinary path, ' +
    'but a model with an unsandboxed shell can do whatever you can.';
}

// How each rung tells a hook's call from the model's (S5 §5, rulings after S5.0), strongest first.
const RUNG = {
  hidden: 'the hook\'s tool is hidden from the model, so the model never sees it',
  marked: 'a call the model makes carries the app\'s own mark, and Wink refuses it',
  refused: 'the app asks Wink before the model\'s call to that tool runs, and Wink refuses it',
  transcript: 'your words count only once the app has saved your message',
};

// The host doctor last saw, and what the table of hosts records for it (S5 §3 to §5).
function hostSays(h) {
  if (!h) {
    return ['No app has talked to the gate yet, so doctor cannot say which one Wink runs in.'];
  }
  const named = h.known
    ? `The app Wink last ran in is ${h.client}.`
    : `The app Wink last ran in calls itself ${h.client}, which Wink's table of hosts does not ` +
      'name, so Wink treats it as the most careful case.';
  const ways = Object.keys(RUNG).filter((r) => h.rungs.includes(r)).map((r) => RUNG[r]);
  const seen = h.seen
    ? `The table of hosts says what was seen: ${h.seen}.`
    : 'The table of hosts does not say when this was seen.';
  return [
    named,
    h.none
      ? `In ${h.client}, Wink cannot tell your words from the model's, so it keeps none as ` +
        'yours there; start ideas in Claude Code or with wink run new.'
      : `There Wink tells a hook's call from the model's in ${plural(ways.length, 'way')}: ` +
        `${ways.join('; ')}. The weakest that holds is "${h.hook_caller}".`,
    h.known && seen,
    h.hooks_fire === false && `In ${h.client}, Wink checks only its own tools; ` +
      'the app\'s own tools are not checked.',
    h.known && h.hooks_fire === null && `Whether ${h.client}'s hooks fire is not yet read.`,
    h.not_yet_read?.length && `Not yet read in ${h.client}: ${h.not_yet_read.join('; ')}.`,
  ];
}

// One pack's line; a pinned pack that did not ship with Wink is said to be outside content, as
// the gate treats it (S7 RESULT, fault 11).
function packSay(p) {
  if (!p.loaded) return `- ${p.name}: not loaded. ${p.why}`;
  if (p.shipped) return `- ${p.name}: loaded.`;
  return `- ${p.name}: loaded. It did not ship with Wink, so its text is outside content: a ` +
    'session that opens it is marked, and its words grant nothing.';
}

// Each setting beside where a new folder starts it (S5 §8): the ones moved, then the rest.
function settingsSay(list) {
  const shown = (v) => (v === '' ? 'empty' : v);
  const moved = list.filter((s) => s.now !== s.start);
  return [
    ...moved.map((s) => (
      `${s.key} is ${shown(s.now)}; a new folder starts it at ${shown(s.start)}.`
    )),
    `${moved.length ? 'The others are' : 'Every one is'} where a new folder starts them: ` +
      `${list.filter((s) => s.now === s.start).map((s) => `${s.key} ${shown(s.now)}`).join(', ')}.`,
    'profile is not written in the file while it is off; absent means off.',
  ];
}

// The spending limits and the currency they are in, with where it came from (the owner's answer
// 8): none chosen yet, the person's money_unit, or the unit an older folder's limits were written
// in, kept as written.
function moneySay(m) {
  if (!m) return [];
  const limits = `The spending limits are ${m.per_day} a day and ${m.per_week} a week`;
  const lawyer = 'a limit above 0 waits for a lawyer\'s review.';
  if (!m.unit) {
    return [`${limits}, in no currency yet: no money unit is chosen, so anything that would ` +
      'spend is asked of you first. You choose the unit on the board (money_unit) when a limit ' +
      `first needs one; ${lawyer}`];
  }
  if (m.from === 'money_unit') {
    return [`${limits}, in ${m.unit}, the money unit you chose on the board (money_unit); ` +
      `${lawyer}`];
  }
  return [`${limits}, in ${m.unit}: no money_unit is set, so the unit is read from how this ` +
    `folder wrote ${m.from} when it was made, and that setting is kept as written; ${lawyer}`];
}

// What each project's own settings file does there (S7 §3, rulings after the real host): what it
// made stricter, what is its own, and what Wink does not read, being freer or the folder's only.
function projectsSay(list) {
  const pairs = (rows) => rows.map((r) => `${r.key} ${r.value}`).join(', ');
  return (list ?? []).flatMap((p) => [
    p.stricter.length && `The project ${p.project} makes stricter for its own ideas: ` +
      `${p.stricter.map((r) => `${r.key} ${r.value} (the folder: ${r.folder ?? 'unset'})`)
        .join(', ')}.`,
    p.own.length && `The project ${p.project} sets for itself: ${pairs(p.own)}.`,
    p.not_read.length && `The project ${p.project} also sets ${pairs(p.not_read)}, which Wink ` +
      'does not read there: a project may make a setting stricter for itself, never freer, and ' +
      'some settings are the whole folder\'s only.',
  ].filter(Boolean));
}

// The newest backup and whether its restore test was run (S5 §10).
function backupSays(b) {
  if (!b.to) {
    return ['No backup place is set (backup_to is empty, where a new folder starts it), so Wink ' +
      'makes no backup. You can set one under Limits on the board.'];
  }
  if (!b.newest) return [`Backups go to ${b.to}, and none is there yet.`];
  // its own last test, matched by its full path: never run, sound, or failed and why
  const t = b.tested;
  let test = 'Its restore test has never been run, ' +
    `so ${b.newest} is not yet known to come back whole.`;
  if (t && t.matched && t.verifies && t.opens !== false) {
    test = `Its last restore test ran at ${t.at}: every file matched, and the copied log ` +
      'checks out.';
  } else if (t) {
    const files = t.differs
      ? `${t.differs} differs from its BACKUP.json`
      : 'some files differ from its BACKUP.json';
    test = `Its last restore test, at ${t.at}, FAILED: ${b.newest} did not come back whole. ` +
      `${t.matched ? 'The files matched' : files}, and the copied log ` +
      `${t.verifies ? 'checks out' : 'does not check out'}` +
      `${t.opens === false ? '; a page in it does not open' : ''}. Do not count on it.`;
  }
  return [`The newest backup Wink can see is ${b.newest}, in ${b.to}.`, test];
}

// `wink doctor first-run`: the page as first run wrote it, or its words again, said plainly.
function firstRunSays(d) {
  if (!d.first_run) {
    return 'No readable Wink folder is set, so there is no first run to show again.';
  }
  const p = d.first_run_page;
  if (p?.as_written) {
    return `This is what Wink told you when it set this folder up, as it wrote it in ${p.file}:` +
      `\n\n${p.text.trimEnd()}`;
  }
  const why = p?.present
    ? `${p.file} was changed after Wink wrote it`
    : `${p?.file ?? 'WELCOME.md'}, where Wink keeps what it told you when it set this folder up, ` +
      'is not there';
  return `${why}, so these are first run's words again, for your folder as it stands now. ` +
    'What Wink made then is left out, because that page was its record of it.' +
    `\n\n${firstRunWords(d.first_run)}`;
}

// Each skill description against its own cap; one cap is said once when every skill shares it.
const skillCounts = (skills) => (new Set(skills.map((s) => s.cap)).size === 1
  ? `${skills.map((s) => `${s.name} ${s.chars}`).join(', ')}, each of at most ${skills[0].cap}`
  : skills.map((s) => `${s.name} ${s.chars} of at most ${s.cap}`).join(', '));
const toolsIn = (m) => m
  .replace(/[\^$()]/g, '')
  .split('|')
  .map((t) => (t === 'mcp__' ? 'any tool of another server' : t))
  .join(', ');

export function render(d, { firstRun = false } = {}) {
  // `wink doctor first-run` (S5 §7, and the rulings after the real host): the page first run wrote,
  // which says what it made; without it, first run's words again for the folder as it stands,
  // said to be that, with the line on what was made left out
  if (firstRun) return firstRunSays(d);
  const out = [
    'Wink doctor: a check-up of Wink on this machine, for the person who uses it. ' +
      'It reads and reports, and changes nothing.',
    'Wink\'s gate is the small program every outward act (sending, posting, buying) passes ' +
      'through; the pack is the plugin that brings it into Claude.',
  ];
  const head = (title) => out.push('', title);
  const say = (...lines) => out.push(...lines.filter(Boolean).map((l) => `  ${l}`));
  const how = {
    flag: 'you named it with --folder',
    environment: 'the WINK_FOLDER setting names it',
    state: 'Wink remembered it from when it was set up',
  };

  head('Your Wink folder (the plain files where Wink keeps everything it knows and may do)');
  if (!d.folder) {
    say(
      'Wink is not in use on this machine yet: no folder is set.',
      'To start, ask Claude to set Wink up, or run "wink init ~/Wink" in a terminal.',
    );
  } else {
    say(
      `It is ${d.folder}; ${how[d.found_by]}.`,
      d.readable
        ? `It is a readable Wink folder, format ${d.format}.`
        : 'It is damaged, so Wink asks before every watched tool and sends nothing, ' +
          'except the beta thinking page, which is off unless you ask for it, and which while ' +
          'it runs sends search words made from your idea to web search and to Wikimedia ' +
          'Commons and opens the pages it quotes:',
      ...d.damage.map((x) => `- ${x}`),
      d.missing.length ? `These parts are missing from it: ${d.missing.join(', ')}.` : null,
      d.first_run && 'To read again what Wink told you when it set this folder up, run ' +
        '"wink doctor first-run".',
    );
  }

  head('Versions');
  const v = d.versions;
  const differ = v.kit_in_folder && v.kit_in_folder !== v.kit_in_pack ? '; they differ' : '';
  const nodeFound = v.node_found_by
    ? `, found by the launcher ${FOUND[v.node_found_by] ?? `(${v.node_found_by})`}.`
    : ', started directly rather than through the launcher ' +
      '(the small script that finds Node when Claude starts the gate).';
  say(
    `The gate is version ${v.gate}. ` +
      `The kit (the guidance Wink copies into your folder) is ${v.kit_in_pack ?? 'unreadable'}` +
      ' in the pack' +
      (d.folder ? ` and ${v.kit_in_folder ?? 'unreadable'} in your folder${differ}.` : '.'),
    `Doctor runs on Node ${v.node.replace(/^v/, '')} (the engine the gate runs on), ` +
      `at ${v.node_path}` + nodeFound,
    `Wink needs Node ${v.node_minimum} or later; ` +
      (v.node_enough
        ? 'this one is new enough.'
        : 'this one is TOO OLD, so the gate may not start.'),
    v.node_remembered
      ? `The launcher remembered the Node it last found: ${v.node_remembered}. ` +
        'It checks that file each time and looks again if it has gone.'
      : 'The launcher has not yet remembered a Node; ' +
        'it will look for one when Claude first starts the gate.',
    v.node_remembered && (v.node_remembered_lasting
      ? 'That is the real file, not a link through a folder one terminal session made, ' +
        'so it lasts after that session closes.'
      : 'That path is a link or no longer exists, so it may not last; ' +
        'the launcher will look again and remember the real file.'),
  );

  head('What the host last sent the gate (a trace the gate keeps beside the anchor: ' +
    'names and times, never words or inputs)');
  const t = d.seen;
  if (!t) say('Nothing yet: no host has talked to the gate since this trace began.');
  else {
    const host = [t.host?.name, t.host?.version].filter(Boolean).join(' ') ||
      'one that gave no name';
    say(
      `The last host to talk to the gate was ${host}, at ${t.at}; ` +
        `that gate started at ${t.since}.`,
      t.last_hook_at
        ? `Its last hook event was ${t.last_hook_event}, at ${t.last_hook_at}.`
        : 'No hook event from it has been seen.',
      t.hook_tools.length &&
        `Tools named in its before-a-tool hook events, newest first: ${t.hook_tools.join(', ')}.`,
      t.called.length && `Gate tools it called directly, newest first: ${t.called.join(', ')}.`,
      t.hooks_missing && ('Warning: this host is not sending Wink its hook events, ' +
        'so Wink is not watching the host\'s own tools here.'),
      t.hook_called_directly && ('Warning: wink_hook was called directly over the tool channel, ' +
        'not by a hook. Only Wink\'s hooks should call it; a model did.'),
    );
  }

  head('The app Wink runs in (the host), and how Wink tells your words from the model\'s');
  say(
    ...hostSays(d.host),
    ...(d.unread_hosts ?? []).map((u) => (u.cowork
      ? 'Cowork has not been read yet: Wink knows only the names of some of its tools, so ' +
        'until it has been read Wink keeps no words as yours there, and does not know whether ' +
        'it checks the app\'s own tools.'
      : `An app filed as ${u.client} has not been read yet, so Wink keeps no words as yours ` +
        'there until it has.')),
  );

  if (d.folder) {
    head('The log (Wink\'s record of what happened, one file, named by a random ID, ' +
      'for each time the gate ran)');
    if (!d.logs.length) say('The log is empty: nothing has happened yet.');
    for (const f of d.logs) {
      const standing = f.verifies
        ? 'whole, and it matches the last line the anchor recorded'
        : 'BROKEN: it was changed or cut after Wink wrote it';
      say(`${f.file}: ${plural(f.lines, 'line')}, ${standing}.`);
    }
    say(
      ...d.log_broken.map((x) => `Broken: ${x}`),
      ...d.log_notes.map((x) => `Note: ${x}`),
      'On macOS each line is flushed to disk, but the system does not force the drive\'s own ' +
        'cache, so a sudden power cut could still lose the newest lines.',
    );
  }

  head('The anchor (files kept outside your folder that record the log\'s last lines ' +
    'and the policy you approved, so tampering shows)');
  const a = d.anchor;
  const exists = a.exists ? '.' : ', which does not exist yet: nothing is recorded there.';
  let where;
  if (a.inside_folder) {
    where = 'It sits inside your Wink folder, so it is no protection: ' +
      'whatever can change the folder can change the anchor too.';
  } else if (a.inside_cwd) {
    where = 'It sits inside the folder you ran doctor from. If Claude works in that folder, ' +
      'the anchor is no protection: whatever can write there can write the anchor.';
  } else {
    where = `It sits outside ${d.folder ? 'your folder' : 'the folder you ran doctor from'}, ` +
      'where it should be.';
  }
  say(`It is in ${a.state}${exists}`, where);

  if (d.folder) {
    head('Grants (your written permissions for one kind of act, each with a limit and ' +
      'an end date, made on the board: Wink\'s local page)');
    const g = d.grants;
    const names = (xs) => xs.map((n) => `"${n}"`).join(', ');
    say(
      g.live.length
        ? `Live: ${names(g.live)}.`
        : 'No grant is live, so every outward act asks you first.',
      g.lapsed.length && `Lapsed (expired or ended): ${names(g.lapsed)}.`,
      g.changed.length && ('Changed outside the board, ' +
        `so Wink ignores them until you approve them there: ${names(g.changed)}.`),
      ...g.broken.map((b) => `Not usable: "${b.name}", because ${b.why}.`),
      d.policy_changed.length && ('Other policy files changed outside the board, ' +
        `and ignored until approved: ${d.policy_changed.join(', ')}.`),
      d.standing_waiting?.length && ('Duties and interests (standing work Wink does for you) ' +
        'that are new or changed since you approved them, so they do nothing until you approve ' +
        `them on the board: ${d.standing_waiting.join(', ')}.`),
    );

    head('Outward acts and knocks ' +
      '(a knock is Wink holding an act as a draft and asking you first)');
    say(
      d.frozen
        ? 'Outward acts are frozen: you switched them off on the board, ' +
          'so each is held as a draft until you lift the freeze.'
        : 'Outward acts are not frozen (frozen would mean every act is held as a draft).',
      `${plural(d.knocks.waiting, 'knock is', 'knocks are')} waiting for your answer. ` +
        `Knocks raised: ${d.knocks.last_day} in the last 24 hours, ` +
        `${d.knocks.last_week} in the last 7 days.`,
    );
    // S2, after the yes reading: an entry into the board that was not yours shows here too
    if (d.board) {
      head('The board (Wink\'s page in your browser, where you answer knocks and make grants)');
      say(enteredSentence(d.board));
    }
  }

  if (d.you) {
    head('What Wink keeps about you (you/: how you like its replies, and what you prefer, ' +
      'said by you or guessed by Wink)');
    let relationship;
    if (d.you.relationship === 'none') {
      relationship = 'There is no relationship file yet (you/relationship.md: how long, ' +
        'how laid out, how funny and when Wink\'s replies come).';
    } else if (d.you.relationship === 'as Wink wrote it') {
      relationship = 'The relationship file (you/relationship.md) is as Wink last wrote it; ' +
        'every change is on the board, where you can put it back.';
    } else {
      relationship = 'The relationship file (you/relationship.md) changed outside Wink, ' +
        'so Wink does not load it.';
    }
    say(
      relationship,
      `${plural(d.you.records, 'record')} about you in all, under you/ and in your projects.`,
      d.you.profile === 'on'
        ? 'The profile setting is on: the relationship file and what you said you prefer ' +
          'are given to Wink when it picks up an idea. They shape form only.'
        : 'The profile setting is off, where it starts, so none of it is given to Wink: ' +
          'a loaded profile has been seen to make models agree with their user more. ' +
          'You can turn it on, on the board.',
    );
    head('The schema (what kinds of act Wink can do, in the kit, ' +
      'and what kinds of thing your records can be about, in schema.md)');
    say(
      `The kit names ${d.schema.kinds_of_action} kinds of action.`,
      ...d.schema.unnamed_verbs.map((g) => (
        `The grant "${g.grant}" names "${g.verb}", a verb the schema does not name. ` +
        'It keeps working as before; end it on the board if you did not mean it.'
      )),
      ...d.schema.unnamed_actions.map((m) => (
        `The tool ${m.tool} names "${m.action}", an action the schema does not name.`
      )),
      d.schema.waiting.length && ('Waiting for you to accept on the board: ' +
        `the kinds of thing ${d.schema.waiting.join(', ')}, which Wink proposed.`),
    );
  }

  // S7 §2, §4: a pack is a folder of written methods, checks and tool manifests for one kind of
  // work, used only once the person pins it on the board
  head('Packs (written ways of doing one kind of work, used only once you pin them on the ' +
    'board)');
  const packs = d.packs ?? [];
  say(
    packs.length ? null : 'None is in your folder.',
    ...packs.map(packSay),
    // S7 §6: a method changed by hand is not offered until it is as Wink wrote it
    // S7 §6: each widening, when and by whom
    ...(d.methods_widened ?? []).map((m) => `- The method ${m.name} was widened to ${m.to} ` +
      `on ${m.at.slice(0, 10)}, by ${m.by}.`),
    ...(d.methods_changed ?? []).map((m) => `- The method ${m.path} changed outside Wink, so ` +
      'Wink no longer offers it.'),
  );

  head('What the pack loads into every Claude session');
  const al = d.always_loaded;
  const n = (x) => x.toLocaleString('en-US');
  say(
    `${n(al.chars)} characters in all, against a cap of ${n(al.cap)}: ` +
      `the gate's instructions are ${n(al.instructions.chars)} ` +
      `of at most ${n(al.instructions.cap)},`,
    `its ${al.tools.length} tool descriptions are ` +
      `${al.tools.map((t) => `${t.name} ${t.chars}`).join(', ')}, each of at most ${CAP.tool},`,
    al.skills.length
      ? `its ${al.skills.length} skill descriptions ` +
        '(the method\'s steps, which Claude loads by name) are ' +
        `${skillCounts(al.skills)},`
      : 'no skill descriptions yet,',
    'and the character (Wink\'s manner, sent with each session\'s first message) is ' +
      `${n(al.character.chars)} of at most ${n(al.character.cap)}.`,
    ...al.over.map((n) => (
      `ERROR: ${n} is over its cap. ` +
      'It is not trimmed; Claude loads it whole, and Wink\'s makers must shorten it.'
    )),
  );
  // S6, rulings after the second round: the standing-wish hint, sent only with a message that
  // holds one of the listed phrases, so it is not part of the text above
  const hint = d.standing_hint;
  if (hint) {
    say(`Not part of that text: when a message you type holds one of the ${hint.phrases} ` +
      `phrases listed in ${hint.file} (such as ${hint.first.map((p) => `"${p}"`).join(', ')}), ` +
      'the gate adds one sentence to it for Claude, saying that Wink keeps such a standing ' +
      'wish as a duty you approve on the board. It never refuses or changes your message.');
  }

  // the thinking page, a beta (stages/9-beta-thinking): one short paragraph. What leaves the
  // machine is the gate's own line (pack/gate/lib/thinkpage.mjs, LEAVES), said again here.
  const page = d.beta?.thinking_page;
  const LEAVES = 'While the thinking page runs, search words made from your idea go to web ' +
    'search and to Wikimedia Commons, and the pages it quotes are opened from this Mac.';
  if (page) {
    head('The thinking page (a beta)');
    const now = page.running
      ? `A thinking page is running now, on ${page.name ?? page.idea}, since ${page.since}.`
      : 'No thinking page is running now.';
    say('A live page in your browser where several voices of Claude think one idea through. ' +
      'It is a beta, off unless you ask: wink think in a terminal, the skill wink-think-page ' +
      'called by name, or words such as "thinking page" in the message you type (listed in ' +
      `${page.phrases}); it may change or go. ${LEAVES} ${now} Its skill's description ` +
      `(${page.skill_chars} characters) loads only when you call it, so it is not counted above.`);
  }

  head('The hooks (how Claude hands each event to the gate)');
  if (!d.hooks) {
    say('The pack\'s hooks file could not be read, ' +
      'so Claude hands the gate nothing and Wink watches no tool.');
  }
  for (const h of d.hooks ?? []) {
    if (h.command) {
      say(`${EVENTS[h.event] ?? h.event}, a small check run by the shell, which needs no Node, ` +
        'reads which Node the gate last used; while that one is still there and is version 20 ' +
        'or later it shows nothing and starts nothing. Otherwise it looks once, and when no ' +
        'Node 20 or later is found it shows you the sentence the gate would print.');
      continue;
    }
    let line = `${EVENTS[h.event] ?? h.event}${h.matcher ? ` (${toolsIn(h.matcher)})` : ''}, ` +
      `${tells(h)}`;
    if (!h.reaches_gate) {
      line += ' But the hook names a server that is not this pack\'s gate, so it reaches nothing.';
    }
    if (h.event === 'PreToolUse') {
      if (h.blocks_on_failure) {
        line += ' If the gate cannot start, every watched tool is refused until it is back; ' +
          'reading and searching go on.';
      } else {
        line += ' It is NOT set to block when the gate fails, ' +
          'so a stopped gate would let every watched tool through unseen.';
      }
    }
    say(line);
  }
  if (d.hooks?.some((h) => h.blocks_on_failure)) {
    say('If Claude shows "hook failed" or says the gate is not connected, the gate has stopped: ' +
      'open /mcp, choose the gate, and choose Reconnect. ' +
      'Until then the watched tools are refused, not let through.');
  }

  head('The host\'s shell sandbox (Claude\'s own fence around the commands it runs)');
  const s = d.sandbox;
  const which = 'Doctor reads only your Wink folder\'s own .claude/settings.local.json, ' +
    'then .claude/settings.json: in Claude\'s order they come before your user-level settings, ' +
    'and only managed settings or a --settings flag on the command line rank above them.';
  say(
    fenceSays(s, true),
    s.state === 'fenced' && s.missing.includes('you') && ('It does not list ./you, ' +
      'so the shell can still change what Wink keeps about you (you/); ' +
      'add "./you" to its denyWrite.'),
    s.state === 'fenced' && s.missing.includes('queue.md') && ('It does not list ./queue.md, ' +
      'so the shell can still add work to your queue, which runs with nobody watching; ' +
      'add "./queue.md" to its denyWrite.'),
    which,
    'Claude reads these settings only from the folder a session starts in, so a session ' +
      'started inside an idea\'s folder does not get the block at your Wink folder\'s root.',
    'A run that wink run starts does not rest on these files: the runner gives Claude Code ' +
      'its own sandbox block on that run\'s command line, which ranks above them, so a run on an ' +
      'idea is kept to that idea\'s folder whatever your folder\'s own settings say. What doctor ' +
      'reads here is for the sessions you start yourself.',
    'After a session has opened, or tried to open, content from outside (a web page, another ' +
      'server\'s tool, or something that arrived in Wink\'s inbox), Wink lets its commands run ' +
      'unasked only when it was started inside the ' +
      'idea\'s own folder with the sandbox on there; anywhere else Wink asks you first.',
    'Folders you add when you start Claude (--add-dir) or during a session (/add-dir) are not ' +
      'seen by Wink or by doctor: one that reaches your Wink folder lets commands write there ' +
      'without either of them knowing.',
    ...userSays(s, true),
  );
  const blockFor = (x, root) => {
    if (['fenced', 'kept'].includes(x.state)) return;
    // in a folder inside the Wink folder the block names that folder's paths, not the root's, so
    // it cannot close what the user-level settings open; the line above says what would
    if (!root && x.user_opens?.length && !x.can_leave) return;
    const local = /settings\.local\.json$/.test(x.would_go_in ?? '');
    say(
      `To fence it, put this block in ` +
        `${x.would_go_in ?? 'your Wink folder\'s .claude/settings.json'}` +
        `${local ? ', the file that decides here: your local file wins over the shared one' : ''}:`,
      ...SANDBOX_BLOCK.map((l) => `  ${l}`),
      'Without "autoAllowBashIfSandboxed": true Claude asks before each command the sandbox ' +
        'runs; with it none is asked, because the sandbox fences them. ' +
        'Both are your choice; doctor changes nothing.',
    );
  };
  blockFor(s, true);
  const h = d.sandbox_here;
  if (h && h !== s) {
    say(`For a session started in ${h.folder}: ${fenceSays(h, false)}`, ...userSays(h, false));
    blockFor(h, false);
  }
  say(...[...new Set([...s.unreadable, ...(h?.unreadable ?? [])])].map((f) => (
    `Note: ${f} could not be read as settings, so doctor skipped it.`
  )));

  head('Runs with nobody watching (wink run starts your own Claude Code on one piece of work; ' +
    'queue.md, at the top of your folder, lists work to start at set times)');
  const sv = d.service;
  const stand = d.cases_only.find((c) => c.name === 'WINK_CLAUDE');
  say(
    d.claude && `wink run starts the Claude Code at ${d.claude}.`,
    d.claude === false && stand && (`wink run cannot start ${stand.value}, which WINK_CLAUDE ` +
      'names: it is not a file that can be run, so wink run refuses.'),
    d.claude === false && !stand && ('wink run finds no Claude Code: none is on your path and ' +
      'none is remembered from an earlier run, so it refuses to start one.'),
    'The background service (one program, kept alive by macOS, that starts queue.md\'s work ' +
      `when it is due, with no app open) is ${sv.installed ? '' : 'not '}installed.`,
    sv.line && `To ${sv.installed ? 'remove' : 'install'} it, run this in your own terminal ` +
      `(doctor never does): ${sv.line}`,
    d.night && (`The night plan (the lines the background service writes at the end of queue.md ` +
      `five minutes before your night window, ${d.night.window}): ${d.night.runs} runs a night, ` +
      `split ${d.night.split} between what you asked for, work in motion and wandering; ` +
      (d.night.last
        ? `the last was written for the night of ${d.night.last}.`
        : 'none written yet.')),
    ...(d.provider_limits ?? []).map((p) => `${p.tool}: its provider offers a limit of its own (` +
      `${p.limit}). Wink's ceilings sit inside it; set it on the provider's side too, since only ` +
      'you can.'),
  );

  head('Snapshots (saved copies of an idea\'s work that Wink can put back)');
  const git = d.git;
  say(git.present
    ? `Git (a program that keeps versions of files) is here, at ${git.path}, so snapshots use it.`
    : 'Git (a program that keeps versions of files) is not ready on this computer, so Wink keeps ' +
      'each snapshot as a plain copy of the work folder, which it can put back just the same. ' +
      'Only offering an idea\'s work as a proposal needs git; Wink names the step if you ask ' +
      'for one.');

  if (d.folder) {
    head('Backups (a copy of your whole Wink folder, kept where you choose)');
    say(...backupSays(d.backup));
    head('Your settings (in policy/settings.md, changed only on the board), ' +
      'beside where a new folder starts them');
    say(...settingsSay(d.settings), ...moneySay(d.money), ...projectsSay(d.project_settings));
  }

  head('Credentials (the keys an outside tool needs, kept in your macOS keychain ' +
    'and never in your folder)');
  const credential = (c) => {
    if (!c.store) return `${c.tool} needs no credential.`;
    if (c.present === true) {
      return `${c.tool}: its credential is present. ` +
        'Doctor checked only that it is there, never the secret itself.';
    }
    const kind = c.present === false
      ? 'missing'
      : 'unknown, because the keychain did not answer in time';
    return `${c.tool}: its credential is ${kind}. ` +
      'To store it, run this in your own terminal, outside Claude, ' +
      `and paste the token when asked: ${c.store}`;
  };
  const onlyFor = {
    WINK_SECURITY_BIN: 'credentials come from that program, not your keychain',
    WINK_GITHUB_API: 'github-file talks to that address, not to GitHub',
    WINK_HOLD_AFTER_DISPATCH: 'the gate pauses after each send; it only delays and grants nothing',
    WINK_USER_SETTINGS: 'the gate reads that file in place of your user-level Claude settings',
    WINK_CLAUDE: 'wink run starts that program in place of your own Claude Code; it must be a ' +
      'file that can be run, so the stand-in seat (checks/lib/stand-in-seat.mjs, which cannot be ' +
      'run by itself) is named through a small wrapper that starts node on it, as the saved ' +
      'cases write it',
    WINK_OSASCRIPT: 'a parked run\'s notice goes to that program, not to your screen',
    WINK_KEEP_STREAM: 'each run\'s whole output, file contents included, is kept in that folder',
    WINK_STORE_API: 'the store\'s tool talks to that address, not to your real store',
    WINK_BETA_WEB: 'the thinking page (a beta) asks that program, not the web, for pages and ' +
      'photographs',
  };
  say(
    ...d.credentials.map((c) => credential(c)),
    ...d.cases_only.map((c) => (
      `Warning: ${c.name} is set (${c.value}). ` +
      `It exists only for Wink's saved checks and no pack sets it: ${onlyFor[c.name]}.`
    )),
  );

  head('What you could do');
  const fixes = d.fixes.length
    ? d.fixes.map((f, i) => `${i + 1}. ${f}`)
    : ['Nothing: everything doctor can see is in order.'];
  say(...fixes);
  return out.join('\n');
}
