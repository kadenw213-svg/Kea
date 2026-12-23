// Pipelines, "Use a tool from an MCP server" at run time (Kea 0.138). Declared in ../integSpecs.ts; the connection to
// the server is the main process's (electron/core/connect/mcpClient.cjs), handed in through setMcpWeb (nodes/integApp.ts),
// so the tests use a fake.
// - Its settings ({{ }} filled in) go to the tool once, or once for each item.
// - A tool that changes or sends things asks first (approval card with exactly what it will be given) and never runs in
//   a test run; a read-only tool doesn't run in a test run either (nothing outside is reached), it says what it would do.
// - What the tool gives back becomes the item: its structured result as values, its text as the item's text, marked as
//   coming from an outside tool.
import { registerRun } from '../engine';
import { askApproval, asksFirst, countWords, unmarked } from '../approval';
import { fillFor } from './apps';
import { logOutside } from './send';
import type { ActivityEntry } from '../activity';
import type { Item } from '../types';
import type { WebFn } from './apps';
import { mcpStepChanges } from '../../../../src/core/packs/api/mcpSafety';

let web: WebFn | null = null;
export function setMcpWeb(w: WebFn | null) {
  web = w;
}
const errText = (e: any) => String(e?.message || e).replace(/^Error: /, '');
const hostOf = (u: any) => {
  try {
    return new URL(String(u)).host;
  } catch {
    return String(u || '');
  }
};

registerRun(
  'mcp',
  async (ctx) => {
    const node = ctx.node;
    const c0 = node.config || {};
    if (!web) throw new Error('This copy of Kea can’t use MCP servers yet. Restart Kea to finish its update.');
    const tool = String(c0.tool || '').trim();
    if (!tool) throw new Error('Choose the tool to use (press “Find tools”).');
    const src = ctx.items.length ? ctx.items : [{ json: {} }];
    const groups = c0.each ? src.map((it, i) => ({ items: [it], index: i })) : [{ items: src }];
    const max = Math.max(1, Number(c0.maxCalls) || 50);
    if (groups.length > max) throw new Error(`This would call the tool ${groups.length} times, more than its limit of ${max} a run. Raise “At most this many calls a run” under Advanced if that’s right.`);
    const planned = groups.map((g, k) => ({ key: String(k + 1), items: g.items, c: fillFor(node, ctx, g) }));
    // (Audit 2026-12-11: "doesn't change things" only counts when Kea's rules agree, never from the server's own hint.)
    const changes = mcpStepChanges(c0);
    const host = hostOf(c0.url);
    const what = countWords(planned.length, 'call');
    if (ctx.dry) {
      ctx.step(`Test run: would use “${tool}” on ${host} ${planned.length === 1 ? 'once' : `${planned.length} times`} (nothing was sent).`);
      return planned.map((p) => ({ ...unmarked(p.items[0]), json: { ...unmarked(p.items[0]).json, testRun: true, wouldCall: { tool, server: host, settings: p.c.args || {} } } }));
    }
    const decisions = new Map<string, boolean>();
    if (changes && asksFirst(c0)) {
      const decided = await askApproval(ctx.ask, {
        step: node.title,
        what,
        kind: 'http',
        each: planned.length > 1,
        message: `${node.title}: check and approve ${what} to “${tool}” on ${host}, which can change or send things.`,
        rows: planned.map((p) => ({ key: p.key, title: `“${tool}” on ${host}${planned.length > 1 ? ` (${p.key} of ${planned.length})` : ''}`, fields: [{ key: 'args', label: 'What it gets', value: JSON.stringify(p.c.args || {}, null, 2), long: true }] }))
      });
      for (const d of decided) decisions.set(d.row.key, d.approved);
    }
    const log: ActivityEntry[] = [];
    const out: Item[] = [];
    let ok = 0;
    let bad = 0;
    for (let i = 0; i < planned.length; i++) {
      if (ctx.stopped()) break;
      const p = planned[i];
      const base = unmarked(p.items[0]);
      const entry = { at: new Date().toISOString(), run: ctx.execId, step: node.title, kind: 'http' as const, to: host, what: `${tool} on ${host}` };
      if (decisions.has(p.key) && !decisions.get(p.key)) {
        if (changes) log.push({ ...entry, result: 'rejected' });
        out.push({ ...base, json: { ...base.json, called: false, rejected: true } });
        ctx.step(`Not run (you rejected it): ${tool}`);
        continue;
      }
      if (planned.length > 1) ctx.note(`Call ${i + 1} of ${planned.length}…`);
      try {
        const r = await web('mcp-call', { url: p.c.url, credential: p.c.connection, allowLocal: !!c0.allowLocal, tool, args: p.c.args && typeof p.c.args === 'object' ? p.c.args : {}, toolTimeoutMs: Math.max(5, Number(c0.toolTimeout) || 120) * 1000 });
        const data = r?.data && typeof r.data === 'object' && !Array.isArray(r.data) ? r.data : r?.data !== undefined && r?.data !== null ? { result: r.data } : {};
        const item: Item = { json: { ...data, _tool: tool, _server: r?.server || host, _outside: true, ...(r?.isError ? { toolError: true } : {}) }, ...(r?.text ? { text: String(r.text) } : {}) };
        out.push(item);
        if (r?.isError) {
          bad++;
          ctx.step(`✗ ${tool} said: ${String(r.text || 'an error').slice(0, 200)}`);
          if (changes) log.push({ ...entry, result: 'failed', detail: String(r.text || '').slice(0, 300) });
        } else {
          ok++;
          ctx.step(`Used ${tool} on ${host}`);
          if (changes) log.push({ ...entry, result: 'sent', approved: decisions.has(p.key) ? 'you' : 'not asked' });
        }
      } catch (e) {
        bad++;
        const why = errText(e);
        if (changes) log.push({ ...entry, result: 'failed', detail: why });
        out.push({ ...base, json: { ...base.json, called: false, error: why } });
        ctx.step(`✗ ${tool}: ${why}`);
      }
    }
    await logOutside(ctx, log);
    // (Audit 2026-12-09: a tool's own error came alone, "the tool failed on purpose", without saying which tool said it.)
    const toolSaid = out.find((x) => x.json.toolError)?.text;
    if (bad && !ok) throw new Error(String(out.find((x) => x.json.error)?.json.error || (toolSaid ? `“${tool}” on ${host} said: ${toolSaid}` : `“${tool}” failed.`)).slice(0, 400));
    return out;
  },
  { dry: 'self' }
);
