#!/usr/bin/env node
// wink: the one command (CONTRACT section 2). Each sub-command loads only the modules it needs,
// so `wink id` and `wink hash` start fast. Faults go to stderr as plain sentences.

// bare `wink` prints what `wink runs` prints (S4 §3)
const [cmd = 'runs', ...rest] = process.argv.slice(2);
const flags = { json: false, raw: false, folder: undefined };
const args = [];
for (let i = 0; i < rest.length; i++) {
  if (rest[i] === '--json') flags.json = true;
  else if (rest[i] === '--raw') flags.raw = true;
  else if (rest[i] === '--folder') flags.folder = rest[++i];
  else args.push(rest[i]);
}

const say = (text) => process.stdout.write(text + '\n');
const fail = (text, code) => {
  process.stderr.write(`wink: ${text}\n`);
  process.exitCode = code;
};
const lib = (name) => import(`./lib/${name}.mjs`);

// Stage 4's commands are pack/run/'s (S4 §3). It answers with the exit code: 0 finished or queued,
// 2 refused, 3 any other end.
async function runPart(command) {
  const { main } = await import('../run/cli.mjs');
  process.exitCode = await main(command, { args, json: flags.json, folderFlag: flags.folder });
}

// The bytes are gathered whole and decoded once, so a character split across two chunks stays
// whole. A leading byte-order mark is kept, so JSON.parse still refuses it.
async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

