// The relay helper and one streamed request through it, shared by the AI quality checks.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');

// USD per million tokens (KeaC's price table, server/lib/usage.mjs).
const PRICE = { opus: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 }, sonnet: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 }, haiku: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 } };
const priceOf = (m) => PRICE[/sonnet/.test(m) ? 'sonnet' : /haiku/.test(m) ? 'haiku' : 'opus'];
export const costOf = (m, u) => { const p = priceOf(m); return ((u.input_tokens || 0) * p.input + (u.output_tokens || 0) * p.output + (u.cache_read_input_tokens || 0) * p.cacheRead + (u.cache_creation_input_tokens || 0) * p.cacheWrite) / 1e6; };

/** Starts relayProxy.cjs with Kea's Electron; resolves to its port. */
export function startProxy() {
  // (Electron's own path file, not require('electron'): a test's stand-in may have taken that name.)
  const exe = path.join(root, 'node_modules', 'electron', 'dist', fs.readFileSync(path.join(root, 'node_modules', 'electron', 'path.txt'), 'utf8').trim());
  const child = spawn(exe, [path.join(here, 'relayProxy.cjs')], { stdio: ['ignore', 'pipe', 'pipe'] });
  return new Promise((resolve, reject) => {
    let buf = '';
    child.stdout.on('data', (d) => { buf += d; const m = /PORT (\d+)/.exec(buf); if (m) { const prof = /PROFILE (.+)/.exec(buf)?.[1]?.trim(); resolve({ port: Number(m[1]), stop: () => { child.kill(); if (prof && /kea-eval-profile-/.test(prof)) setTimeout(() => fs.rmSync(prof, { recursive: true, force: true }), 1500); } }); } });
    child.stderr.on('data', (d) => process.stderr.write(d));
    child.on('exit', (c) => reject(new Error(`The relay helper stopped (${c}).`)));
  });
}

/** One streamed request through the helper: the finished message, as the SDK's finalMessage() would give it. */
export async function send(port, params, kind = 'panel') {
  const betas = params.fallbacks ? { 'anthropic-beta': 'server-side-fallback-2026-07-01' } : {};
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`http://127.0.0.1:${port}/v1/messages`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-kea-kind': kind, ...betas }, body: JSON.stringify({ ...params, stream: true }) });
    const body = await res.text();
    if (!res.ok) {
      if (attempt < 3 && [429, 500, 502, 503, 529].includes(res.status) && !/allowance|limit for this month|paused/.test(body)) { await new Promise((r) => setTimeout(r, 4000 * (attempt + 1))); continue; }
      throw new Error(`${res.status}: ${body.slice(0, 400)}`);
    }
    const msg = { content: [], usage: {}, stop_reason: null, model: params.model };
    let failed = null;
    for (const line of body.split('\n')) {
      if (!line.startsWith('data:')) continue;
      let ev; try { ev = JSON.parse(line.slice(5)); } catch { continue; }
      if (ev.type === 'message_start') { msg.model = ev.message.model; Object.assign(msg.usage, ev.message.usage); }
      else if (ev.type === 'content_block_start') msg.content[ev.index] = { ...ev.content_block, ...(ev.content_block.type === 'tool_use' ? { _json: '' } : {}) };
      else if (ev.type === 'content_block_delta') {
        const b = msg.content[ev.index], d = ev.delta;
        if (d.type === 'text_delta') b.text = (b.text || '') + d.text;
        else if (d.type === 'thinking_delta') b.thinking = (b.thinking || '') + d.thinking;
        else if (d.type === 'signature_delta') b.signature = d.signature;
        else if (d.type === 'input_json_delta') b._json += d.partial_json;
      } else if (ev.type === 'message_delta') { msg.stop_reason = ev.delta.stop_reason; Object.assign(msg.usage, Object.fromEntries(Object.entries(ev.usage || {}).filter(([, v]) => v != null))); }
      else if (ev.type === 'error') failed = ev.error?.message || 'stream error';
    }
    if (failed) { if (attempt < 3) continue; throw new Error(failed); }
    for (const b of msg.content) if (b?.type === 'tool_use') { try { b.input = b._json ? JSON.parse(b._json) : {}; } catch { b.input = { __bad: b._json }; } delete b._json; }
    msg.content = msg.content.filter(Boolean);
    return msg;
  }
}

