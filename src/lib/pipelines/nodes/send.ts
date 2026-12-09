// Pipelines, the sending steps at run time (Kea 0.137): Send email, Post to Slack / Discord / Teams, Send to a Zapier
// or Make webhook, and "Ask me before it sends" on HTTP requests that write. Declared in ../sendSpecs.ts. Pure: the
// actual sending is handed in (setOutbound, nodes/bizApp.ts), so the tests use a fake and nothing real is ever sent.
//
// Every one of them:
// - fills its fields for each item (once per item) or once for all;
// - in a test run sends nothing: it lists what it would send ("Would send 3 emails") and gives those previews on;
// - in a real run, unless the person turned "Ask me before it sends" off for the step, stops with an approval card
//   (approval.ts) showing every email or post, editable, to approve or reject one by one or all at once; items an
//   Approve checkpoint already approved for this step are sent as approved, without asking again;
// - writes what it sent (or that it was rejected or failed) to the pipeline's activity log;
// - never fails after sending some: a partial failure is reported on the items, so a retry can't send twice.
import { registerRun, runOf } from '../engine';
import type { RunCtx } from '../engine';
import { registerSpec, specOf } from '../specs';
import { resolveDeep } from '../expr';
import { ASK_FIRST_FIELD, approvedValues, askApproval, asksFirst, countWords, unmarked, type ApproveRow } from '../approval';
import { CHAT_SERVICE, SERVICE_NAMES, chatPayload, itemPayload, mentionsMe, parseAddresses, replaceMe, type ChatService } from '../sendSpecs';
import type { ActivityEntry } from '../activity';
import type { FlowNode, Item } from '../types';

export interface EmailMessage {
  to: string[];
  cc: string[];
  bcc: string[];
  replyTo?: string;
  subject: string;
  body: string;
  html: boolean;
  attachments: string[];
}
/** What the app does for these steps (nodes/bizApp.ts); tests hand in a fake. */
export interface Outbound {
  email(m: EmailMessage, ctx: RunCtx): Promise<{ id?: string }>;
  /** POST JSON to the secret web address saved under `connection` (the address never leaves the main process). */
  post(a: { connection: string; service: ChatService; payload: any }, ctx: RunCtx): Promise<{ status: number }>;
  /** Add entries to the pipeline's activity log. */
  log(entries: ActivityEntry[], ctx: RunCtx): Promise<void>;
  /** Save the email as a Gmail draft instead of sending it (Kea 0.143). */
  draft?(m: EmailMessage, ctx: RunCtx): Promise<{ id?: string }>;
  /** The person's own Gmail address, for "me" (Kea 0.143); '' when Google isn't connected. */
  self?(): Promise<string>;
}
let outbound: Outbound | null = null;
export function setOutbound(o: Outbound | null) {
  outbound = o;
}
const need = () => {
  if (!outbound) throw new Error('This copy of Kea can’t send from pipelines yet. Restart Kea to finish its update.');
  return outbound;
};
const logged = async (ctx: RunCtx, entries: ActivityEntry[]) => {
  if (!entries.length || !outbound) return;
  await outbound.log(entries, ctx).catch(() => {});
};
/** Add entries to the pipeline's activity log (other steps that reach outside Kea: nodes/apps.ts, nodes/mcp.ts). */
export const logOutside = (ctx: RunCtx, entries: ActivityEntry[]) => logged(ctx, entries);
const clip = (s: any, n = 80) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};
const errText = (e: any) => String(e?.message || e).replace(/^Error: /, '');

/** The items a step works on, grouped: one group per item (once for each), or one group with all. */
function groupsOf(ctx: RunCtx, each: boolean): { items: Item[]; index?: number }[] {
  const src = ctx.items.length ? ctx.items : [{ json: {} }];
  return each ? src.map((it, i) => ({ items: [it], index: i })) : [{ items: src }];
}
/** A node's settings filled in for a group of items (the {{ }} references). */
function fill(node: FlowNode, ctx: RunCtx, g: { items: Item[]; index?: number }, keys: string[]): Record<string, any> {
  const problems: string[] = [];
  const part = Object.fromEntries(keys.map((k) => [k, node.config?.[k] ?? '']));
  const r = resolveDeep(part, { ...ctx.expr, items: g.items, index: g.index }, problems);
  if (problems.length) throw new Error(problems.join(' '));
  return r;
}

