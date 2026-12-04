// Context cards and the scout, the parts that don't touch the window (plan: plans/kea/study-teach-context-perf-plan.md
// §9, phase 1). Everything here is plain functions so the tests and the AI quality check (scripts/ai-eval/scout.mjs)
// run exactly what Kea runs; src/lib/contextCards.ts connects it to the open file, the context folder and the AI.
//
// - A card is a small Markdown note (at most CARD_MAX characters): a title, a one-line summary, links to other cards,
//   where its facts come from, and a short body.
//   - Map cards are built here without any AI, from the document's own parts (one per part, the same numbering as
//     read_document) and from a context folder's files (one per file). They're internal: nothing about them is shown.
//   - Knowledge cards are written by the main model with save_card: working knowledge about the material (its
//     structure, decisions about the content, where things are).
// - The directory lists every card in one line each. It's the guard against missed context: the main model always
//   sees that something exists, so it can open it.
// - The scout is a quick model that reads the directory, opens cards and parts, searches, and answers with the refs
//   that matter for the request. Kea then builds the context pack itself from the real text (the scout never writes
//   the content the main model reads, so it can't change it).
import { partsOf, words } from './docParts';

export const CARD_MAX = 1_500; // characters in one card, as written to disk
export const DIR_MAX = 8_000; // characters of the directory given to the AI
export const SCOUT_OVER = 20_000; // default: the scout runs only when the material in reach is longer than this
export const PACK_MAX = 6_000; // default: characters in the context pack
export const SCOUT_MODEL = 'claude-haiku-5-5';
export const SCOUT_STEPS = 6; // tool rounds before the scout must answer

export type CardKind = 'part' | 'file' | 'knowledge';
export interface Card {
  /** p3 (part 3 of the open document), f-<name> (a file in the context folder), k-<name> (a knowledge card). */
  id: string;
  kind: CardKind;
  title: string;
  summary: string;
  links: string[];
  /** Where its facts come from, in words the AI can act on ("read_document({parts: [3]})"). */
  source: string;
  body: string;
  /** Knowledge cards: a fingerprint of the parts they came from, to tell when those changed. */
  sourceHash?: string;
  /** The parts a knowledge card came from (numbers, as read_document counts them). */
  sourceParts?: number[];
  /** Knowledge cards: the file those parts are in (its key), since a folder's cards cover several files. */
  doc?: string;
  updated?: string;
  /** Set when the card's source changed since it was written. */
  stale?: boolean;
}

const oneLine = (s: string) => String(s || '').replace(/\s+/g, ' ').trim();
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
/** A short, stable fingerprint (not for security: to tell whether text changed). */
export function hashOf(s: string): string {
  let a = 0x811c9dc5;
  let b = 7;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = (Math.imul(b, 31) + c) | 0;
  }
  return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}${s.length.toString(36)}`;
}
/** "Week 3/Lab notes.md" → "week-3-lab-notes-md" (ids are short, lower case, and safe as file names). */
export const slug = (s: string, n = 40) =>
  oneLine(s)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, n)
    .replace(/-+$/, '') || 'card';
export const validId = (id: string) => /^[a-z0-9][a-z0-9-]{0,59}$/.test(id);

// ---------- One card as Markdown ----------

/** A card as its Markdown file: the title, a few "Key: value" lines, a blank line, then the body. */
export function cardText(c: Card): string {
  const head = [`# ${oneLine(c.title)}`, `Summary: ${oneLine(c.summary)}`];
  if (c.links.length) head.push(`Links: ${c.links.join(', ')}`);
  if (c.source) head.push(`Source: ${oneLine(c.source)}`);
  if (c.sourceParts?.length) head.push(`Parts: ${c.sourceParts.join(', ')}`);
  if (c.doc) head.push(`File: ${oneLine(c.doc)}`);
  if (c.sourceHash) head.push(`Hash: ${c.sourceHash}`);
  if (c.updated) head.push(`Updated: ${c.updated}`);
  return `${head.join('\n')}\n\n${String(c.body || '').trim()}\n`;
}

