// Pipelines, the other-app steps at run time (Kea 0.138): Microsoft 365 (Outlook email and calendar, Excel in OneDrive),
// Stripe, Shopify, Notion and Airtable. Declared in ../appSpecs.ts. Pure: the web request itself is handed in
// (setAppWeb, nodes/integApp.ts), so the tests use a fake or a local server and nothing real is ever reached.
//
// Like the other sending steps, a step that writes:
// - fills its settings for each item (or once), and checks them all before sending anything;
// - in a test run sends nothing and says what it would do;
// - in a real run asks first ("Ask me before it sends", on by default), with every email, event or row shown;
// - writes what it did to the pipeline's activity log, and never fails after doing some (a retry can't do it twice).
// A step that reads asks for pages until it has the items it was asked for.
import { registerRun, type RunCtx } from '../engine';
import { resolveDeep } from '../expr';
import { askApproval, asksFirst, countWords, unmarked } from '../approval';
import { APP_SERVICE, APP_TYPES, appCall, appError, appRead, appWrites, type AppCall } from '../appSpecs';
import { logOutside } from './send';
import type { ActivityEntry } from '../activity';
import type { FlowNode, Item } from '../types';

export type WebFn = (op: string, args: Record<string, any>) => Promise<any>;
let web: WebFn | null = null;
/** How the steps reach the web (the main process's signed request: electron/core/connect/web.cjs). Tests hand in a fake. */
export function setAppWeb(w: WebFn | null) {
  web = w;
}
const need = () => {
  if (!web) throw new Error('This copy of Kea can’t reach other apps from pipelines yet. Restart Kea to finish its update.');
  return web;
};
const errText = (e: any) => String(e?.message || e).replace(/^Error: /, '');
const hostOf = (u: string) => {
  try {
    return new URL(u).host;
  } catch {
    return '';
  }
};

/** The items a step works on, grouped: one group per item, or one with all. */
function groupsOf(ctx: RunCtx, each: boolean): { items: Item[]; index?: number }[] {
  const src = ctx.items.length ? ctx.items : [{ json: {} }];
  return each ? src.map((it, i) => ({ items: [it], index: i })) : [{ items: src }];
}
/** A node's settings filled in for a group of items. */
export function fillFor(node: FlowNode, ctx: RunCtx, g: { items: Item[]; index?: number }): Record<string, any> {
  const problems: string[] = [];
  const r = resolveDeep({ ...(node.config || {}) }, { ...ctx.expr, items: g.items, index: g.index }, problems);
  if (problems.length) throw new Error(problems.join(' '));
  return r;
}

/** One request through the main process: the answer's JSON (or, with Link pages, the list's entries). */
export async function sendCall(ctx: RunCtx, call: AppCall, connection: string): Promise<{ body: any; list?: Item[] }> {
  const hasBody = call.body !== undefined;
  const r = await need()('http', {
    method: call.method,
    url: call.url,
    query: call.query || [],
    headers: call.headers || [],
    bodyType: hasBody ? 'json' : 'none',
    body: hasBody ? JSON.stringify(call.body) : '',
    authType: 'bearer',
    credential: connection,
    failOnError: true,
    run: `${ctx.execId}:${ctx.node.id}`,
    folder: ctx.folder,
    timeout: 60,
    gapMs: 1000,
    ...(call.linkPages ? { paginate: 'next', itemsPath: call.linkPages.itemsPath, maxPages: call.linkPages.maxPages } : {})
  });
  for (const l of r?.log || []) ctx.step(`${l.method || 'GET'}${l.status ? ` ${l.status}` : ''} ${l.url}`);
  const items: Item[] = Array.isArray(r?.items) ? r.items : [];
  if (call.linkPages) return { body: null, list: items.map((i) => ({ ...i, json: Object.fromEntries(Object.entries(i.json || {}).filter(([k]) => k !== '_response')) })) };
  const json = { ...(items[0]?.json || {}) };
  delete json._response;
  return { body: json };
}

async function readRun(ctx: RunCtx, type: string, service: string): Promise<Item[]> {
  const c = fillFor(ctx.node, ctx, { items: ctx.items.length ? ctx.items : [{ json: {} }] });
  let call: AppCall | null = appCall(type, c);
  if (ctx.dry) {
    ctx.step(`Test run: would ${call.title.toLowerCase()} (nothing was asked).`);
    return [{ json: { testRun: true, wouldRead: call.title, from: hostOf(call.url) } }];
  }
  const max = Math.max(1, Number(c.maxItems) || 100);
  const out: Item[] = [];
  for (let page = 1; call && out.length < max && page <= 100; page++) {
    if (ctx.stopped()) throw new Error('Stopped.');
    if (page > 1) ctx.note(`Page ${page}…`);
    let got;
    try {
      got = await sendCall(ctx, call, String(c.connection || ''));
    } catch (e) {
      throw new Error(appError(service, errText(e)));
    }
    if (got.list) {
      out.push(...got.list);
      break;
    }
    const r = appRead(type, got.body, call, c);
    out.push(...r.items);
    call = r.next;
  }
  return out.slice(0, max);
}

