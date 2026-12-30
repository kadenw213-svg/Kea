// Comments and replies on social sites: YouTube, Instagram, TikTok, Reddit, X, and any page with a comment list.
// - Reading: `comments` reads the list that is showing in Kea's window (signed in as the person), or asks the site's
//   own API when the person has connected one (`connect_api`: a YouTube Data API key, a Meta Graph API token). It
//   says which way it read.
// - Sending: a reply is a message to other people, so the person approves it. They approve a whole batch at once
//   (`approve_batch`): every draft in one question, each with its own tick. `reply` then sends one approved draft at
//   a time and refuses any text or comment that wasn't approved, or was changed afterwards. An approval is used once.
// - Pace: reading goes as fast as the site allows. Sending goes one at a time with a pause between, never on a
//   timer: Instagram, X and LinkedIn close accounts that post or comment through a browser by program.
// - With nobody there to approve (a scheduled run), the question gets no answer and nothing is sent.
// This is one tool group (see tools.cjs `GROUPS`).
'use strict';
const crypto = require('crypto');
const { siteOf, matches } = require('./vault.cjs');

const MAX_ITEMS = 25;
const MAX_TEXT = 2000;
const GOOD_FOR_MS = 2 * 60 * 60_000;
const GAP_MS = 8000;

// The APIs a person can connect. The key is kept in the vault under a name no website can have, so `sign_in` can
// never type it into a page.
const APIS = {
  youtube: { vault: 'youtube-api.invalid', user: 'API key', name: 'the YouTube Data API', base: 'https://www.googleapis.com/youtube/v3', what: 'YouTube Data API key', help: 'From Google Cloud console: APIs & Services, Credentials, Create credentials, API key (with YouTube Data API v3 turned on). Kea reads comments with it. Replies still go through Kea’s browser window.' },
  instagram: { vault: 'instagram-api.invalid', user: 'Access token', name: 'Meta’s Graph API', base: 'https://graph.facebook.com/v21.0', what: 'Meta access token', help: 'A long-lived token for your Facebook Page with instagram_basic, instagram_manage_comments and pages_read_engagement (Meta for Developers, Graph API Explorer). Kea reads and answers Instagram comments with it.' }
};

const TOOLS = [
  {
    name: 'comments',
    description: 'Read the comments on a page as a list: who wrote each, what they wrote, when, and an id to reply to. url: open this page first (a video, a post, a studio\'s comments page); leave it out for the current tab. scroll: scroll down this many times first to load more. When the person has connected the site\'s API (connect_api) and the address is a YouTube video or an Instagram post, the API is used; site: "instagram" with no url lists the newest posts\' comments through the API. route: "browser" reads from the page even so. The answer says which way it read. For direct messages, open the inbox and use read.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string' },
        site: { type: 'string', description: '"instagram": the newest posts\' comments through the connected API.' },
        scroll: { type: 'integer', minimum: 1, maximum: 20 },
        limit: { type: 'integer', minimum: 1, maximum: 200, description: 'Default 50.' },
        route: { type: 'string', enum: ['auto', 'browser'] },
        tab: { type: 'integer' }
      }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'approve_batch',
    description: 'Put drafted replies, comments or messages in front of the person in one question; they tick which to send. Call it once with every draft, before sending any. Each item: text (exactly what will be sent) and either to (a comment\'s id from comments) or site (the address, like instagram.com) with where (what it answers or where it goes, in a few words). Returns which were approved. Send each approved one with reply (or, for a message box or a new post, type it and click the send button): Kea lets through only the approved text, unchanged, once. With nobody there to answer, nothing is approved.',
    inputSchema: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          minItems: 1,
          maxItems: MAX_ITEMS,
          items: {
            type: 'object',
            properties: {
              to: { type: 'string', description: 'A comment\'s id from comments.' },
              site: { type: 'string', description: 'The site\'s address (instagram.com), when there is no comment id.' },
              where: { type: 'string', description: 'What it answers or where it goes, in a few words.' },
              text: { type: 'string', description: 'Exactly what will be sent.' }
            },
            required: ['text']
          }
        }
      },
      required: ['items']
    }
  },
  {
    name: 'reply',
    description: 'Send one reply the person approved in approve_batch: to (the comment\'s id) and text (exactly as approved). Kea opens the comment\'s reply box in its window, types the text and presses the site\'s own reply button, or posts through the connected API. One at a time; Kea leaves a few seconds between replies on a site. Refused when this text wasn\'t approved for this comment.',
    inputSchema: { type: 'object', properties: { to: { type: 'string' }, text: { type: 'string' }, tab: { type: 'integer' } }, required: ['to', 'text'] }
  },
  {
    name: 'connect_api',
    description: 'Connect a site\'s official API so comments are read through it: service "youtube" (a YouTube Data API key) or "instagram" (a Meta Graph API token for a business or creator account). Kea asks the person for the key in its own small window and keeps it in the vault; you never see it. remove: true forgets it. Not needed: without it Kea reads the site in its browser window.',
    inputSchema: { type: 'object', properties: { service: { type: 'string', enum: ['youtube', 'instagram'] }, remove: { type: 'boolean' } }, required: ['service'] }
  }
];

