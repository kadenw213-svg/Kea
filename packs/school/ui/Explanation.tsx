// What a student sees after checking an answer: right or wrong, why each choice is right or wrong, and the worked
// solution as a walkthrough (what the question asks, the formula with every symbol explained, each step, the answer
// boxed). Older questions with plain-text steps show them as a numbered list. Everything here is written with the
// question, so it shows at once.
import { useEffect, useState } from 'react';
import { Check, ChevronDown, ChevronRight, HelpCircle, X } from 'lucide-react';
import { StudyQuestion, StudyStep } from '../../../src/core/packs/api/app';
import { cachedSvg, texToSvg } from '../../../src/lib/tex';
import { firstSentence } from '../lib/studyQueue';
import { setting } from '../../../src/core/packs/api/settings';
import { useShortMark } from '../../../src/lib/shortMark';
import { MathText } from './MathText';

type Shown = { q: StudyQuestion; order: number[] };
type Answer = number | number[] | boolean | string | null;

/** LaTeX drawn as math (MathJax, offline); plain text with symbols until it's drawn, or if it can't be. */
export function Tex({ tex, display }: { tex: string; display?: boolean }) {
  const [svg, setSvg] = useState(() => cachedSvg(tex, !!display));
  useEffect(() => {
    let live = true;
    const hit = cachedSvg(tex, !!display);
    if (hit) setSvg(hit);
    else texToSvg(tex, !!display).then((s) => live && setSvg(s));
    return () => {
      live = false;
    };
  }, [tex, display]);
  if (!svg || !svg.startsWith('<svg')) return <span className={display ? 'ex-tex display plain' : 'ex-tex plain'}><MathText text={tex} /></span>;
  return <span className={display ? 'ex-tex display' : 'ex-tex'} dangerouslySetInnerHTML={{ __html: svg }} />;
}

/** A step as one line of plain text (for places that list steps compactly, and for Claude's briefs). */
export const stepText = (s: StudyStep) =>
  typeof s === 'string' ? s : [s.title, s.text, s.math, ...(s.terms || []).map((t) => `${t.sym}: ${t.means}${t.value ? ` = ${t.value}` : ''}`)].filter(Boolean).join(' — ');

/** A calculation or multi-step question: its walkthrough opens by itself, right or wrong. */
export const isWorked = (q: StudyQuestion) => q.type === 'num' || (q as any).level === 'apply' || (q as any).level === 'multistep' || !!q.final;

/** Has a walkthrough in the new form (headed steps, or what it asks / the boxed answer). */
const isWalkthrough = (q: StudyQuestion) => !!q.asks || !!q.final || (q.steps || []).some((s) => typeof s !== 'string');

const letter = (pos: number) => String.fromCharCode(65 + pos);

function answerLine(q: StudyQuestion, s: Shown) {
  if (q.type === 'mc') {
    const pos = s.order.indexOf(q.answer);
    return (
      <>
        {letter(pos)}. <MathText text={q.choices[q.answer]} />
      </>
    );
  }
  if (q.type === 'multi')
    return (
      <>
        {q.answer
          .map((orig) => s.order.indexOf(orig))
          .sort((a, b) => a - b)
          .map(letter)
          .join(', ')}
      </>
    );
  if (q.type === 'tf') return <>{q.answer ? 'True' : 'False'}</>;
  if (q.type === 'num')
    return (
      <>
        {q.answer}
        {q.unit ? ` ${q.unit}` : ''}
      </>
    );
  if (q.type === 'match') return <>shown beside each term</>;
  return <MathText text={q.answer} />;
}

/**
 * "In short", at the top of the lesson stage (Teach.tsx), at once and without any AI: why the student's own choice is
 * wrong ("Why not “…”:", the note stored with that choice), the explanation, then the reason for every other choice,
 * shown without a click: a miss gets at least what a right answer's Show why has (the teaching review, 2026-12-13).
 * For "I don't know", the explanation and every choice. (It moved here from under the question so the stream doesn't
 * explain the same thing twice.)
 */
