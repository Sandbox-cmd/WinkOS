// The tool channel: newline-delimited JSON-RPC on stdin and stdout, in both protocol revisions
// P0 found the host speaking: the 2026-07-28 `server/discover` probe with a version in each
// request's `_meta`, and the older `initialize` handshake. Only protocol messages go to stdout.

import { createInterface } from 'node:readline';
import { REQUEST, listing } from './hosts.mjs';

export const MODERN = ['2026-07-28'];
export const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const META_VERSION = 'io.modelcontextprotocol/protocolVersion';

// server: { name, version, instructions, list(), call(name, args) -> object, onConnect(client) }.
// A tool's `text(out)`, when it has one, is the text the host reads; otherwise the JSON of `out`.
export function serve(server) {
  const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');
  const reply = (id, result) => send({ jsonrpc: '2.0', id, result });
  const fail = (id, code, message, data) => send({
    jsonrpc: '2.0',
    id,
    error: data ? { code, message, data } : { code, message },
  });
  const info = { name: server.name, version: server.version };
  const done = (r) => ({
    resultType: 'complete',
    ...r,
    _meta: { 'io.modelcontextprotocol/serverInfo': info },
  });
  const listed = () => server.list().map(({ run, text, ...t }) => listing(t));
  let connected = false;
  // the name the app gave in its first message, null when it gave none (stage 5 §3)
  let hostClient = null;

  async function handle(msg) {
    const { id, method, params = {} } = msg;
    if (id === undefined) return; // a notification: nothing to answer
    const asked = params._meta?.[META_VERSION];
    const client = params._meta?.['io.modelcontextprotocol/clientInfo'] ??
      params.clientInfo ??
      null;
    if (!connected) {
      connected = true;
      hostClient = typeof client?.name === 'string' ? client.name : null;
      server.onConnect?.(client);
    }
    if (asked && !MODERN.includes(asked)) {
      return fail(id, -32022, 'Unsupported protocol version', {
        supported: [...MODERN, ...LEGACY],
        requested: asked,
      });
    }
    switch (method) {
      case 'server/discover':
        return reply(id, done({
          supportedVersions: [...MODERN, ...LEGACY],
          capabilities: { tools: {} },
          instructions: server.instructions,
          ttlMs: 60000,
          cacheScope: 'private',
        }));
      case 'initialize': {
        const v = LEGACY.includes(params.protocolVersion) ? params.protocolVersion : LEGACY[0];
        return reply(id, {
          protocolVersion: v,
          capabilities: { tools: {} },
          serverInfo: info,
          instructions: server.instructions,
        });
      }
      case 'ping':
        return reply(id, {});
      case 'tools/list':
        return reply(id, done({ tools: listed(), ttlMs: 60000, cacheScope: 'private' }));
      case 'tools/call': {
        const tool = server.list().find((t) => t.name === params.name);
        if (!tool) return fail(id, -32602, `Unknown tool: ${params.name}`);
        // The call carries its request beside its arguments: the app's name and the request's
        // _meta, where an app marks its model's own calls (stage 5 §5).
        const given = params.arguments ?? {};
        const request = { client: hostClient, meta: params._meta ?? {} };
        const plain = typeof given === 'object' && !Array.isArray(given);
        const args = plain ? { ...given, [REQUEST]: request } : given;
        const out = await server.call(params.name, args);
        const text = tool.text && !out.error ? tool.text(out) : JSON.stringify(out);
        return reply(id, done({
          content: [{ type: 'text', text }],
          structuredContent: out,
          isError: Boolean(out.error),
        }));
      }
      default:
        return fail(id, -32601, `Method not found: ${method}`);
    }
  }

  const inFlight = new Set();
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return fail(null, -32700, 'Parse error');
    }
    const p = handle(msg).catch((err) =>
      process.stderr.write(`wink: the tool channel faulted: ${err.stack ?? err}\n`));
    inFlight.add(p);
    p.finally(() => inFlight.delete(p));
  });
  // stdin closed: the host is done with us, once the calls already begun have answered.
  return new Promise((resolve) => rl.on('close', () =>
    Promise.allSettled([...inFlight]).then(resolve)));
}
