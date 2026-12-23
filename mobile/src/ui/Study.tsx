// Study on the phone: each class's questions in the desktop Study stream's order (packs/school/lib/studyQueue.ts: the curriculum
// in order, weak chapters coming back, never stuck on one topic), and its flashcards. Every question type is answered
// here. Answers are saved as the desktop saves them (data/study.ts) and go to the computer with phone.json.
//
// As on the desktop since the Study redesign (research/2026-12-03-study-teach-ux.md): a right answer just says Right
// and never starts a lesson. A miss or "I don't know" keeps the choices on screen, marked, shows the answer at once and
// starts a lesson from Kea's AI (through the Kea account); after a short pause the lesson sheet slides up over the
// question, leaving a strip with your answer and the right one (tap it, or drag the sheet down, to see the question).
// The lesson is drawn by its parts (the desktop's own pieces, packs/school/ui/lesson) and ends in Try one. Next
// is in a bar at the bottom, within thumb reach.
//
// Made-by-you classes (Make your own class) are studied by mastery, on the computer for now: they're listed here with
// a note saying so, never left out without a word (M2, audit 2026-12-11). Their mastery pools aren't in the phone
// copy (scholar/index.cjs notForPhone) until the phone studies them.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, BookOpen, Check, ChevronDown, ChevronUp, GraduationCap, Layers, Loader2, RotateCcw, X } from 'lucide-react';
import { MathText } from '../../../packs/school/ui/MathText';
import { createQueue, firstSentence, type Served } from '../../../packs/school/lib/studyQueue';
import { parseLesson, writingLine } from '../../../packs/school/lib/lessonSections';
import { withoutBlocks } from '../../../packs/school/lib/teachFigures';
import { LessonEnvContext, type LessonEnv } from '../../../packs/school/ui/lesson/env';
import { LessonDoc } from '../../../packs/school/ui/lesson/LessonDoc';
import { Checks, TryOne, type TryOneHandle } from '../../../packs/school/ui/lesson/Checks';
import { Kea } from '../kea';
import { hubInfo } from '../hub';
import { createPhoneTeach, findFigure } from '../teachPhone';
import { STUDY_OFFLINE, historyOf, isConceptClass, knownOf, lessonsOf, saveAnswers, saveLesson, setKnown, setsOf, type Card, type Question } from '../data/study';
import { typedRight } from '../../../packs/school/lib/typedAnswer';
import type { Model } from '../data/model';
import { Empty, Screen } from './parts';

type Pick = { courseId: string; code: string } | { cards: string };
/** A class made with Make your own class (the engine's "Made by you" term). */
const isMade = (c: { synthetic?: boolean; term?: string }) => !!c.synthetic && c.term === 'Made by you';

