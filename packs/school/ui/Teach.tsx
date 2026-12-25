// Teach: Kea's lesson on the question just answered (or on a highlighted part of it), written on the spot and streamed
// in as it's written. Since the Study redesign ("the lesson takes the stage", research/2026-12-03-study-teach-ux.md) the
// lesson isn't in a side pane any more: the Study stream folds the question into a slim header and the lesson stage
// takes the column, at full reading width (StudyStream.tsx). The stage shows, in order:
//   - "In short" and the worked solution, written with the question, so there is something real to read at once;
//   - the lesson, by its parts (lesson/LessonDoc.tsx), with an outline beside it on wide windows;
//   - Try one: one of the lesson's check questions, answered with the same keys. Check questions are practice inside the
//     lesson: nothing about them is saved as an answer, so they never count towards what's learned;
//   - a footer bar: Teach it a different way, a follow-up box, Practice question (jumps to Try one), and Next.
// Follow-up questions continue the same conversation. Lessons are saved per question, so they open again free (and on
// the phone, which asks the PC to write them).
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, ArrowUp, LogIn, RotateCcw, Square } from 'lucide-react';
import { api, Lesson, StudyQuestion } from '../../../src/core/packs/api/app';
import { RateAnswer } from '../../../src/core/packs/api/RateAnswer';
import { uid } from '../../../src/lib/util';
import { setting, useSetting } from '../../../src/core/packs/api/settings';
import { latexToText } from '../../../src/lib/latexText';
import { withoutBlocks } from '../lib/teachFigures';
import { outlineOf, parseLesson, writingLine, type OutlineItem } from '../lib/lessonSections';
import { LessonEnvContext, reducedMotion, type LessonEnv } from './lesson/env';
import { LessonDoc, Outline } from './lesson/LessonDoc';
import { Checks, TryOne, type TryOneHandle } from './lesson/Checks';
import { aiStateOf, whereLine, type AiState } from './lesson/streamView';
import { ownModelLabel } from '../../../src/lib/ownAi';
import { loadLocal, signInWithGoogle, useHubStatus } from '../../../src/core/account/hubStore';
import { openAiSetup } from '../../../src/core/packs/api/nav';

/** The question in front of the student, answered: what Teach is about. */
export interface TeachSubject {
  k: string;
  q: StudyQuestion;
  courseCode: string;
  /** Their answer in the question's own choice numbers (not the shuffled order on screen). */
  answer: number | number[] | boolean | string | null;
  right: boolean | null;
  dunno: boolean;
  /**
   * "I don't know" before the answer is shown (a real class teaches first, like a made class): the lesson teaches the
   * idea without saying which answer is right, and only a lesson written that way is shown for it.
   */
  hide?: boolean;
}

/** A saved lesson fits this answer: written for the same answer ("I don't know", or the same choice), or on highlighted words. */
export function lessonFits(l: Lesson, subject: Pick<TeachSubject, 'dunno' | 'answer' | 'hide'> | null): boolean {
  const asked = l.asked as (Lesson['asked'] & { hide?: boolean }) | undefined;
  // (Before the answer is shown, only a lesson written not to give it away: never an older one that names it.)
  if (subject?.hide) return !!asked?.hide;
  if (l.focus) return true;
  return asked ? asked.dunno === !!subject?.dunno && (!!subject?.dunno || JSON.stringify(asked.answer) === JSON.stringify(subject?.answer ?? null)) : !!subject?.dunno;
}

/**
 * Whether lessons can be written here now: 'ready', 'setup' (no AI of their own yet: offer to set one up), 'signin'
 * (lessons through the Kea account, signed out: offer Sign in, calmly), 'none', or 'loading'. Nothing that would only
 * fail starts while it isn't 'ready'.
 */
export function useTeachAvailability(): { state: AiState; via: string | null; signedIn: boolean | null } {
  const [via, setVia] = useState<string | null>(null);
  const [setup, setSetup] = useState(false);
  const provider = useSetting<string>('ai.engine');
  const hub = useHubStatus();
  useEffect(() => {
    if (!hub) loadLocal().catch(() => {});
  }, [!hub]);
  useEffect(() => {
    let live = true;
    const r = api.scholar.teachRoute?.();
    if (!r) setVia('kea');
    else r.then((x) => live && (setSetup(!!x?.setup), setVia(x?.via || 'none'))).catch(() => live && setVia('none'));
    return () => {
      live = false;
    };
  }, [provider, hub?.signedIn]);
  const signedIn = hub ? !!hub.signedIn : null;
  return { state: aiStateOf(via, signedIn, setup), via, signedIn };
}

