// Notes that fill in by themselves (Kea 0.161), the pure part: the notes file's format, the notes block the sidebar's
// answer ends with, the privacy filter, merging (duplicates, a newer note replacing an older one, history), expiry, and
// picking the few notes a question needs. No AI, no files, no window: contextNotes.ts connects it to the app.
//
// Where notes live (contextNotes.ts): a context folder's `.kea-memory.md` (the folder's own notes, and each of its
// files' notes with `doc`), a file outside any folder (this PC's profile), and the person's own notes (this PC's
// profile). Every store is the same Markdown text: one line per note, so a change is a one-line diff and sync moves
// little (keep-cloud-traffic-low).
//
//   - Ana Ruiz is off Dec 20, 2026 to Jan 3, 2027. <!-- {"id":"k3f9a2","at":"2026-12-11","until":"2027-01-03"} -->
//
// Files from Kea 0.104-0.160 (topics Preferences / People / Facts / How things are done, no comments) still load:
// their notes get an id from their text and their topic's category.

export const CATS = ['People and availability', 'Decisions', 'Design', 'Preferences', 'Facts'] as const;
export type Cat = (typeof CATS)[number];
export type Scope = 'doc' | 'project' | 'me';

const CAT_KEY: Record<string, Cat> = {
  people: 'People and availability',
  person: 'People and availability',
  availability: 'People and availability',
  'people and availability': 'People and availability',
  decision: 'Decisions',
  decisions: 'Decisions',
  design: 'Design',
  preference: 'Preferences',
  preferences: 'Preferences',
  fact: 'Facts',
  facts: 'Facts',
  // (Kea 0.104's fourth topic.)
  how: 'Facts',
  'how things are done': 'Facts'
};
/** The category for a word the model or an old file used ("people", "How things are done"); Facts when unknown. */
export const catOf = (s: unknown): Cat => CAT_KEY[String(s || '').trim().toLowerCase()] || (CATS.find((c) => c.toLowerCase() === String(s || '').trim().toLowerCase()) as Cat) || 'Facts';

export interface Fact {
  id: string;
  cat: Cat;
  text: string;
  /** When it was noted (YYYY-MM-DD; missing for notes from before 0.161). */
  at?: string;
  /** The last day it holds (YYYY-MM-DD): after it, it's past and never given to the AI. */
  until?: string;
  /** Where it came from ("chat about Schedule.xlsx"). */
  src?: string;
  /** In a folder's file: the note is about this one file (its path inside the folder, with /). */
  doc?: string;
  /** Always given to the AI (when it's current), whatever the question. */
  pin?: boolean;
  /** Written by the person themselves (else noted by Kea). */
  by?: 'you';
  /** Replaced by a newer note (that note's id): kept as history, never given to the AI. */
  old?: string;
}
export interface NotesFile {
  facts: Fact[];
  /** Automatic notes for this folder (default on): the folder window's own switch. */
  capture?: boolean;
}

export const NOTES_MAX = 12_000; // characters a store may hold: about 3k tokens, of which only the relevant few are sent
export const HISTORY_MAX = 30; // replaced notes kept
export const TEXT_MAX = 300; // one note

// ---------- Small helpers ----------

export const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
};
export const normText = (s: string) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const oneLine = (s: unknown) => String(s ?? '').replace(/<!--|-->/g, '').replace(/\s+/g, ' ').trim();
/** A note's text as kept: one line, no comment markers, not too long. */
export const cleanText = (s: unknown) => {
  const t = oneLine(s);
  return t.length > TEXT_MAX ? `${t.slice(0, TEXT_MAX - 1).trimEnd()}…` : t;
};
/** A fresh id not already used in `facts`. */
export function newId(text: string, facts: Fact[] = [], salt = '') {
  const used = new Set(facts.map((f) => f.id));
  let id = `n${hash(`${normText(text)}|${salt}`).slice(0, 6)}`;
  for (let i = 1; used.has(id); i++) id = `n${hash(`${normText(text)}|${salt}|${i}`).slice(0, 6)}`;
  return id;
}
export const isPast = (f: Pick<Fact, 'until'>, day = today()) => !!f.until && f.until < day;
export const isActive = (f: Fact, day = today()) => !f.old && !isPast(f, day);

// ---------- The file ----------

