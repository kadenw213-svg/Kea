// What Kea runs inside a page it reads for the AI: the page's visible text and links, and the read-only click. Used
// by the class-site browser (scholar/browser.cjs) and the pipelines' Web agent (core/connect/web.cjs).

/** Runs inside the page: visible text and links, walking into shadow roots. */
function extract() {
  const out = [];
  const links = [];
  const skip = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG']);
  const block = /^(P|DIV|LI|TR|H[1-6]|SECTION|ARTICLE|HEADER|FOOTER|TABLE|UL|OL|BR|D2L-.*)$/;
  const walk = (node) => {
    if (node.nodeType === 3) {
      const t = node.textContent.replace(/\s+/g, ' ');
      if (t.trim()) out.push(t);
      return;
    }
    if (node.nodeType !== 1 && node.nodeType !== 11) return;
    if (node.nodeType === 1) {
      if (skip.has(node.tagName.toUpperCase())) return;
      const st = getComputedStyle(node);
      if (st.display === 'none' || st.visibility === 'hidden') return;
      if (node.tagName === 'A' && node.href) links.push({ text: (node.innerText || node.getAttribute('title') || node.getAttribute('aria-label') || '').trim().slice(0, 200), href: node.href });
      if (node.tagName === 'IFRAME' || node.tagName === 'FRAME') return;
    }
    if (node.shadowRoot) walk(node.shadowRoot);
    for (const c of node.childNodes) walk(c);
    if (node.nodeType === 1 && block.test(node.tagName)) out.push('\n');
  };
  walk(document.body || document.documentElement);
  return { title: document.title, text: out.join('').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(), links };
}

// ---------- Clicking through, read-only ----------
// A guide's instructions are sometimes a few clicks in: a tab, a "Next" page, a folded section, a lab's procedure
// inside its platform. Kea clicks those for the scan, as the student would, but never anything that hands in,
// records or changes something: no Submit, Start (a quiz attempt), Save, Check answer, Post, Reply, Upload, Mark
// complete, Agree…, no button that submits a form, and no typing at all. Answering a quiz to unlock instructions is
// the student's to do (the guide links straight to it).
// (0.170: "Take the Quiz" and "Try again" too: Kea never starts a quiz or practice-exam attempt. attemptGuard.cjs.)
const NEVER = /\b(submit|start|begin|resume|retake|re-?attempt|attempt|take (the |this )?(quiz|test|exam|survey|assessment)|try again|save|check (my )?answers?|finish|grade|post|reply|respond|send|upload|attach|delete|remove|confirm|agree|accept|enrol+|purchase|buy|pay|sign ?out|log ?out|turn in|hand in|mark (as )?(complete|read|done)|complete|i have read|acknowledge|vote|rate|like|subscribe)\b/i;
/** Runs inside a page: click the visible link, tab or button whose text (or label) matches, if it's safe. */
function clickIn(label, nth, never, neverHref) {
  const NEVER_RE = new RegExp(never, 'i');
  // (Links that lead to a page that starts a quiz attempt, whatever their text says.)
  const HREF_RE = neverHref ? new RegExp(neverHref, 'i') : null;
  const want = String(label).toLowerCase().replace(/\s+/g, ' ').trim();
  const all = [];
  const walk = (root) => {
    for (const el of root.querySelectorAll('*')) {
      all.push(el);
      if (el.shadowRoot) walk(el.shadowRoot);
    }
  };
  walk(document);
  const shown = (el) => {
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
  };
  const CLICKABLE = 'a[href], button, summary, [role=button], [role=tab], [role=link], [role=menuitem], [aria-expanded], input[type=button], d2l-button, d2l-button-subtle, d2l-link, d2l-tab, d2l-menu-item';
  const textOf = (el) => (el.getAttribute('aria-label') || el.getAttribute('text') || el.innerText || el.value || el.title || '').replace(/\s+/g, ' ').trim();
  const items = all.filter((el) => el.matches && el.matches(CLICKABLE) && shown(el)).map((el) => ({ el, text: textOf(el) })).filter((x) => x.text);
  const exact = items.filter((x) => x.text.toLowerCase() === want);
  const hits = exact.length ? exact : items.filter((x) => x.text.toLowerCase().includes(want));
  const hit = hits[Math.max(0, (nth || 1) - 1)];
  if (!hit) return { found: false, options: [...new Set(items.map((x) => x.text.slice(0, 80)))].slice(0, 60) };
  const el = hit.el;
  const tag = el.tagName;
  const type = (el.getAttribute('type') || '').toLowerCase();
  const submits = (tag === 'INPUT' && /submit|image/.test(type)) || (tag === 'BUTTON' && type !== 'button' && !!el.closest('form')) || (el.getAttribute('primary') !== null && !!el.closest('form'));
  if (NEVER_RE.test(hit.text) || submits || (HREF_RE && HREF_RE.test(el.href || el.getAttribute('href') || ''))) return { refused: hit.text };
  el.scrollIntoView({ block: 'center' });
  el.click();
  return { clicked: hit.text };
}

module.exports = { extract, clickIn, NEVER };
