// Cleaning a model-drawn SVG before any page sees it.
// A small, strict XML reader: what does not parse as exactly one <svg> element is dropped.
// Then an allow-list: known drawing elements only; no script, no foreignObject, no event
// attributes, no href or url() that leaves the document, no <style> with @import.

const ELEMENTS = [
  'svg', 'g', 'defs', 'symbol', 'use', 'title', 'desc',
  'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan', 'textPath',
  'linearGradient', 'radialGradient', 'stop', 'pattern', 'clipPath', 'mask', 'marker', 'style',
  'filter', 'feGaussianBlur', 'feOffset', 'feBlend', 'feColorMatrix', 'feComponentTransfer',
  'feFuncR', 'feFuncG', 'feFuncB', 'feFuncA', 'feComposite', 'feFlood', 'feMerge', 'feMergeNode',
  'feMorphology', 'feTurbulence', 'feDisplacementMap', 'feDropShadow', 'feSpecularLighting',
  'feDiffuseLighting', 'fePointLight', 'feDistantLight', 'feSpotLight', 'feTile',
];
// Not here on purpose: script, foreignObject, image, feImage, a (unwrapped), animate, set,
// animateTransform, animateMotion, iframe, audio, video. The pages do the moving.
const ALLOWED = new Map(ELEMENTS.map((n) => [n.toLowerCase(), n]));
// Elements whose children are kept but which are themselves removed.
const UNWRAP = new Set(['a', 'switch']);
const MAX_LEN = 24000;

export class SvgError extends Error {}

// A closing tag, `</name>`, at lt: pops the open element it closes. Answers the index after it.
function closeTag(src, lt, stack) {
  const end = src.indexOf('>', lt);
  if (end < 0) throw new SvgError('open close tag');
  const name = src.slice(lt + 2, end).trim();
  const node = stack.pop();
  if (!node || node.name !== name || stack.length === 0) {
    throw new SvgError(`mismatched </${name}>`);
  }
  return end + 1;
}

// An attribute's value at j (just after its `=` and any spaces): { val, j, closed }, where closed
// says an unquoted value ended in `/>`.
function attrValue(src, j) {
  const q = src[j];
  if (q === '"' || q === "'") {
    const end = src.indexOf(q, j + 1);
    if (end < 0) throw new SvgError('open attribute');
    return { val: src.slice(j + 1, end), j: end + 1, closed: false };
  }
  const vm = /^[^\s>]+/.exec(src.slice(j));
  if (!vm) throw new SvgError('bad attribute value');
  const val = vm[0].replace(/\/$/, '');
  let at = j + vm[0].length;
  if (vm[0].endsWith('/') && src[at] === '>') {
    at++;
    return { val, j: at, closed: true };
  }
  return { val, j: at, closed: false };
}

