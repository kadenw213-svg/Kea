// Pipelines (Kea 0.139): a page's main content as clean Markdown-like text, for the AI and for "Read a web page", with
// no dependencies (it works on html.cjs's tree). Research: research/web-scraping-2026-12-05.md, recommendation 3.
// - Dropped: scripts, styles, pictures, form controls, hidden elements (hidden, display:none, and in the Web agent's
//   window what the page itself doesn't show), menus (nav), footers, page headers made of links, link-heavy sidebars,
//   cookie and consent banners (named so and saying so), ads, share/newsletter/related blocks and filters.
// - Kept: headings (#), paragraphs, lists (- / 1.), tables (| a | b |), code (```), quotes (>), and links as
//   [text](address) when asked for (the Web agent gets its links listed separately, so its text has none).
// - Never worse than before: when what's left is too little (under 300 characters while the page has more, or under 12%
//   of the page's visible text), the page's whole text is used instead, as before. A sidebar or block holding a price
//   isn't dropped, and the page's <main> is used alone only when it holds the page's prices too.
// It also says whether a page fetched without running its scripts needs them (an empty app shell, "enable JavaScript",
// a bot check, little text), for the plain-download-first ladder in web.cjs.
'use strict';
const H = require('./html.cjs');

const isEl = (x) => !!x && x.tag !== undefined;
const squeeze = (s) => String(s || '').replace(/\s+/g, ' ').trim();

// Never content.
const DROP = new Set(['script', 'style', 'noscript', 'template', 'svg', 'math', 'iframe', 'frame', 'frameset', 'head', 'object', 'embed', 'canvas', 'video', 'audio', 'picture', 'img', 'source', 'track', 'map', 'area', 'button', 'input', 'select', 'textarea', 'option', 'optgroup', 'datalist', 'meta', 'link', 'base', 'title', 'dialog', 'progress', 'meter']);
const INLINE = new Set(['a', 'span', 'b', 'strong', 'i', 'em', 'u', 'small', 'sub', 'sup', 'code', 'tt', 'abbr', 'acronym', 'cite', 'q', 'time', 'mark', 'label', 's', 'strike', 'del', 'ins', 'bdi', 'bdo', 'data', 'var', 'kbd', 'samp', 'font', 'big', 'wbr', 'br', 'output', 'nobr', 'dfn', 'ruby', 'rt', 'rp']);
const BLOCKISH = new Set(['p', 'div', 'section', 'article', 'main', 'header', 'footer', 'aside', 'nav', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'table', 'tr', 'td', 'th', 'thead', 'tbody', 'tfoot', 'pre', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'figure', 'figcaption', 'form', 'fieldset', 'details', 'summary', 'address', 'hr', 'center', 'menu']);
// Cookie and consent banners: named so, and saying so (a recipe's "cookie" class alone isn't one).
const CONSENT_NAME = /consent|onetrust|cookie-?(banner|notice|bar|law|consent|wall|policy|popup|modal)?|cc-window|gdpr|\bcmp\b|didomi|qc-cmp|truste|usercentrics|cookiebot|sp_message/i;
const CONSENT_SAYS = /(we|this (web)?site|our partners?|and our \d+ partners) (and our partners )?(use|uses|store|stores) cookies|cookie (policy|settings|preferences|notice)|accept (all )?cookies|your (privacy|consent) (choices|preferences)|manage (cookies|consent|preferences)/i;
// Ads and blocks that aren't the page's content (a whole word in the id or class: "ad", not "head" or "load").
const ADS = /(^|[\s_-])(ad|ads|adv|advert|adverts|advertisement|adslot|ad-slot|adunit|adbox|dfp|gpt|sponsor|sponsored|outbrain|taboola|promoted)([\s_-]|$)/i;
const NOISE = /(^|[\s_-])(share|sharing|social|newsletter|subscribe|signup|related|recommended|recommendations|more-stories|also-like|trending|popular|promo|sidebar|filters?|facets?)([\s_-]|$)/i;
// Menus and page headers and footers by name: dropped only when they're mostly links (a restaurant's "menu" isn't).
const NAVISH = /(^|[\s_-])(nav|navbar|navigation|menu|menubar|topbar|toolbar|masthead|site-?header|site-?footer|header|footer|breadcrumbs?|skip-?link|pagination)([\s_-]|$)/i;
const PRICE = /(?:[$€£¥₹]\s?\d[\d,.]*|\d[\d,.]*\s?(?:USD|EUR|GBP|CAD|AUD|kr|zł|€))/;
const HIDDEN_STYLE = /(^|;)\s*(display\s*:\s*none|visibility\s*:\s*hidden)\s*(!important)?\s*(;|$)/i;

