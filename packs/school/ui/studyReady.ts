// How ready you are for a test, and the practice test (ux review 2026-12-13, items 9-12): the plain rules behind the
// Study page's readiness cards, its Weak spots row, the "study for this test" pre-ticks and the practice test's draw,
// score and history. No React here, so packs/school/test/study/studyReady.test.mjs checks the rules directly.
//
// Ready, defined simply (and said so on screen): the share of the test's questions you have mastered, that is, got
// right on your last counted try without help (study.cjs marksFrom 'm'). Missed, assisted and not-tried ones aren't.
import type { PoolItem, ScholarItem, StudyQuestion } from '../../../src/core/packs/api/app';

/** A topic's key on the Study page: "chapter \0 section". */
export const SEP = String.fromCharCode(0);
export const topicKey = (p: { chapter?: string | null; section?: string | null }, fallbackChapter = '') => `${p.chapter || fallbackChapter}${SEP}${p.section || 'Other'}`;
export const shortCh = (label: string) => label.replace(/^Chapter /, 'Ch ');

/**
 * A chapter label reduced to what identifies it, so "Chapter 3", "Ch 3", "ch. 3" and "3" match (a test's readings and
 * the question bank can spell the same chapter differently). Anything else is compared as is, lower-cased.
 */
export function chapterId(label: string | null | undefined) {
  const s = String(label || '').trim().toLowerCase();
  const m = /^(?:chapter|chap\.?|ch\.?)\s*([0-9]+[a-z]?)\b/.exec(s) || /^([0-9]+[a-z]?)$/.exec(s);
  return m ? `ch${m[1]}` : s;
}
export const sameChapter = (a: string | null | undefined, b: string | null | undefined) => chapterId(a) === chapterId(b);

/**
 * The topics ticked when the Study page opens: every topic of the chapters given (matched by chapterId). A question
 * with no chapter belongs to the page's first chapter (as the page shows it).
 */
export function preTickKeys(pool: Pick<PoolItem, 'chapter' | 'section'>[], start: string[], pageChapters: string[]) {
  const want = new Set(start.map(chapterId));
  const out = new Set<string>();
  for (const p of pool) {
    const ch = p.chapter || pageChapters[0] || '';
    if (want.has(chapterId(ch))) out.add(topicKey(p, pageChapters[0]));
  }
  return out;
}

/**
 * Weak spots: the questions you missed (red) or got right only after help (assisted, yellow), never ones not tried
 * yet. So the count goes down as you master them: a miss got right on a later counted try turns green and leaves.
 * `names`: the topics with the most of them, worst first.
 */
export function weakSpots(pool: Pick<PoolItem, 'k' | 'chapter' | 'section' | 'mark'>[]) {
  const keys: string[] = [];
  let missed = 0;
  let assisted = 0;
  const by = new Map<string, { name: string; weak: number; total: number }>();
  for (const p of pool) {
    const t = by.get(topicKey(p)) || { name: p.section || shortCh(p.chapter || '') || 'Other', weak: 0, total: 0 };
    t.total++;
    if (p.mark === 'x' || p.mark === 'a') {
      keys.push(p.k);
      t.weak++;
      if (p.mark === 'x') missed++;
      else assisted++;
    }
    by.set(topicKey(p), t);
  }
  const names = [...by.values()]
    .filter((t) => t.weak)
    .sort((a, b) => b.weak / b.total - a.weak / a.total || b.weak - a.weak)
    .map((t) => t.name);
  return { keys, missed, assisted, names };
}

/** The Weak spots row's words: "46 to practise again: 30 not right yet, 16 right only after help". */
export function weakWords(w: { missed: number; assisted: number }) {
  const n = w.missed + w.assisted;
  if (!n) return 'None right now';
  return [w.missed ? `${w.missed} not right yet` : '', w.assisted ? `${w.assisted} right only after help` : ''].filter(Boolean).join(', ');
}

export interface Readiness {
  total: number;
  mastered: number;
  assisted: number;
  missed: number;
  notTried: number;
  /** Mastered share, 0-100, rounded down (so 100% means every question). */
  pct: number;
  /** Topics to work on, weakest first (only ones you've answered something in). */
  weakest: string[];
}

