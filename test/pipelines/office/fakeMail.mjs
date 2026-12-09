// Office stress test 2026-12-09: stand-in Gmail and Outlook (Microsoft Graph) servers on 127.0.0.1, serving the
// made-up mailbox (mailbox.mjs). Only the calls Kea's New email trigger makes (electron/pipelines/mailTrigger.cjs) and
// what a send would do; every send, draft and change is kept in `box.sent` / `box.drafts` / `box.changed` and never
// leaves this PC.
//
//   const box = await fakeMailServer(MAILBOX, { self: OWNER.address });
//   box.gmail: 'http://127.0.0.1:<port>' (stands in for https://gmail.googleapis.com, KEA_FAKE_GMAIL_READ)
//   box.graph: 'http://127.0.0.1:<port>/graph' (stands in for https://graph.microsoft.com, KEA_FAKE_GRAPH)
//   box.fetchJson(url, init): what mailTrigger.cjs's poll functions take, pointed at the stand-in
//   box.until(iso): only mail received up to then is in the mailbox (mail "arrives" as the clock moves)
import http from 'node:http';
import { gmailMessage, graphMessage } from './mailbox.mjs';

export async function fakeMailServer(mails, { self = 'jordan@harborprint.example' } = {}) {
  const byId = new Map(mails.map((e) => [e.id, e]));
  const byGraph = new Map(mails.map((e) => [`AAMk-${e.id}`, e]));
  const box = { hits: [], sent: [], drafts: [], changed: [], clock: Infinity, mode: 'ok' };
  const visible = () => mails.filter((e) => Date.parse(e.date) <= box.clock);
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const u = new URL(req.url, 'http://x');
      const p = u.pathname;
      box.hits.push(`${req.method} ${p}`);
      const json = (code, v) => {
        res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(v));
      };
      if (box.mode === '429') return json(429, { error: { code: 429, message: 'Rate Limit Exceeded' } });
      if (box.mode === '500') return json(500, { error: { code: 500, message: 'Backend Error' } });
      if (box.mode === '401') return json(401, { error: { code: 401, message: 'Invalid Credentials' } });
      // ----- Gmail -----
      let m;
      if (p === '/gmail/v1/users/me/profile') return json(200, { emailAddress: self, messagesTotal: mails.length });
      if (p === '/gmail/v1/users/me/labels') return json(200, { labels: [{ id: 'INBOX', name: 'INBOX', type: 'system' }, { id: 'UNREAD', name: 'UNREAD', type: 'system' }, { id: 'Label_1', name: 'Invoices', type: 'user' }] });
      if (p === '/gmail/v1/users/me/messages' && req.method === 'GET') {
        const q = u.searchParams.get('q') || '';
        const after = Number(/after:(\d+)/.exec(q)?.[1] || 0) * 1000;
        const from = /(?:^|\s)from:("?)([^"\s]+)\1/.exec(q)?.[2] || '';
        const subj = /subject:\(([^)]*)\)/.exec(q)?.[1]?.trim().toLowerCase() || '';
        const unread = /is:unread/.test(q);
        const max = Number(u.searchParams.get('maxResults') || 100);
        const hit = visible()
          .filter((e) => Date.parse(e.date) >= after && (!from || `${e.fromName} <${e.from}>`.toLowerCase().includes(from.toLowerCase())) && (!subj || e.subject.toLowerCase().includes(subj)) && (!unread || e.labels.includes('UNREAD')))
          .sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
        // (Pages as Gmail's: maxResults at a time, nextPageToken for the next page.)
        const from0 = Number(u.searchParams.get('pageToken') || 0);
        const page = hit.slice(from0, from0 + max);
        return json(200, { messages: page.map((e) => ({ id: e.id, threadId: e.threadId })), resultSizeEstimate: hit.length, ...(from0 + max < hit.length ? { nextPageToken: String(from0 + max) } : {}) });
      }
      if ((m = /^\/gmail\/v1\/users\/me\/messages\/([^/]+)$/.exec(p)) && req.method === 'GET') {
        const e = byId.get(decodeURIComponent(m[1]));
        return e ? json(200, gmailMessage(e)) : json(404, { error: { code: 404, message: 'Requested entity was not found.' } });
      }
      if ((m = /^\/gmail\/v1\/users\/me\/messages\/([^/]+)\/attachments\/([^/]+)$/.exec(p))) {
        const e = byId.get(decodeURIComponent(m[1]));
        const i = Number(/-(\d+)$/.exec(m[2])?.[1]);
        const a = e?.attachments[i];
        if (!a) return json(404, { error: { code: 404, message: 'Attachment not found.' } });
        return json(200, { size: a.data.length, data: a.data.toString('base64').replace(/\+/g, '-').replace(/\//g, '_') });
      }
      if ((m = /^\/gmail\/v1\/users\/me\/messages\/([^/]+)\/modify$/.exec(p))) {
        box.changed.push({ id: m[1], body: JSON.parse(body || '{}') });
        return json(200, { id: m[1] });
      }
      if (p === '/gmail/v1/users/me/drafts') {
        box.drafts.push({ via: 'gmail', body: JSON.parse(body || '{}') });
        return json(200, { id: `d${box.drafts.length}`, message: { id: `dm${box.drafts.length}` } });
      }
      if (p === '/gmail/v1/users/me/messages/send' || p === '/upload/gmail/v1/users/me/messages/send') {
        box.sent.push({ via: 'gmail', body });
        return json(200, { id: `s${box.sent.length}` });
      }
      // ----- Microsoft Graph -----
      if (p === '/graph/v1.0/me') return json(200, { mail: self, userPrincipalName: self });
      if ((m = /^\/graph\/v1\.0\/me\/mailFolders\/([^/]+)\/messages$/.exec(p))) {
        const filter = u.searchParams.get('$filter') || '';
        const ge = Date.parse(/receivedDateTime ge (\S+)/.exec(filter)?.[1] || '1970-01-01T00:00:00Z');
        const top = Number(u.searchParams.get('$top') || 25);
        const skip = Number(u.searchParams.get('$skip') || 0);
        const hit = visible().filter((e) => Date.parse(e.date) >= ge).sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
        const page = hit.slice(skip, skip + top).map(graphMessage);
        const next = skip + top < hit.length ? `http://127.0.0.1:${server.address().port}${p}?${new URLSearchParams({ ...Object.fromEntries(u.searchParams), $skip: String(skip + top) })}` : undefined;
        return json(200, { value: page, ...(next ? { '@odata.nextLink': next } : {}) });
      }
      if ((m = /^\/graph\/v1\.0\/me\/messages\/([^/]+)\/attachments$/.exec(p)) && req.method === 'GET') {
        const e = byGraph.get(decodeURIComponent(m[1]));
        return json(200, { value: (e?.attachments || []).map((a) => ({ '@odata.type': '#microsoft.graph.fileAttachment', name: a.filename, contentType: a.mimeType, size: a.data.length, isInline: false, ...(a.data.length <= 4 * 1024 * 1024 ? { contentBytes: a.data.toString('base64') } : {}) })) });
      }
      if ((m = /^\/graph\/v1\.0\/me\/messages\/([^/]+)(?:\/(\w+))?$/.exec(p))) {
        const e = byGraph.get(decodeURIComponent(m[1]));
        if (!e) return json(404, { error: { code: 'ErrorItemNotFound', message: 'Not found' } });
        if (req.method === 'PATCH') box.changed.push({ id: e.id, body: JSON.parse(body || '{}') });
        else if (m[2]) (/^create/.test(m[2]) ? box.drafts : box.sent).push({ via: 'graph', action: m[2], id: e.id, body: JSON.parse(body || '{}') });
        return json(200, { id: `g-${m[2] || 'patch'}-${e.id}` });
      }
      json(404, { error: { code: 404, message: `stand-in: no route ${req.method} ${p}` } });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const point = (url) => String(url).replace(/^https:\/\/gmail\.googleapis\.com/, base).replace(/^https:\/\/graph\.microsoft\.com/, `${base}/graph`);
  box.gmail = base;
  box.graph = `${base}/graph`;
  box.until = (iso) => (box.clock = Date.parse(iso));
  /** As pipelineTriggers.cjs mailFetcher does with KEA_FAKE_GMAIL_READ / KEA_FAKE_GRAPH. */
  box.fetchJson = async (url, init = {}) => {
    if (!/^https:\/\/(gmail\.googleapis\.com|graph\.microsoft\.com)\//.test(url) && !String(url).startsWith(base)) throw new Error(`stand-in mail: ${url} isn’t the mailbox`);
    const res = await fetch(point(url), init);
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(j?.error?.message || `Mail error ${res.status}`), { status: res.status });
    return j;
  };
  box.close = () => new Promise((r) => (server.closeAllConnections?.(), server.close(() => r())));
  return box;
}
