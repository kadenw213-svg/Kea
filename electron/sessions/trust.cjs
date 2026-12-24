// "Trusted for normal work" (2026-12-11): a project the person approved once, in Kea's dialog, so its Claude Code
// sessions don't stop to ask for everyday work inside the folder. Kea still never starts Claude Code with permission
// checks skipped (no bypassPermissions, nothing added to its settings): Claude Code asks as usual, and Kea answers the
// prompts that fall in the classes below by itself, writing each one in the session's log. Everything else is shown
// to the person as before.
//
// Allowed without asking:
//   - files: reading and changing files inside the folder (not Kea's or Claude Code's own setup files in it, and not
//     a pipeline file, which changes through Kea's tools so it's checked first);
//   - kea: Kea's project tools (the folder's pipelines, notes, the post queue, stats). None of them can approve a post;
//   - web: web search and reading web pages;
//   - pipelines: running the folder's pipelines (each pipeline's own spending limit still applies).
//   - commands: a short list of commands that only look (ls, dir, git status…), with nothing chained and no path
//     outside the folder.
// Still asked: anything outside the folder, any other command, anything once the folder's daily spending limit is
// reached, and anything public (posts only go into the approval queue; a connection that sends asks in Kea anyway).
// A pipeline's own Claude Code step is never trusted this way (its prompt can carry outside text: audit H4).
// Pure, so the tests check every class.
'use strict';
const path = require('path');

/** What the dialog lists, in the person's words (the window shows the same list). */
const ALLOWS = [
  { id: 'files', label: 'Read and change files inside the folder' },
  { id: 'kea', label: 'Use Kea’s tools for this project: its pipelines, notes, the post queue and stats' },
  { id: 'web', label: 'Search the web and read web pages' },
  { id: 'pipelines', label: 'Run this folder’s pipelines (each one’s own spending limit still applies)' },
  { id: 'commands', label: 'Commands that only look: ls, dir, pwd, git status, git diff, git log, git show' }
];
const ASKS = [
  'Anything outside the folder',
  'Any other command',
  'Anything once the folder’s daily spending limit is reached',
  'Anything public: posts only go into the approval queue, and you approve each one'
];

const FILE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const READ_TOOLS = new Set(['Read', 'Grep', 'Glob', 'LS', 'NotebookRead']);
const WEB_TOOLS = new Set(['WebSearch', 'WebFetch']);
/** Kea's project server's name in a session (its tools are mcp__kea_project__…). */
const PROJECT_SERVER = 'kea_project';

/** Files inside the folder that are never changed without asking: setup that could widen what a session may do. */
const GUARDED = /(^|[\\/])(\.claude|\.git|\.kea|\.vscode|\.mcp\.json|\.kea-project\.json)([\\/]|$)|\.keaflow$|\.keapipe$|\.kearuns$|\.keaversions$/i;

const norm = (p) => path.resolve(String(p)).replace(/[\\/]+$/, '').toLowerCase();
/** Whether `p` (absolute, or relative to the folder) is the folder or inside it. */
function inside(folder, p) {
  if (!folder || p == null || p === '') return false;
  const s = String(p);
  if (/^~/.test(s)) return false;
  const abs = path.isAbsolute(s) ? s : path.join(folder, s);
  const f = norm(folder);
  const x = norm(abs);
  return x === f || x.startsWith(`${f}${path.sep}`) || x.startsWith(`${f}/`);
}

// ---------- Commands ----------
const LOOK = /^(ls|dir|pwd|cd)$/i;
const GIT_LOOK = /^(status|diff|log|show|branch)$/i;
// (Flags that write files, run programs or change git's config are never "only looking".)
const GIT_BAD = /^(-c|--output|-o|--ext-diff|--textconv|--exec|--upload-pack|--receive-pack|--config|-C|--git-dir|--work-tree|--paginate|-p\b.*\|)/i;
/** Whether a shell command only looks, inside the folder. */
function lookOnly(command, folder) {
  const c = String(command || '').trim();
  if (!c || c.length > 300) return false;
  // Nothing chained, redirected, substituted or escaped.
  if (/[;&|<>`$\n\r(){}\\^%!]/.test(c.replace(/\\(?=[\w .-])/g, '/'))) return false;
  const words = c.split(/\s+/);
  const args = words.slice(1);
  const pathsOk = args.every((a) => a.startsWith('-') || (!/(^|[\\/])\.\.([\\/]|$)/.test(a) && !/^[a-zA-Z]:/.test(a) && !a.startsWith('/') ? true : inside(folder, a)) && !/^~/.test(a));
  if (!pathsOk) return false;
  if (LOOK.test(words[0])) return words[0].toLowerCase() !== 'cd' || args.length === 0 || args.every((a) => inside(folder, a));
  if (words[0].toLowerCase() === 'git') {
    if (!GIT_LOOK.test(words[1] || '')) return false;
    return args.slice(1).every((a) => !GIT_BAD.test(a));
  }
  return false;
}

/**
 * Whether Kea answers this permission prompt by itself. `req`: Claude Code's can_use_tool request ({ tool_name,
 * input }). `ctx.folder`: the project folder; `ctx.overLimit`: the folder's daily spending limit is reached. Returns
 * { allow, cls, label } (cls: one of ALLOWS' ids) or { allow: false, why }.
 */
function decide(req, ctx = {}) {
  const tool = String((req && (req.tool_name || req.tool)) || '');
  const input = (req && req.input) || {};
  const folder = String(ctx.folder || '');
  const no = (why) => ({ allow: false, why });
  const yes = (cls) => ({ allow: true, cls, label: (ALLOWS.find((a) => a.id === cls) || {}).label || cls });
  if (!folder || !path.isAbsolute(folder)) return no('no project folder');
  if (ctx.overLimit) return no('the folder’s daily spending limit is reached');
  if (FILE_TOOLS.has(tool)) {
    const f = input.file_path || input.notebook_path || input.path;
    if (!inside(folder, f)) return no('outside the folder');
    if (GUARDED.test(path.relative(folder, path.isAbsolute(String(f)) ? String(f) : path.join(folder, String(f))))) return no('a setup or pipeline file');
    return yes('files');
  }
  if (READ_TOOLS.has(tool)) {
    const f = input.file_path || input.notebook_path || input.path;
    // (Grep and Glob without a path search the folder the session runs in: the project folder.)
    if (f === undefined || f === null || f === '' ? true : inside(folder, f)) return yes('files');
    return no('outside the folder');
  }
  if (WEB_TOOLS.has(tool)) return yes('web');
  if (tool.startsWith(`mcp__${PROJECT_SERVER}__`)) return yes(/__pipeline_run$/.test(tool) ? 'pipelines' : 'kea');
  if (tool === 'Bash' || tool === 'PowerShell') return lookOnly(input.command, folder) ? yes('commands') : no('a command that isn’t on the short list');
  return no('not one of the trusted kinds');
}

/** The consent a project needs to be trusted: what the dialog showed, and when. */
function cleanTrust(t) {
  if (!t || typeof t !== 'object' || t.on !== true) return null;
  return { on: true, at: Number(t.at) || Date.now(), allows: ALLOWS.map((a) => a.id) };
}

module.exports = { decide, lookOnly, inside, cleanTrust, ALLOWS, ASKS, PROJECT_SERVER, GUARDED };