async function writeRun(ctx: RunCtx, type: string, service: string): Promise<Item[]> {
  const node = ctx.node;
  const c0 = node.config || {};
  const each = c0.each !== false || type === 'notion' || type === 'airtable';
  const groups = groupsOf(ctx, each);
  const planned = groups.map((g, k) => {
    const c = fillFor(node, ctx, g);
    try {
      return { key: String(k + 1), items: g.items, c, call: appCall(type, c) };
    } catch (e) {
      throw new Error(groups.length > 1 ? `Item ${k + 1}: ${errText(e)}` : errText(e));
    }
  });
  const max = Math.max(1, Number(c0.maxWrites) || 50);
  const noun = type === 'ms-mail-send' ? 'email' : type === 'ms-cal-add' ? 'event' : type === 'notion' ? 'page' : type === 'airtable' ? 'record' : 'row';
  if (planned.length > max) throw new Error(`This would make ${countWords(planned.length, noun)}, more than its limit of ${max} a run. Raise the limit under Advanced if that’s right.`);
  const what = countWords(planned.length, noun);
  if (ctx.dry) {
    ctx.step(`Test run: would make ${what} in ${service} (nothing was sent).`);
    for (const p of planned) ctx.step(`Would send: ${p.call.title}`);
    return planned.map((p) => ({ ...unmarked(p.items[0]), json: { ...unmarked(p.items[0]).json, testRun: true, wouldSend: { what: p.call.title, ...Object.fromEntries(p.call.preview.map((x) => [x.label, x.value])) } } }));
  }
  // (Outlook's own invitations go to other people: an event with people invited always asks, even with asking off.)
  const mustAsk = (p: (typeof planned)[number]) => asksFirst(c0) || (type === 'ms-cal-add' && String(p.c.attendees || '').trim() !== '');
  const askNow = planned.filter(mustAsk);
  const decisions = new Map<string, boolean>();
  if (askNow.length) {
    const decided = await askApproval(ctx.ask, {
      step: node.title,
      what,
      kind: type === 'ms-mail-send' ? 'email' : 'http',
      each: askNow.length > 1,
      message: `${node.title}: check and approve ${countWords(askNow.length, noun)} for ${service}.`,
      rows: askNow.map((p) => ({ key: p.key, title: `${p.call.title}${planned.length > 1 ? ` (${p.key} of ${planned.length})` : ''}`, fields: p.call.preview.map((x) => ({ key: x.label, label: x.label, value: x.value, ...(x.long ? { long: true } : {}) })) }))
    });
    for (const d of decided) decisions.set(d.row.key, d.approved);
  }
  const log: ActivityEntry[] = [];
  const out: Item[] = [];
  let done = 0;
  let failed = 0;
  const now = () => new Date().toISOString();
  for (let i = 0; i < planned.length; i++) {
    if (ctx.stopped()) break;
    const p = planned[i];
    const base = unmarked(p.items[0]);
    const entry = { at: now(), run: ctx.execId, step: node.title, kind: (type === 'ms-mail-send' ? 'email' : 'http') as ActivityEntry['kind'], to: type === 'ms-mail-send' ? String(p.c.to || '') : `${service} (${hostOf(p.call.url)})`, what: p.call.title };
    if (decisions.has(p.key) && !decisions.get(p.key)) {
      log.push({ ...entry, result: 'rejected' });
      out.push({ ...base, json: { ...base.json, sent: false, rejected: true } });
      ctx.step(`Not sent (you rejected it): ${p.call.title}`);
      continue;
    }
    if (planned.length > 1) ctx.note(`${i + 1} of ${planned.length}…`);
    try {
      const got = await sendCall(ctx, p.call, String(p.c.connection || ''));
      const r = appRead(type, got.body, p.call, p.c);
      done++;
      log.push({ ...entry, result: 'sent', approved: decisions.has(p.key) ? 'you' : 'not asked' });
      out.push({ ...base, json: { ...base.json, ...(r.items[0]?.json || {}), sent: true } });
      ctx.step(`Done: ${p.call.title}`);
    } catch (e) {
      failed++;
      const why = appError(service, errText(e));
      log.push({ ...entry, result: 'failed', detail: why });
      out.push({ ...base, json: { ...base.json, sent: false, error: why } });
      ctx.step(`✗ ${p.call.title}: ${why}`);
    }
  }
  await logOutside(ctx, log);
  if (failed && !done) throw new Error(`Nothing was done: ${out.find((x) => x.json.error)?.json.error}`);
  if (failed) ctx.step(`${countWords(failed, noun)} failed; the rest went through (see each item’s “error”).`);
  return out;
}

for (const type of APP_TYPES)
  registerRun(
    type,
    async (ctx) => {
      const service = APP_SERVICE[type] || type;
      return appWrites(type, ctx.node.config || {}) ? writeRun(ctx, type, service) : readRun(ctx, type, service);
    },
    { dry: 'self' }
  );