/** How ready you are for a test on these chapters: the share of its questions mastered. */
export function readiness(pool: Pick<PoolItem, 'chapter' | 'section' | 'mark'>[], chapters: string[]): Readiness {
  const want = new Set(chapters.map(chapterId));
  const mine = chapters.length ? pool.filter((p) => want.has(chapterId(p.chapter))) : pool;
  const r = { total: mine.length, mastered: 0, assisted: 0, missed: 0, notTried: 0 };
  const by = new Map<string, { name: string; m: number; bad: number; tried: number; total: number }>();
  for (const p of mine) {
    const t = by.get(topicKey(p)) || { name: p.section || shortCh(p.chapter || '') || 'Other', m: 0, bad: 0, tried: 0, total: 0 };
    t.total++;
    if (p.mark === 'm') r.mastered++, t.m++, t.tried++;
    else if (p.mark === 'a') r.assisted++, t.bad++, t.tried++;
    else if (p.mark === 'x') r.missed++, t.bad++, t.tried++;
    else r.notTried++;
    by.set(topicKey(p), t);
  }
  const weakest = [...by.values()]
    .filter((t) => t.bad > 0)
    .sort((a, b) => a.m / a.total - b.m / b.total || b.bad - a.bad)
    .map((t) => t.name);
  return { ...r, pct: r.total ? Math.floor((r.mastered / r.total) * 100) : 0, weakest };
}

/** "Ch 3–5" for a run of chapters, "Ch 1, 3, 7" otherwise, "Units 1–2" for units. */
export function chapterRange(chapters: string[]) {
  if (!chapters.length) return '';
  const nums = chapters.map((c) => /^(Chapter|Unit)\s+(\d+)$/.exec(c));
  if (nums.every(Boolean) && new Set(nums.map((m) => m![1])).size === 1) {
    const word = nums[0]![1] === 'Unit' ? 'Unit' : 'Ch';
    const n = nums.map((m) => Number(m![2])).sort((a, b) => a - b);
    const run = n.every((x, i) => !i || x === n[i - 1] + 1);
    if (n.length === 1) return `${word} ${n[0]}`;
    return run ? `${word === 'Unit' ? 'Units' : 'Ch'} ${n[0]}–${n[n.length - 1]}` : `${word === 'Unit' ? 'Units' : 'Ch'} ${n.join(', ')}`;
  }
  return chapters.length <= 3 ? chapters.map(shortCh).join(', ') : `${chapters.slice(0, 2).map(shortCh).join(', ')} and ${chapters.length - 2} more`;
}

/** "today", "tomorrow", "in 9 days", "3 days ago". */
export function whenWords(date: string, now = new Date()) {
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const [y, m, dd] = date.split('-').map(Number);
  const n = Math.round((Date.UTC(y, m - 1, dd) - day(now)) / 864e5);
  return n === 0 ? 'today' : n === 1 ? 'tomorrow' : n === -1 ? 'yesterday' : n > 0 ? `in ${n} days` : `${-n} days ago`;
}

/** Kinds of calendar item that are tests (readiness cards and practice tests). */
export const TEST_KINDS = new Set(['exam', 'final_exam', 'midterm', 'quiz', 'pre_lab_quiz', 'lab_practical']);

export interface UpcomingTest {
  id: string;
  title: string;
  date: string;
  chapters: string[];
}
/**
 * A class's tests from today on, soonest first, each with the chapters it covers (its own readings, never ones guessed
 * from its week; else what the class site says it covers). Tests checked off, withdrawn or covering nothing are left out.
 */
export function upcomingTests(items: Pick<ScholarItem, 'id' | 'type' | 'title' | 'date' | 'done' | 'withdrawn' | 'readings' | 'covered'>[], today: string): UpcomingTest[] {
  return items
    .filter((it) => TEST_KINDS.has(it.type) && !it.done && !it.withdrawn && it.date >= today)
    .map((it) => ({ id: it.id, title: it.title, date: it.date, chapters: testChapters(it) }))
    .filter((t) => t.chapters.length)
    .sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
}
export function testChapters(it: Pick<ScholarItem, 'readings' | 'covered'>) {
  const own = (it.readings || []).filter((r) => !r.inferred && !r.unlisted).map((r) => r.chapter);
  return own.length ? own : [...(it.covered || [])];
}