const META = /\s*<!--\s*(\{.*\})\s*-->\s*$/;
const HEAD_META = /^<!--\s*kea-notes\s*(\{.*\})\s*-->\s*$/;
const HISTORY_HEAD = 'Earlier versions';

/** The notes in a store's text (any version of the file; lines that aren't notes are dropped when it's written back). */
export function parseNotes(md: string): NotesFile {
  const facts: Fact[] = [];
  let cat: Cat = 'Facts';
  let history = false;
  let capture: boolean | undefined;
  for (const raw of String(md || '').split(/\r?\n/)) {
    const hm = HEAD_META.exec(raw.trim());
    if (hm) {
      try {
        const j = JSON.parse(hm[1]);
        if (j && j.capture === false) capture = false;
      } catch {}
      continue;
    }
    const h = /^##\s+(.+?)\s*$/.exec(raw);
    if (h) {
      history = h[1].trim().toLowerCase() === HISTORY_HEAD.toLowerCase();
      if (!history) cat = catOf(h[1]);
      continue;
    }
    const m = /^\s*[-*]\s+(.+?)\s*$/.exec(raw);
    if (!m) continue;
    let text = m[1];
    let meta: any = {};
    const mm = META.exec(text);
    if (mm) {
      try {
        meta = JSON.parse(mm[1]) || {};
        text = text.slice(0, mm.index);
      } catch {
        meta = {};
      }
    }
    text = cleanText(text);
    if (!text) continue;
    const f: Fact = { id: typeof meta.id === 'string' && /^[\w-]{1,24}$/.test(meta.id) ? meta.id : newId(text, facts), cat: history ? catOf(meta.cat) : cat, text };
    if (facts.some((x) => x.id === f.id)) f.id = newId(text, facts, String(facts.length));
    if (ISO.test(meta.at)) f.at = meta.at;
    if (ISO.test(meta.until)) f.until = meta.until;
    if (typeof meta.src === 'string' && meta.src) f.src = oneLine(meta.src).slice(0, 120);
    if (typeof meta.doc === 'string' && meta.doc) f.doc = meta.doc.replace(/\\/g, '/').slice(0, 300);
    if (meta.pin === true) f.pin = true;
    if (meta.by === 'you') f.by = 'you';
    if (history) f.old = typeof meta.old === 'string' && meta.old ? meta.old : 'x';
    facts.push(f);
  }
  return { facts, ...(capture === false ? { capture: false } : {}) };
}

const metaOf = (f: Fact, history: boolean) => {
  const m: Record<string, unknown> = { id: f.id };
  if (history) m.cat = f.cat;
  for (const k of ['at', 'until', 'src', 'doc'] as const) if (f[k]) m[k] = f[k];
  if (f.pin) m.pin = true;
  if (f.by) m.by = f.by;
  if (history && f.old) m.old = f.old;
  return ` <!-- ${JSON.stringify(m)} -->`;
};

/** The store's text for its notes: a fixed order (category, then as noted), one line each, history last. */
export function writeNotes(name: string, nf: NotesFile): string {
  const parts = [`# What Kea remembers${name ? ` about ${name}` : ''}`, '', 'Kea keeps these notes from your conversations and gives its AI only the ones a question needs. Edit, move or delete anything (in Kea, or here: one note per line).'];
  if (nf.capture === false) parts.push('', `<!-- kea-notes ${JSON.stringify({ capture: false })} -->`);
  const live = nf.facts.filter((f) => !f.old);
  for (const c of CATS) {
    const list = live.filter((f) => f.cat === c);
    if (list.length) parts.push('', `## ${c}`, ...list.map((f) => `- ${f.text}${metaOf(f, false)}`));
  }
  const old = nf.facts.filter((f) => f.old);
  if (old.length) parts.push('', `## ${HISTORY_HEAD}`, ...old.map((f) => `- ${f.text}${metaOf(f, true)}`));
  return `${parts.join('\n')}\n`;
}

