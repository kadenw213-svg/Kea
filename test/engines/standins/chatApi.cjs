// A stand-in for an OpenAI-compatible service (Chat Completions, streamed), for the engine conformance suite: the API
// key engine with an OpenAI-compatible connection. What it answers comes from brain.cjs.
//   start(port = 0) → Promise<{ url, port, requests, close() }>   (the connection's address is `${url}/v1`)
'use strict';
const http = require('http');
const { decide, USAGE } = require('./brain.cjs');

const textOf = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter((p) => p && p.type === 'text').map((p) => p.text).join('\n') : '');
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
  const results = messages.slice(last + 1).filter((m) => m.role === 'tool').map((m) => textOf(m.content));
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
      const seen = read(body);
      const system = (body.messages || []).filter((m) => m.role === 'system').map((m) => textOf(m.content)).join('\n');
      requests.push({ url: req.url, auth: String(req.headers.authorization || ''), model: body.model, tools: (body.tools || []).map((t) => t.function && t.function.name), system, turns: (body.messages || []).length, prompt: seen.prompt, stream: body.stream === true });
      if (!/\/chat\/completions/.test(req.url)) return res.writeHead(404, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: { message: 'stand-in: not found' } }));
      if (/SCENARIO:quota/.test(seen.prompt)) return res.writeHead(429, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: { message: 'You exceeded your current quota, please check your plan and billing details.', type: 'insufficient_quota', code: 'insufficient_quota' } }));
      const d = decide(seen);
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const send = (delta, finish = null, usage = undefined) => res.write(`data: ${JSON.stringify({ id: 'chatcmpl-standin', object: 'chat.completion.chunk', model: body.model, choices: [{ index: 0, delta, finish_reason: finish }], ...(usage ? { usage } : {}) })}\n\n`);
      const usage = { prompt_tokens: USAGE.input, completion_tokens: USAGE.output, total_tokens: USAGE.input + USAGE.output, prompt_tokens_details: { cached_tokens: USAGE.cached } };
      if (d.call) {
        send({ role: 'assistant', tool_calls: [{ index: 0, id: `call_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, type: 'function', function: { name: d.call.tool, arguments: '' } }] });
        send({ tool_calls: [{ index: 0, function: { arguments: JSON.stringify(d.call.input || {}) } }] });
        send({}, 'tool_calls', usage);
      } else {
        for (let i = 0; i < d.say.length; i++) {
          if (i) await new Promise((r) => setTimeout(r, 150));
          send({ ...(i ? {} : { role: 'assistant' }), content: d.say[i] });
        }
        send({}, 'stop', usage);
      }
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}`, port: server.address().port, requests, close: () => new Promise((r) => (server.closeAllConnections?.(), server.close(r))) })));
}

module.exports = { start, read };
