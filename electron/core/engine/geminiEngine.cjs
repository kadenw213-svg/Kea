// The Gemini CLI engine: a conversation turn runs Gemini CLI (Google's command-line app, signed in by the person with
// a paid Google plan or an API key; Google moved free and Google One accounts to Antigravity CLI in June 2026:
// antigravityEngine.cjs) in the background, from the main process: `gemini -p -o stream-json`, the message on its
// input. Checked with Gemini CLI 0.74 (Kea Suite research/kea-core-packs/engine-spikes.md).
//
// Gemini CLI has no flag for an MCP server, so Kea runs it in a folder of its own for the chat (in Kea's profile),
// whose `.gemini/settings.json` names Kea's tool server with `trust: true` and takes the token from the environment.
// Nothing is written to the person's own ~/.gemini/settings.json or into their project; the chat's folder, when it has
// one, is added with --include-directories. Gemini CLI has no tool search: it gets the lean list. With the server
// trusted, every call of Kea's tools reaches Kea without a question from the CLI: Kea's gate is the only gate for
// them. The CLI's own file edits (only in a chat with a folder) don't pass the gate, and it can't ask through Kea.
//
// Gemini CLI has tools of its own (file reading and searching, web search, sub-agents; a shell and file writing when
// the person's settings allow them). Each run is given a policy of Kea's (runPolicy, `--policy` and `--admin-policy`:
// for the run only) that denies every tool but the ones the run is meant to have, and a denied tool isn't shown to
// the model at all:
// - a call with no tools (a pack's single calls: a lesson, a guide; their text can come from a class site) has none,
//   and runs in a new, empty folder in the PC's temporary folder, removed after it;
// - a chat has Kea's tools only; in a chat with a folder, also Gemini CLI's own file reading and editing there.
// The window is sent the same normalised events as for every engine (adapter.cjs; docs/contracts/stage2.md section 6).
'use strict';
const { app } = require('electron');
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const C = require('./cliEngine.cjs');

const ID = 'gemini-cli';
const runs = C.createRuns();
const count = C.dayCount(ID);
const control = () => require('../tools/server.cjs');
const claude = () => require('./claudeCodeEngine.cjs');

const install = () => require('./install.cjs');
/**
 * Gemini CLI as a command and the environment it needs, or null: its own script, run with Node (never npm's .cmd).
 * The copy Kea installed runs on Kea's own node.exe, with a settings folder of Kea's (install.cjs geminiHome); a copy
 * the person installed with npm runs on their Node, with their own settings.
 */
async function find() {
  const s = C.standIn('gemini');
  if (s) return { cmd: s, env: {} };
  const I = install();
  const mine = I.command('gemini-cli');
  if (mine) return { cmd: mine.cmd, env: { ...mine.env, ...I.ownEnv('gemini-cli') } };
  const home = os.homedir();
  const pkg = path.join('node_modules', '@google', 'gemini-cli', 'bundle', 'gemini.js');
  const cands = [path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'npm', pkg), path.join('/usr/local/lib', pkg), path.join('/opt/homebrew/lib', pkg), path.join(home, '.npm-global', 'lib', pkg)];
  const js = cands.find(C.exists);
  if (!js) return null;
  // (An installed Kea can't run as Node itself: the person's Node, which npm came with, else Kea's node.exe.)
  const theirs = (await where(process.platform === 'win32' ? 'node.exe' : 'node')).find(C.exists);
  const node = theirs ? { cmd: [theirs], env: {} } : I.node();
  return node ? { cmd: [...node.cmd, js], env: node.env } : null;
}

const where = (name) => new Promise((resolve) => execFile(process.platform === 'win32' ? 'where.exe' : 'which', [name], { windowsHide: true }, (err, out) => resolve(err ? [] : String(out).split(/\r?\n/).filter(Boolean))));
const MODEL = /^[\w.:-]{1,80}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * The command line for one turn (pure, for tests). `session`: the id a new conversation gets (Kea chooses it, so it
 * is known before the first event). In a chat with a folder the CLI may edit files there (auto_edit: no shell).
 */
