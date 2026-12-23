// For the web agent tests: run the real "Browse the web for me" step (packs/pipelines/lib/nodes/web.ts) in plain Node,
// with a scripted AI and a stand-in for the main process that reads pages from the local test site
// (fixtures/pageServer.cjs) through html.cjs. Every request the step sends is measured: its size in tokens (about 4
// characters each) and what it would be billed with prompt caching (cached re-reads at a tenth, new text written to the
// cache at 1.25×), so before/after numbers can be compared.
import path from 'node:path';
import { createRequire } from 'node:module';
import { bundleWith, src } from './stubBundle.mjs';

const require = createRequire(import.meta.url);
const H = require(path.resolve(src('electron/core/connect/html.cjs')));
const WEB = require(path.resolve(src('electron/core/connect/web.cjs')));

const S = (globalThis.__SIM ||= { chats: {}, sent: [], usage: [], opens: [], script: [], step: 0, pages: new Map() });
const STORE = `export const editorRegistry = new Map(); export const useTabs = { getState: () => ({ tabs: [], activeId: null }), subscribe: () => () => {} }; export const toast = () => {};`;
const CHATS = `
const S = globalThis.__SIM;
export const useAssistant = { getState: () => ({ chats: S.chats, set: (p) => { S.chats = p.chats; } }), subscribe: () => () => {} };
export const chatOf = (id) => S.chats[id] || { items: [], usage: { input: 0, output: 0, cached: 0 }, messages: [] };
export function patchChat() {}`;

let W;
export async function loadAgent() {
  if (W) return W;
  globalThis.window = globalThis;
  W = await bundleWith(`export * from '${src('packs/pipelines/lib/pure.ts')}'; export * from '${src('packs/pipelines/lib/webSpecs.ts')}'; import '${src('packs/pipelines/lib/nodes/web.ts')}';`, {
    'src/store': STORE,
    'src/lib/assistant': `export const onKea = () => false; export const onOwnPlan = () => false; export const capModel = (m) => m; export const ask = async () => {}; export const stop = () => {};`,
    'src/components/assistant/assistantStore': CHATS,
    'src/core/settings': `export const setting = () => undefined; export const openSettings = () => {};`,
    'src/lib/api': `export const api = { pipelinesWeb: (op, a) => globalThis.__SIM.web(op, a), assistant: { stop: () => {}, send: (id, req) => globalThis.__SIM.send(id, req) }, usage: { add: async () => {} } };`,
    'src/lib/save': `export const silently = (f) => f();`,
    'src/lib/open': `export const openPaths = async () => {};`,
    'src/lib/google': `export {};`
  });
  return W;
}

const tok = (s) => Math.ceil(String(s).length / 4);
/** The request as cacheable blocks, in order (system, tools, then every message block). */
const blocksOf = (req) => [JSON.stringify(req.system || ''), JSON.stringify(req.tools || []), ...req.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [{ type: 'text', text: m.content }]).map((b) => `${m.role}:${JSON.stringify(b)}`))];

/**
 * A page as the agent's browser gives it: title, visible text (40,000-character parts) and links. content 'main' (Kea
 * 0.139, the default): the main process's own plain-download reader (web.cjs plainView: the main content as Markdown);
 * 'whole': the whole visible text, as before.
 */
async function readLocal(url, offset = 0, content = 'main') {
  const res = await fetch(url);
  const html = await res.text();
  if (content !== 'whole') {
    const v = WEB._agent.plainView(html, url, { content });
    S.pages.set(url, v.text);
    return { url, title: v.title, text: v.text.slice(offset, offset + 40000), ...(v.text.length > offset + 40000 ? { more: `The text continues: open the same address again with offset ${offset + 40000} (of ${v.text.length}).` } : {}), ...(offset ? {} : { links: v.links.map((l) => ({ ...l, allowed: true })) }) };
  }
  const root = H.parse(html);
  const t = H.pageText(root);
  const text = `${t.title ? '' : ''}${t.text}`;
  // (Links in a nav bar, header, footer or sidebar are marked, as the real browser's reader marks them.)
  const chrome = new Set(['nav a[href]', 'header a[href]', 'footer a[href]', 'aside a[href]'].flatMap((s) => H.selectAll(root, s)).map((a) => H.absolute(a.attrs.href, url)));
  const links = H.links(root, url).map((l) => ({ text: l.text, url: l.url, allowed: true, ...(chrome.has(l.url) ? { nav: true } : {}) }));
  S.pages.set(url, text);
  return { url, title: t.title, text: text.slice(offset, offset + 40000), ...(text.length > offset + 40000 ? { more: `The text continues: open the same address again with offset ${offset + 40000} (of ${text.length}).` } : {}), ...(offset ? {} : { links: links.slice(0, 300) }) };
}

