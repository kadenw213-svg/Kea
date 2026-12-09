// Office stress test 2026-12-09: one AI request on the owner's own Claude plan (Claude Code, `claude -p`, no API key,
// from an empty folder), with its usage logged. Used by office.mjs for the AI presets inside pipeline runs (as Kea's AI
// would answer them) and for the plan-route probe (as Kea's own-plan route sends a preset: sidebar system prompt,
// web tools).
//   const r = await claudeCall({ model, system, prompt, tools: '' | 'WebSearch,WebFetch', tag, log })
//   r: { text, usage: { input, cacheRead, cacheWrite, output }, turns, toolUses: [{ name, input }], ms, cost }
// Every call appends one JSON line to `log` (a file): the tag, the model, the tokens, turns, tool calls and wall time.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

export class LimitError extends Error {}

function findClaude() {
  if (process.env.CLAUDE_BIN) return process.env.CLAUDE_BIN;
  const home = os.homedir();
  const tries = process.platform === 'win32' ? [path.join(process.env.APPDATA || '', 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'), path.join(home, '.local', 'bin', 'claude.exe')] : [path.join(home, '.local', 'bin', 'claude')];
  for (const f of tries) if (fs.existsSync(f)) return f;
  const w = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['claude'], { encoding: 'utf8' });
  const hit = String(w.stdout || '').split(/\r?\n/).find((l) => l && !/\.cmd$/i.test(l) && fs.existsSync(l));
  if (hit) return hit;
  throw new Error('Claude Code (claude) wasn’t found. Set CLAUDE_BIN.');
}
let bin = null;
function planEnv() {
  const env = { ...process.env, ENABLE_CLAUDEAI_MCP_SERVERS: 'false' };
  for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SSE_PORT']) delete env[k];
  return env;
}

// (At most this many claude processes at once, across every caller in this process.)
let running = 0;
const waiting = [];
export let MAX_AT_ONCE = Number(process.env.OFFICE_PAR || 6);
const slot = () => (running < MAX_AT_ONCE ? (running++, Promise.resolve()) : new Promise((r) => waiting.push(r)).then(() => running++));
const free = () => {
  running--;
  waiting.shift()?.();
};

export async function claudeCall({ model = 'claude-sonnet-5-5', system = '', prompt, tools = '', effort = 'low', tag = '', log = null, timeoutMs = 5 * 60_000 }) {
  await slot();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-office-ai-'));
  const t0 = Date.now();
  try {
    bin ||= findClaude();
    const allowed = tools ? tools : '';
    const args = ['-p', '--output-format', 'stream-json', '--verbose', '--model', model, '--system-prompt', system, '--tools', tools, '--permission-mode', 'dontAsk', '--setting-sources', 'project', '--strict-mcp-config', '--no-session-persistence', ...(allowed ? ['--allowedTools', allowed] : []), ...(effort ? ['--effort', effort] : [])];
    const { out, err } = await new Promise((resolve, reject) => {
      const child = spawn(bin, args, { cwd: dir, env: planEnv(), windowsHide: true });
      let out = '';
      let err = '';
      const timer = setTimeout(() => child.kill(), timeoutMs);
      child.stdout.on('data', (d) => (out += d));
      child.stderr.on('data', (d) => (err += d));
      child.on('error', reject);
      child.on('close', () => (clearTimeout(timer), resolve({ out, err })));
      child.stdin.on('error', () => {});
      child.stdin.end(prompt);
    });
    const events = out.split(/\r?\n/).filter((l) => l.startsWith('{')).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const result = events.filter((e) => e.type === 'result').pop();
    const toolUses = events.filter((e) => e.type === 'assistant').flatMap((e) => (e.message?.content || []).filter((b) => b.type === 'tool_use').map((b) => ({ name: b.name, input: b.input })));
    const all = `${err}\n${result?.result || ''}`;
    if ((!result || result.is_error) && /usage limit|rate limit|limit reached|hit your limit|resets at/i.test(all)) throw new LimitError(all.slice(0, 300));
    if (!result) throw new Error(`Claude Code gave no result: ${(err || out).slice(0, 400)}`);
    const u = result.usage || {};
    const rec = {
      text: String(result.result || ''),
      usage: { input: u.input_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0, output: u.output_tokens || 0 },
      turns: result.num_turns || 1,
      toolUses,
      ms: Date.now() - t0,
      cost: result.total_cost_usd || 0,
      error: result.is_error ? String(result.result || result.subtype) : null
    };
    if (log) fs.appendFileSync(log, `${JSON.stringify({ at: new Date().toISOString(), tag, model, ...rec.usage, turns: rec.turns, tools: toolUses.length, toolNames: toolUses.map((t) => t.name), ms: rec.ms, cost: rec.cost, promptChars: prompt.length, systemChars: system.length })}\n`);
    return rec;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    free();
  }
}

/** Sum a usage log (JSONL) by tag prefix: calls, tokens, turns, tools, wall time, cost. */
export function usageSummary(file, by = (r) => r.tag.split(':')[0]) {
  const rows = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l)) : [];
  const out = {};
  for (const r of rows) {
    const k = by(r);
    const s = (out[k] ||= { calls: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, turns: 0, tools: 0, ms: 0, cost: 0 });
    s.calls++;
    for (const f of ['input', 'cacheRead', 'cacheWrite', 'output', 'turns', 'tools', 'ms', 'cost']) s[f] += r[f] || 0;
  }
  return out;
}
