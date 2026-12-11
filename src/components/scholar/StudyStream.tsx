// The Study stream: tick chapters, Start, and questions come one after another until Exit (or Esc). No counters, no
// score, no end: a miss comes back a few questions later, and once everything has been seen it keeps going round, misses
// first (the order is src/lib/studyQueue.ts, shared with the phone). Multiple choice and true-or-false check on the
// click; Enter (or Next) goes on. A right answer says just "Correct." (Show why opens the rest) and never starts a
// lesson, typed answers too.
//
// A miss or "I don't know" ("the lesson takes the stage", research/2026-12-03-study-teach-ux.md): the verdict and the
// right answer show in place at once, and the lesson starts being written. After a short pause (study.teach.hold) the
// question folds up into a slim header (the question, your answer, the right answer; Q drops the whole question back
// down) and the lesson rises into the same column at full width: In short and the worked solution first (no AI), then
// the lesson by its parts, ending in Try one. Enter is Next from anywhere; Esc goes back to the question view, then
// exits. The phases: asking → verdict → teaching (staged). Settings → Study: teachOnWrong and teachOnDontKnow.
//
// Answers are saved under one bucket per class, `stream-<courseId>` (no set file), every 10 answers and on leaving,
// each exactly once. A fill-in-the-blank still being marked is held until it is. An answer to a question shown again
// after a miss is saved as a relearn answer ([k, ok, 'r']), which doesn't count towards what's learned.
//
// Once a question is answered, Teach me puts a lesson on the stage (Teach.tsx), and the Encyclopedia (L) opens as a
// drawer over the right edge; highlighting words offers Teach and Look up for just those. None of it is there before
// answering, so it can't give the answer away.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ChevronDown, ChevronUp, Globe, GraduationCap, Check, X } from 'lucide-react';
import { api, StudyHistory, StudyQuestion, StudySetFull } from '../../lib/api';
import { useScholar } from './scholarStore';
import { Answer, QuestionCard, Shown, grade, showQuestion } from './Study';
import { StarButton } from './StudyModes';
import { judgeBlank } from '../../lib/blank';
import { setting } from '../../lib/settings';
import { createLog, createQueue, Served } from '../../lib/studyQueue';
import { streamSettings, studyMix } from '../../lib/studyMix';
import { playRight, playWrong } from '../../lib/sound';
import { LookUpChip, useStudySide } from './StudySide';
import { TeachStage, TeachStageHandle, TeachSubject } from './Teach';
import { InShort, Walkthrough, isWorked } from './Explanation';
import { MathText } from './MathText';
import { StudyImage } from './StudyImage';
import { reducedMotion } from './lesson/env';
import { holdMs, lessonWanted } from './lesson/phase';

/** What a stream asks: chapters (or some of their topics), and/or the class's bookmarked questions. */
export interface StreamScope {
  courseId: string;
  code: string;
  /** The chapters ticked, in the class's order. */
  chapters: string[];
  /** Only some topics ticked: "chapter \0 section" for each. (Not given: the whole of each chapter.) */
  topics?: string[];
  /** The class's bookmarked questions too (or only them, with no chapters). */
  bookmarks?: boolean;
  /** Your weak-spot questions too, by key (from Study's Weak spots row). */
  weak?: string[];
  /** Exactly these questions, by key: one test's own (its Study for this button). */
  keys?: string[];
  /** The header's words instead of the chapters (e.g. "Study for Lab Practical 2"). */
  title?: string;
  /** A class with no chapters: all of its questions (or, with topics, those whose "\0 section" is ticked). */
  whole?: boolean;
  /** Every chapter of the class ticked: one chapter at a time in curriculum order. */
  progression?: boolean;
}