/**
 * Run the web agent step once. `script` is the AI: a list of turns, each a list of [toolName, input] (or a function of
 * the request returning one). Returns the step's result and one entry per request: tokens sent, cache read/written.
 */
export async function runAgent({ base, script, config = {}, web: webOverride }) {
  const W = await loadAgent();
  Object.assign(S, { chats: {}, sent: [], usage: [], opens: [], script, step: 0, content: config.content || 'main' });
  const prev = [];
  S.web = async (op, a = {}) => {
    if (webOverride) {
      const r = await webOverride(op, a);
      if (r !== undefined) return r;
    }
    if (op === 'kea-web-search') return false;
    if (op === 'agent-start') return { id: 'ag', problems: [] };
    if (op === 'agent-end') return { log: [], refused: [], captcha: [] };
    if (op === 'agent-open') {
      S.opens.push(a);
      return readLocal(a.url, a.offset || 0, S.content);
    }
    if (op === 'agent-click') return { error: 'No clicks in this test.' };
    if (op === 'remember' || op === 'run-pages') return [];
    if (op === 'stop') return true;
    return { error: `Unknown web operation “${op}”.` };
  };
  S.send = async (_id, req) => {
    const blocks = blocksOf(req);
    const sizes = blocks.map(tok);
    // The longest earlier request that this one starts with is a cache hit; the rest is written to the cache.
    let hit = 0;
    for (const p of prev) if (p.length <= blocks.length && p.every((b, i) => b === blocks[i])) hit = Math.max(hit, p.length);
    prev.push(blocks);
    const read = sizes.slice(0, hit).reduce((a, b) => a + b, 0);
    const write = sizes.slice(hit).reduce((a, b) => a + b, 0);
    const output = 150;
    S.sent.push(JSON.parse(JSON.stringify(req)));
    S.usage.push({ total: read + write, read, write, output, billed: Math.round(read * 0.1 + write * 1.25 + output) });
    const turn = S.script[S.step++];
    const uses = typeof turn === 'function' ? turn(req) : turn;
    const content = !uses || !uses.length ? [{ type: 'text', text: 'Finished.' }] : uses.map(([name, input], k) => ({ type: 'tool_use', id: `t${S.step}_${k}`, name, input }));
    return { content, stop_reason: uses && uses.length ? 'tool_use' : 'end_turn', usage: { input_tokens: 0, output_tokens: output, cache_read_input_tokens: read, cache_creation_input_tokens: write }, model: 'claude-sonnet-5-5' };
  };
  const flow = {
    v: 1,
    name: 'T',
    nodes: [{ id: 'w', type: 'webagent', title: 'w', x: 0, y: 0, config: { ...W.defaultConfig('webagent'), goal: 'Find the item code on each big page', sites: '127.0.0.1', allowLocal: true, startUrls: `${base}/big/1`, collect: [{ field: 'code', type: 'text', about: 'The item code' }], ...config } }],
    edges: []
  };
  const host = { tabId: 'pipe', folder: 'C:\\work', ask: async () => ({ files: [] }), opened() {}, onStop() {} };
  const r = await W.executeFlow({ flow, execId: 'sim', trigger: 'manual', host, stopped: () => false, sleep: async () => {} });
  const u = S.usage;
  return {
    result: r.nodes.w,
    requests: u,
    opens: S.opens.length,
    sent: S.sent,
    totals: { requests: u.length, sent: u.reduce((a, x) => a + x.total, 0), billed: u.reduce((a, x) => a + x.billed, 0), largest: Math.max(0, ...u.map((x) => x.total)) }
  };
}
