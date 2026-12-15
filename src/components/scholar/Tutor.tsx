// "Teach me this" (Kea 0.172): the tutor panel beside the question or the chapter. One lesson per concept
// (electron/scholar/lesson.cjs), walked one step at a time (src/lib/tutorSteps.ts):
//   each idea of Core with its check (answer it, or "Show me", before the next idea opens; a miss gets a second
//   explanation and one more check), then What it's for, a worked exam question, Your turn with its last step left to
//   do, the student's own questions when they have any, and Go deeper, folded, never quizzed.
// Two misses on the same check (the first, then the one after "Another way to see it"): the answer shows, a line says
// so, and the lesson goes on to the next idea: there is no third try. A made class marks the concept Learning then
// (onMissedTwice, MadeClass.tsx).
// Nothing here counts towards what's learned: the checks are practice inside the lesson. The lesson is saved with the
// class, so it opens again at once and without internet; a new one needs internet ("Lessons need internet").
// A new lesson opens on idea 1 while the rest is still being written (Kea 0.176, electron/scholar/lessonParts.cjs):
// each part arrives checked, a step that isn't there yet says "Writing the next part…" only if the student gets to it
// first, and a part once shown is never changed.
// "Your note" (Kea 0.175, notes/NoteStep.tsx): one optional step before the end, offered once per idea (and whenever
// the idea has a note already); "Write a note on this idea" at the end opens it any other time. Never a gate.
// A calm look: the panel's own glass, small cards, chips for the steps, one main button.
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, ChevronDown, ChevronRight, RotateCcw, X } from 'lucide-react';
import { api } from '../../lib/api';
import { uid } from '../../lib/util';
import { clampStep, ideaState, missedTwice, reach, stepLabel, stepPart, stepsOf, verdict, type TutorAnswer, type TutorAnswers, type TutorCheck, type TutorLesson } from '../../lib/tutorSteps';
import { LessonEnvContext } from './lesson/env';
import { LessonText } from './lesson/LessonText';
import { Drawings, Figure } from './lesson/Figure';
import { DESKTOP_LESSON_ENV } from './Teach';
import { NoteStep } from './notes/NoteStep';
import type { NoteInfo, NoteTarget } from '../../lib/studyNotes';
import type { Chunked } from '../../lib/chunkSteps';
import { ChunkLesson } from './ChunkLesson';
import '../../styles/tutor.css';

/** What "Teach me this" was pressed on: a concept of a chapter, or a question (Kea finds its concept). */
export interface TutorTarget {
  code: string;
  chapter: string;
  courseId?: string;
  conceptId?: string;
  /** A made class's concept, by its id in the class outline. */
  outlineId?: string;
  k?: string;
  question?: unknown;
  /** The question isn't answered yet: nothing that would give it away is shown. */
  hide?: boolean;
  answer?: unknown;
  right?: boolean | null;
  dunno?: boolean;
  /** Only a lesson already saved (no AI here): nothing is written. */
  saved?: boolean;
  /** The words at the top while the lesson opens (the concept's name, when it is known already). */
  name?: string;
}
export interface TutorResult {
  concept?: { id: string; name: string; chapter: string; code: string };
  lesson?: TutorLesson;
  /** Kea 0.177: the lesson is small chunks (ChunkLesson.tsx) instead of one whole `lesson`. */
  chunked?: Chunked;
  drawings?: Record<string, { caption: string; src: string }>;
  yours?: { id: string; label: string; text: string }[];
  held?: string[];
  note?: string;
  error?: string;
  offline?: boolean;
  fallback?: boolean;
  /** The lesson is still being written: `lesson` holds the parts that are there, with empty stand-ins for the rest. */
  writing?: boolean;
  /** The parts not there yet: 'idea:<n>', 'whatsFor', 'worked', 'turn', 'deeper'. */
  pending?: string[];
  /** Further ideas may still come. */
  more?: boolean;
  /** The rest couldn't be written (said on the steps that are missing). */
  failed?: string;
}

const STAGE: Record<string, string> = {
  map: 'Finding this idea in your chapter…',
  writing: 'Writing the lesson. The first idea opens as soon as it’s written, and the rest follows while you read. It’s kept, so next time it opens at once.',
  checking: 'Checking the lesson…',
  fixing: 'Improving one part of the lesson…',
  yours: 'Looking at your own questions…',
};
const NOT_NOW = 'Kea couldn’t open this lesson just now. Close it and choose Teach me this again in a moment.';
const NO_REST = 'Kea couldn’t write the rest of this lesson.';
const targetKey = (t: TutorTarget) => [t.code, t.chapter, t.conceptId || '', t.outlineId || '', t.k || '', t.hide ? 'h' : ''].join('|');

