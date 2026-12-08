// Pipelines, the business steps that send (Kea 0.137): Send email, Post to Slack / Discord / Teams, Send to a Zapier or
// Make webhook, and Document from a template. Declared here; what they do is in nodes/send.ts and nodes/doctemplate.ts.
// Pure: no app imports, so the tests load it directly.
//
// - Every sending step has "Ask me before it sends" (approval.ts), on by default, and reaches outside Kea (cost
//   'outside'), so the AI asks before a real run and the estimate lists it.
// - Chat posts and webhooks name a Connection of the kind "secret web address" (electron/credentials.cjs): the address
//   itself is kept encrypted on this PC and never in the pipeline file or the run log.
import { registerSpec } from './specs';
import { ASK_FIRST_FIELD } from './approval';
import type { FieldSpec, Item, NodeSpec } from './types';

const IN = [{ id: 'in', label: 'In' }];
const OUT = [{ id: 'out', label: 'Out' }];
const clip = (s: any, n = 50) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

// ---------- Email addresses ----------
const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;
/**
 * "Ava <ava@x.org>, ben@y.com; cara@z.net" → the addresses (lower-cased duplicates dropped) and what isn't one. Lines,
 * commas and semicolons all separate.
 */
export function parseAddresses(s: any): { valid: string[]; bad: string[] } {
  const parts = (Array.isArray(s) ? s.join(',') : String(s ?? ''))
    .split(/[\n,;]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const valid: string[] = [];
  const bad: string[] = [];
  const seen = new Set<string>();
  for (const p of parts) {
    const e = (/<([^<>]+)>\s*$/.exec(p)?.[1] || p).trim().replace(/^mailto:/i, '');
    if (!EMAIL.test(e)) {
      bad.push(p);
      continue;
    }
    if (seen.has(e.toLowerCase())) continue;
    seen.add(e.toLowerCase());
    valid.push(e);
  }
  return { valid, bad };
}
const ME = /^(me|myself)$/i;
/** Whether an address list says "me" (the person's own Gmail address, Kea 0.143). */
export const mentionsMe = (s: any) => String(s ?? '').split(/[\n,;]+/).some((p) => ME.test(p.trim()));
/** An address list with "me" (or "myself") as the person's own address. */
export function replaceMe(s: any, own: string): string {
  if (!mentionsMe(s)) return String(s ?? '');
  return String(s ?? '')
    .split(/[\n,;]+/)
    .map((p) => (ME.test(p.trim()) ? own : p.trim()))
    .filter(Boolean)
    .join(', ');
}

// ---------- Chat posts: each service's message format ----------
export type ChatService = 'slack' | 'discord' | 'teams' | 'zapier';
export const SERVICE_NAMES: Record<ChatService, string> = { slack: 'Slack', discord: 'Discord', teams: 'Teams', zapier: 'the webhook' };
/** The hosts each service's secret web addresses live on (a warning when a connection points elsewhere). */
export const SERVICE_HOSTS: Record<ChatService, RegExp | null> = {
  slack: /(^|\.)hooks\.slack\.com$/,
  discord: /(^|\.)(discord|discordapp)\.com$/,
  teams: /(^|\.)(logic\.azure\.com|powerplatform\.com|webhook\.office\.com|office\.com)$/,
  zapier: null
};

/** An item as plain values for a webhook: its json (without Kea's own marks), text and file names. */
export function itemPayload(it: Item | undefined): Record<string, any> {
  const json = { ...(it?.json || {}) };
  for (const k of Object.keys(json)) if (k.startsWith('_')) delete json[k];
  return { ...json, ...(it?.text ? { text: it.text } : {}), ...(it?.files?.length ? { files: it.files.map((f) => f.split(/[\\/]/).pop()) } : {}) };
}

/**
 * The JSON body each service expects:
 * - Slack incoming webhook: { text } (mrkdwn), at most 40,000 characters;
 * - Discord webhook: { content } (2,000 characters at most), with an optional username;
 * - Teams Workflows webhook (Power Automate): a message with one Adaptive Card (the old Office 365 connectors are
 *   being retired);
 * - Zapier / Make: the item itself (its values, text and file names), or a JSON body you write.
 */
export function chatPayload(service: ChatService, a: { message: string; title?: string; username?: string; item?: Item; body?: 'item' | 'custom'; custom?: string }): any {
  const message = String(a.message ?? '');
  if (service === 'slack') return { text: message.slice(0, 40000) };
  if (service === 'discord') return { content: message.length > 2000 ? `${message.slice(0, 1999)}…` : message, ...(a.username?.trim() ? { username: a.username.trim().slice(0, 80) } : {}), allowed_mentions: { parse: [] } };
  if (service === 'teams')
    return {
      type: 'message',
      attachments: [
        {
          contentType: 'application/vnd.microsoft.card.adaptive',
          contentUrl: null,
          content: {
            $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
            type: 'AdaptiveCard',
            version: '1.4',
            body: [...(a.title?.trim() ? [{ type: 'TextBlock', text: a.title.trim(), weight: 'Bolder', size: 'Medium', wrap: true }] : []), { type: 'TextBlock', text: message, wrap: true }]
          }
        }
      ]
    };
  if (a.body === 'custom') {
    const raw = String(a.custom ?? '').trim();
    if (!raw) return {};
    try {
      return JSON.parse(raw);
    } catch (e: any) {
      throw new Error(`The JSON body isn’t valid JSON: ${String(e?.message || e).replace(/^JSON\.parse: /, '')}`);
    }
  }
  return { ...itemPayload(a.item), ...(message.trim() ? { message } : {}) };
}

// ---------- Settings ----------
const EACH = (label: string, def: boolean, help: string): FieldSpec => ({ key: 'each', type: 'toggle', label, default: def, help });
const CONNECTION = (service: ChatService): FieldSpec => ({
  key: 'connection',
  type: 'text',
  label: service === 'zapier' ? 'Webhook address (a connection)' : `${SERVICE_NAMES[service]} webhook address (a connection)`,
  default: '',
  required: true,
  placeholder: service === 'slack' ? 'e.g. Team Slack' : service === 'discord' ? 'e.g. Shop Discord' : service === 'teams' ? 'e.g. Sales Teams channel' : 'e.g. My Zap',
  help: 'The name of a “Secret web address” saved in Settings → Pipelines → Connections. The address is kept encrypted on this PC and never in the pipeline file, so sharing the pipeline never shares it.'
});
const MAX_POSTS: FieldSpec = { key: 'maxPosts', type: 'number', label: 'At most this many posts a run', default: 20, min: 1, max: 200, advanced: true, help: 'A safety limit: more items than this and the step stops before posting anything.' };

const chatSpec = (type: string, service: ChatService, title: string, icon: string, what: string, extra: FieldSpec[]): NodeSpec => ({
  type,
  title,
  what,
  icon,
  category: 'output',
  inputs: IN,
  outputs: OUT,
  fields: [
    CONNECTION(service),
    ...(service === 'zapier' ? [] : [{ key: 'message', type: 'longtext', label: 'Message', default: '{{ $text }}', expressions: true, required: true, placeholder: 'e.g. New sign-up: {{ $json.Name }} ({{ $json.Email }})', help: 'Use the chips to put in values from earlier steps.' } as FieldSpec]),
    ...extra,
    EACH(service === 'zapier' ? 'Send once for each item' : 'Post once for each item', service === 'zapier', service === 'zapier' ? 'Off: one call with every item in a list.' : 'Off: one post for everything that comes in.'),
    ASK_FIRST_FIELD,
    MAX_POSTS
  ],
  each: { key: 'each' },
  cost: 'outside',
  timeout: 300,
  check: (c) => (String(c.connection || '').trim() ? [] : [{ level: 'error', text: `needs the name of a saved secret web address (Settings → Pipelines → Connections).` }]),
  summary: (c) => `${c.connection ? `To ${clip(c.connection, 30)}` : 'No address yet'}${service !== 'zapier' && c.message ? ` · ${clip(c.message, 40)}` : ''}${c.askFirst === false ? '' : ' · asks first'}`
});

const SEND_SPECS: NodeSpec[] = [
  {
    type: 'email',
    title: 'Send email',
    what: 'Sends an email through your Gmail: To, Cc, Subject and Body filled in from earlier steps, once for each item or one email for all. Can attach the items’ files. Asks you before it sends (you see every email and can change or reject it); a test run only shows what it would send.',
    icon: 'Mail',
    category: 'output',
    inputs: IN,
    outputs: OUT,
    fields: [
      { key: 'to', type: 'text', label: 'To', default: '', required: true, expressions: true, placeholder: 'e.g. {{ $json.Email }}, or me', help: 'One or more addresses, separated by commas. “me” is your own Gmail address.' },
      { key: 'subject', type: 'text', label: 'Subject', default: '', expressions: true, placeholder: 'e.g. Thanks for signing up, {{ $json.Name }}' },
      { key: 'body', type: 'longtext', label: 'Body', default: '{{ $text }}', expressions: true, placeholder: 'e.g. Hi {{ $json.Name }}, …' },
      EACH('Send one email for each item', true, 'Off: one email for everything that comes in (the values come from the first item; {{ $text }} is all of them).'),
      { key: 'attach', type: 'toggle', label: 'Attach the items’ files', default: false, help: 'Each email carries the files of its item (all the files when it’s one email). At most 20 MB in all.' },
      { key: 'draft', type: 'toggle', label: 'Save it as a Gmail draft instead of sending', default: false, help: 'The email waits in your Gmail Drafts for you to check and send yourself, so nothing goes out on its own. Needs Kea’s permission to change your Gmail (the button under Advanced).' },
      ASK_FIRST_FIELD,
      { key: 'access', type: 'action', action: 'mail-change-access', label: 'Allow Kea to save Gmail drafts…', default: '', advanced: true, help: 'Only needed for drafts.' },
      { key: 'cc', type: 'text', label: 'Cc', default: '', advanced: true, expressions: true },
      { key: 'bcc', type: 'text', label: 'Bcc', default: '', advanced: true, expressions: true },
      { key: 'replyTo', type: 'text', label: 'Replies go to', default: '', advanced: true, expressions: true, placeholder: 'Default: your Gmail address' },
      {
        key: 'format',
        type: 'select',
        label: 'Body is',
        default: 'text',
        advanced: true,
        options: [
          { value: 'text', label: 'Plain text' },
          { value: 'html', label: 'HTML' }
        ]
      },
      { key: 'maxEmails', type: 'number', label: 'At most this many emails a run', default: 50, min: 1, max: 500, advanced: true, help: 'A safety limit: more than this and the step stops before sending any. (Gmail allows about 500 a day.)' }
    ],
    each: { key: 'each' },
    cost: 'outside',
    timeout: 600,
    check: (c) => (String(c.to || '').trim() ? (String(c.subject || '').trim() ? [] : [{ level: 'warning', text: 'has no subject.' }]) : [{ level: 'error', text: 'doesn’t say who the email goes to.' }]),
    summary: (c) => `${c.draft ? 'Draft ' : ''}${c.to ? `${c.draft ? 'to' : 'To'} ${clip(c.to, 30)}` : 'No recipient yet'}${c.subject ? ` · ${clip(c.subject, 30)}` : ''}${c.askFirst === false || c.draft ? '' : ' · asks first'}`
  },
  chatSpec('slack', 'slack', 'Post to Slack', 'Hash', 'Posts a message to a Slack channel through its incoming webhook address (saved as a secret web address connection). Asks you before it posts.', []),
  chatSpec('discord', 'discord', 'Post to Discord', 'MessageCircle', 'Posts a message to a Discord channel through its webhook address (saved as a secret web address connection). Asks you before it posts.', [
    { key: 'username', type: 'text', label: 'Post as', default: '', advanced: true, expressions: true, placeholder: 'Default: the webhook’s own name' }
  ]),
  chatSpec('teams', 'teams', 'Post to Teams', 'Users', 'Posts a card to a Microsoft Teams channel through a Workflows webhook address (saved as a secret web address connection). Asks you before it posts.', [
    { key: 'title', type: 'text', label: 'Title', default: '', expressions: true, placeholder: 'e.g. New order' }
  ]),
  chatSpec('hookout', 'zapier', 'Send to a Zapier or Make webhook', 'Zap', 'Sends the items to a Zapier, Make or other webhook address (saved as a secret web address connection), as JSON: each item’s values, or a body you write. Asks you before it sends.', [
    {
      key: 'body',
      type: 'select',
      label: 'Send',
      default: 'item',
      options: [
        { value: 'item', label: 'The item’s values' },
        { value: 'custom', label: 'A JSON body I write' }
      ]
    },
    { key: 'custom', type: 'longtext', label: 'JSON body', default: '{\n  "name": "{{ $json.Name }}"\n}', expressions: true, showIf: { key: 'body', equals: 'custom' } }
  ]),
  {
    type: 'doctemplate',
    title: 'Document from a template',
    what: 'Fills a document template (.docx, Markdown, HTML or text) that has {{field}} placeholders with each item’s values, and saves one document per item, optionally also as a PDF. No AI. Says which placeholders it couldn’t fill.',
    icon: 'FileText',
    category: 'output',
    inputs: IN,
    outputs: OUT,
    fields: [
      { key: 'template', type: 'file', label: 'Template', default: '', required: true, placeholder: 'A .docx, .md or .html file', help: 'A Word document (.docx), Markdown, HTML or text file with placeholders like {{Name}} or {{ Order total }}. Each is filled with the item’s value of that name.' },
      { key: 'name', type: 'text', label: 'Name each document', default: '{{ $json.Name }}', expressions: true, help: 'Filled in for each item. Empty: the template’s name and a number.' },
      { key: 'folder', type: 'folder', label: 'Save into', default: '', help: 'Empty: the pipeline’s own folder (Pipeline settings).' },
      { key: 'pdf', type: 'toggle', label: 'Also save it as a PDF', default: false },
      {
        key: 'missing',
        type: 'select',
        label: 'A placeholder with no value',
        default: 'keep',
        advanced: true,
        options: [
          { value: 'keep', label: 'Leave it as it is ({{Name}})' },
          { value: 'blank', label: 'Leave it empty' },
          { value: 'fail', label: 'Stop the step' }
        ],
        help: 'Either way, the step lists the placeholders it couldn’t fill.'
      },
      { key: 'replace', type: 'toggle', label: 'Replace documents with the same name', default: false, advanced: true, help: 'Off: a new copy is named “name (2)”.' }
    ],
    timeout: 900,
    check: (c, ctx) => [...(String(c.template || '').trim() ? [] : [{ level: 'error' as const, text: 'needs a template file.' }]), ...(ctx.inputs ? [] : [{ level: 'warning' as const, text: 'has nothing coming in, so it makes one document with every placeholder unfilled.' }])],
    summary: (c) => `${c.template ? String(c.template).split(/[\\/]/).pop() : 'No template yet'}${c.pdf ? ' · + PDF' : ''}`
  }
];
for (const s of SEND_SPECS) registerSpec(s);

/** The step types that send outside Kea (they all ask first by default). */
export const SENDING_TYPES = new Set(['email', 'slack', 'discord', 'teams', 'hookout']);
export const CHAT_SERVICE: Record<string, ChatService> = { slack: 'slack', discord: 'discord', teams: 'teams', hookout: 'zapier' };
