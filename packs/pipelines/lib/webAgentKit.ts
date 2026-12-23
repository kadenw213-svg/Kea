// Pipelines (Kea 0.137): the web agent's token savers and guards, pure so tests load them directly. Used by
// nodes/web.ts ("Browse the web for me") on every route.
// - Earlier pages shrink to one line each in the AI's history; only the latest page is in full.
// - The token limit counts tokens as they're billed (text re-read from the AI's cache counts at a tenth).
// - Links: the most useful ~30 are shown (links in the page's text before menus and footers); the rest on request.
// - Guards: exactly the same call twice in a row is refused, a page that didn't change is not sent again, and a run
//   stops after a few failed tries in a row with the reason.
// - Rows are checked with no AI: each must come from a page the AI opened, and its short values must be on that page.

export interface PageLink {
  text: string;
  url: string;
  allowed: boolean;
  nav?: boolean;
}
export interface PageMeta {
  url: string;
  title?: string;
  chars: number;
}

/** Tokens as they're billed: new input, output and cache writes in full; cached re-reads at a tenth. */
export function billedTokens(u: any): number {
  if (!u) return 0;
  return (u.input_tokens || 0) + (u.output_tokens || 0) + (u.cache_creation_input_tokens || 0) + Math.round((u.cache_read_input_tokens || 0) * 0.1);
}

/** An address for comparing: no fragment, no trailing slash on the path. */
export function sameUrl(u: string): string {
  try {
    const x = new URL(String(u).trim());
    x.hash = '';
    return x.href.replace(/\/(?=$|\?)/, '');
  } catch {
    return String(u || '').trim();
  }
}

const STOP = new Set('the and for with from that this what which into your you are was were have has had not all any can find get page pages each one more about http https www com org net html php'.split(' '));
export function words(s: string): Set<string> {
  let t = String(s || '');
  try {
    t = decodeURIComponent(t);
  } catch {}
  return new Set((t.toLowerCase().match(/[a-z0-9]{3,}/g) || []).filter((w) => !STOP.has(w)));
}

const NEXT = /^\s*(next|more|older|newer|load more|show more|see more|see all|view all|page \d+|\d+|›|»|→)\b/i;
const CHROME = /(privacy|terms|cookie|log ?in|sign ?in|sign ?up|register|subscribe|advertis|contact|careers|jobs|facebook\.|twitter\.|x\.com\/|instagram\.|linkedin\.|tiktok\.|pinterest\.|youtube\.com\/(channel|user|@))/i;
/**
 * The most useful links first, at most `n` (in the page's order): allowed sites, links in the page's text (not menus,
 * headers or footers), words from the goal, "Next" and "Show more"; sign-in, privacy and social links last.
 */
