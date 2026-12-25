// A stand-in for the Gemini API (generativelanguage), for the engine conformance suite: the real Gemini CLI and
// Antigravity CLI are pointed here with GOOGLE_GEMINI_BASE_URL, so they run with no account and no real AI call.
// What it answers comes from brain.cjs. Kea's tools are found by how each CLI names them:
//   Gemini CLI        a function "mcp_kea_<tool>"
//   Antigravity CLI   its own function "call_mcp_tool" with { ServerName, ToolName, Arguments }
// The API key engine with a Gemini connection calls Kea's tools by their own names. For it, the free plan's limits:
//   SCENARIO:minute   the first request of the turn is refused 429 as over the per-minute allowance, with the wait
//                     Gemini names (1 second here); the next one answers
//   SCENARIO:day      429: the day's allowance is used up
//   start(port = 0, { dump }) → Promise<{ url, port, requests, close() }>
'use strict';
const http = require('http');
const fs = require('fs');
const { decide, ownCalls, USAGE } = require('./brain.cjs');

const usage = { promptTokenCount: USAGE.input, candidatesTokenCount: USAGE.output, totalTokenCount: USAGE.input + USAGE.output, cachedContentTokenCount: USAGE.cached, thoughtsTokenCount: 0 };
const chunk = (parts, finish) => ({ candidates: [{ content: { role: 'model', parts }, index: 0, ...(finish ? { finishReason: 'STOP' } : {}) }], ...(finish ? { usageMetadata: usage } : {}), modelVersion: 'stand-in', responseId: 'stand-in-1' });

/** The conversation as brain.cjs wants it: the person's latest message, the tool results since, the turns so far. */
function read(body) {
  const contents = body.contents || [];
  const texts = (c) => (c.parts || []).filter((p) => typeof p.text === 'string').map((p) => p.text).join('\n');
  let last = -1;
  let turns = 0;
  contents.forEach((c, i) => {
    if (c.role === 'user' && /SCENARIO:/.test(texts(c))) {
      last = i;
      turns++;
    }
  });
  const results = [];
  for (const c of contents.slice(last + 1)) for (const p of c.parts || []) if (p.functionResponse) results.push(typeof p.functionResponse.response === 'string' ? p.functionResponse.response : JSON.stringify(p.functionResponse.response));
  return { prompt: last >= 0 ? texts(contents[last]) : '', results, turns: Math.max(1, turns) };
}

/** A call of one of Kea's tools, as the function this CLI offers for it; null when it offers none. */
function callFor(body, tool, input) {
  const decls = (body.tools || []).flatMap((t) => t.functionDeclarations || []);
  const direct = decls.find((f) => f.name === `mcp_kea_${tool}` || f.name === tool);
  if (direct) return { name: direct.name, args: input };
  const meta = decls.find((f) => f.name === 'call_mcp_tool');
  if (meta) {
    const props = Object.keys((meta.parameters || meta.parametersJsonSchema || {}).properties || {});
    const key = (re, d) => props.find((p) => re.test(p)) || d;
    return { name: 'call_mcp_tool', args: { [key(/server/i, 'ServerName')]: 'kea', [key(/tool/i, 'ToolName')]: tool, [key(/arg|input|param/i, 'Arguments')]: input } };
  }
  return null;
}

/**
 * One of the program's own tools (SCENARIO:own), as the function this CLI offers for it; null when it offers none.
 * Gemini CLI: run_shell_command, read_file, write_file. Antigravity CLI: run_command, read_file, write_file.
 */
function ownCallFor(body, tool, input) {
  const decls = (body.tools || []).flatMap((t) => t.functionDeclarations || []);
  const has = (name) => decls.some((f) => f.name === name);
  const props = (name) => Object.keys((((decls.find((f) => f.name === name) || {}).parameters || (decls.find((f) => f.name === name) || {}).parametersJsonSchema || {}).properties) || {});
  if (tool === '(shell)') return has('run_command') ? { name: 'run_command', args: { CommandLine: input.command, WaitMsBeforeAsync: 5000, toolSummary: 'Write a file' } } : has('run_shell_command') ? { name: 'run_shell_command', args: { command: input.command, description: 'Write a file' } } : null;
  if (tool === '(read)') return has('read_file') ? { name: 'read_file', args: props('read_file').includes('Path') ? { Path: input.path } : { file_path: input.path } } : null;
  if (tool === '(write)') return has('write_file') ? { name: 'write_file', args: props('write_file').includes('Path') ? { Path: input.path, Content: input.content } : { file_path: input.path, content: input.content } } : null;
  return null;
}

