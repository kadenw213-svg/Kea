// Pipelines, email in and out at run time (Kea 0.139): what Run does for "New email", and "Reply to the email".
// Declared in ../mailSpecs.ts. Pure: the sending is handed in (setMailReply for Gmail, nodes/bizApp.ts; Outlook goes
// through the other-app steps' signed web request, nodes/apps.ts setAppWeb), so the tests use fakes and nothing real
// is ever sent.
//
// Reply to the email, like every sending step:
// - finds the email each item answers (the item's own values, or the New email step's output), and works out every
//   reply (who it goes to, subject, threading) before sending any;
// - in a test run sends nothing: it says what it would send and gives those previews on;
// - in a real run, unless "Ask me before it sends" is off (or it only saves drafts), shows every reply to approve,
//   change or reject;
// - writes what it did to the pipeline's activity log, and never fails after sending some (a retry can't send twice).
import { useTabs } from '../../../../src/core/packs/api/store';
import { registerRun, type RunCtx } from '../engine';
import { resolveDeep } from '../expr';
import { askApproval, asksFirst, countWords, unmarked } from '../approval';
import { triggers } from '../triggerApi';
import { GRAPH } from '../appSpecs';
import { EXAMPLE_EMAIL, EXAMPLE_EMAIL_TEXT, emailFor, isExampleEmail, isNoReplyAddress, replyPlan, type ReplyPlan } from '../mailSpecs';
import { sendCall } from './apps';
import { logOutside } from './send';
import type { ActivityEntry } from '../activity';
import type { Item } from '../types';

// ---------- New email: Run pressed by hand ----------
const pathOf = (tabId: string) => useTabs.getState().tabs.find((t) => t.id === tabId)?.path || (tabId.startsWith('bg:') ? tabId.slice(3) : '');
registerRun('email-new', async (ctx) => {
  const p = pathOf(ctx.tabId);
  const last = p ? await triggers.sample(p, ctx.node.id).catch(() => null) : null;
  if (Array.isArray(last) && last.length) {
    ctx.note('Using the last email that started it.');
    return last;
  }
  ctx.note('No email has started it yet: running with an example email (a reply to it is never sent).');
  // (Audit 2026-12-09: a test run gave an empty item here; it gives the example email too now, marked as a test.)
  return [{ json: { ...EXAMPLE_EMAIL(ctx.config.mailbox === 'outlook' ? 'outlook' : 'gmail'), ...(ctx.dry ? { testRun: true } : {}) }, text: EXAMPLE_EMAIL_TEXT }];
}, { dry: 'self' });

// ---------- Reply to the email ----------
/** What the app does for a Gmail reply (main process: electron/core/connect/outbound.cjs 'reply'); tests hand in a fake. */
export type MailReplyFn = (a: { to: string[]; cc: string[]; subject: string; body: string; threadId: string; inReplyTo: string; references: string; messageId: string; draft: boolean; markRead: boolean }) => Promise<{ id?: string; draft?: boolean; markReadError?: string }>;
let gmailReply: MailReplyFn | null = null;
export function setMailReply(f: MailReplyFn | null) {
  gmailReply = f;
}
const clip = (s: any, n = 80) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};
const errText = (e: any) => String(e?.message || e).replace(/^Error: /, '');

/** The Outlook request for a reply (or a draft, or marking the email read). Pure. */
export function outlookReplyCall(p: ReplyPlan, o: { replyAll: boolean; draft: boolean }) {
  const action = o.draft ? (o.replyAll ? 'createReplyAll' : 'createReply') : o.replyAll ? 'replyAll' : 'reply';
  const rcpt = (l: string[]) => l.map((address) => ({ emailAddress: { address } }));
  return {
    method: 'POST' as const,
    url: `${GRAPH}/me/messages/${encodeURIComponent(p.messageId)}/${action}`,
    // (Outlook works out who a reply goes to itself; Cc added here goes with it.)
    body: { comment: p.body, ...(p.cc.length ? { message: { ccRecipients: rcpt(p.cc) } } : {}) },
    writes: true,
    title: `${o.draft ? 'Draft reply' : 'Reply'} to ${clip(p.to.join(', '), 60)}`,
    preview: []
  };
}
export const outlookReadCall = (messageId: string) => ({ method: 'PATCH' as const, url: `${GRAPH}/me/messages/${encodeURIComponent(messageId)}`, body: { isRead: true }, writes: true, title: 'Mark the email as read', preview: [] });

interface Planned {
  key: string;
  item: Item;
  plan: ReplyPlan;
}

