// The person's own Claude connectors in Kea (Kea 0.137, Settings → AI → "Use my Claude connectors"): when Kea's AI runs
// on their own Claude plan (assistantPlan.cjs), the MCP servers and claude.ai connectors they set up for Claude on this
// PC work in Kea too, beside Kea's own tools.
//
// How it works (pure parts here, tested in test/ownai/connectors.test.mjs):
// - Found: their user-scope servers in ~/.claude.json (mcpServers), and the servers Claude itself reported on its last
//   run here (the stream's system/init mcp_servers: this is how claude.ai connectors such as "claude.ai Gmail" are
//   seen, since they live in their Claude account, not in a file). Folder-scope servers (~/.claude.json projects[dir])
//   belong to that folder and are listed, but not used: Kea doesn't run in their folders.
// - Loaded: the run leaves out --strict-mcp-config, so Claude loads their own servers and connectors itself. Kea's own
//   tools still come through Kea's private connection (--mcp-config), as before. Off: the old flags, exactly.
// - Allowed: the run stays in dontAsk (anything not allowed is refused, never a hanging question). Allowed are Kea's own
//   tools, connector tools that only read (by name: get_, list_, search_, read_, fetch_ ... on each connector found), and
//   whatever the person allowed for themselves in their own Claude settings (~/.claude/settings.json permissions.allow,
//   mcp__ rules only). Their own deny rules apply too, and a connector they switch off in Kea is denied as a whole.
//   Anything that writes or sends (create_, send_, delete_ ...) is refused unless they allowed it themselves.
// - Nothing about connectors leaves this PC: the list of names is kept in userData (claude-connectors.json) for the
//   Settings list and the next run's permissions. Usage reports carry only tool names, with a person's own server name
//   replaced by "connector" (usageTally.cjs cleanTool).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

// Verbs at the start of a tool name that only read. (No "query", "run" or "check": those can change things.)
const READ_VERBS = ['get', 'list', 'search', 'read', 'find', 'fetch', 'view', 'show', 'lookup', 'describe', 'download', 'retrieve', 'browse', 'preview', 'inspect', 'count', 'suggest'];
// Words that mean a tool writes, sends or deletes: never allowed by Kea's read rule, whatever verb it starts with.
const WRITE_WORDS = /(^|[_-])(create|update|delete|remove|send|post|write|edit|set|add|move|trash|archive|share|reply|forward|upload|insert|append|modify|patch|put|publish|invite|assign|apply|mark|label|approve|cancel|execute|run|respond|merge|close|comment|draft|spam|rename|copy|request|submit|pay|transfer|book|schedule)([_-]|$)/i;

/** A server's name as Claude puts it in tool names: anything but letters, digits, _ and - becomes _. */
const idOf = (name) => String(name || '').replace(/[^A-Za-z0-9_-]/g, '_');
const readJson = (f) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
};
/** Kea's own control server (Settings → AI → let other apps use Kea), when the person added it to Claude themselves. */
const isKeaOwn = (name, cfg) => name === 'kea' || /(127\.0\.0\.1|localhost):4849\b/.test(String(cfg?.url || '')) || !!cfg?.env?.KEA_MCP_ENDPOINT;
const usableId = (id) => !!id && !id.includes('__') && id !== 'kea' && id !== 'kea_approval';

/** Whether a connector tool (its own name, after mcp__server__) only reads, by its name. */
function readsOnly(tool) {
  const t = String(tool || '');
  if (!t || WRITE_WORDS.test(t)) return false;
  return READ_VERBS.some((v) => t === v || t.startsWith(`${v}_`) || t.startsWith(`${v}-`) || new RegExp(`^${v}[A-Z]`).test(t));
}

/**
 * The connectors found on this PC: [{ name, id, scope: 'user' | 'claude.ai' | 'folder', folder?, status?, usable }].
 * `home`: the home folder (tests pass a scratch one). `cache`: what Claude reported on its last run here.
 */
function discover({ home = os.homedir(), cache = null } = {}) {
  const out = [];
  const seen = new Set();
  const status = new Map((cache?.servers || []).map((s) => [String(s.name), String(s.status || '')]));
  const cj = readJson(path.join(home, '.claude.json')) || {};
  for (const [name, cfg] of Object.entries(cj.mcpServers && typeof cj.mcpServers === 'object' ? cj.mcpServers : {})) {
    const id = idOf(name);
    if (isKeaOwn(name, cfg) || !usableId(id) || seen.has(id)) continue;
    seen.add(id);
    out.push({ name, id, scope: 'user', ...(status.has(name) ? { status: status.get(name) } : {}), usable: true });
  }
  for (const s of cache?.servers || []) {
    const name = String(s?.name || '');
    const id = idOf(name);
    if (!/^claude\.ai /i.test(name) || !usableId(id) || seen.has(id)) continue;
    seen.add(id);
    out.push({ name: name.replace(/^claude\.ai /i, ''), id, scope: 'claude.ai', status: String(s.status || ''), usable: true });
  }
  let folders = 0;
  for (const [dir, p] of Object.entries(cj.projects && typeof cj.projects === 'object' ? cj.projects : {})) {
    for (const [name, cfg] of Object.entries(p?.mcpServers && typeof p.mcpServers === 'object' ? p.mcpServers : {})) {
      if (isKeaOwn(name, cfg) || folders >= 50) continue;
      folders++;
      out.push({ name, id: idOf(name), scope: 'folder', folder: dir, usable: false });
    }
  }
  return out;
}