/** Keep a store small: the oldest history goes first, then notes that are long past. */
export function trim(nf: NotesFile, name: string, max = NOTES_MAX, day = today()): NotesFile {
  let facts = nf.facts;
  const oldIds = facts.filter((f) => f.old).map((f) => f.id);
  if (oldIds.length > HISTORY_MAX) {
    const drop = new Set(oldIds.slice(0, oldIds.length - HISTORY_MAX));
    facts = facts.filter((f) => !drop.has(f.id));
  }
  let out = { ...nf, facts };
  while (writeNotes(name, out).length > max) {
    const victim = out.facts.find((f) => f.old) || out.facts.find((f) => isPast(f, day));
    if (!victim) break;
    out = { ...out, facts: out.facts.filter((f) => f !== victim) };
  }
  return out;
}

// ---------- The notes block at the end of an answer ----------

export interface Incoming {
  text: string;
  cat?: string;
  /** "file", "folder" or "me" as the model writes it (doc, project, me here). */
  scope?: string;
  until?: string;
  replaces?: string;
  pin?: boolean;
  /** The person asked for it to be remembered (checked against what they wrote: askedToRemember). */
  asked?: boolean;
}
const BLOCK = /(?:```[a-z]*\s*)?<kea-notes>([\s\S]*?)(?:<\/kea-notes>\s*(?:```)?|$)/gi;

/** The answer without its notes block, and the notes in it (bad lines are skipped). */
export function splitTail(text: string): { clean: string; items: Incoming[] } {
  const items: Incoming[] = [];
  const clean = String(text || '')
    .replace(BLOCK, (_all, body: string) => {
      const s = String(body || '').trim();
      const tryJson = (t: string) => {
        try {
          return JSON.parse(t);
        } catch {
          return undefined;
        }
      };
      const whole = s.startsWith('[') ? tryJson(s) : undefined;
      const list = Array.isArray(whole) ? whole : s.split(/\r?\n/).map((l) => tryJson(l.trim().replace(/,$/, '')));
      for (const j of list) {
        if (!j || typeof j !== 'object' || typeof j.text !== 'string' || !j.text.trim()) continue;
        items.push({ text: j.text, cat: j.cat, scope: j.scope, until: ISO.test(j.until) ? j.until : undefined, replaces: typeof j.replaces === 'string' ? j.replaces : undefined, pin: j.pin === true, asked: j.asked === true });
      }
      return '';
    })
    .replace(/\s+$/, '');
  return { clean, items };
}

/** What the chat shows of an answer still streaming in: no notes block, not even its first few characters. */
// (A pipeline's memory block, <kea-plan>, is hidden the same way: pipelines/memory.ts.)
const PLAN_BLOCK = /(?:```[a-z]*\s*)?<kea-plan>([\s\S]*?)(?:<\/kea-plan>\s*(?:```)?|$)/gi;
export function visibleText(text: string): string {
  let t = String(text || '');
  if (!/<kea-notes|<kea-plan|<[a-z-]{0,10}$|`{1,3}[a-z]*\s*$/i.test(t)) return t;
  t = t.replace(BLOCK, '').replace(PLAN_BLOCK, '');
  for (const tag of ['<kea-notes>', '<kea-plan>'])
    for (let n = Math.min(tag.length - 1, t.length); n > 0; n--)
      if (t.toLowerCase().endsWith(tag.slice(0, n))) {
        t = t.slice(0, t.length - n);
        break;
      }
  return t.replace(/```[a-z]*\s*$/i, '').replace(/\s+$/, '');
}

/** The model's scope word as a store: file → doc, folder → project, me. */
export const scopeOf = (s: unknown): Scope => {
  const w = String(s || '').toLowerCase();
  return w === 'me' || w === 'person' || w === 'you' ? 'me' : w === 'folder' || w === 'project' ? 'project' : 'doc';
};