/**
 * The calm line where an AI lesson would be and none can be written: with no AI of their own, the offer to set one up
 * (the chat's first card does it); on an account whose lessons run through the Kea account, signed out, Sign in.
 */
export function NoLessonLine({ state, free }: { state: AiState; free?: string }) {
  return (
    <div className="tc-signin muted small" data-testid="no-lesson-line">
      {free ? <>{free} </> : null}
      {state === 'setup' ? (
        <>
          Kea needs an AI of your own for lessons. Set one up now? ·{' '}
          <button className="link-btn" onClick={() => openAiSetup()}>
            Set one up
          </button>
        </>
      ) : (
        <>
          Lessons need your Kea account ·{' '}
          <button className="link-btn" onClick={() => signInWithGoogle()}>
            <LogIn size={12} /> Sign in
          </button>
        </>
      )}
    </div>
  );
}
/** Whether no lesson can be written now for a reason one click fixes (set an AI up, or sign in). */
export const lessonWaits = (s: AiState) => s === 'setup' || s === 'signin';
/** Kea's own "sign in to use AI" error (keaAccountEngine.cjs), shown as the calm line instead of as an error. */
const isSignInError = (e: string) => /sign in to your kea account/i.test(e);

const modelName = (m: string) => (/opus/i.test(m) ? 'Opus' : /haiku/i.test(m) ? 'Haiku' : 'Sonnet');
/** The desktop's lesson pieces: pictures through Kea, math as readable text until it's drawn. */
export const DESKTOP_LESSON_ENV: LessonEnv = { findFigure: (s) => api.figures.find(s), texText: latexToText };

type Run = { id: string; text: string; ask?: string; focus?: string };

/** A question's lessons, the one being written, and asking for more. */
function useTeach(subject: TeachSubject | null) {
  const [lessons, setLessons] = useState<Lesson[] | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [error, setError] = useState('');
  // (Where the request came from: the lesson itself, or a button in the footer, so its message shows by that button.)
  const [errorFrom, setErrorFrom] = useState<'lesson' | 'foot'>('lesson');
  const [queued, setQueued] = useState('');
  // A note that came with the lesson (written by Kea's backup when the AI credits ran out).
  const [note, setNote] = useState('');
  // Where lessons are written now, for the line at the end.
  const [via, setVia] = useState<'kea' | 'key' | 'own' | 'shared' | 'ai' | 'none'>('kea');
  const provider = useSetting<string>('ai.engine');
  useEffect(() => {
    api.scholar.teachRoute?.().then((r) => r && setVia(r.via)).catch(() => {});
  }, [provider]);
  const k = subject?.k || '';
  useEffect(() => {
    let live = true;
    setLessons(null);
    setError('');
    setQueued('');
    if (k) api.scholar.lessons(k).then((l) => live && setLessons(l || [])).catch(() => live && setLessons([]));
    // (A lesson asked for on the phone arrives with the PC's next copy.)
    const off = api.scholar.onChanged(() => k && api.scholar.lessons(k).then((l) => live && l && setLessons(l)).catch(() => {}));
    return () => {
      live = false;
      off();
    };
  }, [k]);
  // The text as it streams in.
  useEffect(() => api.scholar.onTeach(({ id, text }) => setRun((r) => (r && r.id === id ? { ...r, text: r.text + text } : r))), []);
  // A lesson still being written when the student moves on keeps going and is saved (Kea 0.127): it's already being paid
  // for, and it opens straight away when the question comes back (teach.cjs hands a second request for the same lesson
  // the one already running). Stop still stops one.
  useEffect(() => () => setRun(null), [k]);
  // (A lesson on the question as a whole is shown only when it was written for the same answer: "I don't know", or the same choice.)
  const latest = [...(lessons || [])].reverse().find((l) => lessonFits(l, subject)) || null;

  const start = async (req: { focus?: string; lessonId?: string; ask?: string; again?: boolean }) => {
    if (!subject || run) return;
    const id = uid();
    setError('');
    setErrorFrom(req.ask || req.again ? 'foot' : 'lesson');
    setQueued('');
    setNote('');
    setRun({ id, text: '', ask: req.ask, focus: req.focus });
    try {
      const r = await api.scholar.teach(id, { k: subject.k, answer: subject.answer, right: subject.right, dunno: subject.dunno, ...(subject.hide ? { hide: true } : {}), question: subject.q, courseCode: subject.courseCode, ...req } as any);
      if (r.queued) setQueued(req.ask ? 'Asked your PC. The answer shows here with your PC’s next copy (a minute or two while it’s on).' : 'Lessons are written on your PC, so the phone asked it. The lesson shows here with your PC’s next copy (a minute or two while it’s on), and stays with this question.');
      else if (r.error) setError(r.error);
      else if (r.lesson) {
        const l = r.lesson;
        if (r.note) setNote(r.note);
        setLessons((ls) => [...(ls || []).filter((x) => x.id !== l.id), l]);
      }
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setRun((x) => (x?.id === id ? null : x));
    }
  };
  return { lessons, latest, run, error, errorFrom, queued, note, via, start, setLessons };
}