/** The Study stream's header for what's ticked: one topic by its name, else the chapters. */
export function tickedTitle(code: string, topicKeys: string[], allTopicsOf: (ch: string) => string[]) {
  const chs = [...new Set(topicKeys.map((k) => k.split(SEP)[0]))];
  const partial = chs.filter((ch) => allTopicsOf(ch).some((k) => !topicKeys.includes(k)));
  if (!partial.length) return '';
  if (topicKeys.length === 1) {
    const [ch, t] = topicKeys[0].split(SEP);
    return [code, t === 'Other' ? `${shortCh(ch)}: other questions` : t].filter(Boolean).join(' · ');
  }
  if (chs.length === 1) return [code, `${shortCh(chs[0])}: ${topicKeys.length} topics`].filter(Boolean).join(' · ');
  return [code, `${topicKeys.length} topics in ${chapterRange(chs)}`].filter(Boolean).join(' · ');
}

// ---------- The practice test ----------
export interface PracticeScope {
  courseId: string;
  code: string;
  /** The test's name ("Midterm 2"), or the chapters when it's for what's ticked. */
  title: string;
  /** The test it's for, when there is one: its score history is kept under it. */
  itemId?: string;
  chapters: string[];
  /** Reopen a past test's results instead of taking one: its history key and when it was taken (PracticeEntry.at). */
  review?: { key: string; at: string };
}
export const PRACTICE = 'ptest:';
export const practiceId = (s: PracticeScope) => `${PRACTICE}${encodeURIComponent(JSON.stringify(s))}`;
export const parsePractice = (id: string): PracticeScope | null => {
  try {
    return JSON.parse(decodeURIComponent(id.slice(PRACTICE.length)));
  } catch {
    return null;
  }
};
/** Where a test's scores are kept: by the test, or by its chapters when it's for what's ticked. */
export const testKeyOf = (s: Pick<PracticeScope, 'itemId' | 'chapters'>) => (s.itemId ? `item:${s.itemId}` : `ch:${s.chapters.map(chapterId).sort().join('|')}`);

/** Question kinds a practice test asks (written answers need marking by hand, so they stay in the Study stream). */
export const TESTABLE = new Set(['mc', 'multi', 'tf', 'num', 'blank', 'match']);

/**
 * The questions of a practice test: `count` of them from the chapters, spread over the topics like a real test (each
 * topic in turn, a random question from each), then shuffled. Fewer when there aren't that many.
 */
export function drawTest<Q extends Pick<StudyQuestion, 'chapter' | 'section' | 'type'>>(all: Q[], opts: { count: number; chapters: string[]; random?: () => number }): Q[] {
  const rnd = opts.random || Math.random;
  const want = new Set(opts.chapters.map(chapterId));
  const pick = all.filter((q) => TESTABLE.has(q.type) && (!opts.chapters.length || want.has(chapterId(q.chapter))));
  const by = new Map<string, Q[]>();
  for (const q of pick) by.set(topicKey(q), [...(by.get(topicKey(q)) || []), q]);
  const shuffled = <T>(a: T[]) => {
    const b = [...a];
    for (let i = b.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [b[i], b[j]] = [b[j], b[i]];
    }
    return b;
  };
  const piles = shuffled([...by.values()].map(shuffled));
  const out: Q[] = [];
  const n = Math.max(1, Math.min(opts.count, pick.length));
  while (out.length < n && piles.some((p) => p.length)) for (const p of piles) if (p.length && out.length < n) out.push(p.pop()!);
  return shuffled(out);
}

