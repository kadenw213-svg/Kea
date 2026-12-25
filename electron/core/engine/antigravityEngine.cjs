// The Antigravity CLI engine: a conversation turn runs Antigravity CLI (`agy`, Google's command-line app that took
// over from Gemini CLI for free and Google One accounts in June 2026; signed in by the person with their Google
// account) in the background, from the main process: print mode with stream-json in and out, the message on its
// input. Checked with Antigravity CLI 1.6.3 (Kea Suite research/kea-core-packs/engine-spikes.md).
//
// Antigravity has tools of its own (a shell, file reading and writing, web pages) and, on a Google account, runs
// them without asking. Kea's runs are given settings for the run only that deny them (runSettings):
// - a call with no tools (a pack's single calls: a lesson, a guide; their text can come from a class site) has none
//   at all, and runs in a new, empty folder in the PC's temporary folder that holds only Kea's instructions for the
//   call and is removed after it;
// - a chat has Kea's tools only; in a chat with a folder, also Antigravity's own file reading and editing there.
//
// A chat runs in a folder of its own (in Kea's profile). That folder's `.agents/mcp_config.json` names
// Kea's tool server for this run (Antigravity doesn't fill a token in from the environment, so the run's one-time
// token is in that file, which is removed when the run ends) and its `AGENTS.md` holds Kea's instructions. The
// permission to call Kea's tools is given for the run only (`--settings`, never saved). Nothing is written to the
// person's own ~/.gemini or into their project; the chat's folder, when it has one, is added with --add-dir.
// Antigravity lists an MCP server's tools by name and loads each on demand; Kea still gives it the lean list
// (find_tools, use_tool and the pinned tools), so what it is told about is short. Kea's gate is the only gate for
// Kea's tools. The CLI's own file edits (only in a chat with a folder) don't pass the gate, and it can't ask through Kea.
// The window is sent the same normalised events as for every engine (adapter.cjs; docs/contracts/stage2.md section 6).
'use strict';
const { app } = require('electron');
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cli = require('./cli.cjs');
const C = require('./cliEngine.cjs');

const ID = 'antigravity';
const runs = C.createRuns();
const count = C.dayCount(ID);
const control = () => require('../tools/server.cjs');
const claude = () => require('./claudeCodeEngine.cjs');

const where = (name) => new Promise((resolve) => execFile(process.platform === 'win32' ? 'where.exe' : 'which', [name], { windowsHide: true }, (err, out) => resolve(err ? [] : String(out).split(/\r?\n/).filter(Boolean))));
/** Antigravity CLI's program as a command ([file] or a stand-in), or null. Its installer puts it in %LOCALAPPDATA%\agy\bin. */
async function find() {
  const s = C.standIn(ID);
  if (s) return s;
  const home = os.homedir();
  const cands = [path.join(process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'agy', 'bin', 'agy.exe'), path.join(home, '.local', 'bin', 'agy'), '/usr/local/bin/agy', '/opt/homebrew/bin/agy'];
  for (const c of cands) if (C.exists(c)) return [c];
  for (const c of await where(process.platform === 'win32' ? 'agy.exe' : 'agy')) if (C.exists(c)) return [c];
  return null;
}

// Antigravity's own tools, as its permission rules name them (antigravity.google/docs/permissions, the CLI tab).
// A deny rule wins over an allow rule and over every mode, the person's own settings included.
const OWN_SHELL = ['command(*)'];
const OWN_FILES = ['read_file(*)', 'write_file(*)'];
const OWN_WEB = ['read_url(*)', 'execute_url(*)'];
/**
 * The settings for one run only (`--settings`: never saved; pure, for tests). Without them the person's own apply,
 * and a Google account's default is the "auto" mode, where Antigravity runs commands and reads and writes files
 * without asking: an allow list with nothing in it refuses nothing.
 *   - A call with no tools: every tool of its own and every MCP server is denied, and anything else would ask
 *     ("strict"), which in print mode is a refusal.
 *   - A chat with Kea's tools: only Kea's server is allowed. Its own shell and web tools are denied; its own file
 *     tools too, except in a chat with a folder, where it may read and edit files there (accept-edits).
 * Its terminal sandbox is off for the run: no command runs at all, and with it on Antigravity offers the model a way
 * to ask for a command outside it ("unsandboxed"), which no rule of a personal account can deny: the asking alone
 * ends a run that has nobody to answer.
 */