export function Study({ m }: { m: Model }) {
  const [open, setOpen] = useState<Pick | null>(null);
  const sets = useMemo(() => setsOf(m.feed), [m.feed.study]);
  const byClass = useMemo(() => {
    const out = new Map<string, { questions: number; cards: typeof sets }>();
    for (const s of sets) {
      const e = out.get(s.code) || { questions: 0, cards: [] };
      e.questions += s.questions.length;
      if (s.cards.length) e.cards.push(s);
      out.set(s.code, e);
    }
    return out;
  }, [sets]);
  const made = m.courses.filter((c) => isMade(c));
  const classes = m.courses.filter((c) => byClass.has(c.code) && !isMade(c));
  return (
    <>
      <div className="page-head">
        <h1>Study</h1>
      </div>
      {!classes.length && !made.length && (
        <Empty title="Nothing to study yet">
          Practice questions and flashcards that Kea makes for your classes on your computer show up here.
        </Empty>
      )}
      {classes.map((c) => {
        const e = byClass.get(c.code)!;
        return (
          <div key={c.id} className="card" style={{ ['--c' as any]: m.colors[c.code] }}>
            <div className="class-head" style={{ marginBottom: 10 }}>
              <span className="swatch" style={{ width: 6, height: 40 }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <b style={{ display: 'block' }}>{c.code}</b>
                <span className="small muted">
                  {e.questions} questions{e.cards.length ? ` · ${e.cards.length} flashcard set${e.cards.length > 1 ? 's' : ''}` : ''}
                </span>
              </div>
            </div>
            <div className="actions" style={{ marginTop: 0 }}>
              {e.questions > 0 && (
                <button className="btn primary" onClick={() => setOpen({ courseId: c.id, code: c.code })}>
                  <GraduationCap size={16} /> Study {c.code}
                </button>
              )}
              {e.cards.map((s) => (
                <button key={s.entry.id} className="btn" onClick={() => setOpen({ cards: s.entry.id })}>
                  <Layers size={16} /> {s.entry.title.replace(/^Flashcards:?\s*/i, '') || 'Flashcards'}
                </button>
              ))}
            </div>
          </div>
        );
      })}
      {made.map((c) => (
        <div key={c.id} className="card" style={{ ['--c' as any]: m.colors[c.code] }} data-testid="made-class">
          <div className="class-head" style={{ marginBottom: 6 }}>
            <span className="swatch" style={{ width: 6, height: 40 }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <b style={{ display: 'block' }}>{c.code}</b>
              <span className="small muted">Made by you</span>
            </div>
          </div>
          <p className="small muted" style={{ margin: 0 }}>
            This class is studied by mastery on your computer for now: open Kea there to learn it and take its chapter tests. Its chapters and calendar targets are here on your phone.
          </p>
        </div>
      ))}
      {open && 'courseId' in open && <Stream m={m} courseId={open.courseId} code={open.code} onClose={() => setOpen(null)} />}
      {open && 'cards' in open && <Cards m={m} setId={open.cards} onClose={() => setOpen(null)} />}
    </>
  );
}

// ---------- Answering ----------
const normText = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9.]+/g, ' ').trim();
function answerText(q: Question): string {
  if (q.type === 'mc') return q.choices?.[q.answer] || '';
  if (q.type === 'multi') return (q.answer as number[]).map((i) => q.choices?.[i]).join('; ');
  if (q.type === 'tf') return q.answer ? 'True' : 'False';
  if (q.type === 'match') return (q.pairs || []).map(([a, b]) => `${a} = ${b}`).join('\n');
  return `${q.answer}${q.unit ? ` ${q.unit}` : ''}`;
}
type Given = { dunno: true } | { value: any; right: boolean | null };
/** What the student gave, as text (for the lesson sheet's header). */
function givenText(q: Question, g: Given): string {
  if ('dunno' in g) return 'I don’t know';
  if (q.type === 'mc') return q.choices?.[g.value] || '';
  if (q.type === 'tf') return g.value === 0 ? 'True' : 'False';
  if (q.type === 'multi') return (g.value as number[]).map((i) => q.choices?.[i]).join('; ');
  if (q.type === 'match') return '';
  return String(g.value ?? '');
}

/**
 * The answer area. Once answered (`given`), the choices stay where they were, marked: the right one, and the one you
 * picked when it wasn't (Sparx found students re-entered the same wrong answer when they couldn't see it).
 */
