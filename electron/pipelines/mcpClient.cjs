// Pipelines: the "Use a tool from an MCP server" step's client (Kea 0.138, gap audit P2). Kea already serves its own
// tools over MCP (electron/mcp/server.cjs); this is the other direction: a pipeline step connects to an MCP server the
// person names, lists its tools and calls one.
//
// - Transport: MCP "Streamable HTTP" (spec 2025-06-18): every message is a POST of JSON-RPC; the answer is JSON or a
//   short event stream (text/event-stream) holding it; the server may hand out a session id (Mcp-Session-Id) that goes
//   on every later request. Servers that run as a local command (stdio) aren't started from a pipeline: a shared
//   pipeline file must never be able to run a program on this PC.
// - Safety: requests go through the safe fetcher (net.cjs: https only, no home network unless the step allows it, every
//   redirect kept to the same host). A sign-in is a Connection (a key, or "Sign in with a service"), added here for the
//   server's own host only, and never returned to the page.
// - What a server says is data, not instructions (it can be written to steer an AI): the step marks its items as from
//   an outside tool, and the AI step treats them like web pages.
'use strict';

const PROTOCOL = '2025-06-18';

/** The JSON-RPC answer with this id in a response body (JSON, or an event stream's data lines). */
function readAnswer(res, id) {
  const type = String(res.headers?.['content-type'] || '').toLowerCase();
  const text = Buffer.isBuffer(res.body) ? res.body.toString('utf8') : String(res.body ?? '');
  const msgs = [];
  if (type.includes('text/event-stream')) {
    // (Events are separated by a blank line; an event's data lines join with new lines.)
    for (const block of text.split(/\r?\n\r?\n/)) {
      const data = block
        .split(/\r?\n/)
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).replace(/^ /, ''))
        .join('\n');
      if (!data.trim()) continue;
      try {
        const j = JSON.parse(data);
        msgs.push(...(Array.isArray(j) ? j : [j]));
      } catch {}
    }
  } else if (text.trim()) {
    try {
      const j = JSON.parse(text);
      msgs.push(...(Array.isArray(j) ? j : [j]));
    } catch {
      throw new Error(`The MCP server didn’t answer in MCP’s format (${res.status}${type ? `, ${type.split(';')[0]}` : ''}).`);
    }
  }
  return msgs.find((m) => m && m.id === id) || null;
}

/** Plain words for a failed MCP request. */
function httpError(res, host) {
  if (res.status === 401 || res.status === 403) return `The MCP server at ${host} refused Kea (${res.status}). Check the sign-in: add a Connection for ${host} and name it in this step.`;
  if (res.status === 404) return `There’s no MCP server at that address on ${host} (404). Check the address (it often ends in /mcp).`;
  if (res.status === 405) return `${host} doesn’t take MCP requests at that address (405). Kea connects to MCP servers over Streamable HTTP.`;
  // (Kea 0.150: busy and down said in plain words, with what to do.)
  if (res.status === 429) return `The MCP server at ${host} is busy (429: too many requests). Wait a minute and try again.`;
  if (res.status >= 500) return `The MCP server at ${host} had a problem of its own (${res.status}). It’s usually brief: try again in a few minutes.`;
  return `The MCP server at ${host} answered ${res.status}.`;
}

/**
 * A JSON-RPC error from the server in plain words (Kea 0.150). The server's own message is kept (it often says exactly
 * what's wrong), cut short, with what the code means in front.
 */
