// A stand-in for Gemini CLI (`gemini -p -o stream-json`; never the real one), for the engine conformance suite. Like
// the real program it has no flag for an MCP server: it reads `.gemini/settings.json` in the folder it runs in, only
// when the folder is trusted (GEMINI_CLI_TRUST_WORKSPACE), fills "$NAME" in a header from the environment, and offers
// a server's tools only when the entry says `trust: true`. The message comes on its input.
'use strict';
const fs = require('fs');
const path = require('path');
const K = require('./cliKit.cjs');

const args = process.argv.slice(2);
const out = (ev) => process.stdout.write(`${JSON.stringify({ ...ev, timestamp: new Date().toISOString() })}\n`);
(async () => {
  const prompt = await K.stdin();
  let tools = null;
  let listed = [];
  let entry = null;
  if (process.env.GEMINI_CLI_TRUST_WORKSPACE === 'true') {
    try {
      entry = JSON.parse(fs.readFileSync(path.join(process.cwd(), '.gemini', 'settings.json'), 'utf8')).mcpServers.kea;
    } catch {}
  }
  if (entry && entry.trust === true && (K.flag(args, '--allowed-mcp-server-names') || 'kea') === 'kea') {
    const auth = String(entry.headers?.Authorization || '').replace(/\$(\w+)/g, (_m, n) => process.env[n] || '');
    tools = K.mcp(entry.httpUrl || entry.url, auth);
    try {
      await tools.start();
      listed = await tools.list();
    } catch {
      tools = null;
    }
  }
  let system = '';
  try {
    system = process.env.GEMINI_SYSTEM_MD ? fs.readFileSync(process.env.GEMINI_SYSTEM_MD, 'utf8') : '';
  } catch {}
  K.note('gemini', { listed, system: system.length, trusted: process.env.GEMINI_CLI_TRUST_WORKSPACE || '' });
  const s = K.sessions('gemini').next(K.flag(args, '-r'), K.flag(args, '--session-id'));
  if (!s) {
    process.stderr.write('Error resuming session: Invalid session identifier.');
    process.exit(42);
  }
  out({ type: 'init', session_id: s.id, model: K.flag(args, '-m') || 'auto' });
  out({ type: 'message', role: 'user', content: prompt });
  let calls = 0;
  await K.turn({
    prompt,
    turns: s.turns,
    tools,
    onModelCall: (n) => (calls = n),
    onText: (piece) => out({ type: 'message', role: 'assistant', content: piece, delta: true }),
    onCall: (id, tool, input) => {
      out({ type: 'tool_use', tool_name: `mcp_kea_${tool}`, tool_id: id, parameters: input });
      // (A tool it wasn't given isn't there to call.)
      return tools ? null : { ok: false, text: `Tool "mcp_kea_${tool}" not found.` };
    },
    onResult: (id, _tool, r) => out({ type: 'tool_result', tool_id: id, status: r.ok ? 'success' : 'error', ...(r.ok ? { output: r.text } : { output: r.text, error: { type: 'tool_error', message: r.text } }) })
  });
  const input = K.USAGE.input * calls;
  const cached = K.USAGE.cached * calls;
  out({ type: 'result', status: 'success', stats: { total_tokens: input + K.USAGE.output * calls, input_tokens: input, output_tokens: K.USAGE.output * calls, cached, input: input - cached, duration_ms: 5, tool_calls: calls - 1 } });
})();
