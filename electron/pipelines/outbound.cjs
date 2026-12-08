// Pipelines: the sending steps' way out (Kea 0.137), in the main process. The page asks; this sends:
// - 'email': one email through the person's Gmail (gmail.send, the connection made by Connect Google, mail.cjs), with
//   To, Cc, Bcc, Reply-To, a plain-text or HTML body and attachments read here from disk (20 MB at most). Gmail's
//   upload endpoint takes the whole message (up to 35 MB), so attachments work.
// - 'reply' (Kea 0.139): an answer in an email's Gmail conversation (threadId, In-Reply-To, References), sent or kept
//   as a draft, marked X-Kea-Sent so the "New email" trigger never picks it up.
// - 'post': JSON POSTed to a secret web address (a Slack, Discord, Teams, Zapier or Make webhook) saved as a Connection
//   (credentials.cjs, kind 'address'). The page only names the connection: the address is read here and never goes
//   back to the page, into an error message, the run log or the activity log. The request goes through the safe
//   fetcher (net.cjs): https only, no local network (except an address on this computer, for tests), every redirect
//   kept to the same host.
// The page never decides whether something is approved here: the steps ask the person before calling this (approval.ts).
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_ATTACH = 20 * 1024 * 1024;

// ---------- The email itself (pure: tested in test/pipelines/business.test.mjs) ----------
const clean = (s) => String(s ?? '').replace(/[\r\n]+/g, ' ').trim();
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
/** A header value that may hold any characters (RFC 2047). */
const word = (s) => (/^[\x20-\x7e]*$/.test(clean(s)) ? clean(s) : `=?UTF-8?B?${b64(clean(s))}?=`);
const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;
function addresses(list, label) {
  const out = (Array.isArray(list) ? list : String(list || '').split(/[,;\n]+/)).map((x) => clean(x)).filter(Boolean);
  for (const a of out) if (!EMAIL.test(a)) throw new Error(`${label}: “${a}” isn’t an email address.`);
  return out;
}
const wrap76 = (s) => s.replace(/.{1,76}/g, '$&\r\n').trimEnd();
const MIME = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', html: 'text/html', json: 'application/json', zip: 'application/zip', mp4: 'video/mp4', mp3: 'audio/mpeg' };
const typeOf = (name) => MIME[String(name).split('.').pop().toLowerCase()] || 'application/octet-stream';

/**
 * One email as an RFC 2822 message (a Buffer). `files`: [{ name, data: Buffer }]. Throws in plain words for a bad
 * address or no recipient.
 */