/** Open the stream (in the full-window player). */
export const openStream = (scope: StreamScope) => useScholar.getState().set({ study: `stream:${encodeURIComponent(JSON.stringify(scope))}` });
export const parseStream = (id: string): StreamScope | null => {
  try {
    return JSON.parse(decodeURIComponent(id.slice(7)));
  } catch {
    return null;
  }
};
const short = (label: string) => label.replace(/^Chapter /, 'Ch ');
// Next takes the keys (Enter) once the answer shows, without scrolling down to it: the explanation is read from its top.
const focusInPlace = (el: HTMLButtonElement | null) => el?.focus({ preventScroll: true });
/** The header's words: the class and its chapters. */
export function streamTitle(code: string, chapters: string[], bookmarks?: boolean, weak?: boolean) {
  const chs = chapters.length > 4 ? `${chapters.slice(0, 3).map(short).join(', ')} and ${chapters.length - 3} more` : chapters.map(short).join(', ');
  return [code, [chs, bookmarks ? 'Bookmarked' : '', weak ? 'Weak spots' : ''].filter(Boolean).join(' · ')].filter(Boolean).join(' · ');
}

type Item = StudyQuestion & { k: string; type: string; chapter: string | null; level?: string | null };
const given = (a: Answer) => a !== null && a !== '' && !(Array.isArray(a) && !a.length);
/** Kinds checked by a click on a choice. */
const ONE_CLICK = new Set(['mc', 'tf']);

interface Card {
  served: Served<Item>;
  shown: Shown;
  /** Its place in the save log once it's been moved past (null while it's on screen). */
  logged: number | null;
  /** The blank's mark from judgeBlank, once it's come. */
  judged?: boolean;
}

