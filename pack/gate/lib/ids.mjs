// IDs and times (CONTRACT section 3). An ID is a ULID that never goes backwards
// inside one process; a time is RFC 3339 with milliseconds and the local offset.

import { randomBytes } from 'node:crypto';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const RANDOM_LIMIT = 1n << 80n;
let lastMs = -1;
let lastRandom = 0n;

function encode(n, length) {
  let out = '';
  for (let i = 0; i < length; i++) {
    out = CROCKFORD[Number(n & 31n)] + out;
    n >>= 5n;
  }
  return out;
}

// Same millisecond, or a clock that stepped back: keep the last time and add one to the random
// part.
export function newId() {
  let ms = Date.now();
  if (ms <= lastMs) {
    ms = lastMs;
    lastRandom += 1n;
    if (lastRandom >= RANDOM_LIMIT) {
      ms = ++lastMs;
      lastRandom = 0n;
    }
  } else {
    lastMs = ms;
    lastRandom = BigInt('0x' + randomBytes(10).toString('hex'));
  }
  return encode(BigInt(ms), 10) + encode(lastRandom, 16);
}

export function now(d = new Date()) {
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  const offset = -d.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  const abs = Math.abs(offset);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}:` +
    `${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}
