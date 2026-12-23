// A stand-in for Anthropic's Messages API, streamed, for the engine conformance suite: the API key engine with a
// Claude connection (POST /v1/messages, x-api-key) and the Kea account engine, whose relay speaks the same API
// (POST /v1/ai/v1/messages, a bearer token and Kea's labels). What it answers comes from brain.cjs.
//   SCENARIO:quota   429 in the relay's own words (the allowance is used up) or Anthropic's (a rate limit)
//   start(port = 0) → Promise<{ url, port, requests, close() }>
'use strict';
const http = require('http');
const { decide, USAGE } = require('./brain.cjs');

const textOf = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter((b) => b && b.type === 'text').map((b) => b.text).join('\n') : '');
/** The conversation as brain.cjs wants it: the person's latest message, the tool results since, the turns so far. */
function read(body) {
  const messages = body.messages || [];
  let last = -1;
  let turns = 0;
  messages.forEach((m, i) => {
    if (m.role === 'user' && /SCENARIO:/.test(textOf(m.content))) {
      last = i;
      turns++;
    }
  });
  const results = [];
  for (const m of messages.slice(last + 1)) for (const b of Array.isArray(m.content) ? m.content : []) if (b.type === 'tool_result') results.push(textOf(b.content));
  return { prompt: last >= 0 ? textOf(messages[last].content) : '', results, turns: Math.max(1, turns) };
}

function start(port = 0) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', async () => {
      let body = {};
      try {
        body = JSON.parse(raw || '{}');
      } catch {}
      const relay = req.url.startsWith('/v1/ai/');
      const seen = read(body);
      requests.push({ url: req.url, relay, auth: String(req.headers.authorization || ''), key: String(req.headers['x-api-key'] || ''), kind: String(req.headers['x-kea-kind'] || ''), feature: String(req.headers['x-kea-feature'] || ''), model: body.model, effort: body.output_config && body.output_config.effort, tools: (body.tools || []).map((t) => t.name), system: typeof body.system === 'string' ? body.system : JSON.stringify(body.system || ''), turns: (body.messages || []).length, prompt: seen.prompt, stream: body.stream === true });
      if (!/\/v1\/messages/.test(req.url)) return res.writeHead(404, { 'Content-Type': 'application/json' }).end(JSON.stringify({ type: 'error', error: { type: 'not_found_error', message: 'stand-in: not found' } }));
      if (relay && !/^Bearer .+/.test(String(req.headers.authorization || ''))) return res.writeHead(401, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'Sign in to your Kea account.', code: 'signin' }));
      if (/SCENARIO:quota/.test(seen.prompt))
        return res.writeHead(429, { 'Content-Type': 'application/json' }).end(JSON.stringify(relay ? { error: 'You’ve used today’s AI allowance. It starts again tomorrow.', code: 'allowance' } : { type: 'error', error: { type: 'rate_limit_error', message: 'This request would exceed your organization’s rate limit.' } }));
      const d = decide(seen);
      const usage = { input_tokens: USAGE.input - USAGE.cached, cache_read_input_tokens: USAGE.cached, cache_creation_input_tokens: 0, output_tokens: USAGE.output };
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      send('message_start', { message: { id: 'msg_standin', type: 'message', role: 'assistant', model: body.model || 'stand-in', content: [], stop_reason: null, stop_sequence: null, usage: { ...usage, output_tokens: 0 } } });
      if (d.call) {
        send('content_block_start', { index: 0, content_block: { type: 'tool_use', id: `toolu_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: d.call.tool, input: {} } });
        send('content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify(d.call.input || {}) } });
        send('content_block_stop', { index: 0 });
      } else {
        send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
        for (let i = 0; i < d.say.length; i++) {
          // (A pause between the pieces, so an engine that streams shows them apart.)
          if (i) await new Promise((r) => setTimeout(r, 150));
          send('content_block_delta', { index: 0, delta: { type: 'text_delta', text: d.say[i] } });
        }
        send('content_block_stop', { index: 0 });
      }
      send('message_delta', { delta: { stop_reason: d.call ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: USAGE.output } });
      send('message_stop', {});
      res.end();
    });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}`, port: server.address().port, requests, close: () => new Promise((r) => (server.closeAllConnections?.(), server.close(r))) })));
}

module.exports = { start, read };
