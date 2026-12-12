// Reading the model's pieces out of a text stream that arrives in fragments.
// The model writes one JSON object per line. A line is acted on twice: when its "type" and "id"
// can first be read (so its place can be held), and when it is whole (so it can be checked).

export class LineReader {
  constructor({ onPeek, onLine }) {
    this.buf = '';
    this.onPeek = onPeek; // (peek, lineKey) when type and id of an unfinished line are readable
    this.onLine = onLine; // (text, lineKey) for every whole line
    this.lineNo = 0;
    this.peeked = false;
  }
  push(text) {
    this.buf += text;
    let i;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i);
      this.buf = this.buf.slice(i + 1);
      this._whole(line);
    }
    if (this.buf.trim() && !this.peeked) {
      const p = peek(this.buf);
      if (p) {
        this.peeked = true;
        this.onPeek(p, this.lineNo);
      }
    }
  }
  /** The model stopped writing (end of a message): what is left is a line too. */
  flush() {
    if (this.buf.trim()) this._whole(this.buf);
    this.buf = '';
  }
  _whole(line) {
    const key = this.lineNo++;
    const wasPeeked = this.peeked;
    this.peeked = false;
    if (line.trim()) this.onLine(line, key, wasPeeked);
  }
}

const KEY = (name) => new RegExp(`"${name}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`);

/**
 * From a half-arrived line, read type, id and (if already there) on. Null until type and id are
 * whole.
 */
export function peek(partial) {
  const t = KEY('type').exec(partial);
  const id = KEY('id').exec(partial);
  if (!t || !id) return null;
  const on = KEY('on').exec(partial) || KEY('of').exec(partial);
  return { type: t[1], id: id[1], on: on ? on[1] : undefined };
}

/**
 * Turn one line into zero or more objects, repairing what can be repaired:
 * code fences, prose around the object, two objects on one line, trailing commas,
 * a missing closing brace or quote at the end. Returns {objects, repaired, error}.
 */
export function parseLine(line) {
  let s = line.trim();
  if (!s || s.startsWith('```')) return { objects: [], repaired: false };
  const first = s.indexOf('{');
  if (first < 0) return { objects: [], error: 'no object on the line' };
  let repaired = first > 0;
  s = s.slice(first);
  const objects = [];
  const chunks = splitTopLevel(s);
  for (const chunk of chunks.parts) {
    let o = tryParse(chunk);
    if (!o) {
      const fixed = chunk.replace(/,\s*([}\]])/g, '$1');
      o = tryParse(fixed);
      if (!o) o = tryParse(closeOpen(fixed));
      if (o) repaired = true;
    }
    if (o && typeof o === 'object' && !Array.isArray(o)) objects.push(o);
    else return { objects, repaired, error: 'does not parse' };
  }
  if (chunks.parts.length > 1) repaired = true;
  return { objects, repaired };
}

function tryParse(s) {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

// Split "{...}{...}" or "{...} trailing words" into top-level objects, honouring strings.
function splitTopLevel(s) {
  const parts = [];
  let depth = 0, inStr = false, esc = false, start = -1;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') {
      inStr = true;
    } else if (c === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (c === '}') {
      depth--;
      if (depth === 0 && start >= 0) {
        parts.push(s.slice(start, i + 1));
        start = -1;
      }
    }
  }
  if (start >= 0) parts.push(s.slice(start)); // an unfinished last object: closeOpen may save it
  return { parts };
}

// Close an object cut off at the end of a line: an open string, then open arrays and objects.
function closeOpen(s) {
  let inStr = false, esc = false;
  const stack = [];
  for (const c of s) {
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') stack.push('}');
    else if (c === '[') stack.push(']');
    else if (c === '}' || c === ']') stack.pop();
  }
  let out = s;
  if (inStr) out += '"';
  out = out.replace(/,\s*$/, '');
  while (stack.length) out += stack.pop();
  return out;
}
