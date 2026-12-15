// The Study stream: tick chapters, Start, and questions come one after another until Exit (or Esc). A miss comes back a
// few questions later, and once everything has been seen it keeps going round, misses first (the order is
// src/lib/studyQueue.ts, shared with the phone). Multiple choice and true-or-false check on the click; typed answers and
// select-all on Check (or Enter); Enter (or Next) goes on. A right answer says just "Correct." (Show why opens the rest)
// and never starts a lesson, typed answers too. A written answer nobody could mark waits for your Yes or No.
//
// Where you are (the teaching review, 2026-12-13): a quiet line ("Ch 7 · 4 of 12 right this round"; a real class has the bar there, Kea 0.173); once every
// question has been asked with nothing waiting to come back, a checkpoint card (right the first time, the misses put right
// when they came back, what's still to fix: roundText in lesson/streamView.ts; Keep going / Back to chapters); and Exit
// (or Esc) shows a recap first (answered, right, what went to Weak spots, Review the N you missed). The counter counts a
// right answer the moment it's given.
//
// A miss ("the lesson takes the stage", research/2026-12-03-study-teach-ux.md): the verdict and the right answer show in
// place at once, and the lesson starts being written. After a short pause (study.teach.hold) the question folds up into
// a slim header (the question, your answer, the right answer, each option of a select-all; Show the question puts the
// whole question at the top of the lesson) and the lesson rises into the same column at full width: In short (why not
// your pick, the explanation, the reason for every other choice) and the worked solution first (no AI), then the lesson
// by its parts, ending in Try one. Enter is Next from anywhere; Esc goes back to the question view, then the recap.
//
// "I don't know" teaches first, as a made class does (study.dontKnowFirst, on): the answer stays hidden, a start on it
// shows that gives nothing away, and the lesson is written not to name the answer (TeachSubject.hide). Then pick an
// answer, or Show the answer; either way it is saved as a miss and comes back later.
//
// With no AI here (signed out of Kea's AI): no lesson is started that would only fail. A miss shows the whole free
// explanation on the card with a calm grey "Full lessons come with a free Kea account · Sign in" line, a lesson saved
// earlier still opens, and Try one like it serves an unseen question on the same topic.
//
// Answers are saved under one bucket per class, `stream-<courseId>` (no set file), every 10 answers and on leaving,
// each exactly once. A fill-in-the-blank still being marked is held until it is. An answer to a question shown again
// after a miss is saved as a relearn answer ([k, ok, 'r']), which doesn't count towards what's learned.
//
// Once a question is answered, Teach me puts a lesson on the stage (Teach.tsx), and the Encyclopedia (L) opens as a
// drawer over the right edge; highlighting words offers Teach and Look up for just those. None of it is there before
// answering, so it can't give the answer away.
//
// A real class (Kea 0.173): its questions are the ones written for the must-know ideas of its chapters, one concept at
// a time (electron/scholar/questions.cjs). Opening the stream writes the first concepts' when there are none yet
// ("Writing questions from your class…"), the next concept's are written while you work, and a miss gets one more
// question on the same line. They carry no explanation: the lesson teaches. Offline the stream says "Studying needs
// internet: Kea teaches with Claude" (a question already on screen is still marked). A typed answer marked wrong has a
// quiet "Count it as right", which adds your wording to that question's accepted answers.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ChevronDown, ChevronUp, Globe, GraduationCap, Check, RotateCcw, X } from 'lucide-react';
import { api, ConceptStates, StudyHistory, StudyQuestion, StudySetFull } from '../../lib/api';
import { ConceptBar } from './ConceptBar';
import { addCounts, countsTotal } from '../../lib/conceptBar';
import { uid } from '../../lib/util';
import { studyPageId } from './studyIds';
import { useScholar } from './scholarStore';
import { Answer, QuestionCard, Shown, grade, showQuestion } from './Study';
import { StarButton } from './StudyModes';
import { judgeBlank } from '../../lib/blank';
import { typedRight } from '../../lib/typedAnswer';
import { setting } from '../../lib/settings';
import { createLog, createQueue, Served } from '../../lib/studyQueue';
import { streamSettings, studyMix } from '../../lib/studyMix';
import { playRight, playWrong } from '../../lib/sound';
import { LookUpChip, useStudySide } from './StudySide';
import { SignInLine, TeachStage, TeachStageHandle, TeachSubject, lessonFits, useTeachAvailability } from './Teach';
import { answerChips, hintOf, nameList, recapOf, roundText, savedLessonFor, type Recap, type SessionAnswer } from './lesson/streamView';
import '../../styles/studyStream.css';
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
  /** Its place in this session's answers (the recap). */
  at?: number;
  /** "I don't know" was pressed: saved as a miss whatever comes after. */
  dunno?: boolean;
}

/** `set`: a saved practice set's questions ("Take"); otherwise the class's questions in `scope`. */
export function StudyStream(props: { scope?: StreamScope; set?: StudySetFull }) {
  // (A new scope, e.g. "Review the N you missed" from the recap, is a new session: its own queue, log and recap.)
  return <Stream key={props.set?.id || JSON.stringify(props.scope || {})} {...props} />;
}

/** The words for the progress line and the checkpoint: the topics ticked, else the chapters. */
function scopeLabel(scope?: StreamScope, set?: StudySetFull) {
  // (A title may start with the class code, which the player's title already shows.)
  if (scope?.title) {
    const t = scope.title.replace(/^Study for /, '');
    const pre = `${scope.code} · `;
    return scope.code && t.startsWith(pre) ? t.slice(pre.length) : t;
  }
  const topics = (scope?.topics || []).map((t) => t.split('\u0000')[1]).filter(Boolean);
  const names = topics.length ? topics : (scope?.chapters || set?.chapters || []).map(short);
  if (!names.length) return scope?.bookmarks ? 'your bookmarks' : scope?.weak?.length || scope?.keys?.length ? 'these questions' : set?.title || 'this class';
  // ("Ch 3–5" for a run of chapters, up to three names in full, then "and N more".)
  return nameList(names);
}