/** Back from the Markdown (a hand-edited card still reads: unknown lines become part of the body). */
export function parseCard(id: string, text: string, kind: CardKind = 'knowledge'): Card {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const c: Card = { id, kind, title: id, summary: '', links: [], source: '', body: '' };
  let i = 0;
  if (/^#\s+/.test(lines[0] || '')) c.title = lines[i++].replace(/^#\s+/, '').trim();
  for (; i < lines.length; i++) {
    const m = /^(Summary|Links|Source|Parts|File|Hash|Updated):\s*(.*)$/.exec(lines[i]);
    if (!m) break;
    const v = m[2].trim();
    if (m[1] === 'Summary') c.summary = v;
    else if (m[1] === 'Links') c.links = v.split(/[,\s]+/).filter(validId);
    else if (m[1] === 'Source') c.source = v;
    else if (m[1] === 'Parts') c.sourceParts = v.split(/[,\s]+/).map(Number).filter((n) => Number.isInteger(n) && n > 0);
    else if (m[1] === 'File') c.doc = v;
    else if (m[1] === 'Hash') c.sourceHash = v;
    else c.updated = v;
  }
  c.body = lines.slice(i).join('\n').trim();
  return c;
}

/** The card cut to fit CARD_MAX (the title, summary and links first; the body gives way). */
export function capCard(c: Card): Card {
  const out: Card = { ...c, title: clip(oneLine(c.title), 120), summary: clip(oneLine(c.summary), 240), links: [...new Set(c.links.filter(validId))].slice(0, 12), source: clip(oneLine(c.source), 200) };
  const room = CARD_MAX - cardText({ ...out, body: '' }).length;
  out.body = room > 20 ? clip(String(c.body || '').trim(), room) : '';
  return out;
}

// ---------- Map cards (no AI) ----------

export interface Part {
  title: string;
  text: string;
}
/** The open document's parts, numbered as read_document numbers them. */
export const docParts = (sections: { label: string; text: string }[]): Part[] => partsOf(sections);

/** A short excerpt: the first sentence or so, on one line. */
export const excerpt = (text: string, n = 160) => clip(oneLine(text), n);

/** One map card per part of the open document: its title, an excerpt, its neighbours, and how to read it whole. */
export function partCards(parts: Part[]): Card[] {
  return parts.map((p, i) => {
    const n = i + 1;
    const links = [i > 0 ? `p${n - 1}` : '', i < parts.length - 1 ? `p${n + 1}` : ''].filter(Boolean);
    // (A part starts with its own heading: the excerpt starts after it, so it says something new.)
    const t = oneLine(p.text);
    const title = oneLine(p.title);
    const rest = title && t.startsWith(title) && t.length > title.length + 20 ? t.slice(title.length).trim() : t;
    return capCard({
      id: `p${n}`,
      kind: 'part',
      title: `Part ${n}: ${title}`,
      summary: excerpt(rest),
      links,
      source: `read_document({parts: [${n}]}), ${words(p.text).toLocaleString('en-US')} words`,
      body: excerpt(rest, 700),
      sourceHash: hashOf(p.text)
    });
  });
}

/** A file in a context folder, as the folder map knows it. `head`: the first lines of a text file. */
export interface FolderFile {
  rel: string;
  size: number;
  mtime: number;
  head?: string;
  /** Characters of text in it (exact for text files, estimated for the others). */
  chars: number;
  hash: string;
}
const TEXT_EXT = /\.(md|txt|csv|tsv|json|html?)$/i;
export const isTextFile = (name: string) => TEXT_EXT.test(name);
const extOf = (name: string) => (name.match(/\.([^.\\/]+)$/)?.[1] || '').toLowerCase();
/**
 * About how many characters of text a file holds, without opening it: text files are their size; Word, PDF, sheets
 * and slides hold much less text than their size (compressed XML, pictures, fonts). An estimate only, for the
 * threshold: never used to cut anything.
 */
export function estimateChars(name: string, size: number): number {
  const ext = extOf(name);
  const k = isTextFile(name) ? 1 : ext === 'docx' || ext === 'doc' ? 0.7 : ext === 'xlsx' || ext === 'xls' ? 1 : ext === 'pdf' ? 0.2 : ext === 'pptx' ? 0.05 : 0;
  return Math.min(60_000, Math.round(Math.max(0, size) * k)); // (read_project_file reads at most 60,000)
}
const KINDS: Record<string, string> = { docx: 'Word document', doc: 'Word document', pdf: 'PDF', xlsx: 'spreadsheet', xls: 'spreadsheet', csv: 'table (CSV)', tsv: 'table', pptx: 'slides', md: 'notes', txt: 'text', json: 'data', html: 'web page', htm: 'web page' };
const sizeWord = (b: number) => (b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : b >= 1e3 ? `${Math.round(b / 1e3)} KB` : `${b} bytes`);

/** The folder file's id: f-<its name>, unique among the folder's files. */
export function fileIds(rels: string[]): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<string>();
  for (const rel of rels) {
    const base = `f-${slug(rel, 44)}`;
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    out.set(rel, id);
  }
  return out;
}

