// Pipelines (web blocks): a small, forgiving HTML and XML parser with CSS selectors, for "Fetch page / extract" and the
// feed reader. No dependencies: the parsers in node_modules (node-html-better-parser, saxes) are development-only and
// aren't packaged with Kea, so this is Kea's own. It builds a plain tree ({ tag, attrs, children, parent } elements and
// { text } nodes), never runs anything in the page, and understands the HTML that real sites send: unclosed <p>, <li>,
// <td>, <tr> and <option>, void elements, raw-text <script>/<style>, entities, comments and CDATA.
//
// Selectors: tag, *, #id, .class, [attr], [attr=v], [attr^=v], [attr$=v], [attr*=v], [attr~=v], [attr|=v],
// :first-child, :last-child, :nth-child(an+b | odd | even), :nth-of-type(…), :not(simple), and the combinators
// descendant (space), child (>), next (+) and later sibling (~), in comma lists.

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr', 'keygen', 'command']);
const RAW = new Set(['script', 'style', 'noscript', 'template', 'iframe', 'xmp', 'noembed', 'noframes']);
const RCDATA = new Set(['textarea', 'title']);
// An open element that a new start tag closes first (HTML's implied end tags, the common cases), and where the search
// stops (a <li> inside a nested <ul> doesn't close the outer one).
const CLOSES = {
  li: [['li'], ['ul', 'ol', 'menu']],
  dt: [['dt', 'dd'], ['dl']],
  dd: [['dt', 'dd'], ['dl']],
  tr: [['tr', 'td', 'th'], ['table', 'tbody', 'thead', 'tfoot']],
  td: [['td', 'th'], ['tr', 'table']],
  th: [['td', 'th'], ['tr', 'table']],
  thead: [['thead', 'tbody', 'tfoot', 'tr', 'td', 'th'], ['table']],
  tbody: [['thead', 'tbody', 'tfoot', 'tr', 'td', 'th'], ['table']],
  tfoot: [['thead', 'tbody', 'tfoot', 'tr', 'td', 'th'], ['table']],
  option: [['option'], ['select', 'datalist', 'optgroup']],
  optgroup: [['optgroup', 'option'], ['select']],
  rt: [['rt', 'rp'], ['ruby']],
  rp: [['rt', 'rp'], ['ruby']]
};
const P_CLOSERS = new Set(['address', 'article', 'aside', 'blockquote', 'details', 'div', 'dl', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'main', 'menu', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'ul']);
const P_SCOPE = new Set(['button', 'table', 'td', 'th', 'html', 'body', 'li', 'div']);

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', hellip: '…', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', copy: '©', reg: '®', trade: '™', middot: '·', bull: '•', deg: '°', euro: '€', pound: '£', yen: '¥', cent: '¢', times: '×', divide: '÷', eacute: 'é', egrave: 'è', aacute: 'á', agrave: 'à', oacute: 'ó', uacute: 'ú', iacute: 'í', ntilde: 'ñ', ouml: 'ö', uuml: 'ü', auml: 'ä', szlig: 'ß', ccedil: 'ç', zwj: '‍', zwnj: '‌', shy: '­', thinsp: ' ', ensp: ' ', emsp: ' ' };
function decode(s) {
  if (!s || s.indexOf('&') < 0) return s;
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);?/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try {
        return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
      } catch {
        return m;
      }
    }
    const v = ENTITIES[e.toLowerCase()];
    return v === undefined ? m : v;
  });
}

