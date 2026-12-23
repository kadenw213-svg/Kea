// Pipelines, email in and out (Kea 0.139): the "New email" trigger (Gmail or Outlook) and "Reply to the email".
// Declared here; what Run does is in nodes/mail.ts, and what makes the trigger fire by itself is the trigger service
// in the main process (electron/core/jobs/pipelineTriggers.cjs), with the polling rules in electron/core/jobs/mailTrigger.cjs.
// Pure: no app imports, so the tests load it directly.
//
// - The trigger checks the mailbox every 2 minutes for mail that came in after it was turned on. Each email is one
//   item (from, fromName, to, subject, text, date, messageId, threadId, labels…). Mail this mailbox sent, drafts, and
//   emails Kea itself sent (they carry the X-Kea-Sent header) never start it, and each email starts it once (its
//   message id is remembered in the trigger's saved state).
// - "Reply to the email" answers the email that started the run, in the same conversation: Gmail with the thread id
//   plus In-Reply-To and References, Outlook with its own reply endpoint. Like every sending step it asks first by
//   default, and a test run only says what it would send.
import { registerSpec } from './specs';
import { ASK_FIRST_FIELD } from './approval';
import { AUTO_TRIGGERS } from './triggerSpecs';
import type { FieldSpec, Flow, Item, NodeSpec } from './types';

const IN = [{ id: 'in', label: 'In' }];
const OUT = [{ id: 'out', label: 'Out' }];
const clip = (s: any, n = 40) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

/** The header Kea puts on every email it sends from a pipeline reply, so the trigger never answers Kea's own mail. */
export const KEA_SENT_HEADER = 'X-Kea-Sent';

const OUTLOOK_HELP =
  'The name of a “Sign in with a service” connection for Microsoft 365 (Settings → Connections → Service for pipelines → Sign in with a service → Microsoft 365). Kea signs in with its own Microsoft app, so you only pick your account.';

const MAILBOX: FieldSpec = {
  key: 'mailbox',
  type: 'select',
  label: 'Mailbox',
  default: 'gmail',
  options: [
    { value: 'gmail', label: 'Gmail' },
    { value: 'outlook', label: 'Outlook (Microsoft 365)' }
  ]
};

