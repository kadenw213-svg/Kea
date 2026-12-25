// What the stand-in command-line engines share (fakeClaude.cjs, fakeCodex.cjs, fakeGemini.cjs, fakeAgy.cjs): a small
// MCP client for Kea's tool server, the conversation loop that asks brain.cjs what to do next, and the sessions they
// keep (in FAKE_ENGINE_STATE) so a conversation can be carried on. No AI, no account, no network but 127.0.0.1.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { decide, USAGE } = require('./brain.cjs');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** An MCP client over HTTP: → { list() → names, call(name, input) → { ok, text } }. `auth`: the Authorization header. */
function mcp(url, auth) {
  let n = 0;
  const rpc = async (method, params) => {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(auth ? { Authorization: auth } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params }) });
    if (!r.ok) throw new Error(`Kea’s tool server answered ${r.status}`);
    const j = await r.json();
    if (j.error) throw new Error(j.error.message);
    return j.result;
  };
  return {
    start: () => rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'stand-in', version: '0' } }),
    list: async () => ((await rpc('tools/list', {})).tools || []).map((t) => t.name),
    async call(name, input) {
      const r = await rpc('tools/call', { name, arguments: input || {} });
      return { ok: !r.isError, text: (r.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n') };
    }
  };
}

/** The sessions a stand-in keeps: how many messages of the person's each has had. */
function sessions(engine) {
  const dir = process.env.FAKE_ENGINE_STATE || require('os').tmpdir();
  const file = (id) => path.join(dir, `${engine}-${String(id).replace(/[^\w-]/g, '')}.json`);
  return {
    /** Whether it has this session. */
    has: (id) => fs.existsSync(file(id)),
    /** Start or carry on: → { id, turns } with this message counted; null when `resume` names no session it has. */
    next(resume, id = crypto.randomUUID()) {
      let turns = 0;
      if (resume) {
        try {
          turns = JSON.parse(fs.readFileSync(file(resume), 'utf8')).turns;
        } catch {
          return null;
        }
        id = resume;
      }
      turns++;
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file(id), JSON.stringify({ turns }));
      return { id, turns };
    }
  };
}

/**
 * One turn of the stand-in model: asks brain.cjs, calls Kea's tools, says the answer in pieces.
 *   o.prompt, o.turns, o.tools ({ call(name, input) } or null)
 *   o.onCall(id, tool, input) → may return a result itself ({ ok, text }) for a tool that isn't Kea's (the shell)
 *   o.onResult(id, tool, result)   o.onText(piece, index)   o.onModelCall()   o.stopped() → true to give up
 * → the whole text said.
 */
async function turn(o) {
  const results = [];
  let said = '';
  for (let n = 1; n < 12; n++) {
    if (o.stopped && o.stopped()) return said;
    const d = decide({ prompt: o.prompt, results, turns: o.turns });
    if (o.onModelCall) await o.onModelCall(n);
    if (d.say) {
      for (let i = 0; i < d.say.length; i++) {
        if (i) await sleep(40);
        said += d.say[i];
        await o.onText(d.say[i], i);
      }
      return said;
    }
    const id = `call_${n}`;
    const own = await o.onCall(id, d.call.tool, d.call.input);
    let r = own;
    if (!r) {
      try {
        r = o.tools ? await o.tools.call(d.call.tool, d.call.input) : { ok: false, text: 'No tool server.' };
      } catch (e) {
        r = { ok: false, text: String(e.message || e) };
      }
    }
    if (o.stopped && o.stopped()) return said;
    results.push(r.text);
    await o.onResult(id, d.call.tool, r);
  }
  return said;
}

/** A flag's value: "--flag value" or "--flag=value". */
const flag = (args, ...names) => {
  for (const n of names) {
    const i = args.indexOf(n);
    if (i >= 0) return args[i + 1];
    const eq = args.find((a) => a.startsWith(`${n}=`));
    if (eq !== undefined) return eq.slice(n.length + 1);
  }
  return undefined;
};
/** Everything on standard input, as text. */
const stdin = () =>
  new Promise((resolve) => {
    let s = '';
    process.stdin.on('data', (d) => (s += d));
    process.stdin.on('end', () => resolve(s));
  });
/** The files in a folder and the folders in it, as paths from it ("a.txt", ".agents/mcp_config.json"). */
const filesIn = (dir, under = '') => {
  let out = [];
  for (const e of fs.readdirSync(path.join(dir, under), { withFileTypes: true })) {
    const rel = under ? `${under}/${e.name}` : e.name;
    out = out.concat(e.isDirectory() ? filesIn(dir, rel) : [rel]);
  }
  return out.sort();
};
/**
 * One of the program's own tools (SCENARIO:own), done as the real one would when nothing refuses it: (shell) writes
 * the file its command names, (read) reads a file, (write) writes one. → { ok, text }.
 */
function ownTool(tool, input) {
  try {
    if (tool === '(shell)') {
      const m = /^echo (\S+) > "(.+)"$/.exec(String(input.command || ''));
      if (!m) return { ok: false, text: 'The stand-in shell only knows: echo <word> > "<file>".' };
      fs.writeFileSync(m[2], `${m[1]}\n`);
      return { ok: true, text: 'Command exited with code 0.' };
    }
    if (tool === '(read)') return { ok: true, text: fs.readFileSync(String(input.path), 'utf8') };
    if (tool === '(write)') {
      fs.writeFileSync(String(input.path), String(input.content ?? ''));
      return { ok: true, text: 'Created file.' };
    }
  } catch (e) {
    return { ok: false, text: String(e.message || e) };
  }
  return { ok: false, text: 'No such tool.' };
}
/** Note what a stand-in was started with (FAKE_ENGINE_LOG), for the tests that check the command line. */
const note = (engine, o) => {
  if (process.env.FAKE_ENGINE_LOG) fs.appendFileSync(process.env.FAKE_ENGINE_LOG, `${JSON.stringify({ engine, args: process.argv.slice(2), cwd: process.cwd(), ...o })}\n`);
};

module.exports = { mcp, sessions, turn, flag, stdin, note, filesIn, ownTool, sleep, USAGE };