// ---------- What each step would send, as approval rows (shared with the Approve checkpoint) ----------
export const EMAIL_KEYS = ['to', 'cc', 'bcc', 'replyTo', 'subject', 'body'];
const CHAT_KEYS: Record<string, string[]> = { slack: ['message'], discord: ['message', 'username'], teams: ['title', 'message'], hookout: ['message', 'custom'] };
export const valueKeysOf = (type: string) => (type === 'email' ? EMAIL_KEYS : CHAT_KEYS[type] || []);

export interface Planned {
  key: string;
  /** The items this email or post is for. */
  items: Item[];
  values: Record<string, string>;
  files: string[];
  /** Already approved (by an Approve checkpoint) with these values. */
  approved: boolean;
}

/** What a sending step will send for these items: one entry per email or post. */
export function plan(node: FlowNode, ctx: RunCtx, items: Item[] = ctx.items): Planned[] {
  const each = node.type === 'hookout' ? node.config?.each !== false : node.type === 'email' ? node.config?.each !== false : node.config?.each === true;
  const keys = valueKeysOf(node.type);
  return groupsOf({ ...ctx, items }, each).map((g, k) => {
    const pre = approvedValues(g.items[0], ctx.execId, node.id);
    const values = pre ? { ...fill(node, ctx, g, keys), ...pre } : fill(node, ctx, g, keys);
    for (const key of keys) values[key] = String(values[key] ?? '');
    return { key: String(k + 1), items: g.items, values, files: node.type === 'email' && node.config?.attach ? [...new Set(g.items.flatMap((i) => i.files || []))] : [], approved: !!pre };
  });
}

/** The approval card's rows for a step's plan. */
export function rowsFor(node: FlowNode, planned: Planned[]): ApproveRow[] {
  if (node.type === 'email')
    return planned.map((p) => ({
      key: p.key,
      title: `Email ${p.key}${planned.length > 1 ? ` of ${planned.length}` : ''}`,
      fields: [
        { key: 'to', label: 'To', value: p.values.to, editable: true },
        ...(p.values.cc ? [{ key: 'cc', label: 'Cc', value: p.values.cc, editable: true }] : []),
        ...(p.values.bcc ? [{ key: 'bcc', label: 'Bcc', value: p.values.bcc, editable: true }] : []),
        { key: 'subject', label: 'Subject', value: p.values.subject, editable: true },
        { key: 'body', label: 'Body', value: p.values.body, long: true, editable: true }
      ],
      ...(p.files.length ? { files: p.files } : {})
    }));
  const service = CHAT_SERVICE[node.type];
  return planned.map((p) => ({
    key: p.key,
    title: `${service === 'zapier' ? 'Call' : 'Post'} ${p.key}${planned.length > 1 ? ` of ${planned.length}` : ''} to ${node.config?.connection || SERVICE_NAMES[service]}`,
    fields:
      node.type === 'hookout'
        ? [{ key: 'body', label: 'What is sent (JSON)', value: JSON.stringify(payloadOf(node, p), null, 2), long: true, editable: true }]
        : [...(node.type === 'teams' ? [{ key: 'title', label: 'Title', value: p.values.title, editable: true }] : []), { key: 'message', label: 'Message', value: p.values.message, long: true, editable: true }]
  }));
}

/** The JSON a chat or webhook step sends for one planned post. */
function payloadOf(node: FlowNode, p: Planned): any {
  const service = CHAT_SERVICE[node.type];
  if (node.type === 'hookout' && p.values.body) return JSON.parse(p.values.body);
  if (node.type === 'hookout' && node.config?.body !== 'custom' && p.items.length > 1) return { items: p.items.map(itemPayload) };
  return chatPayload(service, { message: p.values.message, title: p.values.title, username: p.values.username, item: p.items[0], body: node.config?.body, custom: p.values.custom });
}