function buildMessage({ to, cc, bcc, replyTo, subject, body, html, files = [], inReplyTo = '', references = '', headers = {} }) {
  const To = addresses(to, 'To');
  const Cc = addresses(cc, 'Cc');
  const Bcc = addresses(bcc, 'Bcc');
  const RT = addresses(replyTo, 'Replies go to');
  if (!To.length) throw new Error('The email has no one to send to.');
  // (A reply: In-Reply-To and References keep it in the conversation for every mail app, not just Gmail. Message ids
  // only: <…@…>, nothing that could break the header.)
  const ids = (s) => (String(s || '').match(/<[^<>\s]+>/g) || []).join(' ');
  const thread = [...(ids(inReplyTo) ? [`In-Reply-To: ${ids(inReplyTo).split(' ')[0]}`] : []), ...(ids(references) ? [`References: ${ids(references)}`] : [])];
  const extra = Object.entries(headers || {})
    .filter(([k]) => /^X-[A-Za-z0-9-]+$/.test(k))
    .map(([k, v]) => `${k}: ${clean(v).slice(0, 200)}`);
  const head = [`To: ${To.join(', ')}`, ...(Cc.length ? [`Cc: ${Cc.join(', ')}`] : []), ...(Bcc.length ? [`Bcc: ${Bcc.join(', ')}`] : []), ...(RT.length ? [`Reply-To: ${RT[0]}`] : []), `Subject: ${word(subject)}`, ...thread, ...extra, 'MIME-Version: 1.0'];
  const text = String(body ?? '').replace(/\r?\n/g, '\r\n');
  const bodyPart = [`Content-Type: ${html ? 'text/html' : 'text/plain'}; charset=UTF-8`, 'Content-Transfer-Encoding: base64', '', wrap76(b64(text))].join('\r\n');
  if (!files.length) return Buffer.from([...head, bodyPart].join('\r\n'), 'utf8');
  const boundary = `kea_${crypto.randomBytes(12).toString('hex')}`;
  const parts = [`--${boundary}\r\n${bodyPart}`];
  for (const f of files) {
    const name = clean(f.name).replace(/["\\]/g, '_') || 'file';
    parts.push(`--${boundary}\r\nContent-Type: ${typeOf(name)}; name="${word(name)}"\r\nContent-Disposition: attachment; filename="${word(name)}"\r\nContent-Transfer-Encoding: base64\r\n\r\n${wrap76(Buffer.from(f.data).toString('base64'))}`);
  }
  return Buffer.from([...head, `Content-Type: multipart/mixed; boundary="${boundary}"`, '', ...parts, `--${boundary}--`, ''].join('\r\n'), 'utf8');
}

/** Read the attachments (main process), refusing what's missing or too big together. */
function readFiles(paths, readFile = fs.readFileSync) {
  const files = [];
  let size = 0;
  for (const p of (paths || []).slice(0, 50)) {
    let data;
    try {
      data = readFile(String(p));
    } catch {
      throw new Error(`Kea can’t find the file to attach: ${path.basename(String(p))}.`);
    }
    size += data.length;
    if (size > MAX_ATTACH) throw new Error('The attachments are bigger than 20 MB together, which Gmail won’t send. Attach fewer or smaller files.');
    files.push({ name: path.basename(String(p)), data });
  }
  return files;
}

/** Plain words for what a service answered (the address itself never appears). */
function serviceError(status, text, host) {
  const t = String(text || '').slice(0, 200).replace(/https?:\/\/\S+/g, '');
  const where = /slack/.test(host) ? 'Slack' : /discord/.test(host) ? 'Discord' : /logic\.azure|powerplatform|office/.test(host) ? 'Teams' : host;
  if (status === 404 || status === 410 || /no_service|invalid_token|Unknown Webhook/i.test(t)) return `${where} says this webhook address is wrong or was deleted. Make a new one and replace it in Settings → Pipelines → Connections.`;
  if (status === 401 || status === 403) return `${where} refused the post (${status}). The webhook may have been turned off, or the channel archived.`;
  if (status === 429) return `${where} says too many posts too fast (429). Try again in a minute.`;
  if (status === 400) return `${where} didn’t accept the message (400)${t ? `: ${t.trim()}` : ''}.`;
  return `${where} answered ${status}${t ? `: ${t.trim()}` : ''}.`;
}

/**
 * The sender, with what it needs handed in (tests pass fakes): token() a Gmail access token; gmail(raw, token) sends a
 * raw message and resolves { id }; address(name) the secret web address { url, host }; request(req, opts) net.cjs's.
 */
function makeOutbound({ token, gmail, address, request, readFile, gmailApi, canModify }) {
  async function email(a = {}) {
    const files = readFiles(a.attachments, readFile);
    const raw = buildMessage({ ...a, files });
    const t = await token();
    return gmail(raw, t);
  }
  /**
   * Reply to an email in its Gmail conversation (Kea 0.139, "Reply to the email"): threadId plus In-Reply-To and
   * References, and the X-Kea-Sent header so a "New email" trigger never answers it. `draft`: saved in Drafts in the
   * conversation instead of sent. `markRead`: the email answered loses its Unread mark. Resolves { id, draft? }.
   */
  async function reply(a = {}) {
    const may = typeof canModify === 'function' ? !!canModify() : true;
    if (a.draft && !may) throw Object.assign(new Error('Kea isn’t allowed to save Gmail drafts yet. Click the step, open Advanced and press “Allow Kea to save Gmail drafts and mark mail read…”.'), { code: 'NO_MODIFY' });
    // (Kea 0.143: Send email's drafts come here too, with no conversation: Bcc, HTML and attachments as the email has.)
    const files = a.attachments ? readFiles(a.attachments, readFile) : [];
    const raw = buildMessage({ to: a.to, cc: a.cc, bcc: a.bcc, subject: a.subject, body: a.body, html: !!a.html, files, inReplyTo: a.inReplyTo, references: a.references, headers: { 'X-Kea-Sent': a.inReplyTo ? 'pipeline reply' : 'pipeline draft' } });
    const message = { raw: raw.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''), ...(a.threadId ? { threadId: String(a.threadId) } : {}) };
    const t = await token();
    const out = {};
    if (a.draft) {
      const r = await gmailApi('POST', '/drafts', { message }, t, raw);
      Object.assign(out, { id: String(r?.message?.id || r?.id || ''), draft: true });
    } else {
      const r = await gmailApi('POST', '/messages/send', message, t, raw);
      out.id = String(r?.id || '');
    }
    if (a.markRead && a.messageId) {
      if (!may) out.markReadError = 'Not marked as read: Kea isn’t allowed to change your Gmail yet (the button under Advanced).';
      else
        try {
          await gmailApi('POST', `/messages/${encodeURIComponent(String(a.messageId))}/modify`, { removeLabelIds: ['UNREAD'] }, t);
        } catch (e) {
          out.markReadError = `Not marked as read: ${String(e?.message || e)}`;
        }
    }
    return out;
  }
  async function post({ connection, payload } = {}) {
    const name = String(connection || '').trim();
    if (!name) throw new Error('Name the secret web address to send to.');
    const { url, host } = address(name);
    const hostname = new URL(url).hostname;
    const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(hostname);
    let res;
    try {
      res = await request(
        { method: 'POST', url, headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload ?? {}) },
        { allowLocal: local, httpsOnly: !local, timeoutMs: 30000, maxBytes: 1024 * 1024, allowHop: (next) => new URL(next).host === host, userAgent: 'Kea' }
      );
    } catch (e) {
      // (Never the address: only its host.)
      throw new Error(String(e?.message || e).split(url).join(host).replace(/https?:\/\/\S+/g, host));
    }
    if (!res.ok) throw new Error(serviceError(res.status, res.body?.toString('utf8'), host));
    return { status: res.status };
  }
  return { email, post, reply };
}

