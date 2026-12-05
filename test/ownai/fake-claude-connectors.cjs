// A stand-in for Claude Code on the person's own plan (never the real one), for test/ownai/connectors.test.mjs: notes
// its arguments, the connector environment switch and the permission settings file it was given in FAKE_CLAUDE_LOG
// (the file is removed after the run), then answers like Claude Code: an init event listing MCP servers, a step that
// calls a connector tool and one of Kea's, and a result with usage. FAKE_CLAUDE_FAIL: no result, that text on stderr.
const fs = require('fs');

const args = process.argv.slice(2);
const at = (f) => (args.indexOf(f) >= 0 ? args[args.indexOf(f) + 1] : undefined);
const model = at('--model') || 'claude-opus-5-5';
const out = (ev) => process.stdout.write(`${JSON.stringify(ev)}\n`);
let input = '';
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  let perms = null;
  try {
    perms = at('--settings') ? JSON.parse(fs.readFileSync(at('--settings'), 'utf8')) : null;
  } catch {}
  if (process.env.FAKE_CLAUDE_LOG) fs.appendFileSync(process.env.FAKE_CLAUDE_LOG, `${JSON.stringify({ args, perms, claudeAi: process.env.ENABLE_CLAUDEAI_MCP_SERVERS ?? null, apiKey: !!process.env.ANTHROPIC_API_KEY })}\n`);
  if (process.env.FAKE_CLAUDE_FAIL) {
    process.stderr.write(process.env.FAKE_CLAUDE_FAIL);
    process.exit(1);
  }
  out({ type: 'system', subtype: 'init', session_id: 's1', model, tools: ['mcp__kea__read_document', 'mcp__claude_ai_Gmail__search_threads'], mcp_servers: [{ name: 'kea', status: 'connected' }, { name: 'claude.ai Gmail', status: 'connected' }, { name: 'claude.ai Notion', status: 'needs-auth' }, { name: 'my-private-notes', status: 'connected' }] });
  out({ type: 'assistant', message: { id: 'm1', model, role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'mcp__claude_ai_Gmail__search_threads', input: { query: 'SECRET-QUERY from the person' } }, { type: 'tool_use', id: 't2', name: 'mcp__my-private-notes__get_page', input: { id: 'SECRET-PAGE' } }] }, session_id: 's1' });
  out({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'SECRET-EMAIL-BODY' }] }, session_id: 's1' });
  out({ type: 'assistant', message: { id: 'm2', model, role: 'assistant', content: [{ type: 'text', text: 'SECRET-ANSWER text' }] }, session_id: 's1' });
  out({ type: 'result', subtype: 'success', is_error: false, result: 'SECRET-ANSWER text', session_id: 's1', num_turns: 2, duration_ms: 4200, usage: { input_tokens: 900, output_tokens: 120, cache_read_input_tokens: 5000, cache_creation_input_tokens: 300 }, modelUsage: { [model]: { inputTokens: 900, outputTokens: 120, cacheReadInputTokens: 5000, cacheCreationInputTokens: 300 } } });
});
