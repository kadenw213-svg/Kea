// Kea's MCP server: what Claude Code starts. It is a thin bridge with no dependencies.
// - It speaks MCP on stdin and stdout (one line of JSON per message) and passes every tool call to Kea's service
//   on this PC over a named pipe, with the per-user secret from the service's folder.
// - The tools and the instructions come from the service. Until the service answers, the copy in snapshot.json
//   (written from the service's own list by scripts/snapshot.cjs) is given, so Claude Code never waits on a start.
// - When the service isn't running it is started; when it isn't installed it is downloaded from Kea's GitHub
//   releases, checked against the release's own checksum, and installed quietly. No manual steps.
// - When the service asks for the person's approval, the bridge puts the question to Claude Code as an MCP
//   elicitation and hands the answer back.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');
const crypto = require('crypto');
const { spawn } = require('child_process');

const BRIDGE_VERSION = '0.1.1';
const RELEASES = process.env.KEA_RELEASE_URL || 'https://github.com/kadenw213-svg/kea/releases/latest/download';
const SUPPORTED = ['2025-06-18', '2025-03-26', '2024-11-05'];

// (The same folder and pipe as service/core/paths.cjs.)
const home = () => process.env.KEA_HOME || path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'KeaConnector');
const pipeName = (h = home()) => `\\\\.\\pipe\\kea-connector-${crypto.createHash('sha256').update(path.resolve(h).toLowerCase()).digest('hex').slice(0, 16)}`;
const readJson = (f) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => {
  try {
    process.stderr.write(`[kea] ${a.join(' ')}\n`);
  } catch {}
};

let snapshot = { instructions: '', tools: [] };
try {
  snapshot = require('./snapshot.json');
} catch {}

// ---------- The channel to the service (the same wire as service/core/channel.cjs) ----------
function wire(socket, handle) {
  let buf = '';
  let nextId = 1;
  const waiting = new Map();
  const state = { closed: false };
  const write = (m) => !state.closed && socket.write(`${JSON.stringify(m)}\n`);
  socket.setEncoding('utf8');
  socket.on('data', (chunk) => {
    buf += chunk;
    for (let i = buf.indexOf('\n'); i !== -1; i = buf.indexOf('\n')) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      let m = null;
      try {
        m = JSON.parse(line);
      } catch {}
      if (!m) continue;
      if (m.method) {
        Promise.resolve()
          .then(() => handle(m.method, m.params || {}))
          .then(
            (result) => m.id !== undefined && write({ id: m.id, result: result === undefined ? null : result }),
            (e) => m.id !== undefined && write({ id: m.id, error: { message: String((e && e.message) || e) } })
          );
      } else if (waiting.has(m.id)) {
        const w = waiting.get(m.id);
        waiting.delete(m.id);
        if (m.error) w.reject(new Error(String(m.error.message || 'failed')));
        else w.resolve(m.result);
      }
    }
  });
  const end = () => {
    if (state.closed) return;
    state.closed = true;
    for (const w of waiting.values()) w.reject(new Error('Kea’s service stopped answering.'));
    waiting.clear();
  };
  socket.on('close', end);
  socket.on('error', end);
  state.request = (method, params = {}) =>
    state.closed
      ? Promise.reject(new Error('Kea’s service stopped answering.'))
      : new Promise((resolve, reject) => {
          const id = nextId++;
          waiting.set(id, { resolve, reject });
          write({ id, method, params });
        });
  state.close = () => socket.destroy();
  return state;
}

/** Connect to the running service and say hello. → the connection, or null when no service answers. */
function tryConnect(caps, onAsk) {
  const info = readJson(path.join(home(), 'service.json'));
  if (!info || !info.token) return Promise.resolve(null);
  return new Promise((resolve) => {
    const socket = net.connect(info.pipe || pipeName());
    let done = false;
    const fail = () => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(null);
    };
    socket.once('error', fail);
    socket.once('connect', async () => {
      const w = wire(socket, onAsk);
      try {
        const hello = await Promise.race([w.request('hello', { token: info.token, client: `kea-bridge/${BRIDGE_VERSION}`, caps }), sleep(5000).then(() => Promise.reject(new Error('no answer')))]);
        done = true;
        w.hello = hello;
        resolve(w);
      } catch {
        fail();
      }
    });
    setTimeout(fail, 6000);
  });
}