export interface TestResult {
  right: number;
  total: number;
  pct: number;
  /** Each topic's score, weakest first. */
  topics: { name: string; key: string; chapter: string; right: number; total: number }[];
}
/** A practice test's score: right ones over every question asked (one left blank counts as wrong), and by topic. */
export function scoreTest(answers: { chapter: string | null; section: string | null; right: boolean | null }[]): TestResult {
  const by = new Map<string, TestResult['topics'][number]>();
  let right = 0;
  for (const a of answers) {
    const key = topicKey(a);
    const t = by.get(key) || { name: a.section || shortCh(a.chapter || '') || 'Other', key, chapter: a.chapter || '', right: 0, total: 0 };
    t.total++;
    if (a.right === true) t.right++, right++;
    by.set(key, t);
  }
  const topics = [...by.values()].sort((a, b) => a.right / a.total - b.right / b.total || b.total - a.total || a.name.localeCompare(b.name, undefined, { numeric: true }));
  return { right, total: answers.length, pct: answers.length ? Math.round((right / answers.length) * 100) : 0, topics };
}

/** One practice test taken: kept per class and test in the setting study.practiceTests. */
export interface PracticeEntry {
  at: string;
  right: number;
  total: number;
  title: string;
  /** Minutes it took. */
  minutes?: number;
  /** What it was on, to take another from the history. */
  chapters?: string[];
  itemId?: string;
  /** Its score by topic, weakest first (at most TOPICS_KEEP), to reopen its results. */
  topics?: TestResult['topics'];
  /**
   * The questions missed or left blank, to reopen "Review what I missed": the question's key, the order its choices
   * (or a matching question's right sides) were shown in, your answer, and r: false wrong, null not answered. Kept on the
   * newest REVIEW_KEEP tests of each class only, so the setting stays small.
   */
  missed?: MissedEntry[];
}
export interface MissedEntry {
  k: string;
  o?: number[];
  a?: unknown;
  r: false | null;
}
/** Tests per class that keep their missed questions (older ones keep their score and topics). */
export const REVIEW_KEEP = 5;
/** Topics kept per test. */
export const TOPICS_KEEP = 12;
export type PracticeHistory = Record<string, Record<string, PracticeEntry[]>>;
export const HISTORY_KEY = 'study.practiceTests';
/** The history with one more test (the newest last), at most `keep` per test. */
export function addHistory(h: PracticeHistory | null | undefined, courseId: string, testKey: string, e: PracticeEntry, keep = 20): PracticeHistory {
  const all = { ...(h || {}) };
  const cls = { ...(all[courseId] || {}) };
  cls[testKey] = [...(cls[testKey] || []), { ...e, ...(e.topics ? { topics: e.topics.slice(0, TOPICS_KEEP) } : {}) }].slice(-keep);
  // Only the class's newest REVIEW_KEEP tests keep what was missed.
  const newest = Object.values(cls)
    .flat()
    .filter((x) => x.missed)
    .map((x) => x.at)
    .sort()
    .reverse()
    .slice(0, REVIEW_KEEP);
  const kept = new Set(newest);
  for (const [k, list] of Object.entries(cls)) if (list.some((x) => x.missed && !kept.has(x.at))) cls[k] = list.map((x) => (x.missed && !kept.has(x.at) ? (({ missed, ...rest }) => rest)(x) : x));
  all[courseId] = cls;
  return all;
}
/** What to keep of a finished test's questions: the ones missed or left blank (see PracticeEntry.missed). */
export function missedOf(run: { q: { k?: string }; order: number[] }[], answers: unknown[], results: (boolean | null)[]): MissedEntry[] {
  const out: MissedEntry[] = [];
  run.forEach((s, i) => {
    if (results[i] === true || !s.q.k) return;
    out.push({ k: s.q.k, ...(s.order.length ? { o: s.order } : {}), ...(results[i] === null ? {} : { a: answers[i] }), r: results[i] === null ? null : false });
  });
  return out;
}
/** One past test, to reopen: its entry, or null when it's gone. */
export const findTest = (h: PracticeHistory | null | undefined, courseId: string, key: string, at: string) => ((h || {})[courseId]?.[key] || []).find((e) => e.at === at) || null;
/** Whether a past test can be reopened (its results by topic, and what was missed when kept). */
export const canReview = (e: PracticeEntry) => !!(e.topics?.length || e.missed);
/** A test's scores, newest first. */
export const historyOf = (h: PracticeHistory | null | undefined, courseId: string, testKey: string) => [...((h || {})[courseId]?.[testKey] || [])].reverse();
export const pctOf = (e: { right: number; total: number }) => (e.total ? Math.round((e.right / e.total) * 100) : 0);