function rpcError(err, method, tool) {
  const msg = String(err?.message || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  const code = Number(err?.code);
  const what = tool ? `the tool “${tool}”` : `“${method}”`;
  if (code === -32601) return `The MCP server doesn’t have ${what}${msg ? ` (${msg})` : ''}. Press Refresh on the server in Settings → Connections to see its tools now.`;
  if (code === -32602) return `${tool ? `“${tool}”` : 'The server'} didn’t accept the values it was given${msg ? `: ${msg}` : ''}. Check the tool’s settings.`;
  if (code === -32603) return `The MCP server had a problem running ${what}${msg ? `: ${msg}` : ''}.`;
  if (code === -32700 || code === -32600) return `The MCP server couldn’t read Kea’s request${msg ? ` (${msg})` : ''}.`;
  return `The MCP server said: ${msg || (Number.isFinite(code) ? `error ${code}` : 'error')}`;
}
/** Whether an error is a dropped connection worth one more try (never a time limit, never a refusal). */
const dropped = (e) => /closed the connection before answering|ECONNRESET|socket hang up|EPIPE/i.test(String(e?.message || e));

/**
 * A client with what it needs handed in (the tests pass the real net.cjs and a fake store): request(req, opts) as in
 * net.cjs; getConnection(name, host) as in credAdapter.cjs; applyAuth(req, auth, secret) as in net.cjs.
 */
function makeClient({ request, getConnection, applyAuth, version = '0' }) {
  /** A session with one server: { call(method, params), notify(method, params), secrets }. */
  async function open({ url, credential, allowLocal = false, timeoutMs = 60000 }) {
    let u;
    try {
      u = new URL(String(url || '').trim());
    } catch {
      throw new Error('Type the MCP server’s address (it starts with https://).');
    }
    const host = u.host;
    const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname);
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && (local || allowLocal))) throw new Error('Kea connects only to secure (https) MCP servers.');
    const name = String(credential || '').trim();
    let conn = null;
    if (name) {
      conn = await getConnection(name, u.hostname.toLowerCase());
      if (!conn) throw new Error(`The connection “${credential}” isn’t set up for ${u.hostname} (Settings → Pipelines → Connections, allowed for this site).`);
    }
    const secrets = new Set(conn?.value ? [conn.value] : []);
    let session = '';
    let n = 0;
    let renewed = false;
    const send = async (msg, ms = timeoutMs) => {
      let req = {
        method: 'POST',
        url: u.href,
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': PROTOCOL, ...(session ? { 'mcp-session-id': session } : {}) },
        body: JSON.stringify(msg)
      };
      if (conn) req = applyAuth(req, { type: conn.kind || 'bearer', header: conn.headerName, param: conn.paramName, credential }, conn.value);
      const res = await request(req, { allowLocal: local || allowLocal, httpsOnly: !(local || allowLocal), timeoutMs: ms, maxBytes: 20 * 1048576, allowHop: (next) => new URL(next).host === host, userAgent: 'Kea' });
      if (res.headers?.['mcp-session-id']) session = String(res.headers['mcp-session-id']);
      return res;
    };
    let init = null;
    const handshake = async () => {
      init = await rpc('initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'Kea', version } }, { again: false });
      await notify('notifications/initialized').catch(() => {});
    };
    /**
     * One request and its answer (Kea 0.150, reliability):
     *   - a session the server forgot (404 with a session id) starts a new session and asks once more;
     *   - a sign-in the server refuses (401) is renewed once, then asked again (a token can end before its time);
     *   - a dropped connection is tried once more, except a tool call (it may have run already: never twice).
     */
    async function rpc(method, params, { again = true, ms = timeoutMs, tool = '' } = {}) {
      const id = ++n;
      let res;
      try {
        res = await send({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) }, ms);
      } catch (e) {
        if (again && method !== 'tools/call' && dropped(e)) return rpc(method, params, { again: false, ms, tool });
        if (/took too long/.test(String(e?.message || ''))) throw new Error(`${tool ? `“${tool}”` : `The MCP server at ${host}`} didn’t answer within ${Math.round(ms / 1000)} seconds, so Kea stopped waiting.${tool ? ' Raise “Time limit for each call” under Advanced if it’s a slow tool.' : ''}`);
        throw e;
      }
      if (res.status === 404 && session && again && method !== 'initialize') {
        session = '';
        await handshake();
        return rpc(method, params, { again: false, ms, tool });
      }
      if (res.status === 401 && conn && name && !renewed && typeof getConnection === 'function') {
        renewed = true;
        const fresh = await getConnection(name, u.hostname.toLowerCase(), { force: true }).catch((e) => {
          throw new Error(`The MCP server at ${host} no longer accepts the sign-in “${name}”. ${String(e?.message || e).replace(/^“[^”]*”: /, '')}`);
        });
        if (fresh?.value && fresh.value !== conn.value) {
          conn = fresh;
          secrets.add(fresh.value);
          return rpc(method, params, { again, ms, tool });
        }
      }
      if (!res.ok) throw new Error(httpError(res, host));
      const a = readAnswer(res, id);
      if (!a) throw new Error(`The MCP server at ${host} didn’t answer “${method}”.`);
      if (a.error) throw new Error(rpcError(a.error, method, tool));
      return a.result;
    }
    const call = (method, params, o) => rpc(method, params, o);
    const notify = async (method, params) => {
      const res = await send({ jsonrpc: '2.0', method, ...(params ? { params } : {}) });
      return res.status;
    };
    await handshake();
    return { call, notify, secrets, server: { name: String(init?.serverInfo?.name || host), version: String(init?.serverInfo?.version || '') }, host };
  }

  /** Every tool the server offers: [{ name, title?, description, input_schema, changes }]. */
  async function listTools(a = {}) {
    const s = await open(a);
    const tools = [];
    let cursor;
    for (let page = 0; page < 20; page++) {
      const r = await s.call('tools/list', cursor ? { cursor } : {});
      for (const t of Array.isArray(r?.tools) ? r.tools : []) {
        if (!t || typeof t.name !== 'string') continue;
        const ann = t.annotations || {};
        tools.push({
          name: t.name,
          ...(t.title || ann.title ? { title: String(t.title || ann.title) } : {}),
          description: String(t.description || '').slice(0, 2000),
          input_schema: t.inputSchema && typeof t.inputSchema === 'object' ? t.inputSchema : { type: 'object', properties: {} },
          // (Audit 2026-12-11: every tool counts as one that may change or send things, whatever the server marks it,
          // so Kea asks first. The window lets through only tools the person marked safe in Kea, or ones on Kea's own
          // list (src/lib/pipelines/mcpSafety.ts). The server's readOnlyHint is kept as its claim, for showing only.)
          changes: true,
          readOnlyHint: ann.readOnlyHint === true
        });
      }
      cursor = r?.nextCursor;
      if (!cursor) break;
    }
    return { server: s.server, tools };
  }

  /** Call one tool: { content: text, data (structured content), isError, files? }. */
  async function callTool(a = {}) {
    const name = String(a.tool || '').trim();
    if (!name) throw new Error('Choose the tool to use.');
    // (Kea 0.150: a time limit for the tool itself, apart from connecting: toolTimeoutMs, default 2 minutes.)
    const toolMs = Math.min(30 * 60e3, Math.max(1000, Number(a.toolTimeoutMs) || 120e3));
    const s = await open({ ...a, timeoutMs: Math.min(Number(a.timeoutMs) || 60000, 60000) });
    const r = await s.call('tools/call', { name, arguments: a.args && typeof a.args === 'object' && !Array.isArray(a.args) ? a.args : {} }, { ms: toolMs, tool: name });
    const parts = Array.isArray(r?.content) ? r.content : [];
    const text = parts
      .map((p) => (p?.type === 'text' ? String(p.text ?? '') : p?.type === 'resource' && p.resource?.text ? String(p.resource.text) : p?.type === 'resource_link' ? `${p.name || ''} ${p.uri || ''}`.trim() : p?.type ? `[${p.type}]` : ''))
      .filter(Boolean)
      .join('\n\n');
    let data = r?.structuredContent && typeof r.structuredContent === 'object' ? r.structuredContent : null;
    if (!data && /^\s*[[{]/.test(text)) {
      try {
        data = JSON.parse(text);
      } catch {}
    }
    const scrub = (v) => {
      let t = typeof v === 'string' ? v : JSON.stringify(v);
      for (const x of s.secrets) if (x && x.length >= 4) t = t.split(x).join(`****${x.slice(-4)}`);
      return typeof v === 'string' ? t : JSON.parse(t);
    };
    return { server: s.server.name, text: scrub(text), data: data ? scrub(data) : null, isError: !!r?.isError };
  }

  return { listTools, callTool };
}

let client = null;
function main() {
  if (!client) {
    const net = require('./net.cjs');
    const { getConnection } = require('./credAdapter.cjs');
    let version = '0';
    try {
      version = require('electron').app.getVersion();
    } catch {}
    client = makeClient({ request: net.request, getConnection, applyAuth: net.applyAuth, version });
  }
  return client;
}

module.exports = { makeClient, readAnswer, rpcError, listTools: (a) => main().listTools(a), callTool: (a) => main().callTool(a), PROTOCOL };
