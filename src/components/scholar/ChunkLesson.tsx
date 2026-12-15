// "Teach me this" in small chunks (Kea 0.177; electron/scholar/chunks.cjs, src/lib/chunkSteps.ts).
// One must-know point at a time: a short reading that shows while it is being written, "Ask about this" under it, and
// practice questions labelled "Practice · doesn't count" that open the next part. A miss shows a hint and a second
// question; a second miss shows the answer and its why, and the lesson goes on. Nothing here is recorded as an answer.
// The next part is written while this one is read. Exam-style practice and Go deeper are written only when their
// button is pressed. "Your note" stays the optional last step.
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, ChevronDown, ChevronRight, RotateCcw, X } from 'lucide-react';
import { api } from '../../lib/api';
import { uid } from '../../lib/util';
import { answerKey, answerText, chunkReach, chunkSteps, chunkVerdict, practiceState, type Chunk, type ChunkAnswer, type ChunkAnswers, type ChunkAsk, type ChunkCheck, type ChunkExam, type ChunkTarget } from '../../lib/chunkSteps';
import type { TutorAnswer } from '../../lib/tutorSteps';
import { LessonText } from './lesson/LessonText';
import { NoteStep } from './notes/NoteStep';
import type { NoteInfo, NoteTarget } from '../../lib/studyNotes';
import { CheckCard, Quoted, type TutorResult, type TutorTarget } from './Tutor';