function parseAttrs(src, xml) {
  const attrs = {};
  const re = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(src))) {
    const name = xml ? m[1] : m[1].toLowerCase();
    if (Object.prototype.hasOwnProperty.call(attrs, name)) continue;
    attrs[name] = decode(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return attrs;
}

/**
 * Parse HTML (or XML with { xml: true }) into a tree. Returns the root: { tag: '#root', children }. Elements:
 * { tag (lower case for HTML), attrs, children, parent }; text: { text, parent }.
 */
function parse(input, opts = {}) {
  const xml = !!opts.xml;
  const src = String(input || '');
  const root = { tag: '#root', attrs: {}, children: [], parent: null };
  const stack = [root];
  const top = () => stack[stack.length - 1];
  const addText = (t) => {
    if (!t) return;
    const p = top();
    const last = p.children[p.children.length - 1];
    if (last && last.text !== undefined) last.text += t;
    else p.children.push({ text: t, parent: p });
  };
  const closeTo = (i) => {
    stack.length = Math.max(1, i);
  };
  const implied = (tag) => {
    if (xml) return;
    if (P_CLOSERS.has(tag)) {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tag === 'p') {
          closeTo(i);
          break;
        }
        if (P_SCOPE.has(stack[i].tag)) break;
      }
    }
    const rule = CLOSES[tag];
    if (!rule) return;
    let at = -1;
    for (let i = stack.length - 1; i > 0; i--) {
      const t = stack[i].tag;
      if (rule[1].includes(t)) break;
      if (rule[0].includes(t)) at = i;
    }
    if (at > 0) closeTo(at);
  };
  let i = 0;
  const n = src.length;
  while (i < n) {
    const lt = src.indexOf('<', i);
    if (lt < 0) {
      addText(decode(src.slice(i)));
      break;
    }
    if (lt > i) addText(decode(src.slice(i, lt)));
    i = lt;
    if (src.startsWith('<!--', i)) {
      const end = src.indexOf('-->', i + 4);
      i = end < 0 ? n : end + 3;
      continue;
    }
    if (src.startsWith('<![CDATA[', i)) {
      const end = src.indexOf(']]>', i + 9);
      addText(src.slice(i + 9, end < 0 ? n : end));
      i = end < 0 ? n : end + 3;
      continue;
    }
    if (src[i + 1] === '!' || src[i + 1] === '?') {
      const end = src.indexOf('>', i + 2);
      i = end < 0 ? n : end + 1;
      continue;
    }
    if (src[i + 1] === '/') {
      const m = /^<\/\s*([^\s>\/]+)[^>]*>/.exec(src.slice(i, i + 300));
      if (!m) {
        addText('<');
        i += 1;
        continue;
      }
      const tag = xml ? m[1] : m[1].toLowerCase();
      for (let k = stack.length - 1; k > 0; k--) {
        if (stack[k].tag === tag) {
          closeTo(k);
          break;
        }
      }
      i += m[0].length;
      continue;
    }
    const m = /^<([a-zA-Z][^\s>\/]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/.exec(src.slice(i, i + 20000));
    if (!m) {
      addText('<');
      i += 1;
      continue;
    }
    const tag = xml ? m[1] : m[1].toLowerCase();
    let rawAttrs = m[2] || '';
    const selfClose = /\/\s*$/.test(rawAttrs);
    if (selfClose) rawAttrs = rawAttrs.replace(/\/\s*$/, '');
    i += m[0].length;
    implied(tag);
    const el = { tag, attrs: parseAttrs(rawAttrs, xml), children: [], parent: top() };
    top().children.push(el);
    if (xml ? selfClose : VOID.has(tag) || (selfClose && tag.includes(':'))) continue;
    if (!xml && (RAW.has(tag) || RCDATA.has(tag))) {
      const close = new RegExp(`</${tag}\\s*>`, 'i');
      const rest = src.slice(i);
      const cm = close.exec(rest);
      const body = cm ? rest.slice(0, cm.index) : rest;
      if (body) el.children.push({ text: RCDATA.has(tag) ? decode(body) : body, parent: el, raw: true });
      i += cm ? cm.index + cm[0].length : rest.length;
      continue;
    }
    stack.push(el);
  }
  return root;
}

// ---------- Reading the tree ----------
const isEl = (x) => !!x && x.tag !== undefined;
const elements = (node) => (node.children || []).filter(isEl);
function* walk(node) {
  for (const c of node.children || []) {
    if (!isEl(c)) continue;
    yield c;
    yield* walk(c);
  }
}

