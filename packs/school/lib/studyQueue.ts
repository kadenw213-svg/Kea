// The Study stream's order of questions, on the PC and the phone alike. Pure (no React, no settings, no imports), so
// it can be tested with node:test.
//
// Tick chapters and Start: questions come one after another until the student leaves. Each chapter's questions come
// unseen first, then the ones last missed, then the longest since last seen (as study.cjs's pick() and the old practice
// exam's choose() did), the chapters taking turns, never the same kind of question twice in a row when another kind is
// there, and the kinds in the student's mix (Settings → Practice questions). A miss (or "I don't know") comes back a
// few questions later; answering it then is a relearn answer, saved as [k, ok, 'r'] and not counted towards what's
// learned. When everything has been seen it keeps going round, misses first, with no message and no counter.
//
// Every chapter of a class ticked is the class in curriculum order: one chapter at a time (recall questions weighted
// to come first, but not only them), the next chapter joining once this one is learned (learnedAt% of its questions
// right the last time, relearn answers aside), and learned chapters still coming up about reviewShare of the time.
//
// Never stuck on one thing (Kea 0.118.1, owner: "make sure we are cycling all the curriculum and also bringing up weak
// topics but i dont want to hang up on one niche thing"):
// - A chapter not learned yet still moves the curriculum on once it has been covered: every question asked once this
//   session, or coverAfter of them. It stays in the mix as a weak chapter, coming up more often than learned ones.
// - With every chapter covered, the unlearned ones take about two turns in three, the rest the third.
// - A miss comes back once to relearn; missed again, it waits for its chapter's next round instead of coming back
//   every few questions, and relearns never make up more than about a third of the stream.
// - Within a chapter the topics take turns: the same topic doesn't come again while another one is waiting.
// - Never the same question back to back, and a question asked lately waits (up to the last three, fewer in a small
//   topic) while anything else can go first; with nothing else, a miss waiting to come back comes a little early.
//
// Rounds (Kea 0.168, the teaching review: "no counter and no end"): a round is every question in the stream asked at
// least once with no miss still waiting to come back. roundDone() says so (the stream shows a checkpoint card), and
// newRound() starts the next; progress() is the quiet line's "4 of 12 learned this round".

export interface QueueItem {
  k: string;
  type: string;
  chapter?: string | null;
  level?: string | null;
  /** The textbook section and topic: the topics take turns. */
  section?: string | null;
  topic?: string | null;
  /**
   * The place the question fills in a round, when several versions of one question take turns in it (a class's
   * must-know line: packs/school/main/variants.cjs). The order, the rounds and a miss coming back all go by the place,
   * so swap() can put another version in it. A question with none is its own place.
   */
  slot?: string;
}
/** How a question has gone (study.cjs history()). */
export interface Hist {
  seen: number;
  right: number;
  last: string;
  lastRight: boolean | null;
}
/** One answer as saved in attempts.json: a relearn answer carries 'r'. */
export type AttemptItem = [string, boolean | null] | [string, boolean | null, 'r'] | [string, null, 't'];

/** history() of packs/school/main/study.cjs, over attempts.json's contents: relearn answers count neither way. */
export function historyFrom(attempts: Record<string, { at: string; items?: unknown[][] }[]>): Record<string, Hist> {
  const out: Record<string, Hist> = {};
  for (const list of Object.values(attempts || {}))
    for (const a of Array.isArray(list) ? list : [])
      for (const [k, ok, tag] of (a.items || []) as [string, boolean | null, string?][]) {
        if (ok == null || tag === 'r') continue;
        const h = (out[k] = out[k] || { seen: 0, right: 0, last: '', lastRight: null });
        h.seen++;
        if (ok) h.right++;
        if (String(a.at) >= h.last) (h.last = String(a.at)), (h.lastRight = !!ok);
      }
  return out;
}

/**
 * `n` of `items` (in the order they should be asked first), each kind's share as close to `mix` as the items allow. A
 * kind with too few is made up from the others, in order; a kind weighted 0 is left out unless nothing else is there.
 */
