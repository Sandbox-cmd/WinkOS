// The protocol's vocabulary and the repair step: every line from the model passes through
// here before anything is drawn. Text is cut to the protocol's limits at a word boundary;
// references are resolved; the honest marks are enforced.
import { cleanSvg } from './svg.mjs';
import { even } from './web.mjs';

export const PIECES = new Set([
  'direction', 'note', 'clip', 'number', 'chart', 'draw', 'rough', 'photo', 'ask',
]);
export const MODEL_TYPES = new Set([
  ...PIECES, 'link', 'strike', 'firm', 'doubt', 'lean', 'pick', 'take', 'go', 'status',
]);
export const NOTE_KINDS = new Set(['angle', 'question', 'risk', 'guess', 'fact', 'try']);
const KIND_ALIASES = {
  idea: 'angle', thought: 'angle', point: 'angle', worry: 'risk', concern: 'risk',
  danger: 'risk', ask: 'question', q: 'question', hunch: 'guess', assumption: 'guess',
  experiment: 'try', test: 'try', step: 'try',
};
export const LINK_KINDS = new Set(['supports', 'cuts', 'leads']);

export const LIMITS = {
  status: 8, directionName: 5, noteText: 7, linkLabel: 3, quote: 25, numberWhat: 8, askText: 10,
  roughName: 4, caption: 8, why: 6, title: 12, chartTitle: 8, unit: 3, barLabel: 3,
};

