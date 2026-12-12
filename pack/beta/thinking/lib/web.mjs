// The engine's own two calls to the web: opening a page to check a quote, and asking
// Wikimedia Commons for a photograph. https only; never this machine or a private network;
// two megabytes and six seconds at most; a generic client name with no personal details.
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const CLIENT = 'WinkThinkingPage/0.1 (beta)';
const MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 6000;

export function isPrivateAddress(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224;
  }
  if (net.isIPv6(ip)) {
    const l = ip.toLowerCase();
    if (l === '::' || l === '::1') return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(l);
    if (mapped) return isPrivateAddress(mapped[1]);
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(l) || l.startsWith('64:ff9b:') ||
      l.startsWith('2001:db8');
  }
  return true;
}

const LOCAL_NAME = /^(localhost|.*\.local|.*\.localhost|.*\.internal|.*\.lan|.*\.home\.arpa)$/i;

/** Is this an address the engine may open at all? (Says why not.) */
export function refuseUrl(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return 'not an address';
  }
  if (u.protocol !== 'https:') return 'not https';
  if (u.username || u.password) return 'carries a login';
  const h = u.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(h) && isPrivateAddress(h)) return 'a private address';
  if (LOCAL_NAME.test(h) || !h.includes('.')) return 'a local name';
  if (u.port && u.port !== '443') return 'an unusual port';
  return null;
}

// Every name is looked up here, and each answer checked, at the moment of connecting.
function safeLookup(hostname, opts, cb) {
  dns.lookup(hostname, { all: true }, (err, addrs) => {
    if (err) return cb(err);
    const bad = addrs.find(a => isPrivateAddress(a.address));
    if (bad || !addrs.length) {
      return cb(new Error(`refused: ${hostname} is on a private network`));
    }
    if (opts && opts.all) return cb(null, addrs);
    cb(null, addrs[0].address, addrs[0].family);
  });
}

/** GET an https address safely. Resolves {status, type, body: Buffer, url} or rejects. */
export function safeGet(url, {
  maxBytes = MAX_BYTES,
  timeoutMs = TIMEOUT_MS,
  accept = '*/*',
  redirects = 3,
} = {}) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const go = (addr, left) => {
      const why = refuseUrl(addr);
      if (why) return reject(new Error(`refused: ${why}`));
      const remaining = deadline - Date.now();
      if (remaining <= 0) return reject(new Error('timed out'));
      const req = https.get(addr, {
        lookup: safeLookup, timeout: remaining,
        headers: { 'user-agent': CLIENT, accept, 'accept-language': 'en' },
      }, res => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          if (left <= 0) return reject(new Error('too many redirects'));
          return go(new URL(res.headers.location, addr).href, left - 1);
        }
        const chunks = [];
        let size = 0;
        const got = (extra = {}) => ({
          status: res.statusCode,
          type: res.headers['content-type'] || '',
          body: Buffer.concat(chunks),
          url: addr,
          ...extra,
        });
        res.on('data', d => {
          size += d.length;
          if (size > maxBytes) {
            req.destroy();
            resolve(got({ cut: true }));
            return;
          }
          chunks.push(d);
        });
        res.on('end', () => resolve(got()));
        res.on('error', reject);
      });
      req.on('timeout', () => req.destroy(new Error('timed out')));
      req.on('error', reject);
      setTimeout(() => req.destroy(new Error('timed out')), Math.max(1, remaining));
    };
    go(url, redirects);
  });
}

const ENT = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”',
  ldquo: '“', mdash: '—', ndash: '–', hellip: '…', deg: '°', frac12: '½', times: '×',
};
export function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e) => {
    if (e[0] === '#') {
      const c = e[1] === 'x' || e[1] === 'X'
        ? parseInt(e.slice(2), 16)
        : parseInt(e.slice(1), 10);
      return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : ' ';
    }
    return ENT[e.toLowerCase()] ?? m;
  });
}

// The tags that end a run of text, for pageText and pageBlocks.
const TEXT_BREAKS =
  /<\/?(p|div|br|li|h\d|tr|td|th|section|article|header|footer|blockquote)\b[^>]*>/gi;
const BLOCK_BREAKS =
  /<\/?(p|div|br|li|h\d|tr|td|th|section|article|blockquote|figcaption|dd|dt)\b[^>]*>/gi;

/** The words of a web page with its markup stripped. */
export function pageText(html) {
  return decodeEntities(String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(TEXT_BREAKS, ' \n ')
    .replace(/<[^>]+>/g, ''))
    .replace(/\s+/g, ' ').trim();
}

