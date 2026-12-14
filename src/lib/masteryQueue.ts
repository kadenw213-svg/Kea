// A learn batch in a made-by-you class (mastery.cjs, Kea Suite memory/mastery-classes.md): which question comes next.
//
// The items not mastered yet go in learning order, one variant each. Building order (owner, 2026-12-08): an item whose
// `needs` names concepts in this batch waits until a question on each of them has been asked, so a later concept never
// comes before the ones it builds on (and a concept's later kinds wait for its first). An item missed ("I don't know"
// or a wrong pick) comes back later in the same batch as a fresh variant (a question never asked before), after
// `spacing` other questions (3 to 6 by default, picked at random each time), or sooner when nothing else is left. An
// item with no fresh variant yet waits until new ones are written in the background (`supply`). A variant is never
// asked twice while fresh ones last.
//
// Out of fresh ones with none coming (2026-12-13 retest: the session used to end on "new questions are written by your
// own AI" while other missed skills still had questions): every other skill is served first; then, with `next({ reuse:
// true })` (Mastery.tsx asks for it when nothing can be written here), the item's question seen longest ago comes back
// (`reuse`, oldest first; the screen shuffles its choices). It still counts: a question seen a while ago and answered
// right is recall, not the lesson just read. Only a question seen in this batch fewer than `spacing[0]` answers ago
// doesn't count (`counts: false`): that would be the lesson's answer remembered, like a right answer straight after the
// lesson.

/** A question (only its key matters here). */
export interface MasteryVariant {
  k: string;
}
export interface BatchItem {
  id: string;
  /** 'm' mastered, 'f' needs a fresh variant, 'n' not tried. */
  state: 'm' | 'f' | 'n';
  variants: MasteryVariant[];
  /** Questions on it already asked, the one seen longest ago first (mastery.cjs reuseOf): asked again only when it's out of fresh ones. */
  reuse?: MasteryVariant[];
  /** Its concept (the id before the ":" when left out). */
  kw?: string | { id: string };
  /** Concepts that must have had a question asked first (ones not in this batch don't hold it back). */
  needs?: string[];
}
export interface Turn<T extends BatchItem> {
  item: T;
  q: MasteryVariant;
  /** A fresh variant of an item missed earlier (this batch or before). */
  again: boolean;
  /** A question seen before, asked again because the item is out of fresh ones. */
  reused?: boolean;
  /** Whether a right answer masters it: false only for a reused question seen in this batch a moment ago. */
  counts?: boolean;
}
export type Outcome = 'right' | 'missed';

const conceptOf = (i: BatchItem) => (typeof i.kw === 'string' ? i.kw : i.kw?.id) || i.id.split(':')[0];