/** One map card per file in the context folder: name, kind, size, and the first lines of a text file. */
export function fileCards(files: FolderFile[]): Card[] {
  const ids = fileIds(files.map((f) => f.rel));
  return files.map((f) =>
    capCard({
      id: ids.get(f.rel)!,
      kind: 'file',
      title: f.rel,
      summary: `${KINDS[extOf(f.rel)] || 'file'}, ${sizeWord(f.size)}${f.head ? `: ${excerpt(f.head, 120)}` : ''}`,
      links: [],
      source: `read_project_file({file: "${f.rel}"})`,
      body: f.head ? clip(f.head.trim(), 700) : '',
      sourceHash: f.hash
    })
  );
}

/**
 * The folder map brought up to date: a file whose size and date are unchanged keeps its entry; a changed one is read
 * again (`read`: its first lines for a text file, nothing for the others), and keeps its entry when its text is the
 * same. Returns the files and whether anything changed (so the cache is written only then).
 */
export async function refreshFolder(
  listed: { rel: string; size: number; mtime: number }[],
  cached: FolderFile[],
  read: (rel: string) => Promise<string | null>
): Promise<{ files: FolderFile[]; changed: boolean }> {
  const old = new Map(cached.map((f) => [f.rel, f]));
  let changed = listed.length !== cached.length;
  const files: FolderFile[] = [];
  for (const l of listed) {
    const had = old.get(l.rel);
    if (had && had.size === l.size && had.mtime === l.mtime) {
      files.push(had);
      continue;
    }
    let head: string | undefined;
    let hash = `${l.size}:${l.mtime}`;
    let chars = estimateChars(l.rel, l.size);
    if (isTextFile(l.rel)) {
      const text = await read(l.rel).catch(() => null);
      if (text != null) {
        head = text.slice(0, 700);
        hash = hashOf(text);
        chars = text.length;
      }
    }
    if (had && had.hash === hash) {
      files.push({ ...had, size: l.size, mtime: l.mtime });
      changed = true; // (the date moved: keep the new one so it isn't read again)
      continue;
    }
    changed = true;
    files.push({ rel: l.rel, size: l.size, mtime: l.mtime, chars, hash, ...(head ? { head } : {}) });
  }
  return { files, changed };
}

// ---------- Knowledge cards ----------

/** Whether a knowledge card's parts changed since it was written (then it's marked "may be out of date"). */
export function markStale(cards: Card[], parts: Part[], doc = ''): Card[] {
  return cards.map((c) => {
    if (c.kind !== 'knowledge' || !c.sourceParts?.length || !c.sourceHash) return c;
    if (c.doc && doc && c.doc !== doc) return c; // (parts of another file in the folder: not open, so not checked)
    const now = partsHash(parts, c.sourceParts);
    return now === c.sourceHash ? c : { ...c, stale: true };
  });
}
export const partsHash = (parts: Part[], nums: number[]) => hashOf(nums.map((n) => parts[n - 1]?.text ?? '').join('\u0000'));

const SECRET = /\b(password|passcode|pin|ssn|social security|account number|routing number|card number|cvv)\b/i;
/**
 * A knowledge card from save_card's input, checked: a title and body are required, nothing private, and it must fit
 * in a card (the AI is told to split a long one and link the halves, never to have it cut silently).
 */