/** All the text inside, as written (scripts and styles left out). */
function textOf(node) {
  if (!node) return '';
  if (node.text !== undefined) return node.raw && node.parent && RAW.has(node.parent.tag) ? '' : node.text;
  if (RAW.has(node.tag)) return '';
  return (node.children || []).map(textOf).join('');
}
const BLOCK = /^(p|div|li|tr|h[1-6]|section|article|header|footer|table|ul|ol|br|blockquote|pre|dd|dt|figcaption|main|nav|aside|form|hr)$/;
/** Readable text, roughly as a browser shows it: one line per block, spaces squeezed. */
function readable(node) {
  const out = [];
  const go = (x) => {
    if (x.text !== undefined) {
      if (!(x.raw && x.parent && RAW.has(x.parent.tag))) out.push(x.text.replace(/\s+/g, ' '));
      return;
    }
    if (RAW.has(x.tag) || x.tag === 'head' || x.tag === 'svg') return;
    if (x.tag === 'br') return out.push('\n');
    for (const c of x.children || []) go(c);
    if (BLOCK.test(x.tag)) out.push('\n');
    else if (x.tag === 'td' || x.tag === 'th') out.push('\t');
  };
  go(node);
  return out
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
const squeeze = (s) => String(s || '').replace(/\s+/g, ' ').trim();

// ---------- Selectors ----------
class SelectorError extends Error {}

/** Parse "a > b.c, d" into [[{compound, comb}, …], …] (each list read right to left when matching). */
function parseSelector(sel) {
  const s = String(sel || '').trim();
  if (!s) throw new SelectorError('The selector is empty.');
  const groups = [];
  let parts = [];
  let i = 0;
  let comb = ' ';
  const readCompound = () => {
    const c = { tag: '*', id: null, classes: [], attrs: [], pseudos: [] };
    let any = false;
    const ident = () => {
      const m = /^(?:\\.|[\w -￿-])+/.exec(s.slice(i));
      if (!m) throw new SelectorError(`Kea can’t read the selector “${s}” near “${s.slice(i, i + 12)}”.`);
      i += m[0].length;
      return m[0].replace(/\\(.)/g, '$1');
    };
    for (;;) {
      const ch = s[i];
      if (ch === '*') {
        i++;
        any = true;
      } else if (ch && /[\w-]/.test(ch) && !any) {
        c.tag = ident().toLowerCase();
        any = true;
      } else if (ch === '#') {
        i++;
        c.id = ident();
        any = true;
      } else if (ch === '.') {
        i++;
        c.classes.push(ident());
        any = true;
      } else if (ch === '[') {
        const m = /^\[\s*([^\s~|^$*=\]]+)\s*(?:([~|^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]+))\s*(i)?\s*)?\]/.exec(s.slice(i));
        if (!m) throw new SelectorError(`Kea can’t read the attribute test in “${s}”.`);
        i += m[0].length;
        c.attrs.push({ name: m[1].toLowerCase(), op: m[2] || '', value: m[3] ?? m[4] ?? m[5] ?? '', ci: !!m[6] });
        any = true;
      } else if (ch === ':') {
        i++;
        if (s[i] === ':') i++;
        const name = ident().toLowerCase();
        let arg = null;
        if (s[i] === '(') {
          let depth = 0;
          const start = i + 1;
          for (; i < s.length; i++) {
            if (s[i] === '(') depth++;
            else if (s[i] === ')' && --depth === 0) break;
          }
          arg = s.slice(start, i).trim();
          i++;
        }
        if (!['first-child', 'last-child', 'only-child', 'nth-child', 'nth-last-child', 'nth-of-type', 'first-of-type', 'last-of-type', 'not', 'empty'].includes(name)) throw new SelectorError(`Kea’s page reader doesn’t know “:${name}”.`);
        c.pseudos.push({ name, arg: name === 'not' ? parseSelector(arg) : arg });
        any = true;
      } else break;
    }
    if (!any) throw new SelectorError(`Kea can’t read the selector “${s}”.`);
    return c;
  };
  while (i < s.length) {
    while (s[i] === ' ' || s[i] === '\n' || s[i] === '\t') i++;
    if (i >= s.length) break;
    const ch = s[i];
    if (ch === ',') {
      if (!parts.length) throw new SelectorError(`Kea can’t read the selector “${s}”.`);
      groups.push(parts);
      parts = [];
      comb = ' ';
      i++;
      continue;
    }
    if (ch === '>' || ch === '+' || ch === '~') {
      if (!parts.length || comb !== ' ') throw new SelectorError(`Kea can’t read the selector “${s}”.`);
      comb = ch;
      i++;
      continue;
    }
    parts.push({ c: readCompound(), comb: parts.length ? comb : null });
    comb = ' ';
  }
  if (!parts.length || comb !== ' ') throw new SelectorError(`Kea can’t read the selector “${s}”.`);
  groups.push(parts);
  return groups;
}

