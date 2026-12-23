// Pipelines (web blocks): RSS 2.0, RSS 1.0 (RDF) and Atom feeds as items, with the extra fields the idea sources use:
// Google Trends' approximate traffic and news items, YouTube's media:group, Reddit's Atom entries. Pure (html.cjs's
// parser in XML mode), so tests read fixture feeds directly.
const { parse, textOf, decode } = require('../connect/html.cjs');

const isEl = (x) => !!x && x.tag !== undefined;
const local = (tag) => String(tag || '').toLowerCase();
const kids = (el, name) => (el.children || []).filter((c) => isEl(c) && local(c.tag) === name);
const kid = (el, name) => kids(el, name)[0] || null;
const txt = (el) => (el ? textOf(el).replace(/\s+/g, ' ').trim() : '');
function* walk(n) {
  for (const c of n.children || []) {
    if (!isEl(c)) continue;
    yield c;
    yield* walk(c);
  }
}
const first = (root, name) => {
  for (const el of walk(root)) if (local(el.tag) === name) return el;
  return null;
};
/** Text with any HTML in it (a description) as plain text. */
const plain = (s) =>
  decode(
    String(s || '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li)>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
const iso = (s) => {
  const d = new Date(String(s || '').trim());
  return Number.isNaN(d.getTime()) ? String(s || '').trim() : d.toISOString();
};
const abs = (u, base) => {
  if (!String(u || '').trim()) return '';
  try {
    const x = new URL(String(u || '').trim(), base || undefined);
    return /^https?:$/.test(x.protocol) ? x.href : '';
  } catch {
    return '';
  }
};

class FeedError extends Error {}

/**
 * Read a feed. Returns { title, link, kind: 'rss' | 'atom' | 'rdf', items: [{ title, url, summary, published, author,
 * image?, categories?, …extras }] }. Throws FeedError (plain words) when the text isn't a feed.
 */
function parseFeed(text, url = '') {
  const src = String(text || '').replace(/^﻿/, '');
  if (!/<(rss|feed|rdf:rdf)[\s>]/i.test(src.slice(0, 5000))) throw new FeedError(/<html[\s>]/i.test(src.slice(0, 3000)) ? 'That address is a web page, not a feed. Look on the page for its RSS or Atom link, or use the “Fetch page” step instead.' : 'That address didn’t send an RSS or Atom feed.');
  const root = parse(src, { xml: true });
  const atom = first(root, 'feed');
  if (atom) {
    const link = (el) => {
      const ls = kids(el, 'link');
      const alt = ls.find((l) => !l.attrs.rel || l.attrs.rel === 'alternate') || ls[0];
      return alt ? abs(alt.attrs.href, url) : '';
    };
    return {
      kind: 'atom',
      title: txt(kid(atom, 'title')),
      link: link(atom),
      items: kids(atom, 'entry').map((e) => {
        const group = kid(e, 'media:group');
        const thumb = (group && kid(group, 'media:thumbnail')) || kid(e, 'media:thumbnail');
        const views = group && kid(group, 'media:community') && kid(kid(group, 'media:community'), 'media:statistics');
        const content = kid(e, 'content');
        const summary = kid(e, 'summary') || (group && kid(group, 'media:description'));
        return clean({
          title: plain(txt(kid(e, 'title'))),
          url: link(e),
          summary: plain(summary ? textOf(summary) : content ? textOf(content) : '').slice(0, 2000),
          published: iso(txt(kid(e, 'published')) || txt(kid(e, 'updated'))),
          author: txt(kid(kid(e, 'author') || { children: [] }, 'name')),
          image: thumb ? abs(thumb.attrs.url, url) : '',
          categories: kids(e, 'category').map((c) => c.attrs.term || c.attrs.label).filter(Boolean),
          views: views && views.attrs.views ? Number(views.attrs.views) : undefined,
          id: txt(kid(e, 'id'))
        });
      })
    };
  }
  const channel = first(root, 'channel');
  const rdf = !!first(root, 'rdf:rdf');
  const entries = [];
  for (const el of walk(root)) if (local(el.tag) === 'item') entries.push(el);
  if (!channel && !entries.length) throw new FeedError('That address didn’t send an RSS or Atom feed.');
  return {
    kind: rdf ? 'rdf' : 'rss',
    title: channel ? txt(kid(channel, 'title')) : '',
    link: channel ? abs(txt(kid(channel, 'link')), url) : '',
    items: entries.map((it) => {
      const enc = kid(it, 'enclosure');
      const thumb = kid(it, 'media:thumbnail') || kid(it, 'media:content');
      const guid = kid(it, 'guid');
      const link = abs(txt(kid(it, 'link')), url) || (guid && guid.attrs.ispermalink !== 'false' && guid.attrs.isPermaLink !== 'false' ? abs(txt(guid), url) : '') || (it.attrs['rdf:about'] ? abs(it.attrs['rdf:about'], url) : '');
      // Google Trends' daily feed: ht:approx_traffic, ht:picture and the news items about each search.
      const traffic = txt(kid(it, 'ht:approx_traffic'));
      const news = kids(it, 'ht:news_item').map((n) => clean({ title: plain(txt(kid(n, 'ht:news_item_title'))), url: abs(txt(kid(n, 'ht:news_item_url')), url), source: txt(kid(n, 'ht:news_item_source')) }));
      const desc = kid(it, 'content:encoded') || kid(it, 'description');
      return clean({
        title: plain(txt(kid(it, 'title'))),
        url: link,
        summary: plain(desc ? textOf(desc) : '').slice(0, 2000),
        published: iso(txt(kid(it, 'pubdate')) || txt(kid(it, 'dc:date')) || txt(kid(it, 'pubDate'))),
        author: txt(kid(it, 'dc:creator')) || txt(kid(it, 'author')),
        image: (thumb && abs(thumb.attrs.url, url)) || (enc && /^image\//.test(enc.attrs.type || '') ? abs(enc.attrs.url, url) : '') || abs(txt(kid(it, 'ht:picture')), url),
        categories: kids(it, 'category').map(txt).filter(Boolean),
        traffic: traffic || undefined,
        news: news.length ? news : undefined,
        comments: abs(txt(kid(it, 'comments')), url) || undefined,
        id: guid ? txt(guid) : ''
      });
    })
  };
}
/** Leave out empty fields, so items stay small. */
function clean(o) {
  for (const k of Object.keys(o)) if (o[k] === undefined || o[k] === '' || (Array.isArray(o[k]) && !o[k].length)) delete o[k];
  return o;
}

module.exports = { parseFeed, FeedError, plain };
