// A class you made, studied on the same engine as a real class (Kea 0.174; electron/scholar/madeStudy.cjs; Kea Suite
// memory/learning-system-redesign.md). It replaces Mastery.tsx's own question card and skill counting:
//   MadeMap    on the class page: the chapters in order, each with the ideas bar (ConceptBar), its study time in
//              minutes, its subchapters (open, or "Skip ahead"), and "Take the chapter test now".
//   MadeLearn  one subchapter, one main button at a time: "What do you already know?" (two questions an idea, no
//              teaching; both right and the idea is Mastered, its lesson skipped), then each idea's lesson (Tutor.tsx;
//              two misses on a check show the answer and move on), "explain it back" into the class notebook, and a
//              practice round on the one question card every class uses (Study.tsx QuestionCard). A miss gets one more
//              question on the same line, written then.
//   MadeTest   the chapter test, any time: its questions one after another, checked at the end; every question is
//              gone over, and each missed idea opens its lesson. A failed test sends back only the ideas missed.
// Nothing blocks hard: a subchapter that isn't open yet offers "Skip ahead".
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Check, Clock, Info, Loader2, Lock, NotebookPen, Play, Trophy, X } from 'lucide-react';
import { api, ConceptState, MadeChapter, MadeLearn as LearnData, MadeMap as MapData, MadeOutcome, MadeTestResult, ScholarCourseDetail, StudyQuestion } from '../../lib/api';
import { uid } from '../../lib/util';
import { judgeBlank } from '../../lib/blank';
import { typedRight } from '../../lib/typedAnswer';
import { answerWords, rightWords } from '../../lib/masteryQueue';
import { addCounts } from '../../lib/conceptBar';
import { useScholar } from './scholarStore';
import { Answer, QuestionCard, Shown, grade, showQuestion } from './Study';
import { ConceptBar, ConceptLegend, StateChip } from './ConceptBar';
import { MathText } from './MathText';
import { Tutor } from './Tutor';
import { ReviewNotesButton } from './notes/NoteReview';
import { OwnAiSetup } from './MakeClass';
import '../../styles/mastery.css';
import '../../styles/made.css';

// ---------- Where the study area goes ----------
export type MadeRoute = { kind: 'learn'; courseId: string; label: string; sub: string | null } | { kind: 'test'; courseId: string; label: string };
const enc = encodeURIComponent;
export const madeId = (r: MadeRoute) => (r.kind === 'learn' ? `made:learn:${enc(r.courseId)}:${enc(r.label)}:${enc(r.sub || '')}` : `made:test:${enc(r.courseId)}:${enc(r.label)}`);
/** A made class's study id. The ids Kea used before 0.174 ("mastery:learn:…", "mastery:test:…") open the same screens. */
export function parseMadeId(id: string): MadeRoute | null {
  const p = id.split(':');
  if (p[0] !== 'made' && p[0] !== 'mastery') return null;
  const d = (s?: string) => decodeURIComponent(s || '');
  if (p[1] === 'learn') return { kind: 'learn', courseId: d(p[2]), label: d(p[3]), sub: d(p[4]) || null };
  if (p[1] === 'test' || p[1] === 'last') return { kind: 'test', courseId: d(p[2]), label: d(p[3]) };
  return null;
}
export const openMade = (r: MadeRoute) => useScholar.getState().set({ study: madeId(r) });
/** "Chapter 1|Chapter 2|Chapter 3": a test over several chapters (a cumulative review's calendar target). */
const reviewName = (label: string) => `Review of chapters ${label.split('|').map((l) => l.replace(/^Chapter\s+/, '')).join(', ')}`;
export const madeTitle = (r: MadeRoute) => (r.kind === 'test' ? (r.label.includes('|') ? reviewName(r.label) : `${r.label} test`) : r.label);

const minutesText = (n: number | null | undefined) => (n ? `about ${n} min` : '');
const bucketOf = (courseId: string) => `stream-${(courseId || 'mine').replace(/[^A-Za-z0-9-]+/g, '-')}`;
type Item = StudyQuestion & { k: string; conceptId?: string; chapter: string | null };
const given = (a: Answer) => a !== null && a !== '' && !(Array.isArray(a) && !a.length);
const ONE_CLICK = new Set(['mc', 'tf']);
/** Whether an answer is right. A typed answer: the question's own key and accepted wordings, then Kea's own matching. */
async function markAnswer(s: Shown, a: Answer): Promise<boolean> {
  const q = s.q as any;
  if (q.type === 'blank') {
    const typed = typeof a === 'string' ? a : '';
    if (!typed.trim()) return false;
    if (typedRight(q, typed)) return true;
    return !!(await judgeBlank(typed, q.answer, q.accept || [], q.q).catch(() => false));
  }
  return grade(s, a) === true;
}
function aiNote(about = '') {
  const own = /[^.;]*\bwritten by (?:an? )?AI\b[^.]*\.?/i.exec(about)?.[0]?.trim();
  return own ? own.charAt(0).toUpperCase() + own.slice(1) : 'Written by AI for study. Check anything that matters against a trusted source.';
}

