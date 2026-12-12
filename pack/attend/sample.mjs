// The weekly sample of quietly filed arrivals (S6 §3, "Sample"). Filled by S6.6.
// "Quietly filed" (rulings): an arrival an interest kept as a source without the person being
// told at the time: its ID is a source's `from` fragment (sources.mjs), it fired no duty and
// raised no notice. Weekly, `sample_size` (ctx.settings(), default 5) of the week's are picked at
// random. The week's draw is made the first time the week's sample is asked for, and kept: the
// seed and the arrivals picked are logged on one line, `sample.drawn` (source gate, stamp
// happened, body week, seed, arrivals), and every later ask reads that line. The person's answer
// is recorded with wink_record op: sample (arrival, missed, said; notice, worth, said), in
// pack/work/; it is read here from the record each op writes, by its record.written line.
//
//   draw({ ids, seed, size }) -> [id]
//     the pick itself, one argument and nothing else, so the logged seed replays it from the
//     arrivals' IDs (in log order) and no message's bytes can reach it (checks/stage6/
//     sample.test.mjs). The seed comes from node:crypto, never from what arrived.
//   weekSample(ctx, { lines, settings, now }) -> { seed, arrivals, filed_quietly, sampled, missed }
//     the week's draw, made once a week and kept by its seed; standing's `sample`.
// Also: quietlyFiled(dir, lines, from, to) -> [arrival line ID], answers(dir, lines).

import { randomInt } from 'node:crypto';
import { join } from 'node:path';
import { LIMITS } from '../gate/lib/folder.mjs';
import { DAY, ID, names, readHeader, readRecord, weekOf } from './read.mjs';
import { allSources } from './sources.mjs';

// a small seeded generator (mulberry32): the same seed always gives the same numbers
function random(seed) {
  let a = Number(seed) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function draw({ ids, seed, size }) {
  const pool = [...ids];
  const next = random(seed);
  const n = Math.max(0, Math.min(Math.floor(Number(size)) || 0, pool.length));
  for (let i = 0; i < n; i += 1) {
    const j = i + Math.floor(next() * (pool.length - i));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, n);
}

export function quietlyFiled(dir, lines, from, to) {
  const filed = new Set([...allSources(dir).values()]
    .map((s) => String(s.from).split('#')[1] ?? '')
    .filter((f) => ID.test(f)));
  const told = new Set([
    ...lines.filter((l) => l.kind === 'duty.fired').map((l) => l.body?.arrival),
    ...lines.filter((l) => l.kind === 'notice').map((l) => l.body?.arrival),
  ]);
  return lines.filter((l) => l.kind === 'arrival' &&
    filed.has(l.id) &&
    !told.has(l.id) &&
    Date.parse(l.at) >= from &&
    Date.parse(l.at) < to).map((l) => l.id);
}

const yes = (v) => {
  if (v === true || v === 'true') return true;
  return v === false || v === 'false' ? false : null;
};

// The person's answers, newest last: { arrival, missed } and { notice, worth }.
export function answers(dir, lines) {
  return lines.filter((l) => l.kind === 'record.written' && l.body?.type === 'sample')
    .map((l) => ({ ...(readHeader(dir, l.body.path) ?? {}), ...l.body }))
    .map((a) => ({ arrival: a.arrival ?? null, missed: yes(a.missed), notice: a.notice ?? null,
      worth: yes(a.worth) }));
}

// What each sampled arrival was, so the person can judge it from the handover (S6 RESULT, fault
// 16, and the rulings after the real host): a file by its path, a tool's item by the summary its
// adapter built from fixed words and numbers (the one field a phrase may match), never by any
// other of its text.
const PLAIN = /[\p{Cc}\p{Cf}]/gu;
function summaries(dir, lines, ids) {
  const byKey = new Map(names(join(dir, 'inbox')).flatMap((n) => {
    const r = readRecord(dir, `inbox/${n}`);
    return r?.header.key ? [[r.header.key, r.body]] : [];
  }));
  return ids.map((id) => {
    const a = lines.find((l) => l.kind === 'arrival' && l.id === id)?.body ?? {};
    const key = String(a.key ?? '');
    let summary = null;
    if (a.from === 'file') summary = `the file ${key.slice(5, key.lastIndexOf(':'))}`;
    try {
      const item = JSON.parse(byKey.get(key) ?? 'null');
      if (item?.match === 'summary') summary = String(item.summary);
    } catch {
      // a file's text, or nothing kept: the path stands
    }
    const said = summary === null ? null : summary.replace(PLAIN, ' ').slice(0, 120);
    return { arrival: id, from: a.from ?? null, summary: said };
  });
}

export function weekSample(ctx, { lines, settings, now } = {}) {
  const { dir } = ctx.folder();
  const week = weekOf(now);
  const quiet = quietlyFiled(dir, lines, week.start, weekOf(week.start + 8 * DAY).start);
  const given = Number(settings?.sample_size ?? LIMITS.sample_size);
  const size = given >= 0 ? given : 5;
  let drawn = lines.findLast((l) => l.kind === 'sample.drawn' && l.body?.week === week.key)?.body;
  if (!drawn && quiet.length) {
    const seed = randomInt(2 ** 31);
    drawn = { week: week.key, seed, arrivals: draw({ ids: quiet, seed, size }) };
    ctx.log({ source: 'gate', stamp: 'happened', kind: 'sample.drawn', body: drawn });
  }
  const picked = drawn?.arrivals ?? [];
  const said = new Map(answers(dir, lines).filter((a) => a.arrival).map((a) => [a.arrival, a]));
  const missed = picked.filter((id) => said.get(id)?.missed === true).length;
  return {
    seed: drawn?.seed ?? null,
    arrivals: picked,
    items: summaries(dir, lines, picked),
    filed_quietly: quiet.length,
    sampled: picked.length,
    missed,
    // the handover's line, word for word (S6 §3)
    line: `filed quietly: ${quiet.length}; sampled ${picked.length}; you said ${missed} should ` +
      'have reached you',
  };
}