const nameOf = (el) => `${el.attrs.id || ''} ${el.attrs.class || ''}`;
const role = (el) => String(el.attrs.role || '').toLowerCase();

/** Hidden in the HTML itself (or marked hidden by the agent's window, data-kea-h). */
function hiddenEl(el) {
  const a = el.attrs;
  if (a.hidden !== undefined || a['data-kea-h'] !== undefined || a['data-kea-hidden'] !== undefined) return true;
  if (a.style && HIDDEN_STYLE.test(a.style)) return true;
  if (el.tag === 'input' && String(a.type).toLowerCase() === 'hidden') return true;
  return false;
}

/** Text length and link-text length of every element still in, bottom up. */
function measure(root, skip) {
  const st = new Map();
  const go = (n) => {
    let len = 0;
    let link = 0;
    let price = false;
    let h1 = false;
    for (const c of n.children || []) {
      if (!isEl(c)) {
        if (c.raw && c.parent && DROP.has(c.parent.tag)) continue;
        const t = c.text.replace(/\s+/g, ' ');
        len += t.trim().length;
        if (!price && PRICE.test(t)) price = true;
        continue;
      }
      if (skip.has(c)) continue;
      const s = go(c);
      len += s.len;
      link += c.tag === 'a' ? s.len : s.link;
      price = price || s.price;
      h1 = h1 || s.h1 || c.tag === 'h1';
    }
    const s = { len, link, price, h1 };
    st.set(n, s);
    return s;
  };
  go(root);
  return st;
}

/** Elements that aren't content, added to `skip` (nothing in the tree is changed). */
function prune(body) {
  const skip = new Set();
  // 1. Never content, and hidden.
  const pass1 = (n) => {
    for (const c of n.children || []) {
      if (!isEl(c)) continue;
      if (DROP.has(c.tag) || hiddenEl(c)) {
        skip.add(c);
        continue;
      }
      pass1(c);
    }
  };
  pass1(body);
  const st = measure(body, skip);
  const total = Math.max(1, st.get(body)?.len || 0);
  const linky = (s, d) => s.len > 0 && s.link / s.len > d;
  // 2. Boilerplate, top down (an element dropped takes its insides with it).
  const pass2 = (n, inContent) => {
    for (const c of n.children || []) {
      if (!isEl(c) || skip.has(c)) continue;
      const s = st.get(c) || { len: 0, link: 0, price: false, h1: false };
      const r = role(c);
      const name = nameOf(c);
      const big = s.len > total * 0.5; // (never a block holding most of the page: "has-sidebar" on the content's wrapper)
      let drop = false;
      if (c.tag === 'form' && s.len < 300) drop = !s.price;
      else if (c.tag === 'nav' || r === 'navigation' || r === 'search' || r === 'menu' || r === 'menubar') drop = !big || linky(s, 0.5);
      else if (c.tag === 'footer' || r === 'contentinfo') drop = !big || linky(s, 0.5);
      else if ((c.tag === 'header' || r === 'banner') && !inContent) drop = !big && (!s.h1 || linky(s, 0.5));
      else if (c.tag === 'aside' || r === 'complementary') drop = !big && (ADS.test(name) || NOISE.test(name) ? !s.price || linky(s, 0.6) : linky(s, 0.35) && !s.price);
      const contentTag = c.tag === 'main' || c.tag === 'article' || c.tag === 'body' || r === 'main';
      const text = () => H.textOf(c).slice(0, 4000);
      // (A cookie banner goes even when it's most of what the page shows: a consent wall then reads as nothing left.)
      if (!drop && !s.h1 && !contentTag && CONSENT_NAME.test(name) && CONSENT_SAYS.test(text())) drop = true;
      else if (!drop && !big && !s.h1 && !contentTag) {
        if (r === 'dialog' || r === 'alertdialog' || c.attrs['aria-modal'] === 'true') drop = CONSENT_SAYS.test(text());
        else if (ADS.test(name)) drop = s.len < 600 || linky(s, 0.5);
        else if (NOISE.test(name)) drop = !s.price || linky(s, 0.6);
        else if (NAVISH.test(name)) drop = linky(s, 0.4);
      }
      if (drop) {
        skip.add(c);
        continue;
      }
      pass2(c, inContent || c.tag === 'main' || c.tag === 'article' || r === 'main');
    }
  };
  pass2(body, false);
  return skip;
}

