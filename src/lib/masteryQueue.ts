// A learn batch in a made-by-you class (mastery.cjs, Kea Suite memory/mastery-classes.md): which question comes next.
//
// The items not mastered yet go in learning order, one variant each. Building order (owner, 2026-12-08): an item whose
// `needs` names concepts in this batch waits until a question on each of them has been asked, so a later concept never
// comes before the ones it builds on (and a concept's later kinds wait for its first). An item missed ("I don't know"
// or a wrong pick) comes back later in the same batch as a fresh variant (a question never asked before), after
// `spacing` other questions (3 to 6 by default, picked at random each time), or sooner when nothing else is left. An
// item with no fresh variant yet waits until new ones are written in the background (`supply`). A variant is never
// asked twice.

/** A question (only its key matters here). */
export interface MasteryVariant {
  k: string;
}
export interface BatchItem {
  id: string;
  /** 'm' mastered, 'f' needs a fresh variant, 'n' not tried. */
  state: 'm' | 'f' | 'n';
  variants: MasteryVariant[];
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

  const fresh = (id: string) => byId.get(id)!.variants.find((v) => !seen.has(v.k)) || null;
  const turn = (id: string): Turn<T> | null => {
    const q = fresh(id);
    if (!q) {
      waiting.add(id);
      return null;
    }
    waiting.delete(id);
    return { item: byId.get(id)! as T, q, again: missed.has(id) };
  };
  /** Whether what an item builds on has been asked (or isn't part of this batch). */
  const ready = (id: string) => (byId.get(id)!.needs || []).every((c) => !concepts.has(c) || asked.has(c));

  /** The next question, or null when nothing can be asked now (done, or waiting for new questions). */
  function next(): Turn<T> | null {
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
      if (!id) return null;
      const t = turn(id);
      if (t) return (current = t);
    }
  }

  /** The answer to the current question. A miss brings the item back as a fresh variant later in this batch. */
  function answer(outcome: Outcome) {
    if (!current) return;
    seen.add(current.q.k);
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
