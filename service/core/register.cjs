// Getting Kea into Claude Code after the installer ran, so both ways of installing end in the same place: the kea
// plugin installed for this user.
//   1. The plugin is already there: nothing to do.
//   2. Add this repository as a plugin marketplace and install the plugin from it.
//   3. If that can't be done (no network, no git): add Kea's MCP server to Claude Code directly, run by the
//      service's own program, and try the plugin again the next time the service starts.
// When the plugin is in, a directly added server is taken out again, so Claude never has the tools twice.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const MARKETPLACE = 'kadenw213-svg/kea';

/** Where Claude Code's program is: on the PATH, or where its installers put it. '' when it isn't on this PC. */
function findClaude({ env = process.env, exists = (f) => fs.existsSync(f) } = {}) {
  const names = ['claude.exe', 'claude.cmd', 'claude.bat'];
  const dirs = [...String(env.PATH || env.Path || '').split(path.delimiter), path.join(os.homedir(), '.local', 'bin'), path.join(env.APPDATA || '', 'npm'), path.join(env.LOCALAPPDATA || '', 'Programs', 'claude')].filter(Boolean);
  for (const d of dirs) for (const n of names) if (exists(path.join(d, n))) return path.join(d, n);
  return '';
}

/** Run Claude Code's program with arguments. → { code, out }. */
function runClaude(claude, args, { timeout = 120_000 } = {}) {
  return new Promise((resolve) => {
    const { spawn } = require('child_process');
    // (A .cmd needs cmd to run it.)
    const viaCmd = /\.(cmd|bat)$/i.test(claude);
    const p = spawn(viaCmd ? 'cmd.exe' : claude, viaCmd ? ['/d', '/c', claude, ...args] : args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    const t = setTimeout(() => p.kill(), timeout);
    p.once('error', (e) => (clearTimeout(t), resolve({ code: -1, out: String(e.message) })));
    p.once('exit', (code) => (clearTimeout(t), resolve({ code: code === null ? -1 : code, out })));
  });
}

/**
 * opts: { exe: the service's program, bridge: bridge.cjs beside it, stateFile, marketplace?, claude?, run?, log? }
 * → { state: 'plugin' | 'mcp' | 'no-claude' | 'failed', detail }
 */
async function register(opts) {
  const log = opts.log || (() => {});
  const claude = opts.claude !== undefined ? opts.claude : findClaude();
  if (!claude) return { state: 'no-claude', detail: 'Claude Code isn’t on this PC yet.' };
  const run = opts.run || ((args) => runClaude(claude, args));
  const state = (() => {
    try {
      return JSON.parse(fs.readFileSync(opts.stateFile, 'utf8'));
    } catch {
      return {};
    }
  })();
  const save = (s) => {
    try {
      fs.writeFileSync(opts.stateFile, JSON.stringify({ ...state, ...s, at: new Date().toISOString() }));
    } catch {}
    Object.assign(state, s);
  };
  const hasPlugin = async () => {
    const r = await run(['plugin', 'list', '--json']);
    if (r.code !== 0) return false;
    try {
      const list = JSON.parse(r.out.slice(r.out.indexOf('[')));
      return list.some((p) => /^kea@/.test(String(p.id || p.name || '')) && p.enabled !== false);
    } catch {
      return /"kea@/.test(r.out);
    }
  };
  const dropDirect = async () => {
    if (!state.mcp) return;
    await run(['mcp', 'remove', '--scope', 'user', 'kea']);
    save({ mcp: false });
  };

  if (await hasPlugin()) {
    await dropDirect();
    save({ plugin: true });
    return { state: 'plugin', detail: 'The kea plugin is installed in Claude Code.' };
  }
  const src = opts.marketplace || process.env.KEA_MARKETPLACE || MARKETPLACE;
  const add = await run(['plugin', 'marketplace', 'add', src]);
  const inst = add.code === 0 || /already/i.test(add.out) ? await run(['plugin', 'install', 'kea@kea', '--scope', 'user']) : add;
  if (inst.code === 0 && (await hasPlugin())) {
    await dropDirect();
    save({ plugin: true });
    log('registered with Claude Code: plugin installed');
    return { state: 'plugin', detail: 'The kea plugin is installed in Claude Code.' };
  }
  log(`plugin install failed: ${String(inst.out).trim().slice(0, 300)}`);
  if (state.mcp) return { state: 'mcp', detail: 'Kea’s tools are added to Claude Code directly.' };
  const direct = await run(['mcp', 'add', '--scope', 'user', 'kea', '-e', 'ELECTRON_RUN_AS_NODE=1', '--', opts.exe, opts.bridge]);
  if (direct.code === 0) {
    save({ mcp: true, plugin: false });
    log('registered with Claude Code: MCP server added directly');
    return { state: 'mcp', detail: 'Kea’s tools are added to Claude Code directly.' };
  }
  log(`mcp add failed: ${String(direct.out).trim().slice(0, 300)}`);
  return { state: 'failed', detail: String(direct.out).trim().slice(0, 300) };
}

/**
 * Bring the installed kea plugin up to this repository's newest commit: refresh the marketplace, then update the
 * plugin from it. Claude Code loads the new copy the next time it starts (or on /reload-plugins).
 * opts: { claude?, run?, log? } → 'updated' | 'current' | 'no-claude' | 'failed'
 */
async function refreshPlugin(opts = {}) {
  const log = opts.log || (() => {});
  const claude = opts.claude !== undefined ? opts.claude : findClaude();
  if (!claude) return 'no-claude';
  const run = opts.run || ((args) => runClaude(claude, args));
  const m = await run(['plugin', 'marketplace', 'update', 'kea']);
  if (m.code !== 0) {
    log(`plugin marketplace update failed: ${String(m.out).trim().slice(0, 200)}`);
    return 'failed';
  }
  const u = await run(['plugin', 'update', 'kea@kea']);
  if (u.code !== 0) {
    log(`plugin update failed: ${String(u.out).trim().slice(0, 200)}`);
    return 'failed';
  }
  if (/already at the latest/i.test(u.out)) return 'current';
  log(`plugin updated in Claude Code: ${String(u.out).trim().split('\n').pop().slice(0, 200)}`);
  return 'updated';
}

module.exports = { register, refreshPlugin, findClaude, runClaude, MARKETPLACE };