/** The part of the page to read: its <main> (or its only <article>) when that holds most of what's left, else all. */
function chooseRoot(body, skip) {
  const st = measure(body, skip);
  const total = st.get(body)?.len || 0;
  if (!total) return body;
  const cands = [];
  const find = (n) => {
    for (const c of n.children || []) {
      if (!isEl(c) || skip.has(c)) continue;
      if (c.tag === 'main' || role(c) === 'main') cands.push(['main', c]);
      else if (c.tag === 'article') cands.push(['article', c]);
      find(c);
    }
  };
  find(body);
  const mains = cands.filter((x) => x[0] === 'main').map((x) => x[1]);
  const articles = cands.filter((x) => x[0] === 'article').map((x) => x[1]);
  const pick = mains.length === 1 ? mains[0] : !mains.length && articles.length === 1 ? articles[0] : null;
  if (!pick || (st.get(pick)?.len || 0) < total * 0.5) return body;
  // (Prices outside it that aren't in it too: the whole page, so none is lost.)
  const inside = new Set((textIn(pick, skip).match(new RegExp(PRICE.source, 'g')) || []).map(squeeze));
  const all = (textIn(body, skip).match(new RegExp(PRICE.source, 'g')) || []).map(squeeze);
  if (all.some((p) => !inside.has(p))) return body;
  return pick;
}
function textIn(n, skip) {
  if (!isEl(n)) return n.raw && n.parent && DROP.has(n.parent.tag) ? '' : n.text;
  if (skip.has(n)) return '';
  return (n.children || []).map((c) => textIn(c, skip)).join(' ');
}

