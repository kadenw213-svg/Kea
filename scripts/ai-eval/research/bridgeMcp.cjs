// Research stress test (2026-12-09): a stdio MCP server for Claude Code that forwards tools/list and tools/call to the
// research harness (an HTTP endpoint on 127.0.0.1), where a pipeline step's own tools run: the Web agent's web_open,
// web_click, web_collect, web_done, as Kea's plan route serves them. Usage: node bridgeMcp.cjs <port> <session>.
'use strict';
const http = require('http');
const readline = require('readline');

const [port, session] = process.argv.slice(2);
function call(path, body) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify({ session, ...body }));
    const req = http.request({ host: '127.0.0.1', port: Number(port), path, method: 'POST', headers: { 'content-type': 'application/json', 'content-length': data.length } }, (res) => {
      let s = '';
      res.setEncoding('utf8');
      res.on('data', (d) => (s += d));
      res.on('end', () => {
        try {
          resolve(JSON.parse(s));
        } catch (e) {
          reject(e);
        }
      });
    });
    req.on('error', reject);
    req.end(data);
  });
}
const out = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);
readline.createInterface({ input: process.stdin }).on('line', async (line) => {
  let m;
  try {
    m = JSON.parse(line);
  } catch {
    return;
  }
  if (m.id === undefined) return;
  const reply = (result) => out({ jsonrpc: '2.0', id: m.id, result });
  try {
    if (m.method === 'initialize') return reply({ protocolVersion: m.params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'kea', version: '1.0.0' } });
    if (m.method === 'ping') return reply({});
    if (m.method === 'tools/list') return reply({ tools: (await call('/list', {})).tools });
    if (m.method === 'tools/call') {
      const r = await call('/call', { name: m.params?.name, input: m.params?.arguments || {} });
      return reply({ content: [{ type: 'text', text: String(r.text ?? '') }], ...(r.error ? { isError: true } : {}) });
    }
    out({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `Unknown method ${m.method}` } });
  } catch (e) {
    out({ jsonrpc: '2.0', id: m.id, error: { code: -32603, message: String(e?.message || e) } });
  }
});