function nth(expr, pos) {
  const e = String(expr || '').replace(/\s+/g, '').toLowerCase();
  if (e === 'odd') return pos % 2 === 1;
  if (e === 'even') return pos % 2 === 0;
  const m = /^([+-]?\d*)n([+-]\d+)?$/.exec(e);
  if (!m) return pos === Number(e);
  const a = m[1] === '' || m[1] === '+' ? 1 : m[1] === '-' ? -1 : Number(m[1]);
  const b = Number(m[2] || 0);
  if (a === 0) return pos === b;
  return (pos - b) / a >= 0 && (pos - b) % a === 0;
}

function matchCompound(el, c) {
  if (c.tag !== '*' && el.tag.toLowerCase() !== c.tag) return false;
  if (c.id !== null && el.attrs.id !== c.id) return false;
  if (c.classes.length) {
    const cls = String(el.attrs.class || '').split(/\s+/);
    if (!c.classes.every((x) => cls.includes(x))) return false;
  }
  for (const a of c.attrs) {
    if (!Object.prototype.hasOwnProperty.call(el.attrs, a.name)) return false;
    let v = String(el.attrs[a.name]);
    let w = a.value;
    if (a.ci) {
      v = v.toLowerCase();
      w = w.toLowerCase();
    }
    if (a.op === '=' && v !== w) return false;
    if (a.op === '^=' && !(w && v.startsWith(w))) return false;
    if (a.op === '$=' && !(w && v.endsWith(w))) return false;
    if (a.op === '*=' && !(w && v.includes(w))) return false;
    if (a.op === '~=' && !v.split(/\s+/).includes(w)) return false;
    if (a.op === '|=' && !(v === w || v.startsWith(`${w}-`))) return false;
  }
  for (const p of c.pseudos) {
    const sibs = el.parent ? elements(el.parent) : [el];
    const idx = sibs.indexOf(el);
    const same = sibs.filter((x) => x.tag === el.tag);
    const sidx = same.indexOf(el);
    if (p.name === 'first-child' && idx !== 0) return false;
    if (p.name === 'last-child' && idx !== sibs.length - 1) return false;
    if (p.name === 'only-child' && sibs.length !== 1) return false;
    if (p.name === 'nth-child' && !nth(p.arg, idx + 1)) return false;
    if (p.name === 'nth-last-child' && !nth(p.arg, sibs.length - idx)) return false;
    if (p.name === 'nth-of-type' && !nth(p.arg, sidx + 1)) return false;
    if (p.name === 'first-of-type' && sidx !== 0) return false;
    if (p.name === 'last-of-type' && sidx !== same.length - 1) return false;
    if (p.name === 'empty' && (el.children || []).some((x) => isEl(x) || (x.text || '').trim())) return false;
    if (p.name === 'not' && p.arg.some((g) => g.length === 1 && matchCompound(el, g[0].c))) return false;
  }
  return true;
}

function matchParts(el, parts, k) {
  if (!matchCompound(el, parts[k].c)) return false;
  if (k === 0) return true;
  const comb = parts[k].comb;
  if (comb === '>') return !!el.parent && el.parent.tag !== '#root' && matchParts(el.parent, parts, k - 1);
  if (comb === ' ') {
    for (let p = el.parent; p && p.tag !== '#root'; p = p.parent) if (matchParts(p, parts, k - 1)) return true;
    return false;
  }
  const sibs = el.parent ? elements(el.parent) : [];
  const idx = sibs.indexOf(el);
  if (comb === '+') return idx > 0 && matchParts(sibs[idx - 1], parts, k - 1);
  for (let j = idx - 1; j >= 0; j--) if (matchParts(sibs[j], parts, k - 1)) return true;
  return false;
}

