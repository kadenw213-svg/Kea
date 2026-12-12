// Pipelines: the Checkpoint's "Approve or reject" mode (Kea 0.137). The run stops with an approval card (approval.ts):
// what will be sent (the emails or posts the next step will send, filled in for each item) or the items themselves,
// editable, to approve or reject one by one or all at once. Approved items go out of the Approve output, rejected ones
// out of Reject. It shows in Alerts, Home and the to-do box like every waiting run (waiting.ts).
// - What the next sending step will send: the card shows its emails or posts; what the person approves (with their
//   changes) is exactly what that step sends, without asking a second time.
// - The items: their text and values, editable; the changes go on with the items.
// - A test run never waits: everything counts as approved (and the run log says so).
// Pure: it adds the mode to the Checkpoint declared in specs.ts and wraps the Checkpoint's run (nodes/basic.ts).
import { registerRun, runOf } from '../engine';
import type { RunCtx } from '../engine';
import { registerSpec, specOf } from '../specs';
import { askApproval, countWords, markApproved, type ApproveField, type ApproveRow } from '../approval';
import { SENDING_TYPES } from '../sendSpecs';
import { plan, rowsFor } from './send';
import type { FieldSpec, FlowNode, Item } from '../types';

const clip = (s: any, n = 70) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

// ---------- The setting ----------
const spec = specOf('checkpoint');
if (spec && !spec.fields.some((f) => f.key === 'mode')) {
  const MODE: FieldSpec = {
    key: 'mode',
    type: 'select',
    label: 'What it asks',
    default: 'done',
    options: [
      { value: 'done', label: 'Do something, then press Done' },
      { value: 'approve', label: 'Approve or reject' }
    ],
    help: 'Approve or reject: you see what will be sent (or the items) and approve or reject it. Approved items go out of the Approved output, rejected ones out of Rejected.'
  };
  const onlyDone = (f: FieldSpec): FieldSpec => (f.key === 'attach' || f.key === 'passThrough' ? { ...f, showIf: { key: 'mode', equals: 'done' } } : f);
  const APPROVE_FIELDS: FieldSpec[] = [
    {
      key: 'show',
      type: 'select',
      label: 'Show me',
      default: 'auto',
      showIf: { key: 'mode', equals: 'approve' },
      options: [
        { value: 'auto', label: 'What the next step will send' },
        { value: 'items', label: 'The items' }
      ],
      help: 'What the next step will send: when the Approved output leads to Send email, a chat post or a webhook, you see those emails or posts, filled in, and can change them. Otherwise (or with “The items”) you see each item’s text and values.'
    },
    { key: 'oneByOne', type: 'toggle', label: 'Let me decide item by item', default: true, showIf: { key: 'mode', equals: 'approve' }, help: 'Off: one decision for everything.' }
  ];
  registerSpec({
    ...spec,
    what: 'The pipeline stops for you. Either it asks you to do something (record a video, check the scripts) and you press Done, attaching files if you like; or it asks you to approve or reject what comes in (or what the next step will send, such as emails), with Approved and Rejected outputs.',
    fields: [MODE, ...spec.fields.map(onlyDone), ...APPROVE_FIELDS],
    portsFor: (c) => (c?.mode === 'approve' ? { outputs: [{ id: 'approve', label: 'Approved' }, { id: 'reject', label: 'Rejected' }] } : {}),
    summary: (c) => (c?.mode === 'approve' ? `Approve or reject${c.message ? `: ${clip(c.message, 50)}` : c.show === 'items' ? ' the items' : ' what will be sent'}` : spec.summary?.(c) || 'Waits for you'),
    check: (c, ctx) => (c?.mode === 'approve' ? (ctx.inputs ? [] : [{ level: 'warning', text: 'has nothing coming in to approve.' }]) : spec.check?.(c, ctx) || [])
  });
}

// ---------- At run time ----------
/** The sending step the Approved output leads to (the first one), if any. */
export function sendingAfter(ctx: Pick<RunCtx, 'flow' | 'node'>): FlowNode | null {
  for (const e of ctx.flow.edges.filter((x) => x.from === ctx.node.id && x.fromPort === 'approve')) {
    const n = ctx.flow.nodes.find((x) => x.id === e.to);
    if (n && SENDING_TYPES.has(n.type)) return n;
  }
  return null;
}