export function pickByMixWith<T extends { type: string }>(items: T[], n: number, mix: Record<string, number>): T[] {
  const allowed = items.filter((i) => (mix[i.type] ?? 1) > 0);
  const pool = allowed.length ? allowed : items;
  const want = Math.min(n, pool.length);
  const byKind = new Map<string, T[]>();
  for (const it of pool) byKind.set(it.type, [...(byKind.get(it.type) || []), it]);
  const kinds = [...byKind.keys()];
  const total = kinds.reduce((t, k) => t + (mix[k] ?? 1), 0) || 1;
  // Whole shares first, then the leftover places to the kinds with the largest remainders.
  const exact = kinds.map((k) => ({ k, x: (want * (mix[k] ?? 1)) / total }));
  const quota = new Map(exact.map(({ k, x }) => [k, Math.min(Math.floor(x), byKind.get(k)!.length)]));
  let left = want - [...quota.values()].reduce((a, b) => a + b, 0);
  for (const { k } of [...exact].sort((a, b) => (b.x % 1) - (a.x % 1))) {
    if (left <= 0) break;
    if (quota.get(k)! < byKind.get(k)!.length) (quota.set(k, quota.get(k)! + 1), left--);
  }
  const chosen = new Set<T>();
  for (const k of kinds) byKind.get(k)!.slice(0, quota.get(k)).forEach((it) => chosen.add(it));
  // (Kinds that ran short: the rest of the places go to whatever comes next.)
  for (const it of pool) {
    if (chosen.size >= want) break;
    chosen.add(it);
  }
  return pool.filter((it) => chosen.has(it));
}

/** The first sentence of an explanation, and the rest (empty when it's one sentence). */
export function firstSentence(text: string): { first: string; rest: string } {
  const t = String(text || '').trim();
  // (A sentence ends at . ! or ? followed by a space and a capital, a digit or an opening bracket; "e.g. " doesn't.)
  const m = /^([\s\S]*?(?<!\b(?:e\.g|i\.e|etc|vs|approx|Fig|Eq|cf))[.!?]["”’)]?)\s+(?=[A-Z0-9(“"$\\])/.exec(t);
  if (!m || m[1].length < 12) return { first: t, rest: '' };
  return { first: m[1], rest: t.slice(m[0].length).trim() };
}

export interface QueueOptions {
  /** Each question's history before this session (relearn answers already left out). */
  history?: Record<string, Hist>;
  /** The chapters in the order to take them (the class's curriculum order). Others follow, as they come. */
  chapters?: string[];
  /** Curriculum progression: one chapter at a time, the next once it's learned (every chapter ticked). */
  progression?: boolean;
  /** Each kind's weight (Settings → Practice questions); 0 leaves it out unless nothing else is there. */
  mix?: Record<string, number>;
  /** A miss comes back this many questions later, give or take one (at least 2). */
  missGap?: number;
  /** Progression: the share of questions from chapters already learned. */
  reviewShare?: number;
  /** Progression: a chapter is learned at this % of its questions right the last time. */
  learnedAt?: number;
  /** Progression: a chapter not learned yet moves the curriculum on after this many of its questions (default 20). */
  coverAfter?: number;
  rand?: () => number;
}
export interface Served<T> {
  item: T;
  /** Shown again after a miss: its answer is a relearn answer. */
  relearn: boolean;
  /** Its place in the stream (0 first). */
  at: number;
}

// Progression: how much more often a question of each level comes in the chapter being learned (no level: apply).
const LEVEL_WEIGHT: Record<string, number> = { recall: 3, apply: 1.5, multistep: 1 };
const levelOf = (it: QueueItem) => (it.level && LEVEL_WEIGHT[it.level] ? it.level : 'apply');