/** Spaces, quote marks, dashes and case evened out, so a quote can be compared with a page. */
export function even(s) {
  return String(s).normalize('NFKC')
    .replace(/[‘’‚‛′`´]/g, "'")
    .replace(/[“”„‟″«»]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/[  -​  　]/g, ' ')
    .replace(/­/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase().trim();
}

/** Is the quote really in the text? Outer quote marks and a final full stop are not counted;
 *  a quote with an ellipsis must have each of its parts, in order. */
export function quoteFound(quote, text) {
  const t = even(text);
  const q = even(quote).replace(/^["']+|["']+$/g, '').replace(/[.,;:]+$/, '').trim();
  if (q.split(' ').length < 3) return false; // too short to mean anything
  const parts = q.split(/\s*(?:\.\.\.|…|\[\.\.\.\])\s*/).filter(Boolean);
  let from = 0;
  for (const p of parts) {
    const at = t.indexOf(p, from);
    if (at < 0) return false;
    from = at + p.length;
  }
  return true;
}

/**
 * Open a page and keep its words. Resolves {ok, text, blocks, title, why, missing, unreachable}.
 */
export async function openPage(url) {
  let res;
  try {
    res = await safeGet(url, { accept: 'text/html,application/xhtml+xml,text/plain;q=0.9' });
  } catch (e) {
    return /refused/.test(e.message)
      ? { ok: false, why: e.message }
      : { ok: false, why: `could not open: ${e.message}`, unreachable: true };
  }
  if (res.status === 404 || res.status === 410) {
    return { ok: false, why: `page not found (${res.status})`, missing: true };
  }
  if (res.status >= 400) return { ok: false, why: `page refused the engine (${res.status})` };
  if (!/html|text|xml/i.test(res.type)) {
    return { ok: false, why: `not a page of text (${res.type.split(';')[0]})` };
  }
  const html = res.body.toString('utf8');
  const titleM = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = titleM ? decodeEntities(titleM[1]).replace(/\s+/g, ' ').trim() : undefined;
  return { ok: true, text: pageText(html), blocks: pageBlocks(html), title };
}

/** The page's text as blocks (paragraphs, list items, headings), each with its spaces evened. */
export function pageBlocks(html) {
  const body = String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(nav|footer|header|aside|form|button|select)\b[\s\S]*?<\/\1>/gi, ' \u0001 ');
  return decodeEntities(body.replace(BLOCK_BREAKS, '\u0001').replace(/<[^>]+>/g, ''))
    .split('\u0001')
    .map(b => b.replace(/\s+/g, ' ').trim())
    .filter(b => b.split(' ').length >= 6);
}

/**
 * The passages of a page that bear on some words: whole blocks, in page order, at most maxChars.
 */
export function excerpt(blocks, words, maxChars = 3500) {
  const keys = [...new Set(String(words).toLowerCase().match(/[a-z0-9]{4,}/g) || [])];
  const scored = blocks.map((b, i) => {
    const l = b.toLowerCase();
    let sc = keys.reduce((a, k) => a + (l.includes(k) ? 1 : 0), 0);
    if (/\d/.test(b)) sc += 0.5;
    if (b.length > 900) sc -= 1;
    return { b: b.length > 900 ? b.slice(0, 900) : b, i, sc };
  }).filter(x => x.sc >= 1).sort((a, b) => b.sc - a.sc);
  const pick = [];
  let size = 0;
  for (const x of scored) {
    if (size + x.b.length > maxChars) continue;
    pick.push(x);
    size += x.b.length;
  }
  return pick.sort((a, b) => a.i - b.i).map(x => x.b);
}

/**
 * Look for the quote on a page, opening it unless it was already opened. Resolves {checked, why,
 * title, missing, unreachable}.
 */
export async function checkQuote(url, quote, page) {
  const p = page || await openPage(url);
  if (!p.ok) {
    return { checked: false, why: p.why, missing: p.missing, unreachable: p.unreachable };
  }
  const found = quoteFound(quote, p.text);
  const why = found ? 'found on the page' : 'not found on the page';
  return { checked: found, why, title: p.title };
}

const COMMONS = 'https://commons.wikimedia.org/w/api.php';
const stripTags = s => decodeEntities(String(s || '').replace(/<[^>]+>/g, ''))
  .replace(/\s+/g, ' ')
  .trim();

/**
 * Ask Commons for a photograph matching the words; save a ~640 px copy. Resolves the photo fields
 * or null.
 */
// Photographs are for concrete, physical, nameable things. A search for a screen, an app, an alert
// or an idea matches words, not the thing (a phone dialog in another language came back for
// "lock screen"), so such requests are refused before any search.
const NOT_A_PHOTO_WORDS = [
  'screens?', 'lock ?screens?', 'apps?', 'application', 'alerts?', 'notifications?', 'reminders?',
  'nudges?', 'pings?', 'buzz', 'messages?', 'texts?', 'sms', 'e-?mails?', 'pages?', 'websites?',
  'web', 'online', 'interface', 'ui', 'dashboard', 'widgets?', 'display', 'software', 'digital',
  'phones?', 'smartphones?', 'calendar app', 'idea', 'concept', 'habit', 'routine', 'schedule',
  'process', 'service', 'system', 'plan', 'strategy', 'experience', 'feeling', 'problem',
  'solution', 'forgetting', 'reminding', 'remembering', 'subscription', 'pre-?orders?', 'ordering',
  'payment',
];
const NOT_A_PHOTO = new RegExp(`\\b(${NOT_A_PHOTO_WORDS.join('|')})\\b`, 'i');
export function photoRefusal(look) {
  const l = String(look || '').trim();
  if (!l) return 'nothing named';
  if (l.split(/\s+/).length > 5) return 'more than a thing\'s name';
  const m = NOT_A_PHOTO.exec(l);
  return m ? `"${m[0]}" is not a thing a camera sees; screens and ideas are drawn` : null;
}

/**
 * Search Commons for photographs of a thing: up to eight candidates with what Commons says each
 * shows.
 */
export async function commonsCandidates(look) {
  const words = String(look).trim().split(/\s+/);
  const tries = [...new Set([
    words.join(' '),
    words.slice(0, 3).join(' '),
    words.slice(0, 2).join(' '),
  ])];
  for (const t of tries) {
    const c = await commonsSearch(t);
    if (c.length) return c;
  }
  return [];
}

async function commonsSearch(look) {
  const q = new URLSearchParams({
    action: 'query', format: 'json', formatversion: '2', generator: 'search',
    gsrsearch: `${look} filetype:bitmap`, gsrnamespace: '6', gsrlimit: '10',
    prop: 'imageinfo', iiprop: 'url|extmetadata|mime|size', iiurlwidth: '640',
    iiextmetadatafilter: 'Artist|LicenseShortName|Credit|ImageDescription|ObjectName', origin: '*',
  });
  const res = await safeGet(`${COMMONS}?${q}`, { accept: 'application/json' });
  if (res.status !== 200) return [];
  let data;
  try {
    data = JSON.parse(res.body.toString('utf8'));
  } catch {
    return [];
  }
  const notPhoto = new RegExp([
    'infographic', 'diagram', 'logo', 'icon', 'map', 'chart', 'graph', 'drawing', 'illustration',
    'plate', 'screenshot', 'screen ?shot', '\\.svg',
  ].join('|'), 'i');
  const usable = (ii) => ii && /^image\/(jpeg|png|webp)$/.test(ii.mime) && ii.thumburl &&
    ii.width >= 300 && ii.height >= 200;
  return (data.query?.pages || [])
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .filter(p => !notPhoto.test(p.title))
    .map(p => ({ p, ii: p.imageinfo?.[0] }))
    .filter(({ ii }) => usable(ii))
    .slice(0, 8)
    .map(({ p, ii }) => {
      const md = ii.extmetadata || {};
      const credit = stripTags(md.Artist?.value || md.Credit?.value).slice(0, 120);
      return {
        title: p.title.replace(/^File:/, '').replace(/\.\w+$/, '').replace(/_/g, ' '),
        description: stripTags(md.ImageDescription?.value || md.ObjectName?.value).slice(0, 240),
        thumburl: ii.thumburl,
        source: ii.descriptionurl,
        license: stripTags(md.LicenseShortName?.value) || 'see source',
        credit: credit || 'Wikimedia Commons',
      };
    });
}

/**
 * Save the chosen candidate (about 640 px wide) under the media folder. Resolves the photo fields
 * or null.
 */
export async function commonsDownload(c, { mediaDir, name }) {
  let img;
  try {
    img = await safeGet(c.thumburl, { accept: 'image/*' });
  } catch {
    return null;
  }
  if (img.status !== 200 || !/^image\//.test(img.type) || img.cut) return null;
  const ext = /png/.test(img.type) ? 'png' : /webp/.test(img.type) ? 'webp' : 'jpg';
  const file = `${name}.${ext}`;
  writeFileSync(join(mediaDir, file), img.body);
  return { file, credit: c.credit, license: c.license, source: c.source, title: c.title };
}