/** The items as card rows: their text and their simple values, editable. */
function itemRows(items: Item[]): ApproveRow[] {
  return items.map((it, i) => {
    const fields: ApproveField[] = [];
    for (const [k, v] of Object.entries(it.json || {}).slice(0, 12)) {
      if (k.startsWith('_') || (v !== null && typeof v === 'object')) continue;
      fields.push({ key: `json.${k}`, label: k, value: String(v ?? ''), editable: typeof v === 'string', long: typeof v === 'string' && (v.length > 80 || v.includes('\n')) });
    }
    if (it.text) fields.push({ key: 'text', label: 'Text', value: it.text, long: true, editable: true });
    return { key: String(i + 1), title: `Item ${i + 1}${items.length > 1 ? ` of ${items.length}` : ''}`, fields, ...(it.files?.length ? { files: it.files } : {}) };
  });
}
/** An item with the person's changes to its values and text. */
function edited(it: Item, values: Record<string, string>): Item {
  const json = { ...it.json };
  for (const [k, v] of Object.entries(values)) if (k.startsWith('json.') && typeof json[k.slice(5)] === 'string') json[k.slice(5)] = v;
  return { ...it, json, ...(typeof values.text === 'string' && it.text !== undefined ? { text: values.text } : {}) };
}

/** " on your phone", " (no answer in time)": who decided, when it also went to the phone. */
const byWords = (d: { by?: string; device?: string }) => (d.by === 'phone' ? ` on ${d.device && d.device !== 'Phone' ? d.device : 'your phone'}` : d.by === 'timeout' ? ' (no answer in time)' : '');
/** The short reply typed with the decision goes on with the approved items. */
const withReply = (items: Item[], reply?: string) => (reply ? items.map((it) => ({ ...it, json: { ...it.json, approvalReply: reply } })) : items);

async function runApprove(ctx: RunCtx) {
  const c = ctx.config;
  const items = ctx.items.length ? ctx.items : [{ json: {} }];
  const target = c.show === 'items' ? null : sendingAfter(ctx);
  const each = c.oneByOne !== false;
  if (ctx.dry) {
    ctx.step(`Test run: didn’t stop; ${countWords(items.length, 'item')} counted as approved.`);
    return { ports: { approve: items, reject: [] } };
  }
  if (target) {
    // What the next step will send, for each item (or once for all, as that step is set).
    const planned = plan(target, ctx, items);
    const decided = await askApproval(ctx.ask, {
      step: ctx.node.title,
      what: `${countWords(planned.length, target.type === 'email' ? 'email' : target.type === 'hookout' ? 'call' : 'post')} from “${target.title}”`,
      kind: target.type === 'email' ? 'email' : 'post',
      rows: rowsFor(target, planned),
      each: each && planned.length > 1,
      message: String(c.message || '').trim() || `Check and approve what “${target.title}” will send.`
    });
    const approve: Item[] = [];
    const reject: Item[] = [];
    planned.forEach((p, i) => {
      const d = decided[i];
      const ok = each ? d.approved : decided.every((x) => x.approved);
      for (const it of p.items) (ok ? approve : reject).push(ok ? markApproved(it, ctx.execId, target.id, { ...p.values, ...d.values }) : it);
    });
    ctx.step(`${approve.length} approved, ${reject.length} rejected${byWords(decided)}.`);
    return { ports: { approve: withReply(approve, decided.reply), reject } };
  }
  const rows = itemRows(items);
  const decided = await askApproval(ctx.ask, { step: ctx.node.title, what: countWords(items.length, 'item'), kind: 'items', rows, each: each && items.length > 1, message: String(c.message || '').trim() || 'Check and approve these.' });
  const approve: Item[] = [];
  const reject: Item[] = [];
  items.forEach((it, i) => {
    const d = decided[i];
    const ok = each ? d.approved : decided.every((x) => x.approved);
    (ok ? approve : reject).push(ok ? edited(it, d.values) : it);
  });
  ctx.step(`${approve.length} approved, ${reject.length} rejected${byWords(decided)}.`);
  return { ports: { approve: withReply(approve, decided.reply), reject } };
}

const base = runOf('checkpoint');
if (!(base?.fn as any)?.approves) {
  const fn = async (ctx: RunCtx) => {
    if (ctx.config.mode === 'approve') return runApprove(ctx);
    // (Done mode, as before: a test run doesn't stop for it and passes on what came in.)
    if (ctx.dry) {
      ctx.step('Test run: didn’t stop for you; what came in was passed on.');
      return ctx.items;
    }
    if (!base) throw new Error('This Kea can’t run Checkpoint steps.');
    return base.fn(ctx);
  };
  (fn as any).approves = true;
  registerRun('checkpoint', fn, { dry: 'self' });
}
