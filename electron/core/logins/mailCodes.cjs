// Sign-in codes and "confirm your email" links from the person's connected email, read by Kea itself.
// When a site Kea is signing in to (or making an account on) emails a code or a link, Kea finds that email, types the
// code or opens the link, and carries on. Nobody is asked: connected email is the permission (owner, 2026-12-24;
// Settings → AI & tools → Advanced turns it off).
// - Only the main process reads these. A code goes from the email into the page's code box (keaBrowser.cjs) and a
//   link is opened in the same tab: neither is returned to an AI, shown in a chat, written to a log or kept.
// - Only an email that arrived after Kea asked the site for it, and that is from that site (its sender's address or
//   the address of its link), is used. A link is opened only when it goes to that site. Each email is used once.
// - Mailboxes: Gmail (the Gmail connection with reading allowed) and Outlook (a Microsoft 365 connection). With no
//   mailbox Kea can read, the code is the person's to type (the hand-over).
// The finding is pure and has no Electron in it.
'use strict';

const CODE_WORDS = /\b(code|passcode|pass code|one[- ]time|otp|verification|verify|confirm|security|sign[- ]?in|log[- ]?in|authenticat\w*|pin)\b/i;
const LINK_WORDS = /(verify|verif|confirm|activate|validat|magic|sign-?in|log-?in|auth|token|email|welcome|complete|register|callback|click)/i;

/** The part of a host two sites of one company share: "mail.accounts.example.com" → "example.com" (plain, by labels). */
const baseOf = (host) => {
  const parts = String(host || '').toLowerCase().replace(/:\d+$/, '').split('.').filter(Boolean);
  if (parts.length <= 2 || /^\d+$/.test(parts[parts.length - 1])) return parts.join('.');
  // (co.uk, com.au and the like keep three labels.)
  const three = /^(co|com|org|net|ac|gov|edu)$/.test(parts[parts.length - 2]) && parts[parts.length - 1].length === 2;
  return parts.slice(three ? -3 : -2).join('.');
};
const hostOf = (u) => {
  try {
    return new URL(u).hostname.toLowerCase();
  } catch {
    return '';
  }
};
const sameSite = (a, b) => !!a && !!b && baseOf(a) === baseOf(b);