const commands = {
  async id() {
    say((await lib('ids')).newId());
  },

  async hash() {
    const { hashOf, Refused } = await lib('canonical');
    let value;
    try {
      value = JSON.parse(await readStdin());
    } catch {
      return fail('The input is not one JSON value.', 2);
    }
    try {
      say(hashOf(value));
    } catch (err) {
      if (err instanceof Refused) return fail(err.message, 2);
      throw err;
    }
  },

  async init() {
    if (!args[0]) return fail('Name the folder to make: wink init <folder>.', 2);
    const { init } = await lib('folder');
    const { Plain } = await lib('paths');
    try {
      const { folder, made } = init(args[0]);
      if (made) (await lib('anchor')).recordNewFolder(folder);
      say(made
        ? `Made a Wink folder at ${folder}.`
        : `${folder} is already a Wink folder; nothing changed.`);
    } catch (err) {
      if (err instanceof Plain) return fail(err.message, 2);
      throw err;
    }
  },

  async gate() {
    const { serve } = await lib('mcp');
    const tools = await lib('tools');
    // one gate process is one run (S3 §7)
    const ctx = tools.makeContext({ folderFlag: flags.folder, run: true });
    const runs = await lib('runs');
    // serves nothing until wink_status asks to open it
    ctx.board = (await lib('board')).makeBoard(ctx);
    // an update's first-party packs, copied before anything is served (S7 §4); each waits for
    // the person's pin
    try {
      (await lib('packs')).copyShipped(ctx.folder().dir);
    } catch (err) {
      if (!(err instanceof (await lib('paths')).Plain)) {
        process.stderr.write(`wink: copying the packs faulted: ${err.message}\n`);
      }
    }
    // the trace doctor reads: names and times only
    const seen = (await lib('seen')).makeSeen(ctx.state);
    // after a quiet minute, the day's backup and a weekly restore test (S5 §10)
    const quiet = (await lib('backups')).quietTimer(ctx);
    // each minute, standing work, with a context of its own that names no session (S6 §3)
    const minute = (await lib('attend')).minuteTimer(() => tools.makeContext({
      folderFlag: flags.folder,
    }));
    let host = null, started = false;
    const note = (kind) => tools.tryLog(ctx, {
      source: 'gate',
      stamp: 'happened',
      kind,
      // the host names no session when it connects
      body: { version: tools.GATE_VERSION, host, session: null },
    });
    // gate.start once the host has connected and a folder is usable (wink_setup may make it
    // later).
    const start = () => {
      if (host && !started) started = Boolean(note('gate.start'));
    };
    // gate.stop carries shown_before, the whole manifest's hash; then the run's page goes to
    // index/runs/ (S3 §7).
    const page = () => {
      try {
        runs.writePages(ctx.folder().dir, ctx.writerId());
      } catch (err) {
        process.stderr.write(`wink: writing the run's page faulted: ${err.message}\n`);
      }
    };
    const stop = () => {
      // the thinking page this session started, a beta, ends with the session
      ctx.pageEnd?.();
      quiet.stop();
      minute.stop();
      ctx.board.close();
      if (started) {
        note('gate.stop');
        page();
      }
      ctx.close();
    };
    // Each answer the model reads enters the run's manifest, by the bytes sent (S3 §7);
    // wink_hook's goes to the host.
    const answered = (name, out) => {
      if (name !== 'wink_hook') ctx.shown({ what: 'answer', name, text: JSON.stringify(out) });
      return out;
    };
    for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
      process.on(sig, () => {
        stop();
        process.exit(0);
      });
    }
    await serve({
      name: 'wink',
      version: tools.GATE_VERSION,
      instructions: tools.INSTRUCTIONS,
      list: () => tools.listTools(ctx.env),
      call: async (name, input) => {
        seen.call(name, input);
        quiet.touch();
        const out = await tools.runTool(name, input, ctx);
        start();
        return answered(name, out);
      },
      onConnect(client) {
        seen.connect(client);
        host = [client?.name, client?.version].filter(Boolean).join(' ') || 'unknown';
        tools.offer(ctx); // the instructions and tool descriptions, offered at the run's start
        start();
      },
    });
    stop();
  },

  async call() {
    const [name, input = '{}'] = args;
    const tools = await lib('tools');
    let parsed;
    try {
      parsed = JSON.parse(input);
    } catch {
      parsed = undefined;
    }
    const ctx = tools.makeContext({ folderFlag: flags.folder });
    // A knock is the person's to answer: in the host's own prompt, over the tool channel, or on
    // the board.
    let out;
    if (!name) {
      out = { error: 'Name the tool to run: wink call <tool> \'<json>\'.' };
    } else if (name === 'wink_approve') {
      out = {
        error: 'wink call does not answer a knock. The person answers it in the host\'s own ' +
          'prompt, when wink_approve is called there, or on Wink\'s board.',
      };
    } else if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      out = { error: 'The tool\'s input must be one JSON object.' };
    } else {
      out = await tools.runTool(name, parsed, ctx);
    }
    ctx.close();
    say(JSON.stringify(out));
    process.exitCode = out.error ? 1 : 0;
  },

  async log() {
    const { readAll } = await lib('log');
    const { dir } = (await lib('tools')).makeContext({ folderFlag: flags.folder }).folder();
    const lines = readAll(dir);
    if (flags.json) {
      for (const l of lines) say(JSON.stringify(l));
      return;
    }
    const words = await import('../doctor/say.mjs');
    // the raw record, as `wink log` printed it before its plain view
    if (flags.raw) {
      for (const text of words.logText(dir, lines)) say(text);
      return;
    }
    // the ideas' names, so a line about one names it; a folder whose ideas cannot be read still
    // prints its log
    let ideas = [];
    try {
      ideas = lines.length ? (await import('../work/ideas.mjs')).ideasStatus(dir) : [];
    } catch (err) {
      process.stderr.write(`wink: reading the ideas' names faulted: ${err.message}\n`);
    }
    for (const text of words.logPlain(dir, lines, { ideas })) say(text);
  },

  async verify() {
    const { verify } = await lib('log');
    const ctx = (await lib('tools')).makeContext({ folderFlag: flags.folder });
    const result = verify(ctx.folder().dir, ctx.state);
    // a manifest changed after shown_before bound it (S3 §7)
    const runs = (await lib('runs')).runFaults(ctx.folder().dir);
    if (runs.length) {
      Object.assign(result, { clean: false, broken: [...result.broken, ...runs] });
    }
    process.exitCode = result.clean ? 0 : 1;
    if (flags.json) return say(JSON.stringify(result));
    for (const text of (await import('../doctor/say.mjs')).verifyText(result)) say(text);
  },

  // only reads; always exits 0. The check-up is its own part, pack/doctor/.
  async doctor() {
    const { examine } = await import('../doctor/facts.mjs');
    const { render } = await import('../doctor/words.mjs');
    const facts = examine({ folderFlag: flags.folder });
    // `wink doctor first-run` says first run's words again (S5 §7)
    say(flags.json ? JSON.stringify(facts) : render(facts, { firstRun: args[0] === 'first-run' }));
  },

  // `wink backup <where>` makes a backup as an act; `--check <where>` tests one (S5 §10)
  async backup() {
    const ctx = (await lib('tools')).makeContext({ folderFlag: flags.folder });
    try {
      process.exitCode = await (await lib('backups')).main(args, ctx);
    } finally {
      ctx.close();
    }
  },

  // `wink import <file>`: the person's own import of a method file at a terminal (S7 §7 and its
  // rulings), pack/share/'s importFile: filed as a source, outside content, for adoption
  async import() {
    const ctx = (await lib('tools')).makeContext({ folderFlag: flags.folder });
    try {
      say(JSON.stringify(await (await import('../share/index.mjs')).importFile(args[0], ctx)));
    } finally {
      ctx.close();
    }
  },

  // `wink think`: the thinking page, a beta, started or stopped from the person's own terminal;
  // the gate's part (lib/thinkpage.mjs) decides whether it may start, and refuses in plain words
  async think() {
    const ctx = (await lib('tools')).makeContext({ folderFlag: flags.folder });
    try {
      process.exitCode = await (await lib('thinkpage')).terminal(args, ctx, say);
    } catch (err) {
      if (!(err instanceof (await lib('paths')).Plain)) throw err;
      fail(err.message, 2);
    } finally {
      ctx.close();
    }
  },

  run: () => runPart('run'),
  runs: () => runPart('runs'),
  stop: () => runPart('stop'),
  service: () => runPart('service'),
  board: () => runPart('board'),
};

if (!commands[cmd]) {
  fail(`usage: wink <${Object.keys(commands).join('|')}> [--folder F] [--json]`, 2);
} else {
  try {
    await commands[cmd]();
  } catch (err) {
    const { Plain } = await lib('paths');
    fail(err instanceof Plain ? err.message : `an unexpected fault: ${err.stack ?? err}`, 1);
  }
}
