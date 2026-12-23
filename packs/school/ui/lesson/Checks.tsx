// A lesson's check questions. They are practice inside the lesson: nothing here is saved as an answer, so they never
// count towards what's learned (a lesson may keep a note of how they went, lesson.tries, to see whether lessons work).
//   TryOne: the lesson's ending. One question at a time, the size of a real question, answered with the same keys.
//   Checks: every check question in a list (the older ending, kept for Settings → Study → Advanced "End each lesson
//           with one question to try" turned off, and for follow-ups that wrote some).
import { forwardRef, useImperativeHandle, useState } from 'react';
import { ArrowRight, Check, RotateCcw, X } from 'lucide-react';
import type { TeachCheck } from '../../../../src/core/packs/api/app';
import { LessonText } from './LessonText';

const letter = (j: number) => String.fromCharCode(65 + j);

export function Checks({ checks }: { checks: TeachCheck[] }) {
  const [picked, setPicked] = useState<Record<number, number>>({});
  if (!checks.length) return null;
  return (
    <div className="tc-checks">
      <div className="tc-checks-head">
        Check yourself <span className="muted">· practice, doesn’t count towards what you’ve learned</span>
      </div>
      {checks.map((c, i) => {
        const p = picked[i];
        const done = p != null;
        return (
          <div key={i} className="tc-check">
            <div className="tc-check-q">
              <LessonText text={c.q} />
            </div>
            <div className="tc-choices">
              {c.choices.map((ch, j) => (
                <button key={j} disabled={done} className={`tc-choice ${done && j === c.answer ? 'right' : ''} ${done && j === p && p !== c.answer ? 'wrong' : ''}`} onClick={() => setPicked((x) => ({ ...x, [i]: j }))}>
                  <span className="tc-letter">{letter(j)}</span>
                  <LessonText text={ch} />
                  {done && j === c.answer && <Check size={14} />}
                  {done && j === p && p !== c.answer && <X size={14} />}
                </button>
              ))}
            </div>
            {done && (
              <div className={`tc-why ${p === c.answer ? 'right' : 'wrong'}`}>
                <b>{p === c.answer ? 'Right.' : 'Not quite.'}</b> <LessonText text={c.why} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export interface TryOneHandle {
  /** A number key: answer with the choice at this place (0-based). True when it was taken. */
  pick(pos: number): boolean;
  /** The next check question, if there is one. */
  another(): boolean;
}

export interface TryOneProps {
  checks: TeachCheck[];
  /** Each answer, once (for lesson.tries, and so a miss brings the question back sooner). */
  onAnswer?(i: number, picked: number, right: boolean): void;
  /** Back to the questions (desktop: Enter; phone: Next question). */
  onBack(): void;
  backLabel: string;
  /** "Teach it a different way", offered after a miss. */
  onAgain?(): void;
  /** Keys shown on the buttons (desktop only). */
  keys?: boolean;
}

export const TryOne = forwardRef<TryOneHandle, TryOneProps>(function TryOne({ checks, onAnswer, onBack, backLabel, onAgain, keys }, ref) {
  const [i, setI] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const c = checks[i];
  const pick = (j: number) => {
    if (!c || picked != null || j < 0 || j >= c.choices.length) return false;
    setPicked(j);
    onAnswer?.(i, j, j === c.answer);
    return true;
  };
  const more = i + 1 < checks.length;
  const another = () => {
    if (!more) return false;
    setI(i + 1);
    setPicked(null);
    return true;
  };
  useImperativeHandle(ref, () => ({ pick, another }));
  if (!c) return null;
  const done = picked != null;
  const right = done && picked === c.answer;
  return (
    <section className="tc-try" data-sec="try">
      <div className="tc-try-head">
        <span className="tc-try-title">Try one</span>
        <span className="muted small">Practice: it doesn’t count towards what you’ve learned{checks.length > 1 ? ` · ${i + 1} of ${checks.length}` : ''}</span>
      </div>
      <div key={i} className="tc-try-card">
        <div className="tc-try-q">
          <LessonText text={c.q} />
        </div>
        <div className="tc-choices">
          {c.choices.map((ch, j) => (
            <button key={j} disabled={done} className={`tc-choice ${done && j === c.answer ? 'right' : ''} ${done && j === picked && !right ? 'wrong' : ''}`} onClick={() => pick(j)} title={keys ? `Key ${j + 1}` : undefined}>
              <span className="tc-letter">{letter(j)}</span>
              <LessonText text={ch} />
              {done && j === c.answer && <Check size={14} />}
              {done && j === picked && !right && <X size={14} />}
            </button>
          ))}
        </div>
      </div>
      {done && (
        <div className={`tc-try-after ${right ? 'right' : 'wrong'}`}>
          <div className={`tc-why ${right ? 'right' : 'wrong'}`}>
            <b>{right ? 'Right.' : 'Not quite.'}</b> <LessonText text={c.why} />
          </div>
          <div className="muted small">{right ? 'The question you missed comes back in a few questions.' : 'The question you missed comes back a little sooner.'}</div>
          <div className="tc-try-actions">
            {more && (
              <button className="btn sm" onClick={another}>
                Another one
              </button>
            )}
            {!right && onAgain && (
              <button className="btn sm ghost" onClick={onAgain}>
                <RotateCcw size={13} /> Teach it a different way{keys ? <kbd>T</kbd> : null}
              </button>
            )}
            <span className="grow" />
            <button className="btn primary sm" onClick={onBack}>
              {backLabel} <ArrowRight size={14} />
              {keys ? <kbd>⏎</kbd> : null}
            </button>
          </div>
        </div>
      )}
    </section>
  );
});