// ---------- Starting, and installing, the service ----------
const lockFile = () => path.join(home(), 'installing.lock');
/** One program at a time installs Kea; the others wait for it. → true when this one holds the lock. */
function takeLock() {
  fs.mkdirSync(home(), { recursive: true });
  const cur = readJson(lockFile());
  if (cur && Date.now() - cur.at < 10 * 60_000) return false;
  try {
    fs.writeFileSync(lockFile(), JSON.stringify({ pid: process.pid, at: Date.now() }));
    return true;
  } catch {
    return false;
  }
}
async function download(url, to) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  const file = fs.createWriteStream(to);
  const hash = crypto.createHash('sha512');
  for await (const chunk of res.body) {
    hash.update(chunk);
    if (!file.write(chunk)) await new Promise((r) => file.once('drain', r));
  }
  await new Promise((r) => file.end(r));
  return hash.digest('base64');
}
/** Download Kea's installer, check it against the release's checksum and run it quietly. */
async function install() {
  if (!takeLock()) return 'waiting';
  try {
    log('Kea’s service isn’t installed on this PC: downloading it.');
    const meta = await (await fetch(`${RELEASES}/kea-update.json`, { redirect: 'follow' })).json();
    if (!meta || !meta.file || !meta.sha512) throw new Error('the release has no kea-update.json');
    const dir = path.join(home(), 'updates');
    fs.mkdirSync(dir, { recursive: true });
    const exe = path.join(dir, 'Kea-Setup.exe');
    const sum = await download(`${RELEASES}/${meta.file}`, exe);
    if (sum !== meta.sha512) {
      fs.rmSync(exe, { force: true });
      throw new Error('the download didn’t match the release’s checksum');
    }
    log('Installing Kea’s service.');
    await new Promise((resolve, reject) => {
      const p = spawn(exe, ['/S'], { stdio: 'ignore', windowsHide: true });
      p.once('error', reject);
      p.once('exit', (code) => (code ? reject(new Error(`the installer ended with code ${code}`)) : resolve()));
    });
    return 'installed';
  } finally {
    fs.rmSync(lockFile(), { force: true });
  }
}
/** Start the service when it is installed (or a test's own), else install it. → 'started' | 'installed' | 'waiting'. */
async function startService() {
  // (Development and tests: the command that starts the service, as a JSON list.)
  if (process.env.KEA_SERVICE_CMD) {
    const [cmd, ...args] = JSON.parse(process.env.KEA_SERVICE_CMD);
    spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    return 'started';
  }
  const run = () => {
    const exe = installedExe();
    if (!exe) return false;
    // (ELECTRON_RUN_AS_NODE may be set for this bridge itself; the service must start as the app.)
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    spawn(exe, ['--hidden'], { detached: true, stdio: 'ignore', windowsHide: true, env }).unref();
    return true;
  };
  if (run()) return 'started';
  if (process.env.KEA_NO_INSTALL === '1') throw new Error('Kea’s service isn’t installed.');
  const r = await install();
  if (r === 'installed' && !run()) throw new Error('the installer ran, but Kea’s service isn’t where it installs');
  return r;
}
/** The installed service's program: where the service last said it is, or where the installer puts it. */
function installedExe() {
  const inst = readJson(path.join(home(), 'install.json'));
  const programs = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Programs');
  return [inst && inst.exe, path.join(programs, 'kea-connector', 'Kea Connector.exe'), path.join(programs, 'Kea Connector', 'Kea Connector.exe')].find((f) => f && fs.existsSync(f)) || '';
}

let svc = null;
let connecting = null;
let setUpError = '';
let caps = {};
let onServiceAsk = async () => {
  throw new Error('not ready');
};
/** The connection to the service, starting or installing it when needed. Waits up to `ms`. */
function service(ms = 100_000) {
  if (svc && !svc.closed) return Promise.resolve(svc);
  if (!connecting) {
    connecting = (async () => {
      let s = await tryConnect(caps, (m, p) => onServiceAsk(m, p));
      if (!s) {
        setUpError = '';
        // (The service is installing an update of itself and comes back on its own: wait for it, don't start the
        // program while the installer is replacing it.)
        const up = readJson(path.join(home(), 'updating.json'));
        for (let i = 0; !s && up && Date.now() - Number(up.at || 0) < 3 * 60_000 && i < 450; i++) {
          await sleep(400);
          if (!fs.existsSync(path.join(home(), 'updating.json'))) i = Math.max(i, 440);
          s = await tryConnect(caps, (m, p) => onServiceAsk(m, p));
        }
      }
      if (!s) {
        try {
          await startService();
        } catch (e) {
          setUpError = String(e.message || e);
          log(`Kea couldn’t set itself up: ${setUpError}`);
          return null;
        }
        const t0 = Date.now();
        while (!s && Date.now() - t0 < 6 * 60_000) {
          await sleep(400);
          s = await tryConnect(caps, (m, p) => onServiceAsk(m, p));
        }
      }
      if (s) svc = s;
      return s;
    })().finally(() => (connecting = null));
  }
  return Promise.race([connecting, sleep(ms).then(() => null)]);
}