/** Cut to n words at a word boundary; trailing commas and dashes go with the cut. */
export function cutWords(text, n) {
  if (text === undefined || text === null) return text;
  const s = String(text).replace(/\s+/g, ' ').trim();
  const words = s.split(' ');
  if (words.length <= n) return s;
  // Cut, then prefer a clause boundary near the end ("…early, and give me" → "…early"),
  // then let go of a dangling small word so the cut does not end mid-phrase.
  const cut = words.slice(0, n);
  for (let i = cut.length - 1; i >= 2; i--) {
    const joins = /^(and|but|or|so|then|because|while|which)$/i.test(cut[i]);
    if (/[,;:—]$/.test(cut[i - 1]) || joins) {
      return cut.slice(0, i).join(' ').replace(/[,;:\-–—]+$/, '');
    }
  }
  const small = (w) => DANGLING.has(w.toLowerCase().replace(/[^a-z']/g, ''));
  while (cut.length > 1 && small(cut[cut.length - 1])) cut.pop();
  return cut.join(' ').replace(/[,;:\-–—]+$/, '');
}
const DANGLING = new Set([
  'a', 'an', 'the', 'of', 'to', 'and', 'or', 'but', 'with', 'for', 'in', 'on', 'at', 'by', 'from',
  'your', 'my', 'their', 'its', 'is', 'are', 'that', 'this', 'than', 'as', 'does', 'do', 'it',
  'if', 'when', 'so', 'every', 'each', 'not', 'no', 'until', 'about', 'into', 'over', 'after',
  'before', 'then', 'just', 'only', 'more', 'less', 'very', 'all', 'any', 'some', 'who', 'what',
  'which', 'how', 'why', 'be', 'was', 'were', 'has', 'have', 'can', 'will', 'would', 'should',
  'could', 'may', 'might', 'must',
]);

const str = (v) => {
  if (typeof v === 'string') return v;
  return v === undefined || v === null ? undefined : String(v);
};
const siteOf = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return undefined;
  }
};
export { siteOf };

/** Is the person's note made only of words from their line, in order? */
export function wordsFromLine(text, line) {
  const t = even(text).replace(/^["']+|["'.!?,]+$/g, '').trim();
  if (!t) return false;
  return even(line).includes(t);
}

/**
 * Repair one object from the model.
 * ctx: { voice, sayId, sayText, board: Map, refOk(id) -> 'yes'|'pending'|'no', mapNewId(id),
 * mapRef(id), fetched:Set }
 * Returns { ev } | { drop: why } | { wait: [ids] } (the event needs pieces still on their way).
 */
export function repair(raw, ctx) {
  const log = [];
  let type = str(raw.type);
  // A note written with its kind as its type ({"type":"risk",…}) is still a note.
  if (type && (NOTE_KINDS.has(type) || KIND_ALIASES[type]) && !MODEL_TYPES.has(type)) {
    raw = { ...raw, kind: type, type: 'note' };
    type = 'note';
  }
  if (!type || !MODEL_TYPES.has(type)) return { drop: `unknown type ${JSON.stringify(type)}` };
  if (type === 'status') return { drop: 'status is the engine\'s to say' };
  let by = raw.by === 'you' ? 'you' : 'wink';

  // The person's marks come only from the voice that reads their line, only in a turn their line
  // began.
  if (by === 'you') {
    if (ctx.voice !== 'thinker') return { drop: `a mark by you from the ${ctx.voice}` };
    if (!ctx.sayId) return { drop: 'a mark by you in a turn with no new line' };
    if (!['note', 'strike', 'pick', 'take', 'go', 'doubt'].includes(type)) by = 'wink';
  }
  if (type === 'go' && by !== 'you') return { drop: 'go is the person\'s' };
  if ((type === 'pick' || type === 'take') && by !== 'you') {
    return { drop: `${type} is the person's` };
  }
  if (['clip', 'number'].includes(type) && ctx.voice !== 'scout') {
    return { drop: `${type} from the ${ctx.voice}, who reads no pages` };
  }

  const ev = { type, by };
  if (by === 'wink') ev.voice = ctx.voice;
  const wait = [];
  const need = (field, id, { required = true, kinds, fallback } = {}) => {
    if (id === undefined || id === null || id === '') {
      if (required && fallback === undefined) return false;
      if (fallback !== undefined) ev[field] = fallback;
      return true;
    }
    const gid = ctx.mapRef(String(id));
    const st = ctx.refOk(gid);
    if (st === 'pending') {
      wait.push({ field, id: gid });
      ev[field] = gid;
      return true;
    }
    if (st === 'yes' && (!kinds || kinds.includes(ctx.board.get(gid)?.type))) {
      ev[field] = gid;
      return true;
    }
    if (fallback !== undefined) {
      ev[field] = fallback;
      log.push(`${field} ${id} unknown, set to ${fallback}`);
      return true;
    }
    if (!required) return true;
    return false;
  };
  const newId = () => {
    const id = str(raw.id);
    ev.id = ctx.mapNewId(id || `${ctx.voice[0]}${Date.now() % 100000}`);
  };
  const onDefault = ctx.sayId || ctx.lastSayId;
  // A name or caption over its limit is kept whole and flagged: the engine has it rewritten short
  // by a voice (never left without its end). Only if that fails is it cut.
  const whole = (field, text, n) => {
    const t = text === undefined || text === null
      ? undefined
      : String(text).replace(/\s+/g, ' ').trim();
    if (t && t.split(' ').length > n) (ev.long ||= []).push({ field, n });
    return t;
  };

  switch (type) {
    case 'direction': {
      newId();
      ev.name = whole('name', str(raw.name || raw.text), LIMITS.directionName);
      if (!ev.name) return { drop: 'direction with no name' };
      break;
    }
    case 'note': {
      newId();
      let kind = str(raw.kind)?.toLowerCase();
      kind = NOTE_KINDS.has(kind) ? kind : KIND_ALIASES[kind] || 'angle';
      ev.kind = kind;
      ev.text = by === 'you'
        ? cutWords(str(raw.text), LIMITS.noteText)
        : whole('text', str(raw.text), LIMITS.noteText);
      if (!ev.text) return { drop: 'note with no text' };
      need('on', raw.on, { required: false, fallback: onDefault });
      if (raw.stance === 'for' || raw.stance === 'against') ev.stance = raw.stance;
      if (by === 'you' && !wordsFromLine(ev.text, ctx.sayText || '')) {
        ev.by = 'wink';
        ev.voice = ctx.voice;
        log.push(`honest mark: "${ev.text}" is not in the person's line, sent as Wink's`);
      }
      break;
    }
    case 'link': {
      ev.id = ctx.mapNewId(str(raw.id) || `l${ctx.linkSeq()}`);
      if (!need('from', raw.from) || !need('to', raw.to)) {
        return { drop: `link between unknown pieces ${raw.from} → ${raw.to}` };
      }
      if (ev.from === ev.to) return { drop: 'link to itself' };
      ev.kind = LINK_KINDS.has(raw.kind) ? raw.kind : 'leads';
      if (raw.label && String(raw.label).trim().split(/\s+/).length <= LIMITS.linkLabel) {
        ev.label = String(raw.label).trim();
      } else if (raw.label) {
        log.push(`link label "${raw.label}" over ${LIMITS.linkLabel} words, left off`);
      }
      break;
    }
    case 'strike':
    case 'doubt': {
      if (!need('id', raw.id)) return { drop: `${type} of unknown piece ${raw.id}` };
      const target = ctx.board.get(ev.id);
      if (target && target.type === 'say') return { drop: `${type} of the person's own words` };
      if (type === 'strike' && by === 'wink' && target && target.by === 'you') {
        return { drop: 'Wink may not strike the person\'s piece' };
      }
      if (target && target.struck) return { drop: `${type} of a piece already struck` };
      const why = cutWords(str(raw.why), LIMITS.why);
      if (why) ev.why = why;
      break;
    }
    case 'firm': {
      if (!need('id', raw.id)) return { drop: `firm of unknown piece ${raw.id}` };
      if (!need('because', raw.because)) return { drop: 'firm without a reason on the board' };
      const target = ctx.board.get(ev.id);
      if (target && !(target.type === 'note' && target.kind === 'guess')) {
        return { drop: 'only a guess can be made firm' };
      }
      const basis = ctx.board.get(ev.because);
      const evidence = basis && (basis.type === 'clip' || basis.type === 'number') &&
        basis.checked;
      if (basis && !(basis.type === 'say' || basis.by === 'you' || evidence)) {
        const drop = `firm because of ${ev.because}, which is not checked evidence or the ` +
          'person\'s word';
        return { drop };
      }
      break;
    }
    case 'lean': {
      if (!need('to', raw.to || raw.id, { kinds: ['direction'] })) {
        return { drop: `lean to unknown direction ${raw.to}` };
      }
      ev.why = cutWords(str(raw.why), LIMITS.why) || '';
      break;
    }
    case 'pick': {
      if (!need('id', raw.id, { kinds: ['direction', 'rough'] })) {
        return { drop: `pick of unknown ${raw.id}` };
      }
      if (ctx.board.get(ev.id)?.picked) return { drop: `${ev.id} is already picked` };
      ev.from = ctx.sayId;
      break;
    }
    case 'take': {
      if (!need('id', raw.id)) return { drop: `take of unknown ${raw.id}` };
      ev.from = ctx.sayId;
      break;
    }
    case 'go': {
      // Only a line that says go: "let's go with X" or "go for X" is a pick, not go.
      const line = String(ctx.sayText || '')
        .toLowerCase()
        .replace(/\bgo(ing)? (with|for)\b/g, '');
      if (!/(^|[^a-z])(go|build|ship|make it|do it)([^a-z]|$)/.test(line)) {
        return { drop: 'go, but the person\'s line does not say go' };
      }
      ev.from = ctx.sayId;
      break;
    }
    case 'ask': {
      newId();
      ev.text = cutWords(str(raw.text), LIMITS.askText);
      if (!ev.text) return { drop: 'empty ask' };
      break;
    }
    case 'draw': {
      newId();
      const c = cleanSvg(raw.svg);
      if (!c.svg) return { drop: `drawing dropped: ${c.log.join('; ')}` };
      if (c.log.length) log.push(`drawing cleaned: ${c.log.join('; ')}`);
      ev.svg = c.svg;
      ev.caption = whole('caption', str(raw.caption), LIMITS.caption) || '';
      need('on', raw.on, { required: false, fallback: onDefault });
      break;
    }
    case 'rough': {
      newId();
      const c = cleanSvg(raw.svg);
      if (!c.svg) return { drop: `rough dropped: ${c.log.join('; ')}` };
      if (c.log.length) log.push(`rough cleaned: ${c.log.join('; ')}`);
      ev.name = whole('name', str(raw.name), LIMITS.roughName) || 'a version';
      ev.svg = c.svg;
      const of = { kinds: ['direction'], fallback: ctx.pickedDirection || undefined };
      if (!need('of', raw.of || raw.on, of)) return { drop: 'rough of no direction' };
      break;
    }
    case 'chart': {
      newId();
      ev.title = cutWords(str(raw.title), LIMITS.chartTitle) || '';
      ev.unit = cutWords(str(raw.unit), LIMITS.unit) || '';
      const bars = Array.isArray(raw.bars) ? raw.bars : [];
      ev.bars = bars.slice(0, 8)
        .map(b => ({
          label: cutWords(str(b?.label), LIMITS.barLabel) || '',
          value: Number(b?.value),
        }))
        .filter(b => Number.isFinite(b.value));
      if (ev.bars.length < 2) return { drop: 'chart with fewer than two bars' };
      let basis = ['found', 'guess', 'yours'].includes(raw.basis) ? raw.basis : 'guess';
      const url = str(raw.url);
      if (basis === 'found' && !(url && ctx.fetched && ctx.fetched.has(url))) {
        basis = 'guess';
        log.push('chart said found but its page was not read this turn: basis guess');
      }
      ev.basis = basis;
      if (basis === 'found') {
        ev.url = url;
        ev.site = str(raw.site) || siteOf(url);
      }
      need('on', raw.on, { required: false, fallback: onDefault });
      break;
    }
    case 'clip':
    case 'number': {
      newId();
      const url = str(raw.url);
      if (!url) return { drop: `${type} with no address` };
      ev.url = url;
      ev.site = str(raw.site) || siteOf(url);
      if (type === 'clip') {
        ev.title = cutWords(str(raw.title), LIMITS.title);
        if (raw.date) ev.date = cutWords(str(raw.date), 4);
        ev.quote = cutWords(str(raw.quote), LIMITS.quote);
        if (!ev.quote) return { drop: 'clip with no quote' };
      } else {
        ev.value = cutWords(str(raw.value), 4);
        ev.what = cutWords(str(raw.what), LIMITS.numberWhat);
        if (!ev.value || !ev.what) return { drop: 'number with no value or no meaning' };
        if (!/\d/.test(ev.value)) return { drop: `number "${ev.value}" has no figure in it` };
        if (raw.quote) ev.quote = cutWords(str(raw.quote), LIMITS.quote);
      }
      ev.checked = false;
      need('on', raw.on, { required: false, fallback: onDefault });
      if (raw.stance === 'for' || raw.stance === 'against') ev.stance = raw.stance;
      break;
    }
    case 'photo': {
      newId();
      ev.look = cutWords(str(raw.look || raw.search || raw.query || raw.caption), 6);
      if (!ev.look) return { drop: 'photo request with nothing to look for' };
      ev.caption = whole('caption', str(raw.caption || raw.look), LIMITS.caption);
      need('on', raw.on, { required: false, fallback: onDefault });
      break;
    }
  }
  if (ev.by === 'you') ev.from = ctx.sayId; // the person's mark names the line it came from
  if (wait.length) return { ev, wait, log };
  return { ev, log };
}
