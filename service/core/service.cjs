// The service without its window dressing: the vault, the browser window and the channel the MCP servers talk to.
// main.cjs (Electron) starts it with Windows' own encryption, the tray and the prompt windows; the tests start it
// with stand-ins.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const paths = require('./paths.cjs');
const channel = require('./channel.cjs');
const { makeVault } = require('./vault.cjs');
const { makeBrowser } = require('./chrome.cjs');
const { makeTools } = require('./tools.cjs');

/** Run service/win/place.ps1 (where Kea's browser window sits among the other windows). */
function placeWith(script) {
  return (args) =>
    new Promise((resolve, reject) => {
      require('child_process').execFile('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, ...args], { windowsHide: true, timeout: 15_000 }, (err, out) => (err ? reject(err) : resolve(String(out).trim())));
    });
}

/** The per-user secret a program must show to talk to the service. Made once, kept in Kea's folder. */
function secret(home) {
  const f = path.join(home, 'secret');
  try {
    const s = fs.readFileSync(f, 'utf8').trim();
    if (s.length >= 32) return s;
  } catch {}
  const s = crypto.randomBytes(32).toString('hex');
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(f, s, { mode: 0o600 });
  return s;
}

/**
 * opts: { version, safe, prompts: { signIn, approve }, windowMode?, placeScript?, downloads?, log?, exe? }
 * → { stop(), vault, browser, tools, home, pipe }
 */
async function startService(opts) {
  const home = paths.home();
  fs.mkdirSync(home, { recursive: true });
  const log = opts.log || (() => {});
  const vault = makeVault({ file: () => path.join(home, 'vault.bin'), safe: opts.safe });
  const browser = makeBrowser({
    home: () => path.join(home, 'Browser'),
    windowMode: opts.windowMode || process.env.KEA_WINDOW || 'behind',
    place: placeWith(opts.placeScript || path.join(__dirname, '..', 'win', 'place.ps1')),
    downloads: opts.downloads,
    log
  });
  const tools = makeTools({ browser, vault, prompts: opts.prompts, files: opts.downloads, apis: opts.apis, replyGapMs: opts.replyGapMs, log });
  const pipe = paths.pipeName(home);
  const token = secret(home);
  // (What Claude is doing with Kea now: the updater installs only when it is nothing.)
  const use = { active: 0, lastCall: 0 };
  const server = await channel.serve({
    pipe,
    token,
    hello: (params) => {
      log(`connected: ${String(params.client || '')}${params.caps && params.caps.elicitation ? ' (asks through Claude Code)' : ' (asks in Kea’s own window)'}`);
      return { version: opts.version, tools: tools.TOOLS, instructions: tools.INSTRUCTIONS };
    },
    handle: async (method, params, conn) => {
      if (method === 'tools/call') {
        use.active++;
        use.lastCall = Date.now();
        try {
          return await tools.call(String(params.name || ''), params.arguments || {}, conn);
        } finally {
          use.active--;
          use.lastCall = Date.now();
        }
      }
      if (method === 'status') return { version: opts.version, browser: browser.running(), tabs: browser.tabs().length, sites: vault.sites().length };
      throw new Error(`Kea’s service doesn’t know “${method}”.`);
    }
  });
  fs.rmSync(path.join(home, 'updating.json'), { force: true });
  fs.writeFileSync(path.join(home, 'service.json'), JSON.stringify({ pipe, token, pid: process.pid, version: opts.version, started: new Date().toISOString() }));
  if (opts.exe) fs.writeFileSync(path.join(home, 'install.json'), JSON.stringify({ exe: opts.exe, version: opts.version }));
  log(`service ${opts.version} listening on ${pipe}`);
  return {
    home,
    pipe,
    vault,
    browser,
    tools,
    connections: () => server.conns.size,
    /** → { active: tool calls running, lastCall: when the last one started or ended, person: a window is open for the person } */
    activity: () => ({ active: use.active, lastCall: use.lastCall, person: browser.running() === 'plain' || browser.isFront() }),
    async stop() {
      await browser.stop().catch(() => {});
      await server.close();
      try {
        const cur = JSON.parse(fs.readFileSync(path.join(home, 'service.json'), 'utf8'));
        if (cur.pid === process.pid) fs.rmSync(path.join(home, 'service.json'), { force: true });
      } catch {}
    }
  };
}

module.exports = { startService, secret };
