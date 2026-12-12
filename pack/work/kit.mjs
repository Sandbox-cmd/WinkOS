// The kit's share of the always-loaded text (S1 §4, §6): the character on a session's first
// prompt, and the sizes the check-up counts.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readAll } from '../gate/lib/log.mjs';

const read = (file) => { try { return readFileSync(file, 'utf8'); } catch { return ''; } };
const count = (s) => [...s].length;
// A record's body is every byte after its header's closing --- line; a file with no header is all
// body.
const body = (text) => (text.startsWith('---\n') && text.indexOf('\n---', 3) > 0
  ? text.slice(text.indexOf('\n---', 3) + 4).replace(/^[^\n]*\n?/, '')
  : text);
// counted untrimmed, as kit.test.mjs counts it; sent trimmed
const character = (dir) => body(read(join(dir, 'kit', 'character.md')));
// a one-line YAML value
const scalar = (v) => {
  if (/^".*"$/.test(v)) return JSON.parse(v);
  if (/^'.*'$/.test(v)) return v.slice(1, -1).replace(/''/g, "'");
  return v;
};

// Called just after the gate logged a prompt's `said` line: the character when that line is the
// session's first, found in the log so a restarted gate does not send it twice.
export function firstPrompt({ folder, session, said } = {}) {
  if (!folder || !said) return null;
  const first = readAll(folder).find((l) => l.kind === 'said' && l.body?.session === session);
  return (first?.id === said && character(folder).trim()) || null;
}

// Each skill description (the pack's, which the host loads) and the character (the folder's when
// there is one), with their caps.
export function kitCounts({ pack, folder } = {}) {
  const method = join(pack, 'kit', 'method');
  const names = existsSync(method)
    ? readdirSync(method, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort()
    : [];
  const skills = names.map((name) => ({
    name,
    cap: 400,
    chars: count(scalar(
      /^description:[ \t]*(.*)$/m.exec(read(join(method, name, 'SKILL.md')))?.[1].trim() ?? '',
    )),
  }));
  return {
    skills,
    character: {
      chars: count(character(folder && existsSync(join(folder, 'kit')) ? folder : pack)),
      cap: 1500,
    },
  };
}
