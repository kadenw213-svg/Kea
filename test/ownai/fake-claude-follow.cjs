// A stand-in for Claude Code in stream-json mode, for followUps.test.mjs: a chat's run that takes more messages while
// it works. Each message takes FAKE_FOLLOW_MS to answer. FAKE_FOLLOW_MODE: each (default: a message that arrives
// while it works is answered in a turn of its own, after the first) | absorb (it is read into the turn under way:
// one answer and one result for both) | hang (never answers). FAKE_FOLLOW_QUEUED=1: each result says how many messages
// still wait for a turn of their own (queued_turn_count), as Claude Code 2.1.357 does.
// It answers "which MCP servers do you have" (a control request) like Claude Code: FAKE_FOLLOW_SERVERS is the list (JSON:
// [{ name, status }]), each "pending" until FAKE_FOLLOW_SERVERS_MS after it started. FAKE_FOLLOW_DEAF=1: it never answers that.
'use strict';
const fs = require('fs');
const log = (o) => process.env.FAKE_FOLLOW_LOG && fs.appendFileSync(process.env.FAKE_FOLLOW_LOG, `${JSON.stringify({ pid: process.pid, at: Date.now(), ...o })}\n`);
const mode = process.env.FAKE_FOLLOW_MODE || 'each';
const ms = Number(process.env.FAKE_FOLLOW_MS) || 150;
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const sid = `sess-${process.pid}`;
const born = Date.now();
const servers = () => JSON.parse(process.env.FAKE_FOLLOW_SERVERS || '[]').map((x) => ({ ...x, status: Date.now() - born < (Number(process.env.FAKE_FOLLOW_SERVERS_MS) || 0) ? 'pending' : x.status }));
const queue = [];
let working = false;
let closed = false;
let turn = 0;
log({ ev: 'start' });
function work() {
  if (working || !queue.length) return closed && !working && setTimeout(() => process.exit(0), 20);
  working = true;
  const first = queue.shift();
  turn++;
  out({ type: 'system', subtype: 'init', session_id: sid, tools: [], mcp_servers: servers() });
  if (mode === 'hang') return;
  setTimeout(() => {
    const texts = [first, ...(mode === 'absorb' ? queue.splice(0) : [])];
    const answer = `Answer ${turn} to: ${texts.join(' + ')}`;
    out({ type: 'assistant', session_id: sid, message: { id: `m${turn}`, content: [{ type: 'text', text: answer }], usage: { input_tokens: 10, output_tokens: 5 } } });
    out({ type: 'result', subtype: 'success', session_id: sid, is_error: false, result: answer, num_turns: 1, usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 2, cache_creation_input_tokens: 1 }, ...(process.env.FAKE_FOLLOW_QUEUED === '1' ? { queued_turn_count: queue.length } : {}) });
    log({ ev: 'result', turn, texts });
    working = false;
    work();
  }, ms);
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
    const m = JSON.parse(l);
    if (m.type === 'control_request') {
      if (process.env.FAKE_FOLLOW_DEAF !== '1') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { mcpServers: servers() } } });
      continue;
    }
    const text = (m.message?.content || []).map((b) => b.text || '').join(' ');
    log({ ev: 'message', text, servers: servers().map((x) => x.status) });
    queue.push(text);
    work();
  }
});
process.stdin.on('end', () => {
  log({ ev: 'stdin closed', turn });
  closed = true;
  work();
});