export function knowledgeCard(input: { id?: string; title?: string; summary?: string; body?: string; links?: string[]; source_parts?: number[] }, parts: Part[], existing: Card[], today: string, doc = ''): Card {
  const title = oneLine(input.title || '');
  const body = String(input.body || '').trim();
  if (!title) throw new Error('Give the card a title.');
  if (!body) throw new Error('Write what the card should hold (body).');
  if (SECRET.test(`${title} ${input.summary || ''} ${body}`)) throw new Error('Cards can’t hold passwords, codes or account numbers. Leave that out.');
  const given = input.id ? String(input.id).toLowerCase() : '';
  if (given && !validId(given)) throw new Error('An id is lower-case letters, numbers and dashes (e.g. "k-thesis-plan").');
  if (given && /^(p\d+|f-.*)$/.test(given)) throw new Error('Map cards (p…, f-…) are kept by Kea itself; save your own as a new card (k-…) and link to them.');
  const id = given || uniqueId(`k-${slug(title, 40)}`, existing);
  const nums = Array.isArray(input.source_parts) ? input.source_parts.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= parts.length) : [];
  const card: Card = {
    id,
    kind: 'knowledge',
    title,
    summary: oneLine(input.summary || '') || excerpt(body, 160),
    links: Array.isArray(input.links) ? input.links.map((l) => String(l).toLowerCase()).filter(validId) : [],
    source: nums.length ? `parts ${nums.join(', ')} of the document` : 'what was worked out in the conversation',
    body,
    ...(nums.length ? { sourceParts: nums, sourceHash: partsHash(parts, nums), ...(doc ? { doc } : {}) } : {}),
    updated: today
  };
  const size = cardText(card).length;
  if (size > CARD_MAX) throw new Error(`Too long for one card (${size} characters, at most ${CARD_MAX}). Split it into two cards and link them.`);
  return card;
}
function uniqueId(base: string, existing: Card[]) {
  const taken = new Set(existing.map((c) => c.id));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

// ---------- The directory ----------

/** One line per card: [id] title: summary (→ links). */
export const dirLine = (c: Card, room = 110) => `[${c.id}] ${clip(oneLine(c.title), 80)}${c.summary && room > 0 ? `: ${clip(oneLine(c.summary), room)}` : ''}${c.links.length && c.kind === 'knowledge' ? ` (→ ${c.links.join(', ')})` : ''}${c.stale ? ' (may be out of date: its parts changed)' : ''}`;

/**
 * The directory: knowledge cards first (they're few and the most useful), then the document's parts, then the
 * folder's files. Kept under `max`: a long document's lines first get shorter excerpts (then titles only); when even
 * that won't fit, the rest is summed up in one line with how to see it (search or open_card), so nothing is hidden
 * without saying so.
 */
export function directory(cards: Card[], max = DIR_MAX): string {
  for (const room of [110, 60]) {
    const d = directoryAt(cards, max, room);
    if (!d.cut) return d.text;
  }
  return directoryAt(cards, max, 0).text;
}
function directoryAt(cards: Card[], max: number, room: number): { text: string; cut: boolean } {
  const groups: [string, Card[]][] = [
    ['Your notes on this material (knowledge cards)', cards.filter((c) => c.kind === 'knowledge')],
    ['The open document, by part', cards.filter((c) => c.kind === 'part')],
    ['The context folder’s files', cards.filter((c) => c.kind === 'file')]
  ];
  const out: string[] = [];
  let used = 0;
  let cut = false;
  for (const [head, list] of groups) {
    if (!list.length) continue;
    out.push(`## ${head}`);
    used += head.length + 4;
    for (let i = 0; i < list.length; i++) {
      // (Saved notes always keep their summary: they're few, and the summary is what they're for.)
      const l = dirLine(list[i], list[i].kind === 'knowledge' ? 110 : room);
      if (used + l.length + 1 > max) {
        const rest = list.slice(i);
        out.push(`… and ${rest.length} more (${rest[0].id} to ${rest[rest.length - 1].id}): search or open_card to see them.`);
        used += 80;
        cut = true;
        break;
      }
      out.push(l);
      used += l.length + 1;
    }
  }
  return { text: out.join('\n'), cut };
}
/** The directory's index.md, as kept beside knowledge cards (one line per card, for anyone reading the folder). */
export const indexMd = (cards: Card[]) => `# Kea's notes for its AI on this material\n\nOne line per card. Kea keeps these files; they never leave this PC through a shared folder.\n\n${cards.map((c) => dirLine(c)).join('\n')}\n`;

// ---------- The main model's card tools (their behaviour on the open file is in contextCards.ts) ----------

export const OPEN_CARD = {
  name: 'open_card',
  description:
    'Open cards from the directory of the material in reach (given with the request when the material is long): a part of the open document (p3: its title, an excerpt and how to read it whole), a file in the context folder (f-…), or a note saved with save_card (k-…). "index" gives the whole directory again. Read the full text (read_document parts, read_project_file) before quoting or editing it.',
  input_schema: { type: 'object' as const, properties: { ids: { type: 'array', items: { type: 'string' }, description: 'Card ids, e.g. ["p3", "k-thesis-plan"]' } }, required: ['ids'] }
};
export const SAVE_CARD = {
  name: 'save_card',
  description:
    'Keep working knowledge about this material for later conversations, as a small card (under 1,500 characters) listed in the directory from then on: what a part covers and where things are, the key terms, numbers, claims and sources and where each is stated, how the parts depend on each other, what was checked and found. One topic per card; link related cards (their ids) and give source_parts when it comes from particular parts, so it is marked out of date when they change. To change a card, save it again with its id. Not for anything about the person: their preferences, people, rules and decisions agreed with them go in update_file_notes or remember, where they can see and change them. Never anything private.',
  input_schema: {
    type: 'object' as const,
    properties: {
      title: { type: 'string', description: 'A short name, e.g. "Where each claim about counterpart funds is made"' },
      summary: { type: 'string', description: 'One line: what the card tells' },
      body: { type: 'string', description: 'The knowledge itself, in plain Markdown' },
      links: { type: 'array', items: { type: 'string' }, description: 'Related card ids (p3, f-…, k-…)' },
      source_parts: { type: 'array', items: { type: 'number' }, description: 'The parts of the open document it comes from' },
      id: { type: 'string', description: 'An existing card’s id, to replace it' }
    },
    required: ['title', 'body']
  }
};

/** open_card's answer: each card asked for (or the whole directory for "index"). */
export function openCards(cards: Card[], ids: unknown): string {
  const want: string[] = (Array.isArray(ids) ? ids : [ids]).map((x: any) => String(x || '').toLowerCase().trim()).filter(Boolean).slice(0, 10);
  if (!want.length) throw new Error('Name the cards to open (ids from the directory).');
  return want
    .map((id) => {
      if (id === 'index' || id === 'directory') return directory(cards) || '(There are no cards yet.)';
      const c = cards.find((x) => x.id === id);
      if (!c) return `[${id}] No card has that id. open_card(["index"]) lists them.`;
      return `[${c.id}]${c.stale ? ' (may be out of date: the parts it came from changed since)' : ''}\n${cardText(c)}`;
    })
    .join('\n\n');
}

// ---------- When the scout runs ----------

/** The scout runs only when it pays: the setting is on and the material in reach is longer than the threshold. */
export const shouldScout = (o: { on: boolean; size: number; over?: number }) => o.on && o.size > Math.max(0, Number(o.over ?? SCOUT_OVER) || SCOUT_OVER);
/** The material in reach: the open document plus (for a context folder) its files' text, in characters. */
export const materialSize = (docChars: number, files: { chars: number }[] = []) => Math.max(0, docChars || 0) + files.reduce((n, f) => n + Math.max(0, f.chars || 0), 0);

// ---------- Search (simple keywords, no AI) ----------

const STOP = new Set('the a an and or of to in on for with is are was were be this that it its as at by from my me i you your our we can do does how what which who why when where make fix about into than then there their them they not no yes all any each more most some such only also just like'.split(' '));
export const terms = (q: string) => [...new Set(oneLine(q).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1 && !STOP.has(w)))];
const stem = (w: string) => w.replace(/(ing|ed|es|s)$/, '');

