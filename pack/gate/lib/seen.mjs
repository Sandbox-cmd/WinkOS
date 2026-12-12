// seen.json, in the state directory: what the host last sent this long-running gate, so the
// check-up can show whether the host's hooks arrive, and under what tool names, without asking
// the model. Names and times only, never a prompt, a tool's input, a token or a path. Rewritten
// whole by the gate (never by `wink call`), with or without a folder; a failed write is ignored.
// Stage 5 §5 adds, names only: `meta_keys`, the request _meta keys each kind of caller sent;
// `hook_fields`, each hook event's non-empty field names; `tool_input_keys`, the input keys of each
// tool in `hook_tools`.

import { join } from 'node:path';
import { writeAtomic } from './anchor.mjs';
import { now } from './ids.mjs';
import { REQUEST, marked } from './hosts.mjs';

const KEEP = 20; // with names of at most 100 characters, the file stays a few kilobytes
const name = (s) => {
  if (typeof s !== 'string' || !s) return null;
  if (/^[\w .:@-]{1,100}$/.test(s)) return s;
  return '(not a plain name)';
};
// a _meta key may hold a slash, as io.modelcontextprotocol/clientInfo does
const metaKey = (s) => (/^[\w .:@/-]{1,100}$/.test(s) ? s : '(not a plain name)');
// newest first, each once
const recent = (list, s) => [s, ...list.filter((x) => x !== s)].slice(0, KEEP);
// a map's newest entry first, at most KEEP of them
const newest = (map, k, v) => Object.fromEntries([
  [k, v],
  ...Object.entries(map).filter(([x]) => x !== k),
].slice(0, KEEP));
// the names of an object's keys whose value is not empty, as a hook sends an absent field as ""
const filled = (o) => (o && typeof o === 'object'
  ? Object.entries(o).filter(([, v]) => v !== '' && v != null).map(([k]) => name(k)).slice(0, KEEP)
  : []);
// a tool's input arrives whole, or from a hook as a JSON string
function inputKeys(input) {
  try {
    return Object.keys(typeof input === 'string' ? JSON.parse(input) : input ?? {})
      .map(name)
      .slice(0, KEEP);
  } catch {
    return [];
  }
}

export function makeSeen(state) {
  const seen = {
    since: now(),
    at: null,
    host: null,
    last_hook_at: null,
    last_hook_event: null,
    hook_tools: [],
    called: [],
    meta_keys: { hook: [], called: [] },
    hook_fields: {},
    tool_input_keys: {},
  };
  // a trace never stops the gate
  const save = () => {
    try {
      seen.at = now();
      writeAtomic(join(state, 'seen.json'), JSON.stringify(seen, null, 2) + '\n');
    } catch {
      /* carry on */
    }
  };
  return {
    connect(client) {
      seen.host = client ? { name: name(client.name), version: name(client.version) } : null;
      save();
    },
    // A call is filed by its request's metadata, never by the event it names: a wink_hook call
    // that carries no app's mark of a model's call, and names its event, came from a hook. Any
    // other call came from the model, so a model calling wink_hook shows in `called`.
    call(tool, input) {
      const meta = input?.[REQUEST]?.meta;
      const keys = meta && typeof meta === 'object' ? Object.keys(meta).map(metaKey) : [];
      const event = tool === 'wink_hook' && !marked(meta) ? name(input?.hook_event_name) : null;
      const caller = event ? 'hook' : 'called';
      seen.meta_keys[caller] = keys.reduce(recent, seen.meta_keys[caller]);
      if (!event) {
        seen.called = recent(seen.called, name(tool));
      } else {
        Object.assign(seen, { last_hook_at: now(), last_hook_event: event });
        seen.hook_fields = newest(seen.hook_fields, event, filled(input));
        if (event === 'PreToolUse') {
          const hooked = name(input.tool_name) ?? '(no tool name)';
          seen.hook_tools = recent(seen.hook_tools, hooked);
          seen.tool_input_keys = newest(seen.tool_input_keys, hooked, inputKeys(input.tool_input));
        }
      }
      save();
    },
  };
}