export function createQueue<T extends QueueItem>(all: T[], o: QueueOptions = {}) {
  const rand = o.rand || Math.random;
  const mix = o.mix || {};
  const base = o.history || {};
  const missGap = Math.max(2, Math.round(o.missGap ?? 4));
  const reviewShare = Math.max(0, Math.min(1, o.reviewShare ?? 0.25));
  const learnedAt = Math.max(0, Math.min(100, o.learnedAt ?? 80)) / 100;
  const coverAfter = Math.max(5, Math.round(o.coverAfter ?? 20));
  const allowed = all.filter((it) => (mix[it.type] ?? 1) > 0);
  const items = [...(allowed.length ? allowed : all)];
  const chOf = (it: T) => it.chapter || '';
  /** A question's place (see QueueItem.slot): everything below is kept by place, not by question. */
  const sk = (it: T) => it.slot || it.k;
  const at = (place: string) => items.find((x) => sk(x) === place)!;
  const byCh = new Map<string, T[]>();
  for (const ch of o.chapters || []) byCh.set(ch, []);
  for (const it of items) {
    if (!byCh.has(chOf(it))) byCh.set(chOf(it), []);
    byCh.get(chOf(it))!.push(it);
  }
  for (const [ch, list] of byCh) if (!list.length) byCh.delete(ch);
  const order = [...byCh.keys()];
  const typeWeight = new Map<string, number>();
  for (const it of items) typeWeight.set(it.type, Math.max(mix[it.type] ?? 1, allowed.length ? 0 : 1) || 1);
  let weightSum = [...typeWeight.values()].reduce((a, b) => a + b, 0) || 1;

  // This session's answers (not relearn ones): the newest say how a question stands.
  const sess = new Map<string, { lastRight: boolean | null; tick: number }>();
  const cycle = new Map<string, Set<string>>(order.map((ch) => [ch, new Set()]));
  const jitter = new Map<string, number>();
  const pending: { k: string; due: number }[] = [];
  const typeCount = new Map<string, number>();
  const learnedNow = new Set<string>();
  // Chapters covered this session (a round done, or coverAfter asked), and how many each has had.
  const covered = new Set<string>();
  const askedIn = new Map<string, number>();
  // Questions already relearned once this session, and whether each question served was a relearn (newest last).
  const relearned = new Set<string>();
  const recentRelearn: boolean[] = [];
  // The last few topics asked (newest last).
  const recentTopics: string[] = [];
  // The last few questions asked (newest last), and this round's questions asked and those right the first time.
  const recentKeys: string[] = [];
  const spacing = Math.max(1, Math.min(3, items.length - 1));
  const roundSeen = new Set<string>();
  const roundRight = new Set<string>();
  // A question asked for next (Try one like it, with no AI): served as a fresh question.
  let forced: string | null = null;
  const topicOf = (it: T) => `${chOf(it)}\u0000${it.topic || it.section || ''}`;
  let served = 0;
  let last: T | null = null;
  let turn = 0;
  let reviewTurn = 0;

  const lastRight = (it: T) => (sess.has(sk(it)) ? sess.get(sk(it))!.lastRight : (base[it.k]?.lastRight ?? null));
  const seenEver = (it: T) => sess.has(sk(it)) || (base[it.k]?.seen || 0) > 0;
  /** 0 unseen, 1 last missed, 2 the rest. */
  const tier = (it: T) => (!seenEver(it) ? 0 : lastRight(it) === false ? 1 : 2);
  /** When last seen (this session's answers newest of all). */
  const when = (it: T) => (sess.has(sk(it)) ? 1e15 + sess.get(sk(it))!.tick : Date.parse(base[it.k]?.last || '') || 0);
  const jit = (it: T) => {
    if (!jitter.has(sk(it))) jitter.set(sk(it), rand());
    return jitter.get(sk(it))!;
  };
  const rank = (a: T, b: T) => tier(a) - tier(b) || (tier(a) ? when(a) - when(b) : 0) || jit(a) - jit(b);

  const isLearned = (ch: string) => {
    if (learnedNow.has(ch)) return true;
    const list = byCh.get(ch) || [];
    const ok = list.length > 0 && list.filter((it) => lastRight(it) === true).length / list.length >= learnedAt;
    if (ok) learnedNow.add(ch);
    return ok;
  };
  /** Progression: the chapter being learned (the first neither learned nor covered, in order), or null when none is. */
  const current = () => order.find((ch) => !isLearned(ch) && !covered.has(ch)) ?? null;
  const isPending = (place: string) => pending.some((p) => p.k === place);
  const lastPlace = () => (last ? sk(last) : null);

  /** A chapter's questions not yet asked in this round (a new round once all have been). */
  const candidates = (ch: string): T[] => {
    const done = cycle.get(ch)!;
    let list = byCh.get(ch)!.filter((it) => !done.has(sk(it)) && !isPending(sk(it)));
    if (!list.length) {
      covered.add(ch);
      done.clear();
      for (const it of byCh.get(ch)!) jitter.delete(sk(it));
      list = byCh.get(ch)!.filter((it) => !isPending(sk(it)));
    }
    const fresh = list.filter((it) => !recentKeys.includes(sk(it)));
    return fresh.sort(rank);
  };
  /** A chapter's questions not asked lately, else any but the last one (only when nothing better is anywhere). */
  const anyOf = (ch: string): T[] => {
    const list = byCh.get(ch)!.filter((it) => !isPending(sk(it)) && sk(it) !== lastPlace());
    // (Out of this round's order, but still the one asked longest ago: the round's leftovers can wait.)
    const old = list.filter((it) => !recentKeys.includes(sk(it)));
    return (old.length ? old : list).sort(rank);
  };

  /** The kind of question the mix wants next, of those given. */
  const wantedType = (types: string[]) => {
    let best = types[0];
    let score = -Infinity;
    for (const t of types) {
      const d = ((typeWeight.get(t) || 1) / weightSum) * (served + 1) - (typeCount.get(t) || 0);
      if (d > score) (score = d), (best = t);
    }
    return best;
  };

  /** The question to ask from a chapter's candidates: the best tier, the kind the mix wants, not the last kind. */
  const choose = (list: T[], weighted: boolean): T | null => {
    if (!list.length) return null;
    const other = list.filter((it) => it.type !== last?.type);
    const pool = other.length ? other : list;
    const top = tier(pool[0]);
    const tierBest = pool.filter((it) => tier(it) === top);
    // (A topic not asked lately first, so one niche topic never runs on.)
    const freshTopic = tierBest.filter((it) => !recentTopics.includes(topicOf(it)));
    const best = freshTopic.length ? freshTopic : tierBest;
    const type = wantedType([...new Set(best.map((it) => it.type))]);
    const ofType = best.filter((it) => it.type === type);
    if (!weighted) return ofType[0];
    // (Learning a chapter: recall questions more often first, then apply, then multi-step.)
    const total = ofType.reduce((t, it) => t + LEVEL_WEIGHT[levelOf(it)], 0);
    let r = rand() * total;
    for (const it of ofType) if ((r -= LEVEL_WEIGHT[levelOf(it)]) <= 0) return it;
    return ofType[ofType.length - 1];
  };

  /** The chapters to draw from this turn, in the order to try them. */
  const chaptersNow = (): { list: string[]; weighted: boolean } => {
    if (!o.progression) {
      const start = turn++ % order.length;
      return { list: [...order.slice(start), ...order.slice(0, start)], weighted: false };
    }
    const cur = current();
    // Behind the chapter being learned: weak ones (covered, not learned) and learned ones.
    const weak = order.filter((ch) => ch !== cur && !isLearned(ch) && covered.has(ch));
    const learned = order.filter((ch) => ch !== cur && isLearned(ch));
    const rotate = (list: string[]) => {
      const start = reviewTurn++ % list.length;
      return [...list.slice(start), ...list.slice(0, start)];
    };
    if (!cur) {
      // Everything covered: the unlearned chapters about two turns in three, then every chapter in turn.
      if (weak.length && rand() < 0.65) return { list: [...rotate(weak), ...learned], weighted: false };
      const start = turn++ % order.length;
      return { list: [...order.slice(start), ...order.slice(0, start)], weighted: false };
    }
    const behind = [...weak, ...learned];
    // (Weak chapters come back more than learned ones: half again the review share, and first in line.)
    const share = Math.min(0.5, reviewShare * (weak.length ? 1.5 : 1));
    if (behind.length && rand() < share) {
      const first = weak.length && (rand() < 0.7 || !learned.length) ? rotate(weak) : rotate(learned.length ? learned : weak);
      return { list: [...first, ...behind.filter((c) => !first.includes(c)), cur], weighted: false };
    }
    return { list: [cur, ...behind], weighted: true };
  };

  const take = (it: T, relearn: boolean): Served<T> => {
    if (!relearn) {
      const ch = chOf(it);
      cycle.get(ch)?.add(sk(it));
      askedIn.set(ch, (askedIn.get(ch) || 0) + 1);
      if ((askedIn.get(ch) || 0) >= Math.min(coverAfter, byCh.get(ch)?.length || 0)) covered.add(ch);
    } else relearned.add(sk(it));
    recentRelearn.push(relearn);
    if (recentRelearn.length > 6) recentRelearn.shift();
    recentTopics.push(topicOf(it));
    if (recentTopics.length > 3) recentTopics.shift();
    recentKeys.push(sk(it));
    while (recentKeys.length > spacing) recentKeys.shift();
    roundSeen.add(sk(it));
    typeCount.set(it.type, (typeCount.get(it.type) || 0) + 1);
    last = it;
    return { item: it, relearn, at: served++ };
  };

  return {
    /** The next question (null only when there are none at all). */
    next(): Served<T> | null {
      if (!order.length) return null;
      if (forced) {
        const it = items.find((x) => x.k === forced || sk(x) === forced);
        forced = null;
        if (it) {
          const waiting = pending.findIndex((p) => p.k === sk(it));
          if (waiting >= 0) pending.splice(waiting, 1);
          return take(it, false);
        }
      }
      pending.sort((a, b) => a.due - b.due);
      const dueAt = pending.findIndex((p) => p.due <= served && p.k !== lastPlace());
      const { list, weighted } = chaptersNow();
      // A miss coming back, unless it's the same kind as the last one and something else can go first (once), or
      // relearns already make up a third of the last six and something new is there.
      if (dueAt >= 0) {
        const p = pending[dueAt];
        const it = at(p.k);
        const sameKind = it.type === last?.type && p.due >= served;
        const crowded = recentRelearn.filter(Boolean).length >= 2;
        const alt = sameKind || crowded ? list.flatMap((ch) => candidates(ch)).some((x) => !sameKind || x.type !== last?.type) : false;
        if (!alt) {
          pending.splice(dueAt, 1);
          return take(it, true);
        }
      }
      // The first chapter in turn with something of a different kind; failing that, the first with anything.
      for (const ch of list) {
        const pick = choose(candidates(ch).filter((x) => x.type !== last?.type), weighted && ch === list[0]);
        if (pick) return take(pick, false);
      }
      for (const ch of list) {
        const pick = choose(candidates(ch), weighted && ch === list[0]);
        if (pick) return take(pick, false);
      }
      // (Everything else was asked lately: a miss waiting to come back, a little early, before repeating one.)
      const early = pending.findIndex((p) => p.k !== lastPlace());
      if (early >= 0) return take(at(pending.splice(early, 1)[0].k), true);
      for (const ch of list) {
        const pick = choose(anyOf(ch), weighted && ch === list[0]);
        if (pick) return take(pick, false);
      }
      // (One question in all: it, again.)
      const p = pending.shift();
      if (p) return take(at(p.k), true);
      return last ? take(last, false) : null;
    },
    /**
     * How a question went (null: unmarked). A miss comes back in missGap ± 1 questions; `sooner` (the lesson's Try one
     * was missed too) one question earlier than that, never closer than 2.
     */
    answer(s: Served<T>, ok: boolean | null, sooner = false) {
      const place = sk(s.item);
      if (!s.relearn && ok != null) sess.set(place, { lastRight: ok, tick: s.at });
      if (!s.relearn && ok === true) roundRight.add(place);
      if (!s.relearn && ok === false) roundRight.delete(place);
      // (Relearned once already this session: it waits for its chapter's next round instead.)
      if (ok === false && !isPending(place) && !relearned.has(place)) {
        const gap = Math.max(2, missGap - (sooner ? 1 : 0) + Math.floor(rand() * 3) - 1);
        pending.push({ k: place, due: s.at + gap });
      }
    },
    /** A miss already answered whose lesson's Try one was missed too: it comes back one question sooner (the phone, which saves an answer as it's given). */
    sooner(s: Served<T>) {
      const p = pending.find((x) => x.k === sk(s.item));
      if (p) p.due = Math.max(s.at + 2, p.due - 1);
    },
    /** Progression: the chapter being learned now (null when not in progression, or every chapter is learned). */
    current: () => (o.progression ? current() : null),
    /** Every question asked this round, and no miss waiting to come back: time for the checkpoint card. */
    roundDone: () => items.length > 0 && items.every((it) => roundSeen.has(sk(it))) && !pending.length,
    /** The next round: the counts start again (the order carries on). */
    newRound() {
      roundSeen.clear();
      roundRight.clear();
    },
    /** This round: questions in the stream, asked, and right the first time they were asked. */
    progress: () => ({ total: items.length, asked: items.filter((it) => roundSeen.has(sk(it))).length, learned: items.filter((it) => roundRight.has(sk(it))).length }),
    /** A question on the same topic never answered before (not this one): for Try one like it, with no AI. */
    unseenLike(k: string): T | null {
      const it = items.find((x) => x.k === k || sk(x) === k);
      if (!it) return null;
      const same = (x: T) => sk(x) !== sk(it) && chOf(x) === chOf(it) && (x.topic || x.section || '') === (it.topic || it.section || '');
      return items.filter((x) => same(x) && !seenEver(x) && !roundSeen.has(sk(x)) && !isPending(sk(x))).sort((a, b) => jit(a) - jit(b))[0] || null;
    },
    /** Ask this question next (once). */
    serveNext(k: string) {
      forced = k;
    },
    /**
     * More questions join the stream while it runs (Kea 0.173: the next concept's, written while the student works, and
     * a spare after a miss). One already there is left as it is. They are asked in their chapter's turn like the rest.
     */
    add(more: T[]) {
      let added = 0;
      for (const it of more) {
        if (!it?.k || items.some((x) => x.k === it.k || sk(x) === sk(it))) continue;
        items.push(it);
        const ch = chOf(it);
        if (!byCh.has(ch)) {
          byCh.set(ch, []);
          order.push(ch);
        }
        if (!cycle.has(ch)) cycle.set(ch, new Set());
        byCh.get(ch)!.push(it);
        // (A chapter counted as learned or covered before these came has more to ask now.)
        learnedNow.delete(ch);
        covered.delete(ch);
        if (!typeWeight.has(it.type)) typeWeight.set(it.type, (mix[it.type] ?? 1) || 1);
        added++;
      }
      weightSum = [...typeWeight.values()].reduce((a, b) => a + b, 0) || 1;
      return added;
    },
    /**
     * Another version of a question takes its place (the same `slot`): it is what that place asks from now on, in
     * this round's miss coming back and in the rounds after. How the place has gone stays with the place. A question
     * whose place isn't in the stream is left out. Returns whether anything changed.
     */
    swap(it: T) {
      if (!it?.k) return false;
      const i = items.findIndex((x) => sk(x) === sk(it));
      if (i < 0 || items[i].k === it.k) return false;
      const old = items[i];
      items[i] = it;
      const list = byCh.get(chOf(old));
      const j = list ? list.indexOf(old) : -1;
      if (j >= 0) list![j] = it;
      if (!base[it.k] && base[old.k]) base[it.k] = base[old.k];
      if (last === old) last = it;
      return true;
    },
    learned: () => order.filter(isLearned)
  };
}