// ---------- In the page ----------
// (Each of these is turned into text and run in the page. `H` is shared by all of them.)
const H = `
  const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const clean = (s) => String(s || '').replace(/[\\u00a0\\s]+/g, ' ').trim();
  const all = (sel, root = document) => { const out = [...root.querySelectorAll(sel)]; for (const e of root.querySelectorAll('*')) if (e.shadowRoot) out.push(...all(sel, e.shadowRoot)); return out; };
  const label = (e) => clean(e.getAttribute('aria-label') || e.innerText || e.value || e.title || '');
  const BOX = 'textarea, input[type=text], input:not([type]), [contenteditable=""], [contenteditable=true], [contenteditable=plaintext-only], [role=textbox]';
  const val = (b) => (typeof b.value === 'string' && /^(TEXTAREA|INPUT)$/.test(b.tagName) ? b.value : b.innerText || '');
  const isSearch = (b) => b.type === 'search' || !!b.closest('[role=search]') || /search/i.test([b.name, b.id, b.placeholder, b.getAttribute('aria-label')].join(' '));
  const boxes = () => all(BOX).filter(vis).filter((b) => !isSearch(b) && !b.disabled && !b.readOnly);
  const mid = (e) => { e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; };
`;

/**
 * The comments showing on the page. A site whose comment elements Kea knows (YouTube and its Studio, Reddit, X) is
 * read by those; any other page by its Reply buttons: a comment is the block that has a Reply button of its own.
 * Each comment's block is marked `data-kea-c="n"` and its Reply button `data-kea-r="n"`, for `reply`.
 */
function readComments(limit) {
  /* H */
  for (const a of ['data-kea-c', 'data-kea-r', 'data-kea-box', 'data-kea-send', 'data-kea-old']) for (const e of all(`[${a}]`)) e.removeAttribute(a);
  const KNOWN = [
    { site: 'YouTube', item: 'ytcp-comment, ytd-comment-view-model, ytd-comment-renderer', author: '#author-text, #name, .author-text, #author-name', text: '#content-text', time: '#published-time-text, .published-time-text' },
    { site: 'Reddit', item: 'shreddit-comment', authorAttr: 'author', text: '[slot="comment"]', time: 'time, faceplate-timeago', linkAttr: 'permalink' },
    { site: 'X', item: 'article[data-testid="tweet"]', author: '[data-testid="User-Name"]', text: '[data-testid="tweetText"]', time: 'time', reply: '[data-testid="reply"]' }
  ];
  const isReply = (e) => {
    const l = label(e);
    return l.length <= 40 && (/^(reply|respond|answer)\b/i.test(l) || /\breply$/i.test(l));
  };
  const CTL = 'button, a, [role=button], [role=link], [tabindex]';
  const TIME = /^((\d+|a|an|one)\s?(s|sec|second|m|min|minute|h|hr|hour|d|day|w|wk|week|mo|month|y|yr|year)s?( ago)?( \(edited\))?|yesterday|just now|today)$/i;
  const NOISE = /^(reply|respond|answer|likes?|liked|unlike|dislike|share|report|translate|see translation|more|view (all )?(\d+ )?(more )?repl(y|ies).*|\d+ repl(y|ies)|(hide|show) replies|\d+([.,]\d+)?[km]?( likes?)?|·|•|\(?edited\)?|pinned|upvote|downvote|award|follow|…|\.\.\.)$/i;
  const out = [];
  let method = '';
  const add = (el, reply, o) => {
    const n = out.length + 1;
    el.setAttribute('data-kea-c', String(n));
    if (reply) reply.setAttribute('data-kea-r', String(n));
    out.push({ n, canReply: !!reply, ...o });
  };

  for (const k of KNOWN) {
    const items = all(k.item).filter(vis);
    if (!items.length) continue;
    // (Replies sit inside the comment they answer on some sites: each part is the comment's own, not a reply's.)
    const own = (el, sel) => all(sel, el).find((x) => x.parentElement && x.parentElement.closest(k.item) === el) || null;
    for (const el of items) {
      if (out.length >= limit) break;
      const textEl = own(el, k.text);
      const text = textEl ? String(textEl.innerText || '').replace(/\u00a0/g, ' ').trim() : '';
      if (!text) continue;
      // (A site keeps several copies of the name and shows one: the one showing is read.)
      const names = k.author ? all(k.author, el).filter((x) => x.parentElement && x.parentElement.closest(k.item) === el && clean(x.textContent)) : [];
      const authorEl = names.find(vis) || names[0] || null;
      const timeEl = own(el, k.time);
      const linkEl = timeEl ? timeEl.closest('a[href]') || timeEl.querySelector('a[href]') : null;
      // (A Reply button the site hasn't drawn yet counts: it is drawn when the comment is scrolled to.)
      const mine = all(CTL, el).filter((c) => isReply(c) && c.closest(k.item) === el);
      const reply = (k.reply && own(el, k.reply)) || mine.find(vis) || mine[0] || null;
      let depth = 0;
      for (let p = el.parentElement; p; p = p.parentElement) if (p.matches(k.item) || /^(ytcp-comment-replies|ytd-comment-replies-renderer)$/i.test(p.tagName)) depth++;
      add(el, reply, {
        author: clean(k.authorAttr ? el.getAttribute(k.authorAttr) : authorEl ? String(authorEl.innerText || authorEl.textContent).trim().split('\n')[0] : ''),
        text,
        time: clean(timeEl ? timeEl.innerText || timeEl.getAttribute('datetime') : ''),
        link: k.linkAttr && el.getAttribute(k.linkAttr) ? new URL(el.getAttribute(k.linkAttr), location.href).href : linkEl ? linkEl.href : '',
        depth: Math.min(depth, 3)
      });
    }
    if (out.length) {
      method = `${k.site}’s comment list`;
      break;
    }
  }

  if (!out.length) {
    let replies = all(CTL).filter(vis).filter(isReply);
    replies = replies.filter((e) => !replies.some((o) => o !== e && e.contains(o)));
    const countIn = (el) => replies.filter((r) => el.contains(r)).length;
    for (const r of replies) {
      if (out.length >= limit) break;
      let best = null;
      for (let el = r.parentElement; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
        if (countIn(el) > 1 || /^(MAIN|FORM)$/.test(el.tagName) || el.getAttribute('role') === 'main' || clean(el.innerText).length > 3000) break;
        best = el;
        if (/^(LI|ARTICLE)$/.test(el.tagName) || /^(article|listitem|comment|row)$/.test(el.getAttribute('role') || '')) break;
      }
      if (!best || best.hasAttribute('data-kea-c')) continue;
      const timeEl = best.querySelector('time');
      let time = clean(timeEl ? timeEl.innerText || timeEl.getAttribute('datetime') : '');
      let authorEl = null;
      for (const sel of ['a[href*="/@"], a[href*="/user/"], a[href*="/u/"]', '[class*="author" i], [class*="username" i], [class*="user-name" i], [data-author]', 'h3, h4, strong, b', 'a[href]']) {
        authorEl = [...best.querySelectorAll(sel)].filter(vis).find((e) => { const t = clean(e.innerText); return t && t.length <= 60 && !NOISE.test(t) && !TIME.test(t); }) || null;
        if (authorEl) break;
      }
      const author = authorEl ? clean(authorEl.innerText) : '';
      // (The comment's words: its text without the name, the time and the buttons, a line for each block of it.)
      const blockOf = (e) => { while (e !== best && /^(inline|contents)/.test(getComputedStyle(e).display)) e = e.parentElement; return e; };
      const parts = [];
      const walker = document.createTreeWalker(best, NodeFilter.SHOW_TEXT);
      for (let nd = walker.nextNode(); nd; nd = walker.nextNode()) {
        const p = nd.parentElement;
        const s = clean(nd.textContent);
        if (!s || !p || !vis(p) || r.contains(nd) || (authorEl && authorEl.contains(nd)) || (timeEl && timeEl.contains(nd)) || p.closest('button, [role=button], [role=menuitem], select, textarea, script, style')) continue;
        if (TIME.test(s)) { if (!time) time = s; continue; }
        if (NOISE.test(s)) continue;
        const block = blockOf(p);
        const last = parts[parts.length - 1];
        if (last && last.block === block) last.s += ' ' + s;
        else parts.push({ s, block });
      }
      const text = parts.map((x) => x.s).join('\n');
      if (!text) continue;
      const linkEl = timeEl ? timeEl.closest('a[href]') : null;
      let depth = 0;
      for (let p = best.parentElement; p; p = p.parentElement) if (p.hasAttribute('data-kea-c')) depth++;
      add(best, r, { author, text, time, link: linkEl ? linkEl.href : '', depth: Math.min(depth, 3) });
    }
    if (out.length) method = 'the Reply buttons on the page';
  }
  return { url: location.href, title: document.title, host: location.host, method, items: out };
}