// An opening tag at lt: { node, j, selfClose }, its name and attributes read honouring quotes.
function openTag(src, lt) {
  let j = lt + 1;
  const nameMatch = /^[A-Za-z_][\w:.-]*/.exec(src.slice(j, j + 80));
  if (!nameMatch) throw new SvgError('bad tag');
  const node = { name: nameMatch[0], attrs: [], children: [] };
  j += nameMatch[0].length;
  let closed = false, selfClose = false;
  while (j < src.length) {
    const c = src[j];
    if (/\s/.test(c)) {
      j++;
      continue;
    }
    if (c === '>') {
      closed = true;
      j++;
      break;
    }
    if (c === '/' && src[j + 1] === '>') {
      closed = selfClose = true;
      j += 2;
      break;
    }
    const am = /^[^\s=/>"']+/.exec(src.slice(j, j + 200));
    if (!am) throw new SvgError('bad attribute');
    const key = am[0];
    j += key.length;
    while (/\s/.test(src[j] || '')) j++;
    let val = '';
    if (src[j] === '=') {
      j++;
      while (/\s/.test(src[j] || '')) j++;
      const v = attrValue(src, j);
      val = v.val;
      j = v.j;
      // as the sketch reads it: an unquoted value that ends the tag with `/>` is not kept
      if (v.closed) {
        closed = selfClose = true;
        break;
      }
    }
    node.attrs.push([key, decode(val)]);
  }
  if (!closed) throw new SvgError('open tag');
  return { node, j, selfClose };
}

// Returns the root node {name, attrs:[[k,v]], children:[]} or throws.
function parse(src) {
  let i = 0;
  const stack = [{ name: '#doc', attrs: [], children: [] }];
  const top = () => stack[stack.length - 1];
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    if (lt < 0) {
      top().children.push({ text: src.slice(i) });
      break;
    }
    if (lt > i) top().children.push({ text: src.slice(i, lt) });
    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt + 4);
      if (end < 0) throw new SvgError('open comment');
      i = end + 3;
      continue;
    }
    if (src.startsWith('<![CDATA[', lt)) {
      const end = src.indexOf(']]>', lt);
      if (end < 0) throw new SvgError('open cdata');
      top().children.push({ text: src.slice(lt + 9, end), raw: true });
      i = end + 3;
      continue;
    }
    if (src.startsWith('<?', lt)) {
      const end = src.indexOf('?>', lt);
      if (end < 0) throw new SvgError('open instruction');
      i = end + 2;
      continue;
    }
    if (src.startsWith('<!', lt)) {
      // DOCTYPE and friends: an ENTITY can smuggle anything, so refuse those outright.
      const end = src.indexOf('>', lt);
      if (end < 0 || /ENTITY/i.test(src.slice(lt, end))) throw new SvgError('doctype');
      i = end + 1;
      continue;
    }
    if (src[lt + 1] === '/') {
      i = closeTag(src, lt, stack);
      continue;
    }
    // An opening tag: read its name and attributes, honouring quotes.
    const { node, j, selfClose } = openTag(src, lt);
    top().children.push(node);
    if (!selfClose) stack.push(node);
    i = j;
  }
  if (stack.length !== 1) throw new SvgError(`unclosed <${top().name}>`);
  const roots = stack[0].children.filter((c) => !(c.text !== undefined && !c.text.trim()));
  const root = roots[0];
  if (roots.length !== 1 || root.name === undefined || root.name.toLowerCase() !== 'svg') {
    throw new SvgError('not exactly one svg element');
  }
  return root;
}

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => {
    const l = e.toLowerCase();
    if (NAMED[l] !== undefined) return NAMED[l];
    const code = l.startsWith('#x') ? parseInt(l.slice(2), 16) : parseInt(l.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
  });
}
const escAttr = (s) => s.replace(/&/g, '&amp;')
  .replace(/"/g, '&quot;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;');
const escText = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// A url() is allowed only when it points inside the document: url(#id).
function urlsAreLocal(v) {
  const re = /url\s*\(\s*(['"]?)([^'")]*)\1\s*\)/gi;
  let m;
  while ((m = re.exec(v))) {
    if (!m[2].trim().startsWith('#')) return false;
  }
  // A "url(" that the pattern above could not read is refused too.
  const opens = (v.match(/url\s*\(/gi) || []).length;
  const read = (v.match(re) || []).length;
  return opens === read;
}
const BAD_VALUE = /javascript:|vbscript:|data:|expression\s*\(|@import|behavior\s*:|-moz-binding/i;
const DROPPED = new Set(['xml:base', 'requiredextensions', 'externalresourcesrequired']);

function cleanAttrs(attrs, log) {
  const out = [];
  for (const [k, v] of attrs) {
    const lk = k.toLowerCase();
    if (lk.startsWith('on')) {
      log.push(`attribute ${k}`);
      continue;
    }
    if (lk === 'href' || lk === 'xlink:href' || lk === 'src') {
      if (v.trim().startsWith('#')) out.push([k, v.trim()]);
      else log.push(`${k}=${v.slice(0, 40)}`);
      continue;
    }
    if (DROPPED.has(lk)) {
      log.push(k);
      continue;
    }
    if (lk.startsWith('xmlns') && !['xmlns', 'xmlns:xlink'].includes(lk)) {
      log.push(k);
      continue;
    }
    if (BAD_VALUE.test(v) || !urlsAreLocal(v)) {
      log.push(`${k} value`);
      continue;
    }
    if (!/^[A-Za-z_][\w:.-]*$/.test(k)) {
      log.push(`attribute name ${k}`);
      continue;
    }
    out.push([k, v]);
  }
  return out;
}

function cleanNode(node, log) {
  if (node.text !== undefined) return [{ text: node.text }];
  const lname = node.name.toLowerCase();
  if (UNWRAP.has(lname)) return node.children.flatMap((c) => cleanNode(c, log));
  const name = ALLOWED.get(lname);
  if (!name) {
    log.push(`<${node.name}>`);
    return [];
  }
  if (name === 'style') {
    const css = node.children.map((c) => c.text || '').join('');
    const outside = BAD_VALUE.test(css) || !urlsAreLocal(css) || /<\//.test(css);
    if (outside || node.children.some((c) => c.name)) {
      log.push('<style> with outside reference');
      return [];
    }
    return [{ name, attrs: [], children: [{ text: css }] }];
  }
  return [{
    name,
    attrs: cleanAttrs(node.attrs, log),
    children: node.children.flatMap((c) => cleanNode(c, log)),
  }];
}

function serialize(n) {
  if (n.text !== undefined) return escText(n.text);
  const attrs = n.attrs.map(([k, v]) => ` ${k}="${escAttr(v)}"`).join('');
  if (!n.children.length) return `<${n.name}${attrs}/>`;
  return `<${n.name}${attrs}>${n.children.map(serialize).join('')}</${n.name}>`;
}

const num = (v) => {
  const m = /^\s*([\d.]+)\s*(px)?\s*$/.exec(v || '');
  return m ? Number(m[1]) : NaN;
};

/** Returns {svg, log} with the cleaned picture, or {svg: null, log} when it must be dropped. */
export function cleanSvg(input) {
  const log = [];
  if (typeof input !== 'string') return { svg: null, log: ['not text'] };
  const src = input.trim()
    .replace(/^```(?:svg|xml)?\s*/i, '')
    .replace(/```$/, '')
    .trim();
  if (src.length > MAX_LEN * 2) return { svg: null, log: ['too long'] };
  let root;
  try {
    root = parse(src);
  } catch (e) {
    return { svg: null, log: [`does not parse: ${e.message}`] };
  }
  const [clean] = cleanNode(root, log);
  const get = (k) => clean.attrs.find(([a]) => a.toLowerCase() === k.toLowerCase());
  if (!get('viewBox')) {
    const w = num(get('width')?.[1]);
    const h = num(get('height')?.[1]);
    if (w > 0 && h > 0) {
      clean.attrs.push(['viewBox', `0 0 ${w} ${h}`]);
      log.push('view box repaired from width and height');
    } else {
      clean.attrs.push(['viewBox', '0 0 240 160']);
      log.push('view box missing, set to 0 0 240 160');
    }
  } else {
    const vb = get('viewBox');
    if (vb[0] !== 'viewBox') {
      vb[0] = 'viewBox';
      log.push('viewBox name repaired');
    }
  }
  if (!get('xmlns')) clean.attrs.unshift(['xmlns', 'http://www.w3.org/2000/svg']);
  const out = serialize(clean);
  if (out.length > MAX_LEN) return { svg: null, log: [...log, 'too long after cleaning'] };
  return { svg: out, log };
}
