// What each voice is told. One shared core (how the board works, how to write, how to be honest),
// one part per voice, and each turn a fresh message with the person's exact words so far and the
// board so far as a compact list. The prose lives in prompts.txt beside this file, one part per
// "=== NAME" line, {NAME} standing for another part; this file reads it once and puts each turn's
// message together.
import { readFileSync } from 'node:fs';

const TEXT = readFileSync(new URL('./prompts.txt', import.meta.url), 'utf8');

// The parts of prompts.txt by name: each part's text runs from the line after its "=== NAME" line
// to the line before the next, its last line ending there.
function parts(text) {
  const out = {};
  const pieces = text.split(/^=== ([\w.]+)\n/m);
  for (let i = 1; i < pieces.length; i += 2) out[pieces[i]] = pieces[i + 1].replace(/\n$/, '');
  return out;
}
const PARTS = parts(TEXT);
// A part with every {NAME} in it filled by the part of that name.
const filled = (name) => PARTS[name].replace(/\{([A-Z_]+)\}/g, (m, k) => (
  Object.hasOwn(PARTS, k) ? filled(k) : m
));

export const SYSTEM = {
  thinker: filled('SYSTEM.thinker'),
  // A quick, tool-less voice for two small jobs: choosing a photograph, and rewriting a name short.
  tidy: filled('SYSTEM.tidy'),
  // Later turns: a quick voice that writes only the person's marks, so they land within a second
  // or so while the thinker works (it may think silently for several seconds before its first
  // line).
  marker: filled('SYSTEM.marker'),
  drawer: filled('SYSTEM.drawer'),
  skeptic: filled('SYSTEM.skeptic'),
  // The scout works in two halves. The first finds pages; the engine opens them itself;
  // the second quotes from the words the engine opened.
  scout: filled('SYSTEM.scout'),
  scoutWrite: filled('SYSTEM.scoutWrite'),
};

// The marks a piece carries on the board, in words.
function marksOf(p) {
  return [
    p.struck && `STRUCK${p.struckWhy ? ` (${p.struckWhy})` : ''}`,
    p.doubted && `DOUBTED${p.doubtWhy ? ` (${p.doubtWhy})` : ''}`,
    p.firm && 'FIRM',
    p.picked && 'PICKED BY PERSON',
    p.taken && 'TAKEN BY PERSON',
  ].filter(Boolean).join(', ');
}

// One piece's line, or undefined for a piece the model is not told of.
function boardLine(id, p, tail) {
  const checked = p.checked ? 'CHECKED' : 'unchecked';
  switch (p.type) {
    case 'say':
      return `${id} PERSON SAID "${p.text}"`;
    case 'direction':
      return `${id} direction "${p.name}"${tail}`;
    case 'note':
      return `${id} note ${p.kind} "${p.text}"${tail}`;
    case 'draw':
      return `${id} drawing "${p.caption}"${tail}`;
    case 'rough':
      return `${id} rough "${p.name}"${tail}`;
    case 'photo':
      return `${id} photo "${p.caption}" (${p.credit})${tail}`;
    case 'clip':
      return `${id} clip ${p.site} "${p.quote}" ${checked}${tail}`;
    case 'number':
      return `${id} number ${p.value} = ${p.what} (${p.site}) ${checked}${tail}`;
    case 'chart':
      return `${id} chart "${p.title}" basis ${p.basis}${tail}`;
    case 'link':
      return `${id} link ${p.from} ${p.kind} ${p.to}${p.label ? ` "${p.label}"` : ''}`;
    case 'ask':
      return `${id} Wink asked "${p.text}"`;
    default:
      return undefined;
  }
}

/** A compact line per piece on the board, for the model to read. Pictures are named, not shown. */
export function boardLines(board, order) {
  const lines = [];
  for (const id of order) {
    const p = board.get(id);
    if (!p) continue;
    const who = p.by === 'you' ? 'PERSON' : p.voice || 'wink';
    const marks = marksOf(p);
    const tail = `${p.on ? ` on ${p.on}` : ''}${p.of ? ` of ${p.of}` : ''}` +
      `${p.stance ? ` ${p.stance}` : ''} [${who}]${marks ? ` ${marks}` : ''}`;
    const line = boardLine(id, p, tail);
    if (line !== undefined) lines.push(line);
  }
  return lines;
}

