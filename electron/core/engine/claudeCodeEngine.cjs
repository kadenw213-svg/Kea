// The Claude tab on the student's own Claude plan (Pro / Max) instead of an API key: each message runs Claude Code
// (the official app, signed in with their Claude account) in the background. Claude Code runs the conversation; the
// open file's tools reach it over a private MCP connection pinned to that tab (electron/core/tools/server.cjs openInternal),
// so it uses exactly the tools the API route does. Built-in tools are off (no shell, no file access): only Kea's, plus
// web search and fetch when the student allows them (to find and check sources).
// Claude Code reports the plan's 5-hour and weekly usage with every reply; the latest is kept for the usage bars.
const { app, ipcMain } = require('electron');
// Developer aid (development copies only): KEA_PLAN_LOG=file keeps the raw Claude events of each run.
const PLAN_LOG = app.isPackaged ? '' : process.env.KEA_PLAN_LOG || '';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const claudeCode = require('./claudeCode.cjs');
const control = require('../tools/server.cjs');
const { handleApp } = require('../ipc/ipcGuard.cjs');
const { createPool } = require('./planWarm.cjs');

const running = new Map(); // request id -> child process
const cancelled = new Set(); // Stop pressed before Claude Code had started
// The plan, never an API key: if the student has one in their environment, Claude Code would bill it instead.
const planEnv = () => {
  // (A class lookup waits a few minutes for Kea to read the class site; a question in the chat, ask_person, waits up
  // to 25 minutes for the person's answer.)
  const env = { ...process.env, CLAUDE_CODE_ENTRYPOINT: 'kea', ENABLE_TOOL_SEARCH: 'false', MCP_TOOL_TIMEOUT: '1560000' };
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
  return env;
};

/**
 * The claude command line for one message on the plan (pure, for tests). `mcp`: Kea's private MCP config (JSON text).
 * `perms`: null (the person's connectors off: only Kea's tools, as before) or { file } (connectors on: the run's
 * permission settings, written by claudeConnectors.cjs forRun(), and their own servers and claude.ai connectors load).
 */
/**
 * The system prompt's flags. A long one (the pipeline builder's guide: about 40,000 characters) goes in a file: Windows
 * refuses a command line over 32,767 characters (audit 2026-12-13: the builder couldn't start on the plan). The file is
 * named by its content, so a warm session and the next message share it.
 */
function systemArgs(system) {
  const text = String(system || '');
  if (text.length < 8000) return ['--system-prompt', text];
  const dir = path.join(os.tmpdir(), 'kea-plan-system');
  const file = path.join(dir, `${crypto.createHash('sha256').update(text).digest('hex').slice(0, 24)}.md`);
  try {
    if (!fs.existsSync(file)) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file, text);
    }
    return ['--system-prompt-file', file];
  } catch {
    return ['--system-prompt', text.slice(0, 24000)];
  }
}

/**
 * The folder a sidebar chat works in (Kea 0.188, shellPermission.ts), or '' when it has none: a whole path to a folder
 * that exists and isn't a drive's top or Windows' own folder.
 */
function workspaceOf(req) {
  const d = String((req && req.workspace && req.workspace.dir) || '');
  if (!d || !path.isAbsolute(d)) return '';
  const full = path.resolve(d);
  if (path.parse(full).root.toLowerCase() === `${full.toLowerCase()}${path.sep}` || path.parse(full).root.toLowerCase() === full.toLowerCase()) return '';
  if (process.env.SystemRoot && full.toLowerCase().startsWith(path.resolve(process.env.SystemRoot).toLowerCase())) return '';
  try {
    return fs.statSync(full).isDirectory() ? full : '';
  } catch {
    return '';
  }
}

