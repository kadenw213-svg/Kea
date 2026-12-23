// A stand-in for Codex's app server (`codex app-server`; never the real one), for the engine conformance suite: the
// same JSON-RPC over its input and output, with Kea's tool server taken from the -c entry and the token from the
// environment variable that entry names, like the real program. It streams the answer, reports tokens and the plan's
// two windows, asks before its own shell command runs, and can be interrupted.
'use strict';
const K = require('./cliKit.cjs');

const args = process.argv.slice(2);
const REPLAY = { totalTokens: 1290, inputTokens: 1234, cachedInputTokens: 1000, outputTokens: 56, reasoningOutputTokens: 0 };
const write = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const note = (method, params) => write({ method, params });
const entry = args.find((a) => a.startsWith('mcp_servers.kea=')) || '';
const url = (/url="([^"]+)"/.exec(entry) || [])[1];
const tokenVar = (/bearer_token_env_var="([^"]+)"/.exec(entry) || [])[1];
const approves = /default_tools_approval_mode="approve"/.test(entry);
const store = K.sessions('codex');
const threads = new Map(); // thread id -> { turns, cwd }
let asked = 0;
const answers = new Map(); // a request of its own -> resolve
let interrupted = false;
let listed = [];

async function runTurn(threadId, turnId, prompt, t) {
  let tools = null;
  if (url) {
    tools = K.mcp(url, `Bearer ${process.env[tokenVar] || ''}`);
    try {
      await tools.start();
      listed = await tools.list();
    } catch {
      tools = null;
    }
  }
  K.note('codex', { listed, config: t.config || null, sandbox: t.sandbox, approvalPolicy: t.approvalPolicy, instructions: (t.developerInstructions || '').length, model: t.model || null, effort: t.effort || null });
  note('turn/started', { threadId, turn: { id: turnId, status: 'inProgress' } });
  const last = { totalTokens: K.USAGE.input + K.USAGE.output, inputTokens: K.USAGE.input, cachedInputTokens: K.USAGE.cached, cacheWriteInputTokens: 0, outputTokens: K.USAGE.output, reasoningOutputTokens: 0 };
  const soon = Math.floor(Date.now() / 1000) + 3600;
  let msg = '';
  const said = await K.turn({
    prompt,
    turns: t.turns,
    tools,
    stopped: () => interrupted,
    onModelCall: (n) => {
      if (n > 1) {
        note('thread/tokenUsage/updated', { threadId, turnId, tokenUsage: { total: last, last, modelContextWindow: 258400 } });
        note('account/rateLimits/updated', { rateLimits: { limitId: 'codex', primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: soon }, secondary: { usedPercent: 34, windowDurationMins: 10080, resetsAt: soon + 86400 }, planType: 'plus', rateLimitReachedType: null } });
      }
      msg = `msg_${n}`;
    },
    onText: (piece, i) => {
      if (!i) note('item/started', { threadId, turnId, item: { type: 'agentMessage', id: msg, text: '' } });
      note('item/agentMessage/delta', { threadId, turnId, itemId: msg, delta: piece });
    },
    async onCall(id, tool, input) {
      if (tool !== '(shell)') {
        note('item/started', { threadId, turnId, item: { type: 'mcpToolCall', id, server: 'kea', tool, status: 'inProgress', arguments: input, result: null, error: null } });
        // (Without "approve" on Kea's server, the real program refuses a tool that changes something.)
        if (!approves) return { ok: false, text: 'MCP tool call requires approval' };
        return null;
      }
      // Its own shell: the app server asks its client first.
      const item = { type: 'commandExecution', id, command: input.command, cwd: t.cwd, status: 'inProgress', aggregatedOutput: null, exitCode: null };
      note('item/started', { threadId, turnId, item });
      const reqId = `ask_${++asked}`;
      const decision = await new Promise((resolve) => {
        answers.set(reqId, resolve);
        write({ id: reqId, method: 'item/commandExecution/requestApproval', params: { kind: 'command', threadId, turnId, itemId: id, command: input.command, cwd: t.cwd } });
      });
      const ok = decision && decision.decision === 'accept';
      note('item/completed', { threadId, turnId, item: { ...item, status: ok ? 'completed' : 'declined', aggregatedOutput: ok ? 'kea-conformance\n' : null, exitCode: ok ? 0 : null } });
      return { ok, text: ok ? 'kea-conformance' : 'exec_command failed: rejected by user' };
    },
    onResult(id, tool, r) {
      if (tool === '(shell)') return;
      note('item/completed', { threadId, turnId, item: { type: 'mcpToolCall', id, server: 'kea', tool, status: r.ok ? 'completed' : 'failed', arguments: {}, result: r.ok ? { content: [{ type: 'text', text: r.text }], structuredContent: null, _meta: null } : null, error: r.ok ? null : { message: r.text } } });
    }
  });
  if (interrupted) return note('turn/completed', { threadId, turn: { id: turnId, status: 'interrupted', error: null } });
  note('item/completed', { threadId, turnId, item: { type: 'agentMessage', id: msg, text: said } });
  note('thread/tokenUsage/updated', { threadId, turnId, tokenUsage: { total: last, last, modelContextWindow: 258400 } });
  note('account/rateLimits/updated', { rateLimits: { limitId: 'codex', primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: soon }, secondary: { usedPercent: 34, windowDurationMins: 10080, resetsAt: soon + 86400 }, planType: 'plus', rateLimitReachedType: null } });
  note('turn/completed', { threadId, turn: { id: turnId, status: 'completed', error: null } });
}

