// One lesson, drawn by its parts (packs/school/lib/lessonSections.ts), on the desktop's lesson stage and the phone's lesson
// sheet. The concept's name and big idea lead in larger type; "Where it went wrong" is a tinted callout; steps are
// numbered; "Remember" is an accent callout; an example is a muted card; "Go deeper" is folded. Headings it doesn't
// know are plain sections, in order. While it's being written each part fades in as its heading arrives and the text
// inside it just appears: finished paragraphs are drawn once and never redrawn, and only the paragraph being written
// changes.
import { useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { parseLesson, settle, labelOf, type LessonSection, type OutlineItem, type ParsedLesson } from '../../lib/lessonSections';
import { figuresOf, withoutBlocks } from '../../lib/teachFigures';
import { LessonText } from './LessonText';
import { Drawings, Figure } from './Figure';

/** A body's paragraphs: the finished ones (drawn once) and the one still being written. */
export function Paras({ body, partial }: { body: string; partial: boolean }) {
  const { paragraphs, tail } = settle(body, !partial);
  return (
    <div className="tc-paras">
      {paragraphs.map((p, j) => (
        <LessonText key={j} text={p} />
      ))}
      {tail && <LessonText key={paragraphs.length} text={tail} className="tc-tail" />}
    </div>
  );
}

function Folded({ s, open: startOpen, children }: { s: LessonSection; open: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(startOpen);
  return (
    <>
      <button className="tc-sec-fold" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
        <h3>{labelOf(s)}</h3>
      </button>
      {open && children}
    </>
  );
}

function Section({ s, i, foldWhy }: { s: LessonSection; i: number; foldWhy: boolean }) {
  const body = <Paras body={s.body} partial={s.partial} />;
  const cls = `tc-sec tc-sec-${s.kind}${s.partial ? ' writing' : ''}`;
  if (s.kind === 'deeper' || ((s.kind === 'background' || s.kind === 'why') && foldWhy))
    return (
      <section className={cls} data-sec={i}>
        <Folded s={s} open={false}>
          {body}
        </Folded>
      </section>
    );
  return (
    <section className={cls} data-sec={i}>
      {s.kind === 'step' ? (
        <h3 className="tc-step-head">
          <span className="tc-step-n">Step {s.n}</span>
          {s.title && <span>{s.title}</span>}
        </h3>
      ) : (
        <h3>{labelOf(s)}</h3>
      )}
      {body}
    </section>
  );
}

export interface LessonDocProps {
  /** The lesson's Markdown as written (its check block, figure and draw blocks are taken out here). */
  text: string;
  /** Finished (a saved lesson), or still being written. */
  done: boolean;
  drawings?: { caption: string; src: string }[];
  /** What was highlighted to be taught, if anything. */
  focus?: string;
  /** "Why it matters" and "Background" folded (Settings → Study → Advanced). */
  foldWhy?: boolean;
  parsed?: ParsedLesson;
}

export function LessonDoc({ text, done, drawings, focus, foldWhy = false, parsed }: LessonDocProps) {
  const p = parsed || parseLesson(withoutBlocks(text), done);
  const figures = figuresOf(text);
  // (Kea 0.167: the pictures in a column of their own beside the text on wide windows, so the lesson isn't twice as tall.)
  const pics = figures.length > 0 || (drawings?.length || 0) > 0;
  return (
    <article className={`tc-doc ${pics ? 'has-pics' : ''}`}>
      <div className="tc-doc-text">
      {focus && <div className="tc-focus">On “{focus}”</div>}
      {(p.title != null || p.lead) && (
        <header className="tc-head" data-sec={-1}>
          {p.title != null && <h2>{p.title}</h2>}
          {p.lead && (
            <div className="tc-lead">
              <Paras body={p.lead} partial={p.leadPartial} />
            </div>
          )}
        </header>
      )}
      {p.sections.map((s, i) => (
        <Section key={i} s={s} i={i} foldWhy={foldWhy} />
      ))}
      </div>
      {pics && (
        <aside className="tc-doc-pics">
          {figures.map((f, i) => (
            <Figure key={`${i}:${f.search}`} req={f} />
          ))}
          <Drawings list={drawings} />
        </aside>
      )}
    </article>
  );
}

/** The lesson's outline beside it: what's written, what's being written (a dot), what's still to come (greyed). */
export function Outline({ items, onJump }: { items: OutlineItem[]; onJump(item: OutlineItem): void }) {
  return (
    <nav className="st-outline" aria-label="Lesson outline">
      <ol>
        {items.map((x, i) => (
          <li key={`${x.kind}${i}`} className={x.state}>
            <button disabled={x.state === 'todo' && x.kind !== 'try'} onClick={() => onJump(x)}>
              <span className="st-outline-dot" />
              <span className="st-outline-label">{x.label}</span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}
