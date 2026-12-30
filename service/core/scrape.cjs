// Scraping tools: a page as clean markdown, and a crawl of a site into a folder of markdown files.
// They run in Kea's own browser window, so a site the person is signed in to is read signed in, pages that are
// drawn by scripts are read as they show, and the site sees one ordinary browser on the person's own connection.
// - Paced: one page at a time with a pause between pages. No proxy pool, no disguise, no captcha solving: when a
//   site puts up a human check or turns the crawl away, the crawl stops and says so.
// - A crawl writes files and hands Claude the list, not the pages, so a big site doesn't fill the conversation.
//
// This is one tool group (see tools.cjs `GROUPS`). What comes next slots in the same way, each its own file:
//   extract.cjs   structured extraction to a JSON schema; scheduled re-scrapes with change detection
//   social.cjs    YouTube, TikTok, Instagram, Reddit, X: profiles, posts, comments, search, paced per site
//   media.cjs     transcripts (local speech model), local voice, stock media with a licence log, video and photo engines
'use strict';
const fs = require('fs');
const path = require('path');

const TOOLS = [
  {
    name: 'page_markdown',
    description: 'A page as clean markdown (headings, links, lists, tables, code; menus and footers left out), read in Kea\'s browser window. Give url to open it first, or leave it out for the current tab. save: write it to a file and return the path instead of the text.',
    inputSchema: { type: 'object', properties: { url: { type: 'string' }, save: { type: 'boolean' }, tab: { type: 'integer' } } },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'crawl',
    description: 'Crawl a site from a starting address and save each page as a markdown file. Follows links on the same site (and its sitemap) up to depth, one page at a time with a pause between. include / exclude: only addresses that contain one of these, or none of those. Returns the folder and the list of pages; read the files you need. At most 200 pages a call: call again with the same folder to go on.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string' },
        max_pages: { type: 'integer', minimum: 1, maximum: 200, description: 'Default 25.' },
        depth: { type: 'integer', minimum: 0, maximum: 10, description: 'How many links away from the start. Default 2.' },
        include: { type: 'array', items: { type: 'string' } },
        exclude: { type: 'array', items: { type: 'string' } },
        sitemap: { type: 'boolean', description: 'Also take addresses from the site\'s sitemap.xml. Default true.' },
        pause_seconds: { type: 'number', minimum: 0.5, maximum: 60, description: 'Pause between pages. Default 1.' },
        folder: { type: 'string', description: 'A folder from an earlier crawl, to go on with it.' }
      },
      required: ['url']
    }
  }
];