/** Approval for the planned entries that still need it: each entry with its final values, approved or not. */
async function approve(ctx: RunCtx, node: FlowNode, planned: Planned[], what: string, kind: 'email' | 'post'): Promise<{ p: Planned; approved: boolean; asked: boolean }[]> {
  const askNow = asksFirst(node.config) ? planned.filter((p) => !p.approved) : [];
  if (!askNow.length) return planned.map((p) => ({ p, approved: true, asked: p.approved }));
  const decided = await askApproval(ctx.ask, { step: node.title, what, kind, rows: rowsFor(node, askNow), each: askNow.length > 1, message: `${node.title}: check and approve ${what}.` });
  const byKey = new Map(decided.map((d) => [d.row.key, d]));
  return planned.map((p) => {
    const d = byKey.get(p.key);
    if (!d) return { p, approved: true, asked: true };
    return { p: { ...p, values: { ...p.values, ...d.values } }, approved: d.approved, asked: true };
  });
}

const now = () => new Date().toISOString();
const safeJson = (node: FlowNode, p: Planned) => {
  try {
    return JSON.stringify(payloadOf(node, p));
  } catch {
    return String(p.values.body || '');
  }
};

// ---------- Send email ----------
registerRun(
  'email',
  async (ctx) => {
    const node = ctx.node;
    const c = node.config || {};
    const planned = plan(node, ctx);
    const max = Math.max(1, Number(c.maxEmails) || 50);
    if (planned.length > max) throw new Error(`This would send ${planned.length} emails, more than its limit of ${max} a run. Raise “At most this many emails a run” under Advanced if that’s right.`);
    // Every address is checked before anything is sent.
    const check = (p: Planned, n: number) => {
      const to = parseAddresses(p.values.to);
      const cc = parseAddresses(p.values.cc);
      const bcc = parseAddresses(p.values.bcc);
      const bad = [...to.bad, ...cc.bad, ...bcc.bad];
      if (bad.length) throw new Error(`Email ${n}: ${bad.map((b) => `“${clip(b, 60)}”`).join(', ')} ${bad.length === 1 ? 'isn’t an email address' : 'aren’t email addresses'}.`);
      if (!to.valid.length) throw new Error(`Email ${n} has no one to send to${planned.length > 1 ? ' (its To came out empty for that item)' : ''}.`);
      return { to: to.valid, cc: cc.valid, bcc: bcc.valid };
    };
    // (Kea 0.143: "me" in To, Cc or Bcc is the person's own Gmail address, so "email it to myself" needs no address.)
    if (planned.some((p) => ['to', 'cc', 'bcc'].some((k) => mentionsMe(p.values[k])))) {
      const own = (await outbound?.self?.().catch(() => '')) || '';
      if (!own && !ctx.dry) throw new Error('“me” means your own Gmail address, but Google isn’t connected. Connect Google (Settings → Google account), or type your address.');
      if (!own) ctx.step('“me” is your own Gmail address once Google is connected.');
      for (const p of planned) for (const k of ['to', 'cc', 'bcc']) p.values[k] = replaceMe(p.values[k], own || 'you@gmail.com');
    }
    // (Audit 2026-12-09: a test run starts with a sample item that has none of a form's answers, so a To filled from one,
    // {{ $json.Email }}, came out empty and the test failed although the pipeline was right. In a test run that address
    // is shown as where it would come from instead.)
    if (ctx.dry && String(c.to || '').includes('{{'))
      for (const p of planned)
        if (!parseAddresses(p.values.to).valid.length && !parseAddresses(p.values.to).bad.length) {
          ctx.step(`Test run: To came out empty from the sample item; in a real run it is ${clip(c.to, 60)}.`);
          p.values.to = 'someone@example.com';
        }
    planned.forEach((p, i) => check(p, i + 1));
    const draft = !!c.draft;
    const what = countWords(planned.length, draft ? 'draft' : 'email');
    if (ctx.dry) {
      ctx.step(`Test run: would ${draft ? 'save' : 'send'} ${what} (nothing was ${draft ? 'saved' : 'sent'}).`);
      for (const p of planned) ctx.step(`Would ${draft ? 'save a draft' : 'send'} to ${clip(p.values.to, 80)}: “${clip(p.values.subject, 60)}”${p.files.length ? ` with ${countWords(p.files.length, 'file')}` : ''}`);
      return planned.map((p) => ({ ...unmarked(p.items[0]), json: { ...unmarked(p.items[0]).json, testRun: true, wouldSend: { to: p.values.to, ...(p.values.cc ? { cc: p.values.cc } : {}), subject: p.values.subject, body: p.values.body, attachments: p.files.map((f) => f.split(/[\\/]/).pop()), ...(draft ? { draft: true } : {}) } } }));
    }
    const out = need();
    if (draft && !out.draft) throw new Error('This copy of Kea can’t save drafts from pipelines yet. Restart Kea to finish its update.');
    // (A draft waits in Gmail for the person to send, so it doesn't ask first.)
    const decided = draft ? planned.map((p) => ({ p, approved: true, asked: false })) : await approve(ctx, node, planned, what, 'email');
    const log: ActivityEntry[] = [];
    const items: Item[] = [];
    let sent = 0;
    let failed = 0;
    for (let i = 0; i < decided.length; i++) {
      if (ctx.stopped()) break;
      const { p, approved, asked } = decided[i];
      const base = unmarked(p.items[0]);
      const entry = { at: now(), run: ctx.execId, step: node.title, kind: 'email' as const, to: p.values.to, what: p.values.subject };
      if (!approved) {
        log.push({ ...entry, result: 'rejected' });
        items.push({ ...base, json: { ...base.json, emailSent: false, emailRejected: true, emailTo: p.values.to } });
        ctx.step(`Not sent (you rejected it): ${clip(p.values.to, 60)}`);
        continue;
      }
      try {
        const addr = check(p, i + 1);
        if (decided.length > 1) ctx.note(`${draft ? 'Saving' : 'Sending'} ${i + 1} of ${decided.length}…`);
        const msg = { ...addr, replyTo: parseAddresses(p.values.replyTo).valid[0], subject: p.values.subject, body: p.values.body, html: c.format === 'html', attachments: p.files };
        const r = draft ? await out.draft!(msg, ctx) : await out.email(msg, ctx);
        sent++;
        log.push({ ...entry, result: 'sent', approved: asked ? 'you' : 'not asked', ...(draft ? { detail: `kept as a draft${p.files.length ? `, ${countWords(p.files.length, 'attachment')}` : ''}` } : p.files.length ? { detail: `${countWords(p.files.length, 'attachment')}` } : {}) });
        items.push({ ...base, json: { ...base.json, emailSent: !draft, ...(draft ? { emailDraft: true } : {}), emailTo: addr.to.join(', '), emailSubject: p.values.subject, ...(r?.id ? { emailId: r.id } : {}) } });
        ctx.step(`${draft ? 'Draft saved for' : 'Sent to'} ${clip(addr.to.join(', '), 80)}: “${clip(p.values.subject, 60)}”`);
      } catch (e) {
        failed++;
        log.push({ ...entry, result: 'failed', detail: errText(e), approved: asked ? 'you' : 'not asked' });
        items.push({ ...base, json: { ...base.json, emailSent: false, emailTo: p.values.to, emailError: errText(e) } });
        ctx.step(`✗ Not sent to ${clip(p.values.to, 60)}: ${errText(e)}`);
      }
    }
    await logged(ctx, log);
    // (Only when nothing at all went out does the step fail: then trying again can't send anything twice.)
    if (failed && !sent) throw new Error(`No email was sent: ${items.find((x) => x.json.emailError)?.json.emailError}`);
    return items;
  },
  { dry: 'self' }
);