// ---------- Markdown ----------
function toMarkdown(root, { base = '', links = true, skip = new Set() } = {}) {
  const blockMemo = new Map();
  const hasBlock = (el) => {
    if (blockMemo.has(el)) return blockMemo.get(el);
    let v = false;
    for (const c of el.children || []) {
      if (!isEl(c) || skip.has(c)) continue;
      if (BLOCKISH.has(c.tag) || hasBlock(c)) {
        v = true;
        break;
      }
    }
    blockMemo.set(el, v);
    return v;
  };
  const isInline = (el) => (el.tag === 'a' ? true : INLINE.has(el.tag) && !hasBlock(el));
  const linkOf = (el) => {
    const href = String(el.attrs.href || '').trim();
    if (!href || href.startsWith('#') || /^(javascript|mailto|tel|data):/i.test(href)) return '';
    return H.absolute(href, base) || '';
  };
  // Inline content as one line ('\n' where a <br> was).
  const inline = (n, withLinks = links) => {
    let out = '';
    for (const c of n.children || []) {
      if (!isEl(c)) {
        if (!(c.raw && c.parent && DROP.has(c.parent.tag))) out += c.text.replace(/\s+/g, ' ');
        continue;
      }
      if (skip.has(c)) continue;
      if (c.tag === 'br') {
        out += '\n';
        continue;
      }
      if (c.tag === 'code' || c.tag === 'kbd' || c.tag === 'samp' || c.tag === 'tt') {
        const t = squeeze(H.textOf(c));
        out += t ? ` \`${t.replace(/`/g, "'")}\` ` : '';
        continue;
      }
      if (c.tag === 'a') {
        const t = squeeze(inline(c, false).replace(/\n/g, ' '));
        const u = withLinks ? linkOf(c) : '';
        out += t ? (u && u !== t ? ` [${t.replace(/[[\]]/g, '')}](${u.replace(/[()\s]/g, (m) => encodeURIComponent(m))}) ` : ` ${t} `) : '';
        continue;
      }
      // (A block inside an inline element, e.g. a heading inside a link card: read as inline text.)
      const t = inline(c, withLinks);
      out += BLOCKISH.has(c.tag) || INLINE.has(c.tag) === false ? ` ${t} ` : t;
    }
    return out;
  };
  const clean = (s) =>
    s
      .split('\n')
      .map((l) => l.replace(/\s+/g, ' ').replace(/ ([,.;:!?)])/g, '$1').trim())
      .filter(Boolean)
      .join('\n');
  const isDataTable = (t) => {
    if (role(t) === 'presentation' || role(t) === 'none') return false;
    let nested = false;
    const rows = [];
    const visit = (n) => {
      for (const c of n.children || []) {
        if (!isEl(c) || skip.has(c)) continue;
        if (c.tag === 'table') nested = true;
        else if (c.tag === 'tr') rows.push(c);
        else if (c.tag !== 'td' && c.tag !== 'th') visit(c);
        else visit(c);
      }
    };
    visit(t);
    if (nested || !rows.length) return null;
    const cells = (tr) => (tr.children || []).filter((c) => isEl(c) && !skip.has(c) && (c.tag === 'td' || c.tag === 'th'));
    const width = Math.max(...rows.map((r) => cells(r).reduce((k, c) => k + (Number(c.attrs.colspan) || 1), 0)));
    if (width < 2 || (rows.length < 2 && !cells(rows[0]).some((c) => c.tag === 'th'))) return null;
    return { table: t, rows, cells, width };
  };
  const tableMd = (d) => {
    const line = (tr) => {
      const out = [];
      for (const c of d.cells(tr)) {
        const t = clean(inline(c)).replace(/\n/g, ' ').replace(/\|/g, '\\|');
        out.push(t);
        for (let k = 1; k < (Number(c.attrs.colspan) || 1); k++) out.push('');
      }
      while (out.length < d.width) out.push('');
      return `| ${out.slice(0, d.width).join(' | ')} |`;
    };
    const lines = [];
    const caption = (d.table.children || []).find((c) => isEl(c) && c.tag === 'caption' && !skip.has(c));
    if (caption) lines.push(clean(inline(caption)));
    d.rows.forEach((tr, i) => {
      lines.push(line(tr));
      if (i === 0) lines.push(`|${' --- |'.repeat(d.width)}`);
    });
    return lines.join('\n');
  };
  // Blocks of an element, as strings.
  const blocks = (n, depth = 0) => {
    const out = [];
    let run = '';
    const flush = () => {
      const t = clean(run);
      if (t) out.push(t);
      run = '';
    };
    for (const c of n.children || []) {
      if (!isEl(c)) {
        if (!(c.raw && c.parent && DROP.has(c.parent.tag))) run += c.text.replace(/\s+/g, ' ');
        continue;
      }
      if (skip.has(c)) continue;
      if (c.tag === 'br') {
        run += '\n';
        continue;
      }
      if (isInline(c)) {
        run += inline({ children: [c] });
        continue;
      }
      flush();
      out.push(...block(c, depth));
    }
    flush();
    return out;
  };
  const block = (c, depth) => {
    const t = c.tag;
    if (/^h[1-6]$/.test(t)) {
      const s = clean(inline(c)).replace(/\n/g, ' ');
      return s ? [`${'#'.repeat(Number(t[1]))} ${s}`] : [];
    }
    if (t === 'pre') {
      const raw = H.textOf(c).replace(/\r/g, '').replace(/^\n+|\s+$/g, '');
      if (!raw.trim()) return [];
      const lang = (/(?:lang(?:uage)?-)([\w+#-]+)/.exec(`${c.attrs.class || ''} ${(c.children || []).filter(isEl).map((x) => x.attrs.class || '').join(' ')}`) || [])[1] || '';
      return [`\`\`\`${lang}\n${raw}\n\`\`\``];
    }
    if (t === 'ul' || t === 'ol' || t === 'menu') {
      const items = [];
      let k = Number(c.attrs.start) || 1;
      for (const li of c.children || []) {
        if (!isEl(li) || skip.has(li)) continue;
        const inner = li.tag === 'li' ? blocks(li, depth + 1) : block(li, depth + 1);
        const text = inner.join('\n');
        if (!text.trim()) continue;
        const mark = t === 'ol' ? `${k++}. ` : '- ';
        items.push(text.split('\n').map((l, i) => (i ? `${' '.repeat(mark.length)}${l}` : `${mark}${l}`)).join('\n'));
      }
      return items.length ? [items.join('\n')] : [];
    }
    if (t === 'dl') {
      const lines = [];
      for (const x of c.children || []) {
        if (!isEl(x) || skip.has(x)) continue;
        const s = clean(blocks(x, depth).join(' ')).replace(/\n/g, ' ');
        if (!s) continue;
        if (x.tag === 'dd' && lines.length && !lines[lines.length - 1].includes(': ')) lines[lines.length - 1] += `: ${s}`;
        else if (x.tag === 'dd') lines.push(`  ${s}`);
        else lines.push(s);
      }
      return lines.length ? [lines.join('\n')] : [];
    }
    if (t === 'blockquote') {
      const inner = blocks(c, depth).join('\n\n');
      return inner ? [inner.split('\n').map((l) => `> ${l}`).join('\n')] : [];
    }
    if (t === 'table') {
      const d = isDataTable(c);
      if (d) return [tableMd(d)];
      return blocks(c, depth);
    }
    if (t === 'hr') return [];
    const b = blocks(c, depth);
    // (A card of short lines, e.g. a product's name, price and rating: one line each, no blank lines between.)
    if (b.length > 1 && t === 'div' && b.every((x) => x.length < 100 && !x.includes('\n') && !/^(#|```|\||> |- |\d+\. )/.test(x))) return [b.join('\n')];
    return b;
  };
  return blocks(root)
    .join('\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Markdown's visible text length (no link addresses, marks or table rules). */
const plainLength = (md) =>
  String(md || '')
    .replace(/\]\([^)]*\)/g, '')
    .replace(/^\s*(#+|>|-|\d+\.)\s/gm, '')
    .replace(/^\|( --- \|)+$/gm, '')
    .replace(/[`|[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim().length;

/**
 * The page's main content as Markdown. `html` is the page's HTML (or a parsed root); `wholeText` is the text the reader
 * gave before (the fallback). links: true → [text](address) (left out when they'd make it longer than the whole text).
 * Returns { text, used: 'main' | 'whole', why, chars: { main, whole } }.
 */
function mainContent(html, url, { wholeText = null, links = true } = {}) {
  const root = typeof html === 'string' ? H.parse(html) : html;
  const body = H.selectOne(root, 'body') || root;
  const whole = wholeText ?? H.readable(body);
  const wholeLen = squeeze(whole).length;
  let skip;
  let pick;
  try {
    skip = prune(body);
    pick = chooseRoot(body, skip);
  } catch {
    return { text: whole, used: 'whole', why: 'unreadable', chars: { main: 0, whole: wholeLen } };
  }
  const baseOf = (() => {
    const b = H.selectOne(root, 'base[href]');
    return (b && H.absolute(b.attrs.href, url)) || url;
  })();
  let md = toMarkdown(pick, { base: baseOf, links, skip });
  if (links && md.length > whole.length * 1.1) md = toMarkdown(pick, { base: baseOf, links: false, skip });
  const mainLen = plainLength(md);
  const fallback = (why) => ({ text: whole, used: 'whole', why, chars: { main: mainLen, whole: wholeLen } });
  if (!mainLen) return fallback('nothing left');
  if (mainLen < 300 && wholeLen > mainLen * 1.5) return fallback('too little main content');
  if (mainLen < wholeLen * 0.12) return fallback('main content much shorter than the page');
  return { text: md, used: 'main', why: '', chars: { main: mainLen, whole: wholeLen } };
}

// ---------- Does a page fetched without its scripts need them? ----------
const NOSCRIPT_SAYS = /(enable|turn on|activate|allow) javascript|javascript (is )?(required|disabled|needed|must be enabled)|requires javascript|needs javascript|without javascript|browser (doesn.t|does not) support javascript/i;
const CHALLENGE = /just a moment|attention required|verify you are human|are you a robot|checking your browser|access denied|request blocked|unusual traffic|pardon our interruption/i;
const SHELL_IDS = /^(root|app|__next|__nuxt|___gatsby|svelte|main-app|application|ember-application|react-root|app-root)$/i;

/**
 * Whether plain HTML needs the browser: returns '' when it's fine as it is, or the reason (for the run log).
 * res: { status, headers }; html: the body text.
 */
function needsBrowser(res, html) {
  const status = Number(res?.status) || 0;
  if (status === 401 || status === 403 || status === 429 || status === 503) return `the site answered ${status}`;
  if (status < 200 || status >= 300) return `the site answered ${status}`;
  const type = String(res?.headers?.['content-type'] || '').toLowerCase();
  if (!/text\/html|application\/xhtml/.test(type)) return type ? `it isn’t a web page (${type.split(';')[0]})` : 'it didn’t say what it is';
  const src = String(html || '');
  if (!src.trim()) return 'the page came back empty';
  const root = H.parse(src);
  const title = squeeze(H.textOf(H.selectOne(root, 'title') || { children: [] }));
  if (CHALLENGE.test(title) || /challenges\.cloudflare\.com|cf-challenge|g-recaptcha|h-captcha|cf-turnstile|data-sitekey|arkoselabs|funcaptcha/i.test(src)) return 'it shows a bot check';
  if (H.selectOne(root, 'frameset')) return 'it’s made of frames';
  for (const m of H.selectAll(root, 'meta[http-equiv]')) if (/refresh/i.test(m.attrs['http-equiv']) && /url=/i.test(m.attrs.content || '')) return 'it forwards to another address';
  const body = H.selectOne(root, 'body') || root;
  const text = squeeze(H.readable(body));
  for (const n of H.selectAll(root, 'noscript')) if (NOSCRIPT_SAYS.test((n.children || []).map((c) => c.text || H.textOf(c)).join(' ')) && text.length < 3000) return 'it asks for JavaScript';
  if (text.length < 3000)
    for (const el of H.selectAll(body, '[id]')) {
      if (!SHELL_IDS.test(el.attrs.id || '')) continue;
      if (squeeze(H.readable(el)).length < 200) return 'it’s an app that draws its content with scripts';
    }
  if (H.selectOne(root, 'app-root, [ng-app], [ng-version]') && text.length < 1500) return 'it’s an app that draws its content with scripts';
  if (text.length < 800) return 'it has little text without its scripts';
  if (/\bloading\b/i.test(text) && text.length < 2000) return 'it’s still loading without its scripts';
  return '';
}

module.exports = { mainContent, toMarkdown, needsBrowser, plainLength, _test: { prune, chooseRoot } };
