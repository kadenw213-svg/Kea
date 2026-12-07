// Pictures on class pages (Kea 0.139): a schedule or due-date table posted as an image, or a topic that is one big
// picture, has no text for a scan to read. When a page (or a content frame in it) is mostly a picture, the scan's page
// result also carries its biggest content pictures (at most 3, made small), so the AI reads them as it reads scanned
// PDF pages: every date, point value and due time copied word for word. Owner's choice: only when needed.
// - measure() runs in the page (and in each of the class site's own frames): the page's own text length (menus, headers
//   and footers left out) and every picture's drawn size, address and hints;
// - pick() is the rule (pure, tested): only big pictures (300 × 200 CSS px or more) that aren't logos, icons, avatars,
//   banners, buttons or tracking pixels, only where the frame has little text of its own (under 400 characters) or
//   the picture fills a large part of it, biggest first, at most 3;
// - shrink() makes each one a JPEG of at most 600 KB (about 1400 px wide), as direct.cjs does for practice pictures.
// The pictures are fetched with the class site's own signed-in session (browser.cjs request) and only from the class
// site (or its school, or its file server): mcp.cjs decides which addresses qualify.
'use strict';

const LIMITS = { max: 3, minW: 300, minH: 200, textMax: 400, share: 0.35, maxBytes: 600_000, width: 1400 };
// Words in a picture's address, alt text, id or class that mark it as page furniture, not content.
const FURNITURE = /logo|icon|avatar|profile[-_ ]?(pic|photo|image|img)|banner|header|masthead|emoji|spinner|loading|badge|button|sprite|pixel|tracking|tracker|beacon|spacer|placeholder|thumbnail|\bthumb\b|gravatar|decor|divider|background|bg[-_]/i;

/** Runs inside a page or frame: its own text length and its pictures (drawn size, address, hints). */
function measure() {
  const CHROME = 'nav, header, footer, aside, [role=navigation], [role=banner], [role=contentinfo], [role=complementary], d2l-navigation, #d2l_minibar, .d2l-navigation-s';
  const imgs = [];
  const walk = (root) => {
    for (const el of root.querySelectorAll('*')) {
      if (el.tagName === 'IMG') imgs.push(el);
      if (el.shadowRoot) walk(el.shadowRoot);
      if (imgs.length > 400) return;
    }
  };
  walk(document);
  const body = document.body;
  const main = document.querySelector('main, [role=main]');
  let textChars = 0;
  if (main) textChars = (main.innerText || '').replace(/\s+/g, ' ').trim().length;
  else if (body) {
    textChars = (body.innerText || '').replace(/\s+/g, ' ').trim().length;
    const tops = [...document.querySelectorAll(CHROME)].filter((c) => !c.parentElement || !c.parentElement.closest(CHROME));
    for (const c of tops) textChars -= (c.innerText || '').replace(/\s+/g, ' ').trim().length;
    textChars = Math.max(0, textChars);
  }
  const de = document.documentElement;
  return {
    textChars,
    pageArea: Math.max(1, (de ? de.scrollWidth : 0) * (de ? de.scrollHeight : 0)),
    images: imgs.slice(0, 200).map((img) => {
      const r = img.getBoundingClientRect();
      const st = getComputedStyle(img);
      return {
        src: String(img.currentSrc || img.src || '').slice(0, 4000),
        w: Math.round(r.width),
        h: Math.round(r.height),
        nw: img.naturalWidth || 0,
        nh: img.naturalHeight || 0,
        alt: String(img.alt || img.title || '').slice(0, 200),
        hint: `${img.id || ''} ${typeof img.className === 'string' ? img.className : ''} ${img.getAttribute('role') || ''}`.slice(0, 200),
        chrome: !!img.closest(CHROME),
        shown: r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none' && Number(st.opacity) > 0.05
      };
    })
  };
}