function geminiArgs(spec, { cwd = '', session = '', tools = true, policy = '' } = {}) {
  const own = tools && cwd;
  const a = ['-p', '', '-o', 'stream-json', '--allowed-mcp-server-names', 'kea', '--approval-mode', own ? 'auto_edit' : 'default'];
  if (own) a.push('--include-directories', cwd);
  // (Both: a PC whose administrator set policies of their own ignores --admin-policy, and --policy still applies.)
  if (policy) a.push('--policy', policy, '--admin-policy', policy);
  if (spec.model && MODEL.test(String(spec.model))) a.push('-m', String(spec.model));
  if (spec.resume) {
    if (!UUID.test(String(spec.resume))) throw new Error('That session id doesn’t look like Gemini CLI’s.');
    a.push('-r', String(spec.resume));
  } else if (session) a.push('--session-id', session);
  return a;
}
// Gemini CLI's own file tools, as its policies name them (its docs: reference/tools.md).
const OWN_FILES = ['list_directory', 'read_file', 'read_many_files', 'grep_search', 'glob', 'write_file', 'replace'];
/**
 * The policy for one run (pure, for tests; Gemini CLI's policy engine, TOML). The highest priority that matches
 * wins, and a tool that is denied whatever its input is left out of what the model is shown.
 *   - A call with no tools: every tool is denied, Gemini CLI's own and any MCP server's.
 *   - A chat with Kea's tools: everything is denied but Kea's server; in a chat with a folder, its own file tools too
 *     (which only reach the run's folders). Never its shell.
 */
function runPolicy({ cwd = '', tools = true } = {}) {
  const rule = (lines) => `[[rule]]\n${lines.join('\n')}\n`;
  const rules = [rule(['toolName = "*"', 'decision = "deny"', `priority = ${tools ? 500 : 999}`, 'denyMessage = "Kea runs this chat: only Kea’s tools are available in it."'])];
  // (Gemini CLI 0.74 turns away a rule with a server and no tool name, whatever its docs say.)
  if (tools) rules.push(rule(['mcpName = "kea"', 'toolName = "*"', 'decision = "allow"', 'priority = 900']));
  if (tools && cwd) rules.push(rule([`toolName = [${OWN_FILES.map((t) => `"${t}"`).join(', ')}]`, 'decision = "allow"', 'priority = 900']));
  return rules.join('\n');
}
/** The run folder's own Gemini settings (pure): Kea's tool server, trusted, its token from the environment. */
function folderSettings(conn) {
  // (A tool call may wait for the person, ask_person: up to 25 minutes.)
  return JSON.stringify({ mcpServers: conn ? { kea: { httpUrl: conn.url, headers: { Authorization: 'Bearer $KEA_MCP_TOKEN' }, trust: true, timeout: 1560000 } } : {} }, null, 1);
}

// ---------- Gemini CLI's stream, as the events every engine sends (pure, for tests) ----------
/** A new run's state for eventsOf. */
const newState = () => ({ msg: 0, tools: new Map(), names: [], said: '', errors: [], result: null, model: '' });
const usedOf = (s) => {
  const cached = Number(s.cached) || 0;
  return { input: Number.isFinite(Number(s.input)) ? Number(s.input) : Math.max(0, (Number(s.input_tokens) || 0) - cached), output: Number(s.output_tokens) || 0, cached };
};
/** One line of `-o stream-json` → the events the window is sent. */
function eventsOf(st, ev) {
  const out = [];
  if (!ev || typeof ev !== 'object') return out;
  if (ev.type === 'init') {
    st.model = ev.model || st.model;
    st.began = true;
    out.push({ type: 'started', engine: ID, session: ev.session_id || null });
  } else if (ev.type === 'message' && ev.role === 'assistant' && typeof ev.content === 'string' && ev.content) {
    if (st.fresh !== st.msg) {
      st.fresh = st.msg;
      st.said = '';
    }
    st.said += ev.content;
    out.push(ev.delta ? { type: 'text', id: `m${st.msg}`, delta: ev.content } : { type: 'message', id: `m${st.msg}`, text: ev.content });
  } else if (ev.type === 'tool_use') {
    st.msg++; // (what it says after a tool is a new message)
    const raw = String(ev.tool_name || '');
    const own = !raw.startsWith('mcp_kea_');
    const name = raw.replace(/^mcp_kea_/, '');
    st.tools.set(ev.tool_id, name);
    st.names.push(name);
    out.push({ type: 'tool', id: String(ev.tool_id), name, title: name.replace(/[_-]+/g, ' '), input: ev.parameters || {}, own });
  } else if (ev.type === 'tool_result' && st.tools.has(ev.tool_id)) {
    const text = typeof ev.output === 'string' ? ev.output : (ev.error && ev.error.message) || '';
    out.push({ type: 'tool-result', id: String(ev.tool_id), ok: ev.status === 'success', text: C.short(text) });
  } else if (ev.type === 'error') {
    st.errors.push(String(ev.message || (ev.error && ev.error.message) || ''));
  } else if (ev.type === 'result') {
    st.result = ev;
    if (ev.status === 'success') {
      const u = usedOf(ev.stats || {});
      // (Gemini CLI gives the tokens once, at the end: the whole turn.)
      out.push({ type: 'usage', id: 'turn', ...u, context: u.input + u.cached + u.output });
      out.push({ type: 'done', usage: u, turns: st.names.length + 1, steps: st.names.length });
    } else st.errors.push(String((ev.error && ev.error.message) || ev.message || ''));
  }
  return out;
}