function runSettings({ cwd = '', tools = true } = {}) {
  if (!tools) return { agentMode: '', toolPermission: 'strict', enableTerminalSandbox: false, allowNonWorkspaceAccess: false, permissions: { allow: [], ask: [], deny: [...OWN_SHELL, ...OWN_FILES, ...OWN_WEB, 'mcp(*)'] } };
  return { agentMode: cwd ? 'accept-edits' : '', toolPermission: 'request-review', enableTerminalSandbox: false, allowNonWorkspaceAccess: false, permissions: { allow: ['mcp(kea/*)'], ask: [], deny: [...OWN_SHELL, ...(cwd ? [] : OWN_FILES), ...OWN_WEB] } };
}

// (Antigravity still lists its own tools to the model in a call with none: the first real calls spent two or three
// steps each trying them.)
const NO_TOOLS_NOTE = '\n\nThis call has no tools. Every tool you are shown is switched off and will be refused: call none of them, don’t look at any file or folder, and answer from the message alone. Never mention tools, files or this note in your answer.';

const MODEL = /^[\w.:-]{1,80}$/;
const EFFORTS = ['none', 'low', 'medium', 'high', 'xhigh', 'max'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * The command line for one turn (pure, for tests). Each flag carries its value after "=": print mode would otherwise
 * take the next flag as its prompt. In a chat with a folder the CLI may edit files there (accept-edits).
 */
function agyArgs(spec, { cwd = '', tools = true } = {}) {
  const a = ['--input-format=stream-json', '--output-format=stream-json', '--print=', `--settings=${JSON.stringify(runSettings({ cwd, tools }))}`];
  if (!tools) a.push('--disable-slash-commands');
  else if (cwd) a.push(`--add-dir=${cwd}`, '--mode=accept-edits');
  if (spec.model && MODEL.test(String(spec.model))) a.push(`--model=${spec.model}`);
  if (spec.effort && EFFORTS.includes(String(spec.effort))) a.push(`--effort=${spec.effort}`);
  if (spec.resume) {
    if (!UUID.test(String(spec.resume))) throw new Error('That conversation id doesn’t look like Antigravity’s.');
    a.push(`--conversation=${spec.resume}`);
  }
  return a;
}
/** The run folder's MCP config (pure): Kea's tool server with this run's one-time token. */
const folderMcp = (conn) => JSON.stringify({ mcpServers: { kea: { serverUrl: conn.url, headers: { Authorization: `Bearer ${conn.token}` } } } }, null, 1);
/** The message as one line of stream-json input. */
const inputLine = (content) => `${JSON.stringify({ event: 'user', message: { role: 'user', content: [{ type: 'text', text: C.messageOf(content).text }] } })}\n`;

// ---------- Antigravity's stream, as the events every engine sends (pure, for tests) ----------
/** A new run's state for eventsOf. */
const newState = () => ({ tools: new Map(), counted: new Set(), names: [], said: '', saidStep: -1, calls: 0, soFar: { input: 0, output: 0, cached: 0 }, result: null, began: false });
const usedOf = (u) => ({ input: Number(u.input_tokens) || 0, output: Number(u.output_tokens) || 0, cached: Number(u.cache_read_tokens) || 0 });
/** One line of `--output-format stream-json` → the events the window is sent. */
function eventsOf(st, ev) {
  const out = [];
  if (!ev || typeof ev !== 'object') return out;
  if (ev.event === 'init') {
    st.began = true;
    out.push({ type: 'started', engine: ID, session: ev.conversation_id || null });
  } else if (ev.event === 'step_update' && ev.step_update) {
    const s = ev.step_update;
    const id = `s${s.step_index}`;
    if (s.step_type === 'agent_response') {
      if (typeof s.text_delta === 'string' && s.text_delta) {
        if (st.saidStep !== s.step_index) {
          st.saidStep = s.step_index;
          st.said = '';
        }
        st.said += s.text_delta;
        out.push({ type: 'text', id, delta: s.text_delta });
      }
      if (typeof s.thinking_delta === 'string' && s.thinking_delta) out.push({ type: 'thinking', id, delta: s.thinking_delta });
      // (One model call's tokens come with the step when it is done.)
      if (s.usage && s.state === 'DONE' && !st.counted.has(id)) {
        st.counted.add(id);
        const u = usedOf(s.usage);
        st.calls++;
        st.soFar.input += u.input;
        st.soFar.output += u.output;
        st.soFar.cached += u.cached;
        out.push({ type: 'usage', id, ...u, context: u.input + u.cached + u.output });
      }
    } else if (s.step_type === 'tool') {
      const info = s.tool_info || {};
      const p = info.parameters && typeof info.parameters === 'object' ? info.parameters : {};
      if (!st.tools.has(id)) {
        // (Kea's tools come through Antigravity's own call_mcp_tool; anything else is a tool of its own.)
        const keas = s.tool_name === 'call_mcp_tool' && p.ServerName === 'kea';
        const name = keas ? String(p.ToolName || '') : s.tool_name === 'call_mcp_tool' ? `${p.ServerName}: ${p.ToolName}` : String(s.tool_name || 'tool');
        st.tools.set(id, name);
        st.names.push(name);
        out.push({ type: 'tool', id, name, title: name.replace(/[_-]+/g, ' '), input: keas || s.tool_name === 'call_mcp_tool' ? p.Arguments || {} : p, own: !keas });
      }
      if (s.state === 'DONE' || s.state === 'ERROR') out.push({ type: 'tool-result', id, ok: s.state === 'DONE', text: C.short(typeof info.output === 'string' ? info.output : (info.error && info.error.message) || '') });
    }
  } else if (ev.event === 'result' && ev.result) {
    st.result = ev.result;
    if (ev.result.status === 'SUCCESS' && !(ev.result.denied_actions || []).length) out.push({ type: 'done', usage: { ...st.soFar }, turns: Math.max(1, st.calls), steps: st.names.length });
  }
  return out;
}

/** What went wrong, in words the person can act on; and its kind. */
function explain(text) {
  const t = String(text || '').trim();
  const kind = C.errorKind(t);
  if (kind === 'signed_out') return { kind, text: 'Antigravity CLI isn’t signed in. Open a terminal and run “agy login”, then try again. Kea never signs in for you.' };
  if (kind === 'limit') return { kind, text: `You’ve reached your Google plan’s limit for now. ${t.slice(0, 300)}` };
  return { kind, text: t.slice(0, 400) || 'Antigravity CLI stopped without answering.' };
}

/**
 * One turn: run `spec` (docs/contracts/stage2.md section 6) and resolve with its Outcome when Antigravity is done.
 * `emit(ev)`: each normalised event. `id`: the run's id (stop(id) stops it).
 */
async function start(id, spec, emit = () => {}) {
  runs.begin(id);
  const agy = await find();
  if (!agy) return { error: 'Antigravity CLI isn’t installed. Install it from antigravity.google (its command-line app, “agy”), run “agy login”, then choose it again.', errorKind: 'signed_out' };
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
  let folder = '';
  let scratch = null;
  const mcpFile = () => path.join(folder, '.agents', 'mcp_config.json');
  const close = () => {
    if (conn) conn.close();
    // (The token in it is no use once the connection is closed; the file goes all the same.)
    if (conn && folder) fs.rmSync(mcpFile(), { force: true });
    if (scratch) scratch.remove();
  };
  let args;
  try {
    args = agyArgs(spec, { cwd, tools: !!conn });
    // A call with no tools: a new, empty folder outside Kea's profile and any project, gone when the call ends.
    if (!conn) scratch = C.scratchFolder(ID);
    folder = scratch ? scratch.dir : C.runFolder(ID, chat);
    if (conn) C.writeIfChanged(mcpFile(), folderMcp(conn));
    // Kea's instructions, as the folder's own (Antigravity has no system-prompt flag).
    if (spec.system || !conn) C.writeIfChanged(path.join(folder, 'AGENTS.md'), String(spec.system || '') + (conn ? C.runFolderNote(cwd) : NO_TOOLS_NOTE));
    else fs.rmSync(path.join(folder, 'AGENTS.md'), { force: true });
  } catch (err) {
    close();
    return { error: String(err.message || err), errorKind: 'failed' };
  }
  if (runs.cancelledEarly(id)) {
    close();
    return { session: spec.resume || null, stopped: true };
  }
  const started = Date.now();
  let child;
  try {
    child = spawn(agy[0], [...agy.slice(1), ...args], { cwd: folder, env: process.env, windowsHide: true });
  } catch (err) {
    close();
    return { error: `Antigravity CLI couldn’t start: ${err.message}`, errorKind: 'failed' };
  }
  const handle = { stopped: false, stop: () => C.end(child, true) };
  runs.set(id, handle);
  const st = newState();
  let session = spec.resume || null;
  let errText = '';
  const flush = C.lines(child.stdout, (l) => {
    C.log(ID, '<', l.slice(0, 2000));
    let ev;
    try {
      ev = JSON.parse(l);
    } catch {
      return;
    }
    const conv = ev.conversation_id || (ev.result && ev.result.conversation_id) || (ev.step_update && ev.step_update.conversation_id);
    if (conv) session = conv;
    for (const e of eventsOf(st, ev)) emit(e);
  });
  child.stderr.on('data', (d) => (errText = (errText + d).slice(-4000)));
  child.stdin.on('error', () => {});
  const ended = C.exited(child, (e) => (errText += e.message));
  // The message goes in as one stream-json line; closing its input tells Antigravity there is nothing more to say.
  try {
    child.stdin.end(inputLine(spec.content));
  } catch {}
  const code = await ended;
  flush();
  runs.clear(id, handle);
  close();

  const ms = Date.now() - started;
  const r = st.result;
  const denied = r && (r.denied_actions || []).length;
  const ok = r && r.status === 'SUCCESS' && !denied;
  const record = (stop) => C.recordRun(ID, spec, { model: spec.model, usage: st.soFar, tools: st.names, calls: st.calls, ms, stop });
  if (handle.stopped) {
    record('stopped');
    emit({ type: 'stopped' });
    return { session, stopped: true };
  }
  if (!ok) {
    const why = explain((r && r.error) || errText.trim().split(/\r?\n/).pop() || (code ? `Antigravity CLI exited (${code}).` : ''));
    record(`error:${why.kind}`);
    emit({ type: 'error', kind: why.kind, message: why.text });
    return { session: st.began || r ? session : spec.resume || null, error: why.text, errorKind: why.kind };
  }
  count.add({ requests: Math.max(1, st.calls), input: st.soFar.input + st.soFar.cached, output: st.soFar.output });
  record('success');
  return { session, usage: { ...st.soFar, cacheWrite: 0 }, turns: Math.max(1, st.calls), steps: st.names.length, text: st.said.replace(/\n$/, '') || String(r.response || '').replace(/\n$/, '') };
}

/** Stop a run (or one that hasn't started yet). */
const stop = (id) => runs.stop(id);

/** Whether Antigravity CLI is installed and signed in (`agy login --status`: Kea never reads the sign-in itself). */
async function status() {
  const agy = await find();
  if (!agy) return { installed: false, loggedIn: false, method: '', version: '', help: 'Antigravity CLI isn’t installed. Install it from antigravity.google (its command-line app, “agy”).' };
  const [v, a] = await Promise.all([cli.runShort(agy, ['--version']), cli.runShort(agy, ['login', '--status'])]);
  const loggedIn = a.code === 0 && !/not signed in/i.test(a.out);
  return { installed: true, loggedIn, method: loggedIn ? (/signed in (?:via|as|with) ([^\n(]+)/i.exec(a.out) || [])[1]?.trim().replace(/[.\s]+$/, '') || '' : '', version: (/(\d+\.\d+\.\d+)/.exec(v.out) || [])[1] || '', help: loggedIn ? '' : 'Antigravity CLI isn’t signed in. Open a terminal and run “agy login”. Kea never signs in for you.' };
}
/** The models the person's account has (`agy models`: one "id<tab>name" a line). No AI request. */
async function models() {
  const agy = await find();
  if (!agy) return [];
  const r = await cli.runShort(agy, ['models'], 30000);
  return String(r.out)
    .split(/\r?\n/)
    .map((l) => /^([\w.:-]+)\t(.+)$/.exec(l.trim()))
    .filter(Boolean)
    .map((m, i) => ({ id: m[1], name: m[2].trim(), efforts: EFFORTS, effort: '', isDefault: i === 0, vision: false }));
}

function register() {
  app.on('before-quit', () => runs.stopAll());
}

// (usageWindows: `agy usage` shows the account's quota, but its output wasn't seen signed in. Kea counts the day's
// requests and tokens itself: usage().)
// (followUps: a program a message, so the adapter starts the next turn of the conversation in the same run.)
const capabilities = { followUps: true, toolSearch: false, streamsText: true, subAgents: true, ownFileTools: true, usageWindows: false, perRunMcp: true, asksThroughKea: false, vision: false };

module.exports = { id: ID, capabilities, start, stop, usage: () => ({ day: count.read() }), status, models, register, find, agyArgs, runSettings, folderMcp, inputLine, eventsOf, newState, explain };