export function createBatch<T extends BatchItem>(items: T[], opts: { spacing?: [number, number]; rand?: () => number } = {}) {
  const [lo, hi] = opts.spacing || [3, 6];
  const rand = opts.rand || Math.random;
  const byId = new Map(items.map((i) => [i.id, { ...i, variants: [...i.variants] }]));
  const seen = new Set<string>();
  /** Items in learning order, still to be asked once. */
  const queue = items.map((i) => i.id);
  /** Misses waiting for their turn: back once `due` answers have been given. */
  let pending: { id: string; due: number }[] = [];
  /** Items whose next question isn't written yet. */
  const waiting = new Set<string>();
  /** Items asked again after a miss (so the card can say so). */
  const missed = new Set(items.filter((i) => i.state === 'f').map((i) => i.id));
  const right = new Set<string>();
  /** The concepts in this batch, and those a question has been asked on. */
  const concepts = new Set(items.map(conceptOf));
  const asked = new Set<string>();
  let answered = 0;
  let current: Turn<T> | null = null;

  /** When each question was last shown in this batch (how many answers had been given then). */
  const shownAt = new Map<string, number>();
  const fresh = (id: string) => byId.get(id)!.variants.find((v) => !seen.has(v.k)) || null;
  const turn = (id: string): Turn<T> | null => {
    const q = fresh(id);
    if (!q) {
      waiting.add(id);
      return null;
    }
    waiting.delete(id);
    return { item: byId.get(id)! as T, q, again: missed.has(id), reused: false, counts: true };
  };
  /**
   * An item out of fresh questions, asked again: the question not seen in this batch that was seen longest ago, else
   * the one shown in this batch longest ago (never the one just asked when it has another). Null with none at all.
   */
  const reuseTurn = (id: string): Turn<T> | null => {
    const it = byId.get(id)!;
    const all = [...(it.reuse || []), ...it.variants].filter((v, i, a) => a.findIndex((x) => x.k === v.k) === i);
    if (!all.length) return null;
    const notHere = all.filter((v) => !shownAt.has(v.k));
    const here = all.filter((v) => shownAt.has(v.k)).sort((a, b) => shownAt.get(a.k)! - shownAt.get(b.k)!);
    const q = notHere[0] || here[0];
    const at = shownAt.get(q.k);
    waiting.delete(id);
    return { item: it as T, q, again: missed.has(id), reused: true, counts: at === undefined || answered - at - 1 >= lo };
  };
  /** Whether what an item builds on has been asked (or isn't part of this batch). */
  const ready = (id: string) => (byId.get(id)!.needs || []).every((c) => !concepts.has(c) || asked.has(c));

  /**
   * The next question, or null when nothing can be asked now (done, or waiting for new questions). `reuse`: when the
   * only items left are out of fresh questions, ask one of them again with a question seen before.
   */
  function next({ reuse = false }: { reuse?: boolean } = {}): Turn<T> | null {
    if (current) return current;
    for (;;) {
      // A miss whose turn has come goes first; then the next item in order whose concepts before it have been asked;
      // with nothing else left, the earliest miss.
      const dueAt = pending.findIndex((p) => p.due <= answered);
      let id: string | undefined;
      if (dueAt >= 0) id = pending.splice(dueAt, 1)[0].id;
      else {
        const at = queue.findIndex(ready);
        if (at >= 0) id = queue.splice(at, 1)[0];
        else if (pending.length) {
          pending.sort((a, b) => a.due - b.due);
          id = pending.shift()!.id;
        }
      }
      if (!id) break;
      const t = turn(id);
      if (t) return (current = t);
    }
    // (Everything else is served: an item waiting for new questions asks one it has seen, the earliest waiting first.)
    if (reuse)
      for (const id of [...waiting]) {
        const t = reuseTurn(id);
        if (t) return (current = t);
      }
    return null;
  }

  /** The answer to the current question. A miss brings the item back as a fresh variant later in this batch. */
  function answer(outcome: Outcome) {
    if (!current) return;
    seen.add(current.q.k);
    shownAt.set(current.q.k, answered);
    answered++;
    const id = current.item.id;
    asked.add(conceptOf(current.item));
    if (outcome === 'missed') {
      missed.add(id);
      right.delete(id);
      const gap = lo + Math.floor(rand() * (hi - lo + 1));
      pending.push({ id, due: answered + gap });
    } else right.add(id);
    current = null;
  }

  /** New variants written for an item: one that was waiting gets its turn again. */
  function supply(id: string, variants: MasteryVariant[]) {
    const it = byId.get(id);
    if (!it) return;
    for (const v of variants) if (!it.variants.some((x) => x.k === v.k)) it.variants.push(v);
    if (waiting.has(id) && fresh(id)) {
      waiting.delete(id);
      pending.push({ id, due: answered });
    }
  }

  return {
    next,
    answer,
    supply,
    /** Items whose next question is still being written. */
    waiting: () => [...waiting],
    /** Answered right first try this batch (mastered). */
    mastered: () => [...right],
    /** Questions still to come (a waiting item counts once). */
    left: () => queue.length + pending.length + waiting.size + (current ? 1 : 0),
    answered: () => answered,
    done: () => !current && !queue.length && !pending.length && !waiting.size,
  };
}