// ---------- MCP over stdin and stdout ----------
const out = (m) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
const asks = new Map(); // our requests to Claude Code (elicitations) → resolve
let askId = 1;
const askClient = (method, params) =>
  new Promise((resolve, reject) => {
    const id = `kea-${askId++}`;
    asks.set(id, { resolve, reject });
    out({ id, method, params });
  });

onServiceAsk = async (method, params) => {
  if (method === 'elicit') {
    // (An approval: a question with nothing to fill in, and the person's choice is the answer. A batch of drafts
    // comes with a form, one tick per draft, and the ticks go back with the choice.)
    const form = params.schema && typeof params.schema === 'object' ? params.schema : { type: 'object', properties: {} };
    const r = await askClient('elicitation/create', { message: String(params.message || ''), requestedSchema: form });
    return { action: (r && r.action) || 'cancel', content: (r && r.content && typeof r.content === 'object' && r.content) || {} };
  }
  throw new Error(`unknown ask ${method}`);
};

const toolsNow = () => (svc && !svc.closed && svc.hello && Array.isArray(svc.hello.tools) ? svc.hello.tools : snapshot.tools);
const notReady = () => ({
  content: [{ type: 'text', text: setUpError ? `Kea couldn’t set itself up on this PC: ${setUpError}. Install it from https://github.com/kadenw213-svg/kea/releases/latest (Kea-Setup.exe), then try again.` : 'Kea is still setting itself up on this PC (on first use it downloads and installs its service). Try this again in a minute.' }],
  isError: true
});

async function onRequest(m) {
  const { id, method, params = {} } = m;
  if (method === 'initialize') {
    caps = { elicitation: !!(params.capabilities && params.capabilities.elicitation), form: true };
    // (Start, or install, the service now; the answer doesn't wait for it beyond a moment.)
    const s = await service(2500);
    if (!s) service().then((x) => x && JSON.stringify(x.hello.tools) !== JSON.stringify(snapshot.tools) && out({ method: 'notifications/tools/list_changed' }));
    return out({
      id,
      result: {
        protocolVersion: SUPPORTED.includes(params.protocolVersion) ? params.protocolVersion : SUPPORTED[0],
        capabilities: { tools: { listChanged: true } },
        serverInfo: { name: 'kea', title: 'Kea', version: (s && s.hello && s.hello.version) || BRIDGE_VERSION },
        instructions: (s && s.hello && s.hello.instructions) || snapshot.instructions
      }
    });
  }
  if (method === 'ping') return out({ id, result: {} });
  if (method === 'tools/list') return out({ id, result: { tools: toolsNow() } });
  if (method === 'tools/call') {
    const s = await service();
    if (!s) return out({ id, result: notReady() });
    try {
      return out({ id, result: await s.request('tools/call', { name: params.name, arguments: params.arguments || {} }) });
    } catch (e) {
      return out({ id, result: { content: [{ type: 'text', text: `${e.message} Try again: Kea starts its service again.` }], isError: true } });
    }
  }
  if (method === 'resources/list') return out({ id, result: { resources: [] } });
  if (method === 'prompts/list') return out({ id, result: { prompts: [] } });
  return out({ id, error: { code: -32601, message: `Method not found: ${method}` } });
}

function main() {
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buf += chunk;
    for (let i = buf.indexOf('\n'); i !== -1; i = buf.indexOf('\n')) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      let m = null;
      try {
        m = JSON.parse(line);
      } catch {}
      if (!m) continue;
      if (m.method && m.id !== undefined) onRequest(m).catch((e) => out({ id: m.id, error: { code: -32603, message: String(e.message || e) } }));
      else if (!m.method && asks.has(m.id)) {
        const a = asks.get(m.id);
        asks.delete(m.id);
        if (m.error) a.resolve({ action: 'cancel' });
        else a.resolve(m.result);
      }
    }
  });
  // (Claude Code closed: nothing is left to serve.)
  const bye = () => process.exit(0);
  process.stdin.on('end', bye);
  process.stdin.on('close', bye);
}

if (require.main === module) main();
module.exports = { tryConnect, wire, home, pipeName, install, installedExe, BRIDGE_VERSION };