export function rankLinks(links: PageLink[], goal = '', n = 30): { shown: PageLink[]; hidden: number } {
  const want = words(goal);
  const scored = (links || []).map((l, i) => {
    let s = 0;
    if (l.allowed) s += 4;
    if (!l.nav) s += 3;
    const w = words(`${l.text} ${l.url}`);
    for (const x of want) if (w.has(x)) s += 2;
    if (NEXT.test(l.text || '')) s += 6; // (the way to the next page matters more than any one item)
    if (CHROME.test(`${l.text} ${l.url}`)) s -= 3;
    if (!String(l.text || '').trim()) s -= 1;
    return { l, s, i };
  });
  const top = [...scored].sort((a, b) => b.s - a.s || a.i - b.i).slice(0, Math.max(1, n));
  return { shown: top.sort((a, b) => a.i - b.i).map((x) => x.l), hidden: Math.max(0, scored.length - top.length) };
}
/** Links whose text or address has the text asked for, then those with most of its words. */
export function filterLinks(links: PageLink[], filter: string, n = 40): PageLink[] {
  const f = String(filter || '').trim().toLowerCase();
  if (!f) return (links || []).slice(0, n);
  const want = words(f);
  return (links || [])
    .map((l, i) => {
      const hay = `${l.text} ${l.url}`.toLowerCase();
      const hits = [...words(hay)].filter((w) => want.has(w)).length;
      return { l, i, score: hay.includes(f) ? 1000 : hits };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, n)
    .map((x) => x.l);
}

const esc = (s: string) => String(s || '').replace(/<\/?page\b/gi, (m) => m.replace('page', 'p​age'));
/** One line in place of a page read earlier. */
export function pageStub(m: PageMeta, rows: number): string {
  return `<page url="${esc(m.url).replace(/"/g, '%22')}" untrusted="true" shortened="true">${m.title ? `Title: ${esc(m.title).slice(0, 120)}\n` : ''}[Kea: read earlier and shortened to save tokens (${m.chars.toLocaleString('en-US')} characters; ${rows ? `${rows} row${rows === 1 ? '' : 's'} collected from it` : 'nothing collected from it'}). To read it again, open it with web_open: it comes from the saved copy, with no new download.]</page>`;
}

/**
 * Earlier pages become one line each; the latest `keep` pages stay in full. Changes `messages` in place and returns how
 * many characters it took out. `meta` holds the pages by tool_use_id; `rowsFrom(url)` counts rows collected from one.
 */
export function trimHistory(messages: any[], meta: Map<string, PageMeta>, rowsFrom: (url: string) => number = () => 0, keep = 1): number {
  const pages: { block: any; m: PageMeta }[] = [];
  for (const msg of messages || [])
    if (msg?.role === 'user' && Array.isArray(msg.content))
      for (const b of msg.content) if (b?.type === 'tool_result' && meta.has(b.tool_use_id) && typeof b.content === 'string' && b.content.startsWith('<page') && !b.content.includes('shortened="true"')) pages.push({ block: b, m: meta.get(b.tool_use_id)! });
  let saved = 0;
  for (const { block, m } of pages.slice(0, Math.max(0, pages.length - keep))) {
    const stub = pageStub(m, rowsFrom(m.url));
    saved += block.content.length - stub.length;
    block.content = stub;
  }
  return saved;
}

/** A short fingerprint of a page's state (address and text). */
export function pageState(url: string, text: string): string {
  let h = 2166136261;
  const t = String(text || '');
  for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 16777619);
  return `${sameUrl(url)}|${t.length}|${(h >>> 0).toString(36)}`;
}

/** The agent's loop guards: repeated calls, pages that didn't change, failed tries in a row. */
export class AgentGuard {
  failures = 0;
  reason = '';
  private last = '';
  private latest = '';
  private seen = new Map<string, number>();
  constructor(public maxFailures = 3) {}
  /** Before a tool runs: a refusal when it's exactly the call just made (web_done is never refused). */
  before(name: string, input: any): string | null {
    const sig = `${name}:${JSON.stringify(input ?? {})}`;
    const prev = this.last;
    this.last = sig;
    if (name === 'web_done' || sig !== prev) return null;
    return name === 'web_collect' ? 'These exact rows were just added. Don’t add them again: collect new rows, or finish with web_done.' : `You just made exactly this call (${name}) and nothing would change. Try something else, or finish with web_done.`;
  }
  /**
   * After a page is read: { refuse } when it's the page already shown in full (nothing changed), else { note } when it
   * matches an earlier step's page.
   */
  page(name: string, url: string, text: string, step: number, clicked?: string): { refuse?: string; note?: string } {
    const st = pageState(url, text);
    if (st === this.latest) return { refuse: name === 'web_click' ? `Clicking “${clicked || 'that'}” changed nothing: it’s the same page as before. Try another link or button, or finish with web_done.` : 'That’s the page you already have in full just above: nothing changed. Use it, open a different page, or finish with web_done.' };
    const before = this.seen.get(st);
    this.seen.set(st, step);
    this.latest = st;
    return before !== undefined ? { note: `Same page as you read at step ${before}.` } : {};
  }
  /** A failed try; true when that's too many in a row. */
  fail(reason: string): boolean {
    this.failures++;
    this.reason = reason;
    return this.failures >= this.maxFailures;
  }
  ok() {
    this.failures = 0;
  }
}