function handle(m) {
  // An answer to a question of its own.
  if (m.id !== undefined && !m.method) return answers.get(m.id)?.(m.result);
  const ok = (result) => write({ id: m.id, result });
  const p = m.params || {};
  if (m.method === 'initialize') return ok({ userAgent: 'stand-in', platformOs: process.platform });
  if (m.method === 'initialized') return;
  if (m.method === 'config/read') return ok({ config: { model: 'stand-in-model', mcp_servers: { theirs: { command: 'x' }, kea: { url: 'x' } } } });
  if (m.method === 'model/list') return ok({ data: [{ id: 'stand-in-model', displayName: 'Stand-in', hidden: false, supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'high' }], defaultReasoningEffort: 'low', inputModalities: ['text', 'image'], isDefault: true }], nextCursor: null });
  if (m.method === 'account/rateLimits/read') return ok({ rateLimits: { limitId: 'codex', primary: { usedPercent: 50, windowDurationMins: 300, resetsAt: 1 }, secondary: null, planType: 'plus' } });
  if (m.method === 'thread/start' || m.method === 'thread/resume' || m.method === 'thread/fork') {
    const s = m.method === 'thread/start' ? { id: require('crypto').randomUUID() } : { id: p.threadId };
    threads.set(s.id, { ...p, resume: m.method !== 'thread/start' });
    // (As the real one does: a conversation carried on repeats its last call's count before the turn.)
    if (m.method !== 'thread/start' && store.has(p.threadId)) note('thread/tokenUsage/updated', { threadId: s.id, turnId: null, tokenUsage: { total: REPLAY, last: REPLAY, modelContextWindow: 258400 } });
    return ok({ thread: { id: s.id }, model: p.model || 'stand-in-model' });
  }
  if (m.method === 'turn/start') {
    const t = threads.get(p.threadId);
    if (!t) return write({ id: m.id, error: { code: -32600, message: `thread not found: ${p.threadId}` } });
    const s = store.next(t.resume ? p.threadId : null, p.threadId);
    if (!s) return write({ id: m.id, error: { code: -32600, message: `no rollout found for thread id ${p.threadId}` } });
    t.resume = true; // (another turn in this program carries the same thread on)
    interrupted = false;
    const turnId = `turn_${s.turns}`;
    ok({ turn: { id: turnId, status: 'inProgress' } });
    const prompt = (p.input || []).filter((i) => i.type === 'text').map((i) => i.text).join('\n');
    return void runTurn(p.threadId, turnId, prompt, { ...t, turns: s.turns, effort: p.effort });
  }
  if (m.method === 'turn/interrupt') {
    interrupted = true;
    return ok({});
  }
  if (m.id !== undefined) write({ id: m.id, error: { code: -32601, message: `Method not found: ${m.method}` } });
}

let buf = '';
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const l = buf.slice(0, i);
    buf = buf.slice(i + 1);
    try {
      handle(JSON.parse(l));
    } catch {}
  }
});
process.stdin.on('end', () => process.exit(0));
