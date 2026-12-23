// A stand-in for Antigravity CLI (`agy`, print mode with stream-json in and out; never the real one), for the engine
// conformance suite. Like the real program it reads `.agents/mcp_config.json` in the folder it runs in (the header as
// it is written: nothing is filled in from the environment), reaches a server's tools through its own call_mcp_tool,
// refuses one the run's settings don't allow ("mcp(kea/*)"), and takes the message as one line on its input.
'use strict';
const fs = require('fs');
const path = require('path');
const K = require('./cliKit.cjs');

const args = process.argv.slice(2);
const out = (ev) => process.stdout.write(`${JSON.stringify(ev)}\n`);
(async () => {
  const line = (await K.stdin()).split('\n')[0];
  let prompt = '';
  try {
    const m = JSON.parse(line);
    if (m.event !== 'user') throw new Error('stream input message is missing the "event" field');
    prompt = m.message.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
  } catch (e) {
    process.stderr.write(`error: ${e.message}`);
    process.exit(1);
  }
  let tools = null;
  let listed = [];
  try {
    const entry = JSON.parse(fs.readFileSync(path.join(process.cwd(), '.agents', 'mcp_config.json'), 'utf8')).mcpServers.kea;
    tools = K.mcp(entry.serverUrl, entry.headers?.Authorization);
    await tools.start();
    listed = await tools.list();
  } catch {
    tools = null;
  }
  let allowed = [];
  try {
    allowed = JSON.parse(K.flag(args, '--settings') || '{}').permissions.allow || [];
  } catch {}
  let system = '';
  try {
    system = fs.readFileSync(path.join(process.cwd(), 'AGENTS.md'), 'utf8');
  } catch {}
  K.note('agy', { listed, system: system.length, allowed });
  const s = K.sessions('agy').next(K.flag(args, '--conversation'));
  if (!s) {
    out({ event: 'result', result: { conversation_id: '', status: 'ERROR', response: '', error: 'conversation not found' } });
    process.exit(1);
  }
  const conversation_id = s.id;
  const usage = { input_tokens: K.USAGE.input - K.USAGE.cached, output_tokens: K.USAGE.output, thinking_tokens: 0, cache_read_tokens: K.USAGE.cached, total_tokens: K.USAGE.input - K.USAGE.cached + K.USAGE.output };
  out({ event: 'init', conversation_id, init: { cwd: process.cwd(), tools: ['call_mcp_tool'], permission_mode: 'request-review' } });
  out({ event: 'step_update', step_update: { conversation_id, step_index: 0, state: 'DONE', step_type: 'user_input' } });
  let step = 0;
  let calls = 0;
  const denied = [];
  const said = await K.turn({
    prompt,
    turns: s.turns,
    tools,
    onModelCall: (n) => {
      // (The model call before a tool is a step of its own, with its tokens.)
      if (n > 1) out({ event: 'step_update', step_update: { conversation_id, step_index: ++step, state: 'DONE', step_type: 'agent_response', usage } });
      calls = n;
    },
    onText: (piece, i) => {
      if (!i) step++;
      out({ event: 'step_update', step_update: { conversation_id, step_index: step, state: 'ACTIVE', step_type: 'agent_response', text_delta: piece } });
    },
    onCall(_id, tool, input) {
      const tool_info = { name: 'call_mcp_tool', parameters: { Arguments: input, ServerName: 'kea', ToolName: tool } };
      out({ event: 'step_update', step_update: { conversation_id, step_index: ++step, state: 'ACTIVE', step_type: 'tool', tool_name: 'call_mcp_tool', tool_info } });
      if (!allowed.includes('mcp(kea/*)')) {
        denied.push({ action: 'mcp', display_name: 'McpTool' });
        return { ok: false, text: `permission check failed for mcp "kea/${tool}": user denied permission for mcp(kea/${tool})` };
      }
      return null;
    },
    onResult(_id, tool, r) {
      const tool_info = { name: 'call_mcp_tool', parameters: { ServerName: 'kea', ToolName: tool }, ...(r.ok ? { output: r.text } : { error: { type: 'TOOL_ERROR', message: r.text } }) };
      out({ event: 'step_update', step_update: { conversation_id, step_index: step, state: r.ok ? 'DONE' : 'ERROR', step_type: 'tool', tool_name: 'call_mcp_tool', tool_info } });
    }
  });
  out({ event: 'step_update', step_update: { conversation_id, step_index: step, state: 'DONE', step_type: 'agent_response', usage } });
  const total = Object.fromEntries(Object.entries(usage).map(([k, v]) => [k, v * calls]));
  out({ event: 'result', result: { conversation_id, status: 'SUCCESS', response: `${said}\n`, num_turns: s.turns, usage: total, ...(denied.length ? { denied_actions: denied } : {}) } });
})();
