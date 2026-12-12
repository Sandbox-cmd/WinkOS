// What pack/attend/ reads of the folder and the state directory, shared by its modules: plain
// text and record headers, the ideas, the week a time falls in, and counted slots. It writes
// nothing but slots, and those only through ctx.claim (S6 §11).
//
//   readText(file) -> text | null          readHeader(dir, path) -> { key: value } | null
//   readRecord(dir, path) -> { header, body } | null   section(body, heading) -> text
//   ideasIn(dir) -> [{ id, name, path }]   weekOf(ms) -> { start, key }   dayKey(ms) -> YYYY-MM-DD
//   queueText(dir) -> text | null          slotsUsed(ctx, name) -> number
//   takeSlot(ctx, name, max) -> boolean    one of `max` claims under <state>/<name>/, while any
//                                         is free: a count two ticks at once cannot overrun

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseRecord } from '../gate/lib/folder.mjs';
import { now as timeText } from '../gate/lib/ids.mjs';

export const MINUTE = 60_000;
export const DAY = 86_400_000;
export const ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

export function readText(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

export const names = (dir) => {
  try {
    return readdirSync(dir).sort();
  } catch {
    return [];
  }
};

export function readRecord(dir, path) {
  const text = readText(join(dir, path));
  try {
    const r = text === null ? null : parseRecord(text, path);
    return r && { header: Object.fromEntries(r.header), body: r.body };
  } catch {
    return null;
  }
}

export const readHeader = (dir, path) => readRecord(dir, path)?.header ?? null;

// The text under a body's "## <heading>", to the next heading.
export function section(body, heading) {
  const rows = String(body ?? '').split('\n');
  const at = rows.findIndex((r) => r.trim() === `## ${heading}`);
  if (at < 0) return '';
  const end = rows.findIndex((r, i) => i > at && r.startsWith('## '));
  return rows.slice(at + 1, end < 0 ? undefined : end).join('\n').trim();
}

// Every idea of the folder, its name the first "# " line of its brief or state page.
export function ideasIn(dir) {
  return names(join(dir, 'projects')).flatMap((p) => names(join(dir, 'projects', p, 'ideas'))
    .filter((id) => ID.test(id))
    .map((id) => {
      const path = `projects/${p}/ideas/${id}`;
      const page = ['brief.md', 'state.md'].map((n) => readText(join(dir, path, n)) ?? '')
        .map((t) => /^# (.+)$/m.exec(t)?.[1]?.trim())
        .find(Boolean);
      return { id, name: page ?? id, path };
    }));
}

export const dayKey = (ms) => timeText(new Date(ms)).slice(0, 10);

// The local week, Monday to Sunday, that `ms` falls in.
export function weekOf(ms) {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return { start: d.getTime(), key: dayKey(d.getTime()) };
}

export const queueText = (dir) => readText(join(dir, 'queue.md'));

export const slotsUsed = (ctx, name) => names(join(ctx.state, ...name.split('/'))).length;

export function takeSlot(ctx, name, max) {
  for (let n = 0; n < max; n += 1) {
    if (ctx.claim(`${name}/${n}`)) return true;
  }
  return false;
}