export function InShort({ q, s, answer, dunno }: { q: StudyQuestion; s: Shown; answer: Answer; dunno: boolean }) {
  const [more, setMore] = useState(false);
  useEffect(() => setMore(false), [q.k]);
  // (The picked choices, as the question's own choice numbers: the stored notes follow those.)
  const picked = dunno ? [] : (q.type === 'mc' && typeof answer === 'number' ? [answer] : q.type === 'multi' && Array.isArray(answer) ? answer : []).map((pos) => s.order[pos]).filter((o) => typeof o === 'number');
  const right = (o: number) => (q.type === 'mc' ? q.answer === o : q.type === 'multi' ? (q.answer as number[]).includes(o) : false);
  const notes = q.type === 'mc' || q.type === 'multi' ? picked.filter((o) => !right(o)).map((o) => ({ o, note: q.wrong?.[o] || '' })).filter((x) => x.note) : [];
  const why = firstSentence(q.explain || '');
  const hasChoices = (q.type === 'mc' || q.type === 'multi') && !!q.wrong?.some(Boolean);
  if (!notes.length && !why.first && !hasChoices) return null;
  return (
    <section className="st-inshort">
      <div className="st-inshort-label">In short</div>
      {notes.map(({ o, note }) => (
        <div key={o} className="st-inshort-yours">
          <span className="ex-whynot">Why not “{'choices' in q ? q.choices[o] : ''}”:</span> <MathText text={note} />
        </div>
      ))}
      {why.first && (
        <div className="ex-text">
          <MathText text={more ? q.explain || '' : why.first} />
        </div>
      )}
      {why.rest && !more && (
        <button className="link-btn ex-more" onClick={() => setMore(true)}>
          The whole explanation
        </button>
      )}
      {hasChoices && <Choices q={q as Extract<StudyQuestion, { type: 'mc' | 'multi' }>} s={s} answer={dunno ? null : answer} skip={new Set(notes.map((n) => n.o))} />}
    </section>
  );
}

/**
 * `dunno`: the student said they didn't know: the answer and the whole walkthrough, without a verdict. `brief` (the
 * Study stream): any answer (right, wrong or "I don't know") shows the verdict and the first sentence of why, the rest
 * behind "Show explanation" (Claude's Teach is the fuller explanation there); expanded, it's everything, as always.
 * `lessonComing` (the stream, a miss or "I don't know" with a lesson on its way): only the verdict line, since the
 * lesson stage shows In short and the worked solution; Show explanation still opens it all here.
 */