// ---------- The class page ----------
function useMadeMap(courseId: string) {
  const [m, setM] = useState<MapData | null | undefined>(undefined);
  const study = useScholar((s) => s.study);
  const version = useScholar((s) => s.version);
  useEffect(() => {
    let live = true;
    const load = () => (api.scholar.made ? api.scholar.made.map(courseId) : Promise.resolve(null)).then((x) => live && setM(x), () => live && setM(null));
    load();
    const off = api.scholar.onChanged(load);
    return () => {
      live = false;
      off();
    };
  }, [courseId, version, !!study]);
  return m;
}
const BUILD_STATE: Record<string, string> = { stopped: 'Making this class stopped.', failed: 'Making this class didn’t finish.', 'needs-ai': 'This class needs your own AI to finish.' };

export function MadeMap({ c }: { c: ScholarCourseDetail }) {
  const m = useMadeMap(c.id);
  if (!m) return null;
  if (m.making) {
    const b = m.build;
    const halted = !!b && !!BUILD_STATE[b.status];
    return (
      <section className="ms-map">
        <div className="ms-map-head">
          <h2 className="sch-h2">Your path</h2>
        </div>
        {halted && b!.status === 'needs-ai' ? (
          <div className="ms-note">
            <OwnAiSetup line={`${BUILD_STATE[b!.status]} ${b!.error || ''}`.trim()} />
          </div>
        ) : halted ? (
          <div className="ms-note warn">
            <p>
              {BUILD_STATE[b!.status]} {b!.error || ''}
            </p>
            <button className="btn sm" onClick={() => void api.scholar.ownClass.continue(b!.id)}>
              Continue making the class
            </button>
          </div>
        ) : (
          <div className="muted ms-note">
            <Loader2 size={14} className="spin" /> Your class is still being made. Its chapters show here when it’s ready.
          </div>
        )}
      </section>
    );
  }
  const n = m.next;
  const all = addCounts(m.chapters.map((ch) => ch.counts));
  const total = m.chapters.reduce((s, ch) => s + (ch.minutes || 0), 0);
  const nextCh = n && n.kind === 'learn' ? m.chapters.find((ch) => ch.label === n.label) : null;
  const nextSub = n && n.kind === 'learn' ? nextCh?.subchapters.find((s) => s.id === n.sub) : null;
  return (
    <section className="ms-map md-map">
      <div className="ms-map-head">
        <div className="ms-map-title">
          <h2 className="sch-h2">Your path</h2>
          <span className="muted">Chapters, then their parts, in the order they’re best learned. Each part starts by asking what you already know; a lesson teaches what you don’t. You can take a chapter’s test at any time.</span>
        </div>
        {n && n.kind === 'learn' ? (
          <button className="btn primary ms-continue" onClick={() => openMade({ kind: 'learn', courseId: c.id, label: n.label, sub: n.sub })}>
            <Play size={14} /> {all.m + all.a + all.l + all.x > 0 ? 'Continue' : 'Start'}: {nextSub && !nextSub.implicit ? nextSub.title : nextCh?.title || n.label}
          </button>
        ) : n?.kind === 'done' ? (
          <span className="ms-done-pill">
            <Trophy size={14} /> Every idea is at least Almost
          </span>
        ) : null}
      </div>
      <div className="ms-about">
        <Info size={13} />
        <span>{aiNote(m.about)}</span>
        {m.about && m.about.trim() !== aiNote(m.about) && (
          <details className="ms-about-more">
            <summary>About this class</summary>
            <p>{m.about}</p>
          </details>
        )}
      </div>
      <div className="md-all">
        <ConceptBar counts={all} label="The whole class" />
        {total > 0 && (
          <span className="muted md-min">
            <Clock size={12} /> {minutesText(total)} in all
          </span>
        )}
      </div>
      <ConceptLegend className="ms-legend" test={all.x > 0} />
      <ol className="ms-chapters">
        {m.chapters.map((ch) => (
          <MapChapter key={ch.label} courseId={c.id} code={m.code || ''} ch={ch} current={!!n && n.kind === 'learn' && n.label === ch.label} />
        ))}
      </ol>
    </section>
  );
}

