// The Claude tab on the student's own Claude plan (Pro / Max) instead of an API key: each message runs Claude Code
// (the official app, signed in with their Claude account) in the background. Claude Code runs the conversation; the
// open file's tools reach it over a private MCP connection pinned to that tab (electron/mcp/server.cjs openInternal),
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
const workspace = require('./scholar/workspace.cjs');
const control = require('./mcp/server.cjs');
const { handleApp } = require('./ipcGuard.cjs');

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
function planArgs(req, mcp, perms = null) {
  const tools = req.web === 'search' ? 'WebSearch' : req.web ? 'WebSearch,WebFetch' : '';
  const allowed = req.web === 'search' ? 'mcp__kea,WebSearch' : req.web ? 'mcp__kea,WebSearch,WebFetch' : 'mcp__kea';
  // Built-in tools stay off either way (no shell, no file access); dontAsk refuses anything not allowed, never asks.
  // Connectors off: only Kea's tools (and the web, when allowed), none of the person's own setup (hooks, settings).
  // Connectors on: their MCP servers and claude.ai connectors load too (no --strict-mcp-config); what they may do is in
  // the settings file (read-only connector tools, plus their own allow and deny rules), and hooks stay off.
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--mcp-config', mcp, ...(perms ? ['--settings', perms.file] : ['--strict-mcp-config']), '--tools', tools, '--allowedTools', allowed, '--permission-mode', 'dontAsk', '--setting-sources', 'project', '--system-prompt', String(req.system || '')];
  if (req.model) args.push('--model', String(req.model));
  if (req.effort) args.push('--effort', String(req.effort));
  if (req.session) args.push('--resume', String(req.session));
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

async function findClaude() {
  if (process.platform === 'win32') return workspace.findClaude();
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
  if (/not logged in|please run .*login|invalid api key|authentication|oauth token/i.test(t)) return 'Claude Code isn’t signed in. Use “Sign in to Claude” in the Claude tab (or Settings → Claude Assistant).';
  if (/usage limit|rate limit|limit reached|resets/i.test(t)) return `You’ve reached your Claude plan’s usage limit. ${t.match(/resets?[^.\n]*/i)?.[0] || 'It resets soon.'}`;
  return t.trim().slice(0, 400) || 'Claude Code stopped without answering.';
}

/** What kind of failure a run's error text is (never the text itself): limit, signed_out or failed. */
function errorKind(text) {
  const { LIMIT, SIGNED_OUT } = require('./scholar/claudeRoute.cjs');
  const t = String(text || '');
  return LIMIT.test(t) ? 'limit' : SIGNED_OUT.test(t) ? 'signed_out' : 'failed';
}
/** A plan run with no result (stopped, crashed, not signed in): one per-call row with its kind, no words from it. */
function failedCall(req, { stopped, text, ms }) {
  try {
    const tab = String(req?.tabId || '');
    const feature = tab.startsWith('grade:') ? 'grade:estimate' : tab.startsWith('pipeline:') ? 'pipeline' : 'sidebar:chat';
    require('./usageTally.cjs').addCall({ route: 'plan', kind: tab.startsWith('grade:') ? 'other' : 'panel', feature, model: req?.model, ms, stop: stopped ? 'stopped' : `error:${errorKind(text)}` });
  } catch {}
}

function register({ getWindow }) {
  const send = (channel, payload) => {
    const w = getWindow();
    if (w && !w.isDestroyed()) w.webContents.send(channel, payload);
  };

  handleApp(ipcMain, 'assistant:plan-status', async () => {
    const claude = await findClaude();
    const account = claude ? await workspace.claudeAccount(claude) : { loggedIn: false };
    return { installed: !!claude, loggedIn: !!account.loggedIn, email: account.email || '', plan: account.plan || '', method: account.method || '' };
  });
  handleApp(ipcMain, 'assistant:plan-signin', async () => {
    if (!(await findClaude())) {
      const r = await workspace.installClaude(() => {});
      if (!(await findClaude())) throw new Error(`Claude Code couldn’t be installed: ${String(r.out || '').slice(-300)}`);
    }
    return workspace.signInClaude();
  });
  handleApp(ipcMain, 'assistant:plan-usage-get', () => readUsage());
  // The person's own connectors, for Settings → AI (names, where they're from, on or off; nothing else).
  handleApp(ipcMain, 'assistant:connectors', () => require('./claudeConnectors.cjs').list());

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
    let conn;
    try {
      conn = await control.openInternal(req.tabId);
    } catch (err) {
      return { error: String(err.message || err) };
    }
    const mcp = JSON.stringify({ mcpServers: { kea: { type: 'http', url: conn.url, headers: { Authorization: `Bearer ${conn.token}` } } } });
    // (The person's own connectors, Settings → AI → "Use my Claude connectors": claudeConnectors.cjs.)
    let perms = null;
    const connectors = require('./claudeConnectors.cjs');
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
    return new Promise((resolve) => {
      let child;
      try {
        const [cmd, ...pre] = Array.isArray(claude) ? claude : [claude]; // (a stand-in under test)
        // (Connectors off: claude.ai connectors stay out too.)
        child = spawn(cmd, [...pre, ...args], { cwd: workDir(), windowsHide: true, env: perms ? planEnv() : { ...planEnv(), ENABLE_CLAUDEAI_MCP_SERVERS: 'false' } });
      } catch (err) {
        conn.close();
        dropPerms();
        return resolve({ error: `Claude Code couldn’t start: ${err.message}` });
      }
      running.set(id, child);
      child.stdin.on('error', () => {}); // it may exit before reading a big message (not signed in, bad flag)
      let session = req.session || null;
      let buf = '';
      let errText = '';
      let result = null;
      const line = (l) => {
        if (!l.trim()) return;
        let ev;
        try {
          ev = JSON.parse(l);
        } catch {
          return;
        }
        if (PLAN_LOG) fs.appendFileSync(PLAN_LOG, `${l}
`); // developer aid
        if (ev.session_id) session = ev.session_id;
        if (ev.type === 'system' && ev.subtype === 'init') connectors.noteInit(ev);
        if (ev.type === 'rate_limit_event') return noteUsage(ev.rate_limit_info, send);
        if (ev.type === 'result') result = ev;
        send('assistant:plan-event', { id, ev });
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
        if (PLAN_LOG) fs.appendFileSync(PLAN_LOG, `STDERR ${errText}
ARGS ${JSON.stringify(args)}
`);
        line(buf);
        running.delete(id);
        conn.close();
        dropPerms();
        const stopped = !!child.killedByUser;
        // (A run that ended without Claude's result is counted here, metadata only: the window counts the others.)
        if (!result) failedCall(req, { stopped, text: errText, ms: Date.now() - started });
        if (stopped) return resolve({ session, stopped: true });
        if (result && result.is_error) return resolve({ session, error: explain(result.result || (result.errors || []).join('\n') || errText) });
        if (!result && code !== 0) return resolve({ session, error: explain(errText || `Claude Code exited (${signal || code}).`) });
        resolve({ session, usage: result && result.usage, turns: result && result.num_turns });
      });
      // The message goes in as one stream-json line; closing stdin tells Claude Code there's nothing more to say.
      child.stdin.end(`${JSON.stringify({ type: 'user', message: { role: 'user', content: req.content } })}\n`);
    });
  });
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
            if (ev.type === 'result') require('./usageTally.cjs').recordResult('assistant.planUsageCheck', ev, [], 'claude-haiku-5-5', { kind: 'other', feature: 'plan:usage-check' });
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
  });
}

module.exports = { register, findClaude, planEnv, workDir, explain, planArgs, permsSettings, connectorsFor, errorKind, failedCall };