/** Every element under `node` matching the selector, in document order. Throws SelectorError for one it can't read. */
function selectAll(node, selector) {
  const groups = typeof selector === 'string' ? parseSelector(selector) : selector;
  const out = [];
  for (const el of walk(node)) if (groups.some((parts) => matchParts(el, parts, parts.length - 1))) out.push(el);
  return out;
}
const selectOne = (node, selector) => selectAll(node, selector)[0] || null;

/** Resolve a link against the page's address (and its <base>), or '' when it isn't http(s). */
function absolute(href, base) {
  try {
    const u = new URL(String(href || '').trim(), base);
    return /^https?:$/.test(u.protocol) ? u.href : '';
  } catch {
    return '';
  }
}
const baseOf = (root, url) => {
  const b = selectOne(root, 'base[href]');
  return (b && absolute(b.attrs.href, url)) || url;
};

/** What a field reads from an element: its text, an attribute (links and images made absolute) or its inner HTML. */
function valueOf(el, attribute, base) {
  const a = String(attribute || 'text').trim().toLowerCase();
  if (!a || a === 'text') return squeeze(textOf(el));
  if (a === 'html') return serialize(el, true);
  const v = el.attrs[a];
  if (v === undefined) return '';
  if (/^(href|src|action|poster|data-src|data-href|cite)$/.test(a)) return absolute(v, base) || v;
  if (a === 'srcset') return absolute(String(v).split(',')[0].trim().split(/\s+/)[0], base);
  return v;
}

function serialize(node, inner = false) {
  if (node.text !== undefined) return node.raw ? node.text : node.text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const kids = (node.children || []).map((c) => serialize(c)).join('');
  if (inner || node.tag === '#root') return kids;
  const attrs = Object.entries(node.attrs || {})
    .map(([k, v]) => ` ${k}="${String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`)
    .join('');
  return VOID.has(node.tag) ? `<${node.tag}${attrs}>` : `<${node.tag}${attrs}>${kids}</${node.tag}>`;
}

/**
 * CSS extraction: `fields` is [{ field, selector, attribute, many }]. With `each` (a selector for one record, e.g.
 * ".product"), each match is one item and the fields' selectors are read inside it; without, the page is one item.
 * A field with many: true gives a list. Returns { items, missing: fields that matched nothing anywhere }.
 */
function extract(html, url, { each = '', fields = [] } = {}) {
  const root = typeof html === 'string' ? parse(html) : html;
  const base = baseOf(root, url);
  const list = (fields || []).filter((f) => f && String(f.field || '').trim() && String(f.selector || '').trim());
  // (Checked up front, so a typo says which field it was in.)
  const self = (f) => String(f.selector).trim() === ':scope';
  for (const f of list) {
    if (self(f)) continue;
    try {
      parseSelector(f.selector);
    } catch (e) {
      throw new SelectorError(`Field “${f.field}”: ${e.message}`);
    }
  }
  const scopes = String(each || '').trim() ? selectAll(root, each) : [root];
  const seen = new Set();
  const items = scopes.map((scope) => {
    const out = {};
    for (const f of list) {
      // (":scope": the record itself, e.g. an attribute on each .product.)
      const hits = self(f) ? (scope.tag === '#root' ? [] : [scope]) : selectAll(scope, f.selector);
      if (hits.length) seen.add(f.field);
      const many = f.many === true || f.many === 'yes' || f.many === 'true';
      out[String(f.field).trim()] = many ? hits.map((h) => valueOf(h, f.attribute, base)).filter((v) => v !== '') : hits.length ? valueOf(hits[0], f.attribute, base) : '';
    }
    return out;
  });
  return { items, missing: list.map((f) => f.field).filter((f) => !seen.has(f)) };
}