/** Runs in the page: its main content as markdown, and its links. */
function toMarkdown() {
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'NAV', 'ASIDE', 'FOOTER', 'IFRAME', 'BUTTON', 'SELECT', 'INPUT', 'TEXTAREA', 'DIALOG', 'CANVAS', 'VIDEO', 'AUDIO']);
  const BLOCK = new Set(['DIV', 'SECTION', 'ARTICLE', 'MAIN', 'HEADER', 'P', 'UL', 'OL', 'LI', 'TABLE', 'PRE', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'FIGURE', 'FIGCAPTION', 'DL', 'DT', 'DD', 'DETAILS', 'SUMMARY', 'HR', 'FORM', 'FIELDSET', 'ADDRESS', 'TBODY', 'THEAD', 'TR']);
  const hidden = (e) => {
    if (e.getAttribute('aria-hidden') === 'true' || e.hidden) return true;
    const s = getComputedStyle(e);
    return s.display === 'none' || s.visibility === 'hidden';
  };
  const clean = (s) => s.replace(/\s+/g, ' ');
  const abs = (u) => {
    try {
      return new URL(u, location.href).href;
    } catch {
      return '';
    }
  };
  const inline = (node) => {
    if (node.nodeType === 3) return clean(node.textContent);
    if (node.nodeType !== 1 || SKIP.has(node.tagName.toUpperCase()) || hidden(node)) return '';
    const tag = node.tagName;
    if (tag === 'BR') return '\n';
    if (tag === 'IMG') {
      const alt = clean(node.getAttribute('alt') || '').trim();
      const src = abs(node.currentSrc || node.getAttribute('src') || '');
      return alt && /^https?:/.test(src) ? `![${alt}](${src})` : '';
    }
    const inner = [...node.childNodes].map(inline).join('');
    const t = inner.trim();
    if (!t) return inner ? ' ' : '';
    if (tag === 'A') {
      const href = abs(node.getAttribute('href') || '');
      return /^https?:/.test(href) ? `[${t}](${href})` : t;
    }
    if (tag === 'STRONG' || tag === 'B') return `**${t}**`;
    if (tag === 'EM' || tag === 'I') return `*${t}*`;
    if (tag === 'CODE' || tag === 'KBD') return `\`${t}\``;
    return inner;
  };
  const out = [];
  const push = (s) => {
    const t = s.replace(/[ \t]+\n/g, '\n').replace(/(\S)[ \t]{2,}/g, '$1 ').trim();
    if (t) out.push(t);
  };
  const list = (el, depth) => {
    const lines = [];
    let n = 1;
    for (const li of el.children) {
      if (li.tagName !== 'LI' || hidden(li)) continue;
      const own = [...li.childNodes].filter((c) => !(c.nodeType === 1 && /^(UL|OL)$/.test(c.tagName))).map(inline).join('').replace(/\s+/g, ' ').trim();
      if (own) lines.push(`${'  '.repeat(depth)}${el.tagName === 'OL' ? `${n++}.` : '-'} ${own}`);
      for (const sub of li.children) if (/^(UL|OL)$/.test(sub.tagName)) lines.push(list(sub, depth + 1));
    }
    return lines.filter(Boolean).join('\n');
  };
  const table = (el) => {
    const rows = [...el.querySelectorAll('tr')].map((tr) => [...tr.children].filter((c) => /^(TD|TH)$/.test(c.tagName)).map((c) => inline(c).replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim()));
    const width = Math.max(0, ...rows.map((r) => r.length));
    if (!width) return '';
    const line = (r) => `| ${Array.from({ length: width }, (_, i) => r[i] || '').join(' | ')} |`;
    return [line(rows[0]), `| ${Array.from({ length: width }, () => '---').join(' | ')} |`, ...rows.slice(1).map(line)].join('\n');
  };
  const walk = (el) => {
    let run = '';
    const flush = () => {
      push(run);
      run = '';
    };
    for (const c of el.childNodes) {
      if (c.nodeType === 3) {
        run += clean(c.textContent);
        continue;
      }
      if (c.nodeType !== 1) continue;
      const tag = c.tagName.toUpperCase();
      if (SKIP.has(tag) || hidden(c)) continue;
      if (!BLOCK.has(tag) && !c.querySelector('p,div,ul,ol,table,pre,h1,h2,h3,h4,h5,h6,section,article')) {
        run += inline(c);
        continue;
      }
      flush();
      if (/^H[1-6]$/.test(tag)) push(`${'#'.repeat(Number(tag[1]))} ${inline(c).replace(/\s+/g, ' ').trim()}`);
      else if (tag === 'UL' || tag === 'OL') push(list(c, 0));
      else if (tag === 'PRE') out.push(`\`\`\`\n${c.textContent.replace(/\n+$/, '')}\n\`\`\``);
      else if (tag === 'BLOCKQUOTE') push(inline(c).split('\n').map((l) => `> ${l.trim()}`).join('\n'));
      else if (tag === 'TABLE') push(table(c));
      else if (tag === 'HR') out.push('---');
      else walk(c.shadowRoot || c);
    }
    flush();
  };
  // (The page's main part when it marks one that holds most of its words; else the whole body.)
  const body = document.body || document.documentElement;
  const all = (body.innerText || '').length;
  const mains = [...document.querySelectorAll('main, article, [role=main]')].filter((e) => !hidden(e)).sort((a, b) => (b.innerText || '').length - (a.innerText || '').length);
  const root = mains[0] && (mains[0].innerText || '').length > all * 0.4 ? mains[0] : body;
  walk(root);
  const links = [...new Set([...document.querySelectorAll('a[href]')].map((a) => abs(a.getAttribute('href'))).filter((h) => /^https?:/.test(h)))];
  const text = body.innerText || '';
  const check = /just a moment|attention required|verify you are human|are you a robot/i.test(document.title || '') || !!document.querySelector('#challenge-form');
  const meta = (n) => (document.querySelector(`meta[name="${n}"], meta[property="${n}"]`) || { content: '' }).content || '';
  return { url: location.href, title: document.title, description: meta('description') || meta('og:description'), markdown: out.join('\n\n'), links, check, signIn: !![...document.querySelectorAll('input[type=password]')].find((e) => e.offsetParent), words: text.split(/\s+/).length };
}
const MARKDOWN = `(${toMarkdown.toString()})()`;