export interface TeachStageHandle {
  /** A key pressed while the lesson is on the stage (1–9, s, t, /, j, k). True when the stage took it. */
  key(key: string): boolean;
}

export interface TeachStageProps {
  subject: TeachSubject;
  /** A lesson asked for: '' for the question as a whole, or the highlighted words. A new `at` is a new request. */
  ask: { text: string; at: number };
  /** On screen (the stage is there, hidden, from the moment the lesson is asked for, so it starts at once). */
  shown: boolean;
  /** What shows before the lesson: In short and the worked solution (written with the question). */
  intro?: ReactNode;
  /** The bookmark star, at the left of the footer bar. */
  star?: ReactNode;
  onNext(): void;
  /** The Next button's words (a made class's concept lesson: "Back to the question"). */
  nextLabel?: string;
  /** Each Try one answer. */
  onTry?(lessonId: string, i: number, picked: number, right: boolean): void;
}

/** The lesson on the stage (the Study stream's teaching view). */
export const TeachStage = forwardRef<TeachStageHandle, TeachStageProps>(function TeachStage({ subject, ask, shown, intro, star, onNext, nextLabel, onTry }, ref) {
  const t = useTeach(subject);
  const { latest, run } = t;
  // (Signed out of Kea's AI, or no AI here: nothing is asked for that would only fail; a saved lesson still opens.)
  const ai = useTeachAvailability();
  const canAsk = ai.state === 'ready';
  const signInErr = !!t.error && isSignInError(t.error);
  const [draft, setDraft] = useState('');
  const [wantTry, setWantTry] = useState(false);
  const handled = useRef(0);
  const box = useRef<HTMLDivElement>(null);
  const tryRef = useRef<TryOneHandle>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const tryOne = useSetting<boolean>('study.teach.tryOne') !== false;
  const outlineOn = useSetting<boolean>('study.teach.outline') !== false;
  const foldWhy = useSetting<boolean>('study.teach.background') === false;

  // Asked from a button, a highlight or a miss: a new lesson (on the highlight, if there is one).
  useEffect(() => {
    if (ask.at === handled.current || t.lessons === null || ai.state === 'loading') return;
    handled.current = ask.at;
    // (The whole question asked again with a lesson already saved for the same answer: that lesson, not another. A
    // lesson written for "I don't know", or for another answer, isn't shown for this one: it would talk about an answer
    // the student didn't give. Older lessons don't say how they were asked: reused only for "I don't know".)
    if (!ask.text && latest && !latest.focus) return;
    if (!canAsk) return;
    t.start({ focus: ask.text || undefined });
  }, [ask.at, t.lessons === null, subject.k, ai.state]);

  // What's on the stage: the new lesson being written, else the newest that fits this answer.
  const writing = run && !run.ask ? run : null;
  const text = writing ? writing.text : latest?.text || '';
  const done = !writing;
  const parsed = useMemo(() => parseLesson(withoutBlocks(text), done), [text, done]);
  const checks = !writing && latest ? latest.checks || [] : [];
  const hasTry = tryOne && checks.length > 0;
  const outline = useMemo(() => (writing || latest ? outlineOf(parsed, { done, dunno: subject.dunno, tryOne: tryOne && (!done || checks.length > 0) }) : []), [parsed, done, subject.dunno, tryOne, checks.length, !!latest]);

  const scrollTo = (el: Element | null | undefined) => el?.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
  const jump = (x: OutlineItem) => scrollTo(x.kind === 'try' ? box.current?.querySelector('.tc-try') || box.current?.querySelector('.tc-writing') : box.current?.querySelector(`.st-stage-lesson [data-sec="${x.at}"]`));
  // A new lesson ("a different way") starts at its top; a follow-up at its question. (Only when asked for: the reading
  // never follows the text down on its own.)
  useEffect(() => {
    if (!run || !shown) return;
    if (run.ask) scrollTo(box.current?.querySelector('[data-run]'));
    else if (handled.current && latest) scrollTo(box.current?.querySelector('.st-stage-lesson'));
  }, [run?.id]);
  // Skip to Try one, asked while the lesson was still being written: there once it's written.
  useEffect(() => {
    if (wantTry && hasTry) {
      setWantTry(false);
      requestAnimationFrame(() => scrollTo(box.current?.querySelector('.tc-try')));
    }
  }, [wantTry, hasTry]);

  const skip = () => {
    if (hasTry) scrollTo(box.current?.querySelector('.tc-try'));
    else if (run) (setWantTry(true), scrollTo(box.current?.querySelector('.tc-writing')));
    else scrollTo(box.current?.querySelector('.st-stage-end'));
  };
  const again = () => latest && !run && canAsk && t.start({ again: true });
  const ask2 = () => {
    if (latest && !run && canAsk && draft.trim()) {
      t.start({ lessonId: latest.id, ask: draft.trim() });
      setDraft('');
    }
  };
  // J / K: the next or the previous part of the lesson.
  const step = (dir: 1 | -1) => {
    const parts = [...(box.current?.querySelectorAll<HTMLElement>('.st-stage-intro, .st-stage-lesson [data-sec], .tc-try') || [])];
    const head = (document.querySelector('.st-qhead-wrap') as HTMLElement | null)?.getBoundingClientRect().bottom ?? 0;
    const tops = parts.map((p) => p.getBoundingClientRect().top - head);
    const cur = tops.reduce((at, top, i) => (top <= 8 ? i : at), -1);
    const to = parts[Math.max(0, Math.min(parts.length - 1, cur + dir))];
    scrollTo(to);
  };
  useImperativeHandle(ref, () => ({
    key(k: string) {
      if (/^[1-9]$/.test(k)) return !!tryRef.current?.pick(Number(k) - 1);
      if (k === 's') return skip(), true;
      if (k === 't') return again(), true;
      if (k === '/') return input.current && canAsk ? (input.current.focus(), true) : false;
      if (k === 'j') return step(1), true;
      if (k === 'k') return step(-1), true;
      return false;
    }
  }));

  const model = t.via === 'ai' ? ownModelLabel(String(setting('ai.model') || '')) : t.via === 'shared' ? 'Sonnet' : modelName(setting('study.teach.model') || 'claude-sonnet-5-5');
  // (Nothing about Kea's AI while signed out: it isn't writing anything then.)
  const where = whereLine(t.via, ai.signedIn, model);
  const footError = !!t.error && !signInErr && t.errorFrom === 'foot';
  // (Before the answer is shown, never an older lesson that names it.)
  const others = (t.lessons || []).filter((l) => l !== latest && (!subject.hide || !!(l.asked as { hide?: boolean } | undefined)?.hide));
  const [older, setOlder] = useState(false);
  return (
    <LessonEnvContext.Provider value={DESKTOP_LESSON_ENV}>
      <div className="st-stage" hidden={!shown} ref={box}>
        <div className="st-stage-body">
          <div className={`st-stage-main ${latest && !writing ? 'has-lesson' : ''}`}>
            {intro && <div className="st-stage-intro">{intro}</div>}
            <div className="st-stage-lesson">
              {t.lessons === null && !run ? (
                <div className="tc-writing">
                  <span className="dot-pulse" /> Opening the lesson…
                </div>
              ) : (
                <>
                  {(writing || latest) && <LessonDoc key="main" text={text} done={done} parsed={parsed} drawings={done ? latest?.drawings : undefined} focus={writing ? writing.focus : latest?.focus} foldWhy={foldWhy} />}
                  {writing && (
                    <div className="tc-writing" title={where}>
                      <span className="dot-pulse" /> {writingLine(parsed, !!writing.text)}
                      <button className="btn sm ghost" onClick={() => api.scholar.teachStop(writing.id)}>
                        <Square size={12} /> Stop
                      </button>
                    </div>
                  )}
                  {/* Follow-ups, each under the lesson, and one being written. */}
                  {!writing &&
                    latest?.followups.map((f, i) => (
                      <div key={i} className="tc-follow">
                        <div className="tc-ask">{f.ask}</div>
                        <LessonDoc text={f.text} done drawings={f.drawings} />
                        <Checks checks={f.checks} />
                      </div>
                    ))}
                  {run?.ask && (
                    <div className="tc-follow" data-run>
                      <div className="tc-ask">{run.ask}</div>
                      {run.text && <LessonDoc text={run.text} done={false} />}
                      <div className="tc-writing">
                        <span className="dot-pulse" /> {run.text ? 'Writing…' : 'Thinking about your question…'}
                        <button className="btn sm ghost" onClick={() => api.scholar.teachStop(run.id)}>
                          <Square size={12} /> Stop
                        </button>
                      </div>
                    </div>
                  )}
                  {/* The ending: Try one (or, with it turned off, every check question). */}
                  {latest && !writing && checks.length > 0 && (hasTry ? <TryOne key={latest.id} ref={tryRef} checks={checks} keys backLabel={nextLabel || 'Back to questions'} onBack={onNext} onAgain={run || !canAsk ? undefined : again} onAnswer={(i, p, ok) => onTry?.(latest.id, i, p, ok)} /> : <Checks checks={checks} />)}
                  {/* No lesson and none can be written now: the calm line, never a red error. */}
                  {!latest && !run && (lessonWaits(ai.state) || signInErr) && <NoLessonLine state={ai.state} free={intro ? 'The explanation above needs no AI.' : undefined} />}
                  {!latest && !run && ai.state === 'none' && !t.error && <div className="tc-signin muted small">Lessons need an AI: choose one in Settings → AI.</div>}
                  {t.error && !signInErr && !footError && <div className="tc-error">{t.error}</div>}
                  {t.queued && <div className="tc-queued muted">{t.queued}</div>}
                  {t.note && <div className="tc-queued muted">{t.note}</div>}
                  <div className="st-stage-end">
                    {latest && !run && latest.conv && latest.via === 'kea' && <RateAnswer conv={latest.conv} feature={latest.feature || 'teach:lesson'} />}
                    {others.length > 0 && (
                      <button className="tc-older" onClick={() => setOlder(!older)}>
                        {older ? 'Hide' : 'Show'} other lessons on this question ({others.length})
                      </button>
                    )}
                    {older && others.map((l) => <LessonDoc key={l.id} text={l.text} done drawings={l.drawings} focus={l.focus} />)}
                    {!t.error && where && (latest || run) && <div className="muted small">{where}</div>}
                  </div>
                </>
              )}
            </div>
          </div>
          {outlineOn && outline.length > 0 && (
            <aside className="st-outline-rail">
              <div className="st-outline-in">
                <Outline items={outline} onJump={jump} />
              </div>
            </aside>
          )}
        </div>
        <div className="st-stage-foot">
          {star}
          {latest && !run && canAsk && (
            <button className="icon-btn" onClick={again} title="Explain it a different way: a fresh lesson from another angle (T)" aria-label="Explain it a different way">
              <RotateCcw size={15} />
            </button>
          )}
          {/* (A saved lesson and no way to write more now: what the AI buttons need, said where they would be.) */}
          {latest && !run && lessonWaits(ai.state) && (
            <span className="tc-foot-note muted small">
              {ai.state === 'setup' ? 'A different way and follow-ups need an AI of your own' : 'A different way and follow-ups need your Kea account'} ·{' '}
              <button className="link-btn" onClick={() => (ai.state === 'setup' ? openAiSetup() : void signInWithGoogle())}>
                {ai.state === 'setup' ? 'Set one up' : 'Sign in'}
              </button>
            </span>
          )}
          {footError && <span className="tc-foot-note muted small">{t.error}</span>}
          {latest && !run && canAsk && (
            <form
              className="tc-input st-stage-ask"
              onSubmit={(e) => {
                e.preventDefault();
                ask2();
              }}
            >
              <textarea
                ref={input}
                className="input"
                rows={1}
                value={draft}
                placeholder="Ask a follow-up… ( / )"
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  // (Enter sends, Esc leaves the box; the study keys stay out of it.)
                  e.stopPropagation();
                  if (e.key === 'Escape') (e.preventDefault(), input.current?.blur());
                  if (e.key === 'Enter' && !e.shiftKey) (e.preventDefault(), ask2());
                }}
              />
              <button className="icon-btn" type="submit" title="Ask" disabled={!draft.trim()}>
                <ArrowUp size={16} />
              </button>
            </form>
          )}
          <span className="grow" />
          {(run || hasTry) && (
            <button className="btn sm ghost tc-skip" onClick={skip} title="Jump to the practice question at the end of this lesson (S)">
              {/* (Was "Skip to Try one": testers didn't know what Try one was. Retest 2026-12-13.) */}
              Practice question ↓ <kbd>S</kbd>
            </button>
          )}
          <button className="btn primary" onClick={onNext} title={nextLabel || 'Back to your questions (Enter)'}>
            {nextLabel || 'Next'} <ArrowRight size={14} />
          </button>
        </div>
      </div>
    </LessonEnvContext.Provider>
  );
});