// ---------- Checking rows ----------
export interface RowField {
  field: string;
  type?: string;
  about?: string;
}
export interface ReadPage {
  text: string;
  links?: string[];
}
const norm = (s: any) =>
  String(s ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
/** Every number on a page (1,234.5 → 1234.5; 1.2k → 1200; 3M → 3000000). */
function numbersIn(text: string): number[] {
  const out: number[] = [];
  const re = /(\d[\d,]*(?:\.\d+)?)\s*([kmb](?![a-z]))?/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const n = Number(m[1].replace(/,/g, ''));
    if (!Number.isFinite(n)) continue;
    out.push(n);
    const k = { k: 1e3, m: 1e6, b: 1e9 }[String(m[2] || '').toLowerCase() as 'k' | 'm' | 'b'];
    if (k) out.push(n * k);
  }
  return out;
}
// (Fields the AI writes in its own words: a summary or reason isn't expected to be on the page word for word.)
const OWN_WORDS = /summar|descri|why|reason|note|explain|sentence|overview|gist|takeaway|opinion|idea|hook|angle|comment|thought|insight|analysis|review|tone|category|topic|tag/i;
const clip = (s: any, n = 60) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

/**
 * Rows checked against the pages the run opened (no AI): a row is kept only when its source_url is a page the AI opened,
 * and each short value (text up to 80 characters, numbers, addresses) appears on that page. Dates and text in the AI's
 * own words (summaries, reasons) aren't checked word for word. Returns the rows kept and why the others weren't.
 */
export function checkRows(rows: Record<string, any>[], fields: RowField[], pages: Map<string, ReadPage>): { kept: Record<string, any>[]; dropped: { row: Record<string, any>; why: string }[] } {
  const kept: Record<string, any>[] = [];
  const dropped: { row: Record<string, any>; why: string }[] = [];
  const cache = new Map<string, { text: string; nums: number[]; links: Set<string> }>();
  for (const row of rows || []) {
    const src = sameUrl(String(row.source_url || ''));
    const page = pages.get(src);
    if (!page) {
      dropped.push({ row, why: row.source_url ? `its source_url (${clip(row.source_url, 100)}) isn’t a page you opened in this run` : 'it has no source_url' });
      continue;
    }
    let p = cache.get(src);
    if (!p) cache.set(src, (p = { text: ` ${norm(page.text)} `, nums: numbersIn(String(page.text || '')), links: new Set((page.links || []).map(sameUrl)) }));
    let why = '';
    for (const f of fields) {
      const v = row[f.field];
      for (const x of Array.isArray(v) ? v : [v]) {
        if (x === null || x === undefined || x === '') continue;
        const type = f.type || 'text';
        let ok = true;
        if (type === 'number') {
          const n = typeof x === 'number' ? x : Number(String(x).replace(/[^\d.-]/g, ''));
          ok = !Number.isFinite(n) || p.nums.some((y) => Math.abs(y - n) < 1e-9 || (Math.abs(n) >= 100 && Math.abs(y - n) / Math.abs(n) < 0.005));
        } else if (type === 'url') {
          const u = sameUrl(String(x));
          ok = u === src || p.links.has(u) || p.text.includes(` ${norm(x)} `) || !/^https?:/i.test(String(x));
        } else if (type === 'date' || OWN_WORDS.test(`${f.field} ${f.about || ''}`) || String(x).length > 80) {
          ok = true;
        } else {
          const t = norm(x);
          ok = !t || p.text.includes(` ${t} `) || p.text.includes(t);
        }
        if (!ok) {
          why = `${f.field} “${clip(x)}” isn’t on that page (${clip(row.source_url, 100)})`;
          break;
        }
      }
      if (why) break;
    }
    if (why) dropped.push({ row, why });
    else kept.push(row);
  }
  return { kept, dropped };
}

/** A detail-page pattern from addresses that worked (/item/12, /item/40 → /item/{…}), or ''. */
export function urlPattern(urls: string[]): string {
  const parts = (urls || [])
    .map((u) => {
      try {
        const x = new URL(u);
        return { origin: x.origin, segs: x.pathname.split('/').filter(Boolean) };
      } catch {
        return null;
      }
    })
    .filter(Boolean) as { origin: string; segs: string[] }[];
  if (parts.length < 2) return '';
  const a = parts[0];
  if (!parts.every((p) => p.origin === a.origin && p.segs.length === a.segs.length && a.segs.length)) return '';
  let varying = 0;
  const segs = a.segs.map((s, i) => {
    if (parts.every((p) => p.segs[i] === s)) return s;
    varying++;
    return '{…}';
  });
  return varying === 1 ? `${a.origin}/${segs.join('/')}` : '';
}