function MapChapter({ courseId, code, ch, current }: { courseId: string; code: string; ch: MadeChapter; current: boolean }) {
  const [open, setOpen] = useState(false);
  const num = ch.label.replace(/^Chapter\s+/, '');
  const subs = ch.subchapters.filter((s) => !s.implicit);
  const only = ch.subchapters.length === 1 && ch.subchapters[0].implicit ? ch.subchapters[0] : null;
  const begun = ch.counts.m + ch.counts.a + ch.counts.l + ch.counts.x > 0;
  const firstOpen = ch.subchapters.find((s) => s.open && !s.done) || ch.subchapters.find((s) => !s.done) || ch.subchapters[0];
  const go = (sub: string) => openMade({ kind: 'learn', courseId, label: ch.label, sub });
  const t = ch.test;
  return (
    <li className={`ms-ch ${t.passed ? 'passed' : ''} ${current ? 'current' : ''}`}>
      <div className="ms-ch-mark" aria-hidden>
        {t.passed ? <Check size={16} /> : <span>{num}</span>}
      </div>
      <div className="ms-ch-body">
        <div className="ms-ch-top">
          <div className="ms-ch-name">
            <b>{ch.title}</b>
            <span className="muted">
              {ch.label}
              {ch.minutes ? ` · ${minutesText(ch.minutes)}` : ''}
            </span>
          </div>
          {firstOpen && !ch.done && (
            <button className="btn sm" onClick={() => go(firstOpen.id)} title={firstOpen.open ? 'Starts at the first part you haven’t finished' : 'The part before this chapter isn’t finished yet: you can skip ahead'}>
              {begun ? 'Continue' : 'Start'}
            </button>
          )}
        </div>
        {ch.summary && (
          <div className={`ms-ch-sum ${open ? 'open' : ''}`}>
            <span>{ch.summary}</span>
            {ch.summary.length > 150 && (
              <button className="link-btn sm" onClick={() => setOpen(!open)} aria-expanded={open}>
                {open ? 'Less' : 'More'}
              </button>
            )}
          </div>
        )}
        <div className="ms-ch-bar">
          <ConceptBar counts={ch.counts} label={ch.label} />
        </div>
        {subs.length > 0 && (
          <div className="ms-subs">
            {subs.map((s, i) => (
              <button key={s.id} className={`ms-sub md-sub ${s.open ? '' : 'locked'}`} onClick={() => go(s.id)} title={s.open ? `${s.title}: ${s.concepts} idea${s.concepts === 1 ? '' : 's'}` : `Opens when “${subs[i - 1]?.title || 'the part before it'}” is at least Almost. You can skip ahead.`}>
                <span className="ms-sub-name">
                  {s.done ? <Check size={11} /> : !s.open ? <Lock size={11} /> : null} {s.title}
                </span>
                <ConceptBar size="sm" words={false} counts={s.counts} label={s.title} />
                <span className="ms-pct">{s.minutes ? `${s.minutes} min` : `${s.concepts} idea${s.concepts === 1 ? '' : 's'}`}</span>
              </button>
            ))}
          </div>
        )}
        {only && !only.open && <div className="muted ms-ch-note">Opens when the chapter before it is at least Almost. You can skip ahead.</div>}
        <div className="ms-test md-test">
          <Trophy size={14} />
          <span className={t.passed ? '' : 'muted'}>
            {t.passed
              ? `Test passed${t.best != null ? ` · best ${t.best}%` : ''}`
              : t.last
                ? `Last try ${t.last.pct}%${t.last.missed.length ? `: ${t.last.missed.length} idea${t.last.missed.length === 1 ? '' : 's'} went back to practice` : ''}.`
                : `${t.size} questions from this chapter’s ideas. ${t.passMark}% passes. If you don’t pass, only the ideas you miss go back to practice.`}
          </span>
          <button className="btn sm" onClick={() => openMade({ kind: 'test', courseId, label: ch.label })} title="Available at any time, before or after the lessons">
            {t.passed || t.last ? 'Take the chapter test again' : 'Take the chapter test now'}
          </button>
          {/* (A made class's test has no date: its notes can be reviewed before it at any time.) */}
          <ReviewNotesButton code={code} chapters={[ch.label]} />
        </div>
      </div>
    </li>
  );
}

// ---------- Shared pieces of the study screens ----------
/** Questions being written, with how far along (two concepts at a time). */
function Writing({ stage, what, children }: { stage: { done: number; total: number } | null; what: string; children?: React.ReactNode }) {
  return (
    <div className="md-card md-wait" role="status">
      <p>
        <Loader2 size={14} className="spin" /> {what}
        {stage && stage.total > 1 ? ` (${Math.min(stage.done + 1, stage.total)} of ${stage.total} ideas)` : ''}
      </p>
      <p className="muted small">They’re written once and kept, so next time this opens at once.</p>
      {children}
    </div>
  );
}
function useStage(id: string) {
  const [stage, setStage] = useState<{ done: number; total: number } | null>(null);
  useEffect(() => api.scholar.made?.onStage?.((m) => m.id === id && setStage({ done: m.done, total: m.total })), [id]);
  return stage;
}
const Stopped = ({ text, onBack }: { text: string; onBack(): void }) => (
  <div className="md-card">
    <p>{text}</p>
    <button className="btn sm" onClick={onBack}>
      Back to the class
    </button>
  </div>
);

