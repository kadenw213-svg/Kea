// Made-by-you classes, studied by mastery (electron/scholar/mastery.cjs; Kea Suite memory/mastery-classes.md):
//   MasteryMap   on the class page: chapters and subchapters with their %, locks, tests, the pace, and Continue.
//   MasteryLearn a chapter (or one subchapter), one question at a time. Right first try: "Right." and on. "I don't
//                know" or a wrong pick: the answer is NOT shown; the learn sidebar opens with the keyword's teaching
//                note; the person can then find the right answer (marked, but it doesn't count) and a fresh question
//                on it comes back a few questions later (src/lib/masteryQueue.ts).
//   MasteryTest  the chapter test: 15 fresh questions over the whole chapter, answers checked at the end; 80% opens
//                the next chapter; a fail sends the subchapters with a miss back to 0%, said plainly.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, Check, CheckCircle2, HelpCircle, Lightbulb, Loader2, Lock, Play, RotateCcw, Target, Trophy, X } from 'lucide-react';
import { api, MasteryChapter, MasteryItem, MasteryLearn as LearnData, MasteryMap as MapData, MasteryResult, MasterySub, MasteryTest as TestData, MasteryVariant, ScholarCourseDetail } from '../../lib/api';
import { createBatch, Turn } from '../../lib/masteryQueue';
import { useScholar } from './scholarStore';
import { MathText } from './MathText';
import { LessonText } from './lesson/LessonText';
import { StudyImage } from './StudyImage';
import { Bar } from './ScansView';
import { judgeBlank } from '../../lib/blank';
import { parseNumber } from './Study';
import { openSettings } from '../../lib/settings';
import '../../styles/mastery.css';

// ---------- Where the study area goes ----------
export type MasteryRoute = { kind: 'learn'; courseId: string; label: string; sub: string | null; review: boolean } | { kind: 'test'; courseId: string; label: string };
const enc = encodeURIComponent;
export function masteryId(r: MasteryRoute) {
  return r.kind === 'learn' ? `mastery:learn:${enc(r.courseId)}:${enc(r.label)}:${enc(r.sub || '')}:${r.review ? 1 : 0}` : `mastery:test:${enc(r.courseId)}:${enc(r.label)}`;
}
export function parseMasteryId(id: string): MasteryRoute | null {
  const p = id.split(':');
  if (p[0] !== 'mastery') return null;
  const d = (s?: string) => decodeURIComponent(s || '');
  if (p[1] === 'learn') return { kind: 'learn', courseId: d(p[2]), label: d(p[3]), sub: d(p[4]) || null, review: p[5] === '1' };
  if (p[1] === 'test') return { kind: 'test', courseId: d(p[2]), label: d(p[3]) };
  return null;
}
export const openMastery = (r: MasteryRoute) => useScholar.getState().set({ study: masteryId(r) });
export const masteryTitle = (r: MasteryRoute) => (r.kind === 'test' ? `${r.label} test` : `${r.label}${r.review ? ' · review' : ''}`);