function planArgs(req, mcp, perms = null) {
  const ws = workspaceOf(req);
  const web = req.web === 'search' ? 'WebSearch' : req.web ? 'WebSearch,WebFetch' : '';
  // (Kea 0.188: in a folder, Claude Code's own file tools and shell, like a coding session. --restricted keeps the file
  // tools inside the folder and lets nothing but Kea's permission tool approve the rest; files in the folder are read
  // and changed without asking (acceptEdits); every command, and anything outside it, asks the person in the chat.)
  const tools = ws ? ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash', ...(web ? [web] : [])].join(',') : web;
  const allowed = [req.web === 'search' ? 'mcp__kea,WebSearch' : req.web ? 'mcp__kea,WebSearch,WebFetch' : 'mcp__kea', ...(ws ? ['Read', 'Glob', 'Grep'] : [])].join(',');
  // Built-in tools stay off either way (no shell, no file access); dontAsk refuses anything not allowed, never asks.
  // (Kea 0.191: with connectors on, a connector tool that sends or changes something goes to Kea's permission tool, which
  // lets it through when the person's own message asked for it and asks them otherwise: shellPermission.ts.)
  // Connectors off: only Kea's tools (and the web, when allowed), none of the person's own setup (hooks, settings).
  // Connectors on: their MCP servers and claude.ai connectors load too (no --strict-mcp-config); what they may do is in
  // the settings file (read-only connector tools, plus their own allow and deny rules), and hooks stay off.
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--mcp-config', mcp, ...(perms ? ['--settings', perms.file] : ['--strict-mcp-config']), '--tools', tools, '--allowedTools', allowed, ...(ws ? ['--restricted', '--permission-mode', 'acceptEdits', '--permission-prompt-tool', 'mcp__kea__kea_permission'] : perms && req.tabId ? ['--permission-mode', 'default', '--permission-prompt-tool', 'mcp__kea__kea_permission'] : ['--permission-mode', 'dontAsk']), '--setting-sources', 'project', ...systemArgs(req.system)];
  if (req.model) args.push('--model', String(req.model));
  if (req.effort) args.push('--effort', String(req.effort));
  if (req.session) args.push('--resume', String(req.session));
  // (A document copied with Save as carries on its original's conversation in a session of its own: docChats.cjs.)
  if (req.session && req.fork) args.push('--fork-session');
  return args;
}
/** The settings file for a run with connectors on: their permissions, no hooks, no project servers. */
function permsSettings(p) {
  return { disableAllHooks: true, enableAllProjectMcpServers: false, permissions: { allow: p.allow, deny: p.deny } };
}
/**
 * Whether this message may use the person's connectors: a grade estimate only reads, so it never does; nor does a
 * pipeline step's hidden request that says so (connectors: false: it has only its own tools).
 */
const connectorsFor = (req) => !String(req?.tabId || '').startsWith('grade:') && req?.connectors !== false;
const usageFile = () => path.join(app.getPath('userData'), 'plan-usage.json');
// An empty folder to run in, so no project's CLAUDE.md or settings are picked up.
const workDir = () => {
  const d = path.join(app.getPath('userData'), 'claude-tab');
  fs.mkdirSync(d, { recursive: true });
  return d;
};

// ---------- Ready in the background (planWarm.cjs; Settings → AI → Advanced, "Keep your Claude plan ready") ----------
const settings = () => require('../settings.cjs');
/** On unless the person turned it off; never in a worker copy (someone else's job, not the person's own requests). */
const warmOn = () => !process.env.KEA_WORKER_JOB && settings().get('assistant.planWarm', true) !== false;
let pool = null;
const warmPool = () =>
  pool ||
  (pool = createPool({
    launch: launchSpare,
    idleMs: () => Math.min(60, Math.max(1, Number(settings().get('assistant.planWarmMinutes', 5)) || 5)) * 60000,
    max: () => Math.min(4, Math.max(1, Number(settings().get('assistant.planWarmCount', 2)) || 2)),
    maxAgeMs: 20 * 60000,
  }));
/**
 * Which kind of ready spare can answer this request, or null (it runs the usual way): a request of Kea's own with no
 * conversation to continue, none of the person's connectors (a pipeline step's), and no tools of Kea's (a spare lists
 * its tools when it starts, before it knows its request: Claude Code does that within a second of starting). The kind
 * is everything its command line holds, so a spare only ever gets a request it was started for.
 */