/** One question after another with no teaching and nothing revealed (the probe and the chapter test). */
function Ask({ questions, label, onDone }: { questions: Item[]; label(i: number): string; onDone(answers: { shown: Shown; answer: Answer; right: boolean }[]): void }) {
  const shown = useMemo(() => questions.map((q) => showQuestion(q)), [questions]);
  const [at, setAt] = useState(0);
  const [answer, setAnswer] = useState<Answer>(null);
  const [busy, setBusy] = useState(false);
  const out = useRef<{ shown: Shown; answer: Answer; right: boolean }[]>([]);
  const s = shown[at];
  const submit = async (a: Answer, dunno = false) => {
    if (busy || !s) return;
    setBusy(true);
    const right = dunno ? false : await markAnswer(s, a);
    out.current[at] = { shown: s, answer: dunno ? null : a, right };
    setBusy(false);
    setAnswer(null);
    if (at + 1 >= shown.length) onDone(out.current);
    else setAt(at + 1);
  };
  if (!s) return null;
  return (
    <div className="md-ask" data-at={at}>
      <div className="muted small md-ask-count">{label(at)}</div>
      <div key={at} className="st-stream-card">
        <QuestionCard
          s={s}
          answer={answer}
          setAnswer={(a) => {
            setAnswer(a);
            if (ONE_CLICK.has(s.q.type) && given(a)) void submit(a);
          }}
          reveal={false}
          result={null}
          onSelf={() => {}}
          onCheck={!ONE_CLICK.has(s.q.type) ? () => given(answer) && void submit(answer) : undefined}
          brief
        />
      </div>
      <div className="md-ask-foot">
        <button className="link-btn" disabled={busy} onClick={() => void submit(null, true)}>
          I don’t know
        </button>
        <span className="grow" />
        {!ONE_CLICK.has(s.q.type) && (
          <button className="btn primary" disabled={busy || !given(answer)} onClick={() => void submit(answer)}>
            {at + 1 >= shown.length ? 'Finish' : 'Next'} <ArrowRight size={14} />
          </button>
        )}
      </div>
    </div>
  );
}

/** The lesson beside the screen (the tutor: one idea at a time, each with its check). */
function LessonSide({ code, chapter, concept, onClose, onFinished, onMissedTwice, closeLabel }: { code: string; chapter: string; concept: { id: string; name: string }; onClose(): void; onFinished?(): void; onMissedTwice?(): void; closeLabel: string }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    // (In a narrow window the lesson sits under the list or the question: brought into view, never left below the fold.)
    const el = ref.current;
    const col = el?.previousElementSibling as HTMLElement | null;
    if (el && col && el.offsetTop > col.offsetTop + 40) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, []);
  return (
    <aside className="ms-side md-side" aria-label="Lesson" ref={ref}>
      <div className="ms-side-body">
        <Tutor target={{ code, chapter, conceptId: concept.id, name: concept.name }} onClose={onClose} onFinished={onFinished} onMissedTwice={onMissedTwice} closeLabel={closeLabel} />
      </div>
    </aside>
  );
}

// ---------- One subchapter ----------
const OUTCOME: Record<MadeOutcome['lesson'], string> = {
  skip: 'Both right: Mastered. Its lesson is skipped.',
  offer: 'One right: Almost. Its lesson is there when you want it.',
  first: 'Not yet: its lesson comes first.',
};
type Phase = 'hub' | 'probe-wait' | 'probe' | 'outcomes' | 'explain' | 'practice-wait' | 'practice';

