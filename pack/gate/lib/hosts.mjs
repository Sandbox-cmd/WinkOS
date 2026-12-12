// The table of hosts (stage 5 §3, §5, and its rulings after S5.0): which app the gate talks to,
// by the client name in the app's first protocol message, and what was seen of it. The data is
// pack/kit/hosts.json, never code; this module only reads it, and the check-up may import it.
//   canon(client, tool, input): the app's names turned into the gate's own, so judge() runs
//     unchanged. A name no row matches stays as given: another server's tool, so it is asked.
//   stamps(client): whether a prompt in that app may be kept as the person's words.
//   marked(meta): whether a request's _meta carries an app's mark of the model's own tool call.
//   REQUEST: the key under which the tool channel hands a call its request (mcp.mjs).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PACK = fileURLToPath(new URL('../../', import.meta.url));

// A symbol, which no JSON can carry, so a model can neither forge it nor take it away; a call
// from `wink call`, the person's terminal, has none.
export const REQUEST = Symbol('the request as the tool channel received it');

// The host names a plugin's tools mcp__plugin_<plugin>_<server>__<tool>. The gate reads its own
// plugin and server names from the pack's own files, so renaming the pack cannot make its tools
// look like another server's. Loaded outside a plugin, the server is expected to be named `wink`.
function own() {
  try {
    const plugin = JSON.parse(
      readFileSync(join(PACK, '.claude-plugin', 'plugin.json'), 'utf8')).name;
    const server = Object.keys(
      JSON.parse(readFileSync(join(PACK, '.mcp.json'), 'utf8')).mcpServers)[0];
    return { prefix: `mcp__plugin_${plugin}_${server}__`, server: `plugin:${plugin}:${server}` };
  } catch {
    return { prefix: 'mcp__wink__', server: 'wink' };
  }
}
const OWN = own();
export const OWN_PREFIX = OWN.prefix;

// The rungs, strongest first. `transcript` (S5 §5) is specified and not built, by the rulings
// after S5.0: Claude Code holds three rungs without it. Built, it would log a prompt as pending
// and write said.confirmed once the app's own transcript holds a typed entry with that
// promptId and words. Until then a host whose only rung is transcript keeps no words as the
// person's.
const ORDER = ['hidden', 'marked', 'refused', 'transcript'];
const BUILT = new Set(['hidden', 'marked', 'refused']);

// Read once per process. A table that cannot be read names no host, so no prompt is kept as the
// person's words over the tool channel until it is mended.
let table;
function hosts() {
  if (table) return table;
  try {
    const json = JSON.parse(readFileSync(join(PACK, 'kit', 'hosts.json'), 'utf8'));
    table = Array.isArray(json.hosts) ? json.hosts.filter((e) => e && typeof e === 'object') : [];
  } catch (err) {
    process.stderr.write(`wink: the table of hosts could not be read: ${err.message}\n`);
    table = [];
  }
  return table;
}

// One word is read as a list of one; `none`, or anything not a word, as the empty list.
function rungList(value) {
  if (Array.isArray(value)) return value.filter((r) => typeof r === 'string');
  return typeof value === 'string' && value !== 'none' ? [value] : [];
}

export const entryOf = (client) => (typeof client === 'string'
  ? hosts().find((e) => e.client === client) ?? null
  : null);
export const rungsOf = (client) => rungList(entryOf(client)?.hook_caller);
export const stamps = (client) => rungsOf(client).some((r) => BUILT.has(r));

// Any host's mark counts: a mark only ever refuses, and never proves a call came from a hook.
export function marked(meta) {
  if (!meta || typeof meta !== 'object') return false;
  return hosts().some((e) => typeof e.mark === 'string' && Object.hasOwn(meta, e.mark));
}

// wink_hook is kept from the model wherever some host was seen to hide it, with the mark exactly
// as S5.0's probe listed it. Read by the tool channel's list and by what the run was offered.
const hidden = () => hosts().some((e) => rungList(e.hook_caller).includes('hidden'));
export const hiddenFromModel = (name) => name === 'wink_hook' && hidden();
export function listing(tool) {
  if (!hiddenFromModel(tool.name)) return tool;
  return { ...tool, _meta: { ...tool._meta, ui: { visibility: ['app'] } } };
}

function matches(pattern, name) {
  try {
    return new RegExp(pattern).exec(name);
  } catch {
    return null;
  }
}

// S5 §3: the first row whose `match` holds renames the tool. `own` is one of the gate's own tools
// under the app's prefix; any other `as` is a built-in name, and its `input` names, for each key
// the gate reads, the app's key that carries it (the app's value wins, as it is what the tool
// uses). Where the event names the server (`mcp_server`, its name or the whole object), the gate
// knows its own tools by that, under any prefix.
export function canon(client, tool, input, server) {
  const serverName = typeof server === 'string' ? server : server?.name;
  if (serverName === OWN.server && tool.includes('__')) {
    return { tool: OWN_PREFIX + tool.slice(tool.lastIndexOf('__') + 2), input };
  }
  const rows = Array.isArray(entryOf(client)?.names) ? entryOf(client).names : [];
  for (const row of rows) {
    const hit = matches(row.match, tool);
    if (!hit) continue;
    if (row.as === 'own') return { tool: OWN_PREFIX + tool.slice(hit[0].length), input };
    if (!input || typeof input !== 'object') return { tool: row.as, input };
    const renamed = { ...input };
    for (const [to, from] of Object.entries(row.input ?? {})) {
      if (Object.hasOwn(input, from)) renamed[to] = input[from];
    }
    return { tool: row.as, input: renamed };
  }
  return { tool, input };
}

// What the check-up says of a host (names only): whether the table knows it, the rungs it records,
// the weakest of them that the gate builds (`none` for no such rung), whether its hooks were seen
// to fire, what is not yet read there, and when it was seen.
export function hostReading(client) {
  const entry = entryOf(client);
  const rungs = rungsOf(client);
  const weakest = ORDER.filter((r) => BUILT.has(r) && rungs.includes(r)).at(-1) ?? 'none';
  return {
    client: client ?? null,
    known: Boolean(entry),
    rungs,
    hook_caller: weakest,
    hooks_fire: entry?.hooks_fire ?? null,
    not_yet_read: Array.isArray(entry?.not_yet_read) ? entry.not_yet_read : [],
    seen: typeof entry?.seen === 'string' ? entry.seen : null,
  };
}
