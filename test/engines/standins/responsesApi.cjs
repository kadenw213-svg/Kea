// A stand-in for the OpenAI Responses API, for the engine conformance suite: the real Codex program is pointed here
// (a [model_providers.*] entry in a scratch CODEX_HOME), so it runs with no account and no real AI call. What it
// answers comes from brain.cjs. Kea's tools are in Codex's namespace "mcp__kea"; its own shell is "exec_command".
//   start(port = 0) → Promise<{ url, port, requests, close() }>
'use strict';
const http = require('http');
const { decide, USAGE } = require('./brain.cjs');

const textOf = (item) => (Array.isArray(item.content) ? item.content.map((c) => c.text || '').join('\n') : typeof item.content === 'string' ? item.content : '');
/** The conversation as brain.cjs wants it: the person's latest message, the tool results since, the turns so far. */
function read(body) {
  const input = Array.isArray(body.input) ? body.input : [];
  let last = -1;
  let turns = 0;
  input.forEach((it, i) => {
    if ((it.type === 'message' || it.role) && it.role === 'user' && /SCENARIO:/.test(textOf(it))) {
      last = i;
      turns++;
    }
  });
  const results = input
    .slice(last + 1)
    .filter((it) => /_output$/.test(it.type || ''))
    .map((it) => (typeof it.output === 'string' ? it.output : JSON.stringify(it.output)));
  return { prompt: last >= 0 ? textOf(input[last]) : '', results, turns: Math.max(1, turns) };
}

/** A call of a tool, as the function Codex offers for it; null when it offers none. */
function callFor(body, tool, input) {
  const flat = (body.tools || []).flatMap((t) => (t.type === 'namespace' ? (t.tools || []).map((x) => ({ ...x, namespace: t.name })) : [t]));
  if (tool === '(shell)') {
    const t = flat.find((x) => /^(shell_command|shell|exec_command|local_shell)$/.test(x.name || ''));
    if (!t) return null;
    const args = t.name === 'shell' ? { command: ['powershell.exe', '-Command', input.command] } : t.name === 'exec_command' ? { cmd: input.command } : { command: input.command };
    return { name: t.name, namespace: t.namespace, arguments: JSON.stringify(args) };
  }
  const t = flat.find((x) => x.name === tool && /kea/.test(x.namespace || '')) || flat.find((x) => x.name === tool || x.name === `mcp__kea__${tool}`);
  return t ? { name: t.name, namespace: t.namespace, arguments: JSON.stringify(input) } : null;
}

function start(port = 0) {
  const requests = [];
  let n = 0;
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', async () => {
      let body = {};
      try {
        body = JSON.parse(raw || '{}');
      } catch {}
      if (!/\/responses$/.test(req.url.split('?')[0]) || req.method !== 'POST') return res.writeHead(404, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: { message: 'stand-in: not found' } }));
      const flat = (body.tools || []).flatMap((t) => (t.type === 'namespace' ? (t.tools || []).map((x) => `${t.name}::${x.name}`) : [t.name || t.type]));
      const conv = read(body);
      requests.push({ model: body.model, tools: flat, instructions: String(body.instructions || ''), developer: JSON.stringify((body.input || []).filter((i) => i.role === 'developer')), reasoning: body.reasoning || null, prompt: conv.prompt });
      if (/SCENARIO:quota/.test(conv.prompt)) return res.writeHead(429, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: { type: 'usage_limit_reached', message: 'The usage limit has been reached', plan_type: 'plus', resets_in_seconds: 3600 } }));
      const id = `resp_standin_${++n}`;
      const d = decide(conv);
      const call = d.call ? callFor(body, d.call.tool, d.call.input) : null;
      const pieces = d.say || (call ? null : [`(the stand-in found no function for ${d.call.tool})`]);
      const item = call
        ? { type: 'function_call', id: `fc_${n}`, call_id: `call_${n}`, name: call.name, ...(call.namespace ? { namespace: call.namespace } : {}), arguments: call.arguments, status: 'completed' }
        : { type: 'message', id: `msg_${n}`, role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: pieces.join(''), annotations: [] }] };
      const usage = { input_tokens: USAGE.input, input_tokens_details: { cached_tokens: USAGE.cached }, output_tokens: USAGE.output, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: USAGE.input + USAGE.output };
      const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      send('response.created', { response: { id, status: 'in_progress' } });
      send('response.output_item.added', { output_index: 0, item: { ...item, status: 'in_progress', ...(call ? {} : { content: [] }) } });
      if (!call)
        for (let i = 0; i < pieces.length; i++) {
          // (A pause between the pieces, so an engine that streams shows them apart.)
          if (i) await new Promise((r) => setTimeout(r, 150));
          send('response.output_text.delta', { item_id: item.id, output_index: 0, content_index: 0, delta: pieces[i] });
        }
      send('response.output_item.done', { output_index: 0, item });
      send('response.completed', { response: { id, status: 'completed', output: [item], usage } });
      res.end();
    });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}/v1`, port: server.address().port, requests, close: () => new Promise((r) => (server.closeAllConnections?.(), server.close(r))) })));
}

module.exports = { start, read, callFor };
if (require.main === module) start(Number(process.argv[2]) || 0).then((s) => console.log(s.url));
