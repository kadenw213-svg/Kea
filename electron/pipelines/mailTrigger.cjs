// Pipelines, the "New email" trigger's rules (Kea 0.139), pure: the network is handed in (fetchJson), so the tests
// use fixtures shaped like Gmail's and Microsoft Graph's answers and nothing goes on the network. The trigger service
// (pipelineTriggers.cjs) calls pollGmail / pollOutlook every couple of minutes for each New email step that's on.
//
// What one poll does:
// - asks the mailbox for mail received since the trigger was turned on (Gmail: a search; Outlook: a filter), newest
//   first, at most a page;
// - leaves out what it has seen before (the message ids already run, kept in the trigger's state by fire(), and the
//   ones it skipped), so a message is fetched in full once;
// - never lets through mail this mailbox sent (Gmail's SENT label, or from its own address), drafts, mail Kea sent
//   (the X-Kea-Sent header its replies carry) or, by default, automatic mail (out-of-office, bounces, mailing lists);
// - turns each new email into an item: from, fromName, to, cc, replyTo, subject, text (plain text, the quoted earlier
//   messages left out by default, cut at maxChars), date, messageId, threadId, rfcMessageId, references, labels.
'use strict';

const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me';
const GRAPH = 'https://graph.microsoft.com/v1.0';
const KEA_SENT_HEADER = 'x-kea-sent';
const DAY = 24 * 3600_000;

