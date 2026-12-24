// A stand-in for Claude Code (never the real one), for the engine conformance suite: it reads the command line Kea
// gives it, connects to Kea's tool server from --mcp-config like the real program, and prints stream-json: an init
// event, words as stream events, tool calls and their results, the plan's usage windows, and a result with usage.
'use strict';
const K = require('./cliKit.cjs');

const args = process.argv.slice(2);
const out = (ev) => process.stdout.write(`${JSON.stringify(ev)}\n`);
// Each line on its input is a message; one that arrives while it works is answered next, in the same session. It
// exits when its input is closed and everything is answered.
let session = null;
let toolsReady = null;
async function answer(prompt) {
  const s = K.sessions('claude').next(session || K.flag(args, '--resume'));
  if (!s) {
    process.stderr.write('No conversation found with session ID');
    process.exit(1);
  }
  session = s.id;
  toolsReady = toolsReady || connect();
  const { tools, listed } = await toolsReady;
  const model = K.flag(args, '--model') || 'claude-opus-5-5';
  const usage = { input_tokens: K.USAGE.input - K.USAGE.cached, output_tokens: K.USAGE.output, cache_read_input_tokens: K.USAGE.cached, cache_creation_input_tokens: 0 };
  out({ type: 'system', subtype: 'init', session_id: s.id, model, tools: listed.map((t) => `mcp__kea__${t}`), mcp_servers: [{ name: 'kea', status: 'connected' }] });
  let calls = 0;
  let msg = '';
  const said = await K.turn({
    prompt,
    turns: s.turns,
    tools,
    onModelCall: (n) => {
      calls = n;
      msg = `msg_${n}`;
      out({ type: 'stream_event', event: { type: 'message_start', message: { id: msg } }, session_id: s.id });
    },
    onText: (piece, i) => {
      if (!i) out({ type: 'stream_event', event: { type: 'content_block_start', index: 0 }, session_id: s.id });
      out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: piece } }, session_id: s.id });
    },
    onCall: (id, tool, toolInput) => void out({ type: 'assistant', message: { id: msg, model, role: 'assistant', content: [{ type: 'tool_use', id, name: `mcp__kea__${tool}`, input: toolInput }], usage }, session_id: s.id }),
    onResult: (id, _tool, r) => out({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: r.text, is_error: !r.ok }] }, session_id: s.id })
  });
  out({ type: 'assistant', message: { id: msg, model, role: 'assistant', content: [{ type: 'text', text: said }], usage }, session_id: s.id });
  const soon = Math.floor(Date.now() / 1000) + 3600;
  if (/SCENARIO:cutoff/.test(prompt)) {
    // The plan's limit ends the turn partway, as Claude Code reports it: the window full, a failed result, exit 1.
    out({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', unifiedWindows: { five_hour: { utilization: 1, resetsAt: soon, status: 'rejected' }, seven_day: { utilization: 0.4, resetsAt: soon + 86400, status: 'allowed' } } } });
    out({ type: 'result', subtype: 'success', is_error: true, result: 'You’ve hit your session limit · resets 3:20pm', session_id: s.id, num_turns: calls, duration_ms: 5, usage: Object.fromEntries(Object.entries(usage).map(([k, v]) => [k, v * calls])) });
    process.exitCode = 1;
    return;
  }
  out({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', unifiedWindows: { five_hour: { utilization: 0.12, resetsAt: soon, status: 'allowed' }, seven_day: { utilization: 0.34, resetsAt: soon + 86400, status: 'allowed' } } } });
  const total = Object.fromEntries(Object.entries(usage).map(([k, v]) => [k, v * calls]));
  out({ type: 'result', subtype: 'success', is_error: false, result: said, session_id: s.id, num_turns: calls, duration_ms: 5, usage: total, modelUsage: { [model]: { inputTokens: total.input_tokens, outputTokens: total.output_tokens, cacheReadInputTokens: total.cache_read_input_tokens, cacheCreationInputTokens: 0 } } });
}
async function connect() {
  let tools = null;
  let listed = [];
  try {
    const kea = JSON.parse(K.flag(args, '--mcp-config')).mcpServers.kea;
    tools = K.mcp(kea.url, kea.headers.Authorization);
    await tools.start();
    listed = await tools.list();
  } catch {}
  K.note('claude', { listed });
  return { tools, listed };
}

const waiting = [];
let working = false;
let closed = false;
async function work() {
  if (working) return;
  working = true;
  while (waiting.length) await answer(waiting.shift());
  working = false;
  if (closed) process.exit(0);
}
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const l = buf.slice(0, i);
    buf = buf.slice(i + 1);
    if (!l.trim()) continue;
    let prompt = '';
    try {
      // ("Which MCP servers do you have", asked by Kea's engine: answered like Claude Code, and not a message.)
      if (JSON.parse(l).type === 'control_request') {
        process.stdout.write(`${JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: JSON.parse(l).request_id, response: { mcpServers: [] } } })}\n`);
        continue;
      }
      const m = JSON.parse(l).message;
      prompt = typeof m.content === 'string' ? m.content : m.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
    } catch {}
    waiting.push(prompt);
    void work();
  }
});
process.stdin.on('end', () => {
  closed = true;
  if (!working) process.exit(0);
});