async function warmKind(req, claude) {
  if (!warmOn() || !req || req.connectors !== false || req.session || !claude) return null;
  let tools;
  try {
    // (A window slow to say: the usual way, rather than holding the request up.)
    tools = await Promise.race([control.toolsOf(req.tabId), new Promise((_, no) => setTimeout(no, 1500).unref?.())]);
  } catch {
    return null;
  }
  // (Kea's permission tool is offered to every chat (0.191) but a run without a folder or connectors never uses it.)
  if (!Array.isArray(tools) || tools.filter((t) => t?.name !== 'kea_permission').length) return null;
  return crypto.createHash('sha256').update(JSON.stringify([claude, planArgs(spareReq(req), '')])).digest('hex').slice(0, 16);
}
/** The parts of a request a spare is started with (planArgs reads nothing else of it). */
const spareReq = (req) => ({ system: req.system, model: req.model, effort: req.effort, web: req.web });
/** Start a spare: Claude Code with the request's settings and its own (toolless) Kea connection, waiting for a message. */
async function launchSpare(key, spec) {
  const conn = await control.openInternal(`warm:${key}`);
  const mcp = JSON.stringify({ mcpServers: { kea: { type: 'http', url: conn.url, headers: { Authorization: `Bearer ${conn.token}` } } } });
  const [cmd, ...pre] = Array.isArray(spec.claude) ? spec.claude : [spec.claude];
  let child;
  try {
    child = spawn(cmd, [...pre, ...planArgs(spec.req, mcp, null)], { cwd: workDir(), windowsHide: true, env: { ...planEnv(), ENABLE_CLAUDEAI_MCP_SERVERS: 'false' } });
  } catch {
    conn.close();
    return null;
  }
  child.stdin.on('error', () => {});
  child.on('error', () => {});
  let exited = false;
  const exits = [];
  child.on('close', () => {
    exited = true;
    conn.close();
    for (const f of exits) f();
  });
  return { child, alive: () => !exited && child.exitCode === null && !child.killed, kill: () => child.kill(), onExit: (f) => exits.push(f) };
}

