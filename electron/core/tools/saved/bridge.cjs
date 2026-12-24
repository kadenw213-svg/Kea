// What a saved tool's code may ask of Kea while it runs (docs/contracts/stage7.md, section 2). The code is in a
// sandbox page with no network, no files and no secrets of its own (saved/sandbox.cjs); each `kea.*` call it makes
// arrives here, in the main process, as one operation, and is answered only as far as the tool's own tool.json says:
//   fetch    a request to a host the tool declared, and to nowhere else (every redirect checked the same way).
//            With `connection`: signed here with that connection's saved key, only if the tool declared the
//            connection and the connection is for that host. The key never goes into the page, and is taken out of
//            what comes back. A tool whose effect is "read", and a connection that may only read, send GET and HEAD.
//            In a test, only a "read" tool reaches the real site: the others answer from the test's own mock().
//   read, write, list, remove   files in the tool's own folder (written only under data/) and in scratch/, a
//            folder emptied after each run. Nothing above either folder, by name or through a link.
//   spent    what the call cost, for the connection's spending cap.
//   log      a line kept for the result when the tool fails.
// No Electron in here: the network and the keys are handed in, so the tests use it as it is.
'use strict';
const fs = require('fs');
const path = require('path');
const { parseAllowlist, siteAllowed } = require('../../connect/allowlist.cjs');

const MAX_REQUESTS = 60;
const MAX_BODY = 2 * 1024 * 1024;
const MAX_ANSWER = 5 * 1024 * 1024;
const MAX_FILE = 5 * 1024 * 1024;
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\]|::1)$/;
// (Headers a tool may not set itself: who it is to the site is the connection's to say, and the rest are the request's own.)
const NOT_THEIRS = /^(host|content-length|connection|transfer-encoding|proxy-.*|cookie)$/i;

/** A tool's declared hosts as rules, or an Error naming the ones that can't be declared. */
function hostRules(hosts) {
  const { rules, problems } = parseAllowlist(Array.isArray(hosts) ? hosts : []);
  if (problems.length) throw new Error(problems.join(' '));
  return rules;
}

/** Whether `file` (which may not exist yet) is inside `root`, also once every link on the way is followed. */
function within(root, file) {
  const rel = path.relative(root, file);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return false;
  let real;
  try {
    real = fs.realpathSync(root);
  } catch {
    return false;
  }
  // (The nearest part of the path that exists: a link or junction there may lead out of the folder.)
  let at = file;
  for (;;) {
    try {
      const r = fs.realpathSync(at);
      const back = path.relative(real, r);
      return !back.startsWith('..') && !path.isAbsolute(back);
    } catch {
      const up = path.dirname(at);
      if (up === at) return false;
      at = up;
    }
  }
}

/**
 * o.tool        { id, effect, hosts: [], connections: [] }  (as in tool.json)
 * o.dir         the tool's folder
 * o.scratch     this run's scratch folder
 * o.mode        "call" | "test"
 * o.request     (req, opts) => Promise<{ status, url, headers, body: Buffer }>   (connect/net.cjs request)
 * o.applyAuth   (req, auth, secret) => req                                      (connect/net.cjs applyAuth)
 * o.connection  async (name, host) => { value, kind?, headerName?, paramName? } | null   (connect/credAdapter.cjs)
 * o.may         (connection) => 'read' | 'change' | 'public'                     (connect/caps.cjs; default 'public')
 * → { call(op, args), spent(), logs() }
 */