// ---------- Addresses and text ----------
/** '"Ava Brooks" <ava@x.org>' → { name: 'Ava Brooks', address: 'ava@x.org' }. */
function parseAddress(s) {
  const t = String(s || '').trim();
  const m = /^(.*)<([^<>]+)>\s*$/.exec(t);
  if (m) return { name: m[1].trim().replace(/^"(.*)"$/, '$1').replace(/\\"/g, '"').trim(), address: m[2].trim() };
  return { name: '', address: t.replace(/^mailto:/i, '') };
}
const lower = (s) => String(s || '').trim().toLowerCase();

/** RFC 2047 encoded words (=?UTF-8?B?…?= and =?UTF-8?Q?…?=) in a header, decoded. */
function decodeWords(s) {
  return String(s || '').replace(/=\?([^?]+)\?([bqBQ])\?([^?]*)\?=(\s+(?==\?))?/g, (_all, charset, enc, text) => {
    try {
      const buf = /b/i.test(enc) ? Buffer.from(text, 'base64') : Buffer.from(text.replace(/_/g, ' ').replace(/=([0-9a-f]{2})/gi, (_x, h) => String.fromCharCode(parseInt(h, 16))), 'binary');
      return new TextDecoder(/^utf-?8$/i.test(charset) ? 'utf-8' : charset.toLowerCase()).decode(buf);
    } catch {
      return text;
    }
  });
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
/** An HTML email body as plain text (no layout engine: block tags become line breaks, the rest is dropped). */
function htmlToText(html) {
  return String(html || '')
    .replace(/<(script|style|head)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|blockquote)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (all, e) => {
      if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
      return ENTITIES[e.toLowerCase()] ?? all;
    })
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * The earlier messages quoted below a reply, left out: everything from a line like "On Mon, Ava wrote:", "-----
 * Original Message -----" or an Outlook "From: … Sent: …" block, and lines starting with ">".
 */
function withoutQuoted(text) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const next = `${l} ${lines[i + 1] || ''}`;
    if (/^\s*-{2,}\s*(original message|forwarded message)\s*-{2,}/i.test(l)) break;
    if (/^\s*on\b.{0,200}\bwrote:\s*$/i.test(l) || /^\s*on\b.{0,200}\bwrote:\s*$/i.test(next.trim())) break;
    if (/^\s*_{10,}\s*$/.test(l) && /^\s*from:/i.test(lines[i + 1] || '')) break;
    if (/^\s*from:\s.+/i.test(l) && /^\s*(sent|date):\s.+/i.test(lines[i + 1] || '')) break;
    if (/^\s*>/.test(l)) continue;
    out.push(l);
  }
  const t = out.join('\n').trim();
  return t || String(text || '').trim();
}

/** The text cut at `max` characters (on a word when it can), and whether it was cut. */
function capText(text, max = 20000) {
  const t = String(text || '');
  const n = Math.max(200, Number(max) || 20000);
  if (t.length <= n) return { text: t, cut: false };
  const part = t.slice(0, n);
  const sp = part.lastIndexOf(' ');
  return { text: `${sp > n * 0.8 ? part.slice(0, sp) : part}…`, cut: true };
}

/** Whether an email was sent by a machine: an out-of-office reply, a bounce, a mailing list. */
function isAutomatic(headers, from) {
  const h = (k) => lower(headers[k]);
  if (h('auto-submitted') && h('auto-submitted') !== 'no') return true;
  if (/^(bulk|junk|list|auto_reply)$/.test(h('precedence'))) return true;
  if (h('x-autoreply') || h('x-autorespond') || h('x-auto-response-suppress') === 'all') return true;
  if (h('list-id') || h('list-unsubscribe')) return true;
  if (/^(mailer-daemon|postmaster|no-?reply|do-?not-?reply|bounces?)([+.@-]|$)/i.test(String(from || ''))) return true;
  return false;
}

// ---------- Gmail ----------
const b64url = (s) => Buffer.from(String(s || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64');
/** A Gmail message part's headers as a lower-cased map (the first of each). */
function headerMap(list) {
  const m = {};
  for (const x of list || []) {
    const k = lower(x?.name);
    if (k && !(k in m)) m[k] = String(x?.value ?? '');
  }
  return m;
}
/** The body of a Gmail message (format=full) as plain text: its text/plain part, else its HTML part as text. */
function gmailBody(payload) {
  let plain = '';
  let html = '';
  const walk = (p, depth = 0) => {
    if (!p || depth > 12) return;
    const type = lower(p.mimeType);
    const attached = !!p.filename || /attachment/i.test(headerMap(p.headers)['content-disposition'] || '');
    if (!attached && p.body?.data) {
      if (type === 'text/plain' && !plain) plain = b64url(p.body.data).toString('utf8');
      else if (type === 'text/html' && !html) html = b64url(p.body.data).toString('utf8');
    }
    for (const c of p.parts || []) walk(c, depth + 1);
  };
  walk(payload);
  return plain ? plain.replace(/\r\n/g, '\n').trim() : htmlToText(html);
}

/** The Gmail search for a trigger's settings: mail received since `sinceMs`, never this mailbox's own. */
function gmailQuery(cfg = {}, sinceMs = Date.now()) {
  const q = [String(cfg.label || '').trim() ? `label:${String(cfg.label).trim().toLowerCase().replace(/[\s/]+/g, '-')}` : 'in:inbox'];
  const quote = (s) => (/[\s()"]/.test(s) ? `"${s.replace(/"/g, '')}"` : s);
  if (String(cfg.from || '').trim()) q.push(`from:${quote(String(cfg.from).trim())}`);
  if (String(cfg.subject || '').trim()) q.push(`subject:(${String(cfg.subject).trim().replace(/[()]/g, ' ')})`);
  if (cfg.unread) q.push('is:unread');
  q.push(`after:${Math.floor(sinceMs / 1000)}`, '-from:me', '-in:sent', '-in:drafts', '-in:chats');
  return q.join(' ');
}

/**
 * A Gmail message (format=full) as a trigger item, or { skip: why } for mail that must not start it: sent from this
 * mailbox, a draft, sent by Kea, older than the trigger, automatic (when `skipAuto`), or outside the filters.
 */
function gmailItem(msg, { self = '', sinceMs = 0, cfg = {}, labelNames = {} } = {}) {
  const h = headerMap(msg?.payload?.headers);
  const labels = Array.isArray(msg?.labelIds) ? msg.labelIds.map(String) : [];
  const from = parseAddress(decodeWords(h.from));
  if (labels.includes('SENT') || labels.includes('DRAFT')) return { skip: 'sent or draft' };
  if (KEA_SENT_HEADER in h) return { skip: 'sent by Kea' };
  if (self && lower(from.address) === lower(self)) return { skip: 'from this mailbox' };
  const at = Number(msg?.internalDate) || Date.parse(h.date || '') || 0;
  if (sinceMs && at && at < sinceMs - 60_000) return { skip: 'older' };
  if (cfg.skipAuto !== false && isAutomatic(h, from.address)) return { skip: 'automatic' };
  const subject = decodeWords(h.subject || '');
  if (String(cfg.from || '').trim() && !lower(h.from).includes(lower(cfg.from))) return { skip: 'filter' };
  if (String(cfg.subject || '').trim() && !lower(subject).includes(lower(cfg.subject))) return { skip: 'filter' };
  const body = gmailBody(msg?.payload);
  const { text, cut } = capText(cfg.quoted === false ? body : withoutQuoted(body), cfg.maxChars);
  return {
    key: `mail:gmail:${msg.id}`,
    item: {
      json: {
        mailbox: 'gmail',
        from: from.address,
        fromName: from.name,
        to: decodeWords(h.to || ''),
        cc: decodeWords(h.cc || ''),
        replyTo: decodeWords(h['reply-to'] || ''),
        subject,
        date: at ? new Date(at).toISOString() : '',
        messageId: String(msg.id),
        threadId: String(msg.threadId || ''),
        rfcMessageId: String(h['message-id'] || '').trim(),
        references: String(h.references || '').replace(/\s+/g, ' ').trim(),
        labels: labels.map((l) => labelNames[l] || l),
        unread: labels.includes('UNREAD'),
        myAddress: self,
        ...(cut ? { textCut: true } : {})
      },
      text
    }
  };
}

/**
 * Poll Gmail once. `st`: the trigger's saved state ({ mail: { since, self, skipped } }, `keys`: the ids already run).
 * Returns { items: [{ key, item }] oldest first, state }. `fetchJson(url, init?)` is Gmail with this PC's sign-in.
 */
async function pollGmail(fetchJson, st = {}, cfg = {}, now = new Date()) {
  const state = { ...st, mail: { ...(st.mail || {}) } };
  const m = state.mail;
  if (m.mailbox !== 'gmail' || !m.since) Object.assign(m, { mailbox: 'gmail', since: startOf(cfg, now), skipped: [] });
  if (!m.self) m.self = String((await fetchJson(`${GMAIL}/profile`))?.emailAddress || '');
  // (User labels by name, read again every few hours.)
  if (!m.labelNames || now.getTime() - (m.labelsAt || 0) > 6 * 3600_000) {
    try {
      const l = await fetchJson(`${GMAIL}/labels`);
      m.labelNames = Object.fromEntries((l?.labels || []).filter((x) => x.type === 'user').map((x) => [String(x.id), String(x.name)]));
      m.labelsAt = now.getTime();
    } catch {
      m.labelNames ||= {};
    }
  }
  const per = Math.max(1, Math.min(50, Number(cfg.perCheck) || 10));
  const q = gmailQuery(cfg, m.since);
  const list = await fetchJson(`${GMAIL}/messages?${new URLSearchParams({ q, maxResults: String(Math.min(100, per * 3)) })}`);
  const known = new Set([...(st.keys || []), ...(m.skipped || []).map((id) => `mail:gmail:${id}`)]);
  const ids = (list?.messages || []).map((x) => String(x.id)).filter((id) => !known.has(`mail:gmail:${id}`));
  const items = [];
  // (Oldest first; what doesn't fit in this check waits for the next.)
  for (const id of ids.reverse()) {
    if (items.length >= per) break;
    const msg = await fetchJson(`${GMAIL}/messages/${encodeURIComponent(id)}?format=full`);
    const r = gmailItem(msg, { self: m.self, sinceMs: m.since, cfg, labelNames: m.labelNames });
    if (r.skip) remember(m, id);
    else items.push(r);
  }
  return { items, state };
}

// ---------- Outlook (Microsoft Graph) ----------
/** The Graph request for a trigger's settings: mail received since `sinceMs`, oldest first. */
function outlookUrl(cfg = {}, sinceMs = Date.now(), top = 25) {
  const folder = String(cfg.folder || 'inbox').trim() || 'inbox';
  const filters = [`receivedDateTime ge ${new Date(sinceMs).toISOString().replace(/\.\d{3}Z$/, 'Z')}`, 'isDraft eq false', ...(cfg.unread ? ['isRead eq false'] : [])];
  // (Spaces as %20, not +: Graph's OData filters want them that way.)
  const p = Object.entries({
    $filter: filters.join(' and '),
    $orderby: 'receivedDateTime asc',
    $top: String(top),
    $select: 'id,conversationId,internetMessageId,subject,from,sender,toRecipients,ccRecipients,replyTo,receivedDateTime,body,uniqueBody,categories,isRead,isDraft,internetMessageHeaders,parentFolderId'
  })
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&');
  return `${GRAPH}/me/mailFolders/${encodeURIComponent(folder)}/messages?${p}`;
}
const graphAddr = (r) => r?.emailAddress?.address || '';
const graphList = (l) => (Array.isArray(l) ? l : []).map((r) => (r?.emailAddress?.name && r.emailAddress.name !== r.emailAddress.address ? `"${r.emailAddress.name.replace(/"/g, '')}" <${graphAddr(r)}>` : graphAddr(r))).filter(Boolean).join(', ');

/** A Graph message as a trigger item, or { skip: why } (the same rules as Gmail's). */
function outlookItem(msg, { self = '', sinceMs = 0, cfg = {}, connection = '' } = {}) {
  const h = headerMap(msg?.internetMessageHeaders);
  const from = graphAddr(msg?.from) || graphAddr(msg?.sender);
  if (msg?.isDraft) return { skip: 'sent or draft' };
  if (KEA_SENT_HEADER in h) return { skip: 'sent by Kea' };
  if (self && lower(from) === lower(self)) return { skip: 'from this mailbox' };
  const at = Date.parse(msg?.receivedDateTime || '') || 0;
  if (sinceMs && at && at < sinceMs - 60_000) return { skip: 'older' };
  if (cfg.skipAuto !== false && isAutomatic(h, from)) return { skip: 'automatic' };
  const subject = String(msg?.subject || '');
  if (String(cfg.from || '').trim() && !lower(from).includes(lower(cfg.from)) && !lower(msg?.from?.emailAddress?.name).includes(lower(cfg.from))) return { skip: 'filter' };
  if (String(cfg.subject || '').trim() && !lower(subject).includes(lower(cfg.subject))) return { skip: 'filter' };
  const pick = (b) => (b && b.content ? (lower(b.contentType) === 'html' ? htmlToText(b.content) : String(b.content).replace(/\r\n/g, '\n').trim()) : '');
  // (uniqueBody: only what's new in this message; Outlook works out the quoted part itself.)
  const body = cfg.quoted === false ? pick(msg?.body) : pick(msg?.uniqueBody) || withoutQuoted(pick(msg?.body));
  const { text, cut } = capText(body, cfg.maxChars);
  return {
    key: `mail:outlook:${msg.id}`,
    item: {
      json: {
        mailbox: 'outlook',
        from,
        fromName: msg?.from?.emailAddress?.name || '',
        to: graphList(msg?.toRecipients),
        cc: graphList(msg?.ccRecipients),
        replyTo: graphList(msg?.replyTo),
        subject,
        date: at ? new Date(at).toISOString() : '',
        messageId: String(msg.id),
        threadId: String(msg.conversationId || ''),
        rfcMessageId: String(msg.internetMessageId || ''),
        references: String(h.references || '').replace(/\s+/g, ' ').trim(),
        labels: Array.isArray(msg?.categories) ? msg.categories.map(String) : [],
        unread: msg?.isRead === false,
        myAddress: self,
        connection,
        ...(cut ? { textCut: true } : {})
      },
      text
    }
  };
}

/** Poll Outlook once (the same shape as pollGmail). `fetchJson` is Graph with the connection's sign-in. */
async function pollOutlook(fetchJson, st = {}, cfg = {}, now = new Date()) {
  const state = { ...st, mail: { ...(st.mail || {}) } };
  const m = state.mail;
  if (m.mailbox !== 'outlook' || !m.since) Object.assign(m, { mailbox: 'outlook', since: startOf(cfg, now), skipped: [] });
  if (!m.self) {
    const me = await fetchJson(`${GRAPH}/me?$select=mail,userPrincipalName`);
    m.self = String(me?.mail || me?.userPrincipalName || '');
  }
  const per = Math.max(1, Math.min(50, Number(cfg.perCheck) || 10));
  const known = new Set([...(st.keys || []), ...(m.skipped || []).map((id) => `mail:outlook:${id}`)]);
  const items = [];
  let url = outlookUrl(cfg, m.since, 25);
  for (let page = 0; url && page < 4 && items.length < per; page++) {
    const r = await fetchJson(url, { headers: { Prefer: 'outlook.body-content-type="text"' } });
    for (const msg of r?.value || []) {
      if (items.length >= per) break;
      const id = String(msg?.id || '');
      if (!id || known.has(`mail:outlook:${id}`)) continue;
      const x = outlookItem(msg, { self: m.self, sinceMs: m.since, cfg, connection: String(cfg.connection || '') });
      if (x.skip) remember(m, id);
      else items.push(x);
    }
    url = typeof r?.['@odata.nextLink'] === 'string' ? r['@odata.nextLink'] : '';
  }
  return { items, state };
}

/** Mark the emails a poll handed on as read (the trigger's Advanced option). Errors are the caller's. */
async function markRead(fetchJson, mailbox, ids) {
  for (const id of ids) {
    if (mailbox === 'outlook') await fetchJson(`${GRAPH}/me/messages/${encodeURIComponent(id)}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ isRead: true }) });
    else await fetchJson(`${GMAIL}/messages/${encodeURIComponent(id)}/modify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ removeLabelIds: ['UNREAD'] }) });
  }
}

const startOf = (cfg, now) => (cfg.start === 'day' ? now.getTime() - DAY : now.getTime());
function remember(m, id) {
  m.skipped ||= [];
  if (!m.skipped.includes(id)) m.skipped.push(id);
  if (m.skipped.length > 1000) m.skipped.splice(0, m.skipped.length - 1000);
}

/** A mailbox's error in words the person can act on (and whether to wait longer before the next check). */
function mailProblem(err, mailbox = 'gmail') {
  const msg = String(err?.message || err || '');
  const status = err?.status || 0;
  if (mailbox === 'outlook') {
    if (err?.code === 'NO_CONNECTION') return { text: msg, pause: true };
    if (status === 401) return { text: 'Outlook didn’t accept the sign-in. Sign in to the connection again (Settings → Pipelines → Connections).', pause: true };
    if (status === 403) return { text: 'Outlook says the connection isn’t allowed to read your mail. Sign in to the Microsoft 365 connection again (Settings → Pipelines → Connections) and allow reading mail.', pause: true };
    if (status === 404) return { text: 'Outlook can’t find that folder. Check the folder in the step’s Advanced settings.', pause: true };
    if (status === 429 || status === 503) return { text: 'Outlook asked Kea to slow down; it will check less often for a while.', backoff: true };
    return { text: msg || 'Outlook didn’t answer.' };
  }
  if (err?.code === 'API_OFF') return { text: 'The Gmail API needs turning on for Kea.', apiOff: true, pause: true };
  if (err?.code === 'NO_ACCOUNT' || err?.code === 'NO_READ' || status === 401) return { text: 'Kea isn’t allowed to read your Gmail yet. Click the step, press “Allow Kea to read Gmail…”, then turn the pipeline on again.', pause: true };
  if (err?.code === 'SCOPE' || status === 403) return { text: 'Kea isn’t allowed to read your Gmail. Click the step, press “Allow Kea to read Gmail…” and tick every box Google shows.', pause: true };
  if (status === 429 || err?.code === 'BUSY' || /rate limit|quota/i.test(msg)) return { text: 'Gmail asked Kea to slow down; it will check less often for a while.', backoff: true };
  return { text: msg || 'Gmail didn’t answer.' };
}

module.exports = { GMAIL, GRAPH, KEA_SENT_HEADER, parseAddress, decodeWords, htmlToText, withoutQuoted, capText, isAutomatic, headerMap, gmailBody, gmailQuery, gmailItem, pollGmail, outlookUrl, outlookItem, pollOutlook, markRead, mailProblem };