// The thinker's task in each phase.
function thinkerTask({ phase, newest, marker, newSayId, picked, roughs }) {
  if (phase === 'open') {
    return 'This is the first turn. Open fast and open wide:\n' +
      '1. Your FIRST THREE LINES: three directions that are REAL RIVALS, different bets about ' +
      'what would make this work in the person\'s life, not features of one plan. Each named so ' +
      'it can be pictured. (The drawer starts drawing each one the moment it lands.)\n' +
      '2. Then two or three photo requests: the thing the idea is about, the place it would ' +
      'live, a rival already in use. Each on the person\'s line or a note, not on a direction.\n' +
      '3. For each direction, ONE note of 2-5 words: for it ("stance":"for"), or a guess (kind ' +
      '"guess") where you are guessing. No other notes.\n' +
      '4. A link or two where pieces bear on each other.\n' +
      '5. A lean, with why. At most one ask, last.\n' +
      'About 10 lines. No drawings (the drawer does them). Leave the case against to the ' +
      'skeptic and the evidence to the scout.';
  }
  if (phase === 'map') {
    const first = marker
      ? 'Another voice is writing their marks (strikes, their notes, a pick, go) at this ' +
        'moment: write NO mark with "by":"you".'
      : 'Their marks first (see THE PERSON\'S MARKS), if their line makes any.';
    return `${newest} Answer what they did:\n` +
      `1. ${first}\n` +
      '2. IF THEIR LINE PICKS ONE DIRECTION ("let\'s do the X one", "that one", "it has to be ' +
      `X"): ${marker ? 'the pick is written for them;' : 'after the pick,'} write the plan ` +
      'line for its roughs (see PLAN FOR ROUGHS) at once, then one ask: which one. Nothing ' +
      'else. Otherwise:\n' +
      '3. Move the board toward what they said: a new direction only if their line opened one ' +
      '(named so it can be pictured); a photo request of what they now describe; at most two ' +
      'notes of 2-5 words. (What they rejected in their own words is THEIR strike' +
      `${marker ? ', written by the other voice' : ', "by":"you", in step 1'}; as Wink, strike ` +
      'only pieces their line proves wrong without naming them.)\n' +
      '4. A lean: change sides if they did, and say why in few words. At most one ask.\n' +
      'About 4 to 7 lines. The drawer draws the idea as they now describe it.';
  }
  if (phase === 'roughs') {
    const own = newSayId && !marker
      ? 'Write their pick as their mark first (and any other marks their line makes). '
      : '';
    const other = marker ? 'Their marks are written by another voice; write none. ' : '';
    return `${newest} The person ${newSayId ? 'is picking' : 'picked'} a direction` +
      `${picked ? ` (${picked})` : ''}. ${own}${other}Then, at once, the plan line for its ` +
      'roughs (see PLAN FOR ROUGHS); then one ask: which one. Nothing else.';
  }
  if (phase === 'choose') {
    const theirs = marker
      ? '- Their pick and their go are written by another voice: write no mark with ' +
        '"by":"you".\n'
      : '';
    const go = marker
      ? 'one "try" note if no rough has one yet; otherwise write nothing.'
      : 'go as your last line. If no rough has a "try" note yet, one "try" note before it.';
    return `${newest} The roughs on the board: ${roughs.join(', ')}. Read their line and do ` +
      'only what it asks:\n' +
      `${theirs}- They choose a rough: ${marker ? '' : 'their pick of it, then '}one note of ` +
      'kind "try" on it: the smallest first step, at most 7 words.\n' +
      `- They say go (or build it / do it): ${go} Do not pick again what is already PICKED.\n` +
      '- They ask for a change: a plan line with ONE name (the changed version), then one ask.\n' +
      'Nothing else.';
  }
  return undefined;
}

// The drawer's task for its job.
function drawerTask({ job, newest }) {
  if (job?.kind === 'faces') {
    const which = job.faces.length > 1 ? 'each of these directions' : 'this direction';
    return `Draw the FACE of ${which}: a small scene that shows that way of doing it, with a ` +
      'person, a place, or the thing in use, in real colour. One draw each, "on" its id, ' +
      'caption 2-5 words, viewBox "0 0 240 160":\n' +
      job.faces.map(f => `- ${f.id}: "${f.name}"`).join('\n');
  }
  if (job?.kind === 'scene') {
    return `${newest} Draw ONE picture of the idea as the person now describes it, in their ` +
      `life (the place, the moment, the thing in use), "on" ${job.on}, caption 2-5 words, ` +
      'viewBox "0 0 240 160".';
  }
  if (job?.kind === 'roughs') {
    let list;
    if (job.names.length) {
      list = job.names.map(n => `- "${n}"`).join('\n');
    } else {
      let differ = '';
      if (job.otherNames?.length) {
        differ = `, and differ from these, which another hand draws: ${job.otherNames.join(', ')}`;
      } else if (job.hand === 2) {
        differ = ', and not on a phone screen if the direction allows it (another hand draws ' +
          'screen versions)';
      }
      list = `- two versions that differ in idea (a different form or bet each)${differ}`;
    }
    return `The person picked ${job.of} ("${job.name}"). Draw ` +
      `${job.names.length ? job.names.length : 2} roughs of it, "of" ${job.of}, each viewBox ` +
      '"0 0 180 240" (the same frame for every rough):\n' +
      `${list}\n` +
      'Use the names given as the rough\'s "name"; if one is over 4 words, name it again in 2 ' +
      'to 4 words, a whole phrase.';
  }
  return undefined;
}