/** Cards and parts that match the words, best first: [{ ref, title, snippet, score }]. */
export function search(query: string, cards: Card[], parts: Part[], limit = 8): { ref: string; title: string; snippet: string; score: number }[] {
  const ws = terms(query);
  if (!ws.length) return [];
  const score = (title: string, text: string) => {
    const t = title.toLowerCase();
    const b = text.toLowerCase();
    let s = 0;
    for (const w of ws) {
      const k = stem(w).length >= 3 ? stem(w) : w;
      if (t.includes(k)) s += 3;
      const hits = b.split(k).length - 1;
      if (hits) s += 1 + Math.min(4, Math.log2(1 + hits));
    }
    return s;
  };
  const snip = (text: string) => {
    const low = text.toLowerCase();
    const at = ws.map((w) => low.indexOf(stem(w).length >= 3 ? stem(w) : w)).filter((i) => i >= 0).sort((a, b) => a - b)[0] ?? 0;
    return clip(oneLine(text.slice(Math.max(0, at - 80), at + 220)), 240);
  };
  const hits: { ref: string; title: string; snippet: string; score: number }[] = [];
  parts.forEach((p, i) => {
    const s = score(p.title, p.text);
    if (s > 0) hits.push({ ref: `p${i + 1}`, title: `Part ${i + 1}: ${oneLine(p.title)}`, snippet: snip(p.text), score: s });
  });
  for (const c of cards) {
    if (c.kind === 'part') continue; // (the part itself was searched)
    const s = score(c.title, `${c.summary}\n${c.body}`);
    if (s > 0) hits.push({ ref: c.id, title: c.title, snippet: snip(`${c.summary} ${c.body}`), score: s });
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}

// ---------- The scout ----------

export const SCOUT_SYSTEM = `You gather context for another AI that is about to work on a person's request inside their document editor. That AI will see only what you choose (plus a one-line directory of everything), so your job is to find every piece of the material the request needs.

You get the request and the directory: one line per card. Cards are: parts of the open document (p1, p2, …), files in the person's context folder (f-…), and notes saved earlier about this material (k-…). Use the tools to look closer:
- search: keywords across all cards and the full text of every part. Search for the request's key terms, names, numbers and synonyms.
- read_card: open cards by id (a part's card shows an excerpt; a note shows all of it).
- read_part: read parts of the open document in full.

Then answer with JSON only, no other text:
{"pick": [{"ref": "p3", "why": "one line: what in it the request needs", "around": "optional: a few exact words from it to centre the excerpt on"}], "maybe": ["p7", {"ref": "f-notes-md", "around": "optional: exact words to show from it"}]}

Rules:
- Pick what the request needs to be done right: the passage being changed or asked about, anything it must stay consistent with (definitions, numbers, names, earlier claims, the thesis, instructions or rubric text, notes saved about the work), and anything the answer has to cite or quote.
- When the request changes or checks a number, name or fact, search for it (the old value too) and pick every other place that states it: summaries, conclusions, tables, abstracts, introductions. A fix that leaves a summary contradicting it is a wrong answer.
- When the passage describes other parts (a summary, reflection, conclusion, table of contents, cover letter, abstract), pick the parts it describes too, so its claims can be checked against them.
- Over-include on ties: missing context costs more than an extra item. When unsure whether something matters, pick it.
- Order picks by importance. Usually 1 to 6 picks.
- "maybe": other cards that could matter but probably don't (the other AI sees this list and can open them).
- For a request about the whole document (a full review, a summary, "check everything"), pick every part.
- Never answer the request yourself, and never write content: only choose.`;

export const SCOUT_TOOLS = [
  {
    name: 'search',
    description: 'Find cards and document parts containing these words (keywords, not a sentence). Returns refs with a snippet each.',
    input_schema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] }
  },
  {
    name: 'read_card',
    description: 'Open cards by id (from the directory or a search).',
    input_schema: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' } } }, required: ['ids'] }
  },
  {
    name: 'read_part',
    description: 'Read parts of the open document in full, by number (p3 is part 3).',
    input_schema: { type: 'object', properties: { parts: { type: 'array', items: { type: 'number' } } }, required: ['parts'] }
  }
];

