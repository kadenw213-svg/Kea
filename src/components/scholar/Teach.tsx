// Teach: Kea's lesson on the question just answered (or on a highlighted part of it), written on the spot and streamed
// in as it's written. Since the Study redesign ("the lesson takes the stage", research/2026-12-03-study-teach-ux.md) the
// lesson isn't in a side pane any more: the Study stream folds the question into a slim header and the lesson stage
// takes the column, at full reading width (StudyStream.tsx). The stage shows, in order:
//   - "In short" and the worked solution, written with the question, so there is something real to read at once;
//   - the lesson, by its parts (lesson/LessonDoc.tsx), with an outline beside it on wide windows;
//   - Try one: one of the lesson's check questions, answered with the same keys. Check questions are practice inside the
//     lesson: nothing about them is saved as an answer, so they never count towards what's learned;
//   - a footer bar: Teach it a different way, a follow-up box, Skip to Try one, and Next.
// Follow-up questions continue the same conversation. Lessons are saved per question, so they open again free (and on
// the phone, which asks the PC to write them).
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, ArrowUp, RotateCcw, Square } from 'lucide-react';
import { api, Lesson, StudyQuestion } from '../../lib/api';
import { RateAnswer } from '../assistant/RateAnswer';
import { uid } from '../../lib/util';
import { setting, useSetting } from '../../lib/settings';
import { OwnClaudeSwitch, useOwnClaudeOnly } from '../account/OwnClaude';
import { latexToText } from '../../lib/lookup';
import { withoutBlocks } from '../../lib/teachFigures';
import { outlineOf, parseLesson, writingLine, type OutlineItem } from '../../lib/lessonSections';
import { LessonEnvContext, reducedMotion, type LessonEnv } from './lesson/env';
import { LessonDoc, Outline } from './lesson/LessonDoc';
import { Checks, TryOne, type TryOneHandle } from './lesson/Checks';

/** The question in front of the student, answered: what Teach is about. */
export interface TeachSubject {
  k: string;
  q: StudyQuestion;
  courseCode: string;
  /** Their answer in the question's own choice numbers (not the shuffled order on screen). */
  answer: number | number[] | boolean | string | null;
  right: boolean | null;
  dunno: boolean;
}

const modelName = (m: string) => (/opus/i.test(m) ? 'Opus' : /haiku/i.test(m) ? 'Haiku' : 'Sonnet');
/** The desktop's lesson pieces: pictures through Kea, math as readable text until it's drawn. */
export const DESKTOP_LESSON_ENV: LessonEnv = { findFigure: (s) => api.figures.find(s), texText: latexToText };

type Run = { id: string; text: string; ask?: string; focus?: string };

/** A question's lessons, the one being written, and asking for more. */
function useTeach(subject: TeachSubject | null) {
  const [lessons, setLessons] = useState<Lesson[] | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [error, setError] = useState('');
  const [queued, setQueued] = useState('');
  // Said when Kea's shared Claude wrote it because this PC's own Claude couldn't (at its limit, signed out).
  const [note, setNote] = useState('');
  // Where lessons are written now (own Claude or Kea's shared Claude), for the line at the end.
  const [via, setVia] = useState<'kea' | 'key' | 'own' | 'shared' | 'none'>('kea');
  const ownOnly = useOwnClaudeOnly();
  const provider = useSetting<string>('assistant.provider');
  useEffect(() => {
    api.scholar.teachRoute?.().then((r) => r && setVia(r.via)).catch(() => {});
  }, [ownOnly, provider]);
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
  const fits = (l: Lesson) => !!l.focus || (l.asked ? l.asked.dunno === !!subject?.dunno && (!!subject?.dunno || JSON.stringify(l.asked.answer) === JSON.stringify(subject?.answer ?? null)) : !!subject?.dunno);
  const latest = [...(lessons || [])].reverse().find(fits) || null;

  const start = async (req: { focus?: string; lessonId?: string; ask?: string; again?: boolean }) => {
    if (!subject || run) return;
    const id = uid();
    setError('');
    setQueued('');
    setNote('');
    setRun({ id, text: '', ask: req.ask, focus: req.focus });
    try {
      const r = await api.scholar.teach(id, { k: subject.k, answer: subject.answer, right: subject.right, dunno: subject.dunno, question: subject.q, courseCode: subject.courseCode, ...req });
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
  return { lessons, latest, run, error, queued, note, via, start, setLessons };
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
    if (ask.at === handled.current || t.lessons === null) return;
    handled.current = ask.at;
    // (The whole question asked again with a lesson already saved for the same answer: that lesson, not another. A
    // lesson written for "I don't know", or for another answer, isn't shown for this one: it would talk about an answer
    // the student didn't give. Older lessons don't say how they were asked: reused only for "I don't know".)
    if (!ask.text && latest && !latest.focus) return;
    t.start({ focus: ask.text || undefined });
  }, [ask.at, t.lessons === null, subject.k]);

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
  const again = () => latest && !run && t.start({ again: true });
  const ask2 = () => {
    if (latest && !run && draft.trim()) {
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
      if (k === '/') return input.current ? (input.current.focus(), true) : false;
      if (k === 'j') return step(1), true;
      if (k === 'k') return step(-1), true;
      return false;
    }
  }));

  const model = t.via === 'shared' ? 'Sonnet' : modelName(setting('study.teach.model') || 'claude-sonnet-5-5');
  const where = t.via === 'kea' ? 'Included with your Kea account' : t.via === 'key' ? `On your API key · ${model}` : t.via === 'shared' ? `On Kea’s shared Claude · ${model}` : `On your Claude plan · ${model}`;
  const others = (t.lessons || []).filter((l) => l !== latest);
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
                  {latest && !writing && checks.length > 0 && (hasTry ? <TryOne key={latest.id} ref={tryRef} checks={checks} keys backLabel={nextLabel || 'Back to questions'} onBack={onNext} onAgain={run ? undefined : again} onAnswer={(i, p, ok) => onTry?.(latest.id, i, p, ok)} /> : <Checks checks={checks} />)}
                  {t.error && <div className="tc-error">{t.error}</div>}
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
                    {!t.error && <div className="muted small">{where}</div>}
                    {/* Wherever Kea's shared Claude would write it: the choice to use only your own. */}
                    {(t.via === 'shared' || t.via === 'none') && <OwnClaudeSwitch className="small" />}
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
          {latest && !run && (
            <button className="icon-btn" onClick={again} title="Explain it a different way: a fresh lesson from another angle (T)" aria-label="Explain it a different way">
              <RotateCcw size={15} />
            </button>
          )}
          {latest && !run && (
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
            <button className="btn sm ghost" onClick={skip} title="Skip to Try one (S)">
              Skip to Try one <kbd>S</kbd>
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