const MAIL_SPECS: NodeSpec[] = [
  {
    type: 'email-new',
    title: 'New email',
    what: 'Starts the pipeline for each new email in your Gmail or Outlook inbox (only mail that comes in after you turn it on). The item has from, fromName, to, subject, text (the email’s words; a forward keeps what it forwards), date, messageId, threadId, labels and attachments (name, type, size). With “Save the attachments” on, the files come with the item, so PDF text, Save or Send email can use them. Checked every 2 minutes while Kea runs. Mail you sent, drafts and emails Kea sent never start it, and each email starts it only once. Use “Reply to the email” to answer it.',
    icon: 'MailOpen',
    category: 'trigger',
    inputs: [],
    outputs: OUT,
    fields: [
      MAILBOX,
      { key: 'access', type: 'action', action: 'mail-read-access', label: 'Allow Kea to read Gmail…', default: '', showIf: { key: 'mailbox', equals: 'gmail' }, help: 'Kea asks Google once for permission to read your mail. Only this PC reads it; nothing is sent anywhere else.' },
      { key: 'connection', type: 'text', label: 'Outlook connection', default: '', placeholder: 'e.g. Work Outlook', showIf: { key: 'mailbox', equals: 'outlook' }, help: OUTLOOK_HELP },
      { key: 'from', type: 'text', label: 'Only from', default: '', placeholder: 'Anyone (or e.g. orders@shop.com)', help: 'An email address, or part of one (like @shop.com).' },
      { key: 'attachments', type: 'toggle', label: 'Save the attachments', default: false, advanced: true, help: 'Each email’s attachments (up to 20 MB each, 10 an email) are saved in an “Email attachments” folder beside the pipeline and come with the item as files: invoices and receipts as PDFs, for PDF text or Save. Off: the item only lists their names.' },
      { key: 'subject', type: 'text', label: 'Only when the subject has', default: '', advanced: true, placeholder: 'Any subject' },
      { key: 'label', type: 'text', label: 'Gmail label', default: '', advanced: true, placeholder: 'The inbox', showIf: { key: 'mailbox', equals: 'gmail' }, help: 'Only emails with this label (for example Orders). Empty: everything in the inbox.' },
      { key: 'folder', type: 'text', label: 'Outlook folder', default: 'inbox', advanced: true, showIf: { key: 'mailbox', equals: 'outlook' }, help: 'inbox, archive, or a folder’s id.' },
      { key: 'unread', type: 'toggle', label: 'Only unread emails', default: false, advanced: true },
      { key: 'skipAuto', type: 'toggle', label: 'Skip automatic emails', default: true, advanced: true, help: 'Out-of-office replies, bounce messages, newsletters and mailing-list mail. Answering those can start an endless back-and-forth. Invoices and receipts from no-reply addresses still come in (they have noReply: true, and Reply to the email never answers them).' },
      { key: 'quoted', type: 'toggle', label: 'Leave out the earlier messages quoted below the email', default: true, advanced: true, help: 'The text is only what the sender wrote this time, which keeps the AI steps short and on topic.' },
      { key: 'maxChars', type: 'number', label: 'Keep at most this many characters of each email', default: 20000, min: 500, max: 200000, advanced: true, help: 'Longer emails are cut here (the item then has textCut: true).' },
      { key: 'markRead', type: 'toggle', label: 'Mark each email as read once Kea picks it up', default: false, advanced: true, help: 'Gmail: needs the permission to change your mail (the button above asks for it when this is on). Outlook: needs a connection made after Kea 0.139.' },
      {
        key: 'start',
        type: 'select',
        label: 'Start with',
        default: 'now',
        advanced: true,
        options: [
          { value: 'now', label: 'Emails that come in from now on' },
          { value: 'day', label: 'Also the last 24 hours of emails' }
        ]
      },
      { key: 'interval', type: 'number', label: 'Check every (minutes)', default: 2, min: 1, max: 60, advanced: true },
      { key: 'perCheck', type: 'number', label: 'At most this many emails each check', default: 10, min: 1, max: 50, advanced: true, help: 'The rest wait for the next check.' },
      {
        key: 'missed',
        type: 'select',
        label: 'Emails that came in while the PC was off or asleep',
        default: 'each',
        advanced: true,
        options: [
          { value: 'each', label: 'Run each one' },
          { value: 'once', label: 'Run once for all of them' },
          { value: 'skip', label: 'Skip them' }
        ],
        help: 'Default: each email runs once, oldest first.'
      }
    ],
    check: (c) => (c.mailbox === 'outlook' && !String(c.connection || '').trim() ? [{ level: 'error', text: 'needs the name of your Outlook connection (Settings → Connections).' }] : []),
    summary: (c) => `New ${c.mailbox === 'outlook' ? 'Outlook' : 'Gmail'} email${String(c.from || '').trim() ? ` from ${clip(c.from, 30)}` : ''}${String(c.subject || '').trim() ? ` about “${clip(c.subject, 20)}”` : ''}${c.attachments ? ' · saves attachments' : ''}`
  },
  {
    type: 'email-reply',
    title: 'Reply to the email',
    what: 'Answers the email that started the pipeline (New email), in the same conversation, from the same Gmail or Outlook mailbox. The body can use values from earlier steps (often {{ $text }}, what an AI step wrote). Asks you before it sends: you see the reply and can change or reject it. Under Advanced it can keep the reply as a draft instead. A test run only shows what it would send.',
    icon: 'Reply',
    category: 'output',
    inputs: IN,
    outputs: OUT,
    fields: [
      { key: 'body', type: 'longtext', label: 'Reply', default: '{{ $text }}', required: true, expressions: true, placeholder: 'e.g. Hi {{ $json.fromName }}, thanks for your email…' },
      { key: 'replyAll', type: 'toggle', label: 'Reply to everyone on the email', default: false, help: 'Off: only the person who sent it.' },
      ASK_FIRST_FIELD,
      { key: 'cc', type: 'text', label: 'Cc', default: '', advanced: true, expressions: true, placeholder: 'Nobody else' },
      { key: 'draft', type: 'toggle', label: 'Keep it as a draft instead of sending', default: false, advanced: true, help: 'The reply waits in your Drafts, in the conversation, for you to send. Gmail: needs the permission to change your mail (the button below). Outlook: needs a connection made after Kea 0.139.' },
      { key: 'markRead', type: 'toggle', label: 'Mark the email as read', default: false, advanced: true },
      { key: 'access', type: 'action', action: 'mail-change-access', label: 'Allow Kea to save Gmail drafts and mark mail read…', default: '', advanced: true, help: 'Only needed for a draft or marking as read in Gmail.' },
      { key: 'maxReplies', type: 'number', label: 'At most this many replies a run', default: 20, min: 1, max: 200, advanced: true, help: 'A safety limit: more than this and the step stops before sending any.' }
    ],
    cost: 'outside',
    timeout: 600,
    check: (c, ctx) => [...(String(c.body || '').trim() ? [] : [{ level: 'error' as const, text: 'has no reply to send.' }]), ...(ctx.inputs ? [] : [{ level: 'warning' as const, text: 'has nothing coming in. Link it after a step that starts with New email.' }])],
    summary: (c) => `${c.draft ? 'Draft a reply' : c.replyAll ? 'Reply to everyone' : 'Reply'}${String(c.body || '').trim() ? ` · ${clip(c.body, 30)}` : ''}${c.askFirst === false || c.draft ? '' : ' · asks first'}`
  }
];
for (const s of MAIL_SPECS) registerSpec(s);
AUTO_TRIGGERS.add('email-new');