/** What the scout works over. */
export interface ScoutWorld {
  cards: Card[];
  parts: Part[];
}
const READ_PART_MAX = 12_000; // characters of parts in one read_part answer

/** The scout's three tools, run against the cards and parts (no AI, no disk). */
export function scoutTool(world: ScoutWorld, name: string, input: any): string {
  if (name === 'search') {
    const hits = search(String(input?.query || ''), world.cards, world.parts);
    return hits.length ? hits.map((h) => `[${h.ref}] ${h.title}\n   ${h.snippet}`).join('\n') : 'Nothing matched those words. Try other words or open cards from the directory.';
  }
  if (name === 'read_card') {
    const ids: string[] = (Array.isArray(input?.ids) ? input.ids : [input?.ids]).map((x: any) => String(x || '').toLowerCase()).slice(0, 10);
    return ids.map((id) => {
      const c = world.cards.find((x) => x.id === id);
      return c ? `[${c.id}]${c.stale ? ' (may be out of date)' : ''}\n${cardText(c)}` : `[${id}] No card has that id.`;
    }).join('\n\n');
  }
  if (name === 'read_part') {
    const nums: number[] = (Array.isArray(input?.parts) ? input.parts : [input?.parts]).map((n: any) => Number(String(n).replace(/^p/i, ''))).filter((n: number) => n >= 1 && n <= world.parts.length);
    if (!nums.length) return `There are ${world.parts.length} parts (p1 to p${world.parts.length}).`;
    let left = READ_PART_MAX;
    const out: string[] = [];
    for (const n of nums) {
      const p = world.parts[n - 1];
      if (left <= 200) {
        out.push(`[p${n}] (not read: too much in one call; read it on its own)`);
        continue;
      }
      const t = p.text.length > left ? `${p.text.slice(0, left)}\n[… cut here]` : p.text;
      left -= t.length;
      out.push(`[p${n}] Part ${n}: ${oneLine(p.title)}\n${t}`);
    }
    return out.join('\n\n');
  }
  return `There's no tool called ${name}.`;
}

export interface ScoutPick {
  ref: string;
  why: string;
  around?: string;
}
export interface ScoutAnswer {
  pick: ScoutPick[];
  maybe: string[];
  /** Words to centre a "maybe" item's short excerpt on, by ref. */
  maybeAround?: Record<string, string>;
}
/** The scout's JSON answer (taken from the first { to the last }, so a stray sentence around it doesn't matter). */
export function parseScoutAnswer(text: string): ScoutAnswer | null {
  const s = String(text || '');
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try {
    const j = JSON.parse(s.slice(a, b + 1));
    const pick = (Array.isArray(j?.pick) ? j.pick : [])
      .map((p: any) => (typeof p === 'string' ? { ref: p, why: '' } : { ref: String(p?.ref || '').toLowerCase().trim(), why: oneLine(p?.why || ''), ...(p?.around ? { around: String(p.around) } : {}) }))
      .filter((p: ScoutPick) => p.ref);
    const maybe: string[] = [];
    const maybeAround: Record<string, string> = {};
    for (const x of Array.isArray(j?.maybe) ? j.maybe : []) {
      const ref = String((x && typeof x === 'object' ? x.ref : x) || '').toLowerCase().trim();
      if (!ref) continue;
      maybe.push(ref);
      if (x && typeof x === 'object' && x.around) maybeAround[ref] = String(x.around);
    }
    return Object.keys(maybeAround).length ? { pick, maybe, maybeAround } : { pick, maybe };
  } catch {
    return null;
  }
}