// ---------- Chat posts and webhooks ----------
for (const type of Object.keys(CHAT_SERVICE))
  registerRun(
    type,
    async (ctx) => {
      const node = ctx.node;
      const c = node.config || {};
      const service = CHAT_SERVICE[type];
      const connection = String(c.connection || '').trim();
      if (!connection) throw new Error('Name the secret web address to send to (Settings → Pipelines → Connections).');
      const planned = plan(node, ctx);
      const max = Math.max(1, Number(c.maxPosts) || 20);
      const noun = service === 'zapier' ? 'call' : 'post';
      if (planned.length > max) throw new Error(`This would make ${planned.length} ${noun}s, more than its limit of ${max} a run. Raise “At most this many posts a run” under Advanced if that’s right.`);
      // (The JSON is built now, so a broken body is found before anything is sent.)
      planned.forEach((p, i) => {
        try {
          payloadOf(node, p);
        } catch (e) {
          throw new Error(`${noun === 'call' ? 'Call' : 'Post'} ${i + 1}: ${errText(e)}`);
        }
        if (service !== 'zapier' && !String(p.values.message || '').trim()) throw new Error(`${noun === 'call' ? 'Call' : 'Post'} ${i + 1} has an empty message.`);
      });
      const what = `${countWords(planned.length, noun)} to ${connection}`;
      if (ctx.dry) {
        ctx.step(`Test run: would send ${what} (nothing was sent).`);
        for (const p of planned) ctx.step(`Would ${service === 'zapier' ? 'send' : 'post'}: ${clip(service === 'zapier' ? JSON.stringify(payloadOf(node, p)) : p.values.message, 100)}`);
        return planned.map((p) => ({ ...unmarked(p.items[0]), json: { ...unmarked(p.items[0]).json, testRun: true, wouldPost: { to: connection, payload: payloadOf(node, p) } } }));
      }
      const out = need();
      const decided = await approve(ctx, node, planned, what, 'post');
      const log: ActivityEntry[] = [];
      const items: Item[] = [];
      let sent = 0;
      let failed = 0;
      for (let i = 0; i < decided.length; i++) {
        if (ctx.stopped()) break;
        const { p, approved, asked } = decided[i];
        const base = unmarked(p.items[0]);
        const entry = { at: now(), run: ctx.execId, step: node.title, kind: (service === 'zapier' ? 'webhook' : 'post') as ActivityEntry['kind'], to: connection, what: clip(service === 'zapier' ? safeJson(node, p) : p.values.message, 120) };
        if (!approved) {
          log.push({ ...entry, result: 'rejected' });
          items.push({ ...base, json: { ...base.json, posted: false, postRejected: true } });
          ctx.step(`Not sent (you rejected it): ${entry.what}`);
          continue;
        }
        try {
          if (decided.length > 1) ctx.note(`Sending ${i + 1} of ${decided.length}…`);
          const r = await out.post({ connection, service, payload: payloadOf(node, p) }, ctx);
          sent++;
          log.push({ ...entry, result: 'sent', detail: `answered ${r.status}`, approved: asked ? 'you' : 'not asked' });
          items.push({ ...base, json: { ...base.json, posted: true, postStatus: r.status } });
          ctx.step(`Sent to ${connection} (${r.status})`);
        } catch (e) {
          failed++;
          log.push({ ...entry, result: 'failed', detail: errText(e), approved: asked ? 'you' : 'not asked' });
          items.push({ ...base, json: { ...base.json, posted: false, postError: errText(e) } });
          ctx.step(`✗ Not sent to ${connection}: ${errText(e)}`);
        }
      }
      await logged(ctx, log);
      if (failed && !sent) throw new Error(`Nothing was sent: ${items.find((x) => x.json.postError)?.json.postError}`);
      return items;
    },
    { dry: 'self' }
  );