export function MadeLearn({ route, onClose }: { route: Extract<MadeRoute, { kind: 'learn' }>; onClose(): void }) {
  const { courseId, label } = route;
  const made = api.scholar.made!;
  const [data, setData] = useState<LearnData | null | undefined>(undefined);
  const [phase, setPhase] = useState<Phase>('hub');
  const [stop, setStop] = useState('');
  const [probe, setProbe] = useState<{ id: string; name: string; questions: Item[] }[]>([]);
  const [outcomes, setOutcomes] = useState<MadeOutcome[]>([]);
  const [lesson, setLesson] = useState<{ id: string; name: string } | null>(null);
  const [round, setRound] = useState<Item[]>([]);
  const [note, setNote] = useState('');
  const [words, setWords] = useState('');
  const sid = useRef(`m${Date.now().toString(36)}`);
  const callId = useRef(uid());
  const stage = useStage(callId.current);
  const live = useRef(true);
  useEffect(() => () => void (live.current = false), []);
  const refresh = () => made.learn(courseId, label, route.sub).then((d) => (live.current && setData(d), d), () => (live.current && setData(null), null));
  useEffect(() => {
    void refresh();
  }, [courseId, label, route.sub]);
  if (data === undefined) return <div className="ms-learn" />;
  if (!data) return <div className="ms-learn"><Stopped text="Kea couldn’t open this part of the class on this computer. Classes you made are studied on the computer that made them." onBack={onClose} /></div>;
  const sub = data.sub.id;
  const name = data.sub.implicit ? data.title : data.sub.title;
  const todoLesson = data.concepts.find((c) => c.state !== 'm' && !c.lesson) || null;
  const counts = data.concepts.reduce((n, c) => ({ ...n, [c.state]: n[c.state] + 1 }), { m: 0, a: 0, l: 0, x: 0, n: 0 } as Record<ConceptState, number>);

  const startProbe = async () => {
    setPhase('probe-wait');
    const r = await made.probe(callId.current, courseId, label, sub).catch((e) => ({ concepts: [], error: String(e?.message || e) }) as Awaited<ReturnType<typeof made.probe>>);
    if (!live.current) return;
    if (!r.concepts.length) {
      // (Nothing to ask: no questions could be written, or every idea is already started. The lessons go on.)
      if (r.error) setNote(r.error);
      await made.probeDone(courseId, label, sub, { skipped: true });
      await refresh();
      return setPhase('hub');
    }
    setProbe(r.concepts as any);
    setPhase('probe');
  };
  const skipProbe = async () => {
    await made.probeDone(courseId, label, sub, { skipped: true });
    await refresh();
    setPhase('hub');
  };
  const probeDone = async (answers: { shown: Shown; right: boolean }[]) => {
    const results = answers.map((a) => ({ k: (a.shown.q as Item).k, conceptId: String((a.shown.q as Item).conceptId || ''), right: a.right }));
    const r = await made.probeDone(courseId, label, sub, { results, sid: sid.current });
    await refresh();
    if (!live.current) return;
    setOutcomes(r.outcomes);
    setPhase('outcomes');
  };
  const startPractice = async () => {
    setPhase('practice-wait');
    const r = await made.practice(callId.current, courseId, label, sub).catch((e) => ({ questions: [], error: String(e?.message || e) }));
    if (!live.current) return;
    if (!r.questions.length) return setStop(r.error || 'There’s nothing left to practise in this part: every idea is Mastered.'), setPhase('hub');
    setRound(r.questions as Item[]);
    setPhase('practice');
  };
  const saveWords = async (skipped: boolean) => {
    const r = await made.explain(courseId, label, sub, skipped ? { skipped: true } : { text: words });
    if (!live.current) return;
    if (!r.ok) return setNote(r.error || 'Kea couldn’t save that just now.');
    setNote(r.notebook ? `Saved in your “${r.notebook}” notebook, under ${data.label}: ${data.sub.title}.` : '');
    setWords('');
    await refresh();
    setPhase('hub');
  };
  const openNext = async (skip: boolean) => {
    if (!data.next) return onClose();
    if (skip) await made.skipAhead(courseId, data.next.sub);
    openMade({ kind: 'learn', courseId, label: data.next.label, sub: data.next.sub });
  };

  // What the one main button does next.
  const main: { text: string; go(): void; why: string } =
    data.probe === 'todo'
      ? { text: 'Start: what do you already know?', go: startProbe, why: `Two quick questions on each idea of ${name}. Get both right and that idea is Mastered, and its lesson is skipped. Nothing here counts against you.` }
      : todoLesson
        ? { text: `${todoLesson.state === 'a' ? 'Open the lesson' : 'Start the lesson'}: ${todoLesson.name}`, go: () => setLesson({ id: todoLesson.id, name: todoLesson.name }), why: 'One idea at a time, each with a quick check before the next one opens.' }
        : !data.explained
          ? { text: 'Explain it back', go: () => setPhase('explain'), why: 'One short answer in your own words, saved in your notebook. You can skip it.' }
          : !data.done
            ? { text: 'Practise this part', go: startPractice, why: 'Questions on the ideas that aren’t Mastered yet. A part is finished when every idea is at least Almost.' }
            : data.next
              ? { text: `Next: ${data.next.title}`, go: () => void openNext(false), why: 'Every idea here is at least Almost.' }
              : { text: 'Back to the class', go: onClose, why: 'That was the last part of the class.' };

  return (
    <div className={`ms-learn md-learn ${lesson ? 'with-side' : ''}`} data-phase={phase}>
      <div className="ms-col">
        <div className="ms-head">
          <div className="ms-head-title">
            <b>{name}</b>
            <span className="muted">
              {data.label}
              {data.sub.implicit ? '' : ` · ${data.title}`}
            </span>
          </div>
          <ConceptBar counts={counts} label={name} />
        </div>
        {data.locked && phase === 'hub' && (
          <div className="md-card md-locked">
            <p>
              <Lock size={13} /> This part opens when every idea of the part before it is at least Almost.
            </p>
            <div className="md-row">
              <button className="btn sm" onClick={() => made.skipAhead(courseId, sub).then(refresh)}>
                Skip ahead
              </button>
              <button className="btn sm ghost" onClick={onClose}>
                Back to the class
              </button>
            </div>
          </div>
        )}
        {phase === 'hub' && !data.locked && (
          <>
            {note && (
              <p className="md-note" role="status">
                <NotebookPen size={13} /> {note}
              </p>
            )}
            {stop && <p className="md-note">{stop}</p>}
            <div className="md-card md-main">
              <p className="muted">{main.why}</p>
              <div className="md-row">
                <button className="btn primary" onClick={main.go}>
                  {main.text} <ArrowRight size={14} />
                </button>
                {data.probe === 'todo' && (
                  <button className="btn sm ghost" onClick={() => void skipProbe()} title="Skip the questions and go straight to the lessons">
                    Start learning
                  </button>
                )}
                {data.probe !== 'todo' && !todoLesson && !data.explained && (
                  <button className="btn sm ghost" onClick={() => void saveWords(true)}>
                    Skip
                  </button>
                )}
                {data.probe !== 'todo' && !todoLesson && data.explained && !data.done && data.next && (
                  <button className="btn sm ghost" onClick={() => void openNext(true)} title="Go on before this part is finished: it stays here to come back to">
                    Skip ahead to {data.next.title}
                  </button>
                )}
                {data.done && (
                  <button className="btn sm ghost" onClick={startPractice}>
                    Practise this part
                  </button>
                )}
              </div>
            </div>
            <ul className="md-concepts" aria-label="The ideas of this part, in order">
              {data.concepts.map((c, i) => (
                <li key={c.id} className={todoLesson?.id === c.id && data.probe !== 'todo' ? 'next' : ''}>
                  <span className="md-num">{i + 1}</span>
                  <span className="md-cname">{c.name}</span>
                  <StateChip state={c.state} />
                  <button className="link-btn sm" onClick={() => setLesson({ id: c.id, name: c.name })} title="One idea at a time, each with a quick check">
                    {c.lesson ? 'Open the lesson again' : c.state === 'm' ? 'Lesson (skipped)' : 'Teach me this'}
                  </button>
                </li>
              ))}
            </ul>
            <button className="link-btn sm md-test-link" onClick={() => openMade({ kind: 'test', courseId, label })}>
              <Trophy size={12} /> Take the chapter test now
            </button>
          </>
        )}
        {phase === 'probe-wait' && (
          <Writing stage={stage} what="Writing two questions for each idea…">
            <button className="btn sm ghost" onClick={() => void skipProbe()}>
              Start learning
            </button>
          </Writing>
        )}
        {phase === 'probe' && (
          <>
            <div className="md-card md-probe-head">
              <b>What do you already know?</b>
              <span className="muted">No teaching yet, and no answers shown: just what you know now.</span>
              <span className="grow" />
              <button className="btn sm ghost" onClick={() => void skipProbe()}>
                Start learning
              </button>
            </div>
            <Ask questions={probe.flatMap((c) => c.questions)} label={(i) => `Question ${i + 1} of ${probe.length * 2}`} onDone={(a) => void probeDone(a)} />
          </>
        )}
        {phase === 'outcomes' && (
          <div className="md-card md-outcomes">
            <b>What you already know</b>
            <ul>
              {outcomes.map((o) => (
                <li key={o.id}>
                  <span className="md-cname">{o.name}</span>
                  <StateChip state={o.state} />
                  <span className="muted small">{OUTCOME[o.lesson]}</span>
                </li>
              ))}
            </ul>
            <button className="btn primary" onClick={() => setPhase('hub')}>
              Continue <ArrowRight size={14} />
            </button>
          </div>
        )}
        {phase === 'explain' && (
          <div className="md-card md-explain">
            <label htmlFor="md-words">
              <b>In your own words, what’s the main idea of {name}?</b>
            </label>
            <p className="muted small">Write it from memory. It’s saved in your class notebook under this part, and nothing marks it.</p>
            <textarea id="md-words" className="input md-words" rows={6} value={words} onChange={(e) => setWords(e.target.value)} onKeyDown={(e) => e.stopPropagation()} placeholder="A few sentences is enough." />
            {note && <p className="md-note">{note}</p>}
            <div className="md-row">
              <button className="btn primary" disabled={!words.trim()} onClick={() => void saveWords(false)}>
                <NotebookPen size={14} /> Save to my notebook
              </button>
              <button className="btn sm ghost" onClick={() => void saveWords(true)}>
                Skip
              </button>
            </div>
          </div>
        )}
        {phase === 'practice-wait' && <Writing stage={stage} what="Writing questions on these ideas…" />}
        {phase === 'practice' && (
          <Practice
            key={round.map((q) => q.k).join('|')}
            courseId={courseId}
            sid={sid.current}
            questions={round}
            onTeach={(q) => {
              const c = data.concepts.find((x) => x.id === q.conceptId);
              if (!c) return;
              // (Noted with the answers, so a right answer later in this session isn't counted as "without help".)
              void api.scholar.studyAttempt(bucketOf(courseId), { score: 0, total: 0, n: 0, items: [[q.k, null, 't']], sid: sid.current });
              setLesson({ id: c.id, name: c.name });
            }}
            onDone={async () => {
              await refresh();
              setPhase('hub');
            }}
          />
        )}
      </div>
      {lesson && (
        <LessonSide
          key={lesson.id}
          code={data.code}
          chapter={data.chapter}
          concept={lesson}
          closeLabel={phase === 'practice' ? 'Back to the question' : 'Done'}
          onMissedTwice={() => void made.lessonMissed(courseId, lesson.id)}
          onFinished={() => void made.lessonDone(courseId, lesson.id)}
          onClose={() => {
            setLesson(null);
            // (A moment for lessonDone to be saved before the list is read again.)
            setTimeout(() => live.current && void refresh(), 150);
          }}
        />
      )}
    </div>
  );
}