/** `set`: a saved practice set's questions ("Take"); otherwise the class's questions in `scope`. */
export function StudyStream({ scope, set }: { scope?: StreamScope; set?: StudySetFull }) {
  const courseId = scope?.courseId || set?.courseId || '';
  const bucket = `stream-${(courseId || 'mine').replace(/[^A-Za-z0-9-]+/g, '-')}`;
  const [data, setData] = useState<{ items: Item[]; history: Record<string, StudyHistory>; starred: Set<string>; order: string[] } | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const src = set || (await api.scholar.studyGet(`stream:${courseId}`).catch(() => null));
      const course = courseId ? await api.scholar.course(courseId).catch(() => null) : null;
      const starred = new Set(src?.starred || []);
      const topics = scope?.topics ? new Set(scope.topics) : null;
      const chapters = new Set(scope?.chapters || []);
      const weak = new Set([...(scope?.weak || []), ...(scope?.keys || [])]);
      const all = ((src?.questions || []) as Item[]).filter((q) => q.k);
      const items = set
        ? all
        : all.filter((q) => (scope?.whole && (!topics || topics.has(`\u0000${q.section || 'Other'}`))) || (q.chapter && chapters.has(q.chapter) && (!topics || topics.has(`${q.chapter}\u0000${q.section || 'Other'}`))) || (scope?.bookmarks && starred.has(q.k)) || weak.has(q.k));
      // (The class's chapters in curriculum order; anything else after, as it comes.)
      const order = (course?.chapters || []).map((c) => c.label);
      if (live) setData({ items, history: src?.history || {}, starred, order });
    })();
    return () => {
      live = false;
    };
  }, [courseId, set?.id]);

  const queue = useMemo(() => {
    if (!data) return null;
    const s = streamSettings();
    return createQueue(data.items, { history: data.history, chapters: data.order, progression: !!scope?.progression, mix: studyMix(), missGap: s.missGap, reviewShare: s.reviewShare, learnedAt: s.learnedAt });
  }, [data]);
  const log = useRef(createLog());
  const [card, setCard] = useState<Card | null>(null);
  const [answer, setAnswerRaw] = useState<Answer>(null);
  const [revealed, setRevealed] = useState(false);
  const [dunno, setDunno] = useState(false);
  const [self, setSelf] = useState<boolean | undefined>(undefined);
  const [judged, setJudged] = useState<boolean | undefined>(undefined);
  const [starred, setStarred] = useState<Set<string>>(new Set());
  const side = useStudySide();
  const [streamEl, setStreamEl] = useState<HTMLDivElement | null>(null);
  // (The card whose miss or "I don't know" already started a lesson: once per card.)
  const taught = useRef<number | null>(null);
  // The lesson asked for on this card (it's being written from that moment), and whether it's on the stage yet.
  const [teachReq, setTeachReq] = useState<{ text: string; at: number } | null>(null);
  const [staged, setStaged] = useState(false);
  // The whole question dropped down over the lesson (Q), and the key list (?).
  const [peek, setPeek] = useState<'open' | 'closing' | null>(null);
  const [keysHelp, setKeysHelp] = useState(false);
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null);
  // (This card's lesson ended in a missed Try one: the question comes back a little sooner.)
  const sooner = useRef(false);
  const stage = useRef<TeachStageHandle>(null);
  const result = card && revealed ? (dunno ? false : grade(card.shown, answer, self, judged)) : null;
  useEffect(() => {
    if (!queue) return;
    setStarred(new Set(data!.starred));
    load();
  }, [queue]);
  useEffect(() => () => (hold.current ? clearTimeout(hold.current) : undefined), []);

  const load = () => {
    const served = queue?.next();
    setCard(served ? { served, shown: showQuestion(served.item), logged: null } : null);
    setAnswerRaw(null);
    setRevealed(false);
    setDunno(false);
    setSelf(undefined);
    setJudged(undefined);
    if (hold.current) clearTimeout(hold.current), (hold.current = null);
    setTeachReq(null);
    setStaged(false);
    setPeek(null);
    sooner.current = false;
    seen.current = false;
    document.querySelector('.st-main')?.scrollTo({ top: 0 });
  };

  /** A lesson on this card: asked for now (so it's being written from this moment), on the stage now or after the hold. */
  const beginLesson = (text: string, now: boolean) => {
    setTeachReq({ text, at: Date.now() });
    if (hold.current) clearTimeout(hold.current), (hold.current = null);
    if (now) return setStaged(true);
    // (The pause lets the right answer register before the question steps aside; reduced motion keeps it too.)
    const ms = holdMs(setting('study.teach.hold'));
    hold.current = setTimeout(() => ((hold.current = null), setStaged(true)), ms);
  };
  // The question folds up from its top: the reading starts at the lesson's top, not wherever the explanation was.
  // (seen: the lesson has been on the stage, so the question view offers "Back to the lesson".)
  const seen = useRef(false);
  useEffect(() => {
    if (staged) document.querySelector('.st-main')?.scrollTo({ top: 0 });
    if (staged) seen.current = true;
  }, [staged]);

  // The question as Teach sees it: the answer in the question's own choice numbers, not the shuffled order on screen.
  const subject: TeachSubject | null = useMemo(() => {
    if (!card || !revealed) return null;
    const q = card.shown.q;
    const o = card.shown.order;
    const mine = q.type === 'mc' && typeof answer === 'number' ? o[answer] : (q.type === 'multi' || q.type === 'match') && Array.isArray(answer) ? answer.map((x) => (x >= 0 ? o[x] : -1)) : answer;
    return { k: card.served.item.k, q, courseCode: scope?.code || set?.courseCode || '', answer: dunno ? null : mine, right: dunno ? false : result, dunno };
  }, [card, revealed, answer, result, dunno]);

  // Whether a lesson starts by itself here: "I don't know" (study.teachOnDontKnow) or a miss (study.teachOnWrong), both
  // on by default. A right answer never starts a lesson, typed or not (the owner, 2026-12-02: only "I don't know" or a
  // miss); study.teachTypedRight (Advanced, off) is the way back to a lesson after a right typed answer.
  const wantsLesson = !!card && lessonWanted({ type: card.shown.q.type, revealed, dunno, result }, setting);
  const lessonComing = wantsLesson && !!side?.canTeach;

  // The Encyclopedia and Teach wait for an answer, then work on this question.
  useEffect(() => {
    if (!card) return;
    if (!revealed) return side?.lock();
    const q = card.shown.q;
    const choices = 'choices' in q ? q.choices.join('. ') : q.type === 'match' ? q.pairs.flat().join('. ') : '';
    const answerWords = q.type === 'mc' ? q.choices[q.answer] : q.type === 'multi' ? q.answer.map((i) => q.choices[i]).join(' ') : q.type === 'tf' ? '' : 'answer' in q ? String(q.answer) : '';
    const chapter = card.served.item.chapter;
    side?.answered(chapter ? { chapter, section: q.section, topic: q.topic, query: `${q.q} ${answerWords}`, key: card.served.item.k } : null, [q.q, choices, q.explain].filter(Boolean).join('\n\n'), subject);
    if (wantsLesson && side?.canTeach && taught.current !== card.served.at) {
      taught.current = card.served.at;
      beginLesson('', false);
    }
  }, [card, revealed, result, side?.canTeach]);
  // A highlight's Teach button: a lesson on just those words, on the stage.
  const teachHere = useRef((_text: string) => {});
  teachHere.current = (text: string) => {
    if (card && revealed && side?.canTeach) beginLesson(text, true);
  };
  useEffect(() => {
    side?.stage((text) => teachHere.current(text));
    return () => side?.stage(null);
  }, [side?.stage]);
  /** What's saved: a miss on a question whose stored answer may be wrong counts neither way. */
  const saved = (r: boolean | null) => (r === false && card?.shown.q.answerDisputed ? null : r);

  // Save what's waiting (every 10 answers, and everything on leaving).
  const flush = (final: boolean) => {
    const items = log.current.take(final);
    if (!items.length) return;
    const marked = items.filter(([, ok]) => ok != null);
    api.scholar.studyAttempt(bucket, { score: marked.filter(([, ok]) => ok).length, total: marked.length, n: items.length, items, final } as any).catch(() => {});
  };
  /** The card on screen into the log (when it's moved past, or on leaving with its answer showing). */
  const record = (c: Card, r: boolean | null) => {
    if (c.logged != null) return;
    const blankWaiting = c.shown.q.type === 'blank' && !dunno && self === undefined && c.judged === undefined;
    c.logged = log.current.add(c.served.item.k, blankWaiting ? null : saved(r), c.served.relearn, blankWaiting);
    if (!blankWaiting) queue?.answer(c.served, r, sooner.current);
  };
  const latest = useRef({ card, revealed, result, record, flush });
  latest.current = { card, revealed, result, record, flush };
  useEffect(() => {
    const leave = () => {
      const l = latest.current;
      if (l.card && l.revealed) l.record(l.card, l.result);
      l.flush(true);
    };
    window.addEventListener('beforeunload', leave);
    return () => (window.removeEventListener('beforeunload', leave), leave());
  }, []);

  const next = () => {
    if (!card || !revealed) return;
    record(card, result);
    if (log.current.waiting() >= 10) flush(false);
    load();
  };

  // A blank is marked by Kea's own matching (then the local model); the mark may come after the card has moved on.
  const reveal = (a: Answer = answer) => {
    if (!card || revealed) return;
    setRevealed(true);
    const q = card.shown.q;
    if (q.type === 'blank') {
      const c = card;
      judgeBlank(typeof a === 'string' ? a : '', q.answer, q.accept || [], q.q).then((ok) => {
        c.judged = ok;
        if (c.logged != null) {
          log.current.mark(c.logged, ok === false && q.answerDisputed ? null : ok);
          queue?.answer(c.served, ok);
        } else if (latest.current.card === c) setJudged(ok);
      });
    }
  };
  const setAnswer = (a: Answer) => {
    if (revealed || !card) return;
    setAnswerRaw(a);
    if (ONE_CLICK.has(card.shown.q.type)) reveal(a);
  };

  // A sound when the verdict comes (if turned on).
  const sounded = useRef<number | null>(null);
  useEffect(() => {
    if (!card || !revealed || result == null || sounded.current === card.served.at) return;
    sounded.current = card.served.at;
    if (!streamSettings().sound) return;
    if (result) playRight();
    else playWrong();
    // TODO(phone): a light haptic tap here once @capacitor/haptics is part of the phone app (not added: no new deps).
  }, [card, revealed, result]);

  const closePeek = () => {
    if (reducedMotion()) return setPeek(null);
    setPeek('closing');
    setTimeout(() => setPeek((p) => (p === 'closing' ? null : p)), 160);
  };
  const togglePeek = () => (peek === 'open' ? closePeek() : setPeek('open'));
  const toggleLook = () => side?.show(side.tab === 'look' ? null : 'look');
  /** A Try one answer: kept on the lesson (practice, never counted), and a miss brings the question back sooner. */
  const onTry = (lessonId: string, i: number, picked: number, right: boolean) => {
    if (!right) sooner.current = true;
    if (card) (api.scholar as any).lessonTry?.(card.served.item.k, lessonId, { at: new Date().toISOString(), i, picked, right })?.catch?.(() => {});
  };

  // Keys (the table in research/2026-12-03-study-teach-ux.md): 1–9 pick a choice (or answer Try one), Enter checks or
  // goes on. On the lesson: Q the whole question, S skip to Try one, T a different way, L the Encyclopedia, / a
  // follow-up, J and K the next and previous part, Esc back to the question view (a second Esc exits). ? lists them.
  // In a text box the letters are just typing; Enter there checks first, and the next Enter goes on.
  const keys = useRef({ card, revealed, answer, next, reveal, setAnswer, staged, peek, keysHelp, teachReq, side, togglePeek, closePeek, toggleLook, beginLesson });
  keys.current = { card, revealed, answer, next, reveal, setAnswer, staged, peek, keysHelp, teachReq, side, togglePeek, closePeek, toggleLook, beginLesson };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = keys.current;
      if (!k.card || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      const tag = t?.tagName || '';
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!t?.isContentEditable;
      const q = k.card.shown.q;
      const took = () => (e.preventDefault(), e.stopImmediatePropagation());
      if (e.key === 'Escape') {
        // (In order: the key list, the Encyclopedia drawer (the player closes it), the question dropped down, the lesson
        // back to the question view; then the player's own Esc exits.)
        if (k.keysHelp) return took(), setKeysHelp(false);
        if (k.side?.tab) return;
        if (k.peek === 'open') return took(), k.closePeek();
        if (k.staged) return took(), setStaged(false);
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        if (typing) {
          if (tag === 'INPUT' && !k.revealed && given(k.answer)) (e.preventDefault(), k.reveal());
          return;
        }
        e.preventDefault();
        if (k.revealed) k.next();
        else if (given(k.answer)) k.reveal();
        return;
      }
      if (typing) return;
      if (e.key === '?') return took(), setKeysHelp((v) => !v);
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (k.staged) {
        if (key === 'q') return took(), k.togglePeek();
        if (key === 'l') return took(), k.toggleLook();
        if (stage.current?.key(key)) return took();
        return;
      }
      if (k.revealed) {
        if (key === 'l') return took(), k.toggleLook();
        // (Back to the lesson from the question view.)
        if (key === 'q' && k.teachReq) return took(), setStaged(true);
        return;
      }
      if (!/^[1-9]$/.test(e.key)) return;
      const pos = Number(e.key) - 1;
      if (q.type === 'tf' && pos < 2) k.setAnswer(pos === 0);
      else if (q.type === 'mc' && pos < k.card.shown.order.length) k.setAnswer(pos);
      else if (q.type === 'multi' && pos < k.card.shown.order.length) {
        const cur = Array.isArray(k.answer) ? (k.answer as number[]) : [];
        k.setAnswer(cur.includes(pos) ? cur.filter((x) => x !== pos) : [...cur, pos]);
      } else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!data) return <div className="spinner" />;
  if (!card)
    return (
      <div className="st-stream">
        <div className="sch-empty">{scope?.bookmarks && !scope.chapters.length ? 'No saved questions yet. Click Bookmark under any question while you study to keep it here.' : 'No questions here yet.'}</div>
      </div>
    );
  const q = card.shown.q;
  const k = card.served.item.k;
  const star = <StarButton k={k} starred={starred.has(k)} label onChange={(on) => setStarred((s) => (on ? new Set([...s, k]) : new Set([...s].filter((x) => x !== k))))} />;
  const intro = subject ? (
    <>
      <InShort q={q} s={card.shown} answer={answer} dunno={dunno} />
      {/* (Calculations: the worked solution written with the question, folded, while the lesson is written.) */}
      {isWorked(q) && <Walkthrough q={q} open={false} />}
    </>
  ) : null;
  return (
    <div className={`st-stream ${staged ? 'teaching' : ''}`} ref={setStreamEl}>
      {teachReq && (
        <div className={`st-qhead-wrap ${staged ? 'on' : ''}`} aria-hidden={!staged}>
          <div className="st-qhead-in">
            <QuestionHeader card={card} answer={answer} result={result} dunno={dunno} peek={peek === 'open'} onPeek={togglePeek} />
          </div>
          {peek && staged && (
            <div className={`st-qhead-overlay ${peek === 'closing' ? 'closing' : ''}`}>
              <QuestionPeek card={card} answer={answer} dunno={dunno} />
            </div>
          )}
        </div>
      )}
      <div className={`st-fold ${staged ? 'folded' : ''}`} {...((staged ? { inert: '' } : {}) as any)}>
        <div className="st-fold-in">
          <div key={card.served.at} className="st-stream-card">
            <QuestionCard
              s={card.shown}
              answer={answer}
              setAnswer={setAnswer}
              reveal={revealed}
              result={result}
              onSelf={(ok) => setSelf(ok)}
              dunno={dunno}
              onDontKnow={!revealed ? () => (setDunno(true), setRevealed(true)) : undefined}
              onCheck={!revealed && !ONE_CLICK.has(q.type) && given(answer) ? () => reveal() : undefined}
              brief
              lessonComing={lessonComing}
            />
            {revealed && side && (
              <div className="st-deeper">
                {side.canTeach &&
                  (teachReq ? (
                    <button className="btn sm tonal" onClick={() => setStaged(true)} title="The lesson on this question (Q)">
                      <GraduationCap size={14} /> {seen.current ? 'Back to the lesson' : 'Open the lesson'}
                    </button>
                  ) : (
                    <button className="btn sm" onClick={() => beginLesson('', true)} title="Kea teaches the idea behind this question (highlight words to be taught just those)">
                      <GraduationCap size={14} /> Teach me
                    </button>
                  ))}
                <button className={`btn sm ${side.tab === 'look' ? 'tonal' : 'ghost'}`} onClick={toggleLook} title="Look up any word or idea, or highlight one (L)">
                  <Globe size={14} /> Encyclopedia
                </button>
              </div>
            )}
            <div className="st-stream-foot">
              {star}
              <span className="grow" />
              {revealed && !staged && (
                <button className="btn primary" onClick={next} ref={focusInPlace}>
                  Next <ArrowRight size={14} />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
      {teachReq && subject && <TeachStage key={card.served.at} ref={stage} subject={subject} ask={teachReq} shown={staged} intro={intro} star={star} onNext={next} onTry={onTry} />}
      <LookUpChip root={streamEl} on={revealed} />
      {keysHelp && <KeyList onClose={() => setKeysHelp(false)} />}
    </div>
  );
}

const letter = (pos: number) => String.fromCharCode(65 + pos);

/** Your answer and the right one, as short text (for the header's chips). */
function answerChips(card: Card, answer: Answer, dunno: boolean): { yours: string | null; right: string | null } {
  const q = card.shown.q;
  const o = card.shown.order;
  const right =
    q.type === 'mc'
      ? `${letter(o.indexOf(q.answer))}  ${q.choices[q.answer]}`
      : q.type === 'multi'
        ? q.answer.map((x) => `${letter(o.indexOf(x))} ${q.choices[x]}`).join(' · ')
        : q.type === 'tf'
          ? q.answer
            ? 'True'
            : 'False'
          : q.type === 'num'
            ? `${q.answer}${q.unit ? ` ${q.unit}` : ''}`
            : q.type === 'match'
              ? null
              : String(q.answer);
  if (dunno) return { yours: 'I don’t know', right };
  const yours =
    q.type === 'mc' && typeof answer === 'number'
      ? `${letter(answer)}  ${q.choices[o[answer]]}`
      : q.type === 'multi' && Array.isArray(answer)
        ? [...answer].sort((a, b) => a - b).map((x) => `${letter(x)} ${q.choices[o[x]]}`).join(' · ')
        : q.type === 'tf' && typeof answer === 'boolean'
          ? answer
            ? 'True'
            : 'False'
          : typeof answer === 'string'
            ? answer
            : null;
  return { yours, right };
}

/** The question folded into a strip above the lesson: the question, your answer ✗, the right answer ✓. */
function QuestionHeader({ card, answer, result, dunno, peek, onPeek }: { card: Card; answer: Answer; result: boolean | null; dunno: boolean; peek: boolean; onPeek(): void }) {
  const q = card.shown.q;
  const { yours, right } = answerChips(card, answer, dunno);
  const where = [card.served.item.chapter?.replace(/^Chapter /, 'Ch '), q.topic].filter(Boolean).join(' · ');
  return (
    <div className="st-qhead">
      <button className="st-qhead-stem" onClick={onPeek} title={peek ? 'Hide the question (Q)' : 'Show the whole question (Q)'} aria-expanded={peek}>
        <span className="st-qhead-text">
          <MathText text={q.q} />
        </span>
        <span className="st-qhead-q">
          {peek ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          <kbd>Q</kbd>
        </span>
      </button>
      <div className="st-qhead-chips">
        {yours != null && result !== true && (
          <span className={`st-chip ${dunno ? 'dunno' : 'wrong'}`}>
            {!dunno && <X size={13} />}
            <span className="st-chip-label">You:</span>
            <span className="st-chip-text">
              <MathText text={yours} />
            </span>
          </span>
        )}
        {right != null && (
          <span className="st-chip right">
            <Check size={13} />
            <span className="st-chip-text">
              <MathText text={right} />
            </span>
          </span>
        )}
        {where && <span className="st-qhead-where muted">{where}</span>}
      </div>
    </div>
  );
}

/** The whole question, dropped down over the lesson (Q): its words, picture and choices, marked. No explanation: it's below. */
function QuestionPeek({ card, answer, dunno }: { card: Card; answer: Answer; dunno: boolean }) {
  const q = card.shown.q;
  const o = card.shown.order;
  const { yours, right } = answerChips(card, answer, dunno);
  return (
    <div className="st-peek">
      <div className="st-stem">
        <MathText text={q.q} />
        <StudyImage src={q.image} credit={q.image_credit} />
      </div>
      {(q.type === 'mc' || q.type === 'multi') && (
        <div className="st-choices">
          {o.map((orig, pos) => {
            const on = !dunno && (q.type === 'mc' ? answer === pos : Array.isArray(answer) && answer.includes(pos));
            const correct = q.type === 'mc' ? q.answer === orig : q.answer.includes(orig);
            return (
              <div key={pos} className={`st-choice ${on ? 'on' : ''} ${correct ? 'correct' : ''} ${on && !correct ? 'incorrect' : ''}`}>
                <span className="st-letter">{letter(pos)}</span>
                <span>
                  <MathText text={q.choices[orig]} />
                </span>
              </div>
            );
          })}
        </div>
      )}
      {q.type !== 'mc' && q.type !== 'multi' && (
        <div className="st-peek-lines">
          {yours != null && (
            <div>
              <span className="muted">Your answer: </span>
              <MathText text={yours} />
            </div>
          )}
          {right != null && (
            <div>
              <span className="muted">The answer: </span>
              <MathText text={right} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const KEYS: [string, string, string][] = [
  ['1–9', 'Pick a choice', 'Answer Try one'],
  ['Enter', 'Check, then Next', 'Next (back to your questions)'],
  ['Q', '', 'Show or hide the whole question'],
  ['S', '', 'Skip to Try one'],
  ['T', '', 'Teach it a different way'],
  ['L', 'Encyclopedia (once answered)', 'Encyclopedia'],
  ['/', '', 'Ask a follow-up'],
  ['J / K', '', 'Next / previous part of the lesson'],
  ['Esc', 'Exit', 'Back to the question; again to exit'],
  ['?', 'These keys', 'These keys']
];

function KeyList({ onClose }: { onClose(): void }) {
  return (
    <div className="st-keys-bg" onClick={onClose}>
      <div className="st-keys" role="dialog" aria-label="Keys" onClick={(e) => e.stopPropagation()}>
        <div className="st-keys-head">
          <b>Keys</b>
          <button className="icon-btn sm" onClick={onClose} title="Close (Esc)">
            <X size={15} />
          </button>
        </div>
        <table>
          <thead>
            <tr>
              <th />
              <th>On a question</th>
              <th>On a lesson</th>
            </tr>
          </thead>
          <tbody>
            {KEYS.map(([k, a, b]) => (
              <tr key={k}>
                <td>
                  <kbd>{k}</kbd>
                </td>
                <td>{a}</td>
                <td>{b}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="muted small">Letters do nothing while you’re typing in a box.</div>
      </div>
    </div>
  );
}