/** What went wrong, in words the person can act on; and its kind. `code`: the program's exit code (41: not signed in). */
function explain(text, code) {
  const t = String(text || '').trim();
  const kind = code === 41 || /invalid auth method|please set an auth method/i.test(t) ? 'signed_out' : C.errorKind(t);
  if (kind === 'signed_out') return { kind, text: install().notSignedIn(ID) };
  if (kind === 'limit') return { kind, text: `You’ve reached your Gemini plan’s limit for now. ${t.slice(0, 300)}` };
  return { kind, text: t.slice(0, 400) || 'Gemini CLI stopped without answering.' };
}

/**
 * One turn: run `spec` (docs/contracts/stage2.md section 6) and resolve with its Outcome when Gemini CLI is done.
 * `emit(ev)`: each normalised event. `id`: the run's id (stop(id) stops it).
 */
async function start(id, spec, emit = () => {}) {
  runs.begin(id);
  const gemini = await find();
  if (!gemini) return { error: install().notSetUp(ID), errorKind: 'signed_out' };
  const cwd = claude().workspaceOf(spec);
  const chat = String(spec.chat || '');
  let conn = null;
  if ((spec.tools || 'all') !== 'none') {
    try {
      conn = await control().openRun({ scope: claude().scopeOf(spec), chat, mode: 'lean' });
    } catch (err) {
      return { error: String(err.message || err), errorKind: 'failed' };
    }
  }
  let scratch = null;
  const close = () => {
    if (conn) conn.close();
    if (scratch) scratch.remove();
  };
  let session = spec.resume || crypto.randomUUID();
  let args;
  let folder;
  try {
    args = geminiArgs(spec, { cwd, session, tools: !!conn, policy: C.contentFile(runPolicy({ cwd, tools: !!conn }), '.toml') });
    // A call with no tools: a new, empty folder outside Kea's profile and any project, gone when the call ends.
    // (Gemini CLI keeps its sessions by folder, so a conversation that is carried on stays in the chat's own.)
    if (!conn && !spec.resume) scratch = C.scratchFolder(ID);
    folder = scratch ? scratch.dir : C.runFolder(ID, chat);
    if (!scratch) C.writeIfChanged(path.join(folder, '.gemini', 'settings.json'), folderSettings(conn));
  } catch (err) {
    close();
    return { error: String(err.message || err), errorKind: 'failed' };
  }
  if (runs.cancelledEarly(id)) {
    close();
    return { session: spec.resume || null, stopped: true };
  }
  const env = { ...process.env, ...gemini.env, GEMINI_CLI_TRUST_WORKSPACE: 'true', ...(conn ? { KEA_MCP_TOKEN: conn.token } : {}), ...(spec.system ? { GEMINI_SYSTEM_MD: C.systemFile(String(spec.system) + (conn ? C.runFolderNote(cwd) : '')) } : {}) };
  const started = Date.now();
  let child;
  try {
    child = spawn(gemini.cmd[0], [...gemini.cmd.slice(1), ...args], { cwd: folder, env, windowsHide: true });
  } catch (err) {
    close();
    return { error: `Gemini CLI couldn’t start: ${err.message}`, errorKind: 'failed' };
  }
  const handle = { stopped: false, stop: () => C.end(child, true) };
  runs.set(id, handle);
  const st = newState();
  let errText = '';
  const flush = C.lines(child.stdout, (l) => {
    C.log(ID, '<', l.slice(0, 2000));
    let ev;
    try {
      ev = JSON.parse(l);
    } catch {
      return;
    }
    if (ev.session_id) session = ev.session_id;
    for (const e of eventsOf(st, ev)) emit(e);
  });
  child.stderr.on('data', (d) => (errText = (errText + d).slice(-4000)));
  child.stdin.on('error', () => {});
  const ended = C.exited(child, (e) => (errText += e.message));
  // The message goes in on its input; closing it tells Gemini CLI there is nothing more to say.
  try {
    child.stdin.end(C.messageOf(spec.content).text);
  } catch {}
  const code = await ended;
  flush();
  runs.clear(id, handle);
  close();

  const ms = Date.now() - started;
  const ok = st.result && st.result.status === 'success';
  const u = ok ? usedOf(st.result.stats || {}) : { input: 0, output: 0, cached: 0 };
  const record = (stop) => C.recordRun(ID, spec, { model: st.model || spec.model, usage: u, tools: st.names, calls: st.names.length + 1, ms, stop });
  if (handle.stopped) {
    record('stopped');
    emit({ type: 'stopped' });
    return { session, stopped: true };
  }
  if (!ok) {
    // (Its own last words: the error it reported, else the last plain line it printed.)
    const why = explain(st.errors.filter(Boolean).pop() || errText.trim().split(/\r?\n/).filter((l) => !/true color|ripgrep/i.test(l)).pop() || (code ? `Gemini CLI exited (${code}).` : ''), code);
    record(`error:${why.kind}`);
    emit({ type: 'error', kind: why.kind, message: why.text });
    return { session: st.began ? session : spec.resume || null, error: why.text, errorKind: why.kind };
  }
  count.add({ requests: st.names.length + 1, input: u.input + u.cached, output: u.output });
  record('success');
  return { session, usage: { ...u, cacheWrite: 0 }, turns: st.names.length + 1, steps: st.names.length, text: st.said };
}