export function Explanation({ q, s, answer, result, onSelf, dunno, brief, lessonComing }: { q: StudyQuestion; s: Shown; answer: Answer; result: boolean | null; onSelf(ok: boolean): void; dunno?: boolean; brief?: boolean; lessonComing?: boolean }) {
  // (A miss or "I don't know" shows it all at once: the reason for every choice and the worked solution, never less
  // than a right answer's Show why. Only a right answer is folded.)
  const short = !!brief && q.type !== 'short' && result === true && !dunno;
  const [more, setMore] = useState(false);
  useEffect(() => setMore(false), [q.k]);
  // A typed answer: Claude marks it (the student only when Claude can't be reached).
  const mark = useShortMark(q, typeof answer === 'string' ? answer : '', q.type === 'short' && !dunno, onSelf);
  // A right answer needs no explanation (Settings → Study, study.explainRight): just "Correct.", with the why one
  // click away. Wrong answers and "I don't know" show it all, as before. (Kea 0.126: a typed answer marked right too,
  // with the marker's one line; the model answer is behind Show why.)
  const quiet = result === true && !dunno && !more && setting('study.explainRight') !== true;
  if (quiet)
    return (
      <div className="st-explain ex">
        <div className="ex-verdict right">
          <Check size={16} className="ex-check" />
          <span>
            <b>Correct.</b>
            {q.type === 'short' && mark?.state === 'done' && mark.why ? <> {mark.why}</> : null}
          </span>
        </div>
        {(q.explain || (q.steps || []).length || q.type === 'short') && (
          <button className="link-btn ex-more" onClick={() => setMore(true)}>
            Show why
          </button>
        )}
      </div>
    );
  const bare = !!lessonComing && !more && q.type !== 'short' && (!!dunno || result === false);
  const why = short && !more ? firstSentence(q.explain || '') : null;
  const hasMore = bare ? !!(q.explain || (q.steps || []).length || q.final || (q as any).wrong?.some(Boolean)) : !!why && (!!why.rest || (q.type === 'mc' || q.type === 'multi' ? !!q.wrong?.some(Boolean) : false) || !!(q.steps || []).length || !!q.final);
  return (
    <div className="st-explain ex">
      {dunno ? (
        <div className="ex-verdict help">
          <HelpCircle size={16} />
          <span>
            <b>Here’s how it works.</b> The answer is {q.type === 'short' ? <MathText text={q.answer} /> : answerLine(q, s)}.
          </span>
        </div>
      ) : q.type === 'short' ? (
        <>
          {mark?.state === 'checking' && (
            <div className="ex-verdict mark">
              <span className="muted">Claude is checking your answer…</span>
            </div>
          )}
          {mark?.state === 'done' && (
            <div className={`ex-verdict ${mark.right ? 'right' : 'wrong'}`}>
              {mark.right ? <Check size={16} className="ex-check" /> : <X size={16} />}
              <span>
                <b>{mark.right ? 'Correct.' : 'Not quite.'}</b>
                {mark.why ? <> {mark.why}</> : null}
              </span>
            </div>
          )}
          <div className="ex-verdict mark">
            <b>Model answer</b>
            <div className="ex-model">
              <MathText text={q.answer} />
            </div>
          </div>
        </>
      ) : result === null ? null : (
        <div className={`ex-verdict ${result ? 'right' : 'wrong'}`}>
          {result ? <Check size={16} className="ex-check" /> : <X size={16} />}
          <span>
            <b>{result ? 'Correct.' : 'Not quite.'}</b>
            {!result && (
              <>
                {' '}
                The answer is {answerLine(q, s)}.
              </>
            )}
          </span>
        </div>
      )}
      {q.explain && !bare && (
        <section className="ex-sec">
          {!why && <h4>Why</h4>}
          <div className="ex-text">
            <MathText text={why ? why.first : q.explain} />
          </div>
        </section>
      )}
      {hasMore && (
        <button className="link-btn ex-more" onClick={() => setMore(true)}>
          Show explanation
        </button>
      )}
      {!why && !bare && (q.type === 'mc' || q.type === 'multi') && <Choices q={q} s={s} answer={answer} />}
      {!why && !bare && <Walkthrough q={q} open={!!dunno || result === false || (!brief && isWorked(q))} />}
      {q.type === 'short' && !dunno && mark?.state === 'self' && (
        <div className="st-self">
          <span className="muted">{navigator.onLine === false ? 'You’re offline, so mark it yourself. Did you get it?' : 'Mark it yourself: did you get it?'}</span>
          <button className={`btn sm ${result === true ? 'tonal' : ''}`} onClick={() => onSelf(true)}>
            <Check size={13} /> Yes
          </button>
          <button className={`btn sm ${result === false ? 'tonal' : ''}`} onClick={() => onSelf(false)}>
            <X size={13} /> No
          </button>
        </div>
      )}
      {(q.chapter || q.topic) && <div className="muted st-src">{[q.chapter, q.topic, q.source].filter(Boolean).join(' · ')}</div>}
    </div>
  );
}