// The scout's two halves: the first's task, and the second's passages.
function scoutTask({ phase, newest, picked }) {
  if (phase === 'roughs' || phase === 'choose') {
    return `The person picked a direction${picked ? ` (${picked})` : ''}. Photo request first: ` +
      'the real object or place it would live in. Then search for how people really respond ' +
      'to this kind of thing, and name 2 or 3 sources that could decide between versions of it.';
  }
  if (phase === 'open') {
    return 'First turn. Photo request first, then search at once. Sources that bear on the ' +
      'directions on the board: is the problem real and common, does each direction work in ' +
      'practice, what does it cost.';
  }
  return `${newest} Sources for what the person just raised, or against the direction now ` +
    'leading. A photo request first only if the board has no photo of the thing they now ' +
    'describe; then search at once.';
}
function passagesTask(passages) {
  const pages = (passages || []).map(p => (
    `<page url="${p.url}" site="${p.site}" on="${p.on || ''}" looked-for="${p.look || ''}">\n` +
    `${p.blocks.map(b => `- ${b}`).join('\n')}\n</page>`
  ));
  return `Here are passages the engine opened just now. Write the pieces.\n\n${pages.join('\n\n')}`;
}

// The task a voice gets this turn.
function taskFor(voice, t) {
  if (voice === 'thinker') return thinkerTask(t);
  if (voice === 'drawer') return drawerTask(t);
  if (voice === 'marker') return `${t.newest} Write the marks their line makes, now.`;
  if (voice === 'skeptic') {
    if (t.phase === 'roughs' || t.phase === 'choose') {
      return `The person picked a direction${t.picked ? ` (${t.picked})` : ''} and the thinker ` +
        'is drawing roughs of it. Your part: one risk ("stance":"against") on the picked ' +
        'direction: the concrete way it fails in a real week; and a link that cuts, or a doubt. ' +
        '1 to 3 lines.';
    }
    return `${t.newest} Make the case against, as above. Read the newest line and the board: ` +
      'if the person overruled something, do not argue them back into it; find what is now ' +
      'weakest.';
  }
  if (voice === 'scout') return scoutTask(t);
  if (voice === 'scoutWrite') return passagesTask(t.passages);
  return undefined;
}

/** The message a voice gets for one turn. */
export function turnPrompt({
  voice, says, board, order, lean, phase, picked, ids, handNote, turnNo, newSayId, passages,
  marker, job,
}) {
  const words = says.map(s => `${s.id}: "${s.text}"`).join('\n');
  const lines = boardLines(board, order);
  const directions = order.filter(id => board.get(id)?.type === 'direction' &&
    !board.get(id).struck);
  const roughs = order.filter(id => board.get(id)?.type === 'rough');
  const newest = newSayId
    ? `The person's newest line is ${newSayId}.`
    : `The person did not type this turn; ${handNote || 'they used their hand on the board'}.`;
  const task = taskFor(voice, {
    phase, newest, marker, newSayId, picked, roughs, job, passages,
  });
  const leans = lean ? `\nThe board leans to ${lean.to}${lean.why ? ` ("${lean.why}")` : ''}.` : '';
  const standing = directions.length ? `\nDirections standing: ${directions.join(', ')}.` : '';

  return 'THE PERSON\'S WORDS SO FAR, exactly:\n' +
    `${words || '(none yet)'}\n\n` +
    `THE BOARD SO FAR (${lines.length} pieces; newest last):\n` +
    `${lines.join('\n') || '(empty)'}\n` +
    `${leans}${standing}\n\n` +
    `YOUR NEW IDS: ${ids.join(', ')} (in order; links too).\n\n` +
    `THIS TURN (turn ${turnNo}): ${task}\n\n` +
    'Write the JSON lines now, first line at once.';
}