let sender = null;
function main() {
  if (!sender) {
    const net = require('./net.cjs');
    // (Kea's own checks, in a development copy only: KEA_FAKE_GMAIL=<folder> writes each email there as a .eml file
    // instead of sending it, so the screenshot harness never sends a real email.)
    const { app } = require('electron');
    const fake = !app.isPackaged && process.env.KEA_FAKE_GMAIL;
    sender = makeOutbound({
      token: fake ? async () => 'fake' : () => require('../mail.cjs').accessToken(),
      gmail: async (raw, t) => {
        if (fake) {
          fs.mkdirSync(fake, { recursive: true });
          const id = `fake-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
          fs.writeFileSync(path.join(fake, `${id}.eml`), raw);
          return { id };
        }
        const res = await require('electron').net.fetch('https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=media', { method: 'POST', headers: { Authorization: `Bearer ${t}`, 'content-type': 'message/rfc822' }, body: raw });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) throw require('../google.cjs').googleError('Gmail', j?.error?.message, res.status);
        return { id: j.id };
      },
      address: (name) => require('../credentials.cjs').address(name),
      request: net.request,
      // (Replies: Gmail's JSON API, which takes the conversation's threadId. With KEA_FAKE_GMAIL each reply or draft is
      // written as a .eml file and nothing reaches Google.)
      gmailApi: async (method, p, body, t, raw) => {
        if (fake) {
          fs.mkdirSync(fake, { recursive: true });
          const id = `fake-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
          if (raw) fs.writeFileSync(path.join(fake, `${id}${p === '/drafts' ? '.draft' : ''}.eml`), raw);
          else fs.writeFileSync(path.join(fake, `${id}.json`), JSON.stringify({ method, path: p, body }));
          return p === '/drafts' ? { id, message: { id } } : { id };
        }
        const res = await require('electron').net.fetch(`https://gmail.googleapis.com/gmail/v1/users/me${p}`, { method, headers: { Authorization: `Bearer ${t}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) throw require('../google.cjs').googleError('Gmail', j?.error?.message, res.status);
        return j;
      },
      canModify: () => (fake ? true : require('../mail.cjs').hasScope('modify'))
    });
  }
  return sender;
}

function register() {
  const { ipcMain } = require('electron');
  const { handleApp } = require('../ipcGuard.cjs');
  handleApp(ipcMain, 'pipelines:outbound', async (_e, op, args = {}) => {
    try {
      if (op === 'email') return { ok: true, value: await main().email(args || {}) };
      if (op === 'post') return { ok: true, value: await main().post(args || {}) };
      if (op === 'reply') return { ok: true, value: await main().reply(args || {}) };
      return { ok: false, error: `Unknown operation “${op}”.` };
    } catch (e) {
      let text = String(e?.message || e).replace(/^Error: /, '');
      try {
        text = require('../credentials.cjs').mask(text);
      } catch {}
      return { ok: false, error: text, ...(e?.code ? { code: e.code } : {}) };
    }
  });
}

module.exports = { register, makeOutbound, _test: { buildMessage, readFiles, serviceError } };