const slug = (u) => {
  const p = new URL(u);
  const s = `${p.pathname}${p.search}`.replace(/^\/+|\/+$/g, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 70);
  return s || 'index';
};
const norm = (u) => {
  try {
    const p = new URL(u);
    p.hash = '';
    return p.href;
  } catch {
    return '';
  }
};
const NOT_PAGES = /\.(png|jpe?g|gif|webp|svg|ico|css|js|mjs|json|xml|pdf|zip|gz|tar|rar|7z|mp[34]|m4[av]|mov|avi|webm|wav|ogg|woff2?|ttf|eot|exe|dmg|msi|apk|docx?|xlsx?|pptx?|csv)(\?|$)/i;
const frontMatter = (r) => `---\nurl: ${r.url}\ntitle: ${JSON.stringify(String(r.title || ''))}\n---\n\n`;

/** ctx: { browser, tabOf, say, sleep, files() → the folder Kea writes to, log } → the tools' functions by name. */
function make(ctx) {
  const { browser, say, sleep } = ctx;
  const stamp = () => new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);

  return {
    async page_markdown(args) {
      let t;
      if (args.url) {
        let u;
        try {
          u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(args.url) ? args.url : `https://${args.url}`);
        } catch {
          return say('That isn’t an address Kea can open.', true);
        }
        if (!/^https?:$/.test(u.protocol)) return say('Kea’s browser window opens web pages (http and https) only.', true);
        t = await ctx.tabOf(args, { make: true });
        await browser.navigate(t, u.href);
      } else t = await ctx.tabOf(args);
      const r = await browser.evaluate(t, MARKDOWN, 30_000);
      const head = `<page tab="${t.id}" url="${r.url}" title="${String(r.title || '').replace(/"/g, '')}">`;
      const notes = [r.check ? 'This page is a “prove you’re human” check: the person does it (show_window).' : '', r.signIn ? 'This page asks for a sign-in: call sign_in, then read it again.' : ''].filter(Boolean).join('\n');
      if (args.save || r.markdown.length > 60_000) {
        const dir = path.join(ctx.files(), 'pages');
        fs.mkdirSync(dir, { recursive: true });
        const file = path.join(dir, `${new URL(r.url).hostname}-${slug(r.url)}-${stamp()}.md`);
        fs.writeFileSync(file, frontMatter(r) + r.markdown);
        return say(`${head}\nSaved as markdown: ${file} (${r.markdown.length} characters)\n</page>${notes ? `\n${notes}` : ''}`);
      }
      return say(`${head}\n${r.markdown}\n</page>${notes ? `\n${notes}` : ''}`);
    },

    async crawl(args) {
      let start;
      try {
        start = new URL(/^[a-z][a-z0-9+.-]*:/i.test(args.url) ? args.url : `https://${args.url}`);
      } catch {
        return say('That isn’t an address Kea can open.', true);
      }
      if (!/^https?:$/.test(start.protocol)) return say('Kea crawls web pages (http and https) only.', true);
      const max = Math.max(1, Math.min(200, Number(args.max_pages) || 25));
      const depthMax = Math.max(0, Math.min(10, args.depth === undefined ? 2 : Number(args.depth) || 0));
      const pause = Math.max(0.5, Math.min(60, Number(args.pause_seconds) || 1)) * 1000;
      const inc = (args.include || []).map((s) => String(s).toLowerCase()).filter(Boolean);
      const exc = (args.exclude || []).map((s) => String(s).toLowerCase()).filter(Boolean);
      const wanted = (u) => {
        let p;
        try {
          p = new URL(u);
        } catch {
          return false;
        }
        if (p.origin !== start.origin || NOT_PAGES.test(p.pathname)) return false;
        const l = u.toLowerCase();
        return (!inc.length || inc.some((s) => l.includes(s))) && !exc.some((s) => l.includes(s));
      };

      // (A folder from before: its pages are not read again, and what it had still to read comes first.)
      const dir = args.folder && fs.existsSync(path.join(args.folder, 'index.json')) ? args.folder : path.join(ctx.files(), 'crawls', `${start.hostname}-${stamp()}`);
      fs.mkdirSync(dir, { recursive: true });
      const indexFile = path.join(dir, 'index.json');
      let index = { start: start.href, pages: [], queue: [] };
      try {
        index = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
      } catch {}
      const seen = new Set(index.pages.map((p) => p.url));
      const queue = index.queue.length ? index.queue.slice() : [{ url: norm(start.href), depth: 0 }];
      const queued = new Set(queue.map((q) => q.url));
      const add = (u, depth) => {
        const n = norm(u);
        if (!n || seen.has(n) || queued.has(n) || !wanted(n)) return;
        queued.add(n);
        queue.push({ url: n, depth });
      };

      const t = await browser.newTab();
      let done = 0;
      let stopped = '';
      try {
        let first = true;
        while (queue.length && done < max) {
          const { url, depth } = queue.shift();
          if (seen.has(url)) continue;
          if (!first) await sleep(pause);
          let r;
          try {
            await browser.navigate(t, url);
            r = await browser.evaluate(t, MARKDOWN, 30_000);
          } catch (e) {
            seen.add(url);
            index.pages.push({ url, error: String(e.message).slice(0, 200) });
            first = false;
            continue;
          }
          if (r.check) {
            queue.unshift({ url, depth });
            stopped = `The site put up a “prove you’re human” check at ${url}. Kea doesn’t get round those: call show_window for the person to do it, then crawl again with this folder to go on.`;
            break;
          }
          // (The site's own list of its pages, once.)
          if (first && args.sitemap !== false) {
            const locs = await browser
              .evaluate(
                t,
                `(async () => { const get = async (u) => { try { const r = await fetch(u); return r.ok ? await r.text() : ''; } catch { return ''; } };
                  const locs = (x) => [...x.matchAll(/<loc>\\s*([^<\\s]+)\\s*<\\/loc>/g)].map((m) => m[1].replace(/&amp;/g, '&'));
                  const top = await get('/sitemap.xml'); let out = locs(top);
                  if (/<sitemapindex/i.test(top)) { const subs = out.slice(0, 5); out = []; for (const s of subs) out.push(...locs(await get(s))); }
                  return out.slice(0, 5000); })()`,
                30_000
              )
              .catch(() => []);
            for (const u of locs || []) add(u, 1);
          }
          first = false;
          seen.add(norm(url));
          seen.add(norm(r.url));
          const name = `${String(index.pages.length + 1).padStart(3, '0')}-${slug(r.url)}.md`;
          fs.writeFileSync(path.join(dir, name), frontMatter(r) + r.markdown);
          index.pages.push({ url: r.url, title: r.title, file: name, characters: r.markdown.length, ...(r.signIn ? { signIn: true } : {}) });
          done++;
          if (depth < depthMax) for (const l of r.links) add(l, depth + 1);
        }
      } finally {
        index.queue = queue;
        fs.writeFileSync(indexFile, JSON.stringify(index, null, 1));
        await browser.closeTab(t).catch(() => {});
      }
      const pages = index.pages.filter((p) => p.file);
      const lines = pages.slice(-Math.min(pages.length, 120)).map((p) => `${p.file} · ${String(p.title || '').slice(0, 70)} · ${p.url} · ${p.characters} characters${p.signIn ? ' · asks for a sign-in' : ''}`);
      const failed = index.pages.filter((p) => p.error).length;
      return say(
        [
          `Crawled ${done} page${done === 1 ? '' : 's'} of ${start.hostname} into ${dir} (${pages.length} in the folder${failed ? `, ${failed} didn’t load` : ''}).`,
          queue.length ? `${queue.length} more addresses are waiting: crawl again with folder set to this folder to go on.` : 'Nothing is left to read within those limits.',
          stopped,
          'The list is in index.json. Pages (file · title · address):',
          ...lines
        ]
          .filter(Boolean)
          .join('\n')
      );
    }
  };
}

module.exports = { TOOLS, make, MARKDOWN };