/** A table as rows: the header row's cells name the columns (Column 1… when there's none). */
function tableRows(html, url, selector = '') {
  const root = typeof html === 'string' ? parse(html) : html;
  const tables = selectAll(root, String(selector || '').trim() || 'table');
  const table = tables.find((t) => t.tag === 'table') || (tables[0] && selectOne(tables[0], 'table')) || tables[0];
  if (!table) return { rows: [], columns: [] };
  // Rows of this table only (not of a table nested in a cell).
  const rows = [];
  const visit = (n) => {
    for (const c of elements(n)) {
      if (c.tag === 'table') continue;
      if (c.tag === 'tr') rows.push(c);
      else visit(c);
    }
  };
  visit(table);
  const cells = (tr) => elements(tr).filter((c) => c.tag === 'td' || c.tag === 'th');
  if (!rows.length) return { rows: [], columns: [] };
  const theadRow = rows.find((r) => r.parent && r.parent.tag === 'thead');
  const headRow = theadRow || (cells(rows[0]).every((c) => c.tag === 'th') ? rows[0] : null);
  const width = Math.max(...rows.map((r) => cells(r).reduce((n, c) => n + (Number(c.attrs.colspan) || 1), 0)));
  const columns = [];
  const used = new Map();
  for (let k = 0; k < width; k++) {
    let name = '';
    if (headRow) {
      let at = 0;
      for (const c of cells(headRow)) {
        const span = Number(c.attrs.colspan) || 1;
        if (k >= at && k < at + span) name = squeeze(textOf(c));
        at += span;
      }
    }
    name = name || `Column ${k + 1}`;
    const n = (used.get(name) || 0) + 1;
    used.set(name, n);
    columns.push(n > 1 ? `${name} ${n}` : name);
  }
  const base = baseOf(root, url);
  const out = [];
  for (const r of rows) {
    if (r === headRow) continue;
    const cs = cells(r);
    if (!cs.length) continue;
    const row = {};
    let at = 0;
    for (const c of cs) {
      const span = Number(c.attrs.colspan) || 1;
      const a = selectOne(c, 'a[href]');
      for (let s = 0; s < span && at < columns.length; s++, at++) row[columns[at]] = squeeze(textOf(c));
      if (a && !row.link) row.link = absolute(a.attrs.href, base);
    }
    if (Object.values(row).some((v) => v)) out.push(row);
  }
  return { rows: out, columns };
}

/** Every link on the page: { text, url }, made absolute, one per address. */
function links(html, url) {
  const root = typeof html === 'string' ? parse(html) : html;
  const base = baseOf(root, url);
  const seen = new Map();
  for (const a of selectAll(root, 'a[href]')) {
    const u = absolute(a.attrs.href, base);
    if (u && !seen.has(u)) seen.set(u, { text: squeeze(textOf(a)).slice(0, 300) || a.attrs.title || a.attrs['aria-label'] || '', url: u });
  }
  return [...seen.values()];
}

/** The page's title, description and Open Graph / Twitter tags, and its JSON-LD blocks (parsed). */
function metadata(html, url) {
  const root = typeof html === 'string' ? parse(html) : html;
  const meta = {};
  const title = selectOne(root, 'title');
  if (title) meta.title = squeeze(textOf(title));
  for (const m of selectAll(root, 'meta[content]')) {
    const k = String(m.attrs.property || m.attrs.name || m.attrs.itemprop || '').trim();
    if (k && !(k in meta)) meta[k] = m.attrs.content;
  }
  const canon = selectOne(root, 'link[rel=canonical][href]');
  if (canon) meta.canonical = absolute(canon.attrs.href, url);
  const jsonld = [];
  for (const s of selectAll(root, 'script[type]')) {
    if (!/ld\+json/i.test(s.attrs.type)) continue;
    try {
      const j = JSON.parse(s.children.map((c) => c.text || '').join('').trim());
      for (const one of Array.isArray(j) ? j : j && Array.isArray(j['@graph']) ? j['@graph'] : [j]) if (one && typeof one === 'object') jsonld.push(one);
    } catch {}
  }
  return { meta, jsonld };
}

/** The page as readable text (no scripts, styles or head), with its title. */
function pageText(html) {
  const root = typeof html === 'string' ? parse(html) : html;
  const t = selectOne(root, 'title');
  const body = selectOne(root, 'body') || root;
  return { title: t ? squeeze(textOf(t)) : '', text: readable(body) };
}

module.exports = { parse, decode, selectAll, selectOne, parseSelector, SelectorError, textOf, readable, extract, tableRows, links, metadata, pageText, absolute, serialize };