registerRun(
  'email-reply',
  async (ctx: RunCtx) => {
    const node = ctx.node;
    const c = ctx.config || {};
    const src = ctx.items.length ? ctx.items : [];
    if (!src.length) throw new Error('Nothing came in to reply to. Link this step after the steps that start with New email.');
    const draft = !!c.draft;
    const replyAll = !!c.replyAll;
    // Every reply worked out first (each item's {{ }} filled in for that item).
    const every: Planned[] = src.map((it, i) => {
      // (A test run starts New email with a sample item that isn't an email: the reply is planned to Kea's example
      // email instead, so a right pipeline's test doesn't fail here. Pipeline builder audit, Kea 0.146.)
      const trigger = ctx.dry ? ctx.flow.nodes.find((n) => n.type === 'email-new') : undefined;
      const email = emailFor(it, ctx.flow, ctx.expr.outputs || {}, i, src.length) || (trigger ? emailFor({ json: EXAMPLE_EMAIL(trigger.config?.mailbox === 'outlook' ? 'outlook' : 'gmail') }, ctx.flow, {}, 0, 1) : null);
      if (!email) throw new Error(`${src.length > 1 ? `Item ${i + 1}: ` : ''}Kea can’t tell which email to reply to. This step answers the email that started the pipeline: put a New email step first.`);
      const filled = fillOne(ctx, it, i);
      if (!String(filled.body || '').trim()) throw new Error(`${src.length > 1 ? `Item ${i + 1}: ` : ''}The reply came out empty. Check the Reply setting (often {{ $text }}, what the step before wrote).`);
      try {
        return { key: String(i + 1), item: it, plan: replyPlan(email, { body: String(filled.body), replyAll, cc: String(filled.cc || '') }) };
      } catch (e) {
        throw new Error(`${src.length > 1 ? `Item ${i + 1}: ` : ''}${errText(e)}`);
      }
    });
    // (Office stress test 2026-12-09: invoices, receipts and notices from no-reply addresses now start New email, so a
    // reply to one would go nowhere, or bounce. They're passed on unanswered, with the reason, and the rest are answered.)
    const skipped = every.filter((p) => p.plan.to.every(isNoReplyAddress));
    const unanswered = skipped.map((p) => ({ ...unmarked(p.item), json: { ...unmarked(p.item).json, replied: false, replySkipped: `${p.plan.to.join(', ')} is a no-reply address, so it wasn’t answered` } }));
    for (const p of skipped) ctx.step(`Not answered: ${clip(p.plan.to.join(', '), 60)} is a no-reply address.`);
    const planned = every.filter((p) => !skipped.includes(p));
    if (!planned.length) return unanswered;
    // The example email (Run pressed before any email came in) is never answered, even in a real run.
    if (!ctx.dry && planned.some((p) => p.plan.messageId === 'example' || isExampleEmail(p.item))) {
      ctx.step('That was Kea’s example email, so nothing was sent. Turn the pipeline on, or wait for a real email, to try it for real.');
      return [...unanswered, ...planned.map((p) => ({ ...unmarked(p.item), json: { ...unmarked(p.item).json, replied: false, example: true } }))];
    }
    const max = Math.max(1, Number(c.maxReplies) || 20);
    if (planned.length > max) throw new Error(`This would send ${planned.length} replies, more than its limit of ${max} a run. Raise “At most this many replies a run” under Advanced if that’s right.`);
    const what = countWords(planned.length, draft ? 'draft reply' : 'reply', draft ? 'draft replies' : 'replies');
    if (ctx.dry) {
      ctx.step(`Test run: would ${draft ? 'save' : 'send'} ${what} (nothing was sent).`);
      for (const p of planned) ctx.step(`Would ${draft ? 'save a draft reply' : 'reply'} to ${clip(p.plan.to.join(', '), 80)}: “${clip(p.plan.subject, 60)}”`);
      return [...unanswered, ...planned.map((p) => ({ ...unmarked(p.item), json: { ...unmarked(p.item).json, testRun: true, wouldReply: { to: p.plan.to.join(', '), ...(p.plan.cc.length ? { cc: p.plan.cc.join(', ') } : {}), subject: p.plan.subject, body: p.plan.body, draft } } }))];
    }
    // Ask first (a draft waits in the mailbox for the person anyway, so it doesn't ask).
    const decisions = new Map<string, { approved: boolean; body: string }>();
    if (asksFirst(c) && !draft) {
      const decided = await askApproval(ctx.ask, {
        step: node.title,
        what,
        kind: 'email',
        each: planned.length > 1,
        message: `${node.title}: check and approve ${what}.`,
        rows: planned.map((p) => ({
          key: p.key,
          title: `Reply ${p.key}${planned.length > 1 ? ` of ${planned.length}` : ''} to ${clip(p.plan.to.join(', '), 50)}`,
          fields: [
            { key: 'to', label: 'To', value: p.plan.to.join(', ') },
            ...(p.plan.cc.length ? [{ key: 'cc', label: 'Cc', value: p.plan.cc.join(', ') }] : []),
            { key: 'subject', label: 'Subject', value: p.plan.subject },
            { key: 'body', label: 'Reply', value: p.plan.body, long: true, editable: true }
          ]
        }))
      });
      for (const d of decided) decisions.set(d.row.key, { approved: d.approved, body: String(d.values.body ?? '') });
    }
    const log: ActivityEntry[] = [];
    const out: Item[] = [];
    let sent = 0;
    let failed = 0;
    const now = () => new Date().toISOString();
    for (let i = 0; i < planned.length; i++) {
      if (ctx.stopped()) break;
      const p = planned[i];
      const base = unmarked(p.item);
      const d = decisions.get(p.key);
      const plan = d && d.body.trim() ? { ...p.plan, body: d.body } : p.plan;
      const entry = { at: now(), run: ctx.execId, step: node.title, kind: 'email' as const, to: plan.to.join(', '), what: plan.subject };
      if (d && !d.approved) {
        log.push({ ...entry, result: 'rejected' });
        out.push({ ...base, json: { ...base.json, replied: false, replyRejected: true } });
        ctx.step(`Not sent (you rejected it): reply to ${clip(plan.to.join(', '), 60)}`);
        continue;
      }
      if (planned.length > 1) ctx.note(`Replying ${i + 1} of ${planned.length}…`);
      try {
        let id = '';
        let note = '';
        if (plan.mailbox === 'gmail') {
          if (!gmailReply) throw new Error('This copy of Kea can’t reply from pipelines yet. Restart Kea to finish its update.');
          const r = await gmailReply({ to: plan.to, cc: plan.cc, subject: plan.subject, body: plan.body, threadId: plan.threadId, inReplyTo: plan.inReplyTo, references: plan.references, messageId: plan.messageId, draft, markRead: !!c.markRead });
          id = String(r?.id || '');
          note = r?.markReadError || '';
        } else {
          const conn = plan.connection || String(c.connection || '');
          if (!conn) throw new Error('Kea doesn’t know which Outlook connection this email came through. Check the New email step’s connection.');
          const got = await sendCall(ctx, outlookReplyCall(plan, { replyAll, draft }), conn);
          id = String(got.body?.id || '');
          if (c.markRead)
            try {
              await sendCall(ctx, outlookReadCall(plan.messageId), conn);
            } catch (e) {
              note = `Not marked as read: ${errText(e)}`;
            }
        }
        sent++;
        log.push({ ...entry, result: 'sent', approved: d ? 'you' : 'not asked', ...(draft ? { detail: 'kept as a draft' } : {}) });
        out.push({ ...base, json: { ...base.json, replied: !draft, replyDraft: draft, replyTo: plan.to.join(', '), replySubject: plan.subject, ...(id ? { replyId: id } : {}), ...(note ? { replyNote: note } : {}) } });
        ctx.step(`${draft ? 'Draft saved' : 'Replied'} to ${clip(plan.to.join(', '), 80)}: “${clip(plan.subject, 60)}”${note ? ` (${note})` : ''}`);
      } catch (e) {
        failed++;
        const why = plan.mailbox === 'outlook' ? outlookWords(errText(e), draft || !!c.markRead) : errText(e);
        log.push({ ...entry, result: 'failed', detail: why, approved: d ? 'you' : 'not asked' });
        out.push({ ...base, json: { ...base.json, replied: false, replyError: why } });
        ctx.step(`✗ No reply to ${clip(plan.to.join(', '), 60)}: ${why}`);
      }
    }
    await logOutside(ctx, log);
    // (Only when nothing at all went out does the step fail: then trying again can't send anything twice.)
    if (failed && !sent) throw new Error(`No reply was sent: ${out.find((x) => x.json.replyError)?.json.replyError}`);
    return [...unanswered, ...out];
  },
  { dry: 'self' }
);

/** The step's {{ }} settings filled in for one item (so each email gets its own reply). */
function fillOne(ctx: RunCtx, it: Item, index: number): Record<string, any> {
  const problems: string[] = [];
  const r = resolveDeep({ body: ctx.node.config?.body ?? '', cc: ctx.node.config?.cc ?? '' }, { ...ctx.expr, items: [it], index }, problems);
  if (problems.length) throw new Error(problems.join(' '));
  return r;
}

/** Outlook's "no" in plain words; drafts and read marks need the newer connection. */
function outlookWords(msg: string, changes: boolean): string {
  if (/\b403\b/.test(msg) && changes) return 'Outlook says the connection isn’t allowed to save drafts or mark mail read (403). Sign in to the Microsoft 365 connection again (Settings → Connections) so it asks for that.';
  if (/\b401\b/.test(msg)) return 'Outlook didn’t accept the sign-in (401). Sign in to the connection again (Settings → Connections).';
  if (/\b404\b/.test(msg)) return 'Outlook can’t find the email any more (404): it may have been deleted or moved.';
  return msg;
}