/**
 * The stream's answers waiting to be saved: each saved exactly once, in order, by take(). A written answer still being
 * marked holds back itself and everything after it until it's marked; `final` (leaving) takes everything, an unmarked
 * one as null.
 */
export function createLog() {
  const entries: { k: string; ok: boolean | null; r: boolean; pending: boolean; t?: boolean }[] = [];
  let cursor = 0;
  return {
    /** An answer (pending: still being marked). Its index, for mark(). */
    add(k: string, ok: boolean | null, relearn: boolean, pending = false) {
      entries.push({ k, ok, r: relearn, pending });
      return entries.length - 1;
    },
    /**
     * "Teach me this" was opened from question `k` (Kea 0.173): saved as [k, null, 't'] after that question's own
     * answer, so the answer itself isn't read as helped. It counts in no score.
     */
    note(k: string) {
      entries.push({ k, ok: null, r: false, pending: false, t: true });
    },
    mark(i: number, ok: boolean | null) {
      const e = entries[i];
      if (e && e.pending) (e.ok = ok), (e.pending = false);
    },
    /** Answers not saved yet. */
    waiting: () => entries.length - cursor,
    /** The answers to save now (each only ever returned once). */
    take(final = false): AttemptItem[] {
      const out: AttemptItem[] = [];
      while (cursor < entries.length && (final || !entries[cursor].pending)) {
        const e = entries[cursor++];
        out.push(e.t ? [e.k, null, 't'] : e.r ? [e.k, e.pending ? null : e.ok, 'r'] : [e.k, e.pending ? null : e.ok]);
        e.pending = false;
      }
      return out;
    }
  };
}
