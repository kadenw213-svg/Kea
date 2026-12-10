// A stand-in for Claude Code in stream-json mode, for planWarm.test.mjs: it waits for messages on stdin and answers each
// with init, a streamed word, the answer and a result, as `claude -p --input-format stream-json` does. Every start,
// message and exit is one line in FAKE_WARM_LOG, with this process's id, so a test sees which process answered what.
// FAKE_WARM_MODE (read when it starts): ok (default) | die-idle (exits by itself 80 ms after starting, before any
// message: a crash while it waits) | die-on-message (exits without a word when its message arrives).
'use strict';
const fs = require('fs');
const log = (o) => process.env.FAKE_WARM_LOG && fs.appendFileSync(process.env.FAKE_WARM_LOG, `${JSON.stringify({ pid: process.pid, at: Date.now(), ...o })}\n`);
const mode = process.env.FAKE_WARM_MODE || 'ok';
const args = process.argv.slice(2);
const flag = (k) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : null;
};
log({ ev: 'start', system: flag('--system-prompt'), model: flag('--model'), mode, persist: !args.includes('--no-session-persistence') });
if (mode === 'die-idle') setTimeout(() => (log({ ev: 'exit', why: 'crash' }), process.exit(3)), 80);
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
let n = 0;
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
    const text = (m.message?.content || []).map((b) => b.text || '').join(' ');
    n++;
    log({ ev: 'message', text, n });
    if (mode === 'die-on-message') {
      log({ ev: 'exit', why: 'died on message' });
      process.exit(1);
    }
    const sid = `sess-${process.pid}-${n}`;
    out({ type: 'system', subtype: 'init', session_id: sid, tools: [], mcp_servers: [] });
    out({ type: 'stream_event', session_id: sid, event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Answer' } } });
    out({ type: 'assistant', session_id: sid, message: { id: `m${n}`, content: [{ type: 'text', text: `Answer from ${process.pid} to: ${text}` }], usage: { input_tokens: 3, output_tokens: 4 } } });
    out({ type: 'result', subtype: 'success', session_id: sid, is_error: false, result: `Answer from ${process.pid} to: ${text}`, usage: { input_tokens: 3, output_tokens: 4, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, num_turns: 1 });
  }
});
process.stdin.on('end', () => {
  log({ ev: 'exit', why: 'stdin closed', messages: n });
  // (Claude Code takes a moment to exit after its answer: the warm path doesn't wait for it.)
  setTimeout(() => process.exit(0), 150);
});