/** One model call, as Kea's AI or a test stub answers it. */
export type ScoutSend = (req: { system: string; messages: any[]; tools: typeof SCOUT_TOOLS }) => Promise<{ content?: any[]; usage?: any; stop_reason?: string; error?: string }>;

/** The scout's first message: the request, then the directory. */
export const scoutPrompt = (request: string, dir: string) => `The person's request:\n«${String(request || '').slice(0, 6000)}»\n\nThe directory:\n${dir}`;

/**
 * The scout's loop: up to SCOUT_STEPS rounds of tool calls, then its answer. Null when it failed or answered
 * nothing usable (the main model then works as it would without it, with the directory).
 */
export async function runScout(o: { request: string; world: ScoutWorld; directory: string; send: ScoutSend; stopped?: () => boolean; steps?: number }): Promise<{ answer: ScoutAnswer | null; usage: { input: number; output: number; cacheRead: number; cacheWrite: number }; calls: number; error?: string }> {
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const messages: any[] = [{ role: 'user', content: [{ type: 'text', text: scoutPrompt(o.request, o.directory) }] }];
  const steps = o.steps ?? SCOUT_STEPS;
  let calls = 0;
  for (let step = 0; step <= steps; step++) {
    if (o.stopped?.()) return { answer: null, usage, calls, error: 'stopped' };
    const r = await o.send({ system: SCOUT_SYSTEM, messages, tools: SCOUT_TOOLS }).catch((e: any) => ({ error: String(e?.message || e) }) as any);
    calls++;
    const u = r?.usage || {};
    usage.input += u.input_tokens || 0;
    usage.output += u.output_tokens || 0;
    usage.cacheRead += u.cache_read_input_tokens || 0;
    usage.cacheWrite += u.cache_creation_input_tokens || 0;
    if (r?.error || !Array.isArray(r?.content)) return { answer: null, usage, calls, error: r?.error || 'no answer' };
    messages.push({ role: 'assistant', content: r.content });
    const uses = r.content.filter((b: any) => b.type === 'tool_use');
    if (!uses.length || step === steps) {
      const text = r.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
      return { answer: parseScoutAnswer(text), usage, calls };
    }
    const results: any[] = uses.map((x: any) => ({ type: 'tool_result', tool_use_id: x.id, content: scoutTool(o.world, x.name, x.input) }));
    // (After the last round of looking, it's told to answer: the next turn's tool calls wouldn't be run.)
    if (step === steps - 1) results.push({ type: 'text', text: 'That was your last look. Answer now with the JSON only.' });
    messages.push({ role: 'user', content: results });
  }
  return { answer: null, usage, calls, error: 'no answer' };
}

// ---------- The context pack ----------

/** What a ref holds, for the pack (async: a folder file is read when it's picked). */
export type Resolve = (ref: string) => Promise<{ title: string; text: string; more: string } | null>;

/** A window of `text` about `n` characters long, centred on `around` when it's found; otherwise its start. */
export function windowOf(text: string, n: number, around?: string): { text: string; cut: boolean } {
  if (text.length <= n) return { text, cut: false };
  let start = 0;
  const key = around ? oneLine(around).toLowerCase().slice(0, 80) : '';
  if (key) {
    const at = text.toLowerCase().indexOf(key);
    if (at > 0) start = Math.max(0, Math.min(text.length - n, at - Math.floor(n / 3)));
  }
  // (Start and end on a word boundary.)
  if (start > 0) start = text.indexOf(' ', start) + 1 || start;
  let end = Math.min(text.length, start + n);
  if (end < text.length) end = text.lastIndexOf(' ', end) > start ? text.lastIndexOf(' ', end) : end;
  return { text: `${start > 0 ? '… ' : ''}${text.slice(start, end).trim()}${end < text.length ? ' …' : ''}`, cut: true };
}

/**
 * The context pack, built by Kea from the real text of what the scout picked, in its order: each item with its title,
 * why it was picked, and an excerpt. The budget is shared between the picks (at least MIN_ITEM each); what doesn't
 * fit, and the scout's "maybe" list, are named at the end so the main model can open them.
 */