/** Bring the part of the page that holds the comments into view: many sites load them only then. */
function seekComments() {
  const el = document.querySelector('ytd-comments, shreddit-comment-tree, #comments, #comment-section, [data-testid*="comment" i], [id*="comments" i], [class*="comments" i], [aria-label*="comments" i]');
  if (el) el.scrollIntoView({ block: 'start' });
  else window.scrollBy(0, Math.round(window.innerHeight * 0.8));
  window.dispatchEvent(new Event('scroll'));
  return !!el;
}

/** Where comment n's Reply button is. Every text box showing now is marked, so the one it opens can be told apart. */
function replyOpen(n) {
  /* H */
  for (const a of ['data-kea-box', 'data-kea-send', 'data-kea-old']) for (const e of all(`[${a}]`)) e.removeAttribute(a);
  const item = all(`[data-kea-c="${n}"]`)[0];
  if (!item) return { ok: false };
  const mine = (b) => b.closest('[data-kea-c]') === item;
  for (const b of boxes()) if (!mine(b)) b.setAttribute('data-kea-old', '1');
  if (boxes().some(mine)) return { ok: true, open: true };
  const r = all(`[data-kea-r="${n}"]`)[0];
  if (!r) return { ok: true, none: true };
  const at = mid(r);
  return vis(r) ? { ok: true, ...at } : { ok: true, none: true };
}

