// A tiny MCP server (stdio) for the pipeline builder check: Claude Code calls Kea's real pipeline_* tools on a pipeline
// held here (a stand-in for the pipeline editor), the way Kea's own-plan route serves them, plus ask_person, answered
// from the case's persona. One server per build, started by Claude Code from pipelines.mjs's --mcp-config:
//   node pipeMcp.mjs <spec.json>
// spec: { bundle, flow, lastRun?, persona, state }. After every call the pipeline, the calls and the questions asked
// are written to `state` (JSON).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
globalThis.window = globalThis;
const spec = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const E = require(spec.bundle);
const S = { flow: spec.flow, last: spec.lastRun || null, commits: [], calls: [], asks: [], blocks: [], dryRuns: 0 };
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-pipe-bench-'));
const host = { tabId: 'bench', folder: scratch, ask: async () => ({ files: [] }), opened() {}, onStop() {} };

const access = {
  get: () => S.flow,
  commit: (f, label) => {
    S.flow = f;
    S.commits.push(label);
  },
  run: async () => 'Started. It runs step by step in the pipeline’s tab; checkpoints wait for the person, and the Runs panel shows each step. Check on it with pipeline_run_status.',
  dryRun: async ({ realAi, flow }) => {
    const f = flow || S.flow;
    const errs = E.blocking(E.validate(f));
    if (errs.length) throw new Error(`It can’t run yet: ${errs.map((p) => p.text).join(' ')}`);
    S.dryRuns++;
    const r = await E.executeFlow({ flow: f, execId: `dry${S.dryRuns}`, trigger: 'test', dry: true, dryAi: realAi ? 'stub' : 'stub', host, stopped: () => false, sleep: async () => {} });
    S.last = { id: `dry${S.dryRuns}`, trigger: 'test', dry: true, status: r.status, startedAt: Date.now() - 1000, endedAt: Date.now(), nodes: r.nodes };
    return S.last;
  },
  lastRun: () => S.last,
  history: async () => (S.last ? [S.last] : []),
  saveBlock: async (name, f) => {
    const p = path.join(scratch, `${name.replace(/[^\w -]/g, '')}.keaflow`);
    S.blocks.push({ name, path: p, flow: f });
    return p;
  },
  stepCost: async () => 0.05,
  publish: async () => 'Published.'
};

/** ask_person, answered as the person in the case would (Kea's own wording for the answers). */
function answer(input) {
  const qs = Array.isArray(input?.questions) && input.questions.length ? input.questions.slice(0, 3) : input?.question ? [input] : [];
  if (!qs.length) throw new Error('Give a question to ask.');
  S.asks.push(qs.map((q) => ({ question: String(q.question || ''), choices: q.choices || [] })));
  const persona = String(spec.persona || '').trim();
  const confirm = (q) => (q.choices || []).find((c) => /^(build it|yes|looks good|go ahead|build)/i.test(String(c)));
  const one = (q) => confirm(q) || persona || null;
  if (qs.length === 1) {
    const a = one(qs[0]);
    return a === null ? 'The person skipped this question. Carry on without it, or say what you need and why in your reply.' : `The person answered: ${a}`;
  }
  const answers = qs.map((q, i) => confirm(q) || (i === 0 ? persona || null : persona ? '(see the first answer)' : null));
  if (!answers.some(Boolean)) return 'The person skipped these questions. Use sensible defaults, and say which you chose.';
  return `The person answered:\n${qs.map((q, i) => `${i + 1}. ${q.question} → ${answers[i] ? answers[i] : '(skipped: use a sensible default and say so)'}`).join('\n')}`;
}

const tools = new Map();
for (const t of E.pipelineTools(access)) tools.set(t.name, t);
const ask = E.askTool('bench');
tools.set('ask_person', { name: 'ask_person', description: ask.description, input_schema: ask.input_schema, run: answer });

const writeState = () => fs.writeFileSync(spec.state, JSON.stringify({ flow: S.flow, last: S.last, commits: S.commits, calls: S.calls, asks: S.asks, blocks: S.blocks, dryRuns: S.dryRuns }));
writeState();

const out = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', async (line) => {
  let m;
  try {
    m = JSON.parse(line);
  } catch {
    return;
  }
  if (m.id === undefined) return;
  const reply = (result) => out({ jsonrpc: '2.0', id: m.id, result });
  if (m.method === 'initialize') return reply({ protocolVersion: m.params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'kea', version: '1.0.0' } });
  if (m.method === 'ping') return reply({});
  if (m.method === 'tools/list') return reply({ tools: [...tools.values()].map((t) => ({ name: t.name, description: t.description, inputSchema: t.input_schema })) });
  if (m.method === 'tools/call') {
    const t = tools.get(m.params?.name);
    const input = m.params?.arguments || {};
    let text;
    let isError = false;
    try {
      if (!t) throw new Error(`No tool named ${m.params?.name}.`);
      text = String((await t.run(input)) ?? 'Done.');
    } catch (err) {
      text = String(err?.message || err);
      isError = true;
    }
    // (len: the whole answer's size, for finding the tool outputs that cost the most tokens. 2026-12-09.)
    S.calls.push({ name: m.params?.name, input, ok: !isError, result: text.slice(0, 1500), len: text.length, inLen: JSON.stringify(input).length });
    writeState();
    return reply({ content: [{ type: 'text', text }], ...(isError ? { isError: true } : {}) });
  }
  out({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `Unknown method ${m.method}` } });
});
rl.on('close', () => fs.rmSync(scratch, { recursive: true, force: true }));