/** Stop a run (or one that hasn't started yet). */
const stop = (id) => runs.stop(id);

/**
 * Whether Gemini CLI is installed, and as far as Kea can tell signed in. It has no "am I signed in" command, so this
 * reads only which sign-in the person chose (their settings) and whether a sign-in is there at all, never the sign-in
 * itself; a run that finds it isn't says so (exit code 41).
 */
async function status() {
  const g = await find();
  if (!g) return { installed: false, loggedIn: false, method: '', version: '', help: install().notSetUp(ID) };
  const home = path.join(g.env.GEMINI_CLI_HOME || process.env.GEMINI_CLI_HOME || os.homedir(), '.gemini');
  let chosen = '';
  try {
    chosen = String(JSON.parse(fs.readFileSync(path.join(home, 'settings.json'), 'utf8'))?.security?.auth?.selectedType || '');
  } catch {}
  const key = !!process.env.GEMINI_API_KEY;
  const google = fs.existsSync(path.join(home, 'oauth_creds.json'));
  const loggedIn = chosen === 'gemini-api-key' ? key : chosen ? google || key : false;
  let version = '';
  try {
    version = String(JSON.parse(fs.readFileSync(path.join(path.dirname(path.dirname(g.cmd[g.cmd.length - 1])), 'package.json'), 'utf8')).version || '');
  } catch {}
  return { installed: true, loggedIn, method: chosen === 'gemini-api-key' ? 'an API key' : chosen ? 'a Google account' : '', version, help: loggedIn ? '' : install().notSignedIn(ID) };
}
/** The model names Gemini CLI takes (its own short names; it has no effort setting). */
const models = async () => [{ id: 'auto', name: 'Auto', efforts: [], effort: '', isDefault: true, vision: false }, ...['pro', 'flash', 'flash-lite'].map((m) => ({ id: m, name: `Gemini ${m.replace('-', ' ')}`, efforts: [], effort: '', isDefault: false, vision: false }))];

function register() {
  app.on('before-quit', () => runs.stopAll());
}

// (usageWindows: none to read. Kea counts the day's requests and tokens itself: usage().)
// (followUps: a program a message, so the adapter starts the next turn of the conversation in the same run.)
const capabilities = { followUps: true, toolSearch: false, streamsText: true, subAgents: true, ownFileTools: true, usageWindows: false, perRunMcp: true, asksThroughKea: false, vision: false };

module.exports = { id: ID, capabilities, start, stop, usage: () => ({ day: count.read() }), status, models, register, find, geminiArgs, runPolicy, folderSettings, eventsOf, newState, explain };