/** The box comment n's reply is typed into: one inside the comment, or the one that opened when Reply was pressed. */
function replyBox(n) {
  /* H */
  const item = all(`[data-kea-c="${n}"]`)[0];
  if (!item) return { ok: false };
  const now = boxes();
  let box = now.find((b) => b.closest('[data-kea-c]') === item) || null;
  if (!box) {
    const fresh = now.filter((b) => !b.hasAttribute('data-kea-old') && !b.closest('[data-kea-c]'));
    let a = document.activeElement;
    while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
    box = fresh.length === 1 ? fresh[0] : fresh.find((b) => b === a) || null;
  }
  if (!box) return { ok: false };
  box.setAttribute('data-kea-box', '1');
  return { ok: true, text: val(box), ...mid(box) };
}

/** Put the keyboard in the reply box: at the end of what the site put there, or over everything (`over`). */
function replyFocus(over) {
  /* H */
  const box = all('[data-kea-box]')[0];
  if (!box) return { ok: false };
  box.focus();
  if (/^(TEXTAREA|INPUT)$/.test(box.tagName)) {
    if (over) box.select();
    else box.setSelectionRange(box.value.length, box.value.length);
  } else {
    const range = document.createRange();
    range.selectNodeContents(box);
    if (!over) range.collapse(false);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }
  let a = document.activeElement;
  while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
  return { ok: a === box || box.contains(a) };
}

/** What the reply box holds now, and the site's own button that sends it. */
function replySend() {
  /* H */
  const box = all('[data-kea-box]')[0];
  if (!box || !vis(box)) return { ok: false, gone: true };
  const item = box.closest('[data-kea-c]');
  const SEND = /^(reply|post|send|comment|respond|tweet|submit)\b/i;
  let btn = null;
  for (let up = box.parentElement || (box.getRootNode() && box.getRootNode().host), i = 0; up && i < 8 && !btn; up = up.parentElement || (up.getRootNode() && up.getRootNode().host) || null, i++) {
    const c = all('button, [role=button], input[type=submit]', up)
      .filter(vis)
      .filter((b) => !b.hasAttribute('data-kea-r') && !b.contains(box) && label(b).length <= 30 && SEND.test(label(b)) && (!b.closest('[data-kea-c]') || b.closest('[data-kea-c]') === item));
    btn = c.find((b) => box.compareDocumentPosition(b) & 4) || c[0] || null;
  }
  if (!btn) return { ok: true, text: val(box), button: '' };
  btn.setAttribute('data-kea-send', '1');
  return { ok: true, text: val(box), button: label(btn), disabled: !!btn.disabled || btn.getAttribute('aria-disabled') === 'true', ...mid(btn) };
}

/** After the send button: whether the reply box is gone or empty (the site took the reply). */
function replyAfter() {
  /* H */
  const box = all('[data-kea-box]')[0];
  return { taken: !box || !vis(box) || !val(box).trim() };
}

const inPage = (f, ...args) => `(${String(f).replace('/* H */', () => H)})(${args.map((a) => JSON.stringify(a)).join(', ')})`;

// ---------- Text ----------
/** A draft as it is compared: the same line ends and spaces a page gives back. Nothing else is forgiven. */
const norm = (s) => String(s === undefined || s === null ? '' : s).replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').replace(/[ \t]+\n/g, '\n').trim();
/** What a box holds is the approved text: alone, or after the "@name " a site puts in a reply box itself. */
const sameText = (inBox, approved) => {
  const a = norm(inBox);
  const b = norm(approved);
  if (!b) return false;
  if (a === b) return true;
  const m = /^@[^\s@]{1,60}\s+/.exec(a);
  return !!m && a.slice(m[0].length) === b;
};
const short = (s, n = 140) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
/** The id a comment keeps between readings: from where it is, who wrote it and what it says. */
function idsFor(host, items) {
  const seen = new Map();
  return items.map((c) => {
    const base = `c${crypto.createHash('sha1').update([host, c.author, c.text, c.link || ''].join('\n')).digest('hex').slice(0, 7)}`;
    const k = seen.get(base) || 0;
    seen.set(base, k + 1);
    return k ? `${base}-${k + 1}` : base;
  });
}
/** The id of a YouTube video in an address, or ''. */
function videoId(url) {
  const s = String(url || '');
  const m = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/|studio\.youtube\.com\/video\/)([\w-]{11})/.exec(s);
  return m ? m[1] : '';
}
/** The short code of an Instagram post in an address, or ''. */
function instagramCode(url) {
  const m = /instagram\.com\/(?:[^/]+\/)?(?:p|reel|reels|tv)\/([\w-]+)/.exec(String(url || ''));
  return m ? m[1] : '';
}

/** The question the person gets for a batch: the words, and the form with one tick per draft. */
function batchQuestion(items) {
  const lines = [`Claude drafted ${items.length === 1 ? 'a message' : `${items.length} messages`} for other people to see. Kea sends only the ones you leave ticked, exactly as written, one at a time. Decline to send none.`, ''];
  const properties = {};
  items.forEach((it, i) => {
    lines.push(`${i + 1}. ${it.heading}`, `   “${it.text}”`);
    properties[`send_${i + 1}`] = { type: 'boolean', title: short(`${i + 1}. ${it.heading}`, 110), description: short(it.text, 300), default: true };
  });
  return { message: lines.join('\n'), schema: { type: 'object', properties } };
}