const pctText = (p: number) => `${Math.round(p * 100)}%`;
const dayText = (s: string) => new Date(`${s}T12:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

// ---------- The class page: the progression map ----------
function useMap(courseId: string) {
  const [m, setM] = useState<MapData | null | undefined>(undefined);
  const study = useScholar((s) => s.study);
  const version = useScholar((s) => s.version);
  useEffect(() => {
    let live = true;
    const load = () => api.scholar.mastery.map(courseId).then((x) => live && setM(x), () => live && setM(null));
    load();
    const off = api.scholar.onChanged(load);
    return () => {
      live = false;
      off();
    };
  }, [courseId, version, !!study]);
  return m;
}

const PACE: Record<string, string> = { ahead: 'Ahead', 'on-track': 'On track', behind: 'Behind' };

/** What Continue opens, in words. */
function nextText(m: MapData) {
  const n = m.next;
  if (!n) return '';
  if (n.kind === 'done') return 'Class complete';
  if (n.kind === 'test') return `Take the ${n.label} test`;
  const ch = m.chapters.find((c) => c.label === n.label);
  const sub = ch?.subchapters.find((s) => s.id === n.sub);
  return `Continue: ${n.label}${sub && !sub.implicit ? ` · ${sub.title}` : ''}`;
}

export function MasteryMap({ c }: { c: ScholarCourseDetail }) {
  const m = useMap(c.id);
  if (!m) return null;
  if (m.making)
    return (
      <section className="ms-map">
        <div className="ms-map-head">
          <h2 className="sch-h2">Your path</h2>
        </div>
        <div className="muted ms-note">
          <Loader2 size={14} className="spin" /> Your class is still being made. Its chapters show here once the first chapter’s questions are written.
        </div>
      </section>
    );
  const n = m.next;
  const go = () => {
    if (!n || n.kind === 'done') return;
    openMastery(n.kind === 'test' ? { kind: 'test', courseId: c.id, label: n.label } : { kind: 'learn', courseId: c.id, label: n.label, sub: n.sub, review: false });
  };
  const s = m.settings;
  return (
    <section className="ms-map">
      <div className="ms-map-head">
        <div className="ms-map-title">
          <h2 className="sch-h2">Your path</h2>
          <span className="muted">
            Master every question type for each keyword, then pass the chapter test{s ? ` (${s.testSize} questions, ${s.passMark}%)` : ''} to open the next chapter.
          </span>
        </div>
        {n && n.kind !== 'done' ? (
          <button className="btn primary ms-continue" onClick={go}>
            <Play size={14} /> {nextText(m)}
          </button>
        ) : n?.kind === 'done' ? (
          <span className="ms-done-pill">
            <Trophy size={14} /> Class complete
          </span>
        ) : null}
      </div>
      {m.pace && (
        <div className={`ms-pace ${m.pace.status}`}>
          <Target size={14} />
          <b>{PACE[m.pace.status]}</b>
          {m.pace.next && (
            <span>
              Next target: the {m.pace.next.label} test by {dayText(m.pace.next.date)}.
            </span>
          )}
          <span className="muted">Targets keep your pace; nothing locks by date.</span>
        </div>
      )}
      {m.ai === false && m.chapters.some((ch) => ch.unlocked && !ch.written) && (
        <div className="ms-note warn">
          New questions are written by your own AI, which isn’t set up.{' '}
          <button className="link-btn" onClick={() => openSettings('assistant')}>
            Set up your own AI
          </button>
        </div>
      )}
      <ol className="ms-chapters">
        {m.chapters.map((ch, i) => (
          <MapChapter key={ch.label} courseId={c.id} ch={ch} prev={m.chapters[i - 1]} writing={!!m.writing} current={!!n && n.kind !== 'done' && n.label === ch.label} testSize={s?.testSize ?? 15} passMark={s?.passMark ?? 80} />
        ))}
      </ol>
    </section>
  );
}

function MapChapter({ courseId, ch, prev, writing, current, testSize, passMark }: { courseId: string; ch: MasteryChapter; prev?: MasteryChapter; writing: boolean; current: boolean; testSize: number; passMark: number }) {
  const passed = !!ch.test.passed;
  const learn = (sub: string | null, review = false) => openMastery({ kind: 'learn', courseId, label: ch.label, sub, review });
  const subs = ch.subchapters.filter((s) => !s.implicit);
  const num = ch.label.replace(/^Chapter\s+/, '');
  return (
    <li className={`ms-ch ${ch.unlocked ? '' : 'locked'} ${passed ? 'passed' : ''} ${current ? 'current' : ''}`}>
      <div className="ms-ch-mark" aria-hidden>
        {passed ? <CheckCircle2 size={18} /> : !ch.unlocked ? <Lock size={15} /> : <span>{num}</span>}
      </div>
      <div className="ms-ch-body">
        <div className="ms-ch-top">
          <div className="ms-ch-name">
            <b>{ch.title}</b>
            <span className="muted">
              {ch.label}
              {ch.unlocked && ch.total ? ` · ${ch.mastered} of ${ch.total} mastered` : ''}
              {ch.target ? ` · target ${dayText(ch.target)}` : ''}
            </span>
          </div>
          {ch.unlocked && !passed && ch.pct < 1 && (
            <button className="btn sm" onClick={() => learn(null)}>
              {ch.mastered ? 'Continue' : 'Start'}
            </button>
          )}
          {ch.unlocked && ch.mastered > 0 && (passed || ch.pct === 1) && (
            <button className="btn sm" onClick={() => learn(null, true)} title="Go over questions on what you’ve mastered (new questions; misses count)">
              <RotateCcw size={13} /> Review
            </button>
          )}
        </div>
        {!ch.unlocked ? (
          <div className="muted ms-ch-lock">Locked: pass the {prev?.label || 'previous chapter'} test to open it.</div>
        ) : (
          <>
            <div className="ms-ch-bar">
              <Bar value={ch.pct} />
              <span className="ms-pct">{pctText(ch.pct)}</span>
            </div>
            {!ch.written && !passed && (
              <div className="muted ms-ch-note">
                {writing ? <Loader2 size={12} className="spin" /> : null} {writing ? 'Its questions are being written…' : 'Its questions are written when you start it.'}
              </div>
            )}
            {subs.length > 0 && (
              <div className="ms-subs">
                {subs.map((s) => (
                  <button key={s.id} className="ms-sub" onClick={() => learn(s.id)} disabled={passed && s.pct === 1}>
                    <span className="ms-sub-name">{s.title}</span>
                    <Bar value={s.pct} />
                    <span className="ms-pct">{pctText(s.pct)}</span>
                  </button>
                ))}
              </div>
            )}
            <div className={`ms-test ${ch.test.ready ? 'ready' : ''}`}>
              <Trophy size={14} />
              {passed ? (
                <span>
                  Test passed{ch.test.best != null ? ` · best ${ch.test.best}%` : ''}
                </span>
              ) : ch.test.ready ? (
                <>
                  <span>
                    Chapter test ready: {testSize} questions, {passMark}% to pass.
                  </span>
                  <button className="btn sm primary" onClick={() => openMastery({ kind: 'test', courseId, label: ch.label })}>
                    Take the test
                  </button>
                </>
              ) : (
                <span className="muted">
                  {ch.test.last ? `Last try ${ch.test.last.pct}%. ` : ''}The test opens when everything in this chapter is mastered.
                </span>
              )}
            </div>
          </>
        )}
      </div>
    </li>
  );
}

// ---------- One question ----------
type Ans = number | number[] | boolean | string | null;
interface Shown {
  q: MasteryVariant;
  order: number[];
}
const shuffled = (n: number) => {
  const a = Array.from({ length: n }, (_, i) => i);
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
const show = (q: MasteryVariant): Shown => ({ q, order: 'choices' in q ? shuffled(q.choices.length) : [] });
const given = (a: Ans) => a !== null && a !== '' && !(Array.isArray(a) && !a.length);
/** Right or wrong; a blank is marked by judgeBlank (Kea's matching, then the local model). */
async function gradeAnswer(s: Shown, a: Ans): Promise<boolean> {
  const q = s.q;
  if (q.type === 'mc') return typeof a === 'number' && s.order[a] === q.answer;
  if (q.type === 'multi') {
    if (!Array.isArray(a)) return false;
    const got = a.map((i) => s.order[i]).sort();
    return got.length === q.answer.length && got.every((x, i) => x === q.answer[i]);
  }
  if (q.type === 'tf') return a === q.answer;
  if (q.type === 'num') {
    const n = typeof a === 'string' ? parseNumber(a) : null;
    return n != null && Math.abs(n - q.answer) <= q.tolerance + 1e-12;
  }
  if (q.type === 'blank') return typeof a === 'string' && !!a.trim() && judgeBlank(a, q.answer, q.accept || [], q.q).catch(() => false);
  return false;
}

/**
 * The answer area. `tried`: answers already given and wrong (shown red and set aside); `right`: the right answer once
 * the person has found it (shown green). Nothing else is ever marked: the right answer isn't revealed.
 */
function Answers({ s, answer, setAnswer, tried, right, locked }: { s: Shown; answer: Ans; setAnswer(a: Ans): void; tried: Ans[]; right: Ans | null; locked: boolean }) {
  const q = s.q;
  const wasTried = (a: Ans) => tried.some((t) => JSON.stringify(t) === JSON.stringify(a));
  if (q.type === 'mc' || q.type === 'multi')
    return (
      <div className="st-choices ms-choices">
        {s.order.map((orig, pos) => {
          const on = q.type === 'mc' ? answer === pos : Array.isArray(answer) && answer.includes(pos);
          const bad = q.type === 'mc' && wasTried(pos);
          const good = q.type === 'mc' ? right === pos : Array.isArray(right) && right.includes(pos);
          return (
            <button
              key={pos}
              className={`st-choice ${on && !good ? 'on' : ''} ${good ? 'correct' : ''} ${bad ? 'incorrect' : ''}`}
              disabled={locked || bad}
              onClick={() => (q.type === 'mc' ? setAnswer(pos) : setAnswer(on ? ((answer as number[]) || []).filter((x) => x !== pos) : [...((answer as number[]) || []), pos]))}
            >
              <span className="st-letter">{String.fromCharCode(65 + pos)}</span>
              <span>
                <MathText text={q.choices[orig]} />
              </span>
            </button>
          );
        })}
        {q.type === 'multi' && !locked && <div className="muted st-hint">Select all that apply.</div>}
      </div>
    );
  if (q.type === 'tf')
    return (
      <div className="st-choices row ms-choices">
        {[true, false].map((v) => (
          <button key={String(v)} className={`st-choice ${answer === v && right !== v ? 'on' : ''} ${right === v ? 'correct' : ''} ${wasTried(v) ? 'incorrect' : ''}`} disabled={locked || wasTried(v)} onClick={() => setAnswer(v)}>
            {v ? 'True' : 'False'}
          </button>
        ))}
      </div>
    );
  if (q.type === 'num' || q.type === 'blank')
    return (
      <div className="ms-typed">
        <div className="st-num-in">
          <input value={typeof answer === 'string' ? answer : ''} onChange={(e) => setAnswer(e.target.value)} placeholder={q.type === 'num' ? 'Your answer' : 'A word or two'} disabled={locked} inputMode={q.type === 'num' ? 'decimal' : undefined} autoCapitalize="off" spellCheck={false} aria-label="Your answer" />
          {q.type === 'num' && q.unit && <span className="muted">{q.unit}</span>}
          {right != null && <Check size={16} className="ms-ok" />}
        </div>
        {tried.length > 0 && (
          <div className="ms-tried">
            Not {tried.map((t) => `“${String(t)}”`).join(', not ')}
          </div>
        )}
      </div>
    );
  return null;
}

// ---------- Learn ----------
type Phase = 'ask' | 'checking' | 'right' | 'learn' | 'found';

export function MasteryLearn({ route, onClose }: { route: Extract<MasteryRoute, { kind: 'learn' }>; onClose(): void }) {
  const { courseId, label, sub, review } = route;
  const [data, setData] = useState<LearnData | null | undefined>(undefined);
  const [locked, setLocked] = useState(false);
  const batchRef = useRef<ReturnType<typeof createBatch<MasteryItem>> | null>(null);
  const [turn, setTurn] = useState<Turn<MasteryItem> | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [answer, setAnswer] = useState<Ans>(null);
  const [tried, setTried] = useState<Ans[]>([]);
  const [phase, setPhase] = useState<Phase>('ask');
  const [side, setSide] = useState(false);
  const [why, setWhy] = useState(false);
  const [progress, setProgress] = useState<MasterySub[]>([]);
  const [testReady, setTestReady] = useState(false);
  const [waiting, setWaiting] = useState<string[]>([]);
  const [count, setCount] = useState({ right: 0, asked: 0 });

  const begin = (t: Turn<MasteryItem> | null) => {
    setTurn(t);
    setShown(t ? show(t.q as MasteryVariant) : null);
    setAnswer(null);
    setTried([]);
    setPhase('ask');
    setWhy(false);
    setSide(false);
    setWaiting(batchRef.current?.waiting() || []);
    document.querySelector('.st-main')?.scrollTo({ top: 0 });
  };
  useEffect(() => {
    let live = true;
    api.scholar.mastery.learn(courseId, label, sub, review).then((d) => {
      if (!live) return;
      if (d && 'locked' in d) return setLocked(true);
      setData(d);
      if (!d) return;
      setProgress(d.progress);
      setTestReady(d.testReady);
      batchRef.current = createBatch(d.items, { spacing: d.settings.spacing });
      begin(batchRef.current.next());
    }, () => live && setData(null));
    return () => {
      live = false;
    };
  }, [courseId, label, sub, review]);
  // New questions written in the background: the items waiting for one get their turn.
  useEffect(() => {
    const off = api.scholar.onChanged(async () => {
      const b = batchRef.current;
      if (!b || !b.waiting().length) return;
      const more = await api.scholar.mastery.more(courseId, b.waiting());
      for (const [id, vs] of Object.entries(more)) b.supply(id, vs);
      setWaiting(b.waiting());
      setTurn((cur) => {
        if (cur) return cur;
        const t = b.next();
        if (t) setTimeout(() => begin(t));
        return cur;
      });
    });
    return off;
  }, [courseId]);

  const item = turn?.item;
  const check = async () => {
    if (!shown || !turn || !given(answer)) return;
    const was = phase;
    setPhase('checking');
    const ok = await gradeAnswer(shown, answer);
    if (was === 'ask') {
      // The first answer to this question is the one that counts.
      const outcome = ok ? 'right' : 'missed';
      batchRef.current?.answer(outcome);
      setCount((c) => ({ right: c.right + (ok ? 1 : 0), asked: c.asked + 1 }));
      api.scholar.mastery.answer(courseId, turn.item.id, turn.q.k, outcome).then((r) => {
        if (!r) return;
        setProgress(r.progress);
        setTestReady(r.testReady);
      });
      if (ok) return setPhase('right');
      setTried([answer]);
      setAnswer(null);
      setSide(true);
      return setPhase('learn');
    }
    // After a miss: found it (marked, doesn't count), or another wrong one set aside.
    if (ok) {
      api.scholar.mastery.answer(courseId, turn.item.id, turn.q.k, 'retry');
      return setPhase('found');
    }
    setTried((t) => [...t, answer]);
    setAnswer(null);
    setPhase('learn');
  };
  const dontKnow = () => {
    if (!turn || phase !== 'ask') return;
    batchRef.current?.answer('missed');
    setCount((c) => ({ ...c, asked: c.asked + 1 }));
    api.scholar.mastery.answer(courseId, turn.item.id, turn.q.k, 'missed').then((r) => r && (setProgress(r.progress), setTestReady(r.testReady)));
    setAnswer(null);
    setSide(true);
    setPhase('learn');
  };
  const next = () => begin(batchRef.current?.next() || null);
  const latest = useRef({ phase, check, next, ok: given(answer) });
  latest.current = { phase, check, next, ok: given(answer) };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.shiftKey) return;
      const l = latest.current;
      if (l.phase === 'right' || l.phase === 'found') (e.preventDefault(), l.next());
      else if ((l.phase === 'ask' || l.phase === 'learn') && l.ok) (e.preventDefault(), l.check());
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  if (locked)
    return (
      <div className="ms-empty">
        <Lock size={20} />
        <p>This chapter is locked: pass the chapter before it first.</p>
        <button className="btn" onClick={onClose}>
          Back to the class
        </button>
      </div>
    );
  if (data === undefined) return <div className="spinner" />;
  if (!data) return <div className="ms-empty">Kea couldn’t open this chapter.</div>;
  const subs = progress.filter((s) => !s.implicit && (!sub || s.id === sub));
  const chapterPct = progress.reduce((n, s) => n + s.mastered, 0) / Math.max(1, progress.reduce((n, s) => n + s.total, 0));
  const b = batchRef.current;
  const done = !turn && b?.done();
  const waitingTerms = data.items.filter((i) => waiting.includes(i.id)).map((i) => i.kw.term);
  const learning = phase === 'learn' || phase === 'found' || (phase === 'checking' && tried.length > 0);
  return (
    <div className={`ms-learn ${side && item ? 'with-side' : ''}`}>
      <div className="ms-col">
        <div className="ms-head">
          <div className="ms-head-title">
            <b>
              {data.label}: {data.title}
            </b>
            <span className="muted">
              {review ? 'Review: new questions on what you’ve mastered' : `${Math.round(chapterPct * 100)}% of the chapter mastered`}
              {b ? ` · ${b.left()} to go` : ''}
            </span>
          </div>
          {subs.length > 0 && (
            <div className="ms-head-subs">
              {subs.map((s) => (
                <div key={s.id} className={`ms-head-sub ${item?.sub === s.id ? 'on' : ''}`} title={`${s.title}: ${s.mastered} of ${s.total} mastered`}>
                  <span>{s.title}</span>
                  <Bar value={s.pct} />
                </div>
              ))}
            </div>
          )}
          {!subs.length && (
            <div className="ms-head-subs one">
              <Bar value={chapterPct} />
            </div>
          )}
        </div>

        {turn && shown && item ? (
          <div className={`st-q ms-q ${phase === 'right' ? 'right' : phase === 'found' ? 'found' : learning ? 'help' : ''}`}>
            <div className="ms-q-tags">
              {/* (The keyword only once answered: on a "what is this?" question it would give the answer away.) */}
              {(learning || phase === 'right') && <span className="ms-tag">{item.kw.term}</span>}
              <span className="ms-tag soft">{item.typeLabel}</span>
              {item.subTitle && !progress.find((s) => s.id === item.sub)?.implicit && <span className="muted ms-q-sub">{item.subTitle}</span>}
              {turn.again && <span className="ms-tag again">Back again: a new question</span>}
            </div>
            <div className="st-q-head">
              <div className="st-stem">
                <MathText text={shown.q.q} />
                <StudyImage src={(shown.q as any).image} credit={(shown.q as any).image_credit} />
              </div>
              {phase === 'ask' && (
                <button className="st-idk" onClick={dontKnow} title="Learn it now: the sidebar teaches it, and a new question on it comes back later">
                  <HelpCircle size={15} /> I don’t know
                </button>
              )}
            </div>
            <Answers s={shown} answer={answer} setAnswer={(a) => phase !== 'right' && phase !== 'found' && setAnswer(a)} tried={tried} right={phase === 'right' || phase === 'found' ? answer : null} locked={phase === 'right' || phase === 'found' || phase === 'checking'} />
            {phase === 'right' && (
              <div className="ms-verdict right">
                <CheckCircle2 size={16} />
                <b>Right.</b>
                {shown.q.explain && (
                  <button className="link-btn sm" onClick={() => setWhy(!why)}>
                    {why ? 'Hide why' : 'Show why'}
                  </button>
                )}
              </div>
            )}
            {phase === 'right' && why && shown.q.explain && (
              <div className="ms-why">
                <MathText text={shown.q.explain} />
              </div>
            )}
            {learning && phase !== 'found' && (
              <div className="ms-verdict help">
                <Lightbulb size={16} />
                <span>
                  {tried.length ? 'Not that one. ' : ''}Read the lesson, then pick the answer you think is right. It won’t count yet: a new question on <b>{item.kw.term}</b> comes back in a few questions.
                </span>
              </div>
            )}
            {phase === 'found' && (
              <>
                <div className="ms-verdict found">
                  <Check size={16} />
                  <span>
                    That’s it. This one doesn’t count; get the new question on <b>{item.kw.term}</b> right when it comes back and it’s mastered.
                  </span>
                </div>
                {shown.q.explain && (
                  <div className="ms-why">
                    <MathText text={shown.q.explain} />
                  </div>
                )}
              </>
            )}
            <div className="ms-q-foot">
              {learning && !side && (
                <button className="btn sm" onClick={() => setSide(true)}>
                  <Lightbulb size={13} /> Open the lesson
                </button>
              )}
              <span className="grow" />
              {(phase === 'ask' || phase === 'learn' || phase === 'checking') && (
                <>
                  {phase === 'learn' && (
                    <button className="btn" onClick={next}>
                      Skip for now
                    </button>
                  )}
                  <button className="btn primary" disabled={!given(answer) || phase === 'checking'} onClick={check}>
                    {phase === 'checking' ? <Loader2 size={14} className="spin" /> : null} Check
                  </button>
                </>
              )}
              {(phase === 'right' || phase === 'found') && (
                <button className="btn primary" onClick={next} autoFocus>
                  Next <ArrowRight size={14} />
                </button>
              )}
            </div>
          </div>
        ) : done ? (
          <div className="ms-empty ms-finished">
            <Trophy size={22} />
            <h3>{review ? 'Review done.' : count.asked ? 'Everything here is mastered.' : 'Nothing left to learn here.'}</h3>
            {count.asked > 0 && (
              <p className="muted">
                {count.right} of {count.asked} right on the first try this time.
              </p>
            )}
            <div className="ms-finished-btns">
              {testReady && (
                <button className="btn primary" onClick={() => openMastery({ kind: 'test', courseId, label })}>
                  Take the {label} test
                </button>
              )}
              <button className="btn" onClick={onClose}>
                Back to the class
              </button>
            </div>
          </div>
        ) : (
          <div className="ms-empty">
            <Loader2 size={20} className="spin" />
            <p>
              {waitingTerms.length ? `Writing new questions on ${waitingTerms.slice(0, 3).join(', ')}${waitingTerms.length > 3 ? ` and ${waitingTerms.length - 3} more` : ''}…` : 'Writing this chapter’s questions…'} They appear here by themselves; it usually takes a minute.
            </p>
            <button className="btn" onClick={onClose}>
              Back to the class
            </button>
          </div>
        )}
      </div>
      {side && item && <LearnSide courseId={courseId} label={label} item={item} summary={data.summary} onClose={() => setSide(false)} />}
    </div>
  );
}

/** The learn sidebar: the keyword's teaching note (never this question's answer), and the chapter's notes one tap away. */
function LearnSide({ courseId, label, item, summary, onClose }: { courseId: string; label: string; item: MasteryItem; summary: string; onClose(): void }) {
  const [notes, setNotes] = useState<string | null | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    setOpen(false);
    // (In a narrow window the lesson sits under the question: brought into view, never left below the fold.)
    const el = ref.current;
    const col = el?.previousElementSibling as HTMLElement | null;
    const main = el?.closest('.st-main') as HTMLElement | null;
    if (el && col && main && el.offsetTop > col.offsetTop + 40) {
      // (Its top about a third of the way down, so the answers stay in sight above it where there's room.)
      const top = el.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop;
      if (top > main.scrollTop + main.clientHeight * 0.6) main.scrollTo({ top: top - main.clientHeight * 0.35, behavior: 'smooth' });
    }
  }, [item.id]);
  const read = () => {
    setOpen(!open);
    if (notes === undefined) api.scholar.ownClass.notes(courseId, label).then(setNotes, () => setNotes(null));
  };
  return (
    <aside className="ms-side" aria-label="Learn" ref={ref}>
      <div className="ms-side-head">
        <Lightbulb size={15} />
        <b>Learn: {item.kw.term}</b>
        <span className="grow" />
        <button className="icon-btn sm" onClick={onClose} title="Close the lesson">
          <X size={15} />
        </button>
      </div>
      <div className="ms-side-body">
        <div className="muted ms-side-sub">
          {item.subTitle} · {item.typeLabel}
        </div>
        {item.kw.teach ? <LessonText className="ms-teach" text={item.kw.teach} /> : <p className="ms-teach">{summary || 'This keyword has no lesson yet: read the chapter’s notes below.'}</p>}
        <div className="ms-side-tip">Take your time, then pick the answer you think is right. A new question on this comes back later; get that one right first try and it counts.</div>
        <button className="btn sm" onClick={read}>
          <BookOpen size={13} /> {open ? 'Close the chapter notes' : 'Read the chapter notes'}
        </button>
        {open && (notes === undefined ? <div className="spinner" /> : notes ? <LessonText className="ms-notes" text={notes} /> : <p className="muted">No notes for this chapter.</p>)}
      </div>
    </aside>
  );
}

// ---------- The chapter test ----------
export function MasteryTest({ route, onClose }: { route: Extract<MasteryRoute, { kind: 'test' }>; onClose(): void }) {
  const { courseId, label } = route;
  const [t, setT] = useState<TestData | null | undefined>(undefined);
  const [state, setState] = useState<'locked' | 'writing' | null>(null);
  const [shown, setShown] = useState<Shown[]>([]);
  const [answers, setAnswers] = useState<Ans[]>([]);
  const [cur, setCur] = useState(0);
  const [grading, setGrading] = useState(false);
  const [result, setResult] = useState<MasteryResult | null>(null);
  const load = () =>
    api.scholar.mastery.test(courseId, label).then((r) => {
      if (!r) return setT(null);
      if ('locked' in r) return setState('locked');
      if ('short' in r) return setState('writing');
      setState(null);
      setT(r);
      setShown(r.questions.map((x) => show(x.q)));
      setAnswers(r.questions.map(() => null));
      setCur(0);
    }, () => setT(null));
  useEffect(() => {
    load();
  }, [courseId, label]);
  useEffect(() => (state === 'writing' ? api.scholar.onChanged(load) : undefined), [state]);
  const finish = async () => {
    if (!t) return;
    setGrading(true);
    const rights = await Promise.all(shown.map((s, i) => (given(answers[i]) ? gradeAnswer(s, answers[i]) : Promise.resolve(false))));
    const r = await api.scholar.mastery.testDone(
      courseId,
      label,
      t.questions.map((x, i) => ({ item: x.item, k: x.q.k, right: rights[i] }))
    );
    setGrading(false);
    setResult(r);
    document.querySelector('.st-main')?.scrollTo({ top: 0 });
  };
  if (state === 'locked')
    return (
      <div className="ms-empty">
        <Lock size={20} />
        <p>The {label} test opens when everything in the chapter is mastered.</p>
        <button className="btn" onClick={onClose}>
          Back to the class
        </button>
      </div>
    );
  if (state === 'writing')
    return (
      <div className="ms-empty">
        <Loader2 size={20} className="spin" />
        <p>Writing fresh questions for your test (it never repeats one you’ve seen). It opens here by itself; it usually takes a minute.</p>
        <button className="btn" onClick={onClose}>
          Back to the class
        </button>
      </div>
    );
  if (t === undefined) return <div className="spinner" />;
  if (!t) return <div className="ms-empty">Kea couldn’t open this test.</div>;
  if (result) return <TestResult r={result} title={t.title} courseId={courseId} onClose={onClose} />;
  const x = t.questions[cur];
  const s = shown[cur];
  const answered = answers.filter(given).length;
  const last = cur === t.questions.length - 1;
  return (
    <div className="ms-testwrap">
      <div className="ms-head">
        <div className="ms-head-title">
          <b>
            {label} test: {t.title}
          </b>
          <span className="muted">
            {t.questions.length} questions over the whole chapter · {t.passMark}% to pass · answers are checked at the end
          </span>
        </div>
        <div className="st-dots" role="tablist">
          {t.questions.map((_, i) => (
            <button key={i} className={`${i === cur ? 'cur' : ''} ${given(answers[i]) ? 'answered' : ''}`} onClick={() => setCur(i)} aria-label={`Question ${i + 1}`} />
          ))}
        </div>
      </div>
      <div className="st-q ms-q">
        <div className="ms-q-tags">
          <span className="st-num">{cur + 1}</span>
          <span className="muted ms-q-sub">{x.subTitle}</span>
        </div>
        <div className="st-q-head">
          <div className="st-stem">
            <MathText text={s.q.q} />
            <StudyImage src={(s.q as any).image} credit={(s.q as any).image_credit} />
          </div>
        </div>
        <Answers key={cur} s={s} answer={answers[cur]} setAnswer={(a) => setAnswers((p) => p.map((v, i) => (i === cur ? a : v)))} tried={[]} right={null} locked={grading} />
        <div className="ms-q-foot">
          {cur > 0 && (
            <button className="btn" onClick={() => setCur(cur - 1)}>
              <ArrowLeft size={14} /> Back
            </button>
          )}
          <span className="grow" />
          <span className="muted ms-answered">
            {answered} of {t.questions.length} answered
          </span>
          {!last ? (
            <button className="btn primary" onClick={() => setCur(cur + 1)}>
              {given(answers[cur]) ? 'Next' : 'Skip'} <ArrowRight size={14} />
            </button>
          ) : (
            <button className="btn primary" disabled={grading} onClick={finish}>
              {grading ? <Loader2 size={14} className="spin" /> : null} Finish and see my score
            </button>
          )}
        </div>
      </div>
      {answered === t.questions.length && !last && (
        <div className="ms-finish-early">
          <button className="btn sm primary" disabled={grading} onClick={finish}>
            Finish and see my score
          </button>
        </div>
      )}
    </div>
  );
}

function TestResult({ r, title, courseId, onClose }: { r: MasteryResult; title: string; courseId: string; onClose(): void }) {
  return (
    <div className={`ms-result ${r.passed ? 'passed' : 'failed'}`}>
      <div className="ms-result-top">
        <div className="ms-result-big">{r.pct}%</div>
        <div>
          <h3>{r.passed ? `Passed: ${r.label} is done.` : `Not yet: ${r.passMark}% opens the next chapter.`}</h3>
          <div className="muted">
            {r.score} of {r.total} right on the {r.label} test ({title}).
          </div>
        </div>
      </div>
      {r.missed.length > 0 && (
        <div className="ms-result-block">
          <b>{r.passed ? 'Worth another look' : 'Missed'}</b>
          <div className="ms-chips">
            {r.missed.map((k) => (
              <span key={k} className="ms-tag">
                {k}
              </span>
            ))}
          </div>
        </div>
      )}
      {!r.passed && (
        <div className="ms-result-block">
          <b>What happens now</b>
          {r.implicit ? (
            <p>A question in this chapter was missed, so the whole chapter goes back to 0%. Learn it again with new questions; when it’s all mastered, the test opens again with new questions too.</p>
          ) : (
            <p>
              Every part with a missed question goes back to 0%: <b>{r.reset.map((s) => s.title).join(', ')}</b>.{' '}
              {r.kept.length ? (
                <>
                  The parts you got all right keep their progress: {r.kept.map((s) => s.title).join(', ')}.{' '}
                </>
              ) : null}
              Learn the reset parts again with new questions; then the test opens again.
            </p>
          )}
        </div>
      )}
      <div className="ms-finished-btns">
        {r.passed && r.next ? (
          <button className="btn primary" onClick={() => openMastery({ kind: 'learn', courseId, label: r.next!, sub: null, review: false })}>
            Start {r.next} <ArrowRight size={14} />
          </button>
        ) : !r.passed ? (
          <button className="btn primary" onClick={() => openMastery({ kind: 'learn', courseId, label: r.label, sub: r.reset.length === 1 && !r.implicit ? r.reset[0].id : null, review: false })}>
            <RotateCcw size={14} /> Learn it again
          </button>
        ) : null}
        <button className="btn" onClick={onClose}>
          Back to the class
        </button>
      </div>
    </div>
  );
}

/** The study area's body for a mastery id. */
export function MasteryView({ id, onClose }: { id: string; onClose(): void }) {
  const r = useMemo(() => parseMasteryId(id), [id]);
  if (!r) return null;
  return r.kind === 'test' ? <MasteryTest key={id} route={r} onClose={onClose} /> : <MasteryLearn key={id} route={r} onClose={onClose} />;
}