/** Whether one picture could be content (big enough, not furniture, not a banner strip, an address Kea can fetch). */
function contentPicture(i, o = LIMITS) {
  if (!i || !i.shown || i.chrome) return false;
  if (!(i.w >= o.minW && i.h >= o.minH)) return false;
  // (A strip much wider than tall, or taller than wide, is a banner or a divider.)
  if (i.w / i.h > 4 || i.h / i.w > 4) return false;
  // (A tracking pixel or tiny icon stretched to size.)
  if ((i.nw && i.nw <= 16) || (i.nh && i.nh <= 16)) return false;
  const src = String(i.src || '');
  if (!/^https:\/\//i.test(src) && !/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(src)) return false;
  const name = /^data:/i.test(src) ? '' : (() => {
    try {
      return decodeURIComponent(new URL(src).pathname);
    } catch {
      return src;
    }
  })();
  return !FURNITURE.test(`${name} ${i.alt || ''} ${i.hint || ''}`);
}

/**
 * The rule: which pictures go with a page result. `frames`: [{ textChars, pageArea, images, frame? }] (the page and the
 * class site's frames in it, as measure() gives them). A frame counts as "mostly a picture" when its own text is under
 * `textMax` characters, or its biggest content picture covers at least `share` of it. Its content pictures are taken,
 * biggest first, the same address once, at most `max` for the whole page. Each: { src, w, h, frame }.
 */
function pick(frames, opts = {}) {
  const o = { ...LIMITS, ...opts };
  const out = [];
  for (const [n, f] of (Array.isArray(frames) ? frames : []).entries()) {
    const pics = (f?.images || []).filter((i) => contentPicture(i, o));
    if (!pics.length) continue;
    const biggest = Math.max(...pics.map((i) => i.w * i.h));
    const mostly = Number(f.textChars || 0) < o.textMax || biggest / Math.max(1, Number(f.pageArea) || 0) >= o.share;
    if (!mostly) continue;
    for (const i of pics) out.push({ src: i.src, w: i.w, h: i.h, frame: f.frame ?? n, area: i.w * i.h });
  }
  const seen = new Set();
  return out
    .sort((a, b) => b.area - a.area)
    .filter((i) => !seen.has(i.src) && seen.add(i.src))
    .slice(0, o.max)
    .map(({ area, ...i }) => i);
}

/**
 * A picture made small for the AI: a JPEG of at most `maxBytes` (about `width` px wide, less if it's still too big), or
 * null when it can't be read (an SVG, a broken file) or stays too big. `nativeImage` is Electron's.
 */
function shrink(buf, nativeImage, o = LIMITS) {
  let img = nativeImage.createFromBuffer(buf);
  if (!img || img.isEmpty()) return null;
  let width = Math.min(o.width, img.getSize().width);
  for (const quality of [80, 70, 60, 50]) {
    const sized = img.getSize().width > width ? img.resize({ width, quality: 'good' }) : img;
    const jpg = sized.toJPEG(quality);
    if (jpg.length <= o.maxBytes) return { data: jpg.toString('base64'), mimeType: 'image/jpeg', bytes: jpg.length, width: sized.getSize().width, height: sized.getSize().height };
    width = Math.round(width * 0.8);
  }
  return null;
}

/** The note in the page result that says which pictures came with it. */
function note(pics) {
  if (!pics.length) return '';
  return `This page is mostly a picture, so Kea added ${pics.length === 1 ? 'that picture' : `its ${pics.length} biggest pictures`} after this text (${pics.map((p, n) => `${n + 1}: ${p.src.startsWith('data:') ? 'a picture in the page' : p.src.slice(0, 160)}`).join('; ')}). Read ${pics.length === 1 ? 'it' : 'them'} like a scanned page: copy every date, point value, due time, title and table row exactly as written; write [unreadable] for anything you truly can't make out.`;
}

module.exports = { LIMITS, measure, contentPicture, pick, shrink, note };
