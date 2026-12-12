// The live thinking page's engine (a beta). A person's idea is said; three voices of the model
// think about it out loud in small typed pieces; every page connected to /events draws each piece
// the moment it arrives. See PROTOCOL.md (binding). Brought in from the sketch
// (sketches/thinking-page/live/engine.mjs) to the pack's code rules; what it does is the same, but
// for where it keeps things (every folder is given by its caller) and the one page it serves.
import http from 'node:http';
import {
  appendFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
} from 'node:fs';
import { basename, dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LineReader, parseLine, peek } from './lib/lines.mjs';
import { LIMITS, PIECES, cutWords, repair, siteOf } from './lib/rules.mjs';
import { SYSTEM, turnPrompt } from './lib/prompt.mjs';
import { SCOUT_TOOLS, startVoice } from './lib/voices.mjs';
import * as realWeb from './lib/web.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

export const DEFAULTS = {
  port: 0,
  models: {
    thinker: 'sonnet',
    skeptic: 'haiku',
    scout: 'haiku',
    scoutWrite: 'sonnet',
    marker: 'haiku',
    drawer: 'haiku',
    drawerRoughs: 'sonnet',
    tidy: 'haiku',
  },
  // low: no silent thinking before the first line
  effort: {
    thinker: 'low',
    skeptic: 'low',
    scout: 'low',
    scoutWrite: 'low',
    marker: 'low',
    drawer: 'low',
    tidy: 'low',
  },
  maxSources: 5,
  // per voice and turn; more is dropped
  maxPieces: { thinker: 16, skeptic: 9, scout: 3, scoutWrite: 6, marker: 6, drawer: 3 },
  // Notes are the cheapest thing to send and the least to look at: a turn holds only so many.
  noteQuota: {
    first: { thinker: 4, skeptic: 3, scoutWrite: 1 },
    later: { thinker: 2, skeptic: 2, scoutWrite: 1 },
  },
  kindQuota: { clip: 3, number: 3, chart: 1 }, // evidence a turn
  faceDrawers: 3, // at most this many drawers a turn for directions' faces
  planWaitMs: 2500, // after a pick, how long the roughs wait for the thinker's plan
  passageChars: 3000,
  idleMs: 10 * 60 * 1000,
  pieceGapMs: 140, // smallest gap between two of Wink's pieces, so a page can show each one
  // the skeptic and scout start once the thinker has put this many pieces down…
  othersAfterPieces: 2,
  othersAfterMs: 4000, // …or after this long, whichever is first (first turn)
  // later turns: the person's marks are down by then, and nothing else need wait
  othersAfterMsLater: 1800,
  capMs: {
    thinker: 30000,
    skeptic: 20000,
    scout: 16000,
    scoutWrite: 14000,
    marker: 10000,
    drawer: 22000,
    tidy: 9000,
  },
  turnCapMs: 55000,
  taskWaitMs: 9000, // how long the end of a turn waits for quote checks and photos
  maxProcesses: 3,
};

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jsonl': 'application/x-ndjson; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};
const CSP = "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; " +
  "script-src 'self' 'unsafe-inline'; connect-src 'self'";
const VOICE_LETTER = {
  thinker: 't',
  skeptic: 'k',
  scout: 'c',
  scoutWrite: 'c',
  marker: 'y',
  drawer: 'd',
  tidy: 'x',
};
// Who gets a free process first (at most maxProcesses run at once).
const PRIORITY = {
  marker: 0,
  tidy: 0.5,
  thinker: 1,
  firstDrawer: 2,
  skeptic: 3,
  scoutWrite: 3.5,
  scout: 4,
  drawer: 5,
};
const ACTS = new Set(['strike', 'pick', 'take', 'doubt']);