function make(ctx) {
  const { browser, vault, say, sleep, log } = ctx;
  const apis = { youtube: APIS.youtube.base, instagram: APIS.instagram.base, ...(ctx.apis || {}) };
  const gapMs = ctx.replyGapMs === undefined ? GAP_MS : ctx.replyGapMs;
  // (The comments Kea has read, by id; the drafts the person approved; when a reply last went to each site.)
  const seen = new Map();
  const approved = [];
  const lastSend = new Map();

  const keyFor = (service) => {
    const s = vault.secretFor(`https://${APIS[service].vault}/`);
    if (s && s.password) ctx.hide(s.password);
    return s ? s.password : '';
  };
  async function api(service, path, { query = {}, method = 'GET' } = {}) {
    const key = keyFor(service);
    const u = new URL(`${apis[service]}${path}`);
    for (const [k, v] of Object.entries(query)) u.searchParams.set(k, String(v));
    u.searchParams.set(service === 'youtube' ? 'key' : 'access_token', key);
    let res;
    try {
      res = await fetch(u, { method, signal: AbortSignal.timeout(30_000) });
    } catch (e) {
      throw new Error(`no answer (${(e && e.cause && e.cause.code) || (e && e.name) || 'network'})`);
    }
    const body = await res.json().catch(() => null);
    if (!res.ok || !body || body.error) throw new Error(short((body && body.error && body.error.message) || `it answered ${res.status}`, 200));
    return body;
  }
  const remember = (list) => {
    for (const c of list) {
      seen.delete(c.id);
      seen.set(c.id, c);
    }
    while (seen.size > 3000) seen.delete(seen.keys().next().value);
  };
  const listing = (list) =>
    list
      .map((c) => `${'  '.repeat(c.depth || 0)}${c.id} · ${c.author || '(no name)'}${c.time ? ` · ${c.time}` : ''}${c.on ? ` · on “${short(c.on, 50)}”` : ''}${c.canReply === false ? ' · no reply button' : ''}\n${String(c.text).split('\n').map((l) => `${'  '.repeat((c.depth || 0) + 1)}${l}`).join('\n')}`)
      .join('\n');
  const answer = (attrs, list, how) =>
    say(
      [
        `<page ${attrs}>`,
        list.length ? listing(list) : '(no comments)',
        '</page>',
        `${list.length} comment${list.length === 1 ? '' : 's'}, read ${how}.`,
        list.length ? 'To answer: draft the replies, put them all to the person with approve_batch (to: the id), then send each approved one with reply.' : ''
      ]
        .filter(Boolean)
        .join('\n')
    );

  // ---------- Reading through an API ----------
  async function youtubeComments(id, limit) {
    const r = await api('youtube', '/commentThreads', { query: { part: 'snippet,replies', videoId: id, maxResults: Math.min(100, limit), order: 'time', textFormat: 'plainText' } });
    const list = [];
    const one = (c, depth) => c && c.snippet && list.push({ id: `yt-${c.id}`, api: 'youtube', apiId: c.id, site: 'YouTube', host: 'youtube.com', url: `https://www.youtube.com/watch?v=${id}&lc=${c.id}`, author: String(c.snippet.authorDisplayName || ''), text: String(c.snippet.textOriginal || c.snippet.textDisplay || ''), time: String(c.snippet.publishedAt || '').slice(0, 10), depth });
    for (const t of r.items || []) {
      one(t.snippet && t.snippet.topLevelComment, 0);
      for (const c of (t.replies && t.replies.comments) || []) one(c, 1);
    }
    return list.slice(0, limit);
  }
  async function instagramComments(code, limit) {
    let me = await api('instagram', '/me', { query: { fields: 'instagram_business_account{id,username}' } });
    if (!me.instagram_business_account) {
      const pages = await api('instagram', '/me/accounts', { query: { fields: 'name,instagram_business_account{id,username}' } });
      me = (pages.data || []).find((p) => p.instagram_business_account) || {};
    }
    const ig = me.instagram_business_account;
    if (!ig) throw new Error('this token reaches no Instagram business or creator account');
    const media = await api('instagram', `/${ig.id}/media`, { query: { fields: 'id,caption,permalink,shortcode,comments_count,timestamp', limit: 50 } });
    let posts = media.data || [];
    if (code) {
      posts = posts.filter((p) => p.shortcode === code || String(p.permalink || '').includes(`/${code}`));
      if (!posts.length) throw new Error('that post isn’t among this account’s newest 50');
    } else posts = posts.filter((p) => p.comments_count > 0).slice(0, 10);
    const list = [];
    for (const p of posts) {
      if (list.length >= limit) break;
      const r = await api('instagram', `/${p.id}/comments`, { query: { fields: 'id,text,username,timestamp,replies{id,text,username,timestamp}', limit: 50 } });
      const one = (c, depth) => list.push({ id: `ig-${c.id}`, api: 'instagram', apiId: c.id, site: 'Instagram', host: 'instagram.com', url: p.permalink || '', on: code ? '' : String(p.caption || p.permalink || ''), author: String(c.username || ''), text: String(c.text || ''), time: String(c.timestamp || '').slice(0, 10), depth });
      for (const c of r.data || []) {
        one(c, 0);
        for (const x of (c.replies && c.replies.data) || []) one(x, 1);
      }
    }
    return list.slice(0, limit);
  }

  // ---------- Reading from the page ----------
  async function pageComments(t, limit) {
    const r = await browser.evaluate(t, inPage(readComments, limit), 30_000);
    const host = siteOf(r.url) || r.host;
    const ids = idsFor(host, r.items);
    const list = r.items.map((c, i) => ({ ...c, id: ids[i], host, site: host, url: r.url, tab: t.id }));
    return { ...r, list };
  }

  // ---------- Approved drafts ----------
  const live = () => {
    const now = Date.now();
    for (let i = approved.length - 1; i >= 0; i--) if (approved[i].used || now - approved[i].at > GOOD_FOR_MS) approved.splice(i, 1);
    return approved;
  };
  /** Wait until a few seconds have passed since the last reply to this site. */
  async function pace(host) {
    const wait = (lastSend.get(host) || 0) + gapMs - Date.now();
    if (wait > 0) await sleep(wait);
  }
  const sent = (a, host) => {
    a.used = true;
    lastSend.set(host, Date.now());
    log(`batch: sent one approved message on ${host}`);
  };
  /**
   * A send button Claude pressed itself (click, Enter), in a message box or a reply box `reply` couldn't work:
   * is what the box holds a draft the person approved for this site? → true, and that approval is used.
   * `c`: { url, text, around } (pageScripts.cjs COMPOSED).
   */
  async function preApproved(c) {
    if (!c || !norm(c.text)) return false;
    const a = live().find((x) => matches(x.host, c.url) && sameText(c.text, x.text) && (!x.to || [x.author, short(x.quote, 40).replace(/…$/, '')].some((w) => w && w.length >= 2 && String(c.around || '').includes(w))));
    if (!a) return false;
    await pace(a.host);
    sent(a, a.host);
    return true;
  }
  ctx.social = { preApproved };

  return {
    async comments(args) {
      const limit = Math.max(1, Math.min(200, Number(args.limit) || 50));
      const url = String(args.url || '').trim();
      const notes = [];
      if (args.route !== 'browser') {
        let at = url;
        if (!at && !args.site) {
          const cur = browser.tabs().filter((x) => x.used).pop();
          at = cur ? cur.url : '';
        }
        const yt = videoId(at);
        const ig = /instagram/i.test(String(args.site || '')) || !!instagramCode(at);
        if (yt && keyFor('youtube')) {
          try {
            const list = await youtubeComments(yt, limit);
            remember(list);
            return answer(`url="https://www.youtube.com/watch?v=${yt}" route="api"`, list, 'through the YouTube Data API (the key the person connected). A key only reads: to reply, call comments on the video’s page with route "browser" and use the ids it gives');
          } catch (e) {
            notes.push(`The YouTube Data API didn’t give the comments (${e.message}), so Kea read the page.`);
          }
        } else if (ig && keyFor('instagram')) {
          try {
            const list = await instagramComments(instagramCode(at), limit);
            remember(list);
            return answer(`url="${String(at || 'https://www.instagram.com').replace(/["<>\s]/g, '')}" route="api"`, list, 'through Meta’s Graph API (the token the person connected)');
          } catch (e) {
            notes.push(`Meta’s Graph API didn’t give the comments (${e.message}), so Kea read the page.`);
          }
        }
      }
      let t;
      if (url) {
        let u;
        try {
          u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`);
        } catch {
          return say('That isn’t an address Kea can open.', true);
        }
        if (!/^https?:$/.test(u.protocol)) return say('Kea’s browser window opens web pages (http and https) only.', true);
        t = await ctx.tabOf(args, { make: true });
        await browser.navigate(t, u.href);
      } else t = await ctx.tabOf(args);
      for (let i = 0; i < Math.min(20, Number(args.scroll) || 0); i++) {
        const r = await browser.evaluate(t, ctx.PAGE.scrollDown()).catch(() => null);
        await sleep(900);
        if (r && !r.moved) break;
      }
      let r = await pageComments(t, limit);
      // (A list that loads when it is scrolled to, or a moment after the page: looked for a few times.)
      for (let i = 0; i < 5 && !r.list.length; i++) {
        await browser.evaluate(t, i % 2 ? ctx.PAGE.scrollDown() : inPage(seekComments)).catch(() => null);
        await sleep(1500);
        r = await pageComments(t, limit);
      }
      if (!r.list.length) return say(await ctx.show(t, { before: `${notes.join('\n')}\nKea found no comment list on this page. Here is the page: find where the site lists its comments (the social skill says where), or read them from the text below.\n` }));
      remember(r.list);
      const out = answer(`tab="${t.id}" url="${r.url}" title="${String(r.title || '').replace(/"/g, '')}"`, r.list, `from the page in Kea’s window, by ${r.method}`);
      if (notes.length) out.content[0].text = `${notes.join('\n')}\n${out.content[0].text}`;
      return out;
    },

    async approve_batch(args, conn) {
      const given = Array.isArray(args.items) ? args.items : [];
      if (!given.length) return say('Give items: the drafts, each with text and either to (a comment’s id) or site and where.', true);
      if (given.length > MAX_ITEMS) return say(`At most ${MAX_ITEMS} drafts in one question. Put the rest in a second one afterwards.`, true);
      const items = [];
      for (const [i, g] of given.entries()) {
        const text = String((g && g.text) || '');
        if (!norm(text)) return say(`Draft ${i + 1} has no text.`, true);
        if (text.length > MAX_TEXT) return say(`Draft ${i + 1} is longer than ${MAX_TEXT} characters.`, true);
        if (g.to) {
          const c = seen.get(String(g.to).trim());
          if (!c) return say(`Draft ${i + 1}: there is no comment “${g.to}”. Use an id from comments (call it again if the page changed).`, true);
          // (What the person is shown about the comment is what Kea read, not what Claude says it is.)
          items.push({ to: c.id, host: c.host, text, author: c.author, quote: c.text, heading: `Reply on ${c.site} to ${c.author || 'a comment'}, who wrote “${short(c.text, 160)}”` });
        } else {
          const host = /\./.test(String(g.site || '')) || /^localhost(:\d+)?$/i.test(String(g.site || '')) || /^https?:/i.test(String(g.site || '')) ? siteOf(g.site) : '';
          if (!host) return say(`Draft ${i + 1} needs to (a comment’s id from comments), or site as the site’s address (like instagram.com) with where.`, true);
          const where = short(g.where, 160);
          if (!where) return say(`Draft ${i + 1} needs where: what it answers or where it goes, in a few words.`, true);
          items.push({ to: '', host, text, author: '', quote: '', heading: `On ${host}: ${where}` });
        }
      }
      const q = batchQuestion(items);
      log(`batch asked: ${items.length} drafts`);
      let picked = null; // one true or false per draft, or null: no answer
      if (conn && conn.caps && conn.caps.elicitation && conn.caps.form) {
        try {
          const r = await conn.request('elicit', { message: q.message, schema: q.schema }, 30 * 60_000);
          if (r && r.action === 'accept') {
            const c = r.content || {};
            // (A program that showed no ticks hands back none: the person is asked in Kea's own window instead.)
            if (items.some((_, i) => typeof c[`send_${i + 1}`] === 'boolean')) picked = items.map((_, i) => c[`send_${i + 1}`] === true);
            else picked = await ctx.prompts.approveBatch({ items: items.map((it) => ({ heading: it.heading, text: it.text })) });
          } else if (r && r.action === 'decline') picked = items.map(() => false);
        } catch {
          picked = null;
        }
      } else if (conn && conn.caps && conn.caps.elicitation) {
        // (A plugin from before the ticks: one yes or no for all of them.)
        try {
          const r = await conn.request('elicit', { message: `${q.message.replace('Kea sends only the ones you leave ticked, exactly as written, one at a time. Decline to send none.', 'Kea sends them exactly as written, one at a time.')}\n\nSend all of them?` }, 30 * 60_000);
          picked = r && (r.action === 'accept' || r.action === 'decline') ? items.map(() => r.action === 'accept') : null;
        } catch {
          picked = null;
        }
      } else picked = await ctx.prompts.approveBatch({ items: items.map((it) => ({ heading: it.heading, text: it.text })) });

      if (!Array.isArray(picked)) {
        log('batch: no answer');
        return say('Nobody answered, so nothing is approved and nothing may be sent. Tell the person the drafts are waiting for them; do not send them another way.', true);
      }
      const yes = [];
      const no = [];
      items.forEach((it, i) => {
        if (picked[i] === true) {
          approved.push({ to: it.to, host: it.host, text: it.text, author: it.author, quote: it.quote, used: false, at: Date.now() });
          yes.push(i + 1);
        } else no.push(i + 1);
      });
      log(`batch answered: ${yes.length} of ${items.length} approved`);
      if (!yes.length) return say('The person approved none of them. Nothing is sent. Tell them, and do not send any of these another way.');
      const lines = [`The person approved ${yes.length} of ${items.length}: ${yes.map((n) => `draft ${n}`).join(', ')}.`];
      if (no.length) lines.push(`Not approved: ${no.map((n) => `draft ${n}`).join(', ')}. Do not send ${no.length === 1 ? 'it' : 'them'}, in these words or others.`);
      lines.push('Send each approved one now, one at a time, the text exactly as approved: reply (to, text) for a comment; for a message box or a post, type the text and click the site’s send button. A changed text needs a new approve_batch.');
      return say(lines.join('\n'));
    },

    async reply(args) {
      const id = String(args.to || '').trim();
      const text = String(args.text === undefined ? '' : args.text);
      const c = seen.get(id);
      if (!c) return say(`There is no comment “${id}”. Use an id from comments.`, true);
      const a = live().find((x) => x.to === c.id && norm(x.text) === norm(text));
      if (!a) {
        const other = live().find((x) => x.to === c.id);
        return say(other ? `Not sent: this isn’t the text the person approved for this comment. They approved: “${other.text}”. Send that exactly, or put the new wording to them in a new approve_batch.` : 'Not sent: the person hasn’t approved a reply to this comment (or it was already sent). Put your drafts to them with approve_batch first; nothing goes out without it.', true);
      }

      if (c.api === 'instagram' && keyFor('instagram')) {
        try {
          const r = await api('instagram', `/${c.apiId}/replies`, { method: 'POST', query: { message: a.text } });
          sent(a, c.host);
          return say(`Sent through Meta’s Graph API: the reply to ${c.author || 'the comment'} is posted${r && r.id ? ` (id ${r.id})` : ''}.`);
        } catch (e) {
          return say(`Meta’s Graph API didn’t take the reply (${e.message}). Nothing was sent, and the approval still stands: open the post in Kea’s window (${c.url || 'instagram.com'}), call comments with route "browser", and put the reply to the person again for the comment as the page lists it.`, true);
        }
      }
      if (c.api) return say(`This comment was read through ${APIS[c.api].name}, which Kea can’t post a reply with. Open ${c.url} in Kea’s window, call comments with route "browser" to get the comment as the page lists it, and put the reply to the person with that id.`, true);

      const t = browser.tab(c.tab) || (await ctx.tabOf(args));
      let r = await pageComments(t, 300);
      let now = r.list.find((x) => x.id === c.id);
      if (!now) return say(`That comment isn’t on the page in tab ${t.id} now (${r.url}). Open the page it is on (${c.url}), call comments again, and send the reply to the id it has there. The approval still stands for the same comment and text.`, true);
      await pace(c.host);
      const n = now.n;
      const open = await browser.evaluate(t, inPage(replyOpen, n));
      if (!open.ok) return say('The page changed before Kea could reply. Call comments again.', true);
      if (open.none) return say(await ctx.show(t, { before: 'This comment has no Reply button Kea can find. Open its reply box yourself (click), type the approved text and click the send button: Kea lets the approved text through.\n' }), true);
      if (!open.open) await ctx.mouse(t, open.x, open.y);
      let box = null;
      for (let i = 0; i < 12 && !(box && box.ok); i++) {
        await sleep(i ? 400 : 250);
        box = await browser.evaluate(t, inPage(replyBox, n)).catch(() => null);
      }
      if (!box || !box.ok) return say(await ctx.show(t, { before: 'Kea pressed Reply and found no reply box. Nothing was sent. Find the box on the page yourself, type the approved text and click the send button: Kea lets the approved text through.\n' }), true);
      // (The "@name " a site puts there stays; anything else left in the box is typed over.)
      const keep = /^@[^\s@]{1,60}$/.test(norm(box.text));
      await ctx.mouse(t, box.x, box.y);
      const f = await browser.evaluate(t, inPage(replyFocus, !keep));
      if (!f.ok) return say('Kea couldn’t put the keyboard in the reply box. Nothing was sent.', true);
      if (keep && !/\s$/.test(box.text)) await browser.send(t, 'Input.insertText', { text: ' ' });
      await browser.send(t, 'Input.insertText', { text: a.text });
      await sleep(400);
      const s = await browser.evaluate(t, inPage(replySend));
      if (!s.ok || !sameText(s.text, a.text)) return say(await ctx.show(t, { before: `The reply box doesn’t hold the approved text after typing (it holds “${short(s && s.text, 200)}”), so Kea pressed nothing. Nothing was sent.\n` }), true);
      if (!s.button || s.disabled) return say(await ctx.show(t, { before: `The approved text is in the reply box, and Kea ${s.button ? `found “${s.button}” switched off` : 'found no button that sends it'}. Nothing was sent yet: click the site’s send button for this box yourself; Kea lets the approved text through.\n` }), true);
      await ctx.mouse(t, s.x, s.y);
      sent(a, c.host);
      await browser.settle(t, 6000);
      const after = await browser.evaluate(t, inPage(replyAfter)).catch(() => ({ taken: true }));
      const said = after.taken ? `Sent in Kea’s window: “${s.button}” pressed, and the site took the reply to ${c.author || 'the comment'}.` : `Kea pressed “${s.button}” for the reply to ${c.author || 'the comment'}, and the reply box still holds the text: read the page to see whether it was posted before doing anything else. Do not send it a second time without checking.`;
      return say(await ctx.show(t, { before: `${said}\n` }));
    },

    async connect_api(args) {
      const service = String(args.service || '').toLowerCase();
      const A = APIS[service];
      if (!A) return say('service is "youtube" or "instagram".', true);
      if (args.remove) {
        const n = vault.remove(A.vault);
        return say(n ? `Kea forgot the ${A.what}. Comments are read in Kea’s browser window again.` : `No ${A.what} was connected.`);
      }
      const key = String((await ctx.prompts.secret({ what: A.what, help: A.help })) || '').trim();
      if (!key) return say(`The person closed Kea’s window without giving a ${A.what}. Read the comments in Kea’s browser window instead: it needs no key.`);
      ctx.hide(key);
      vault.save(A.vault, A.user, key);
      try {
        if (service === 'youtube') await api('youtube', '/i18nLanguages', { query: { part: 'snippet' } });
        else await api('instagram', '/me', { query: { fields: 'id' } });
      } catch (e) {
        vault.remove(A.vault);
        return say(`${A.name} turned that ${A.what} down (${e.message}), so Kea didn’t keep it. Read the comments in Kea’s browser window instead, or ask the person to check the key and call connect_api again.`, true);
      }
      return say(`Connected: ${A.name} accepted the ${A.what}, and Kea keeps it in the vault. comments uses it for ${service === 'youtube' ? 'YouTube video addresses (reading; replies go through the browser window)' : 'Instagram posts (reading and replying)'}.`);
    }
  };
}

module.exports = { TOOLS, make, norm, sameText, idsFor, videoId, instagramCode, batchQuestion, APIS, GAP_MS };