function Stream({ scope, set }: { scope?: StreamScope; set?: StudySetFull }) {
  const courseId = scope?.courseId || set?.courseId || '';
  const bucket = `stream-${(courseId || 'mine').replace(/[^A-Za-z0-9-]+/g, '-')}`;
  const [data, setData] = useState<{ items: Item[]; history: Record<string, StudyHistory>; starred: Set<string>; order: string[] } | null>(null);
  // A real class's concept questions: being written before the first one shows, or why there is nothing to ask.
  const [writing, setWriting] = useState(false);
  const [stopped, setStopped] = useState<{ offline: boolean; text: string } | null>(null);
  // (More concepts of these chapters have no questions yet; one is being written now.)
  const concept = useRef<{ more: boolean; busy: boolean } | null>(null);
  // Questions being written right now: the first one shows as soon as it is written and checked, and the rest join
  // the session as they arrive (`late`), instead of the student waiting for the whole set.
  const started = useRef(false);
  const [late, setLate] = useState<StudyQuestion[]>([]);
  // (More of this set is still being written; and the student has answered everything that has arrived so far.)
  const arriving = useRef(false);
  const [arrived, setArrived] = useState(false);
  const [waitingMore, setWaitingMore] = useState(false);
  /** Whether a question of the class is in what was ticked (its chapters or topics). */
  const inChapters = (q: Item) => {
    const topics = scope?.topics ? new Set(scope.topics) : null;
    // ("chapter \0 *": a chapter ticked as a whole, with no questions written yet.)
    return !!q.chapter && (scope?.chapters || []).includes(q.chapter) && (!topics || topics.has(`${q.chapter}\u0000${q.section || 'Other'}`) || topics.has(`${q.chapter}\u0000*`));
  };

  useEffect(() => {
    let live = true;
    (async () => {
      let src: { questions?: StudyQuestion[]; history?: Record<string, StudyHistory>; starred?: string[] } | null = set || null;
      let why: { offline: boolean; text: string } | null = null;
      if (!set && scope && courseId && scope.chapters.length && api.scholar.questionsOpen) {
        const id = uid();
        const order = api.scholar.course(courseId).then((c) => (c?.chapters || []).map((x) => x.label)).catch(() => [] as string[]);
        const off = api.scholar.onQuestions?.((m) => {
          if (m.id !== id || !live) return;
          const q = m.question as Item | undefined;
          if (!q?.k) return void setWriting(true);
          if (!inChapters(q)) return;
          if (started.current) return void setLate((l) => [...l, q]);
          // (The first question written: the session starts on it now.)
          started.current = true;
          arriving.current = true;
          concept.current = { more: false, busy: true };
          void order.then((o) => {
            if (!live) return;
            setWriting(false);
            setData({ items: [q], history: {}, starred: new Set(), order: o });
          });
        });
        const r = await api.scholar.questionsOpen(id, { courseId, chapters: scope.chapters, topics: scope.topics || null }).catch(() => null);
        off?.();
        if (started.current) {
          // (Already studying: everything else that was written joins the same session.)
          await order;
          if (!live) return;
          concept.current = { more: !!r?.concept && !!r.more, busy: false };
          if (r?.concept) setLate((l) => [...l, ...(r.questions || []).filter((x) => inChapters(x as Item))]);
          arriving.current = false;
          setArrived(true);
          return;
        }
        if (r?.concept) {
          src = { questions: r.questions || [], history: r.history || {}, starred: r.starred || [] };
          concept.current = { more: !!r.more, busy: false };
          if (r.offline || r.error) why = { offline: !!r.offline, text: r.error || 'Studying needs internet: Kea teaches with Claude' };
        }
      }
      if (!src) src = await api.scholar.studyGet(`stream:${courseId}`).catch(() => null);
      const course = courseId ? await api.scholar.course(courseId).catch(() => null) : null;
      const starred = new Set(src?.starred || []);
      const topics = scope?.topics ? new Set(scope.topics) : null;
      const weak = new Set([...(scope?.weak || []), ...(scope?.keys || [])]);
      const all = ((src?.questions || []) as Item[]).filter((q) => q.k);
      const items = set ? all : all.filter((q) => (scope?.whole && (!topics || topics.has(`\u0000${q.section || 'Other'}`))) || inChapters(q) || (scope?.bookmarks && starred.has(q.k)) || weak.has(q.k));
      // (The class's chapters in curriculum order; anything else after, as it comes.)
      const order = (course?.chapters || []).map((c) => c.label);
      if (!live) return;
      // (Offline nothing is asked; a reason with questions still to ask, such as one chapter of three unwritten, is not a stop.)
      setStopped(why && (why.offline || !items.length) ? why : null);
      setWriting(false);
      setData({ items, history: src?.history || {}, starred, order });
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
  // This study session (Kea 0.173): saved with its answers, so "right again in a later session" can be told.
  const sid = useRef(`s${Date.now().toString(36)}`);
  // The bar above the question (a real class): its chapters' must-know ideas by state, read again after each answer.
  const [bar, setBar] = useState<ConceptStates | null>(null);
  const rechecked = useRef(false);
  const refreshBar = () => {
    if (!concept.current || !courseId || !api.scholar.conceptStates) return;
    api.scholar
      .conceptStates({ courseId, chapters: scope?.chapters?.length ? scope.chapters : null })
      .then((r) => {
        if (!r?.concept) return;
        setBar(r);
        // An idea known cold is asked once more a few days later: one such question joins this session, quietly.
        const due = rechecked.current ? null : (r.recheck || []).find((k) => data?.items.some((x) => x.k === k));
        if (due && queue) (rechecked.current = true), queue.serveNext(due);
      })
      .catch(() => {});
  };
  // (The cards Teach me this was opened on: noted after the card's own answer, see record().)
  const taughtOn = useRef(new Set<number>());
  // This session's answers, in order (the recap's numbers), and where this round's start in it (the round's card).
  const session = useRef<SessionAnswer[]>([]);
  const roundFrom = useRef(0);
  const [card, setCard] = useState<Card | null>(null);
  const [answer, setAnswerRaw] = useState<Answer>(null);
  const [revealed, setRevealed] = useState(false);
  const [dunno, setDunno] = useState(false);
  // "I don't know", and the answer not shown yet: learning first (Show the answer, or pick one, ends it).
  const [hidden, setHidden] = useState(false);
  const [self, setSelf] = useState<boolean | undefined>(undefined);
  const [judged, setJudged] = useState<boolean | undefined>(undefined);
  const [starred, setStarred] = useState<Set<string>>(new Set());
  // The stream itself, the checkpoint once every question has been asked, or the recap on Exit.
  const [view, setView] = useState<'q' | 'checkpoint' | 'recap'>('q');
  const [progress, setProgress] = useState({ total: 0, asked: 0, learned: 0 });
  const side = useStudySide();
  const ai = useTeachAvailability();
  const aiReady = ai.state === 'ready';
  const [streamEl, setStreamEl] = useState<HTMLDivElement | null>(null);
  // (The card whose miss or "I don't know" already started a lesson: once per card.)
  const taught = useRef<number | null>(null);
  // The lesson asked for on this card (it's being written from that moment, about `subject`), and whether it's on the stage.
  const [teachReq, setTeachReq] = useState<{ text: string; at: number; subject: TeachSubject } | null>(null);
  const [staged, setStaged] = useState(false);
  // The whole question shown at the top of the lesson (Show the question, or Q), and the key list (?).
  const [peek, setPeek] = useState(false);
  const [keysHelp, setKeysHelp] = useState(false);
  // No AI here: a lesson saved earlier still opens (free): the subject to open it with (null: none fits).
  const [saved, setSaved] = useState<TeachSubject | null>(null);
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null);
  // (This card's lesson ended in a missed Try one: the question comes back a little sooner.)
  const sooner = useRef(false);
  const stage = useRef<TeachStageHandle>(null);
  // "Count it as right": the student's own call on a typed answer Kea marked wrong (a concept question).
  const [counted, setCounted] = useState(false);
  const graded = card && revealed ? (counted ? true : grade(card.shown, answer, self, judged)) : null;
  // What's saved: "I don't know" is a miss even when the answer picked after learning is right.
  const result = card && revealed ? (dunno ? false : graded) : hidden ? false : null;
  // What's shown: after "I don't know", an answer picked once the lesson's done is marked as it is.
  const tried = dunno && given(answer);
  const shownResult = tried ? graded : result;
  const answered = revealed || hidden;
  useEffect(() => {
    if (!queue) return;
    setStarred(new Set(data!.starred));
    load();
    refreshBar();
  }, [queue]);
  useEffect(() => () => (hold.current ? clearTimeout(hold.current) : undefined), []);

  /** Questions that join while the stream runs (the next concept's, a spare after a miss). */
  const join = (more: StudyQuestion[]) => {
    const fresh = (more as Item[]).filter((x) => x?.k && !data?.items.some((y) => y.k === x.k));
    if (!fresh.length || !queue || !data) return;
    data.items.push(...fresh);
    queue.add(fresh);
    setProgress(queue.progress());
  };
  useEffect(() => {
    if (!queue || !data) return;
    if (late.length) join(late);
    if (!waitingMore) return;
    // (The student was ahead of the writing: on to the question that just arrived, or the checkpoint when none did.)
    if (!queue.roundDone()) {
      setWaitingMore(false);
      load();
    } else if (!arriving.current) {
      setWaitingMore(false);
      setProgress(queue.progress());
      setView('checkpoint');
    }
  }, [late, queue, arrived, waitingMore]);
  /** The next concept's questions, written while the student works: asked for when few questions are left to ask. */
  const writeNext = () => {
    const c = concept.current;
    if (!c || !c.more || c.busy || !scope || !queue || !api.scholar.questionsNext) return;
    const p = queue.progress();
    if (p.total - p.asked > 4) return;
    c.busy = true;
    api.scholar
      .questionsNext({ courseId, chapters: scope.chapters, topics: scope.topics || null })
      .then((r) => {
        c.more = !!r?.more;
        join((r?.questions || []).filter((x) => inChapters(x as Item)));
      })
      .catch(() => {
        c.more = false;
      })
      .finally(() => {
        c.busy = false;
      });
  };
  /** After a miss on a concept question: one more question on the same line (a saved spare, else written now), once a card. */
  const spared = useRef(new Set<string>());
  const spareFor = (it: Item) => {
    if (!it.conceptId || !it.chapter || !courseId || spared.current.has(it.k) || !api.scholar.questionSpare) return;
    spared.current.add(it.k);
    api.scholar
      .questionSpare({ courseId, chapter: it.chapter, conceptId: it.conceptId, k: it.k })
      .then((r) => r?.question && join([r.question]))
      .catch(() => {});
  };
  const load = () => {
    const served = queue?.next();
    setCard(served ? { served, shown: showQuestion(served.item), logged: null } : null);
    setAnswerRaw(null);
    setRevealed(false);
    setDunno(false);
    setHidden(false);
    setSelf(undefined);
    setJudged(undefined);
    setCounted(false);
    writeNext();
    if (hold.current) clearTimeout(hold.current), (hold.current = null);
    setTeachReq(null);
    setTutorCard(null);
    setStaged(false);
    setPeek(false);
    setSaved(null);
    sooner.current = false;
    seen.current = false;
    if (queue) setProgress(queue.progress());
    document.querySelector('.st-main')?.scrollTo({ top: 0 });
  };

  // "Teach me this" (Kea 0.172): a question of a class chapter is taught as its concept, by the tutor in the side pane
  // (Tutor.tsx): the class's one lesson on that idea, one step at a time, with the question still in view. Highlighted
  // words, a set that belongs to no class chapter, and a chapter Kea can't map keep the lesson on the stage (Teach.tsx).
  const [tutorCard, setTutorCard] = useState<number | null>(null);
  const tutorFor = (about: TeachSubject | null) => {
    const chapter = card?.served.item.chapter || '';
    if (!about || !card || !side?.tutor || !about.courseCode || !chapter || setting('study.lesson.tutor') === false) return null;
    return { code: about.courseCode, chapter, courseId, k: about.k, question: about.q, hide: !!about.hide, answer: about.answer, right: about.right, dunno: about.dunno, name: topicName(card.served.item), ...(card.served.item.conceptId ? { conceptId: card.served.item.conceptId } : {}) };
  };
  /** A lesson on this card about `about`: asked for now (so it's being written from this moment), on the stage now or after the hold. */
  const beginLesson = (text: string, now: boolean, about: TeachSubject | null) => {
    if (!about) return;
    if (card) taughtOn.current.add(card.served.at);
    const target = text ? null : tutorFor(about);
    if (target && card) {
      const at = card.served.at;
      const open = () => side?.tutor?.(target, { closeLabel: 'Back to the question', onFallback: () => (setTutorCard(null), stageLesson(text, true, about)) });
      setTutorCard(at);
      if (hold.current) clearTimeout(hold.current), (hold.current = null);
      if (now) return open();
      hold.current = setTimeout(() => ((hold.current = null), open()), holdMs(setting('study.teach.hold')));
      return;
    }
    stageLesson(text, now, about);
  };
  const stageLesson = (text: string, now: boolean, about: TeachSubject) => {
    setTeachReq({ text, at: Date.now(), subject: about });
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
  // Before the answer is shown ("I don't know", learning first) it's a lesson that mustn't give the answer away.
  const subject: TeachSubject | null = useMemo(() => {
    if (!card || !answered) return null;
    const q = card.shown.q;
    const base = { k: card.served.item.k, q, courseCode: scope?.code || set?.courseCode || '' };
    if (hidden) return { ...base, answer: null, right: false, dunno: true, hide: true };
    const o = card.shown.order;
    const mine = q.type === 'mc' && typeof answer === 'number' ? o[answer] : (q.type === 'multi' || q.type === 'match') && Array.isArray(answer) ? answer.map((x) => (x >= 0 ? o[x] : -1)) : answer;
    return { ...base, answer: dunno && !tried ? null : mine, right: dunno && !tried ? false : graded, dunno: dunno && !tried };
  }, [card, answered, hidden, answer, graded, dunno, tried]);

  // Whether a lesson starts by itself here: "I don't know" (study.teachOnDontKnow) or a miss (study.teachOnWrong), both
  // on by default. A right answer never starts a lesson, typed or not (the owner, 2026-12-02: only "I don't know" or a
  // miss); study.teachTypedRight (Advanced, off) is the way back to a lesson after a right typed answer. With no AI
  // here (signed out of Kea's AI) nothing starts: the free explanation shows instead, with a calm Sign in line.
  const wantsLesson = !!card && lessonWanted({ type: card.shown.q.type, revealed: answered, dunno, result }, setting);
  // ("I don't know" with learn-first off shows the answer at once, and its lesson starts with it, as before 0.168.)
  const dunnoNow = dunno && setting('study.dontKnowFirst') === false;
  // (With the tutor beside the question, the card keeps its own explanation: nothing takes the question's place.)
  const lessonComing = revealed && (!dunno || dunnoNow) && wantsLesson && aiReady && !!side?.canTeach && !tutorFor(subject);

  // The Encyclopedia and Teach wait for an answer (or "I don't know"), then work on this question.
  useEffect(() => {
    if (!card) return;
    if (!answered) return side?.lock();
    const q = card.shown.q;
    const choices = 'choices' in q ? q.choices.join('. ') : q.type === 'match' ? q.pairs.flat().join('. ') : '';
    // (Before the answer is shown, nothing that holds it: not the explanation.)
    side?.answered([q.q, choices, hidden ? '' : q.explain].filter(Boolean).join('\n\n'), subject);
    const startHere = hidden ? setting('study.dontKnowFirst') !== false : revealed && (!dunno || dunnoNow);
    if (startHere && wantsLesson && aiReady && side?.canTeach && taught.current !== card.served.at) {
      taught.current = card.served.at;
      beginLesson('', false, subject);
    }
  }, [card, answered, revealed, hidden, result, side?.canTeach, aiReady]);
  // No AI here: is there a lesson saved on this question earlier? (It opens free.) One for this very answer, or after
  // any miss, one written for a miss or "I don't know" on it: before, a wrong pick never offered the lesson that
  // "I don't know" did (retest 2026-12-13).
  useEffect(() => {
    if (!card || !subject || aiReady || ai.state === 'loading') return;
    let live = true;
    api.scholar
      .lessons(subject.k)
      .then((ls) => live && setSaved(savedLessonFor(ls || [], subject, (l, s) => lessonFits(l as any, s))))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [subject, aiReady, ai.state]);
  // No AI here (signed out, or none chosen): the class's lesson on this idea, when one is saved, still opens (free).
  const [tutorSaved, setTutorSaved] = useState<number | null>(null);
  useEffect(() => {
    const target = tutorFor(subject);
    if (!card || !target || aiReady || ai.state === 'loading' || !api.scholar.lessonOpen) return;
    let live = true;
    const at = card.served.at;
    api.scholar
      .lessonOpen(uid(), { ...target, saved: true })
      .then((r) => live && r?.lesson && setTutorSaved(at))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [subject, aiReady, ai.state]);
  // A highlight's Teach button: a lesson on just those words, on the stage.
  const teachHere = useRef((_text: string) => {});
  teachHere.current = (text: string) => {
    if (card && answered && side?.canTeach && aiReady) beginLesson(text, true, subject);
  };
  useEffect(() => {
    side?.stage((text) => teachHere.current(text));
    return () => side?.stage(null);
  }, [side?.stage]);
  /** What's saved: a miss on a question whose stored answer may be wrong counts neither way. */
  const savedAs = (r: boolean | null) => (r === false && card?.shown.q.answerDisputed ? null : r);

  // Save what's waiting (every 10 answers, and everything on leaving).
  const flush = (final: boolean) => {
    const items = log.current.take(final);
    if (!items.length) return;
    const marked = items.filter(([, ok]) => ok != null);
    api.scholar
      .studyAttempt(bucket, { score: marked.filter(([, ok]) => ok).length, total: marked.length, n: items.filter((x) => x[2] !== 't').length, items, sid: sid.current, final } as any)
      .then(() => !final && refreshBar())
      .catch(() => {});
  };
  /** The card on screen into the log (when it's moved past, or on leaving with its answer showing). */
  const record = (c: Card, r: boolean | null) => {
    if (c.logged != null) return;
    const blankWaiting = c.shown.q.type === 'blank' && !dunno && self === undefined && c.judged === undefined;
    c.logged = log.current.add(c.served.item.k, blankWaiting ? null : savedAs(r), c.served.relearn, blankWaiting);
    // (A lesson opened on this card: from here on, this session's answers on its idea are answers with help.)
    if (c.served.item.conceptId && taughtOn.current.has(c.served.at)) log.current.note(c.served.item.k);
    c.at = session.current.push({ k: c.served.item.k, ok: blankWaiting ? null : r, r: c.served.relearn }) - 1;
    if (!blankWaiting) queue?.answer(c.served, r, sooner.current);
    if (!blankWaiting && r === false && !c.served.relearn) spareFor(c.served.item);
  };
  const latest = useRef({ card, answered, result, record, flush });
  latest.current = { card, answered, result, record, flush };
  useEffect(() => {
    const leave = () => {
      const l = latest.current;
      if (l.card && l.answered) l.record(l.card, l.result);
      l.flush(true);
    };
    window.addEventListener('beforeunload', leave);
    return () => (window.removeEventListener('beforeunload', leave), leave());
  }, []);

  // A written answer marked by nobody yet: Next waits for Yes or No (or Claude's mark).
  const waitingMark = !!card && revealed && card.shown.q.type === 'short' && !dunno && graded == null;
  const next = () => {
    if (!card || !revealed || waitingMark) return;
    record(card, result);
    // (A real class saves each answer as it's given, so the bar above the question moves with it.)
    if (concept.current || log.current.waiting() >= 10) flush(false);
    // (Every question asked and nothing waiting to come back: the checkpoint, before going round again.)
    if (queue?.roundDone()) {
      // (The rest of this set is still being written: a short wait for the next question, not the checkpoint.)
      if (arriving.current) return setWaitingMore(true);
      setProgress(queue.progress());
      setView('checkpoint');
      return;
    }
    load();
  };
  const keepGoing = () => {
    queue?.newRound();
    roundFrom.current = session.current.length;
    setView('q');
    load();
  };
  /** Try one like it with no AI: an unseen question on the same topic, next. */
  const like = card && revealed && !aiReady ? queue?.unseenLike(card.served.item.k) || null : null;
  const tryLike = () => {
    if (!like) return;
    queue?.serveNext(like.k);
    next();
  };

  // A blank is marked by Kea's own matching (then the local model); the mark may come after the card has moved on.
  const reveal = (a: Answer = answer) => {
    if (!card || revealed) return;
    setRevealed(true);
    setHidden(false);
    setStaged(false);
    const q = card.shown.q;
    if (q.type === 'blank') {
      const c = card;
      // (Show the answer after "I don't know": nothing was typed, so nothing to judge.)
      const typed = typeof a === 'string' ? a : '';
      // (A concept question: its own answer and accept list first, the unit typed or not. typedAnswer.ts.)
      const byKey = !!q.conceptId && typedRight(q, typed);
      (c.dunno && !typed.trim() ? Promise.resolve(false) : byKey ? Promise.resolve(true) : judgeBlank(typed, q.answer, q.accept || [], q.q)).then((ok) => {
        c.judged = ok;
        if (c.logged != null) {
          // ("I don't know" first: saved as a miss whatever the mark.)
          const r = c.dunno ? false : ok;
          log.current.mark(c.logged, r === false && q.answerDisputed ? null : r);
          if (concept.current) flush(false);
          if (c.at != null && session.current[c.at]) session.current[c.at].ok = r;
          queue?.answer(c.served, r);
          if (r === false && !c.served.relearn) spareFor(c.served.item);
        } else if (latest.current.card === c) setJudged(ok);
      });
    }
  };
  const setAnswer = (a: Answer) => {
    if (revealed || !card) return;
    setAnswerRaw(a);
    if (ONE_CLICK.has(card.shown.q.type)) reveal(a);
  };
  const dontKnow = () => {
    if (!card || answered) return;
    setDunno(true);
    card.dunno = true;
    // Learning first (Settings → Study, study.dontKnowFirst, on): the answer waits for Show the answer.
    if (setting('study.dontKnowFirst') === false) setRevealed(true);
    else setHidden(true);
  };
  /** Check: a typed answer (or the ticks) checked; with nothing given yet, the box to type in. */
  const check = () => {
    if (given(answer)) return reveal();
    (document.querySelector('.st-stream-card input:not([disabled]), .st-stream-card textarea:not([disabled]), .st-stream-card select:not([disabled])') as HTMLElement | null)?.focus();
  };
  const showAnswer = () => {
    setAnswerRaw(null);
    reveal(null);
  };
  /** A typed answer to a concept question that Kea marked wrong, and the student can count right. */
  const canCount = !!card && revealed && !dunno && !counted && graded === false && !!card.served.item.conceptId && (card.shown.q.type === 'blank' || card.shown.q.type === 'num') && typeof answer === 'string' && !!answer.trim();
  const countRight = () => {
    if (!card || !canCount) return;
    const it = card.served.item;
    const q = card.shown.q;
    const wording = String(answer).trim();
    setCounted(true);
    // (The lesson a miss was about to open doesn't.)
    if (hold.current) clearTimeout(hold.current), (hold.current = null);
    setTutorCard(null);
    api.scholar
      .questionCountRight?.({ courseId, conceptId: it.conceptId!, k: it.k, wording })
      .then((r) => {
        if (r?.accept) (it as { accept?: string[] }).accept = r.accept;
      })
      .catch(() => {});
    // For the usage review: which answers Kea's keys turn away.
    api.hub?.aiReport?.({ category: 'poor_output', request: `Practice question: ${q.q}`.slice(0, 300), problem: `[count it as right] A typed answer was marked wrong and the student counted it right. Typed: "${wording.slice(0, 200)}". Key: "${String('answer' in q ? q.answer : '').slice(0, 200)}".`, place: 'study:questions' })?.catch(() => {});
  };

  // A sound when the verdict comes (if turned on).
  const sounded = useRef<number | null>(null);
  useEffect(() => {
    if (!card || !revealed || shownResult == null || sounded.current === card.served.at) return;
    sounded.current = card.served.at;
    if (!streamSettings().sound) return;
    if (shownResult) playRight();
    else playWrong();
    // TODO(phone): a light haptic tap here once @capacitor/haptics is part of the phone app (not added: no new deps).
  }, [card, revealed, shownResult]);

  const togglePeek = () => {
    setPeek((p) => !p);
    document.querySelector('.st-main')?.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' });
  };
  const toggleLook = () => side?.show(side.tab === 'look' ? null : 'look');
  /** A Try one answer: kept on the lesson (practice, never counted), and a miss brings the question back sooner. */
  const onTry = (lessonId: string, i: number, picked: number, right: boolean) => {
    if (!right) sooner.current = true;
    if (card) (api.scholar as any).lessonTry?.(card.served.item.k, lessonId, { at: new Date().toISOString(), i, picked, right })?.catch?.(() => {});
  };

  // Exit (the player's button, or Esc): a short recap first when anything was answered; Exit on the recap leaves.
  const recapNow = () => {
    const l = latest.current;
    if (l.card && l.answered) l.record(l.card, l.result);
    flush(true);
    setStaged(false);
    side?.show(null);
    setView('recap');
  };
  const exitRef = useRef({ view, recapNow, any: () => session.current.length > 0 || (!!card && answered) });
  exitRef.current = { view, recapNow, any: () => session.current.length > 0 || (!!card && answered) };
  useEffect(() => {
    // (The Exit button is the player's own; a click on it is caught on the way down, before it closes the player.)
    const onClick = (e: MouseEvent) => {
      const x = exitRef.current;
      if (x.view === 'recap' || !x.any() || !(e.target as HTMLElement | null)?.closest?.('.st-exit')) return;
      e.preventDefault();
      e.stopPropagation();
      x.recapNow();
    };
    window.addEventListener('click', onClick, true);
    return () => window.removeEventListener('click', onClick, true);
  }, []);
  const backToChapters = () => {
    const st = useScholar.getState();
    if (!scope || !courseId) return st.set({ study: null });
    const chapters = data?.order || [];
    st.set({ study: studyPageId({ courseId, code: scope.code, title: 'Study', chapters, selected: scope.chapters, ...(chapters.length ? {} : { whole: true }) }) });
  };

  // Keys (the table in research/2026-12-03-study-teach-ux.md): 1–9 pick a choice (or answer Try one), Enter checks or
  // goes on. On the lesson: Q the whole question, S jump to the practice question, T a different way, L the Encyclopedia, / a
  // follow-up, J and K the next and previous part, Esc back to the question view (a second Esc: the recap, then exit).
  // ? lists them. In a text box the letters are just typing; Enter there checks first, and the next Enter goes on.
  const keys = useRef({ card, revealed, hidden, answer, next, reveal, setAnswer, staged, peek, keysHelp, teachReq, side, togglePeek, toggleLook, view, keepGoing });
  keys.current = { card, revealed, hidden, answer, next, reveal, setAnswer, staged, peek, keysHelp, teachReq, side, togglePeek, toggleLook, view, keepGoing };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = keys.current;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const took = () => (e.preventDefault(), e.stopImmediatePropagation());
      if (k.view === 'recap') return;
      if (k.view === 'checkpoint') {
        if (e.key === 'Enter') return took(), k.keepGoing();
        if (e.key === 'Escape' && exitRef.current.any()) return took(), exitRef.current.recapNow();
        return;
      }
      if (!k.card) return;
      const t = e.target as HTMLElement | null;
      const tag = t?.tagName || '';
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!t?.isContentEditable;
      const q = k.card.shown.q;
      if (e.key === 'Escape') {
        // (In order: the key list, the Encyclopedia drawer (the player closes it), the question shown on the lesson,
        // the lesson back to the question view; then the recap; then the player's own Esc exits.)
        if (k.keysHelp) return took(), setKeysHelp(false);
        if (k.side?.tab) return;
        if (k.peek && k.staged) return took(), k.togglePeek();
        if (k.staged) return took(), setStaged(false);
        if (exitRef.current.any()) return took(), exitRef.current.recapNow();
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
      if (k.revealed || k.hidden) {
        if (key === 'l') return took(), k.toggleLook();
        // (Back to the lesson from the question view.)
        if (key === 'q' && k.teachReq) return took(), setStaged(true);
        if (k.revealed) return;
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

  const label = scopeLabel(scope, set);
  if (!data)
    return writing ? (
      <div className="st-stream">
        <div className="sch-empty st-writing" role="status">
          <div className="spinner" />
          <p>Writing questions from your class…</p>
        </div>
      </div>
    ) : (
      <div className="spinner" />
    );
  // (Calm, not an error: offline, or nothing could be written just now.)
  if (stopped)
    return (
      <div className="st-stream">
        <div className="sch-empty" role="status">
          <p>{stopped.text}</p>
          {!stopped.offline && (
            <button className="btn" onClick={backToChapters}>
              Back to chapters
            </button>
          )}
        </div>
      </div>
    );
  if (waitingMore)
    return (
      <div className="st-stream">
        <div className="sch-empty st-writing" role="status">
          <div className="spinner" />
          <p>Writing the next question…</p>
        </div>
      </div>
    );
  if (view === 'recap') return <RecapCard recap={recapOf(session.current, (k) => topicName(data.items.find((x) => x.k === k)))} onReview={(keys) => scope && openStream({ courseId, code: scope.code, chapters: [], keys, title: keys.length === 1 ? 'Practise 1 question again' : `Practise ${keys.length} questions again` })} onBack={backToChapters} onResume={() => setView(card ? 'q' : 'q')} canReview={!!scope} />;
  if (view === 'checkpoint')
    return (
      <div className="st-stream">
        <div className="st-stream-card st-endcard" role="status">
          <h3>You’ve been through everything in {label}.</h3>
          {/* (A topic is named only when it says more than the heading: not "7.4 Equilibrium" twice.) */}
          {roundText(session.current.slice(roundFrom.current), progress.total, (k) => topicName(data.items.find((x) => x.k === k)).replace(label, '')).lines.map((line, i) => (
            <p key={i} className={i ? 'muted' : ''}>
              {line}
            </p>
          ))}
          <div className="st-endcard-actions">
            <button className="btn primary" onClick={keepGoing} ref={focusInPlace}>
              Keep going <ArrowRight size={14} />
            </button>
            <button className="btn" onClick={backToChapters}>
              Back to chapters
            </button>
          </div>
        </div>
      </div>
    );
  if (!card)
    return (
      <div className="st-stream">
        <div className="sch-empty">{scope?.bookmarks && !scope.chapters.length ? 'No saved questions yet. Click Bookmark under any question while you study to keep it here.' : 'No questions here yet.'}</div>
      </div>
    );
  const q = card.shown.q;
  const k = card.served.item.k;
  const star = <StarButton k={k} starred={starred.has(k)} label onChange={(on) => setStarred((s) => (on ? new Set([...s, k]) : new Set([...s].filter((x) => x !== k))))} />;
  const whole = peek ? <QuestionPeek card={card} answer={answer} dunno={dunno && !tried} hide={hidden} /> : null;
  const intro = hidden ? (
    <>
      {whole}
      <HintPanel q={q} onLook={(text) => side?.lookUp(text)} />
    </>
  ) : subject ? (
    <>
      {whole}
      {q.type === 'match' && <Pairs card={card} answer={dunno && !tried ? null : answer} />}
      <InShort q={q} s={card.shown} answer={answer} dunno={dunno && !tried} />
      {/* (Calculations: the worked solution written with the question, folded, while the lesson is written.) */}
      {isWorked(q) && <Walkthrough q={q} open={false} />}
    </>
  ) : null;
  // A miss or "I don't know" with no AI here: the free explanation (on the card) and a calm line, never an error.
  const noAi = !aiReady && ai.state !== 'loading';
  const missed = (revealed && shownResult === false) || hidden;
  // The counter counts this answer as soon as it's right the first time (it's saved on Next).
  const rightNow = revealed && result === true && !card.served.relearn && card.logged == null;
  // ("I don't know": the start on it already has a link to the Encyclopedia on its topic, so not a second one.)
  const hintLooks = hidden && !!hintTopic(q);
  // The bar: the ticked chapters' must-know ideas together (one test's chapters, when the stream is a test's), or this
  // question's chapter when no chapter was ticked (bookmarks, a review of some questions).
  const barChapters = scope?.chapters?.length ? scope.chapters : card.served.item.chapter ? [card.served.item.chapter] : [];
  const barSum = bar ? addCounts(barChapters.map((ch) => bar.chapters[ch]?.counts)) : null;
  const barCounts = barSum && countsTotal(barSum) > 0 ? barSum : null;
  const barLabel = scope?.chapters?.length ? (scope.title ? label : nameList(scope.chapters.map(short))) : short(card.served.item.chapter || '');
  return (
    <div className={`st-stream ${staged ? 'teaching' : ''}`} ref={setStreamEl}>
      {barCounts && !staged ? (
        <div className="st-bar" data-testid="st-bar">
          <div className="st-bar-head">
            <b>{barLabel}</b>
            {progress.total > 0 && (
              <span className="st-bar-round">
                {Math.min(progress.total, progress.learned + (rightNow ? 1 : 0))} of {progress.total} right this round
              </span>
            )}
          </div>
          <ConceptBar counts={barCounts} label={barLabel} />
        </div>
      ) : (
        progress.total > 0 &&
        !staged && (
          <div className="st-progress small">
            {label} · {Math.min(progress.total, progress.learned + (rightNow ? 1 : 0))} of {progress.total} right this round
          </div>
        )
      )}
      {teachReq && (
        <div className={`st-qhead-wrap ${staged ? 'on' : ''}`} aria-hidden={!staged}>
          <div className="st-qhead-in">
            <QuestionHeader card={card} answer={answer} result={shownResult} dunno={dunno && !tried} hide={hidden} peek={peek} onPeek={togglePeek} />
          </div>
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
              result={shownResult}
              onSelf={(ok) => setSelf(ok)}
              dunno={revealed && dunno && !tried}
              onDontKnow={!answered ? dontKnow : undefined}
              teachFirst={setting('study.dontKnowFirst') !== false && aiReady && !!card.served.item.chapter && !!(scope?.code || set?.courseCode)}
              onCheck={!revealed && !ONE_CLICK.has(q.type) ? check : undefined}
              brief
              lessonComing={lessonComing}
            />
            {hidden && !staged && !teachReq && (
              <div className="st-learnfirst">
                <HintPanel q={q} onLook={(text) => side?.lookUp(text)} />
                {ai.state === 'signin' && <SignInLine />}
              </div>
            )}
            {hidden && <div className="st-learnfirst-note muted small">Pick an answer when you’re ready, or show it. Kea asks this one again later, so the idea stays in Learning for now.</div>}
            {revealed && tried && <div className="st-learnfirst-note muted small">You learned this one just now, so Kea asks it again in a few questions.</div>}
            {revealed && missed && noAi && !saved && <div className="st-deeper-line">{ai.state === 'signin' ? <SignInLine free={card.served.item.conceptId ? 'Kea teaches the idea behind this question in a lesson.' : 'The explanation and worked solution here are free.'} /> : null}</div>}
            {canCount && (
              <div className="st-countright">
                <button className="link-btn muted small" onClick={countRight} title="Your answer means the same thing: Kea counts it right and takes this wording from now on">
                  Count it as right
                </button>
              </div>
            )}
            {answered && side && (
              <div className="st-deeper">
                {(teachReq || saved) && (
                  <button className="btn sm tonal" onClick={() => (teachReq ? setStaged(true) : beginLesson('', true, saved))} title="The lesson on this question (Q)">
                    <GraduationCap size={14} /> {seen.current ? 'Back to the lesson' : 'Open the lesson'}
                  </button>
                )}
                {tutorSaved === card.served.at && tutorCard !== card.served.at && !teachReq && !side.tutoring && !aiReady && (
                  <button className="btn sm tonal" onClick={() => side.tutor?.({ ...tutorFor(subject)!, saved: true }, { closeLabel: 'Back to the question' })} title="The lesson saved for the idea behind this question">
                    <GraduationCap size={14} /> Open the lesson
                  </button>
                )}
                {tutorCard === card.served.at && !teachReq && !side.tutoring && (
                  <button className="btn sm tonal" onClick={() => beginLesson('', true, subject)} title="The lesson on the idea behind this question">
                    <GraduationCap size={14} /> Back to the lesson
                  </button>
                )}
                {!teachReq && !saved && tutorCard !== card.served.at && side.canTeach && aiReady && revealed && (
                  <button className="btn sm" onClick={() => beginLesson('', true, subject)} title="Kea teaches the idea behind this question (highlight words to be taught just those)">
                    <GraduationCap size={14} /> Teach me this
                  </button>
                )}
                {like && missed && (
                  <button className="btn sm" onClick={tryLike} title="A question on the same topic you haven’t had yet, next">
                    <RotateCcw size={14} /> Try one like it
                  </button>
                )}
                {!hintLooks && (
                  <button className={`btn sm ${side.tab === 'look' ? 'tonal' : 'ghost'}`} onClick={toggleLook} title="Look up any word or idea, or highlight one (L)">
                    <Globe size={14} /> Encyclopedia
                  </button>
                )}
              </div>
            )}
            <div className="st-stream-foot">
              {star}
              <span className="grow" />
              {hidden && (
                <button className="btn primary" onClick={showAnswer} ref={focusInPlace}>
                  Show the answer
                </button>
              )}
              {revealed && !staged && (
                <button className="btn primary" onClick={next} ref={waitingMark ? undefined : focusInPlace} disabled={waitingMark} title={waitingMark ? 'Choose Yes or No above first: was your answer right?' : 'Next question (Enter)'}>
                  Next <ArrowRight size={14} />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
      {teachReq && <TeachStage key={card.served.at} ref={stage} subject={teachReq.subject} ask={teachReq} shown={staged} intro={intro} star={star} onNext={hidden ? () => setStaged(false) : next} nextLabel={hidden ? 'Back to the question' : undefined} onTry={onTry} />}
      <LookUpChip root={streamEl} on={answered} />
      {keysHelp && <KeyList onClose={() => setKeysHelp(false)} />}
    </div>
  );
}

const letter = (pos: number) => String.fromCharCode(65 + pos);
const topicName = (it?: Item) => (it ? it.section || it.topic || '' : '');

/** The recap on Exit: what you did this session, what went to Weak spots, and where to go from here. */
function RecapCard({ recap, onReview, onBack, onResume, canReview }: { recap: Recap; onReview(keys: string[]): void; onBack(): void; onResume(): void; canReview: boolean }) {
  const n = recap.missed.length;
  return (
    <div className="st-stream">
      <div className="st-stream-card st-endcard" role="status">
        <h3>This session</h3>
        <p>
          {recap.answered} answered · {recap.right} right
        </p>
        <p className="muted">
          {n
            ? `${n} ${n === 1 ? 'question' : 'questions'} to practise again${recap.topics.length ? `: ${recap.topics.slice(0, 4).join(', ')}${recap.topics.length > 4 ? ` and ${recap.topics.length - 4} more` : ''}` : ''}. ${n === 1 ? 'It is' : 'They are'} in Weak spots on the chapter page.`
            : 'Nothing to practise again from this session.'}
        </p>
        <div className="st-endcard-actions">
          {n > 0 && canReview && (
            <button className="btn primary" onClick={() => onReview(recap.missed)} ref={focusInPlace}>
              Practise {n === 1 ? 'that one' : `those ${n}`} again
            </button>
          )}
          <button className={`btn ${n && canReview ? '' : 'primary'}`} onClick={onBack} ref={n && canReview ? undefined : focusInPlace}>
            Back to chapters
          </button>
          <button className="btn ghost" onClick={onResume}>
            Keep studying
          </button>
        </div>
      </div>
    </div>
  );
}

/** The topic's own words, without a section number: "Kinetics", not "7.3 Kinetics". */
const hintTopic = (q: StudyQuestion) => String(q.topic || (q as any).section || '').replace(/^\s*[\d.]+\s+/, '');

/**
 * "I don't know", before the answer: a start on it that gives nothing away (what it asks, the worked solution's step
 * headings only) and the Encyclopedia on its topic. The AI lesson, when there is one, is on the stage below this.
 */
function HintPanel({ q, onLook }: { q: StudyQuestion; onLook(text: string): void }) {
  const h = hintOf(q as any);
  const topic = hintTopic(q);
  return (
    <section className="st-inshort st-hint">
      <div className="st-inshort-label">Before the answer</div>
      {h.asks && (
        <div className="ex-text">
          <span className="muted">What it’s asking: </span>
          <MathText text={h.asks} />
        </div>
      )}
      {h.plan.length > 0 && (
        <div className="ex-text">
          <div className="muted">How to work it out:</div>
          <ol className="st-hint-plan">
            {h.plan.map((t, i) => (
              <li key={i}>
                <MathText text={t} />
              </li>
            ))}
          </ol>
        </div>
      )}
      {!h.asks && !h.plan.length && <div className="ex-text muted">Read up on the idea first, then try the question again.</div>}
      {topic && (
        <button className="link-btn st-hint-look" onClick={() => onLook(topic)}>
          <Globe size={13} /> Look up “{topic}” in the Encyclopedia
        </button>
      )}
    </section>
  );
}

/** A matching question's pairs, each with your match ✗ and the right one ✓ (at the top of the lesson). */
function Pairs({ card, answer }: { card: Card; answer: Answer }) {
  const q = card.shown.q;
  const { rows } = answerChips(q, card.shown.order, answer, answer == null);
  if (!rows?.length) return null;
  return (
    <section className="ex-sec st-pairs">
      <h4>The pairs</h4>
      <ul>
        {rows.map((r, i) => (
          <li key={i} className={r.ok ? 'right' : 'wrong'}>
            <span className="st-pairs-term">
              <MathText text={r.term} />
            </span>
            <span className="st-pairs-sides">
              {!r.ok && answer != null && (
                <span className="st-chip wrong">
                  <X size={13} />
                  <span className="st-chip-text">{r.yours ? <MathText text={r.yours} /> : 'not matched'}</span>
                </span>
              )}
              <span className="st-chip right">
                <Check size={13} />
                <span className="st-chip-text">
                  <MathText text={r.right} />
                </span>
              </span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The question folded into a strip above the lesson: the question, your answer ✗, the right answer ✓ (each option of a select-all). */
function QuestionHeader({ card, answer, result, dunno, hide, peek, onPeek }: { card: Card; answer: Answer; result: boolean | null; dunno: boolean; hide: boolean; peek: boolean; onPeek(): void }) {
  const q = card.shown.q;
  const { yours, right, marks, rows } = answerChips(q, card.shown.order, answer, dunno || hide, hide);
  const where = [card.served.item.chapter?.replace(/^Chapter /, 'Ch '), q.topic].filter(Boolean).join(' · ');
  const pairsRight = rows ? rows.filter((r) => r.ok).length : 0;
  return (
    <div className="st-qhead">
      <div className="st-qhead-stem">
        <span className="st-qhead-text">
          <MathText text={q.q} />
        </span>
        <button className="btn sm ghost st-qhead-show" onClick={onPeek} title={peek ? 'Hide the question (Q)' : 'Show the whole question (Q)'} aria-expanded={peek}>
          {peek ? <ChevronUp size={14} /> : <ChevronDown size={14} />} {peek ? 'Hide the question' : 'Show the question'} <kbd>Q</kbd>
        </button>
      </div>
      <div className="st-qhead-chips">
        {yours != null && result !== true && (
          <span className={`st-chip ${dunno || hide ? 'dunno' : 'wrong'}`}>
            {!(dunno || hide) && <X size={13} />}
            <span className="st-chip-label">You:</span>
            <span className="st-chip-text">
              <MathText text={yours} />
            </span>
          </span>
        )}
        {marks?.map((m) => (
          <span key={m.letter} className={`st-chip ${m.state}`} title={m.state === 'right' ? 'You picked it, and it’s right' : m.state === 'wrong' ? 'You picked it, but it isn’t right' : 'Right, but you didn’t pick it'}>
            {m.state === 'wrong' ? <X size={13} /> : <Check size={13} />}
            <span className="st-chip-text">
              <b>{m.letter}</b> <MathText text={m.text} />
            </span>
            {m.state === 'missed' && <span className="st-chip-label">not picked</span>}
          </span>
        ))}
        {rows && rows.length > 0 && (
          <span className={`st-chip ${pairsRight === rows.length ? 'right' : 'wrong'}`}>
            {pairsRight === rows.length ? <Check size={13} /> : <X size={13} />}
            <span className="st-chip-text">
              {pairsRight} of {rows.length} pairs right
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

/** The whole question at the top of the lesson (Show the question, or Q): its words, picture and choices, marked. */
function QuestionPeek({ card, answer, dunno, hide }: { card: Card; answer: Answer; dunno: boolean; hide: boolean }) {
  const q = card.shown.q;
  const o = card.shown.order;
  const { yours, right, rows } = answerChips(q, o, answer, dunno || hide, hide);
  return (
    <div className="st-peek st-peek-inline">
      <div className="st-stem">
        <MathText text={q.q} />
        <StudyImage src={q.image} credit={q.image_credit} text={[q.q, ...('choices' in q ? q.choices : [])].join(' ')} />
      </div>
      {(q.type === 'mc' || q.type === 'multi') && (
        <div className="st-choices">
          {o.map((orig, pos) => {
            const on = !dunno && !hide && (q.type === 'mc' ? answer === pos : Array.isArray(answer) && answer.includes(pos));
            const correct = !hide && (q.type === 'mc' ? q.answer === orig : q.answer.includes(orig));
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
      {q.type === 'match' &&
        (hide ? (
          <ul className="st-peek-lines">
            {q.pairs.map(([term], i) => (
              <li key={i}>
                <MathText text={term} />
              </li>
            ))}
          </ul>
        ) : (
          <Pairs card={card} answer={dunno ? null : answer} />
        ))}
      {q.type !== 'mc' && q.type !== 'multi' && q.type !== 'match' && !rows && (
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
  ['Q', '', 'Show or hide the whole question at the top'],
  ['S', '', 'Jump to the practice question'],
  ['T', '', 'Teach it a different way'],
  ['L', 'Encyclopedia (once answered)', 'Encyclopedia'],
  ['/', '', 'Ask a follow-up'],
  ['J / K', '', 'Next / previous part of the lesson'],
  ['Esc', 'Your recap, then exit', 'Back to the question; again for your recap'],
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