function Answer({ q, onDone, given }: { q: Question; onDone(g: Given): void; given?: Given | null }) {
  const [multi, setMulti] = useState<number[]>([]);
  const [text, setText] = useState('');
  const [match, setMatch] = useState<Record<number, string>>({});
  const rights = useMemo(() => (q.pairs ? [...q.pairs.map(([, b]) => b)].sort(() => Math.random() - 0.5) : []), [q]);
  const done = !!given;
  const picked = given && 'value' in given ? given.value : null;
  const dunno = !done && (
    <button className="btn ghost block" onClick={() => onDone({ dunno: true })}>
      I don’t know
    </button>
  );
  const mark = (right: boolean, mine: boolean) => (!done ? '' : right ? 'right' : mine ? 'wrong' : 'dim');
  if (q.type === 'mc' || q.type === 'tf') {
    const opts = q.type === 'tf' ? ['True', 'False'] : q.choices || [];
    const isRight = (i: number) => (q.type === 'tf' ? (i === 0) === q.answer : i === q.answer);
    return (
      <div className="study-opts">
        {opts.map((c, i) => (
          <button key={i} disabled={done} className={`btn block study-opt ${mark(isRight(i), picked === i)}`} onClick={() => onDone({ value: i, right: isRight(i) })}>
            <MathText text={c} />
            {done && isRight(i) && <Check size={16} className="study-mark" />}
            {done && picked === i && !isRight(i) && <X size={16} className="study-mark" />}
          </button>
        ))}
        {dunno}
      </div>
    );
  }
  if (q.type === 'multi') {
    const ans = (q.answer as number[]) || [];
    const mine = done && Array.isArray(picked) ? (picked as number[]) : multi;
    return (
      <div className="study-opts">
        {(q.choices || []).map((c, i) => (
          <button key={i} disabled={done} className={`btn block study-opt ${done ? mark(ans.includes(i), mine.includes(i)) : multi.includes(i) ? 'picked' : ''}`} onClick={() => setMulti((l) => (l.includes(i) ? l.filter((x) => x !== i) : [...l, i]))}>
            <MathText text={c} />
            {done && ans.includes(i) && <Check size={16} className="study-mark" />}
            {done && mine.includes(i) && !ans.includes(i) && <X size={16} className="study-mark" />}
          </button>
        ))}
        {!done && (
          <button className="btn primary block" disabled={!multi.length} onClick={() => onDone({ value: multi, right: JSON.stringify([...multi].sort((a, b) => a - b)) === JSON.stringify([...ans].sort((a, b) => a - b)) })}>
            Check
          </button>
        )}
        {dunno}
      </div>
    );
  }
  if (q.type === 'match')
    return (
      <div className="study-opts">
        {(q.pairs || []).map(([a, b], i) => (
          <label key={i} className="field">
            <span>
              <MathText text={a} />
            </span>
            <select className={`input ${done ? (match[i] === b ? 'right' : 'wrong') : ''}`} disabled={done} value={match[i] || ''} onChange={(e) => setMatch((x) => ({ ...x, [i]: e.target.value }))}>
              <option value="">Choose…</option>
              {rights.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            {done && match[i] !== b && <span className="small muted">Answer: {b}</span>}
          </label>
        ))}
        {!done && (
          <button className="btn primary block" disabled={Object.keys(match).length < (q.pairs || []).length} onClick={() => onDone({ value: match, right: (q.pairs || []).every(([, b], i) => match[i] === b) })}>
            Check
          </button>
        )}
        {dunno}
      </div>
    );
  // num, blank, short: typed.
  const check = () => {
    // (A concept question, Kea 0.173: its own answer and accept list, the unit typed or not, a relative tolerance.)
    if (q.conceptId && (q.type === 'num' || q.type === 'blank')) return onDone({ value: text, right: typedRight(q, text) || (q.type === 'blank' && [q.answer, ...(q.accept || [])].some((a) => normText(a) === normText(text))) });
    if (q.type === 'num') {
      const x = Number(text.replace(/[^0-9.eE+-]/g, ''));
      return onDone({ value: text, right: Number.isFinite(x) && Math.abs(x - Number(q.answer)) <= (q.tolerance ?? Math.abs(Number(q.answer)) * 0.01) });
    }
    if (q.type === 'blank') return onDone({ value: text, right: [q.answer, ...(q.accept || [])].some((a) => normText(a) === normText(text)) });
    onDone({ value: text, right: null });
  };
  return (
    <div className="study-opts">
      {q.type === 'short' ? (
        <textarea className="input" rows={4} value={text} disabled={done} onChange={(e) => setText(e.target.value)} placeholder="Your answer" />
      ) : (
        <input className="input" value={text} disabled={done} onChange={(e) => setText(e.target.value)} placeholder={q.type === 'num' ? `Your answer${q.unit ? ` (${q.unit})` : ''}` : 'Your answer'} inputMode={q.type === 'num' ? 'decimal' : 'text'} />
      )}
      {!done && (
        <button className="btn primary block" disabled={!text.trim()} onClick={check}>
          Check
        </button>
      )}
      {dunno}
    </div>
  );
}

// ---------- Teach: a lesson from Kea's AI (the Kea account relay) ----------
let teachFeed: Model['feed'] | null = null;
let teachQ = new Map<string, { item: Question; courseCode: string; chapter: string | null }>();
const phoneTeach = createPhoneTeach({
  request: (o) => Kea.hubRequest(o),
  study: { questionOf: (k) => teachQ.get(k) || null, lessons: (k) => (teachFeed ? lessonsOf(teachFeed, k) : []), saveLesson },
  signedIn: async () => (await hubInfo()).signedIn,
  setting: <T,>(_key: string, fallback: T): T => fallback
});
const PHONE_LESSON_ENV: LessonEnv = { findFigure };

/**
 * The phone's own Study choices (kept on the phone: localStorage kea.study.settings), with the desktop's defaults:
 * teachOnWrong and teachOnDontKnow (a lesson starts by itself, on), hold (ms before the lesson sheet slides up, 650),
 * tryOne (the lesson ends in one question to try, on). Settings on the phone don't list them yet.
 */
function studySetting<T>(key: 'teachOnWrong' | 'teachOnDontKnow' | 'hold' | 'tryOne', fallback: T): T {
  try {
    const v = JSON.parse(localStorage.getItem('kea.study.settings') || '{}')?.[key];
    return v === undefined || v === null ? fallback : v;
  } catch {
    return fallback;
  }
}

/** A lesson already saved for this question and this same answer (or "I don't know"): it opens at once, free. */
function savedLesson(feed: Model['feed'], k: string, g: Given) {
  const dunno = 'dunno' in g;
  const answer = dunno ? null : typeof g.value === 'object' ? JSON.stringify(g.value) : String(g.value);
  return (
    [...lessonsOf(feed, k)].reverse().find((l: any) => !l.focus && (l.asked ? !!l.asked.dunno === dunno && (dunno || String(typeof l.asked.answer === 'object' && l.asked.answer !== null ? JSON.stringify(l.asked.answer) : l.asked.answer) === answer) : dunno)) || null
  );
}

/** The lesson's header: your answer and the right one. Tap it (or drag the sheet down) to see the whole question. */
function SheetHead({ q, given, peek, onToggle, drag }: { q: Question; given: Given; peek: boolean; onToggle(): void; drag: ReturnType<typeof useDrag> }) {
  const yours = givenText(q, given);
  return (
    <button className="lsheet-head" onClick={onToggle} {...drag.handlers} aria-expanded={!peek} aria-label={peek ? 'Back to the lesson' : 'See the whole question'}>
      <span className="lsheet-grip" />
      <span className="lsheet-chips">
        {yours && (
          <span className={`lsheet-chip ${'dunno' in given ? 'dunno' : 'wrong'}`}>
            {!('dunno' in given) && <X size={13} />}
            <MathText text={yours} />
          </span>
        )}
        {q.type !== 'match' && (
          <span className="lsheet-chip right">
            <Check size={13} />
            <MathText text={answerText(q)} />
          </span>
        )}
        {peek ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
      </span>
    </button>
  );
}

/** Dragging the sheet's header: the sheet follows the finger, and lets go up or down. */
function useDrag(onDone: (dy: number) => void) {
  const [dy, setDy] = useState<number | null>(null);
  const start = useRef<number | null>(null);
  const moved = useRef(false);
  return {
    dy,
    moved,
    handlers: {
      onPointerDown: (e: React.PointerEvent) => {
        start.current = e.clientY;
        moved.current = false;
        (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      },
      onPointerMove: (e: React.PointerEvent) => {
        if (start.current == null) return;
        const d = e.clientY - start.current;
        if (Math.abs(d) > 6) moved.current = true;
        if (moved.current) setDy(d);
      },
      onPointerUp: () => {
        if (start.current == null) return;
        start.current = null;
        if (moved.current && dy != null) onDone(dy);
        setDy(null);
      },
      onPointerCancel: () => ((start.current = null), setDy(null))
    }
  };
}

/**
 * The lesson sheet: after a miss or "I don't know" it slides up over the question, leaving a strip with your answer and
 * the right one. "In short" (written with the question) shows at once; the lesson follows, by its parts, and ends in
 * Try one. A lesson saved for this same answer opens at once. Moving on doesn't stop a lesson being written: it's saved
 * for when the question comes back.
 */
function LessonSheet({ m, q, code, given, shown, onNext, onTry, tryRef }: { m: Model; q: Question; code: string; given: Given; shown: boolean; onNext(): void; onTry(lesson: any, right: boolean, i: number, picked: number): void; tryRef: React.RefObject<TryOneHandle> }) {
  const [lesson, setLesson] = useState<any>(() => savedLesson(m.feed, q.k, given));
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [peek, setPeek] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const dunno = 'dunno' in given;
  const ask = async (again = false) => {
    teachFeed = m.feed;
    teachQ.set(q.k, { item: q, courseCode: code, chapter: q.chapter || null });
    setBusy(true);
    setErr('');
    setText('');
    if (again) setLesson(null);
    const r = await phoneTeach.teach(`t-${q.k}-${Date.now()}`, { k: q.k, dunno, answer: dunno ? null : String(typeof (given as any).value === 'object' ? JSON.stringify((given as any).value) : (given as any).value), right: dunno ? false : (given as any).right, courseCode: code, question: q, ...(again ? { again: true } : {}) }, (t) => setText((x) => x + t));
    setBusy(false);
    if (r?.lesson) setLesson(r.lesson);
    else if (r?.error) setErr(r.error);
  };
  useEffect(() => {
    if (!lesson) ask();
  }, []);
  const drag = useDrag((dy) => setPeek(dy > 60 ? true : dy < -40 ? false : peek));
  const tryOne = studySetting<boolean>('tryOne', true) !== false;
  const shownText = lesson ? String(lesson.text || '') : text;
  const parsed = useMemo(() => parseLesson(withoutBlocks(shownText), !!lesson), [shownText, !!lesson]);
  const wrongWhy = !dunno && q.type === 'mc' && q.wrong?.[(given as any).value];
  const first = firstSentence(q.explain || '');
  const style = drag.dy != null ? { transform: `translateY(${Math.max(peek ? -400 : 0, drag.dy) + 0}px)`, transition: 'none' } : undefined;
  return (
    <div className={`lsheet ${shown ? 'in' : ''} ${peek ? 'peek' : ''}`} style={style} aria-hidden={!shown}>
      <SheetHead q={q} given={given} peek={peek} onToggle={() => !drag.moved.current && setPeek(!peek)} drag={drag} />
      <div className="lsheet-body" ref={body}>
        {(wrongWhy || first.first) && (
          <section className="lsheet-short">
            <div className="kicker">In short</div>
            {wrongWhy && (
              <p className="small">
                <b>Your answer:</b> <MathText text={wrongWhy} />
              </p>
            )}
            {first.first && (
              <p className="small">
                <MathText text={first.first} />
              </p>
            )}
          </section>
        )}
        <LessonEnvContext.Provider value={PHONE_LESSON_ENV}>
          {shownText && <LessonDoc key={lesson?.id || 'run'} text={shownText} done={!!lesson} parsed={parsed} focus={lesson?.focus} />}
          {busy && (
            <div className="lsheet-writing">
              <Loader2 size={15} className="spin" /> {writingLine(parsed, !!text)}
            </div>
          )}
          {err && <p className="note warn">{err}</p>}
          {lesson && !busy && (lesson.checks || []).length > 0 && (tryOne ? <TryOne key={lesson.id} ref={tryRef} checks={lesson.checks} backLabel="Next question" onBack={onNext} onAgain={() => ask(true)} onAnswer={(i, p, ok) => onTry(lesson, ok, i, p)} /> : <Checks checks={lesson.checks} />)}
          {lesson && !busy && (
            <button className="btn ghost" onClick={() => ask(true)}>
              <RotateCcw size={15} /> Teach it a different way
            </button>
          )}
        </LessonEnvContext.Provider>
      </div>
    </div>
  );
}

function Feedback({ q, given, lesson, onSelfMark, onTeach }: { q: Question; given: Given; lesson: 'coming' | 'none' | 'offered'; onSelfMark(ok: boolean): void; onTeach(): void }) {
  const dunno = 'dunno' in given;
  const right = !dunno && given.right;
  const wrongWhy = !dunno && q.type === 'mc' && q.wrong?.[given.value];
  // A right answer just says Right (the owner, 2026-12-02): the answer and its walkthrough are one tap away. A miss or
  // "I don't know" shows the answer at once; with a lesson coming, the rest is in the lesson sheet.
  const [why, setWhy] = useState(false);
  useEffect(() => setWhy(false), [q.k]);
  const hasWhy = !!(q.explain || (q.steps || []).length || q.final?.text);
  if (right && !why)
    return (
      <div>
        <div className="note ok">Right.</div>
        {hasWhy && (
          <button className="btn ghost" onClick={() => setWhy(true)}>
            Show why
          </button>
        )}
      </div>
    );
  const all = lesson !== 'coming' || why;
  return (
    <div>
      {!dunno && given.right != null && <div className={`note ${right ? 'ok' : 'warn'}`}>{right ? 'Right.' : 'Not quite.'}</div>}
      {!dunno && given.right == null && (
        <div className="note">
          <p style={{ marginBottom: 8 }}>Compare with the model answer, then mark it.</p>
          <div className="actions" style={{ marginTop: 0 }}>
            <button className="btn" onClick={() => onSelfMark(true)}>
              <Check size={16} /> I had it
            </button>
            <button className="btn" onClick={() => onSelfMark(false)}>
              <X size={16} /> I missed it
            </button>
          </div>
        </div>
      )}
      <div className="kicker">Answer</div>
      <p style={{ marginBottom: 10, whiteSpace: 'pre-wrap' }}>
        <b>
          <MathText text={answerText(q)} />
        </b>
      </p>
      {wrongWhy && <p className="small" style={{ marginBottom: 10 }}>Your choice: <MathText text={wrongWhy} /></p>}
      {all && q.asks && <p className="small muted" style={{ marginBottom: 8 }}><MathText text={q.asks} /></p>}
      {all &&
        (q.steps || []).map((s: any, i: number) => (
          <p key={i} className="small" style={{ marginBottom: 6 }}>
            <b>{typeof s === 'string' ? `${i + 1}.` : s.title || `${i + 1}.`}</b> <MathText text={typeof s === 'string' ? s : [s.text, s.math].filter(Boolean).join(' ')} />
          </p>
        ))}
      {all && q.final?.text && <p className="small" style={{ marginBottom: 8 }}><MathText text={q.final.text} /></p>}
      {all && q.explain && (
        <p className="small" style={{ marginBottom: 6, color: 'var(--text-2)' }}>
          <MathText text={q.explain} />
        </p>
      )}
      {lesson === 'coming' && !why && hasWhy && (
        <button className="btn ghost" onClick={() => setWhy(true)}>
          Show the explanation here
        </button>
      )}
      {lesson === 'offered' && (dunno || given.right === false) && (
        <button className="btn block" onClick={onTeach} style={{ marginTop: 10 }}>
          <BookOpen size={16} /> Teach me this
        </button>
      )}
    </div>
  );
}

function Stream({ m, courseId, code, onClose }: { m: Model; courseId: string; code: string; onClose(): void }) {
  const questions = useMemo(() => setsOf(m.feed).filter((s) => s.code === code).flatMap((s) => s.questions), []);
  const detail = m.details.find((d) => d.code === code);
  const queue = useMemo(() => {
    // (One copy of a question asked in two sets.)
    const seen = new Set<string>();
    const list = questions.filter((q) => !seen.has(q.k) && !!seen.add(q.k));
    return createQueue(list, { history: historyOf(m.feed), chapters: (detail?.chapters || []).map((c) => c.label), progression: true });
  }, []);
  const [cur, setCur] = useState<Served<Question> | null>(() => queue.next());
  const [given, setGiven] = useState<Given | null>(null);
  const [n, setN] = useState({ seen: 0, right: 0 });
  // The lesson: asked for on this card (from the moment of the miss), and whether its sheet is up yet.
  const [lessonOn, setLessonOn] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [canTeach, setCanTeach] = useState(false);
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tryRef = useRef<TryOneHandle>(null);
  const log = useRef<([string, boolean | null] | [string, boolean | null, 'r'])[]>([]);
  const flush = () => {
    saveAnswers(courseId, log.current);
    log.current = [];
  };
  useEffect(() => flush, []);
  useEffect(() => () => (hold.current ? clearTimeout(hold.current) : undefined), []);
  useEffect(() => {
    phoneTeach.route().then((r) => setCanTeach(r.via !== 'none')).catch(() => {});
  }, []);
  const record = (ok: boolean | null) => {
    if (!cur) return;
    queue.answer(cur, ok);
    log.current.push(cur.relearn ? [cur.item.k, ok, 'r'] : [cur.item.k, ok]);
    if (log.current.length >= 10) flush();
    setN((x) => ({ seen: x.seen + 1, right: x.right + (ok ? 1 : 0) }));
  };
  /** The lesson now (being written from this moment); its sheet slides up after the pause, or straight away. */
  const teach = (now: boolean) => {
    setLessonOn(true);
    if (hold.current) clearTimeout(hold.current);
    if (now) return setSheet(true);
    hold.current = setTimeout(() => setSheet(true), Math.max(0, Math.min(5000, Number(studySetting('hold', 650)) || 0)));
  };
  // A miss or "I don't know" starts a lesson by itself (each can be turned off); a right answer never does.
  const wants = (g: Given) => ('dunno' in g ? studySetting<boolean>('teachOnDontKnow', true) !== false : g.right === false && studySetting<boolean>('teachOnWrong', true) !== false);
  const done = (g: Given) => {
    setGiven(g);
    if ('dunno' in g) record(false);
    else if (g.right != null) record(g.right);
    if (canTeach && wants(g)) teach(false);
  };
  // A typed answer marked by the student: saved now, and a miss starts the lesson as any miss does.
  const selfMark = (ok: boolean) => {
    if (!given || !('value' in given)) return;
    record(ok);
    const g = { value: given.value, right: ok };
    setGiven(g);
    if (canTeach && wants(g)) teach(false);
  };
  const next = () => {
    if (hold.current) clearTimeout(hold.current), (hold.current = null);
    setGiven(null);
    setLessonOn(false);
    setSheet(false);
    setCur(queue.next());
  };
  /** A Try one answer: kept on the lesson (practice: never counted); a miss brings the question back sooner. */
  const onTry = (lesson: any, right: boolean, i: number, picked: number) => {
    if (!right && cur) queue.sooner(cur);
    saveLesson(cur!.item.k, { ...lesson, tries: [...(Array.isArray(lesson.tries) ? lesson.tries : []), { at: new Date().toISOString(), i, picked, right }].slice(-20) });
  };
  const q = cur?.item;
  const waitingMark = !!given && 'value' in given && given.right == null;
  // A real class's concept questions are studied online only (calm, not an error); a question already on screen when
  // the connection drops is still marked.
  const [offline] = useState(() => isConceptClass(m.feed, code) && typeof navigator !== 'undefined' && navigator.onLine === false);
  if (offline)
    return (
      <Screen title={`Study ${code}`} sub="" onClose={onClose}>
        <Empty title="You’re offline">{STUDY_OFFLINE}</Empty>
      </Screen>
    );
  return (
    <Screen title={`Study ${code}`} sub={`${n.seen} answered${n.seen ? ` · ${n.right} right` : ''}${queue.current() ? ` · ${queue.current()}` : ''}`} onClose={() => (flush(), onClose())}>
      {!q ? (
        <Empty title="No questions">This class has no practice questions yet.</Empty>
      ) : (
        <div className={given ? 'study-answered' : ''}>
          <div className="card">
            <div className="kicker">{[q.chapter, q.topic, cur!.relearn ? 'Again' : ''].filter(Boolean).join(' · ')}</div>
            <p style={{ font: 'var(--t-subtitle)', fontWeight: 500, marginBottom: 14, whiteSpace: 'pre-wrap' }}>
              <MathText text={q.q} />
            </p>
            <Answer key={`${q.k}-${cur!.at}`} q={q} onDone={done} given={given} />
            {given && (
              <div style={{ marginTop: 12 }}>
                <Feedback q={q} given={given} lesson={lessonOn ? 'coming' : canTeach ? 'offered' : 'none'} onSelfMark={(ok) => selfMark(ok)} onTeach={() => teach(true)} />
              </div>
            )}
          </div>
          {lessonOn && given && <LessonSheet key={`${q.k}-${cur!.at}`} m={m} q={q} code={code} given={given} shown={sheet} onNext={next} onTry={onTry} tryRef={tryRef} />}
          {given && !waitingMark && (
            <div className="study-bar">
              {lessonOn && !sheet && (
                <button className="btn" onClick={() => setSheet(true)}>
                  <BookOpen size={16} /> Lesson
                </button>
              )}
              <button className="btn primary" onClick={next}>
                Next question <ArrowRight size={16} />
              </button>
            </div>
          )}
        </div>
      )}
    </Screen>
  );
}


function Cards({ m, setId, onClose }: { m: Model; setId: string; onClose(): void }) {
  const set = useMemo(() => setsOf(m.feed).find((s) => s.entry.id === setId), []);
  const [known, setKnownState] = useState(() => knownOf(m.feed, setId));
  const cards: Card[] = set?.cards || [];
  const [order, setOrder] = useState(() => cards.filter((c) => !known.has(c.k)).concat(cards.filter((c) => known.has(c.k))));
  const [i, setI] = useState(0);
  const [flip, setFlip] = useState(false);
  const c = order[i];
  const mark = (ok: boolean) => {
    const next = new Set(known);
    if (ok) next.add(c.k);
    else next.delete(c.k);
    setKnownState(next);
    setKnown(m.feed, setId, [...next]);
    setFlip(false);
    if (i + 1 < order.length) setI(i + 1);
    else {
      setOrder(cards.filter((x) => !next.has(x.k)));
      setI(0);
    }
  };
  return (
    <Screen title={set?.entry.title || 'Flashcards'} sub={`${known.size} of ${cards.length} known`} onClose={onClose}>
      {!c ? (
        <Empty title="All known">Every card in this set is marked known.</Empty>
      ) : (
        <>
          <button className="card study-card" onClick={() => setFlip(!flip)}>
            <span className="kicker">{flip ? 'Back' : 'Front'} · {i + 1} of {order.length}</span>
            <span className="study-card-text">
              <MathText text={flip ? c.back : c.front} />
            </span>
            {!flip && <span className="small muted">Tap to turn over</span>}
          </button>
          {flip && (
            <div className="grid2">
              <button className="btn" onClick={() => mark(false)}>
                Still learning
              </button>
              <button className="btn primary" onClick={() => mark(true)}>
                I know it
              </button>
            </div>
          )}
        </>
      )}
    </Screen>
  );
}