/**
 * What Teach is given for a made class's item after "I don't know" or a miss (owner, 2026-12-08): the concept, never
 * the question in front of the student. The lesson is saved per concept (`k`), and the "question" Teach sees holds no
 * stem, no choices and no answer, so neither the lesson nor a follow-up can give this question's answer away. (On any
 * Kea, old or new, that writes it: an older writer just reads it as a question with an empty answer and the teaching
 * note as its explanation.)
 */
export function conceptSubject(
  courseId: string,
  code: string,
  item: { kw: { id: string; term: string; teach: string }; typeLabel: string; subTitle: string; sub?: string },
  chapter: string,
  /** The question on screen: only to see whether its answer is the concept's own name (never sent). */
  q?: { type?: string; choices?: string[]; answer?: unknown } | null,
  /** The subchapter's concepts, for a naming question with no choices. */
  others: { term: string; teach: string }[] = []
) {
  // A naming question ("What is it?" with the concept's name among the answers): a lesson on that concept would name
  // the answer. Then Teach covers every choice with equal weight (how to tell them apart), or with no choices the
  // subchapter's concepts together, and is never told which is right.
  if (q && namesConcept(item.kw.term, q)) {
    const choices = Array.isArray(q.choices) && q.choices.length >= 2 ? [...q.choices].sort((a, b) => a.localeCompare(b)) : null;
    const list = choices || others.map((o) => o.term);
    return {
      // (":r": a reading, Kea 0.167.3; the shorter step lessons saved before it aren't shown again.)
      k: choices ? `concept:${courseId}:${item.kw.id}:${hash(choices.join('\u0000'))}:r` : `concept:${courseId}:sub:${item.sub || item.kw.id.split('.').slice(0, 2).join('.')}:r`,
      q: {
        type: 'concept',
        concept: true,
        q: `Teach how to tell these apart, each in turn and with equal weight: ${list.join('; ')}. (The kind of question the student is practising: ${item.typeLabel}.) There is no particular question to solve and you are not told which one any question is about.`,
        topic: item.subTitle || chapter,
        section: item.subTitle || null,
        chapter,
        options: list,
        explain: choices ? '' : others.map((o) => `${o.term}: ${o.teach}`).join('\n').slice(0, 2000),
        answer: '',
      } as any,
      courseCode: code,
      answer: null,
      right: null,
      dunno: true,
      named: true,
    };
  }
  return {
    k: `concept:${courseId}:${item.kw.id}:r`,
    q: {
      type: 'concept',
      concept: true,
      q: `Teach the concept “${item.kw.term}” from this class (the kind of question the student is practising: ${item.typeLabel}). There is no particular question to solve: teach the concept so they can work out their own.`,
      topic: item.kw.term,
      section: item.subTitle || null,
      chapter,
      explain: item.kw.teach || '',
      // (The rest of the subchapter: the reading covers the topic around the concept, owner 2026-12-13.)
      related: others.filter((o) => o.term !== item.kw.term).map((o) => o.term).slice(0, 14),
      answer: '',
    } as any,
    courseCode: code,
    answer: null,
    right: null,
    dunno: true,
    named: false,
  };
}