const MIN_ITEM = 700;
/** A "maybe" item's glimpse: enough to see whether it matters (a summary line, a number) without the whole of it. */
const GLIMPSE = 360;
/** Share of the pack kept for the glimpses of "maybe" items (Kea 0.129: a summary left as "maybe" was a miss). */
const GLIMPSE_SHARE = 0.25;
export async function assemblePack(answer: ScoutAnswer, resolve: Resolve, max = PACK_MAX): Promise<{ text: string; included: string[]; left: string[] }> {
  const pickRefs = new Set(answer.pick.map((p) => p.ref));
  const glimpseRefs = [...new Set(answer.maybe)].filter((m) => !pickRefs.has(m)).slice(0, 12);
  const reserve = glimpseRefs.length ? Math.min(Math.floor(max * GLIMPSE_SHARE), glimpseRefs.length * (GLIMPSE + 80)) : 0;
  const main = await packPicks(answer, resolve, max - reserve);
  // Short excerpts of the "maybe" items (and picks that didn't fit), in the reserved room.
  const glimpses: string[] = [];
  const shown: string[] = [];
  let room = reserve + Math.max(0, max - reserve - main.text.length);
  for (const ref of main.left) {
    if (room < GLIMPSE / 2) break;
    const r = await resolve(ref).catch(() => null);
    if (!r) continue;
    const w = windowOf(r.text, Math.min(GLIMPSE, room - 60), answer.maybeAround?.[ref]);
    const block = `- [${ref}] ${oneLine(r.title)}: ${oneLine(w.text)}`;
    glimpses.push(block);
    shown.push(ref);
    room -= block.length + 1;
  }
  if (!glimpses.length) return main;
  const notShown = main.left.filter((m) => !shown.includes(m));
  const text = [
    main.blocks,
    `Maybe relevant (only a glimpse of each; open with open_card or read_document before relying on it):\n${glimpses.join('\n')}`,
    notShown.length ? `Also maybe relevant, not shown: ${notShown.join(', ')}` : '',
    main.unknown
  ]
    .filter(Boolean)
    .join('\n\n');
  return { text, included: main.included, left: main.left };
}

async function packPicks(answer: ScoutAnswer, resolve: Resolve, max: number): Promise<{ text: string; blocks: string; unknown: string; included: string[]; left: string[] }> {
  const seen = new Set<string>();
  const picks = answer.pick.filter((p) => !seen.has(p.ref) && seen.add(p.ref));
  const items: { p: ScoutPick; r: { title: string; text: string; more: string } }[] = [];
  const unknown: string[] = [];
  for (const p of picks) {
    const r = await resolve(p.ref).catch(() => null);
    if (r) items.push({ p, r });
    else unknown.push(p.ref);
  }
  const blocks: string[] = [];
  const included: string[] = [];
  const left: string[] = [];
  let room = max;
  for (let i = 0; i < items.length; i++) {
    const { p, r } = items[i];
    const head = `### [${p.ref}] ${oneLine(r.title)}${p.why ? `\nWhy: ${p.why}` : ''}\n`;
    // (An equal share of what's left for each pick still to come; a short item leaves its unused share to the rest.)
    const share = Math.floor(room / (items.length - i));
    if (room < MIN_ITEM + head.length) {
      left.push(p.ref);
      continue;
    }
    const w = windowOf(r.text, Math.max(MIN_ITEM, share - head.length), p.around);
    const block = `${head}${w.text}${w.cut ? `\n[Only part of it: ${r.more} for all of it.]` : ''}`;
    blocks.push(block);
    included.push(p.ref);
    room -= block.length + 2;
  }
  const maybe = [...new Set([...left, ...answer.maybe.filter((m) => !included.includes(m) && !left.includes(m))])];
  const missing = unknown.length ? `(Asked for but not found: ${unknown.join(', ')}.)` : '';
  const text = [
    blocks.join('\n\n'),
    maybe.length ? `Maybe relevant, not included (open with open_card or read_document): ${maybe.join(', ')}` : '',
    missing
  ]
    .filter(Boolean)
    .join('\n\n');
  return { text, blocks: blocks.join('\n\n'), unknown: missing, included, left: maybe };
}

/** What the main model is given with the request when the scout ran (or the directory alone when it didn't). */
export function contextMessage(o: { pack?: string | null; directory: string; scouted: boolean; failed?: boolean }): string {
  const lines: string[] = [];
  if (o.scouted && o.pack)
    lines.push(
      '[Kea gathered what looks relevant to this request from the material in reach (the open document and, if there is one, its context folder). It may not be everything: the directory below lists every part, file and saved note. Open anything else you need with open_card(ids) or read_document({parts: [n]}) before relying on it; read the exact text before you edit it.]',
      '<gathered>',
      o.pack,
      '</gathered>'
    );
  else if (o.scouted && o.failed) lines.push('[Kea couldn’t gather context for this request this time. The directory below lists the material: open what you need with open_card(ids) or read_document({parts: [n]}).]');
  lines.push('[Directory of the material in reach (one line per card; open_card(ids) opens any of them, save_card keeps working knowledge about the material for later):]', o.directory);
  return lines.join('\n');
}