/** Did the person ask for it to be kept ("remember that…", "note this", "keep in mind")? */
export const askedToRemember = (said: string) => /\b(remember|don'?t forget|make a note|note (this|that|it)|keep (this|that|it )?in mind|save (this|that) (for later|as a note))\b/i.test(String(said || ''));

// ---------- Privacy ----------

const luhn = (digits: string) => {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = +digits[digits.length - 1 - i];
    if (i % 2) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
    sum += d;
  }
  return sum % 10 === 0;
};
const SECRET: [RegExp, string][] = [
  [/\b(passwords?|passcodes?|passphrases?|pin( code| number)?|login codes?|one[- ]time codes?|2fa|otp|security codes?|verification codes?|recovery codes?|api keys?|secret keys?|access tokens?|private keys?|seed phrases?)\b/i, 'a password, code or key'],
  [/\b(sk|pk|rk)-[A-Za-z0-9_-]{12,}|\bgh[pousr]_[A-Za-z0-9]{20,}|\bAKIA[0-9A-Z]{16}\b|\beyJ[A-Za-z0-9_-]{10,}\.|\b(?=[A-Za-z0-9]*\d)(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{32,}\b/, 'a key or token'],
  [/\b(cvv|cvc|card numbers?|credit card|debit card|routing numbers?|account numbers?|iban|swift code|bank account)\b/i, 'card or bank details']
];
const IDS: [RegExp, string][] = [
  [/\b\d{3}-\d{2}-\d{4}\b|\b(ssn|social security|passport( number)?|driver'?s licen[cs]e|licen[cs]e number|tax id|itin|national id|id number|student id( number)?|medicare|medicaid)\b/i, 'an ID number']
];
const HEALTH: [RegExp, string][] = [
  [/\b(diagnos\w*|medications?|medicines?|prescri\w*|therap(y|ist|ies)|depress\w*|anxiety|adhd|autis\w*|pregnan\w*|miscarr\w*|cancer|diabet\w*|surger(y|ies)|illness|disorders?|mental health|hiv|std|chemo\w*|psychiatr\w*|doctor'?s (note|appointment)|sick|allerg\w*|injur(y|ies|ed)|disabilit\w*|rehab|hospital\w*|covid|flu|migraines?|asthma|seizures?|blood pressure)\b/i, 'health details']
];

/**
 * Why a note can't be kept (or '' when it can). Passwords, keys, tokens and card or bank details: never. ID numbers and
 * health details: only when the person asked for that very thing to be remembered.
 */
export function privateReason(text: string, asked = false): string {
  const t = String(text || '');
  for (const [re, why] of SECRET) if (re.test(t)) return why;
  for (const m of t.matchAll(/\b(?:\d[ -]?){13,19}\b/g)) if (luhn(m[0].replace(/\D/g, ''))) return 'a card number';
  if (asked) return '';
  for (const [re, why] of [...IDS, ...HEALTH]) if (re.test(t)) return why;
  return '';
}

// ---------- Merging ----------

const STOP = new Set(
  'a an the and or but of to in on at for from by with about as is are was were be been being it its this that these those he she they them his her their our we you your i me my mine us will would can could should may might must do does did has have had not no yes so if then than too very just also only now still there here who whom which what when where why how all any some each every per via into onto out up down over under again'.split(' ')
);
const DATEISH = /^(\d+(st|nd|rd|th)?|jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?|mon(day)?|tue(s(day)?)?|wed(nesday)?|thu(rs(day)?)?|fri(day)?|sat(urday)?|sun(day)?|am|pm|today|tomorrow|week|weeks|month|months|year|years)$/;
/** Stemmed words. */
export function words(s: string): string[] {
  return normText(s)
    .split(' ')
    .filter(Boolean)
    .map((w) => (w.length > 5 && w.endsWith('ing') ? w.slice(0, -3) : w.length > 4 && w.endsWith('ed') ? w.slice(0, -2) : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));
}
/** What a note is about: its words without small words, numbers and dates ("Ana is off Dec 20" → ana, off). */
const subject = (s: string) => new Set(words(s).filter((w) => !STOP.has(w) && !DATEISH.test(w)));
const jaccard = (a: Set<string>, b: Set<string>) => {
  if (!a.size || !b.size) return 0;
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return n / (a.size + b.size - n);
};

export interface MergeResult {
  facts: Fact[];
  fact: Fact;
  how: 'added' | 'same' | 'updated' | 'replaced';
  /** The note it replaced (now history). */
  replaced?: Fact;
}

/**
 * Add a note to a store's notes: a duplicate merges into the note already there, a newer note about the same thing
 * (or one naming `replaces`) moves the older one to history, otherwise it's added. Notes about a folder's file (`doc`)
 * only merge with notes about that same file.
 */
export function mergeFact(facts: Fact[], inc: Incoming & { doc?: string; src?: string; by?: 'you' }, opts: { day?: string; salt?: string } = {}): MergeResult {
  const day = opts.day || today();
  const text = cleanText(inc.text);
  const cat = catOf(inc.cat);
  const live = facts.filter((f) => !f.old && (f.doc || '') === (inc.doc || ''));
  const nt = normText(text);
  const all = new Set(words(text));
  const nums = (s: string) => (normText(s).match(/\d+/g) || []).join(' ');
  // A duplicate: the same words (near enough) and the same numbers in the same order ("6-2 and 2-10" isn't "6-2, 2-10
  // and 10-6").
  const dup = live.find((f) => normText(f.text) === nt || (jaccard(new Set(words(f.text)), all) >= 0.85 && nums(f.text) === nums(text)));
  if (dup) {
    const patch: Partial<Fact> = {};
    if (inc.until && inc.until !== dup.until) patch.until = inc.until;
    if (inc.pin && !dup.pin) patch.pin = true;
    if (normText(dup.text) !== nt && text.length > dup.text.length) patch.text = text;
    if (!Object.keys(patch).length) return { facts, fact: dup, how: 'same' };
    const fact = { ...dup, ...patch, at: day };
    return { facts: facts.map((f) => (f === dup ? fact : f)), fact, how: 'updated' };
  }
  // A newer version of an older note: named by the model, or the same subject in the same category.
  const r = inc.replaces ? normText(inc.replaces) : '';
  const sub = subject(text);
  const target = (r && live.find((f) => normText(f.text).includes(r))) || live.find((f) => f.cat === cat && jaccard(subject(f.text), sub) >= 0.6);
  const fact: Fact = { id: newId(text, facts, opts.salt ?? `${day}${facts.length}`), cat, text, at: day };
  if (inc.until) fact.until = inc.until;
  if (inc.src) fact.src = cleanText(inc.src).slice(0, 120);
  if (inc.doc) fact.doc = inc.doc;
  if (inc.pin || target?.pin) fact.pin = true;
  if (inc.by) fact.by = inc.by;
  if (target) {
    const old = { ...target, old: fact.id };
    // (The newer note takes the older one's place in its list; the older one goes to the end, as history.)
    return { facts: [...facts.map((f) => (f === target ? fact : f)), old], fact, how: 'replaced', replaced: old };
  }
  return { facts: [...facts, fact], fact, how: 'added' };
}

/** Take back a note that was just added (Undo): a note it replaced comes back. */
export function undoFact(facts: Fact[], id: string): Fact[] {
  const fact = facts.find((f) => f.id === id);
  if (!fact) return facts;
  const back = facts.find((f) => f.old === id);
  const restored = back ? (({ old: _o, ...rest }: Fact) => rest as Fact)(back) : null;
  // (The older note goes back to the newer one's place.)
  return facts.filter((f) => f !== back).flatMap((f) => (f === fact ? (restored ? [restored] : []) : [f]));
}

// ---------- Picking the notes a question needs ----------

export interface Candidate {
  fact: Fact;
  scope: Scope;
  /** About the file the question is asked in. */
  here?: boolean;
  /** Where it's kept, for the AI and the "Used N notes" line ("this file", "folder YMCA", "about you"). */
  where: string;
}
export interface Picked extends Candidate {
  score: number;
  tokens: number;
  line: string;
}

// Words in a question that point at a kind of note even when the note doesn't share them ("who can cover Saturday?"
// → availability notes).
const HINTS: [Cat, RegExp][] = [
  ['People and availability', /^(off|vacation|holiday|leave|away|out|available|availability|unavailable|schedule|schedul|shift|cover|staff|sub|substitute|who|when|week|weekend|break|trip|travel|back|return|mon|monday|tue|tuesday|wed|wednesday|thu|thursday|fri|friday|sat|saturday|sun|sunday|jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sep|september|oct|october|nov|november|dec|december|christma|thanksgiv|team|people|person|contact|reach)$/],
  ['Design', /^(design|color|colour|palette|font|typeface|logo|layout|style|look|theme|brand|branding|slide|spacing|icon|image|picture|header|footer|margin)$/],
  ['Decisions', /^(decid|decision|plan|chose|chosen|agree|agreed|settl|approach|option|go|pick|picked)$/],
  ['Preferences', /^(write|writ|draft|reply|email|message|text|tone|sign|signature|format|short|long|length|style|prefer|like|want|always|never)$/]
];
const hintTok = (c: Cat) => `__${c.split(' ')[0].toLowerCase()}`;

/** Rough tokens for a piece of text (about 4 characters each). */
export const tokensOf = (s: string) => Math.ceil(String(s || '').length / 4);

/** One note as the AI reads it. */
export function noteLine(c: Candidate, day = today()): string {
  const bits = [c.fact.until ? `until ${c.fact.until}` : '', c.fact.at && c.fact.at !== day ? `noted ${c.fact.at}` : ''].filter(Boolean);
  return `- (${c.where}) [${c.fact.cat}] ${c.fact.text}${bits.length ? ` (${bits.join(', ')})` : ''}`;
}

/**
 * The notes worth giving the AI for this question, within `cap` tokens: pinned notes always (up to `pinnedMax`), then
 * notes the question's words match (BM25), then (if room is left) notes about this very file. Past and replaced
 * notes never.
 */
export function pickNotes(cands: Candidate[], query: string, opts: { cap?: number; day?: string; pinnedMax?: number } = {}): Picked[] {
  const day = opts.day || today();
  const cap = Math.max(50, opts.cap ?? 600);
  const live = cands.filter((c) => isActive(c.fact, day));
  if (!live.length) return [];
  const said = words(query);
  const q = said.filter((w) => !STOP.has(w));
  for (const [c, re] of HINTS) if (said.some((w) => re.test(w))) q.push(hintTok(c));
  const docs = live.map((c) => [...words(`${c.fact.text} ${c.fact.doc || ''}`).filter((w) => !STOP.has(w)), hintTok(c.fact.cat)]);
  const avg = docs.reduce((n, d) => n + d.length, 0) / docs.length || 1;
  const df = new Map<string, number>();
  for (const d of docs) for (const w of new Set(d)) df.set(w, (df.get(w) || 0) + 1);
  const N = docs.length;
  const k1 = 1.2;
  const b = 0.75;
  const qs = [...new Set(q)];
  const scored = live.map((c, i) => {
    const d = docs[i];
    let s = 0;
    for (const w of qs) {
      const tf = d.filter((x) => x === w).length;
      if (!tf) continue;
      const n = df.get(w) || 0;
      // (A hint word counts for less than a real shared word.)
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5)) * (w.startsWith('__') ? 0.5 : 1);
      s += (idf * tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * d.length) / avg));
    }
    // (A question about availability: someone's time away, which has an end date, comes before their usual routine.)
    if (c.fact.until && c.fact.cat === 'People and availability' && qs.includes(hintTok(c.fact.cat))) s *= 1.5;
    // (Only a real word match counts as relevant; a hint alone is a tie-breaker.)
    const real = qs.some((w) => !w.startsWith('__') && d.includes(w));
    return { c, s: real ? s : 0, hint: s };
  });
  const out: Picked[] = [];
  let used = 0;
  const take = (c: Candidate, score: number, force = false) => {
    if (out.some((p) => p.fact.id === c.fact.id && p.scope === c.scope)) return;
    const line = noteLine(c, day);
    const t = tokensOf(line) + 1;
    if (!force && used + t > cap) return;
    used += t;
    out.push({ ...c, score, tokens: t, line });
  };
  scored
    .filter((x) => x.c.fact.pin)
    .slice(0, opts.pinnedMax ?? 6)
    .forEach((x) => take(x.c, x.s + 100, true));
  scored
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .forEach((x) => take(x.c, x.s));
  scored
    .filter((x) => x.s === 0 && x.c.here)
    .sort((a, b) => b.hint - a.hint)
    .forEach((x) => take(x.c, 0));
  return out;
}

/** What the AI is given before the question: only the notes it hasn't been given in this conversation. */
export function notesBlock(picked: Picked[], day = today()): string {
  if (!picked.length) return '';
  const d = new Date(`${day}T12:00:00`);
  const wd = Number.isNaN(d.getTime()) ? '' : `${d.toLocaleDateString('en-US', { weekday: 'long' })} `;
  return `[Notes Kea keeps that may matter here (today is ${wd}${day}). Use them without being told again; the file is the truth if they disagree:]\n${picked.map((p) => p.line).join('\n')}`;
}

/** The "Used N notes" line. */
export const usedLabel = (n: number) => (n ? `Used ${n} note${n === 1 ? '' : 's'}` : '');
