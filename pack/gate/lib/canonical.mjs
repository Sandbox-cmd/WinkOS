// Canonical bytes and their sha256 (CONTRACT section 5): sorted keys of lower-case ASCII
// letters, digits and `_`, no spaces, whole safe numbers only, no lone surrogates.
// Also the fingerprint of an outside value, over its RFC 8785 bytes, which allow any key and
// number.

import { createHash } from 'node:crypto';
import { Plain } from './paths.mjs';

export class Refused extends Plain {}

const KEY = /^[a-z0-9_]+$/;

export function canonical(v) {
  if (v === null || v === true || v === false) return String(v);
  if (typeof v === 'number') {
    if (!Number.isSafeInteger(v)) {
      throw new Refused(`The number ${v} is not allowed: ` +
        'only whole numbers up to 2^53 - 1 either side of zero.');
    }
    return String(v); // String(-0) is "0"
  }
  if (typeof v === 'string') {
    if (!v.isWellFormed()) {
      throw new Refused('A string holds a lone surrogate, which is not allowed.');
    }
    return JSON.stringify(v);
  }
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  if (typeof v === 'object') {
    const keys = Object.keys(v);
    for (const k of keys) {
      if (!KEY.test(k)) {
        throw new Refused(`The key ${JSON.stringify(k)} is not allowed: ` +
          'keys are lower-case letters, digits and _.');
      }
    }
    keys.sort(); // ASCII keys: UTF-16 order is byte order
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
  }
  throw new Refused(`A ${typeof v} is not a JSON value.`);
}

export const sha256hex = (data) => createHash('sha256').update(data).digest('hex');
export const hashOf = (v) => sha256hex(Buffer.from(canonical(v), 'utf8'));

// RFC 8785: keys sorted by UTF-16 code units, numbers written as JavaScript writes them.
function jcs(v) {
  if (Array.isArray(v)) return '[' + v.map(jcs).join(',') + ']';
  if (v !== null && typeof v === 'object') {
    return '{' + Object.keys(v).sort()
      .map((k) => JSON.stringify(k) + ':' + jcs(v[k]))
      .join(',') + '}';
  }
  return JSON.stringify(v);
}

export const fingerprint = (v) => sha256hex(Buffer.from(jcs(v), 'utf8'));
