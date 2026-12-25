// Sending, as tools (docs/contracts/stage12.md): an email through the person's Gmail, a reply in an email's
// conversation, a draft kept in Gmail, and a message posted to a secret web address the person saved as a connection
// (a Slack, Discord, Teams, Zapier or Make webhook). The work is core/connect/outbound.cjs: the AI names a connection
// and never sees the address or a token.
// A send reaches other people, so it is the gate's to allow (tools/gate.cjs): it runs when the person's own message
// in the chat asked for it, else the person is asked; in a pipeline step or any other background job, with nobody at
// the chat, it waits in the outbox for the person's yes and goes out exactly as approved. A draft is only a change.
'use strict';

const out = () => require('../../connect/outbound.cjs').sender();
const list = (v) => (Array.isArray(v) ? v : v ? [v] : []).map((x) => String(x || '').trim()).filter(Boolean);
const mailInput = {
  to: { type: 'array', items: { type: 'string' }, description: 'Email addresses' },
  cc: { type: 'array', items: { type: 'string' } },
  bcc: { type: 'array', items: { type: 'string' } },
  subject: { type: 'string' },
  body: { type: 'string', description: 'The whole email, as the person would write it' },
  html: { type: 'boolean', description: 'The body is HTML (default: plain text)' },
  attachments: { type: 'array', items: { type: 'string' }, description: 'Full paths of files on this PC (20 MB together at most)' },
  reply_to: {
    type: 'object',
    description: 'To answer an email in its own conversation: what the email that started this run came with',
    properties: { threadId: { type: 'string' }, messageId: { type: 'string' }, inReplyTo: { type: 'string', description: 'Its Message-ID header' }, references: { type: 'string' }, markRead: { type: 'boolean' } }
  }
};
const mailArgs = (a) => ({ to: list(a.to), cc: list(a.cc), bcc: list(a.bcc), subject: String(a.subject || ''), body: String(a.body || ''), html: !!a.html, attachments: list(a.attachments) });
const thread = (r) => (r && typeof r === 'object' ? { threadId: String(r.threadId || ''), messageId: String(r.messageId || ''), inReplyTo: String(r.inReplyTo || ''), references: String(r.references || r.inReplyTo || ''), markRead: !!r.markRead } : null);

const mail = [
  {
    id: 'send_email',
    title: 'Send an email',
    effect: 'public',
    secret: 'mail-send',
    description: 'Send one email from the person’s Gmail, with attachments from this PC if wanted. With `reply_to` it is sent as an answer in that email’s conversation. It goes out only with the person’s yes: in a chat they are asked unless their own message asked for it; in a pipeline or other background work it waits in the outbox, so carry on with the rest and say it is waiting.',
    input_schema: { type: 'object', properties: mailInput, required: ['to', 'subject', 'body'] },
    async run(a) {
      const t = thread(a.reply_to);
      const r = t && (t.threadId || t.inReplyTo) ? await out().reply({ ...mailArgs(a), ...t }) : await out().email(mailArgs(a));
      return `Sent to ${list(a.to).join(', ')}.${r && r.markReadError ? ` ${r.markReadError}` : ''}`;
    }
  },
  {
    id: 'draft_email',
    title: 'Keep an email as a draft in Gmail',
    effect: 'write-external',
    description: 'Write an email and keep it in the person’s Gmail Drafts for them to read and send themselves (with `reply_to`, in that email’s conversation). Nothing is sent.',
    input_schema: { type: 'object', properties: mailInput, required: ['subject', 'body'] },
    async run(a) {
      await out().reply({ ...mailArgs(a), ...(thread(a.reply_to) || {}), draft: true });
      return 'Kept in Gmail’s Drafts. Nothing was sent.';
    }
  }
];
const post = {
  id: 'post_to_address',
  title: 'Post to a secret web address',
  effect: 'public',
  description: 'Send a message to a secret web address the person saved as a connection (a Slack, Discord or Teams channel’s webhook, a Zapier or Make hook): name the connection and give what to send as JSON, in the shape that service takes (Slack and Discord: {"text": "…"} or {"content": "…"}). It goes out only with the person’s yes, as send_email does.',
  input_schema: { type: 'object', properties: { connection: { type: 'string', description: 'The connection’s name in Settings → Connections' }, payload: { type: 'object' } }, required: ['connection', 'payload'] },
  async run({ connection, payload }) {
    const r = await out().post({ connection, payload });
    return `Sent to “${connection}” (it answered ${r.status}).`;
  }
};

module.exports = {
  owner: 'sending',
  defaults: { tags: ['send', 'email'], source: 'core' },
  /** Only what is connected is offered: Gmail's send access, and each secret web address. */
  records() {
    let mailOn = false;
    let addresses = [];
    try {
      mailOn = require('../../connect/mail.cjs').canSend();
    } catch {}
    try {
      addresses = require('../../connect/credentials.cjs').list().filter((c) => c.kind === 'address').map((c) => c.name);
    } catch {}
    return [...(mailOn ? mail : []), ...(addresses.length ? [{ ...post, description: `${post.description} Saved on this PC: ${addresses.slice(0, 20).join(', ')}.` }] : [])];
  },
  _test: { mail, post }
};
