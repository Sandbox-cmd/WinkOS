// One voice = one `claude -p` process, started fresh for a turn with the lightest settings that
// work: its own short system prompt, a working folder under the folder it is given (Wink's state
// directory; the system's temporary directory when none is given), project and local settings
// only, no MCP servers, and either no tools at all or, for the scout, web search allowed by name.
// No bypass of any kind; anything else is refused automatically because nobody is there to answer
// a permission prompt. Its environment drops CLAUDECODE and CLAUDE_CODE_ENTRYPOINT, as the
// runner's seat does (pack/run/claude.mjs, seatEnv).
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// One working folder per folder given, made at a voice's first start.
const workDirs = new Map();
export function voiceWorkDir(dir) {
  const key = dir || '';
  if (!workDirs.has(key)) {
    if (dir) mkdirSync(dir, { recursive: true });
    const made = dir
      ? mkdtempSync(join(dir, 'voice-'))
      : mkdtempSync(join(tmpdir(), 'wink-thinking-voices-'));
    workDirs.set(key, made);
  }
  return workDirs.get(key);
}

// The scout searches; the engine itself opens the pages it names (faster, and the quotes are then
// taken from the very words the engine checks). WebFetch stays allowed in principle but unused.
export const SCOUT_TOOLS = ['WebSearch'];

export function claudeArgs({ model, system, tools = [], effort }) {
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json',
    '--verbose',
    '--include-partial-messages', '--model', model, '--setting-sources', 'project,local',
    '--strict-mcp-config', '--no-session-persistence', '--disable-slash-commands',
    '--permission-prompts', 'none', '--system-prompt', system,
    // A voice that thinks silently for ten seconds before its first line feels dead on a live
    // board.
    '--settings', JSON.stringify({ alwaysThinkingEnabled: false }),
    '--tools', tools.length ? tools.join(',') : ''];
  if (tools.length) args.push('--allowed-tools', tools.join(','));
  if (effort) args.push('--effort', effort);
  return args;
}

// The child's environment: this process's, less the two names that mark a Claude Code session,
// then the voice's own settings.
function voiceEnv(env) {
  const out = { ...process.env };
  delete out.CLAUDECODE;
  delete out.CLAUDE_CODE_ENTRYPOINT;
  return {
    ...out,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    MAX_THINKING_TOKENS: '0',
    ...env,
  };
}

// One line of the stream: a stream event, a tool's result, or the end.
function readEvent(o, s) {
  const { cb } = s;
  if (o.type === 'stream_event') {
    const e = o.event;
    if (e.type === 'content_block_start') {
      const block = e.content_block;
      s.blocks.set(e.index, { type: block.type, name: block.name, id: block.id, json: '' });
      if (block.type === 'tool_use') s.toolNames.set(block.id, block.name);
      if (block.type === 'thinking') {
        s.thinkingBlocks++;
        cb.onThinking?.();
      }
    } else if (e.type === 'content_block_delta') {
      if (e.delta.type === 'text_delta') {
        if (!s.firstText) s.firstText = Date.now() - s.t0;
        cb.onText?.(e.delta.text);
      } else if (e.delta.type === 'input_json_delta') {
        const b = s.blocks.get(e.index);
        if (b) b.json += e.delta.partial_json;
      }
    } else if (e.type === 'content_block_stop') {
      const b = s.blocks.get(e.index);
      if (b?.type === 'text') cb.onTextEnd?.();
      if (b?.type === 'tool_use') {
        let input = {};
        try {
          input = JSON.parse(b.json || '{}');
        } catch {}
        cb.onTool?.({ name: b.name, input });
      }
      s.blocks.delete(e.index);
    }
  } else if (o.type === 'user' && o.message?.content && Array.isArray(o.message.content)) {
    for (const c of o.message.content) {
      if (c.type !== 'tool_result') continue;
      const r = o.tool_use_result || {};
      let text = '';
      if (typeof c.content === 'string') text = c.content;
      else if (Array.isArray(c.content)) text = c.content.map(x => x.text || '').join('');
      const name = s.toolNames.get(c.tool_use_id);
      cb.onToolResult?.({ name, url: r.url, code: r.code, text, isError: !!c.is_error });
    }
  } else if (o.type === 'result') {
    s.finish({
      ok: o.subtype === 'success',
      cost: o.total_cost_usd,
      error: o.subtype !== 'success' ? o.subtype : undefined,
    });
    try {
      s.child.stdin.end();
    } catch {}
  }
}

/**
 * Start a voice. Callbacks:
 *  onText(fragment)           text as it streams
 *  onTextEnd()                a text block ended (what is left is a whole line)
 *  onTool({name, input})      a tool call is fully written (before it runs)
 *  onToolResult({name, url, code, text})
 *  onDone({ok, ms, cost, error})
 * dir: the folder the voice's working folder is made in (Wink's state directory).
 */
export function startVoice({
  bin = 'claude', model, system, prompt, tools = [], effort, env = {}, cb, log = () => {}, dir,
}) {
  const args = claudeArgs({ model, system, tools, effort });
  const t0 = Date.now();
  // bin may be a list: a program and its first arguments (the saved cases run a stand-in through
  // node).
  const [cmd, ...pre] = Array.isArray(bin) ? bin : [bin];
  const child = spawn(cmd, [...pre, ...args], {
    cwd: voiceWorkDir(dir),
    stdio: ['pipe', 'pipe', 'pipe'],
    env: voiceEnv(env),
  });
  let buf = '', done = false;
  const s = {
    cb, child, t0, firstText: 0, thinkingBlocks: 0,
    blocks: new Map(), // index -> {type, name, json}
    toolNames: new Map(), // tool_use id -> name
  };
  s.finish = info => {
    if (done) return;
    done = true;
    cb.onDone?.({ ms: Date.now() - t0, firstText: s.firstText, thinkingBlocks: s.thinkingBlocks,
      ...info });
  };

  child.stdin.on('error', () => {});
  const message = { type: 'user', message: { role: 'user', content: prompt } };
  child.stdin.write(JSON.stringify(message) + '\n');

  child.stdout.on('data', d => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      let o;
      try {
        o = JSON.parse(line);
      } catch {
        log(`voice output not JSON: ${line.slice(0, 80)}`);
        continue;
      }
      readEvent(o, s);
    }
  });
  let errText = '';
  child.stderr.on('data', d => {
    errText = (errText + d).slice(-600);
  });
  child.on('error', e => s.finish({ ok: false, error: e.message }));
  child.on('exit', code => {
    cb.onTextEnd?.();
    const error = code ? `exit ${code}: ${errText.trim().slice(-200)}` : undefined;
    s.finish({ ok: code === 0, error });
    cb.onExit?.(code);
  });
  return {
    child,
    kill() {
      if (child.exitCode !== null || child.killed) return;
      try {
        child.kill('SIGTERM');
      } catch {}
      setTimeout(() => {
        if (child.exitCode !== null) return;
        try {
          child.kill('SIGKILL');
        } catch {}
      }, 1500).unref();
    },
    get alive() {
      return child.exitCode === null && !child.killed;
    },
  };
}