// ---------- Which email to answer ----------
/** The values of an email item the reply needs (the trigger's item, as the main process made it). */
export interface EmailRef {
  mailbox: 'gmail' | 'outlook';
  messageId: string;
  threadId: string;
  rfcMessageId: string;
  references: string;
  from: string;
  fromName: string;
  to: string;
  cc: string;
  replyTo: string;
  subject: string;
  myAddress: string;
  connection: string;
}
const isEmail = (j: any) => !!j && typeof j === 'object' && (j.mailbox === 'gmail' || j.mailbox === 'outlook') && !!String(j.messageId || '').trim();
const refOf = (j: any): EmailRef => ({
  mailbox: j.mailbox,
  messageId: String(j.messageId || ''),
  threadId: String(j.threadId || ''),
  rfcMessageId: String(j.rfcMessageId || ''),
  references: String(j.references || ''),
  from: String(j.from || ''),
  fromName: String(j.fromName || ''),
  to: String(j.to || ''),
  cc: String(j.cc || ''),
  replyTo: String(j.replyTo || ''),
  subject: String(j.subject || ''),
  myAddress: String(j.myAddress || ''),
  connection: String(j.connection || '')
});
/**
 * The email an item answers: the item's own values when they still are the email's (AI steps keep them), else the
 * New email step's output in this run (the one email, or the one at the same place in the list). null when there's
 * none (the reply step then says so).
 */
export function emailFor(item: Item | undefined, flow: Flow, outputs: Record<string, Item[]>, index: number, count: number): EmailRef | null {
  if (isEmail(item?.json)) return refOf(item!.json);
  for (const n of flow.nodes) {
    if (n.type !== 'email-new') continue;
    const list = (outputs[n.id] || []).filter((x) => isEmail(x.json));
    if (list.length === 1) return refOf(list[0].json);
    if (list.length > 1 && list.length === count && list[index]) return refOf(list[index].json);
  }
  return null;
}
/** Whether an item is the trigger's made-up example (Run pressed before any email came in). */
export const isExampleEmail = (item: Item | undefined) => !!item?.json?.example && (item.json.mailbox === 'gmail' || item.json.mailbox === 'outlook');