/** One check: four choices (or a number to type), its feedback once answered, and "Show me". */
export function CheckCard({ id, check, answer, onAnswer, final }: { id: string; check: TutorCheck; answer?: TutorAnswer; onAnswer(a: TutorAnswer): void; /** The answer shows after a miss (the last check of its step). */ final: boolean }) {
  const v = verdict(check, answer);
  const [typed, setTyped] = useState('');
  const done = v != null;
  const reveal = v === 'right' || v === 'shown' || (v === 'missed' && final);
  return (
    <div className="tut-check" data-check={id} data-verdict={v || ''}>
      <div className="tut-check-q">
        <LessonText text={check.q} />
      </div>
      {check.type === 'num' ? (
        <form
          className="tut-num"
          onSubmit={(e) => {
            e.preventDefault();
            if (typed.trim() && !done) onAnswer({ typed });
          }}
        >
          <input className="input" inputMode="decimal" value={done ? (answer?.typed ?? '') : typed} disabled={done} placeholder="Your answer" aria-label="Your answer" onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
          {check.unit && <span className="muted">{check.unit}</span>}
          {!done && (
            <button className="btn sm" type="submit" disabled={!typed.trim()}>
              Check
            </button>
          )}
        </form>
      ) : (
        <div className="tc-choices">
          {check.choices.map((ch, j) => {
            const right = reveal && j === check.answer;
            const wrong = v === 'missed' && j === answer?.picked;
            return (
              <button key={j} disabled={done} className={`tc-choice ${right ? 'right' : ''} ${wrong ? 'wrong' : ''}`} onClick={() => onAnswer({ picked: j })}>
                <span className="tc-letter">{String.fromCharCode(65 + j)}</span>
                <LessonText text={ch} />
                {right && <Check size={14} />}
                {wrong && <X size={14} />}
              </button>
            );
          })}
        </div>
      )}
      {!done && (
        <button className="link-btn tut-show" onClick={() => onAnswer({ shown: true })} title="Show the answer and why, then go on">
          Show me
        </button>
      )}
      {done && (
        <div className={`tut-feedback ${v === 'right' ? 'right' : ''}`} role="status">
          {check.type === 'num' ? (
            <LessonText text={v === 'right' ? check.right || 'That’s it.' : `${check.miss || ''}${reveal ? ` The answer is ${check.value}${check.unit ? ` ${check.unit}` : ''}.` : ''}`} />
          ) : (
            <>
              {v === 'missed' && answer?.picked != null && <LessonText text={check.feedback[answer.picked] || ''} />}
              {reveal && <LessonText text={check.feedback[check.answer] || ''} />}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** A question quoted the way the test shows it: each line on its own (lettered choices stay on their lines). */
export function Quoted({ text }: { text: string }) {
  return (
    <blockquote className="tut-quote">
      {String(text || '')
        .split(/\n+/)
        .map((l) => l.replace(/^\s*>\s?/, ''))
        .filter((l) => l.trim())
        .map((l, i) => (
          <LessonText key={i} text={l} />
        ))}
    </blockquote>
  );
}
const HeldLine = () => <p className="muted small tut-held">Kept back until you’ve answered your question: it works a case close to it.</p>;

export function Tutor({ target, onClose, closeLabel, onFallback, onMissedTwice, onFinished }: { target: TutorTarget; onClose(): void; closeLabel?: string; /** This isn't something Kea can teach as a concept (no chapter or map): the older lesson takes over. */ onFallback?(): void; /** Both checks of an idea were missed (once per idea). */ onMissedTwice?(idea: number): void; /** The lesson's last button was pressed (before onClose). */ onFinished?(): void }) {
  const [res, setRes] = useState<TutorResult | null>(null);
  const [stage, setStage] = useState('');
  const [answers, setAnswers] = useState<TutorAnswers>({});
  const [at, setAt] = useState(0);
  const [tries, setTries] = useState(0);
  const [deeper, setDeeper] = useState<number | null>(null);
  // The idea's note (null: not known yet, or this lesson has no idea to file a note under).
  const [noteInfo, setNoteInfo] = useState<NoteInfo | null>(null);
  const [noteAsked, setNoteAsked] = useState(false);
  const [noteSaved, setNoteSaved] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const key = targetKey(target);
  useEffect(() => {
    let live = true;
    const id = uid();
    setRes(null);
    setStage('');
    setAnswers({});
    setAt(0);
    setDeeper(null);
    setNoteInfo(null);
    setNoteAsked(false);
    setNoteSaved(false);
    const off = api.scholar.onLesson?.((m) => {
      if (!live || m.id !== id) return;
      // (A part of a lesson being written. Never over the finished lesson, should one arrive late.)
      if (m.part?.lesson) setRes((cur) => (cur && !cur.writing ? cur : m.part!));
      else if (m.stage) setStage(m.stage);
    });
    const { name: _name, ...req } = target;
    (api.scholar.lessonOpen ? api.scholar.lessonOpen(id, req) : Promise.resolve({ fallback: true } as TutorResult))
      .then((r) => {
        if (!live) return;
        if (r?.fallback && onFallback) return onFallback();
        // (The rest couldn't be written while the student was already reading: what they have stays, and the steps
        // that are missing say so.)
        if (!r?.lesson) return setRes((cur) => (cur?.lesson && cur.writing ? { ...cur, writing: false, more: false, failed: r?.error || NO_REST } : r || { error: NOT_NOW }));
        setRes(r);
      })
      .catch((e) => live && setRes((cur) => (cur?.lesson && cur.writing ? { ...cur, writing: false, more: false, failed: NO_REST } : { error: String(e?.message || e) })));
    return () => {
      live = false;
      off?.();
    };
  }, [key, tries]);

  const lesson = res?.lesson || null;
  const held = res?.held || [];
  const pending = res?.pending || [];
  const noteTarget: NoteTarget | null = lesson && res?.concept?.id ? { code: res.concept.code, chapter: res.concept.chapter, conceptId: res.concept.id } : null;
  const noteKey = noteTarget ? `${noteTarget.code}|${noteTarget.chapter}|${noteTarget.conceptId}` : '';
  useEffect(() => {
    if (!noteTarget || !api.scholar.noteGet) return;
    let live = true;
    api.scholar.noteGet(noteTarget).then((r) => live && setNoteInfo(r?.ok ? r : null), () => {});
    return () => {
      live = false;
    };
  }, [noteKey]);
  // (Fixed once the lesson is open: the step doesn't come or go while the student is in it.)
  const noteStep = !!noteInfo && (noteAsked || !!noteInfo.offer);
  const steps = useMemo(() => (lesson ? stepsOf(lesson, { yours: res?.yours?.length || 0, note: noteStep }) : []), [lesson, res?.yours?.length, noteStep]);
  const open = lesson ? reach(lesson, steps, answers, held, pending) : 0;
  const go = (to: number) => {
    if (!lesson) return;
    setAt(clampStep(lesson, steps, answers, held, to, pending));
    body.current?.scrollTo({ top: 0 });
  };
  const answer = (id: string, a: TutorAnswer) => setAnswers((x) => (x[id] ? x : { ...x, [id]: a }));
  // Two misses on the same check: told once per idea.
  const told = useRef(new Set<string>());
  useEffect(() => {
    if (!lesson) return;
    lesson.ideas.forEach((idea, i) => {
      const id = `${key}|${i}`;
      if (!told.current.has(id) && missedTwice(idea, i, answers)) told.current.add(id), onMissedTwice?.(i);
    });
  }, [answers, lesson]);
  const step = steps[at];
  // The step's part is still being written (the student got here first), or couldn't be.
  const waiting = !!step && pending.includes(stepPart(step));
  // (Past the last idea written so far while more are coming: what is being waited for is the next idea, the "…" chip.)
  const nextIdea = waiting && !!res?.more && step?.kind === 'for';
  const writingCard = (
    <section className="tut-card tut-writing" role="status">
      {res?.failed ? (
        <>
          <p className="muted">{res.failed}</p>
          <button className="btn sm" onClick={() => setTries((n) => n + 1)}>
            <RotateCcw size={13} /> Try again
          </button>
        </>
      ) : (
        <p className="muted">
          <span className="dot-pulse" /> Writing the next part…
        </p>
      )}
    </section>
  );
  // "Your note" was shown: it isn't offered by itself for this idea again.
  useEffect(() => {
    if (step?.kind === 'note' && noteTarget && noteInfo && !noteInfo.note) void api.scholar.noteOffered?.(noteTarget);
  }, [step?.kind, noteKey]);
  // "Write a note on this idea", from the end: the step joins the lesson and opens.
  const writeNote = () => {
    if (!lesson) return;
    setNoteAsked(true);
    setAt(stepsOf(lesson, { yours: res?.yours?.length || 0, note: true }).findIndex((s) => s.kind === 'note'));
    body.current?.scrollTo({ top: 0 });
  };
  const title = lesson?.title || res?.concept?.name || target.name || 'Teach me this';
  // A lesson in small chunks (Kea 0.177) has its own walk: one point, its practice, then the next.
  if (res?.chunked && res.concept)
    return (
      <LessonEnvContext.Provider value={DESKTOP_LESSON_ENV}>
        <ChunkLesson key={`${key}|${tries}`} target={target} res={res} onClose={onClose} closeLabel={closeLabel} onFinished={onFinished} />
      </LessonEnvContext.Provider>
    );

  return (
    <LessonEnvContext.Provider value={DESKTOP_LESSON_ENV}>
      <div className="tut" aria-label="Teach me this">
        <div className="tut-head">
          <b className="tut-title">{title}</b>
          <span className="grow" />
          <button className="icon-btn sm" onClick={onClose} title="Close the lesson">
            <X size={15} />
          </button>
        </div>
        {!res ? (
          <div className="tut-wait">
            <span className="dot-pulse" /> {STAGE[stage] || 'Opening the lesson…'}
          </div>
        ) : !lesson ? (
          <div className="tut-wait tut-none">
            <p className="muted">{res.error || 'Kea couldn’t open this lesson just now. Close it and choose Teach me this again in a moment.'}</p>
            {res.offline ? (
              <p className="muted small">The rest of studying works as usual.</p>
            ) : (
              <button className="btn sm" onClick={() => setTries((n) => n + 1)}>
                <RotateCcw size={13} /> Try again
              </button>
            )}
          </div>
        ) : (
          <>
            <nav className="tut-steps" aria-label="The lesson’s steps">
              {steps.map((s, i) => (
                <Fragment key={i}>
                <button className={`tut-chip ${i === at && !nextIdea ? 'on' : ''} ${i < open ? 'done' : ''}`} disabled={i > open} aria-current={i === at && !nextIdea ? 'step' : undefined} onClick={() => go(i)} title={i > open ? 'Opens after the check before it' : s.kind === 'idea' ? lesson.ideas[s.i].heading : stepLabel(s)}>
                  {i < open && s.kind === 'idea' ? <Check size={11} /> : null}
                  {stepLabel(s)}
                </button>
                {res.more && s.kind === 'idea' && s.i === lesson.ideas.length - 1 && (
                  <span className={`tut-chip tut-chip-more ${nextIdea ? 'on' : ''}`} title="More ideas are being written">
                    …
                  </span>
                )}
                </Fragment>
              ))}
            </nav>
            <div className="tut-body" ref={body} data-step={step?.kind} data-at={at}>
              {res.note && <p className="muted small">{res.note}</p>}
              {waiting && writingCard}
              {!waiting &&
                step?.kind === 'idea' &&
                (() => {
                  const idea = lesson.ideas[step.i];
                  const st = ideaState(idea, step.i, answers, held);
                  const drawing = res.drawings?.[String(step.i)];
                  return (
                    <section className="tut-card" key={at}>
                      {step.i === 0 && <LessonText className="tut-intro" text={lesson.intro} />}
                      <div className="tut-kicker muted small">
                        Idea {step.i + 1}
                        {res.more ? '' : ` of ${lesson.ideas.length}`}
                      </div>
                      <h3>{idea.heading}</h3>
                      <LessonText className="tc-text" text={idea.reading} />
                      {idea.figure?.search?.trim() && <Figure req={{ search: idea.figure.search, caption: idea.figure.caption || '', parts: idea.figure.parts || [] }} />}
                      {drawing && <Drawings list={[drawing]} />}
                      {st.first !== 'held' && <CheckCard id={`c${step.i + 1}`} check={idea.check} answer={answers[`c${step.i + 1}`]} onAnswer={(a) => answer(`c${step.i + 1}`, a)} final={false} />}
                      {st.again && (
                        <div className="tut-again">
                          <div className="tut-kicker muted small">Another way to see it</div>
                          <LessonText className="tc-text" text={idea.again} />
                        </div>
                      )}
                      {(st.again || st.first === 'held') && st.retry !== 'held' && <CheckCard id={`c${step.i + 1}r`} check={idea.retry} answer={answers[`c${step.i + 1}r`]} onAnswer={(a) => answer(`c${step.i + 1}r`, a)} final />}
                      {missedTwice(idea, step.i, answers) && (
                        <p className="tut-twice" role="status">
                          That’s two misses, so the answer is shown above. Read why, then go on{step.i < lesson.ideas.length - 1 ? ' to the next idea' : ''}: this idea stays in Learning and comes back in practice.
                        </p>
                      )}
                      {st.first === 'held' && st.retry === 'held' && <HeldLine />}
                    </section>
                  );
                })()}
              {!waiting && step?.kind === 'for' && (
                <section className="tut-card">
                  <h3>What it’s for</h3>
                  <LessonText className="tc-text" text={lesson.whatsFor} />
                </section>
              )}
              {!waiting && step?.kind === 'worked' && (
                <section className="tut-card">
                  <div className="tut-kicker muted small">Exam practice</div>
                  <h3>Worked example</h3>
                  {held.includes('worked') ? (
                    <HeldLine />
                  ) : (
                    <>
                      <Quoted text={lesson.exam.worked.question} />
                      <LessonText className="tc-text" text={lesson.exam.worked.solution} />
                    </>
                  )}
                </section>
              )}
              {!waiting && step?.kind === 'turn' && (
                <section className="tut-card">
                  <div className="tut-kicker muted small">Exam practice</div>
                  <h3>Your turn</h3>
                  {held.includes('turn') ? (
                    <HeldLine />
                  ) : (
                    <>
                      <Quoted text={lesson.exam.turn.question} />
                      <LessonText className="tc-text" text={lesson.exam.turn.start} />
                      <CheckCard id="turn" check={lesson.exam.turn.check} answer={answers.turn} onAnswer={(a) => answer('turn', a)} final />
                    </>
                  )}
                </section>
              )}
              {step?.kind === 'yours' && (
                <section className="tut-card">
                  <h3>Your questions</h3>
                  <p className="muted small">Practice questions on this idea that you missed or saved, and how the lesson settles each.</p>
                  {(res.yours || []).map((y) => (
                    <div key={y.id} className="tut-yours">
                      <b>{y.label}</b>
                      <LessonText className="tc-text" text={y.text} />
                    </div>
                  ))}
                </section>
              )}
              {step?.kind === 'note' && noteTarget && noteInfo && (
                <NoteStep
                  key={noteKey}
                  target={noteTarget}
                  info={noteInfo}
                  peekText={lesson.ideas.map((idea) => ({ heading: idea.heading, text: idea.reading }))}
                  onSaved={(note) => {
                    setNoteSaved(true);
                    setNoteInfo({ ...noteInfo, note });
                  }}
                />
              )}
              {step?.kind === 'end' && (
                <section className="tut-card">
                  <h3>That’s the lesson</h3>
                  <p className="muted">{target.k ? 'Go back to your question and try it.' : 'It’s saved with this chapter, so it opens again at once.'}</p>
                  {noteInfo && !noteStep && (
                    <button className="link-btn tut-note-link" onClick={writeNote}>
                      Write a note on this idea
                    </button>
                  )}
                  {pending.includes('deeper') && (
                    <p className="muted small" role="status">
                      {res.failed || (
                        <>
                          <span className="dot-pulse" /> Writing the extra reading…
                        </>
                      )}
                    </p>
                  )}
                  {lesson.deeper.length > 0 && (
                    <div className="tut-deeper">
                      <div className="tut-kicker muted small">Go deeper · extra reading, never quizzed</div>
                      {lesson.deeper.map((d, i) => (
                        <div key={i} className="tut-fold">
                          <button className="tut-fold-head" aria-expanded={deeper === i} onClick={() => setDeeper(deeper === i ? null : i)}>
                            {deeper === i ? <ChevronDown size={14} /> : <ChevronRight size={14} />} {d.heading}
                          </button>
                          {deeper === i && <LessonText className="tc-text" text={d.text} />}
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}
            </div>
            <div className="tut-foot">
              {at > 0 && (
                <button className="btn sm ghost" onClick={() => go(at - 1)}>
                  <ArrowLeft size={13} /> Back
                </button>
              )}
              <span className="grow" />
              {step?.kind === 'end' ? (
                <button
                  className="btn primary"
                  onClick={() => {
                    onFinished?.();
                    onClose();
                  }}
                >
                  {closeLabel || (target.k ? 'Back to the question' : 'Done')}
                </button>
              ) : (
                <button className="btn primary" disabled={at >= open} onClick={() => go(at + 1)} title={waiting ? 'This part is still being written' : at >= open ? 'Answer the check, or press Show me' : undefined}>
                  {step?.kind === 'idea' && (step.i < lesson.ideas.length - 1 || res.more) ? 'Next idea' : step?.kind === 'note' && !noteSaved && !noteInfo?.note ? 'Skip' : 'Continue'} <ArrowRight size={14} />
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </LessonEnvContext.Provider>
  );
}