async function findClaude() {
  if (process.platform === 'win32') return claudeCode.findClaude();
  const home = os.homedir();
  for (const f of [path.join(home, '.local', 'bin', 'claude'), path.join(home, '.claude', 'local', 'claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude']) if (fs.existsSync(f)) return f;
  return null;
}

let lastUsage = null;
function readUsage() {
  if (lastUsage) return lastUsage;
  try {
    lastUsage = JSON.parse(fs.readFileSync(usageFile(), 'utf8'));
  } catch {}
  return lastUsage;
}
/** Keep the plan's latest usage (from Claude Code's rate_limit_event) and tell the window. */
function noteUsage(info, send) {
  const w = info && info.unifiedWindows;
  if (!w) return;
  const pick = (x) => (x ? { used: Number(x.utilization) || 0, resetsAt: x.resetsAt ? x.resetsAt * 1000 : null, status: x.status || '' } : null);
  lastUsage = { fiveHour: pick(w.five_hour), week: pick(w.seven_day), status: info.status || '', at: Date.now() };
  try {
    fs.writeFileSync(usageFile(), JSON.stringify(lastUsage));
  } catch {}
  send('assistant:plan-usage', lastUsage);
}

/** What went wrong, from Claude Code's output, in words the student can act on. */
function explain(text) {
  const t = String(text || '');
  if (/not logged in|please run .*login|invalid api key|authentication|oauth token/i.test(t)) return 'Claude Code isn’t signed in. Use “Sign in to Claude” in the Claude tab (or Settings → AI).';
  if (/usage limit|rate limit|limit reached|resets/i.test(t)) return `You’ve reached your Claude plan’s usage limit. ${t.match(/resets?[^.\n]*/i)?.[0] || 'It resets soon.'}`;
  return t.trim().slice(0, 400) || 'Claude Code stopped without answering.';
}

/** What kind of failure a run's error text is (never the text itself): limit, signed_out or failed. */
function errorKind(text) {
  const { LIMIT, SIGNED_OUT } = require('./claudeRoute.cjs');
  const t = String(text || '');
  return LIMIT.test(t) ? 'limit' : SIGNED_OUT.test(t) ? 'signed_out' : 'failed';
}
/** A plan run with no result (stopped, crashed, not signed in): one per-call row with its kind, no words from it. */
function failedCall(req, { stopped, text, ms }) {
  try {
    const tab = String(req?.tabId || '');
    // (The run's own label when the window sent it: a pipeline step's "pipeline:ai-step", "sidebar:chat:doc".)
    const own = typeof req?.feature === 'string' ? req.feature.replace(/[^\w .:/+#-]/g, '').slice(0, 60) : '';
    const feature = own || (tab.startsWith('grade:') ? 'grade:estimate' : tab.startsWith('pipeline:') ? 'pipeline' : 'sidebar:chat');
    require('../governor/usageTally.cjs').addCall({ route: 'plan', kind: tab.startsWith('grade:') ? 'other' : 'panel', feature, model: req?.model, ms, stop: stopped ? 'stopped' : `error:${errorKind(text)}`, effort: req?.effort });
  } catch {}
}

function register({ getWindow }) {
  const send = (channel, payload) => {
    const w = getWindow();
    if (w && !w.isDestroyed()) w.webContents.send(channel, payload);
  };

  handleApp(ipcMain, 'assistant:plan-status', async () => {
    const claude = await findClaude();
    const account = claude ? await claudeCode.claudeAccount(claude) : { loggedIn: false };
    return { installed: !!claude, loggedIn: !!account.loggedIn, email: account.email || '', plan: account.plan || '', method: account.method || '' };
  });
  handleApp(ipcMain, 'assistant:plan-signin', async () => {
    if (!(await findClaude())) {
      const r = await claudeCode.installClaude(() => {});
      if (!(await findClaude())) throw new Error(`Claude Code couldn’t be installed: ${String(r.out || '').slice(-300)}`);
    }
    return claudeCode.signInClaude();
  });
  handleApp(ipcMain, 'assistant:plan-usage-get', () => readUsage());
  // The person's own connectors, for Settings → AI (names, where they're from, on or off; nothing else).
  handleApp(ipcMain, 'assistant:connectors', () => require('../connect/claudeConnectors.cjs').list());

  /**
   * One message on the plan: { tabId, content (Anthropic content blocks), session (to continue), model, effort,
   * system }. Streams events to the window as 'assistant:plan-event' { id, ev } (Claude Code's own stream-json lines)
   * and resolves when Claude is done: { session, error?, stopped? }.
   */
  handleApp(ipcMain, 'assistant:plan-send', async (_e, id, req) => {
    cancelled.delete(id);
    // (Your own Claude plan: an own-AI path behind Kea Plus, and switchable off from the Kea account server
    // (claudePlanAllowed) if Anthropic's policy changes. Both open for now: ownAi.cjs.)
    const gate = require('./ownAi.cjs').gateFor('plan');
    if (gate) return { error: gate };
    const claude = await findClaude();
    if (!claude) return { error: 'Claude Code isn’t installed. Use “Sign in to Claude” in the Claude tab to set it up.' };
    const connectors = require('../connect/claudeConnectors.cjs');
    // A pipeline step's one-off request may start on a ready spare (planWarm.cjs): about a second sooner, the same
    // tokens. It's done when the answer is in, not when Claude Code has exited (half a second more). Afterwards the next
    // spare of its kind is started only when the request says another call of its kind is likely soon (`warmNext`: the
    // pipeline has more steps of that kind ahead in a run the person started; never on a schedule or other trigger.
    // M6, audit 2026-12-11: src/lib/pipelines/warmNext.ts). Anything wrong with the spare: the usual way below.
    const warmKey = await warmKind(req, claude).catch(() => null);
    const primeNext = () => {
      if (warmKey && req.warmNext === true) void warmPool().prime(warmKey, { claude, req: spareReq(req) }).catch(() => {});
    };
    if (warmKey) {
      const spare = warmPool().take(warmKey);
      if (spare) {
        if (cancelled.delete(id)) {
          spare.kill();
          return { session: null, stopped: true };
        }
        const r = await runChild(id, req, spare.child, { started: Date.now(), atResult: true, spare: true, connectors, args: ['(a ready spare)'], cleanup: () => {} });
        if (!r.retry) {
          primeNext();
          return r;
        }
      }
    }
    let conn;
    try {
      conn = await control.openInternal(req.tabId);
    } catch (err) {
      return { error: String(err.message || err) };
    }
    const mcp = JSON.stringify({ mcpServers: { kea: { type: 'http', url: conn.url, headers: { Authorization: `Bearer ${conn.token}` } } } });
    // (The person's own connectors, Settings → AI → "Use my Claude connectors": claudeConnectors.cjs.)
    let perms = null;
    try {
      const p = connectorsFor(req) ? connectors.forRun() : null;
      if (p) {
        perms = { file: path.join(workDir(), `connectors-${String(id).replace(/[^\w-]/g, '').slice(0, 40) || 'run'}.json`) };
        fs.writeFileSync(perms.file, JSON.stringify(permsSettings(p)));
      }
    } catch {
      perms = null;
    }
    const args = planArgs(req, mcp, perms);
    const dropPerms = () => {
      try {
        if (perms) fs.rmSync(perms.file, { force: true });
      } catch {}
    };
    if (cancelled.delete(id)) {
      conn.close();
      dropPerms();
      return { session: req.session || null, stopped: true };
    }
    const started = Date.now();
    let child;
    try {
      const [cmd, ...pre] = Array.isArray(claude) ? claude : [claude]; // (a stand-in under test)
      // (Connectors off: claude.ai connectors stay out too.)
      child = spawn(cmd, [...pre, ...args], { cwd: workspaceOf(req) || workDir(), windowsHide: true, env: perms ? planEnv() : { ...planEnv(), ENABLE_CLAUDEAI_MCP_SERVERS: 'false' } });
    } catch (err) {
      conn.close();
      dropPerms();
      return { error: `Claude Code couldn’t start: ${err.message}` };
    }
    const r = await runChild(id, req, child, {
      started,
      atResult: !!warmKey,
      connectors,
      args,
      cleanup: () => {
        conn.close();
        dropPerms();
      },
    });
    primeNext();
    return r;
  });

  /**
   * Run one message on a started Claude Code (a new one, or a ready spare) and resolve with { session, usage, turns }
   * or { session, error } or { session, stopped }. `atResult`: done as soon as the answer is in (its exit only cleans
   * up). `spare`: a spare that exits without having started on the message resolves { retry: true }, for the usual way.
   */
  function runChild(id, req, child, o) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (v) => {
        if (done) return;
        done = true;
        resolve(v);
      };
      running.set(id, child);
      child.stdin.on('error', () => {}); // it may exit before reading a big message (not signed in, bad flag)
      let session = req.session || null;
      let buf = '';
      let errText = '';
      let result = null;
      let began = false; // (anything past its start-up: the message reached it)
      const line = (l) => {
        if (!l.trim()) return;
        let ev;
        try {
          ev = JSON.parse(l);
        } catch {
          return;
        }
        if (PLAN_LOG) fs.appendFileSync(PLAN_LOG, `${l}\n`); // developer aid
        if (ev.session_id) session = ev.session_id;
        if (ev.type !== 'system') began = true;
        if (ev.type === 'system' && ev.subtype === 'init') o.connectors.noteInit(ev);
        if (ev.type === 'rate_limit_event') return noteUsage(ev.rate_limit_info, send);
        if (ev.type === 'result') result = ev;
        send('assistant:plan-event', { id, ev });
        if (ev.type === 'result' && o.atResult) finish(outcome(false, 0, null));
      };
      const outcome = (stopped, code, signal) => {
        if (stopped) return { session, stopped: true };
        if (result && result.is_error) return { session, error: explain(result.result || (result.errors || []).join('\n') || errText) };
        if (!result && code !== 0) return { session, error: explain(errText || `Claude Code exited (${signal || code}).`) };
        return { session, usage: result && result.usage, turns: result && result.num_turns };
      };
      child.stdout.on('data', (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          line(buf.slice(0, i));
          buf = buf.slice(i + 1);
        }
      });
      child.stderr.on('data', (d) => (errText += d));
      child.on('error', (err) => (errText += err.message));
      child.on('close', (code, signal) => {
        if (PLAN_LOG) fs.appendFileSync(PLAN_LOG, `STDERR ${errText}\nARGS ${JSON.stringify(o.args)}\n`);
        line(buf);
        buf = '';
        if (running.get(id) === child) running.delete(id);
        o.cleanup();
        const stopped = !!child.killedByUser;
        // A spare that died before it took the message on: the request goes the usual way (counted there).
        if (o.spare && !result && !stopped && !began && !done) return finish({ retry: true });
        // (A run that ended without Claude's result is counted here, metadata only: the window counts the others.)
        if (!result && !done) failedCall(req, { stopped, text: errText, ms: Date.now() - o.started });
        finish(outcome(stopped, code, signal));
      });
      // The message goes in as one stream-json line; closing stdin tells Claude Code there's nothing more to say.
      try {
        child.stdin.end(`${JSON.stringify({ type: 'user', message: { role: 'user', content: req.content } })}\n`);
      } catch {}
    });
  }
  handleApp(ipcMain, 'assistant:plan-stop', (_e, id) => {
    const c = running.get(id);
    if (!c) {
      cancelled.add(id);
      return true;
    }
    c.killedByUser = true;
    c.kill();
    return true;
  });

  /** Refresh the usage bars without a conversation: the smallest possible message (a few tokens on Haiku). */
  handleApp(ipcMain, 'assistant:plan-usage-refresh', async () => {
    const claude = await findClaude();
    if (!claude) return readUsage();
    await new Promise((resolve) => {
      const child = spawn(claude, ['-p', '--output-format', 'stream-json', '--verbose', '--strict-mcp-config', '--tools', '', '--model', 'haiku', '--no-session-persistence', '--setting-sources', 'project', '--system-prompt', 'Reply with one character.'], { cwd: workDir(), windowsHide: true, env: planEnv() });
      const timer = setTimeout(() => child.kill(), 60000);
      child.on('close', () => clearTimeout(timer));
      child.stdin.on('error', () => {});
      let buf = '';
      child.stdout.on('data', (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          try {
            const ev = JSON.parse(buf.slice(0, i));
            if (ev.type === 'rate_limit_event') noteUsage(ev.rate_limit_info, send);
            // (Kea 0.126: this small check is counted too.)
            if (ev.type === 'result') require('../governor/usageTally.cjs').recordResult('assistant.planUsageCheck', ev, [], 'claude-haiku-5-5', { kind: 'other', feature: 'plan:usage-check' });
          } catch {}
          buf = buf.slice(i + 1);
        }
      });
      child.on('close', resolve);
      child.on('error', resolve);
      child.stdin.end('.');
    });
    return readUsage();
  });

  app.on('before-quit', () => {
    for (const c of running.values()) c.kill();
    if (pool) pool.stop();
  });
  // Turned off in Settings: the ready ones close at once; back on: they start again with the next request.
  try {
    settings().onChange((v) => {
      if (!pool) return;
      if (v['assistant.planWarm'] === false) pool.stop();
      else pool.start();
    });
  } catch {}
}

module.exports = { workspaceOf,
  systemArgs, register, findClaude, planEnv, workDir, explain, planArgs, permsSettings, connectorsFor, errorKind, failedCall, warmKind, warmPool: () => warmPool(), _resetWarm: () => (pool && pool.stop(), (pool = null)) };