// ---------- The reply itself ----------
const EMAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;
/** "Ava <ava@x.org>, ben@y.com" → ["ava@x.org", "ben@y.com"] (lower-case duplicates dropped, non-addresses left out). */
export function addressesIn(s: any): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  // (Split on commas outside quotes: "Brooks, Ava" <ava@x.org> is one address.)
  const parts = String(s ?? '').match(/(?:"[^"]*"|[^,;\n])+/g) || [];
  for (const p of parts) {
    const e = (/<([^<>]+)>\s*$/.exec(p)?.[1] || p).trim().replace(/^mailto:/i, '');
    if (!EMAIL_RE.test(e) || seen.has(e.toLowerCase())) continue;
    seen.add(e.toLowerCase());
    out.push(e);
  }
  return out;
}
export interface ReplyPlan {
  mailbox: 'gmail' | 'outlook';
  to: string[];
  cc: string[];
  subject: string;
  body: string;
  /** Gmail: the conversation, and the headers that keep the reply in it. */
  threadId: string;
  inReplyTo: string;
  references: string;
  /** The email being answered (its id in the mailbox). */
  messageId: string;
  connection: string;
}
/** Whether an address says not to reply to it (noreply@, no-reply-billing@, donotreply@…): a reply goes nowhere. */
export const isNoReplyAddress = (a: string) => /^(no-?reply|do-?not-?reply)([+._-][^@]*)?@/i.test(String(a || '').trim());
/** "Re: " once (a subject already starting with Re: keeps it). */
export const replySubject = (s: string) => (/^\s*re\s*:/i.test(String(s || '')) ? String(s).trim() : `Re: ${String(s || '').trim()}`.trim());
/**
 * Who a reply goes to, its subject and its threading headers. The reply goes to Reply-To (or From); reply to everyone
 * adds the email's To and Cc, never this mailbox's own address and never the same person twice.
 */
export function replyPlan(email: EmailRef, o: { body: string; replyAll?: boolean; cc?: string }): ReplyPlan {
  const me = String(email.myAddress || '').toLowerCase();
  const to = addressesIn(email.replyTo || email.from).filter((a) => a.toLowerCase() !== me);
  if (!to.length) throw new Error(email.from ? `Kea can’t reply to “${clip(email.from, 60)}”: it isn’t an email address, or it’s your own.` : 'The email has no sender to reply to.');
  const taken = new Set([me, ...to.map((a) => a.toLowerCase())]);
  const cc: string[] = [];
  for (const a of [...(o.replyAll ? [...addressesIn(email.to), ...addressesIn(email.cc)] : []), ...addressesIn(o.cc)]) {
    if (taken.has(a.toLowerCase())) continue;
    taken.add(a.toLowerCase());
    cc.push(a);
  }
  const mid = String(email.rfcMessageId || '').trim();
  // (References: the earlier ones, then this email's; only the last 20 so a long conversation stays a sane header.)
  const refs = [...String(email.references || '').split(/\s+/).filter(Boolean), ...(mid ? [mid] : [])];
  const references = [...new Set(refs)].slice(-20).join(' ');
  return { mailbox: email.mailbox, to, cc, subject: replySubject(email.subject), body: String(o.body ?? ''), threadId: email.threadId, inReplyTo: mid, references, messageId: email.messageId, connection: email.connection };
}

/** An example email (Run pressed before any email came in). */
export const EXAMPLE_EMAIL = (mailbox: 'gmail' | 'outlook') => ({
  mailbox,
  from: 'ava@example.com',
  fromName: 'Ava Brooks',
  to: 'you@example.com',
  cc: '',
  replyTo: '',
  subject: 'Do you do birthday parties?',
  date: new Date().toISOString(),
  messageId: 'example',
  threadId: 'example',
  rfcMessageId: '<example@example.com>',
  references: '',
  labels: ['INBOX'],
  unread: true,
  myAddress: 'you@example.com',
  example: true
});
export const EXAMPLE_EMAIL_TEXT = 'Hi! Do you do birthday parties for about 20 kids on a Saturday afternoon? What does it cost? Thanks, Ava';