/** The practice round: the one question card, the answer shown after each, a spare after a miss. */
function Practice({ courseId, sid, questions, onTeach, onDone }: { courseId: string; sid: string; questions: Item[]; onTeach(q: Item): void; onDone(): void }) {
  const [queue, setQueue] = useState<Item[]>(questions);
  const [at, setAt] = useState(0);
  const [answer, setAnswer] = useState<Answer>(null);
  const [result, setResult] = useState<boolean | null>(null);
  const [right, setRight] = useState(0);
  const shown = useMemo(() => (queue[at] ? showQuestion(queue[at]) : null), [queue, at]);
  const q = queue[at];
  if (!q || !shown) return null;
  const revealed = result !== null;
  const check = async (a: Answer, dunno = false) => {
    if (revealed) return;
    const ok = dunno ? false : await markAnswer(shown, a);
    setResult(ok);
    if (ok) setRight((n) => n + 1);
    void api.scholar.studyAttempt(bucketOf(courseId), { score: ok ? 1 : 0, total: 1, n: 1, items: [[q.k, ok]], sid });
    // One more question on the same line, only after a miss: a saved spare, else written now. It joins this round.
    if (!ok && q.conceptId && q.chapter && api.scholar.questionSpare)
      api.scholar
        .questionSpare({ courseId, chapter: q.chapter, conceptId: q.conceptId, k: q.k })
        .then((r) => r?.question && setQueue((list) => (list.some((x) => x.k === (r.question as Item).k) ? list : [...list, r.question as Item])))
        .catch(() => {});
  };
  const next = () => {
    if (at + 1 >= queue.length) return onDone();
    setAt(at + 1);
    setAnswer(null);
    setResult(null);
  };
  return (
    <div className="md-ask" data-at={at}>
      <div className="muted small md-ask-count">
        Question {at + 1} of {queue.length} · {right} right
      </div>
      <div key={q.k} className="st-stream-card">
        <QuestionCard
          s={shown}
          answer={answer}
          setAnswer={(a) => {
            if (revealed) return;
            setAnswer(a);
            if (ONE_CLICK.has(q.type) && given(a)) void check(a);
          }}
          reveal={revealed}
          result={result}
          onSelf={() => {}}
          onCheck={!revealed && !ONE_CLICK.has(q.type) ? () => given(answer) && void check(answer) : undefined}
          onDontKnow={!revealed ? () => void check(null, true) : undefined}
          brief
        />
      </div>
      {revealed && (
        <div className="md-ask-foot">
          {!result && (
            <button className="btn sm" onClick={() => onTeach(q)}>
              Teach me this
            </button>
          )}
          <span className="grow" />
          <button className="btn primary" autoFocus onClick={next}>
            {at + 1 >= queue.length ? 'Finish' : 'Next'} <ArrowRight size={14} />
          </button>
        </div>
      )}
    </div>
  );
}