/** One practice question: four choices or a short typed answer, "Show me", and its answer and why once it may show. */
function PracticeCard({ id, check, answer, tried, reveal, onAnswer }: { id: string; check: ChunkCheck; answer?: ChunkAnswer; /** A second try at the same question: what was answered the first time. */ tried?: ChunkAnswer; /** The answer and its why show. */ reveal: boolean; onAnswer(a: ChunkAnswer): void }) {
  const v = chunkVerdict(check, answer);
  const [typed, setTyped] = useState('');
  const done = v != null;
  return (
    <div className="tut-check" data-check={id} data-verdict={v || ''}>
      <div className="tut-check-q">
        <LessonText text={check.q} />
      </div>
      {check.type === 'blank' ? (
        <form
          className="tut-num"
          onSubmit={(e) => {
            e.preventDefault();
            if (typed.trim() && !done) onAnswer({ typed });
          }}
        >
          <input className="input" value={done ? (answer?.typed ?? '') : typed} disabled={done} placeholder="Your answer" aria-label="Your answer" onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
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
            const wrong = (v === 'missed' && j === answer?.picked) || j === tried?.picked;
            return (
              <button key={j} disabled={done || j === tried?.picked} className={`tc-choice ${right ? 'right' : ''} ${wrong ? 'wrong' : ''}`} onClick={() => onAnswer({ picked: j })}>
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
      {done && reveal && (
        <div className={`tut-feedback ${v === 'right' ? 'right' : ''}`} role="status">
          {v !== 'right' && <LessonText text={`The answer: ${answerText(check)}`} />}
          <LessonText text={check.why} />
        </div>
      )}
    </div>
  );
}

export function ChunkLesson({ target, res, onClose, closeLabel, onFinished }: { target: TutorTarget; res: TutorResult; onClose(): void; closeLabel?: string; onFinished?(): void }) {
  const first = res.chunked!;
  const concept = res.concept!;
  const id = useMemo(() => uid(), []);
  const ct: ChunkTarget = useMemo(() => ({ code: concept.code, chapter: concept.chapter, conceptId: concept.id, ...(target.hide && target.question ? { hide: true, question: target.question } : {}) }), [concept.code, concept.chapter, concept.id]);
  const [chunks, setChunks] = useState<(Chunk | null)[]>(first.chunks);
  // A chunk being written: its reading so far.
  const [live, setLive] = useState<Record<number, { text: string; done: boolean }>>({});
  const [errs, setErrs] = useState<Record<number, string>>({});
  const [skipped, setSkipped] = useState<number[]>([]);
  const [held, setHeld] = useState<string[]>(first.held || []);
  const [answers, setAnswers] = useState<ChunkAnswers>({});
  const [at, setAt] = useState(0);
  const [tries, setTries] = useState(0);
  const [asks, setAsks] = useState<Record<string, ChunkAsk[]>>(first.asks || {});
  const [asking, setAsking] = useState<{ n: number; q: string; text: string } | null>(null);
  const [askText, setAskText] = useState('');
  const [askErr, setAskErr] = useState('');
  const [exam, setExam] = useState<ChunkExam | null>(first.exam);
  const [deeper, setDeeper] = useState<{ heading: string; text: string }[] | null>(first.deeper);
  const [extra, setExtra] = useState<{ kind: 'exam' | 'deeper' | ''; error: string }>({ kind: '', error: '' });
  const [fold, setFold] = useState<number | null>(null);
  const [turn, setTurn] = useState<TutorAnswer | undefined>(undefined);
  const [noteInfo, setNoteInfo] = useState<NoteInfo | null>(null);
  const [noteAsked, setNoteAsked] = useState(false);
  const [noteSaved, setNoteSaved] = useState(false);
  const body = useRef<HTMLDivElement>(null);

  useEffect(() => {
    return api.scholar.onLesson?.((m) => {
      if (m.id !== id) return;
      if (m.ask) setAsking((cur) => (cur && cur.n === m.ask!.n ? { ...cur, text: m.ask!.text } : cur));
      const ev = m.chunk;
      if (!ev) return;
      if (ev.chunk) setChunks((list) => list.map((c, i) => (i === ev.n ? ev.chunk! : c)));
      else if (ev.reading != null) setLive((x) => ({ ...x, [ev.n]: { text: ev.reading!, done: !!ev.done } }));
    });
  }, [id]);

  const noteTarget: NoteTarget = useMemo(() => ({ code: concept.code, chapter: concept.chapter, conceptId: concept.id }), [concept.code, concept.chapter, concept.id]);
  useEffect(() => {
    if (!api.scholar.noteGet) return;
    let on = true;
    api.scholar.noteGet(noteTarget).then((r) => on && setNoteInfo(r?.ok ? r : null), () => {});
    return () => {
      on = false;
    };
  }, [noteTarget]);
  const noteStep = !!noteInfo && (noteAsked || !!noteInfo.offer);
  const steps = useMemo(() => chunkSteps(first.total, { note: noteStep }), [first.total, noteStep]);
  const open = chunkReach(steps, chunks, answers, held, skipped);
  const step = steps[Math.min(at, steps.length - 1)];
  const n = step.kind === 'chunk' ? step.n : -1;

  // The student is on chunk n: it is written now when it isn't there, and the one after it behind it.
  useEffect(() => {
    if (n < 0 || !api.scholar.chunkAt) return;
    let on = true;
    setErrs((x) => ({ ...x, [n]: '' }));
    api.scholar
      .chunkAt(id, ct, n)
      .then((r) => {
        if (!on) return;
        if (r?.chunk) {
          setChunks((list) => list.map((c, i) => (i === n ? r.chunk! : c)));
          if (r.held?.length) setHeld((h) => [...new Set([...h, ...r.held!])]);
        } else setErrs((x) => ({ ...x, [n]: r?.error || 'Kea couldn’t write this part. Try again.' }));
      })
      .catch((e) => on && setErrs((x) => ({ ...x, [n]: String(e?.message || e) })));
    return () => {
      on = false;
    };
  }, [n, tries, ct]);
  useEffect(() => {
    if (step.kind === 'note' && noteInfo && !noteInfo.note) void api.scholar.noteOffered?.(noteTarget);
  }, [step.kind]);

  const go = (to: number) => {
    setAt(Math.max(0, Math.min(to, open)));
    body.current?.scrollTo({ top: 0 });
  };
  const answer = (key: string, a: ChunkAnswer) => setAnswers((x) => (x[key] ? x : { ...x, [key]: a }));
  const chunk = n >= 0 ? chunks[n] : null;
  const st = chunk ? practiceState(chunk, answers, held) : null;
  const ask = (e: React.FormEvent) => {
    e.preventDefault();
    const q = askText.trim();
    if (!q || asking || !chunk || !api.scholar.chunkAsk) return;
    setAskText('');
    setAskErr('');
    setAsking({ n, q, text: '' });
    api.scholar
      .chunkAsk(id, ct, n, q, st?.current ?? null)
      .then((r) => {
        if (r?.answer) setAsks((x) => ({ ...x, [n]: [...(x[n] || []), { q, a: r.answer!, ...(r.withheld ? { withheld: true } : {}) }] }));
        else setAskErr(r?.error || 'Kea couldn’t answer just now. Try again.');
      })
      .catch((err) => setAskErr(String(err?.message || err)))
      .finally(() => setAsking(null));
  };
  const writeExtra = (kind: 'exam' | 'deeper') => {
    if (extra.kind || !api.scholar.chunkExtra) return;
    setExtra({ kind, error: '' });
    api.scholar
      .chunkExtra(ct, kind)
      .then((r) => {
        if (r?.exam) setExam(r.exam);
        else if (r?.deeper) setDeeper(r.deeper);
        setExtra({ kind: '', error: r?.exam || r?.deeper ? '' : r?.error || 'Kea couldn’t write this just now. Try again.' });
      })
      .catch((err) => setExtra({ kind: '', error: String(err?.message || err) }));
  };
  const writeNote = () => {
    setNoteAsked(true);
    setAt(first.total);
    body.current?.scrollTo({ top: 0 });
  };
  const thread = n >= 0 ? asks[n] || [] : [];

  return (
    <div className="tut" aria-label="Teach me this">
      <div className="tut-head">
        <b className="tut-title">{concept.name || target.name || 'Teach me this'}</b>
        <span className="grow" />
        <button className="icon-btn sm" onClick={onClose} title="Close the lesson">
          <X size={15} />
        </button>
      </div>
      <nav className="tut-steps" aria-label="The lesson’s parts">
        {steps.map((s, i) => (
          <button key={i} className={`tut-chip ${i === at ? 'on' : ''} ${i < open ? 'done' : ''}`} disabled={i > open} aria-current={i === at ? 'step' : undefined} onClick={() => go(i)} title={i > open ? 'Opens after the practice question before it' : s.kind === 'chunk' ? chunks[s.n]?.title || `Part ${s.n + 1}` : s.kind === 'note' ? 'Your note' : 'More practice and reading'}>
            {i < open && s.kind === 'chunk' ? <Check size={11} /> : null}
            {s.kind === 'chunk' ? s.n + 1 : s.kind === 'note' ? 'Your note' : 'More'}
          </button>
        ))}
      </nav>
      <div className="tut-body" ref={body} data-step={step.kind} data-at={at}>
        {step.kind === 'chunk' && (
          <section className="tut-card tut-chunk" key={n} data-chunk={n}>
            <div className="tut-kicker muted small">
              Part {n + 1} of {first.total}
            </div>
            {chunk ? (
              <>
                <h3>{chunk.title}</h3>
                <LessonText className="tc-text" text={chunk.reading} />
              </>
            ) : live[n]?.text ? (
              <LessonText className="tc-text tut-live" text={live[n].text} />
            ) : errs[n] ? null : (
              <p className="tut-live-wait" role="status" aria-label="Writing this part">
                <span className="dot-pulse" />
              </p>
            )}
            {!chunk && errs[n] && (
              <div className="tut-writing" role="status">
                <p className="muted">{errs[n]}</p>
                <button className="btn sm" onClick={() => setTries((x) => x + 1)}>
                  <RotateCcw size={13} /> Try again
                </button>{' '}
                {!skipped.includes(n) && (
                  <button className="link-btn" onClick={() => setSkipped((x) => [...x, n])}>
                    Go on without it
                  </button>
                )}
              </div>
            )}
            {!chunk && !errs[n] && live[n]?.done && (
              <p className="muted small tut-practice-wait" role="status">
                <span className="dot-pulse" /> Writing your practice question…
              </p>
            )}
            {chunk && st && st.shown.length > 0 && (
              <div className="tut-practice">
                <div className="tut-kicker muted small tut-practice-label">Practice · doesn’t count{chunk.both ? ' · two questions' : ''}</div>
                {st.shown.map((i) => {
                  // (A second try at the same question, when both must be answered: its first answer stays crossed out.)
                  const again = st.retry.includes(i);
                  const key = answerKey(n, i, again);
                  return (
                    <Fragment key={i}>
                      <PracticeCard key={key} id={key} check={chunk.checks[i]} answer={answers[key]} tried={again ? answers[answerKey(n, i)] : undefined} reveal={st.reveal.includes(i)} onAnswer={(a) => answer(key, a)} />
                      {st.hints.includes(i) && (
                        <div className="tut-hint" role="status">
                          <span className="tut-kicker muted small">Hint</span>
                          <LessonText text={chunk.checks[i].hint || 'Read the part above once more, then try again.'} />
                        </div>
                      )}
                    </Fragment>
                  );
                })}
                {st.twice && (
                  <p className="tut-twice" role="status">
                    That’s two misses, so the answer is shown above. Read why, then go on{n < first.total - 1 ? ' to the next part' : ''}. Practice here doesn’t count.
                  </p>
                )}
              </div>
            )}
            {chunk && (
              <div className="tut-ask">
                {thread.map((x, i) => (
                  <div key={i} className="tut-ask-item">
                    <b>{x.q}</b>
                    <LessonText className="tc-text" text={x.a} />
                  </div>
                ))}
                {asking && asking.n === n && (
                  <div className="tut-ask-item" role="status">
                    <b>{asking.q}</b>
                    {asking.text ? <LessonText className="tc-text" text={asking.text} /> : <span className="dot-pulse" />}
                  </div>
                )}
                {askErr && <p className="muted small">{askErr}</p>}
                <form className="tut-ask-form" onSubmit={ask}>
                  <input className="input" value={askText} maxLength={600} placeholder="Ask about this" aria-label="Ask about this" disabled={!!asking} onChange={(e) => setAskText(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
                  <button className="btn sm" type="submit" disabled={!askText.trim() || !!asking}>
                    Ask
                  </button>
                </form>
              </div>
            )}
          </section>
        )}
        {step.kind === 'note' && noteInfo && (
          <NoteStep
            target={noteTarget}
            info={noteInfo}
            peekText={chunks.filter(Boolean).map((c) => ({ heading: c!.title, text: c!.reading }))}
            onSaved={(note) => {
              setNoteSaved(true);
              setNoteInfo({ ...noteInfo, note });
            }}
          />
        )}
        {step.kind === 'end' && (
          <section className="tut-card">
            <h3>That’s this idea</h3>
            <p className="muted">{target.k ? 'Go back to your question and try it.' : 'It’s saved with this chapter, so it opens again at once.'}</p>
            <div className="tut-extras">
              {!exam && (
                <button className="btn sm" disabled={!!extra.kind} onClick={() => writeExtra('exam')}>
                  {extra.kind === 'exam' ? <span className="dot-pulse" /> : null} Exam-style practice
                </button>
              )}
              {!deeper && (
                <button className="btn sm" disabled={!!extra.kind} onClick={() => writeExtra('deeper')}>
                  {extra.kind === 'deeper' ? <span className="dot-pulse" /> : null} Go deeper
                </button>
              )}
              {noteInfo && !noteStep && (
                <button className="link-btn tut-note-link" onClick={writeNote}>
                  Write a note on this idea
                </button>
              )}
            </div>
            {extra.error && <p className="muted small">{extra.error}</p>}
            {exam && (
              <div className="tut-extra" data-extra="exam">
                <div className="tut-kicker muted small">Exam-style practice · worked example</div>
                <Quoted text={exam.worked.question} />
                <LessonText className="tc-text" text={exam.worked.solution} />
                <div className="tut-kicker muted small">Your turn</div>
                <Quoted text={exam.turn.question} />
                <LessonText className="tc-text" text={exam.turn.start} />
                <CheckCard id="turn" check={exam.turn.check} answer={turn} onAnswer={(a) => setTurn((x) => x || a)} final />
              </div>
            )}
            {deeper && deeper.length > 0 && (
              <div className="tut-deeper" data-extra="deeper">
                <div className="tut-kicker muted small">Go deeper · extra reading, never quizzed</div>
                {deeper.map((d, i) => (
                  <div key={i} className="tut-fold">
                    <button className="tut-fold-head" aria-expanded={fold === i} onClick={() => setFold(fold === i ? null : i)}>
                      {fold === i ? <ChevronDown size={14} /> : <ChevronRight size={14} />} {d.heading}
                    </button>
                    {fold === i && <LessonText className="tc-text" text={d.text} />}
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
        {step.kind === 'end' ? (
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
          <button className="btn primary" disabled={at >= open} onClick={() => go(at + 1)} title={at >= open ? (chunk ? 'Answer the practice question, or press Show me' : 'This part is still being written') : undefined}>
            {step.kind === 'chunk' && n < first.total - 1 ? 'Next part' : step.kind === 'note' && !noteSaved && !noteInfo?.note ? 'Skip' : 'Continue'} <ArrowRight size={14} />
          </button>
        )}
      </div>
    </div>
  );
}