// ---------- "Ask me before it sends" on HTTP requests that write ----------
const WRITES = ['POST', 'PUT', 'PATCH', 'DELETE'];
export const isWrite = (method: any) => WRITES.includes(String(method || 'GET').toUpperCase());

/** Add approval to the HTTP request step (once its own run function is registered: nodes/web.ts). */
export function guardHttp() {
  const spec = specOf('http');
  const base = runOf('http');
  if (!spec || !base || (base.fn as any).guarded) return;
  if (!spec.fields.some((f) => f.key === 'askFirst')) {
    const at = Math.max(0, spec.fields.findIndex((f) => f.key === 'body') + 1);
    registerSpec({ ...spec, fields: [...spec.fields.slice(0, at), { ...ASK_FIRST_FIELD, label: 'Ask me before it sends', help: 'For requests that send or change something (POST, PUT, PATCH, DELETE). On: each real run stops and shows you every request to approve or reject. Off: it sends without asking.', showIf: { key: 'method', equals: WRITES } }, ...spec.fields.slice(at)] });
  }
  const guarded = async (ctx: RunCtx) => {
    const c = ctx.node.config || {};
    if (ctx.dry || !isWrite(c.method)) return base.fn(ctx);
    const each = !!c.each && ctx.items.length > 0;
    const groups = groupsOf(ctx, each);
    const host = (u: string) => {
      try {
        return new URL(u).host;
      } catch {
        return String(u).slice(0, 60);
      }
    };
    const planned = groups.map((g, k) => ({ key: String(k + 1), items: g.items, v: fill(ctx.node, ctx, g, ['method', 'url', 'body']) }));
    let chosen = planned.map((p) => ({ p, approved: true }));
    if (asksFirst(c)) {
      const decided = await askApproval(ctx.ask, {
        step: ctx.node.title,
        what: countWords(planned.length, 'request'),
        kind: 'http',
        each: planned.length > 1,
        message: `${ctx.node.title}: check and approve ${countWords(planned.length, 'request')} that send or change something.`,
        rows: planned.map((p) => ({ key: p.key, title: `Request ${p.key}${planned.length > 1 ? ` of ${planned.length}` : ''}`, fields: [{ key: 'address', label: String(p.v.method || 'POST').toUpperCase(), value: String(p.v.url || '') }, ...(String(p.v.body || '').trim() && c.bodyType !== 'none' ? [{ key: 'body', label: 'Body', value: String(p.v.body), long: true }] : [])] }))
      });
      chosen = planned.map((p, i) => ({ p, approved: decided[i].approved }));
    }
    const yes = chosen.filter((x) => x.approved);
    const no = chosen.filter((x) => !x.approved);
    const entry = (p: (typeof planned)[number]) => ({ at: now(), run: ctx.execId, step: ctx.node.title, kind: 'http' as const, to: host(String(p.v.url)), what: `${String(p.v.method || 'POST').toUpperCase()} ${host(String(p.v.url))}` });
    const log: ActivityEntry[] = no.map((x) => ({ ...entry(x.p), result: 'rejected' as const }));
    for (const x of no) ctx.step(`Not sent (you rejected it): ${entry(x.p).what}`);
    const rejectedItems = no.flatMap((x) => x.p.items.map((it) => ({ ...it, json: { ...it.json, sent: false, rejected: true } })));
    if (!yes.length) {
      await logged(ctx, log);
      return rejectedItems;
    }
    try {
      const r = await base.fn(each ? { ...ctx, items: yes.flatMap((x) => x.p.items) } : ctx);
      log.push(...yes.map((x) => ({ ...entry(x.p), result: 'sent' as const, approved: asksFirst(c) ? ('you' as const) : ('not asked' as const) })));
      await logged(ctx, log);
      return Array.isArray(r) ? [...r, ...rejectedItems] : r;
    } catch (e) {
      log.push(...yes.map((x) => ({ ...entry(x.p), result: 'failed' as const, detail: errText(e) })));
      await logged(ctx, log);
      throw e;
    }
  };
  (guarded as any).guarded = true;
  registerRun('http', guarded, base.opts);
}
guardHttp();