// ---------- The chapter test ----------
export function MadeTest({ route, onClose }: { route: Extract<MadeRoute, { kind: 'test' }>; onClose(): void }) {
  const { courseId, label } = route;
  const made = api.scholar.made!;
  const [phase, setPhase] = useState<'intro' | 'wait' | 'ask' | 'result'>('intro');
  const [t, setT] = useState<Awaited<ReturnType<typeof made.test>> | null>(null);
  const [map, setMap] = useState<MapData | null>(null);
  const [answers, setAnswers] = useState<{ shown: Shown; answer: Answer; right: boolean }[]>([]);
  const [res, setRes] = useState<MadeTestResult | null>(null);
  const [lesson, setLesson] = useState<{ id: string; name: string; chapter?: string } | null>(null);
  const callId = useRef(uid());
  const stage = useStage(callId.current);
  const live = useRef(true);
  useEffect(() => {
    made.map(courseId).then((m) => live.current && setMap(m), () => {});
    return () => void (live.current = false);
  }, [courseId]);
  const ch = map?.chapters.find((c) => c.label === label);
  const review = label.includes('|');
  // (The real number: chapters with few ideas have fewer questions than the usual size, two an idea.)
  const ideas = (c: MadeChapter) => c.counts.m + c.counts.a + c.counts.l + c.counts.x + c.counts.n;
  const covered = review ? (map?.chapters.filter((c) => label.split('|').includes(c.label)) ?? []) : [];
  const reviewMost = map?.settings?.reviewSize ?? 20;
  const size = review ? (covered.length ? Math.min(reviewMost, covered.reduce((n, c) => n + ideas(c) * 2, 0)) || reviewMost : reviewMost) : (ch?.test.size ?? 15);
  const passMark = review ? (map?.settings?.reviewPassMark ?? 80) : (ch?.test.passMark ?? 80);
  const start = async () => {
    setPhase('wait');
    const r = await made.test(callId.current, courseId, label).catch((e) => ({ questions: [], error: String(e?.message || e) }));
    if (!live.current) return;
    setT(r);
    setPhase('ask');
  };
  const done = async (a: { shown: Shown; answer: Answer; right: boolean }[]) => {
    setAnswers(a);
    const r = await made.testDone(courseId, label, { results: a.map((x) => ({ k: (x.shown.q as Item).k, conceptId: String((x.shown.q as Item).conceptId || ''), right: x.right })), sid: `t${Date.now().toString(36)}` });
    if (!live.current) return;
    setRes(r);
    setPhase('result');
  };
  return (
    <div className={`ms-learn md-learn ${lesson ? 'with-side' : ''}`} data-phase={`test-${phase}`}>
      <div className="ms-col">
        <div className="ms-head">
          <div className="ms-head-title">
            <b>{review ? reviewName(label) : `${label} test`}</b>
            <span className="muted">{review ? 'Everything in these chapters, in one test' : ch?.title || ''}</span>
          </div>
        </div>
        {phase === 'intro' && (
          <div className="md-card md-main">
            <p>
              {size} questions from every idea of {review ? 'these chapters' : 'this chapter'}. {passMark}% passes.
            </p>
            <p className="muted">Answers are checked at the end, and every question is gone over. If you don’t pass, only the ideas you miss go back to practice; everything else keeps its progress.</p>
            <div className="md-row">
              <button className="btn primary" onClick={() => void start()}>
                Start the test <ArrowRight size={14} />
              </button>
              <button className="btn sm ghost" onClick={onClose}>
                Not now
              </button>
            </div>
          </div>
        )}
        {phase === 'wait' && <Writing stage={stage} what="Getting this chapter’s questions ready…" />}
        {phase === 'ask' && t && (t.questions.length ? <Ask questions={t.questions as Item[]} label={(i) => `Question ${i + 1} of ${t.questions.length}`} onDone={(a) => void done(a)} /> : <Stopped text={t.error || 'Kea couldn’t get this test ready just now. Try again in a moment.'} onBack={onClose} />)}
        {phase === 'result' && res && (
          <>
            <div className={`ms-result md-result ${res.passed ? 'passed' : 'failed'}`}>
              <div className="ms-result-top">
                <span className="ms-result-big">{res.pct}%</span>
                <h3>
                  {res.passed ? 'Passed' : 'Not passed yet'} · {res.score} of {res.total} right
                </h3>
              </div>
              <p className="muted">
                {res.passed
                  ? `${res.passMark}% passes.${res.missed.length ? ' The ideas you missed are listed below, each with its lesson.' : ''}`
                  : `${res.passMark}% passes. Only the ${res.missed.length === 1 ? 'idea' : `${res.missed.length} ideas`} you missed went back to practice; everything else keeps its progress.`}
              </p>
              {res.missed.length > 0 && (
                <ul className="md-missed">
                  {res.missed.map((c) => (
                    <li key={c.id}>
                      <span className="md-cname">{c.name}</span>
                      <button className="btn sm" onClick={() => setLesson({ id: c.id, name: c.name, chapter: c.chapter })}>
                        Teach me this
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="md-row">
                <button className="btn primary" onClick={onClose}>
                  Back to the class
                </button>
              </div>
            </div>
            <h4 className="md-review-h">Every question</h4>
            <ol className="md-review">
              {answers.map((a, i) => {
                const q = a.shown.q as any;
                const yours = answerWords(q, a.shown.order, a.answer);
                return (
                  <li key={i} className={a.right ? 'right' : 'missed'}>
                    <div className="md-review-q">
                      {a.right ? <Check size={14} aria-label="Right" /> : <X size={14} aria-label="Missed" />}
                      <MathText text={q.q} />
                    </div>
                    {q.type !== 'match' && (
                      <div className="md-review-a">
                        <span>
                          <span className="muted">Your answer: </span>
                          {yours ? <MathText text={yours} /> : <span className="muted">none</span>}
                        </span>
                        {!a.right && (
                          <span>
                            <span className="muted">Right answer: </span>
                            <MathText text={rightWords(q)} />
                          </span>
                        )}
                      </div>
                    )}
                    <div className="muted small">{q.topic}</div>
                  </li>
                );
              })}
            </ol>
          </>
        )}
      </div>
      {lesson && map?.code && <LessonSide key={lesson.id} code={map.code} chapter={lesson.chapter || label} concept={lesson} closeLabel="Done" onClose={() => setLesson(null)} onFinished={() => void made.lessonDone(courseId, lesson.id)} onMissedTwice={() => void made.lessonMissed(courseId, lesson.id)} />}
    </div>
  );
}

export function MadeView({ id, onClose }: { id: string; onClose(): void }) {
  const r = useMemo(() => parseMadeId(id), [id]);
  if (!r || !api.scholar.made) return null;
  return r.kind === 'learn' ? <MadeLearn key={id} route={r} onClose={onClose} /> : <MadeTest key={id} route={r} onClose={onClose} />;
}
