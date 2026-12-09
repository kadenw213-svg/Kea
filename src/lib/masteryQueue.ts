// A learn batch in a made-by-you class (mastery.cjs, Kea Suite memory/mastery-classes.md): which question comes next.
//
// The items not mastered yet go in learning order, one variant each. An item missed ("I don't know" or a wrong pick)
// comes back later in the same batch as a fresh variant (a question never asked before), after `spacing` other questions
// (3 to 6 by default, picked at random each time), or sooner when nothing else is left. An item with no fresh variant
// yet waits until new ones are written in the background (`supply`). A variant is never asked twice.

/** A question (only its key matters here). */
export interface MasteryVariant {
  k: string;
}
export interface BatchItem {
  id: string;
  /** 'm' mastered, 'f' needs a fresh variant, 'n' not tried. */
  state: 'm' | 'f' | 'n';
  variants: MasteryVariant[];
}
export interface Turn<T extends BatchItem> {
  item: T;
  q: MasteryVariant;
  /** A fresh variant of an item missed earlier (this batch or before). */
  again: boolean;
}
export type Outcome = 'right' | 'missed';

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

  /** The next question, or null when nothing can be asked now (done, or waiting for new questions). */
  function next(): Turn<T> | null {
    if (current) return current;
    for (;;) {
      // A miss whose turn has come goes first; then the next item in order; with nothing else left, the earliest miss.
      const dueAt = pending.findIndex((p) => p.due <= answered);
      let id: string | undefined;
      if (dueAt >= 0) id = pending.splice(dueAt, 1)[0].id;
      else if (queue.length) id = queue.shift();
      else if (pending.length) {
        pending.sort((a, b) => a.due - b.due);
        id = pending.shift()!.id;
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