function createBridge(o) {
  const tool = o.tool;
  const rules = hostRules(tool.hosts);
  const connections = new Set((tool.connections || []).map((c) => String(c).toLowerCase()));
  const may = o.may || (() => 'public');
  const logs = [];
  let requests = 0;
  let spent = null;

  async function doFetch(a) {
    if (++requests > MAX_REQUESTS) throw new Error(`This tool made more than ${MAX_REQUESTS} requests in one call.`);
    let u;
    try {
      u = new URL(String(a.url || ''));
    } catch {
      throw new Error(`“${String(a.url || '').slice(0, 120)}” isn’t a web address.`);
    }
    const local = LOCAL.test(u.hostname);
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) throw new Error('A saved tool reaches sites over https only.');
    if (!siteAllowed(u.href, rules)) throw new Error(`${u.host} isn’t one of the hosts this tool declared (${(tool.hosts || []).join(', ') || 'none'}). A tool reaches only the hosts in its “hosts”: add it with edit_tool if the tool really needs it.`);
    const method = String(a.method || 'GET').toUpperCase();
    if (!/^(GET|HEAD|POST|PUT|PATCH|DELETE)$/.test(method)) throw new Error(`${method} isn’t a method a tool can send.`);
    const reads = method === 'GET' || method === 'HEAD';
    if (tool.effect === 'read' && !reads) throw new Error(`This tool says it only reads (effect "read"), so it can send GET and HEAD, not ${method}. A tool that changes something says so in its effect.`);
    if (o.mode === 'test' && tool.effect !== 'read') throw new Error('A test of a tool that changes, sends or spends never reaches the real site: answer its requests in test.mjs with mock(…).');
    const body = a.body == null ? null : String(a.body);
    if (body && body.length > MAX_BODY) throw new Error('The request’s body is over 2 MB.');
    const headers = {};
    for (const [k, v] of Object.entries(a.headers && typeof a.headers === 'object' ? a.headers : {})) if (!NOT_THEIRS.test(k)) headers[String(k).toLowerCase()] = String(v);
    let req = { url: u.href, method, headers, body };
    let secret = '';
    const name = String(a.connection || '').trim();
    if (name) {
      if (!connections.has(name.toLowerCase())) throw new Error(`This tool didn’t declare the connection “${name}” (its “connections”: ${(tool.connections || []).join(', ') || 'none'}).`);
      if (may(name) === 'read' && !reads) throw new Error(`The connection “${name}” may only read, so it signs GET and HEAD, not ${method}. Only the person can let it change things: set_connection_access asks them.`);
      const c = await o.connection(name, u.hostname.toLowerCase());
      if (!c || !c.value) throw new Error(`The connection “${name}” isn’t set up for ${u.hostname}. Connect it first (connect_service), allowed for this site.`);
      secret = String(c.value);
      req = o.applyAuth(req, { type: c.kind || 'bearer', header: c.headerName, param: c.paramName, credential: name }, secret);
    }
    const res = await o.request(req, { allowLocal: local, timeoutMs: 45_000, maxBytes: MAX_ANSWER, allowHop: (next) => siteAllowed(next, rules), userAgent: 'Kea' });
    // (The key never comes back, also from a site that repeats what it was sent.)
    const clean = (s) => (secret && secret.length >= 4 ? String(s).split(secret).join('[secret]') : String(s));
    const out = {};
    for (const [k, v] of Object.entries(res.headers || {})) if (!/^set-cookie$/i.test(k)) out[k] = clean(Array.isArray(v) ? v.join(', ') : v);
    const buf = Buffer.isBuffer(res.body) ? res.body : Buffer.from(String(res.body ?? ''));
    return { status: res.status, url: clean(res.url || u.href), headers: out, body: a.as === 'base64' ? buf.toString('base64') : clean(buf.toString('utf8')) };
  }

  /** A path the tool named, as a real one: "scratch/…" in the run's scratch folder, the rest in the tool's own. */
  function place(p, writes) {
    const s = String(p || '').replace(/\\/g, '/').replace(/^\.\//, '');
    if (!s || path.isAbsolute(s) || /^[A-Za-z]:/.test(s) || s.split('/').includes('..')) throw new Error(`“${String(p).slice(0, 120)}” isn’t a file this tool can reach: name it inside the tool’s folder (data/…) or scratch/….`);
    const inScratch = s === 'scratch' || s.startsWith('scratch/');
    const root = inScratch ? o.scratch : o.dir;
    const file = path.resolve(root, inScratch ? s.slice(8) : s);
    if (!within(root, file)) throw new Error(`“${String(p).slice(0, 120)}” is outside this tool’s folder.`);
    if (writes && !inScratch && !(s === 'data' || s.startsWith('data/'))) throw new Error('A tool writes only under data/ in its own folder, or under scratch/: its code and tool.json are changed with edit_tool.');
    return file;
  }

  async function call(op, a = {}) {
    switch (op) {
      case 'fetch':
        return doFetch(a);
      case 'read': {
        const f = place(a.path, false);
        const st = fs.statSync(f);
        if (!st.isFile()) throw new Error('That isn’t a file.');
        if (st.size > MAX_FILE) throw new Error('That file is over 5 MB.');
        return fs.readFileSync(f, 'utf8');
      }
      case 'write': {
        const f = place(a.path, true);
        const text = String(a.text ?? '');
        if (text.length > MAX_FILE) throw new Error('That is over 5 MB.');
        fs.mkdirSync(path.dirname(f), { recursive: true });
        // (The folder was just made: check once more that nothing on the way leads out.)
        if (!within(f.startsWith(path.resolve(o.scratch) + path.sep) ? o.scratch : o.dir, f)) throw new Error('That is outside this tool’s folder.');
        fs.writeFileSync(f, text);
        return true;
      }
      case 'list': {
        const f = a.path ? place(a.path, false) : o.dir;
        return fs.readdirSync(f, { withFileTypes: true }).filter((e) => e.isFile() || e.isDirectory()).slice(0, 500).map((e) => (e.isDirectory() ? `${e.name}/` : e.name));
      }
      case 'remove': {
        const f = place(a.path, true);
        fs.rmSync(f, { force: true });
        return true;
      }
      case 'spent': {
        const usd = Number(a.usd);
        if (!Number.isFinite(usd) || usd < 0) throw new Error('spent() takes dollars, 0 or more.');
        spent = (spent || 0) + usd;
        return true;
      }
      case 'log':
        if (logs.length < 50) logs.push(String(a.line ?? '').slice(0, 500));
        return true;
      default:
        throw new Error(`“${op}” isn’t something a tool can ask Kea for.`);
    }
  }

  return { call, spent: () => spent, logs: () => logs.slice() };
}

module.exports = { createBridge, hostRules, within };