/** Every choice, in the order shown, marked right or wrong with the reason (the mistake a wrong one stands for). */
function Choices({ q, s, answer, skip }: { q: Extract<StudyQuestion, { type: 'mc' | 'multi' }>; s: Shown; answer: Answer; /** Choices already explained above (their "Why not"), by the question's own number. */ skip?: Set<number> }) {
  const picked = new Set((q.type === 'mc' ? [answer] : Array.isArray(answer) ? answer : []).filter((p): p is number => typeof p === 'number'));
  const right = (orig: number) => (q.type === 'mc' ? q.answer === orig : (q.answer as number[]).includes(orig));
  // (Without any notes there's nothing to add beyond the colours on the choices themselves.)
  if (!q.wrong?.some(Boolean)) return null;
  const some = !!skip?.size;
  return (
    <section className="ex-sec">
      <h4>{some ? 'The other choices' : 'Each choice'}</h4>
      <ul className="ex-choices">
        {s.order.map((orig, pos) => {
          if (skip?.has(orig)) return null;
          const ok = right(orig);
          const note = ok ? 'This is the answer.' : q.wrong?.[orig] || 'Not the answer.';
          return (
            <li key={pos} className={`${ok ? 'right' : 'wrong'} ${picked.has(pos) ? 'picked' : ''}`}>
              <span className="ex-mark">{ok ? <Check size={14} /> : <X size={14} />}</span>
              <div>
                <div className="ex-choice">
                  <b>{letter(pos)}.</b> <MathText text={q.choices[orig]} />
                  {picked.has(pos) && <span className="ex-yours">Your answer</span>}
                  {q.type === 'multi' && ok && !picked.has(pos) && answer != null && <span className="ex-yours">You didn’t pick this</span>}
                </div>
                <div className="ex-note">
                  <MathText text={note} />
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The worked solution, written with the question. */
export function Walkthrough({ q, open: startOpen }: { q: StudyQuestion; open: boolean }) {
  const [open, setOpen] = useState(startOpen);
  useEffect(() => setOpen(startOpen), [startOpen, q.k]);
  if (q.type === 'short') return null;
  const steps = q.steps || [];
  if (!steps.length && !q.final) return null;
  const walk = isWalkthrough(q);
  return (
    <section className="ex-sec ex-walk">
      <button className="ex-walk-head" onClick={() => setOpen(!open)}>
        {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
        <h4>Step by step</h4>
        {!open && <span className="muted">{steps.length} steps</span>}
      </button>
      {open && (
        <div className="ex-walk-body">
          {q.answerDisputed && <div className="st-disputed">Kea’s review found the stored answer to this question may be wrong: the steps below work it correctly.</div>}
          {q.asks && (
            <div className="ex-asks">
              <div className="ex-label">What the question is asking</div>
              <MathText text={q.asks} />
            </div>
          )}
          <ol className={walk ? 'ex-steps' : 'ex-steps plain'}>
            {steps.map((st, i) => (
              <Step key={i} n={i + 1} step={st} />
            ))}
          </ol>
          {q.final && (q.final.math || q.final.text) && (
            <div className="ex-final">
              <div className="ex-label">Answer</div>
              {q.final.math && <Tex tex={`\\boxed{${q.final.math}}`} display />}
              {q.final.text && (
                <div>
                  <MathText text={q.final.text} />
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function Step({ n, step }: { n: number; step: StudyStep }) {
  if (typeof step === 'string')
    return (
      <li>
        <MathText text={step} />
      </li>
    );
  return (
    <li className="ex-step">
      <div className="ex-step-head">
        <span className="ex-step-n">Step {n}</span>
        {step.title && <b>{step.title}</b>}
      </div>
      {step.text && (
        <div className="ex-text">
          <MathText text={step.text} />
        </div>
      )}
      {step.math && <Tex tex={step.math} display />}
      {!!step.terms?.length && (
        <dl className="ex-terms">
          {step.terms.map((t, i) => (
            <div key={i}>
              <dt>
                <Tex tex={t.sym} />
              </dt>
              <dd>
                <span>
                  <MathText text={t.means} />
                </span>
                {t.value && (
                  <span className="ex-val">
                    {' = '}
                    <MathText text={t.value} />
                  </span>
                )}
                {t.why && (
                  <span className="ex-why">
                    <MathText text={t.why} />
                  </span>
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </li>
  );
}