/** The links in an email (its HTML's href values and the addresses in its text), each once. */
function linksOf(m) {
  const out = new Set();
  for (const x of String(m.html || '').matchAll(/href\s*=\s*["']([^"']+)["']/gi)) out.add(x[1].replace(/&amp;/g, '&'));
  for (const x of String(m.text || '').matchAll(/https?:\/\/[^\s<>"')\]]+/g)) out.add(x[0].replace(/[.,;:!?]+$/, ''));
  return [...out].filter((u) => /^https?:\/\//i.test(u));
}

/** The code in an email's subject or text: 4 to 8 digits (also "123 456" and "123-456") by the words that name it. */
function codeIn(m) {
  const pick = (s) => {
    const text = String(s || '');
    if (!text) return '';
    const hits = [...text.matchAll(/(?<![\d#$.,/:-])(\d{3}[ -]\d{3}|\d{4,8})(?![\d%/:-]|\.\d)/g)]
      .map((x) => ({ code: x[1].replace(/[ -]/g, ''), near: text.slice(Math.max(0, x.index - 90), x.index + x[1].length + 60) }))
      // (Not a year in a date or a footer, and only a number the words around it call a code.)
      .filter((h) => CODE_WORDS.test(h.near) && !(h.code.length === 4 && /^(19|20)\d\d$/.test(h.code) && !/\bcode\b|pin\b/i.test(h.near)));
    return hits.length ? hits[0].code : '';
  };
  return pick(m.subject) || pick(m.text) || pick(String(m.html || '').replace(/<[^>]+>/g, ' '));
}

/**
 * What a site's email holds for a sign-in (pure).
 *   messages  [{ id, from, subject, text, html?, at (ms) }]
 *   o.host    the site Kea is on;  o.since  when Kea asked the site for it (ms);  o.used  ids already used
 *   o.want    'code' | 'link' | 'any'
 * → { id, code } | { id, link } | null. The newest email that fits wins.
 */
function find(messages, o = {}) {
  const used = o.used || new Set();
  const since = Number(o.since) || 0;
  const list = (messages || []).filter((m) => m && !used.has(m.id) && (Number(m.at) || 0) >= since - 30_000).sort((a, b) => (b.at || 0) - (a.at || 0));
  for (const m of list) {
    const sender = (/@([^\s>]+)/.exec(String(m.from || '')) || [])[1] || '';
    const links = linksOf(m).filter((u) => sameSite(hostOf(u), o.host));
    // (From the site: its own address sent it, or it links back to the site.)
    if (!sameSite(sender, o.host) && !links.length) continue;
    if (o.want !== 'link') {
      const code = codeIn(m);
      if (code) return { id: m.id, code };
    }
    if (o.want !== 'code') {
      const link = links.find((u) => LINK_WORDS.test(u.replace(/^https?:\/\/[^/]+/, ''))) || (links.length === 1 ? links[0] : '');
      if (link) return { id: m.id, link };
    }
  }
  return null;
}

/**
 * The reader over the mailboxes there are.
 *   o.sources()  → [async (sinceMs) → messages]   every mailbox Kea may read now
 *   o.on()       → whether reading codes is switched on
 * → { available(), waitFor({ host, since, want, maxMs, everyMs, isStopped }) → { code } | { link } | null }
 */
function createReader(o) {
  const used = new Set();
  const sleep = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const sources = () => {
    try {
      return o.on() === false ? [] : o.sources() || [];
    } catch {
      return [];
    }
  };
  async function look(q) {
    for (const read of sources()) {
      let messages = [];
      try {
        messages = await read(q.since - 60_000);
      } catch {
        continue;
      }
      const hit = find(messages, { ...q, used });
      if (hit) {
        used.add(hit.id);
        if (used.size > 500) used.delete(used.values().next().value);
        return hit.code ? { code: hit.code } : { link: hit.link };
      }
    }
    return null;
  }
  return {
    available: () => sources().length > 0,
    async waitFor({ host, since = Date.now(), want = 'any', maxMs = 90_000, everyMs = 4000, isStopped } = {}) {
      if (!sources().length) return null;
      const t0 = Date.now();
      for (;;) {
        const hit = await look({ host, since, want });
        if (hit) return hit;
        if (Date.now() - t0 + everyMs > maxMs || (isStopped && isStopped())) return null;
        await sleep(everyMs);
      }
    }
  };
}

// ---------- Electron side: the mailboxes ----------
let reader = null;
function main() {
  if (reader) return reader;
  const E = () => require('electron');
  const settings = require('../settings.cjs');
  const mt = require('../jobs/mailTrigger.cjs');
  const dev = () => !E().app.isPackaged;
  const gmail = async (sinceMs) => {
    const mail = require('../connect/mail.cjs');
    const q = encodeURIComponent(`in:anywhere after:${Math.floor(sinceMs / 1000)}`);
    const list = await mail.gmailJson(`https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=8&q=${q}`);
    const out = [];
    for (const x of (list.messages || []).slice(0, 8)) {
      const m = await mail.gmailJson(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(x.id)}?format=full`);
      const h = mt.headerMap(m.payload?.headers);
      const parts = mt.gmailParts(m.payload);
      out.push({ id: `gmail:${m.id}`, from: h.from || '', subject: mt.decodeWords(h.subject || ''), text: mt.gmailBody(m.payload), html: parts.html, at: Number(m.internalDate) || 0 });
    }
    return out;
  };
  const outlook = (name) => async (sinceMs) => {
    const conn = await require('../connect/credentials.cjs').fresh(name, 'graph.microsoft.com');
    if (!conn?.value) return [];
    const url = `https://graph.microsoft.com/v1.0/me/messages?$top=8&$orderby=receivedDateTime desc&$select=id,from,subject,body,receivedDateTime&$filter=receivedDateTime ge ${new Date(sinceMs).toISOString()}`;
    const res = await E().net.fetch(url, { headers: { Authorization: `Bearer ${conn.value}`, Prefer: 'outlook.body-content-type="html"' } });
    if (!res.ok) return [];
    const j = await res.json().catch(() => ({}));
    return (j.value || []).map((m) => ({ id: `outlook:${m.id}`, from: m.from?.emailAddress?.address || '', subject: String(m.subject || ''), text: mt.htmlToText(String(m.body?.content || '')), html: String(m.body?.content || ''), at: Date.parse(m.receivedDateTime) || 0 }));
  };
  reader = createReader({
    on: () => settings.get('logins.emailCodes', true) !== false,
    sources() {
      const out = [];
      // (Kea's own checks, in a development copy only: a stand-in mailbox that answers with a JSON list of messages.)
      const fake = dev() && process.env.KEA_FAKE_MAIL_CODES;
      if (fake) {
        out.push(async () => {
          const r = await E().net.fetch(fake);
          return r.ok ? r.json() : [];
        });
        return out;
      }
      try {
        if (require('../connect/mail.cjs').hasScope('read')) out.push(gmail);
      } catch {}
      try {
        for (const c of require('../connect/credentials.cjs').list()) {
          if (c.kind === 'oauth' && (c.allowedHosts || []).includes('graph.microsoft.com') && /Mail\.Read/i.test(String(c.oauth?.scopes || ''))) out.push(outlook(c.name));
        }
      } catch {}
      return out;
    }
  });
  return reader;
}

module.exports = { main, createReader, find, codeIn, linksOf, baseOf };