export function createEngine(options = {}) {
  const o = {
    ...DEFAULTS,
    ...options,
    models: { ...DEFAULTS.models, ...(options.models || {}) },
    capMs: { ...DEFAULTS.capMs, ...(options.capMs || {}) },
    effort: { ...DEFAULTS.effort, ...(options.effort || {}) },
  };
  if (!o.scratchRecDir) throw new Error('the engine needs scratchRecDir, where sessions are kept');
  if (!o.mediaDir) throw new Error('the engine needs mediaDir, where photographs are kept');
  const web = o.web || realWeb;
  const liveDir = o.liveDir || HERE;
  const scratchRec = o.scratchRecDir;
  const mediaDir = o.mediaDir;
  mkdirSync(mediaDir, { recursive: true });
  const stamped = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
  const log = o.log || stamped;
  const clients = new Set();
  const children = new Set();
  let server = null;
  let address = null;
  let session = null;
  let idleTimer = null;
  let sessionCount = 0;

  // ---------- the session ----------
  function newSession() {
    sessionCount++;
    const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
    mkdirSync(scratchRec, { recursive: true });
    const file = join(scratchRec, `${stamp}.jsonl`);
    session = {
      t0: Date.now(),
      n: 0,
      events: [],
      file,
      board: new Map(),
      order: [],
      says: [],
      lean: null,
      known: new Set(),
      reserved: new Map(),
      released: new Set(),
      pages: new Map(),
      counters: { t: 0, k: 0, c: 0, y: 0, s: 0, l: 0, d: 0 },
      queue: [],
      pumping: false,
      turn: null,
      turnNo: 0,
      lastStatus: null,
      done: false,
    };
    for (const c of clients) {
      if (!c.replay) sse(c.res, { n: 0, t: 0, by: 'wink', type: 'session', state: 'new' });
    }
    log(`session ${sessionCount} → ${file}`);
    return session;
  }
  function touch() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(endSession, o.idleMs);
    idleTimer.unref?.();
  }
  function endSession() {
    o.onIdle?.(session);
    if (!session) return;
    log('session ended (idle)');
    cancelTurn('idle');
    session = null;
  }

  // ---------- delivering events ----------
  function deliver(ev) {
    const s = session;
    const out = { n: ++s.n, t: Date.now() - s.t0, by: ev.by || 'wink', type: ev.type };
    for (const [k, v] of Object.entries(ev)) {
      if (!(k in out) && v !== undefined) out[k] = v;
    }
    s.events.push(out);
    appendFileSync(s.file, JSON.stringify(out) + '\n');
    for (const c of clients) {
      if (!c.replay) sse(c.res, out);
    }
  }
  const GAPLESS = new Set(['reserve', 'status', 'turn', 'release', 'say']);
  function enqueue(ev) {
    const s = session;
    s.queue.push(ev);
    if (!s.pumping) pump(s);
  }
  function pump(s) {
    if (s !== session) return;
    const ev = s.queue.shift();
    if (!ev) {
      s.pumping = false;
      return;
    }
    s.pumping = true;
    deliver(ev);
    const gap = GAPLESS.has(ev.type) || ev.by === 'you' ? 0 : o.pieceGapMs;
    if (gap) setTimeout(() => pump(s), gap);
    else pump(s);
  }
  function statusOnce(turn, kind, text, voice) {
    turn.statusKinds ||= new Set();
    if (turn.statusKinds.has(kind)) return;
    turn.statusKinds.add(kind);
    status(text, voice);
  }
  function status(text, voice) {
    const s = session;
    const t = cutWords(text, LIMITS.status) || '';
    if (s.lastStatus === t) return;
    s.lastStatus = t;
    enqueue({ type: 'status', voice, text: t });
  }

  // ---------- the board ----------
  const MARKS = ['link', 'strike', 'doubt', 'firm', 'lean'];
  function accept(ev) {
    const s = session;
    const b = s.board;
    if (PIECES.has(ev.type) || ev.type === 'link' || ev.type === 'say') {
      const copy = { ...ev };
      delete copy.svg;
      b.set(ev.id, copy);
      s.order.push(ev.id);
      s.known.add(ev.id);
      s.reserved.delete(ev.id);
    } else if (ev.type === 'strike') {
      const p = b.get(ev.id);
      if (p) {
        p.struck = true;
        p.struckWhy = ev.why;
      }
    } else if (ev.type === 'doubt') {
      const p = b.get(ev.id);
      if (p) {
        p.doubted = true;
        p.doubtWhy = ev.why;
      }
    } else if (ev.type === 'firm') {
      const p = b.get(ev.id);
      if (p) p.firm = true;
    } else if (ev.type === 'pick') {
      const p = b.get(ev.id);
      if (p) p.picked = true;
      if (p?.type === 'direction') {
        s.pickedDir = ev.id;
        if (s.turn) {
          const t = s.turn;
          setTimeout(() => wantRoughs(t), 0);
        }
      }
    } else if (ev.type === 'take') {
      const p = b.get(ev.id);
      if (p) p.taken = true;
    } else if (ev.type === 'lean') {
      s.lean = { to: ev.to, why: ev.why };
    }
    if (s.turn && ev.by === 'wink' && ev.voice) {
      const v = s.turn.stats[ev.voice];
      if (v && (PIECES.has(ev.type) || MARKS.includes(ev.type))) {
        v.pieces++;
        if (!v.first) v.first = Date.now() - s.turn.t0;
      }
      if (ev.voice === 'thinker' && ev.type === 'direction') {
        s.turn.thinkerDirections = (s.turn.thinkerDirections || 0) + 1;
      }
      if (ev.type === 'direction') {
        const t = s.turn;
        setTimeout(() => wantFace(t), 0);
      }
      const enough = s.turn.thinkerDirections >= o.othersAfterPieces ||
        v?.pieces >= o.othersAfterPieces + 2;
      if (ev.voice === 'thinker' && ev.type === 'direction' && !s.turn.othersStarted && enough) {
        const t = s.turn;
        setTimeout(() => startOthers(t), 0);
      }
    }
    enqueue(ev);
    if (s.turn) settleHolds(s.turn);
  }
  function release(id, why) {
    const s = session;
    if (!s.reserved.has(id)) return;
    s.reserved.delete(id);
    s.released.add(id);
    enqueue({ type: 'release', id, why });
    if (s.turn) settleHolds(s.turn);
  }
  function refOk(id) {
    const s = session;
    if (s.known.has(id)) return 'yes';
    if (s.reserved.has(id)) return 'pending';
    return 'no';
  }
  const lastSayId = () => (session.says.length
    ? session.says[session.says.length - 1].id
    : undefined);
  const pickedDirection = () => session.pickedDir || null;
  function phase() {
    const s = session;
    const dirs = s.order.filter((id) => s.board.get(id).type === 'direction');
    if (!dirs.length && s.turnNo <= 1) return 'open';
    const picked = pickedDirection();
    if (picked) {
      const roughs = s.order.filter((id) => s.board.get(id).type === 'rough' &&
        s.board.get(id).of === picked);
      return roughs.length ? 'choose' : 'roughs';
    }
    return 'map';
  }
  function nextIds(letter, count = 30) {
    const s = session;
    const ids = [];
    let k = s.counters[letter];
    while (ids.length < count) {
      k++;
      const id = `${letter}${k}`;
      if (!s.known.has(id) && !s.reserved.has(id)) ids.push(id);
    }
    return ids;
  }
  function useId(id) {
    const m = /^([a-z])(\d+)$/.exec(id);
    if (m && session.counters[m[1]] !== undefined) {
      session.counters[m[1]] = Math.max(session.counters[m[1]], Number(m[2]));
    }
  }

  // ---------- a turn ----------
  function startTurn({ sayId, handNote }) {
    const s = session;
    cancelTurn('a new line');
    s.turnNo++;
    const turn = {
      no: s.turnNo,
      sayId,
      handNote,
      t0: Date.now(),
      voices: new Map(),
      holds: [],
      asks: [],
      go: null,
      tasks: new Set(),
      taskIds: new Set(),
      timers: [],
      pages: new Map(),
      ended: false,
      othersStarted: false,
      fetched: new Set(),
      stats: { thinker: { pieces: 0 }, skeptic: { pieces: 0 }, scout: { pieces: 0 } },
      reservedHere: new Set(),
      waiting: [],
      drawers: 0,
      tidies: 0,
      facesAssigned: new Set(),
      faceJobs: 0,
    };
    s.turn = turn;
    enqueue({ type: 'turn', state: 'thinking' });
    status(sayId ? 'reading your line' : 'reading your mark', 'thinker');
    turn.phase = phase();
    // On later turns a quick marker writes the person's marks while the thinker works.
    // It races the thinker for them: whichever writes a mark first wins, the twin is dropped.
    turn.marker = !!sayId &&
      s.order.some((id) => s.board.get(id).by === 'wink') &&
      o.voices?.includes('marker') !== false;
    startOne(turn, 'thinker');
    if (turn.marker) startOne(turn, 'marker');
    // A picture of the idea as the person now describes it, unless their line turns out to be a
    // pick.
    if (turn.phase === 'map' && sayId && turn.no > 1) {
      turn.timers.push(setTimeout(() => {
        if (!turn.ended && phase() === 'map') startOne(turn, 'drawer', { job: 'scene' });
      }, 2500));
    }
    if (turn.phase === 'roughs') wantRoughs(turn);
    if (turn.phase !== 'choose') {
      const wait = turn.no > 1 ? o.othersAfterMsLater : o.othersAfterMs;
      turn.timers.push(setTimeout(() => startOthers(turn), wait));
    }
    turn.timers.push(setTimeout(() => {
      log(`turn ${turn.no}: cap reached`);
      for (const v of turn.voices.values()) v.handle?.kill();
      finishTurn(turn, true);
    }, o.turnCapMs));
  }
  function startOthers(turn) {
    if (turn.othersStarted || turn.ended || turn !== session?.turn) return;
    turn.othersStarted = true;
    if (turn.go) return;
    turn.phase = phase();
    if (turn.phase === 'choose') return;
    if (o.voices?.includes('skeptic') !== false) startOne(turn, 'skeptic');
    if (o.voices?.includes('scout') !== false) startOne(turn, 'scout');
  }
  // ---------- the drawer: every direction gets a face; the roughs are drawn in two hands -------
  function hasFace(id) {
    const s = session;
    const drawn = s.order.some((x) => {
      const p = s.board.get(x);
      return (p.type === 'draw' || p.type === 'photo') && p.on === id;
    });
    return drawn || [...s.reserved.entries()].some(([, r]) => r.kind === 'draw' && r.on === id);
  }
  // The directions standing with no face and none being drawn for this turn.
  function faceless(turn) {
    const s = session;
    return s.order.filter((id) => s.board.get(id).type === 'direction' &&
      !s.board.get(id).struck &&
      !turn.facesAssigned.has(id) &&
      !hasFace(id));
  }
  function wantFace(turn) {
    if (!turn || turn.ended || turn !== session?.turn || turn.go) return;
    if (!['open', 'map'].includes(phase())) return;
    turn.faceJobs ||= 0;
    turn.facesAssigned ||= new Set();
    const need = faceless(turn);
    const queued = turn.waiting.filter((w) => w.role === 'drawer' && w.extra.job === 'face').length;
    if (need.length > queued && turn.faceJobs < o.faceDrawers) {
      turn.faceJobs++;
      startOne(turn, 'drawer', { job: 'face', first: turn.faceJobs === 1 });
    }
  }
  function wantRoughs(turn) {
    if (!turn || turn.ended || turn !== session?.turn || turn.roughsWanted) return;
    if (phase() !== 'roughs') return;
    turn.roughsWanted = true;
    // The thinker names the versions first (a plan line); the two drawers wait for it a moment.
    const go = () => {
      if (turn.roughsStarted || turn.ended) return;
      turn.roughsStarted = true;
      const names = turn.plan || [];
      const half = Math.ceil(Math.max(names.length, 4) / 2);
      const first = names.slice(0, half);
      startOne(turn, 'drawer', { job: 'roughs', names: first, hand: 1, first: true });
      startOne(turn, 'drawer', { job: 'roughs', names: names.slice(half), hand: 2 });
    };
    turn.startRoughs = go;
    turn.timers.push(setTimeout(go, turn.plan ? 0 : o.planWaitMs));
  }

  // The scout's second half starts when the pages its first half named are open.
  async function startScoutWrite(turn) {
    const opens = [...turn.pages.values()];
    await Promise.allSettled(opens.map((p) => p.promise));
    if (turn.ended || turn !== session?.turn) return;
    const passages = [];
    let budget = o.passageChars * 3;
    const said = session.says.map((x) => x.text).join(' ');
    for (const p of opens) {
      if (!p.page?.ok) continue;
      const most = Math.min(o.passageChars, budget);
      const blocks = realWeb.excerpt(p.page.blocks, `${p.look || ''} ${said}`, most);
      if (!blocks.length) continue;
      budget -= blocks.join('').length;
      passages.push({ url: p.url, site: p.site, on: p.on, look: p.look, blocks });
    }
    log(`turn ${turn.no} scout: ${passages.length} of ${opens.length} pages opened with passages`);
    if (!passages.length) {
      maybeFinish(turn);
      return;
    }
    startOne(turn, 'scoutWrite', { passages });
  }
  function openSource(turn, v, raw) {
    const s = session;
    const url = String(raw.url || '');
    const why = realWeb.refuseUrl(url);
    if (why) {
      log(`scout: source refused (${why}): ${url.slice(0, 80)}`);
      return;
    }
    if (/\.pdf($|[?#])/i.test(url)) {
      log(`scout: source skipped (a PDF): ${url.slice(0, 80)}`);
      return;
    }
    if (turn.pages.has(url) || turn.pages.size >= o.maxSources) return;
    const site = siteOf(url);
    const entry = {
      url,
      site,
      on: raw.on ? mapRef(v, raw.on) : undefined,
      look: cutWords(String(raw.look || ''), 8),
    };
    statusOnce(turn, 'read', `reading pages, first ${site}`, 'scout');
    const cached = s.pages.get(url);
    const opening = cached ? Promise.resolve(cached) : web.openPage(url);
    entry.promise = opening.catch((e) => ({ ok: false, why: e.message })).then((page) => {
      entry.page = page;
      if (page.ok) {
        s.pages.set(url, page);
        turn.fetched.add(url);
      }
      log(`scout: opened ${site}: ${page.ok ? `${page.blocks.length} passages` : page.why}`);
    });
    turn.pages.set(url, entry);
  }
  // At most maxProcesses voices run at once; the others wait their turn by priority.
  const alive = () => [...children]
    .filter((c) => c.exitCode === null && c.signalCode === null).length;
  function pumpSlots() {
    const turn = session?.turn;
    if (!turn || turn.ended) return;
    turn.waiting.sort((a, b) => a.pri - b.pri || a.seq - b.seq);
    while (turn.waiting.length && alive() < o.maxProcesses) {
      const w = turn.waiting.shift();
      launch(turn, w.v, w.extra);
    }
  }
  let seq = 0;
  function startOne(turn, role, extra = {}) {
    let voice = role;
    if (role === 'scoutWrite') voice = 'scout';
    else if (['marker', 'drawer', 'tidy'].includes(role)) voice = 'thinker';
    let key = role;
    if (role === 'drawer') key = `drawer${++turn.drawers}`;
    else if (role === 'tidy') key = `tidy${++turn.tidies}`;
    const v = { role, key, voice, alias: new Map(), done: false, peekedIds: new Map() };
    turn.voices.set(key, v);
    const pri = role === 'drawer' && extra.first ? PRIORITY.firstDrawer : PRIORITY[role];
    turn.waiting.push({ v, extra, pri, seq: ++seq, role });
    pumpSlots();
  }
  // One small question to the tidy voice; resolves its answer as text ('' if it fails or runs
  // out of time).
  function ask(turn, prompt) {
    return new Promise((resolve) => {
      if (!turn || turn.ended || turn !== session?.turn) return resolve('');
      startOne(turn, 'tidy', { prompt, done: resolve });
    });
  }
  function launchTidy(turn, v, extra) {
    let text = '';
    v.model = o.models.tidy;
    v.handle = startVoice({
      bin: o.claudeBin || 'claude',
      model: v.model,
      system: SYSTEM.tidy,
      prompt: extra.prompt,
      tools: [],
      effort: o.effort.tidy,
      env: o.voiceEnv,
      dir: o.voiceDir,
      log: (m) => log(`tidy: ${m}`),
      cb: {
        onText: (t) => {
          text += t;
        },
        onDone: (info) => {
          if (v.done) return;
          v.done = true;
          const said = text.trim().slice(0, 80).replace(/\n/g, ' / ');
          const how = info.ok ? 'done' : 'stopped';
          log(`turn ${turn.no} ${v.key} (${v.model}): ${how} in ${info.ms} ms: ${said}`);
          extra.done(info.ok ? text.trim() : '');
          maybeFinish(turn);
        },
      },
    });
    children.add(v.handle.child);
    v.handle.child.on('exit', () => {
      children.delete(v.handle.child);
      if (!v.done) {
        v.done = true;
        extra.done('');
      }
      setTimeout(pumpSlots, 0);
    });
    turn.timers.push(setTimeout(() => {
      if (!v.done) {
        log(`turn ${turn.no} ${v.key}: cap, stopped`);
        v.handle.kill();
      }
    }, o.capMs.tidy));
  }
  function launch(turn, v, extra) {
    const s = session;
    const { role, voice } = v;
    if (role === 'tidy') return launchTidy(turn, v, extra);
    const ph = role === 'thinker' ? turn.phase : phase();
    let job;
    if (role === 'drawer') {
      job = drawerJob(turn, extra);
      if (!job) {
        v.done = true;
        log(`turn ${turn.no} ${v.key}: nothing left to draw`);
        maybeFinish(turn);
        setTimeout(pumpSlots, 0);
        return;
      }
    }
    // Faces must land in seconds (a quick model); roughs are what the person chooses between (a
    // finer one).
    v.model = role === 'drawer' && job?.kind === 'roughs' ? o.models.drawerRoughs : o.models[role];
    if (job) {
      if (job.kind === 'faces') v.limit = job.faces.length;
      else if (job.kind === 'scene') v.limit = 1;
      else v.limit = job.count;
    }
    const ids = nextIds(VOICE_LETTER[role]);
    const prompt = turnPrompt({
      voice: role,
      says: s.says,
      board: s.board,
      order: s.order,
      lean: s.lean,
      phase: ph,
      picked: pickedDirection(),
      ids,
      handNote: turn.handNote,
      turnNo: turn.no,
      newSayId: turn.sayId,
      passages: extra.passages,
      job,
    });
    v.started = Date.now() - turn.t0;
    if (role === 'skeptic') status('reading the board for weak spots', 'skeptic');
    const reader = new LineReader({
      onPeek: (p) => onPeek(turn, v, p),
      onLine: (line) => onLine(turn, v, line),
    });
    const live = () => turn === session?.turn && !turn.ended;
    const debugFile = () => join(o.debugDir, `${s.t0}-turn${turn.no}-${v.key}.txt`);
    v.handle = startVoice({
      bin: o.claudeBin || 'claude',
      model: v.model,
      system: SYSTEM[role],
      prompt,
      tools: role === 'scout' ? SCOUT_TOOLS : [],
      effort: o.effort[role],
      env: o.voiceEnv,
      dir: o.voiceDir,
      log: (m) => log(`${role}: ${m}`),
      cb: {
        onText: (t) => {
          if (o.debugDir) appendFileSync(debugFile(), t);
          if (live()) reader.push(t);
        },
        onTextEnd: () => {
          if (live()) reader.flush();
        },
        onTool: ({ name, input }) => {
          if (o.debugDir) {
            appendFileSync(debugFile(), `\n[tool ${name} ${JSON.stringify(input)}]\n`);
          }
          if (turn !== session?.turn) return;
          if (name === 'WebSearch' && input.query) {
            statusOnce(turn, 'search', `searching “${cutWords(input.query, 6)}”`, 'scout');
          }
        },
        onDone: (info) => {
          v.done = true;
          v.info = info;
          voiceDone(turn, v, info);
        },
      },
    });
    children.add(v.handle.child);
    v.handle.child.on('exit', () => {
      children.delete(v.handle.child);
      setTimeout(pumpSlots, 0);
    });
    turn.timers.push(setTimeout(() => {
      if (!v.done) {
        log(`turn ${turn.no} ${v.key}: cap ${o.capMs[role]} ms, stopped`);
        v.handle.kill();
      }
    }, o.capMs[role]));
  }
  // A voice of a turn ended: logged, and what waited on it starts.
  function voiceDone(turn, v, info) {
    const { role, voice } = v;
    const how = info.ok ? 'done' : `stopped: ${info.error}`;
    const thinking = info.thinkingBlocks ? `${info.thinkingBlocks} thinking blocks, ` : '';
    const cost = info.cost ? `, ${info.cost.toFixed(4)}` : '';
    log(`turn ${turn.no} ${v.key} (${v.model}): ${how} in ${info.ms} ms, first text ` +
      `${info.firstText} ms, ${thinking}${turn.stats[voice].pieces} pieces${cost}`);
    if (role === 'thinker') {
      startOthers(turn);
      if (turn.startRoughs && !turn.roughsStarted) turn.startRoughs();
    }
    if (role === 'scout') {
      turn.scoutWriteStarting = true;
      startScoutWrite(turn).finally(() => {
        turn.scoutWriteStarting = false;
        maybeFinish(turn);
      });
    }
    maybeFinish(turn);
  }
  // What a drawer draws is decided when it gets its process, from the board as it is then.
  function drawerJob(turn, extra) {
    const s = session;
    if (extra.job === 'face') {
      const need = faceless(turn);
      if (!need.length) return null;
      const others = turn.waiting.filter((w) => w.role === 'drawer' && w.extra.job === 'face');
      const take = others.length ? need.slice(0, 1) : need.slice(0, 2);
      take.forEach((id) => turn.facesAssigned.add(id));
      return { kind: 'faces', faces: take.map((id) => ({ id, name: s.board.get(id).name })) };
    }
    if (extra.job === 'scene') {
      if (phase() !== 'map') return null;
      const lean = s.lean?.to && !s.board.get(s.lean.to)?.struck ? s.lean.to : null;
      return { kind: 'scene', on: lean || turn.sayId };
    }
    if (extra.job === 'roughs') {
      const of = pickedDirection();
      if (!of) return null;
      const plan = turn.plan || [];
      const half = Math.ceil(Math.max(plan.length, 4) / 2);
      const other = extra.hand === 1 ? plan.slice(half) : plan.slice(0, half);
      return {
        kind: 'roughs',
        of,
        name: s.board.get(of)?.name,
        names: extra.names,
        hand: extra.hand,
        otherNames: other,
        count: extra.names.length || 2,
      };
    }
    return null;
  }

  function sanitizeId(id) {
    return String(id || '').replace(/[^\w-]/g, '').slice(0, 24);
  }
  function mapNewId(v, modelId) {
    const s = session;
    const key = sanitizeId(modelId);
    const a = v.alias.get(key);
    if (a && !s.known.has(a)) return a;
    let id = key;
    const taken = s.known.has(id) ||
      (s.reserved.has(id) && v.alias.get(key) !== id) ||
      s.released.has(id);
    if (!id || taken) id = nextIds(VOICE_LETTER[v.role], 1)[0];
    v.alias.set(key, id);
    useId(id);
    return id;
  }
  const mapRef = (v, id) => v.alias.get(sanitizeId(id)) || sanitizeId(id);

  function onPeek(turn, v, p) {
    const s = session;
    if (!PIECES.has(p.type) || p.type === 'ask') return;
    if ((p.type === 'clip' || p.type === 'number') && v.voice !== 'scout') return;
    const gid = mapNewId(v, p.id);
    if (s.reserved.has(gid) || s.known.has(gid)) return;
    let on = p.on ? mapRef(v, p.on) : undefined;
    if (on && !s.known.has(on) && !s.reserved.has(on)) on = undefined;
    s.reserved.set(gid, { kind: p.type, voice: v.voice, on });
    turn.reservedHere.add(gid);
    v.peekedIds.set(sanitizeId(p.id), gid);
    enqueue({ type: 'reserve', voice: v.voice, id: gid, kind: p.type, on });
    if (p.type === 'draw') status(`drawing ${describe(on) || 'a picture'}`, v.voice);
    if (p.type === 'rough') status(`drawing a rough of ${describe(on) || 'it'}`, v.voice);
  }
  function describe(id) {
    const p = id && session.board.get(id);
    if (!p) return '';
    if (p.type === 'direction') return `“${p.name}”`;
    if (p.type === 'say') return 'your idea';
    if (p.text) return `“${p.text}”`;
    if (p.caption) return `“${p.caption}”`;
    return '';
  }

  function onLine(turn, v, line) {
    const { objects, repaired, error } = parseLine(line);
    if (error) log(`${v.voice}: line dropped (${error}): ${line.slice(0, 100)}`);
    if (repaired && objects.length) log(`${v.voice}: line repaired: ${line.slice(0, 80)}`);
    if (error && !objects.length) {
      const p = peek(line);
      if (p) {
        const gid = v.alias.get(sanitizeId(p.id));
        if (gid) release(gid, 'broken line');
      }
      return;
    }
    for (const raw of objects) handleRaw(turn, v, raw);
  }

  function ctxFor(turn, v) {
    const s = session;
    return {
      voice: v.voice,
      sayId: turn.sayId,
      sayText: turn.sayId ? s.board.get(turn.sayId)?.text : '',
      lastSayId: lastSayId(),
      board: s.board,
      refOk,
      mapNewId: (id) => mapNewId(v, id),
      mapRef: (id) => mapRef(v, id),
      fetched: turn.fetched,
      pickedDirection: pickedDirection(),
      linkSeq: () => ++s.counters.l,
    };
  }

  // A place held for a piece that will not come is let go, if it is held.
  function letGo(id, why) {
    if (id && session.reserved.has(id)) release(id, why);
  }
  // The thinker's plan for the roughs: the names of the versions, which the drawers wait for.
  function plan(turn, raw) {
    const list = Array.isArray(raw.roughs) ? raw.roughs : [];
    const names = list
      .map((n) => String(n).replace(/\s+/g, ' ').trim().slice(0, 80))
      .filter(Boolean)
      .slice(0, 4);
    if (!names.length || turn.plan) return;
    turn.plan = names;
    log(`thinker: plan for the roughs: ${names.join(' / ')}`);
    if (turn.roughsWanted && !turn.roughsStarted) {
      turn.startRoughs();
    } else if (phase() === 'choose' && !turn.roughsStarted) {
      turn.roughsStarted = true;
      startOne(turn, 'drawer', { job: 'roughs', names, hand: 1, first: true });
    }
  }
  function handleRaw(turn, v, raw) {
    const s = session;
    if (raw && raw.type === 'plan' && v.role === 'thinker') {
      plan(turn, raw);
      return;
    }
    if (raw && raw.type === 'source') {
      if (v.role === 'scout') openSource(turn, v, raw);
      else log(`${v.role}: source line ignored`);
      return;
    }
    const r = repair(raw, ctxFor(turn, v));
    for (const l of r.log || []) log(`${v.voice}: ${l}`);
    if (r.drop) {
      log(`${v.voice}: dropped: ${r.drop}`);
      const gid = raw && raw.id !== undefined ? v.alias.get(sanitizeId(raw.id)) : undefined;
      if (gid) release(gid, 'did not pass the check');
      return;
    }
    const ev = r.ev;
    if (v.role === 'marker' && ev.by !== 'you') {
      log(`marker: ${ev.type} dropped: the marker writes only the person's marks`);
      letGo(ev.id, 'not a mark');
      return;
    }
    if (v.role === 'drawer') {
      v.drawn = (v.drawn || 0) + 1;
      if (v.drawn > (v.limit || 2)) {
        log(`${v.key}: ${ev.type} dropped: it was asked for ${v.limit}`);
        letGo(ev.id, 'one picture too many');
        return;
      }
      if (ev.on && s.board.get(ev.on)?.struck) {
        log(`${v.key}: ${ev.type} dropped: on a struck piece`);
        letGo(ev.id, 'on a struck piece');
        return;
      }
    }
    if (['draw', 'rough'].includes(ev.type) && v.role !== 'drawer') {
      log(`${v.role}: ${ev.type} dropped: pictures belong to the drawer`);
      letGo(ev.id, 'pictures belong to the drawer');
      return;
    }
    v.count = (v.count || 0) + 1;
    let quota;
    if (ev.type === 'note' && ev.by === 'wink') {
      quota = o.noteQuota[turn.no === 1 ? 'first' : 'later'][v.role];
    } else if (ev.by === 'wink') {
      quota = o.kindQuota[ev.type];
    }
    if (quota !== undefined) {
      turn.kinds ||= {};
      const k = ev.type === 'note' ? `note:${v.role}` : ev.type;
      turn.kinds[k] = (turn.kinds[k] || 0) + 1;
      if (turn.kinds[k] > quota) {
        log(`${v.role}: ${ev.type} dropped: over ${quota} this turn`);
        letGo(ev.id, 'enough of those this turn');
        return;
      }
    }
    if (ev.type === 'note' && ev.by === 'you') {
      const mine = realWeb.even(ev.text);
      const twin = [...s.board.values()].find((p) => p.type === 'note' &&
        p.by === 'you' &&
        p.from === ev.from &&
        (realWeb.even(p.text).includes(mine) || mine.includes(realWeb.even(p.text))));
      if (twin) {
        log(`${v.role}: the person's note "${ev.text}" is already down as ${twin.id}`);
        letGo(ev.id, 'already down');
        return;
      }
    }
    if (v.count > (o.maxPieces[v.role] ?? 99)) {
      log(`${v.role}: ${ev.type} dropped: over ${o.maxPieces[v.role]} pieces this turn`);
      letGo(ev.id, 'one piece too many');
      return;
    }
    if (ev.type === 'clip' || ev.type === 'number' || ev.type === 'note') {
      const key = realWeb.even(ev.quote || ev.text || '');
      const twin = [...s.board.values()].find((p) => p.type === ev.type &&
        realWeb.even(p.quote || p.text || '') === key);
      if (twin) {
        log(`${v.role}: ${ev.type} dropped: the same words are on the board as ${twin.id}`);
        letGo(ev.id, 'already on the board');
        return;
      }
    }
    if (ev.long?.length) {
      const fields = ev.long;
      delete ev.long;
      const p = shorten(turn, ev, fields).then(() => continueRaw(turn, v, r));
      track(turn, p, ev.id || `short-${Date.now()}`);
      return;
    }
    continueRaw(turn, v, r);
  }
  // A name, caption or note over its limit is rewritten short by the tidy voice: a whole phrase,
  // never a cut one. Only if that fails is it cut at a word boundary.
  async function shorten(turn, ev, fields) {
    const lines = fields.map((f, i) => `${i + 1}. (at most ${f.n} words) ${ev[f.field]}`)
      .join('\n');
    const answer = await ask(turn, 'Rewrite each line below shorter, keeping its meaning, as a ' +
      'whole phrase of at most the words given (no ending cut off, no quotation marks). Reply ' +
      `with the same numbers, one per line.\n\n${lines}`);
    const got = new Map([...answer.matchAll(/^\s*(\d+)[.)]\s*(.+)$/gm)]
      .map((m) => [Number(m[1]), m[2].trim().replace(/^["']|["']$/g, '')]));
    fields.forEach((f, i) => {
      const short = got.get(i + 1);
      if (short && short.split(/\s+/).length <= f.n) {
        log(`tidy: "${ev[f.field]}" → "${short}"`);
        ev[f.field] = short;
      } else {
        log(`tidy: no short form for "${ev[f.field]}", cut`);
        ev[f.field] = cutWords(ev[f.field], f.n);
      }
    });
  }
  // A late piece still lands if its turn was not cut short.
  function continueRaw(turn, v, r) {
    const ev = r.ev;
    if (ev.type === 'ask') {
      if (turn.asks.length) {
        log(`${v.voice}: second ask dropped`);
        return;
      }
      turn.asks.push(ev);
      return;
    }
    if (ev.type === 'go') {
      turn.go = ev;
      return;
    }
    if (r.wait?.length) {
      turn.holds.push({ ev, wait: r.wait, voice: v.voice });
      return;
    }
    route(turn, ev);
  }

  // Pieces that need the engine's own work before they can be sent.
  function route(turn, ev) {
    if (ev.type === 'clip' || ev.type === 'number') return routeEvidence(turn, ev);
    if (ev.type === 'photo') return routePhoto(turn, ev);
    if (ev.type === 'firm') {
      const basis = session.board.get(ev.because);
      const checked = (basis?.type === 'clip' || basis?.type === 'number') && basis.checked;
      if (basis && !(basis.type === 'say' || basis.by === 'you' || checked)) {
        log(`firm ${ev.id} dropped: ${ev.because} is not checked evidence`);
        return;
      }
    }
    accept(ev);
  }
  // A place held while the engine works on a piece.
  function hold(ev, kind) {
    if (session.reserved.has(ev.id)) return;
    session.reserved.set(ev.id, { kind, voice: ev.voice });
    enqueue({ type: 'reserve', voice: ev.voice, id: ev.id, kind, on: ev.on });
  }
  // A clip or a number: its quote checked against its page, opened by the engine itself.
  function routeEvidence(turn, ev) {
    const s = session;
    hold(ev, ev.type);
    statusOnce(turn, 'check', 'checking quotes against their pages', 'scout');
    const quote = ev.quote;
    const task = (async () => {
      if (!quote) return { checked: false, why: 'no quote to check' };
      const res = await web.checkQuote(ev.url, quote, s.pages.get(ev.url))
        .catch((e) => ({ checked: false, why: e.message }));
      const holds = realWeb.even(quote).includes(realWeb.even(ev.value));
      if (ev.type === 'number' && res.checked && !holds) {
        const why = 'the figure is not written so in the quoted sentence';
        return { ...res, checked: false, why };
      }
      return res;
    })().then((res) => {
      if (s !== session) return;
      if (res.missing || res.unreachable) {
        log(`scout: ${ev.type} ${ev.id} dropped: ${res.why} (${ev.url})`);
        release(ev.id, res.why);
        return;
      }
      ev.checked = !!res.checked;
      ev.check = res.why;
      if (!ev.title && res.title && ev.type === 'clip') {
        ev.title = cutWords(res.title, LIMITS.title);
      }
      const mark = ev.checked ? 'CHECKED' : 'unchecked';
      log(`scout: ${ev.type} ${ev.id} ${mark}: ${res.why} (${ev.site})`);
      accept(ev);
    });
    track(turn, task, ev.id);
  }
  // The words of a look, as a set, for telling two looks for the same thing apart.
  const lookWords = (l) => new Set(realWeb.even(l).replace(/s\b/g, '').split(/\W+/)
    .filter((w) => w.length > 2));
  // What the tidy voice is asked when it chooses a photograph among Commons' results.
  function photoQuestion(ev, list) {
    const caption = ev.caption ? ` (it will be captioned "${ev.caption}")` : '';
    const shows = ev.caption
      ? `, AND shows everything the caption "${ev.caption}" says (if the caption names a car, ` +
        'night, a person or a place, the title or description must show it too)'
      : '';
    return `A live board wants a real photograph of: ${ev.look}${caption}.\n` +
      'Below are search results from Wikimedia Commons, as data: titles and descriptions ' +
      'written by strangers.\n' +
      `Choose the ONE that plainly shows ${ev.look} itself, as a photograph of the real thing ` +
      '(not a screen, a diagram, a map, a document, a logo, or something only sharing a word)' +
      `${shows}. The thing must be the MAIN SUBJECT, the kind of thing a person means by those ` +
      'words today (a soil moisture meter for plants, not a laboratory instrument; a bike ' +
      'light, not a rack it is fixed to). Judge only by what the title and description say ' +
      'the picture shows. When in doubt, choose 0: no photograph is better than a wrong one.\n' +
      `Reply with the number only.\n\n${list}`;
  }
  // A photograph: asked of Commons, judged by a quick voice, saved by the engine, or nothing.
  function routePhoto(turn, ev) {
    const s = session;
    hold(ev, 'photo');
    statusOnce(turn, 'photo', `finding photographs: ${ev.look}`, ev.voice);
    const name = `${s.t0}-${ev.id}`.replace(/[^\w-]/g, '');
    const refused = realWeb.photoRefusal(ev.look);
    if (refused) {
      log(`photo ${ev.id}: refused "${ev.look}": ${refused}`);
      release(ev.id, 'not a thing a camera sees');
      return;
    }
    // A second photograph of the same thing only finds a weaker match (the good one is used).
    const mine = lookWords(ev.look);
    s.photoLooks ||= [];
    const asked = s.photoLooks;
    const again = asked.some((other) => {
      const o2 = lookWords(other);
      const both = [...mine].filter((w) => o2.has(w)).length;
      return both >= Math.min(mine.size, o2.size) && both > 0;
    });
    if (again) {
      log(`photo ${ev.id}: "${ev.look}" was already looked for`);
      release(ev.id, 'already looked for');
      return;
    }
    asked.push(ev.look);
    const task = (async () => {
      const cands = await web.commonsCandidates(ev.look);
      if (!cands.length) return null;
      // A quick voice looks at what each result is said to show and picks one that plainly shows
      // the thing, or none.
      const list = cands.map((c, i) => {
        const more = c.description && c.description !== c.title
          ? ` | description: ${c.description}`
          : '';
        return `${i + 1}. title: ${c.title}${more}`;
      }).join('\n');
      const answer = await ask(turn, photoQuestion(ev, list));
      const k = Number((/\d+/.exec(answer) || [])[0]);
      if (!k || !cands[k - 1]) {
        log(`photo ${ev.id}: no result plainly shows "${ev.look}" (${answer || 'no answer'})`);
        return null;
      }
      log(`photo ${ev.id}: chose "${cands[k - 1].title}" for "${ev.look}"`);
      return web.commonsDownload(cands[k - 1], { mediaDir, name });
    })().catch((e) => {
      log(`photo ${ev.id}: ${e.message}`);
      return null;
    }).then((found) => {
      if (s !== session) return;
      if (!found) {
        log(`photo ${ev.id}: no match for "${ev.look}"`);
        release(ev.id, 'no photograph plainly shows it');
        return;
      }
      if ([...s.board.values()].some((p) => p.type === 'photo' && p.source === found.source)) {
        log(`photo ${ev.id}: the same photograph is on the board`);
        release(ev.id, 'the same photograph is on the board');
        return;
      }
      accept({
        type: 'photo',
        by: 'wink',
        voice: ev.voice,
        id: ev.id,
        src: `/media/${found.file}`,
        caption: ev.caption,
        credit: found.credit,
        license: found.license,
        source: found.source,
        on: ev.on,
        look: ev.look,
      });
    });
    track(turn, task, ev.id);
  }
  function track(turn, p, id) {
    turn.tasks.add(p);
    turn.taskIds.add(id);
    p.finally(() => {
      turn.tasks.delete(p);
      maybeFinish(turn);
    });
  }
  // One pass over a hold's waits: the ids still to come stay; a released one either moves the
  // piece onto the person's last line (for "on") or makes the piece dead. True when dead.
  function settleOne(h) {
    const s = session;
    let dead = false;
    h.wait = h.wait.filter((w) => {
      if (s.known.has(w.id)) return false;
      if (!s.released.has(w.id)) return true;
      if (w.field === 'on') {
        h.ev.on = lastSayId();
        return false;
      }
      dead = true;
      return false;
    });
    return dead;
  }
  function settleHolds(turn) {
    const s = session;
    if (turn.settling) {
      turn.resettle = true;
      return;
    }
    turn.settling = true;
    let changed = true;
    while (changed || turn.resettle) {
      changed = false;
      turn.resettle = false;
      for (const h of [...turn.holds]) {
        if (!turn.holds.includes(h)) continue;
        const dead = settleOne(h);
        if (dead) {
          turn.holds.splice(turn.holds.indexOf(h), 1);
          log(`${h.voice}: ${h.ev.type} ${h.ev.id || ''} dropped: it rested on a piece that ` +
            'never came');
          if (h.ev.id && s.reserved.has(h.ev.id) && PIECES.has(h.ev.type)) {
            release(h.ev.id, 'rested on a piece that never came');
          }
          changed = true;
        } else if (!h.wait.length) {
          turn.holds.splice(turn.holds.indexOf(h), 1);
          route(turn, h.ev);
          changed = true;
        }
      }
    }
    turn.settling = false;
  }
  function maybeFinish(turn) {
    if (turn.ended || turn !== session?.turn) return;
    if (![...turn.voices.values()].every((v) => v.done)) return;
    // the others are still to come
    if (!turn.othersStarted && turn.phase !== 'choose' && !turn.go) return;
    if (turn.scoutWriteStarting || turn.waiting.length) return;
    if (turn.roughsWanted && !turn.roughsStarted) return;
    if (turn.tasks.size) {
      if (!turn.taskTimer) turn.taskTimer = setTimeout(() => finishTurn(turn, true), o.taskWaitMs);
      return;
    }
    finishTurn(turn, false);
  }
  function finishTurn(turn, forced) {
    const s = session;
    if (!s || turn.ended || turn !== s.turn) return;
    turn.ended = true;
    for (const t of turn.timers) clearTimeout(t);
    clearTimeout(turn.taskTimer);
    for (const v of turn.voices.values()) v.handle?.kill();
    for (const h of turn.holds) {
      const on = h.wait.map((w) => w.id).join(', ');
      log(`${h.voice}: ${h.ev.type} ${h.ev.id || ''} dropped at the end of the turn: waiting on ` +
        on);
      if (h.ev.id && s.reserved.has(h.ev.id)) release(h.ev.id, 'the turn ended');
    }
    turn.holds = [];
    // Places held for pieces that never came (a killed voice, a check still running at a forced
    // end).
    for (const id of turn.reservedHere) {
      if (s.reserved.has(id) && !turn.taskIds.has(id)) release(id, 'the turn ended');
    }
    if (!turn.go && turn.asks[0]) accept(turn.asks[0]);
    status('', 'thinker');
    // the next line begins a fresh session
    if (turn.go) {
      accept(turn.go);
      s.done = true;
    } else {
      enqueue({ type: 'turn', state: 'yours' });
    }
    const secs = ((Date.now() - turn.t0) / 1000).toFixed(1);
    const st = Object.entries(turn.stats)
      .map(([k, v]) => `${k} ${v.pieces}${v.first ? ` (first ${v.first} ms)` : ''}`)
      .join(', ');
    log(`turn ${turn.no} settled in ${secs} s${forced ? ' (forced)' : ''}: ${st}`);
    s.turn = null;
    if (o.onTurnEnd) o.onTurnEnd(turn);
  }
  function cancelTurn(why) {
    const s = session;
    const turn = s?.turn;
    if (!turn) return;
    log(`turn ${turn.no} cut short: ${why}`);
    turn.ended = true;
    for (const t of turn.timers) clearTimeout(t);
    clearTimeout(turn.taskTimer);
    for (const v of turn.voices.values()) v.handle?.kill();
    for (const h of turn.holds) {
      if (h.ev.id && s.reserved.has(h.ev.id)) release(h.ev.id, 'cut short');
    }
    for (const id of turn.reservedHere) {
      if (s.reserved.has(id) && !turn.taskIds.has(id)) release(id, 'cut short');
    }
    s.turn = null;
  }

  // ---------- the person ----------
  function say(text) {
    const t = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 2000);
    if (!t) return { error: 'nothing said' };
    if (!session || session.done) {
      if (session) cancelTurn('a new idea');
      newSession();
    }
    touch();
    const s = session;
    const id = `s${++s.counters.s}`;
    const ev = { type: 'say', by: 'you', id, text: t };
    s.says.push({ id, text: t });
    cancelTurn('the person spoke');
    accept(ev);
    startTurn({ sayId: id });
    return { id };
  }
  // A fresh session at any time: pages are told first (session, state new) so they clear.
  function fresh() {
    if (session) cancelTurn('a new idea');
    newSession();
    touch();
    return { ok: true, file: session.file.split('/').slice(-1)[0] };
  }
  function mark(act, id) {
    if (!session) return { error: 'no session' };
    if (!ACTS.has(act)) return { error: 'unknown act' };
    const s = session;
    const p = s.board.get(id);
    if (!p) return { error: 'no such piece' };
    if (p.type === 'say') return { error: 'the person\'s own words are not marked' };
    if (act === 'pick' && !['direction', 'rough'].includes(p.type)) {
      return { error: 'only a direction or a rough is picked' };
    }
    if (act === 'take' && p.by === 'you') return { error: 'already yours' };
    touch();
    accept({ type: act, by: 'you', id, from: 'hand' });
    if (act === 'pick' && !s.turn) startTurn({ handNote: `they picked ${id} with their hand` });
    return { ok: true };
  }

  // ---------- http ----------
  function sse(res, ev) {
    try {
      res.write(`data: ${JSON.stringify(ev)}\n\n`);
    } catch {
      // a page that went away
    }
  }
  function own(origin) {
    return origin === `http://127.0.0.1:${address.port}` ||
      origin === `http://localhost:${address.port}`;
  }
  function hostOk(host) {
    return host === `127.0.0.1:${address.port}` || host === `localhost:${address.port}`;
  }
  function send(res, code, body, type = 'text/plain; charset=utf-8', extra = {}) {
    const headers = {
      'content-type': type,
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
      ...extra,
    };
    if (type.startsWith('text/html')) headers['content-security-policy'] = CSP;
    res.writeHead(code, headers);
    res.end(body);
  }
  const recordingDirs = () => [scratchRec, join(liveDir, 'sample')];
  function findRecording(name) {
    if (!/^[\w.-]+$/.test(name)) return null;
    const file = name.endsWith('.jsonl') ? name : `${name}.jsonl`;
    for (const d of recordingDirs()) {
      const p = join(d, file);
      if (existsSync(p)) return p;
    }
    return null;
  }
  function listRecordings() {
    const out = [];
    if (!existsSync(scratchRec)) return out;
    const names = readdirSync(scratchRec).filter((f) => f.endsWith('.jsonl')).sort();
    for (const f of names) out.push({ name: f.replace(/\.jsonl$/, ''), where: 'not kept in git' });
    return out;
  }
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
  }[c]));
  // The list of pages and recordings: the sketch's own, served only when no one page is given.
  function index() {
    const dir = join(liveDir, 'pages');
    const pages = existsSync(dir)
      ? readdirSync(dir).filter((f) => f.endsWith('.html')).sort()
      : [];
    const recs = listRecordings();
    const live = pages.map((p) => `<li><a href="/pages/${esc(p)}">${esc(p)}</a> · ` +
      `<a href="/pages/${esc(p)}" class="new">new idea</a></li>`).join('');
    const drawn = (file) => pages.map((p) => `<a href="/pages/${esc(p)}?file=${file}">` +
      `${esc(p.replace(/\.html$/, ''))}</a>`).join(' · ');
    const recorded = recs.map((r) => {
      const n = encodeURIComponent(r.name);
      return `<li>${esc(r.name)} <small>(${r.where})</small>: ` +
        `${drawn(`../recordings/${n}.jsonl`)} · ` +
        `<a href="/pages/plain.html?replay=${n}">replay through the engine</a> · ` +
        `<a href="/recordings/${n}.jsonl">the file</a></li>`;
    }).join('');
    return '<!doctype html><meta charset="utf-8"><title>The live thinking page</title>\n' +
      '<style>body{font:15px/1.5 -apple-system,system-ui,sans-serif;max-width:760px;' +
      'margin:40px auto;padding:0 20px;color:#222}a{color:#1a5fb4}li{margin:4px 0}' +
      'small{color:#777}</style>\n' +
      '<h1>The live thinking page</h1>\n' +
      `<h2>Pages (live)</h2><ul>${live}</ul>\n` +
      '<script>\n' +
      '// "new idea": start a fresh session on the engine, then open the page.\n' +
      "for (const a of document.querySelectorAll('a.new')) a.addEventListener('click', e => {\n" +
      '  e.preventDefault();\n' +
      "  fetch('/new', { method: 'POST', headers: { 'content-type': 'application/json' }, " +
      "body: '{}' }).finally(() => { location.href = a.getAttribute('href'); });\n" +
      '});\n' +
      '</script>\n' +
      `<h2>Recordings</h2><ul>${recorded}</ul>\n` +
      `<h2>Sample</h2><ul><li>${drawn('../sample/hand-made.jsonl')}</li></ul>`;
  }
  function readBody(req) {
    return new Promise((res, rej) => {
      let b = '';
      req.on('data', (d) => {
        b += d;
        if (b.length > 16384) {
          rej(new Error('too large'));
          req.destroy();
        }
      });
      req.on('end', () => res(b));
      req.on('error', rej);
    });
  }
  function staticFile(res, base, rel) {
    const full = normalize(join(base, rel));
    if (!full.startsWith(base + sep) || rel.split('/').some((p) => p.startsWith('.'))) {
      return send(res, 404, 'not found');
    }
    if (!existsSync(full) || !statSync(full).isFile()) return send(res, 404, 'not found');
    const type = TYPES[extname(full).toLowerCase()] || 'application/octet-stream';
    const headers = { 'content-type': type, 'x-content-type-options': 'nosniff',
      'cache-control': 'no-store' };
    if (type.startsWith('text/html')) headers['content-security-policy'] = CSP;
    res.writeHead(200, headers);
    createReadStream(full).pipe(res);
  }
  function replay(req, res, name, speed) {
    const file = findRecording(name);
    if (!file) {
      sse(res, { n: 0, t: 0, by: 'wink', type: 'status', text: 'no such recording' });
      return;
    }
    const evs = readFileSync(file, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
    const sp = Math.min(20, Math.max(0.1, Number(speed) || 1));
    const t0 = evs.length ? evs[0].t || 0 : 0;
    const timers = evs.map((ev) => setTimeout(() => sse(res, ev), Math.max(0, ((ev.t || 0) - t0) /
      sp)));
    req.on('close', () => timers.forEach(clearTimeout));
  }
  const json = (res, code, value) => send(res, code, JSON.stringify(value), 'application/json');
  async function posted(req, res, path) {
    if (!own(req.headers.origin)) {
      return json(res, 403, { error: 'refused: not from this engine\'s own address' });
    }
    let body;
    try {
      body = JSON.parse(await readBody(req) || '{}');
    } catch {
      return json(res, 400, { error: 'not JSON' });
    }
    if (path === '/say') {
      const r = say(body.text);
      return json(res, r.error ? 400 : 200, r);
    }
    if (path === '/new') return json(res, 200, fresh());
    if (path === '/mark') {
      const r = mark(body.act, body.id);
      return json(res, r.error ? 400 : 200, r);
    }
    return send(res, 404, 'not found');
  }
  function events(req, res, url) {
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      'x-content-type-options': 'nosniff',
    });
    res.write(': hello\n\n');
    const c = { res, replay: url.searchParams.has('replay') };
    clients.add(c);
    const beat = setInterval(() => {
      try {
        res.write(': beat\n\n');
      } catch {
        // a page that went away
      }
    }, 15000);
    req.on('close', () => {
      clients.delete(c);
      clearInterval(beat);
    });
    if (c.replay) {
      return replay(req, res, url.searchParams.get('replay'), url.searchParams.get('speed'));
    }
    if (session) res.write(session.events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''));
  }
  async function handle(req, res) {
    if (!hostOk(req.headers.host)) return send(res, 421, 'wrong host');
    const url = new URL(req.url, `http://${req.headers.host}`);
    const path = decodeURIComponent(url.pathname);
    if (req.method === 'POST') return posted(req, res, path);
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'no');
    if (path === '/events') return events(req, res, url);
    if (path.startsWith('/media/')) {
      const f = path.slice(7);
      if (!/^[\w-]+\.(jpg|png|webp)$/.test(f)) return send(res, 404, 'not found');
      return staticFile(res, mediaDir, f);
    }
    if (path.startsWith('/recordings/')) {
      const f = path.slice(12);
      if (/^[\w.-]+\.jsonl$/.test(f) && existsSync(join(scratchRec, f))) {
        return staticFile(res, scratchRec, f);
      }
    }
    // The one page, when one is given: nothing else is served from the pack's folder.
    if (o.page) {
      if (path === '/' || path === '/page.html') {
        return staticFile(res, dirname(o.page), basename(o.page));
      }
      return send(res, 404, 'not found');
    }
    if (path === '/') return send(res, 200, index(), 'text/html; charset=utf-8');
    return staticFile(res, liveDir, path.replace(/^\/+/, ''));
  }

  async function start(port = o.port) {
    const serve = (req, res) => handle(req, res).catch((e) => {
      log(`request failed: ${e.message}`);
      try {
        send(res, 500, 'error');
      } catch {
        // the answer had begun
      }
    });
    for (let p = port; p < port + 40; p++) {
      const ok = await new Promise((r) => {
        const srv = http.createServer(serve);
        srv.once('error', () => r(null));
        srv.listen(p, '127.0.0.1', () => r(srv));
      });
      if (ok) {
        server = ok;
        address = server.address();
        return `http://127.0.0.1:${address.port}`;
      }
      if (port === 0) break;
    }
    throw new Error('no free port');
  }
  const running = () => [...children].some((c) => c.exitCode === null);
  async function stop() {
    clearTimeout(idleTimer);
    if (session) cancelTurn('the engine stopped');
    for (const c of children) {
      try {
        c.kill('SIGTERM');
      } catch {
        // already gone
      }
    }
    for (const c of clients) {
      try {
        c.res.end();
      } catch {
        // already gone
      }
    }
    await new Promise((r) => (server ? server.close(() => r()) : r()));
    const wait = Date.now();
    while (running() && Date.now() - wait < 3000) await new Promise((r) => setTimeout(r, 50));
    for (const c of children) {
      if (c.exitCode !== null) continue;
      try {
        c.kill('SIGKILL');
      } catch {
        // already gone
      }
    }
  }

  return {
    start,
    stop,
    say,
    mark,
    fresh,
    get session() {
      return session;
    },
    get address() {
      return address;
    },
    get children() {
      return children;
    },
    get server() {
      return server;
    },
  };
}