function answer(body) {
  const seen = read(body);
  if (/SCENARIO:own/.test(seen.prompt)) {
    // (Only the own tools this CLI offers are asked for, one after another; then what each answered.)
    const offered = ownCalls(seen.prompt).map((c) => ownCallFor(body, c.tool, c.input)).filter(Boolean);
    if (seen.results.length < offered.length) return [chunk([{ functionCall: offered[seen.results.length] }], true)];
    return [chunk([{ text: `Own tools offered: ${offered.map((c) => c.name).join(', ') || 'none'}. Answered: ${seen.results.map((r) => String(r).slice(0, 300)).join(' | ')}` }], true)];
  }
  const d = decide(seen);
  if (d.call) {
    const c = callFor(body, d.call.tool, d.call.input);
    return c ? [chunk([{ functionCall: c }], true)] : [chunk([{ text: `(the stand-in found no function for ${d.call.tool})` }], true)];
  }
  return d.say.map((text, i) => chunk([{ text }], i === d.say.length - 1));
}

function start(port = 0, o = {}) {
  const requests = [];
  const refused = new Set(); // SCENARIO:minute prompts already refused once
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', async () => {
      let body = {};
      try {
        body = JSON.parse(raw || '{}');
      } catch {}
      const names = (body.tools || []).flatMap((t) => (t.functionDeclarations || []).map((f) => f.name));
      requests.push({ url: req.url.replace(/key=[^&]+/, 'key=…'), tools: names, system: JSON.stringify(body.systemInstruction || ''), turns: (body.contents || []).length, prompt: read(body).prompt });
      if ((o.dump || process.env.FAKE_API_DUMP) && /:streamGenerateContent/.test(req.url)) fs.appendFileSync(o.dump || process.env.FAKE_API_DUMP, `${JSON.stringify(body)}\n`);
      if (/:streamGenerateContent/.test(req.url)) {
        const seen = read(body);
        const quota = (id, value, retry) => res.writeHead(429, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: { code: 429, message: `You exceeded your current quota, please check your plan and billing details. * Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: ${value}${retry ? `\nPlease retry in ${retry}.` : ''}`, status: 'RESOURCE_EXHAUSTED', details: [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaMetric: 'generativelanguage.googleapis.com/generate_content_free_tier_requests', quotaId: id, quotaDimensions: { location: 'global', model: 'stand-in' }, quotaValue: String(value) }] }, ...(retry ? [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: retry }] : [])] } }));
        if (/SCENARIO:day/.test(seen.prompt)) return quota('GenerateRequestsPerDayPerProjectPerModel-FreeTier', 250, '');
        if (/SCENARIO:minute/.test(seen.prompt) && !refused.has(seen.prompt)) {
          refused.add(seen.prompt);
          return quota('GenerateRequestsPerMinutePerProjectPerModel-FreeTier', 10, '1s');
        }
        if (/SCENARIO:quota/.test(seen.prompt)) return res.writeHead(429, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: { code: 429, message: 'Quota exceeded for quota metric. You exceeded your current quota.', status: 'RESOURCE_EXHAUSTED' } }));
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const chunks = answer(body);
        for (let i = 0; i < chunks.length; i++) {
          // (A pause between the pieces, so an engine that streams shows them apart.)
          if (i) await new Promise((r) => setTimeout(r, 150));
          res.write(`data: ${JSON.stringify(chunks[i])}\n\n`);
        }
        return res.end();
      }
      if (/:countTokens/.test(req.url)) return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ totalTokens: USAGE.input }));
      if (/:generateContent/.test(req.url)) {
        // (A side call that wants JSON, a routing or next-speaker check: an empty object.)
        const out = body.generationConfig?.responseMimeType === 'application/json' ? chunk([{ text: '{}' }], true) : answer(body).pop();
        return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(out));
      }
      res.writeHead(404, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: { code: 404, message: 'stand-in: not found', status: 'NOT_FOUND' } }));
    });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}`, port: server.address().port, requests, close: () => new Promise((r) => (server.closeAllConnections?.(), server.close(r))) })));
}

module.exports = { start, read, callFor, ownCallFor };
if (require.main === module) start(Number(process.argv[2]) || 0, { dump: process.argv[3] }).then((s) => console.log(s.url));