/** The person's own Claude permission rules for MCP tools (~/.claude/settings.json): { allow, deny }. */
function userRules({ home = os.homedir() } = {}) {
  const s = readJson(path.join(home, '.claude', 'settings.json')) || {};
  const pick = (list) =>
    (Array.isArray(list) ? list : [])
      .map(String)
      .filter((r) => /^mcp__[A-Za-z0-9_-]+(__[A-Za-z0-9_*-]+)?$/.test(r) && !/^mcp__kea(_approval)?(__|$)/.test(r))
      .slice(0, 200);
  return { allow: pick(s.permissions?.allow), deny: pick(s.permissions?.deny) };
}

/**
 * The permission settings for one run with connectors on: { allow, deny } (Claude permission rules). `servers`: from
 * discover(). `off`: connector ids the person switched off in Kea. `rules`: userRules().
 */
function permissions({ servers = [], off = [], rules = { allow: [], deny: [] } } = {}) {
  const offSet = new Set(off.map(String));
  const allow = [];
  const deny = [...rules.deny];
  for (const s of servers) {
    if (!s.usable) continue;
    if (offSet.has(s.id)) {
      deny.push(`mcp__${s.id}`);
      continue;
    }
    for (const v of READ_VERBS) allow.push(`mcp__${s.id}__${v}_*`, `mcp__${s.id}__${v}-*`);
  }
  // (Their own allow rules, except for a connector they switched off in Kea.)
  for (const r of rules.allow) if (!offSet.has(r.split('__')[1])) allow.push(r);
  return { allow: [...new Set(allow)], deny: [...new Set(deny)] };
}

/** What Claude reported about MCP servers at the start of a run (system/init), names and status only. */
function fromInit(ev) {
  if (ev?.type !== 'system' || ev.subtype !== 'init' || !Array.isArray(ev.mcp_servers)) return null;
  return { servers: ev.mcp_servers.filter((s) => s && typeof s.name === 'string' && s.name !== 'kea').slice(0, 100).map((s) => ({ name: s.name.slice(0, 100), status: String(s.status || '').slice(0, 40) })), at: Date.now() };
}

/** A connector tool's name as a person reads it: "mcp__claude_ai_Gmail__search_threads" → "Gmail: search threads". */
function label(name) {
  const m = /^mcp__(.+?)__(.+)$/.exec(String(name || ''));
  if (!m || m[1] === 'kea') return String(name || '').replace(/^mcp__kea__/, '');
  return `${m[1].replace(/^claude_ai_/, '').replace(/_/g, ' ')}: ${m[2].replace(/[_-]+/g, ' ')}`;
}

// ---------- In Kea (the main process) ----------
const cacheFile = () => path.join(require('electron').app.getPath('userData'), 'claude-connectors.json');
const settings = () => require('../settings.cjs');
/** Whether runs on the person's own plan use their connectors (Settings → AI, on by default). */
const enabled = () => settings().get('assistant.connectors', true) !== false;
const offList = () => {
  const v = settings().get('assistant.connectorsOff', []);
  return Array.isArray(v) ? v.map(String) : [];
};
function readCache() {
  return readJson(cacheFile());
}
/** Keep what Claude reported at the start of a run (only when it changed). */
function noteInit(ev) {
  const c = fromInit(ev);
  if (!c) return;
  try {
    const old = readCache();
    if (JSON.stringify(old?.servers) === JSON.stringify(c.servers)) return;
    fs.writeFileSync(cacheFile(), JSON.stringify(c));
  } catch {}
}
/** The connectors for Settings, with whether each is switched off. */
function list() {
  const off = new Set(offList());
  const cache = readCache();
  return { on: enabled(), checkedAt: cache?.at || null, connectors: discover({ cache }).map((s) => ({ ...s, off: off.has(s.id) })) };
}
/** For one run: null (connectors off) or { allow, deny }. */
function forRun() {
  if (!enabled()) return null;
  return permissions({ servers: discover({ cache: readCache() }), off: offList(), rules: userRules() });
}

module.exports = { READ_VERBS, idOf, readsOnly, discover, userRules, permissions, fromInit, label, enabled, list, forRun, noteInit };