// ---------- Words for a made class's progress (2026-12-13 usability review) ----------
// One unit everywhere: a SKILL (one concept asked one way: concept × question kind, the item). No "%" next to "of 30
// down" next to "13 to go". The bar's four parts, in made-class words: practice misses and "I don't know" are
// "learning" (the normal way to learn, a calm colour), and only a test's misses are "missed".
export interface SkillMarks {
  m: number;
  a: number;
  x: number;
  n: number;
}
export const SKILL_KINDS: { key: keyof SkillMarks; name: string; long: string }[] = [
  { key: 'm', name: 'Mastered', long: 'Mastered: a new question on it right, without help' },
  { key: 'a', name: 'Learning', long: 'Learning: you had a lesson or a miss on it; a new question on it comes back to check it' },
  { key: 'x', name: 'Missed on a test', long: 'Missed on a test: back to practice' },
  { key: 'n', name: 'Not started', long: 'Not started yet' },
];
/** What a skill is, said once on the class page. */
export const SKILL_MEANING = 'A skill is one concept asked one way (for example: explain it, spot it in a case, or work it out). It’s mastered when you get a new question on it right without help.';
const total = (c: SkillMarks) => c.m + c.a + c.x + c.n;
/** "4 of 15 skills mastered" (or "All 15 skills mastered", "Nothing here yet"). */
export function skillsWords(c: SkillMarks) {
  const t = total(c);
  if (!t) return 'Nothing here yet';
  if (c.m >= t) return `All ${t} skill${t === 1 ? '' : 's'} mastered`;
  return `${c.m} of ${t} skill${t === 1 ? '' : 's'} mastered`;
}
/** The bar's label for screen readers and its tooltip: "Chapter 1: 4 of 15 skills mastered · 3 learning · 8 not started". */
export function skillsTip(c: SkillMarks, label = '') {
  const parts = SKILL_KINDS.filter((k) => k.key !== 'm' && c[k.key]).map((k) => `${c[k.key]} ${k.name.toLowerCase()}`);
  return `${label ? `${label}: ` : ''}${[skillsWords(c), ...parts].join(' · ')}`;
}

// ---------- A test's answers, in words (the results screen goes over every question) ----------
interface AnyQ {
  type?: string;
  choices?: string[];
  answer?: unknown;
  unit?: string;
}
const choiceText = (q: AnyQ, i: unknown) => (typeof i === 'number' && Array.isArray(q.choices) ? q.choices[i] ?? '' : '');
/** The person's answer in words. `order`: the shown order of the choices (position → original index). */
export function answerWords(q: AnyQ, order: number[], a: unknown) {
  if (a === null || a === undefined || a === '' || (Array.isArray(a) && !a.length)) return '';
  if (q.type === 'mc') return choiceText(q, order[a as number]);
  if (q.type === 'multi') return (a as number[]).map((p) => choiceText(q, order[p])).join('; ');
  if (q.type === 'tf') return a ? 'True' : 'False';
  if (q.type === 'num') return `${a}${q.unit ? ` ${q.unit}` : ''}`;
  return String(a);
}
/** The right answer in words. */
export function rightWords(q: AnyQ) {
  if (q.type === 'mc') return choiceText(q, q.answer);
  if (q.type === 'multi') return (Array.isArray(q.answer) ? q.answer : []).map((i) => choiceText(q, i)).join('; ');
  if (q.type === 'tf') return q.answer ? 'True' : 'False';
  if (q.type === 'num') return `${q.answer}${q.unit ? ` ${q.unit}` : ''}`;
  return String(q.answer ?? '');
}

/**
 * Whether a question offers "Learn it first" (teach before testing, 2026-12-13): the first question on a concept that
 * nothing has been tried on yet (`newConcept` from mastery.cjs learn), not yet asked in this batch. Reading first
 * marks nothing missed.
 */
export const offersLearnFirst = (item: { newConcept?: boolean; kw: { id: string } }, askedConcepts: Set<string>) => !!item.newConcept && !askedConcepts.has(item.kw.id);

const plain = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** Whether a question's answers include the concept's own name (so naming the concept would give the answer away). */
export function namesConcept(term: string, q: { type?: string; choices?: string[]; answer?: unknown }) {
  const t = plain(term);
  if (!t) return false;
  const has = (s: unknown) => ` ${plain(s)} `.includes(` ${t} `);
  if (Array.isArray(q.choices) && q.choices.some(has)) return true;
  return q.type === 'blank' && has(q.answer);
}
/** A short, stable hash (FNV-1a) for a lesson key. */
function hash(s: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}
