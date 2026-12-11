// Made-by-you classes, studied by mastery (electron/scholar/mastery.cjs; Kea Suite memory/mastery-classes.md):
//   MasteryMap   on the class page: chapters and subchapters with their four-colour bars (MasteryBar.tsx), locks,
//                tests, cumulative reviews, the pace, and Continue. Linear: subchapters open in order, nothing skipped.
//   MasteryLearn one subchapter, one question at a time, concepts in building order (src/lib/masteryQueue.ts). Right
//                first try: "Right." and on. "I don't know" or a wrong pick: the answer is NOT shown; the Teach panel
//                (Teach.tsx TeachStage, the one real Study uses, follow-ups and all) opens beside the question with a
//                lesson on the concept, never on this question; the person can then find the right answer (marked,
//                but it doesn't count: the item is "assisted") and a fresh question on it comes back a few questions
//                later.
//   MasteryExam  the chapter test (15 fresh questions over the whole chapter, 80% opens the next chapter; a fail sends
//                the subchapters with a miss back to 0%) and the cumulative review (20 fresh questions over every
//                chapter so far, older ones weighted more, 80% to continue; a fail sends only the missed items back).
//                Answers are checked at the end.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, Check, CheckCircle2, HelpCircle, Layers, Lightbulb, Loader2, Lock, Play, RotateCcw, Target, Trophy, X } from 'lucide-react';
import { api, Marks4, MasteryWrite, MasteryChapter, MasteryItem, MasteryLearn as LearnData, MasteryMap as MapData, MasteryNext, MasteryResult, MasteryReviewInfo, MasteryReviewResult, MasterySub, MasteryTestQuestion, MasteryVariant, ScholarCourseDetail } from '../../lib/api';
import { conceptSubject, createBatch, Turn } from '../../lib/masteryQueue';
import { useScholar } from './scholarStore';
import { MathText } from './MathText';
import { LessonText } from './lesson/LessonText';
import { StudyImage } from './StudyImage';
import { judgeBlank } from '../../lib/blank';
import { parseNumber } from './Study';
import { openSettings } from '../../lib/settings';
import { TeachStage } from './Teach';
import { MasteryBar, MasteryLegend } from './MasteryBar';
import '../../styles/mastery.css';

// ---------- Where the study area goes ----------
export type MasteryRoute =
  | { kind: 'learn'; courseId: string; label: string; sub: string | null; review: boolean }
  | { kind: 'test'; courseId: string; label: string }
  | { kind: 'review'; courseId: string; id: string };
const enc = encodeURIComponent;
export function masteryId(r: MasteryRoute) {
  if (r.kind === 'learn') return `mastery:learn:${enc(r.courseId)}:${enc(r.label)}:${enc(r.sub || '')}:${r.review ? 1 : 0}`;
  if (r.kind === 'review') return `mastery:review:${enc(r.courseId)}:${enc(r.id)}`;
  return `mastery:test:${enc(r.courseId)}:${enc(r.label)}`;
}
export function parseMasteryId(id: string): MasteryRoute | null {
  const p = id.split(':');
  if (p[0] !== 'mastery') return null;
  const d = (s?: string) => decodeURIComponent(s || '');
  if (p[1] === 'learn') return { kind: 'learn', courseId: d(p[2]), label: d(p[3]), sub: d(p[4]) || null, review: p[5] === '1' };
  if (p[1] === 'test') return { kind: 'test', courseId: d(p[2]), label: d(p[3]) };
  if (p[1] === 'review') return { kind: 'review', courseId: d(p[2]), id: d(p[3]) };
  return null;
}
export const openMastery = (r: MasteryRoute) => useScholar.getState().set({ study: masteryId(r) });
export const masteryTitle = (r: MasteryRoute) => (r.kind === 'test' ? `${r.label} test` : r.kind === 'review' ? r.id.replace(/^Review/, 'Cumulative review') : `${r.label}${r.review ? ' · review' : ''}`);

const pctText = (p: number) => `${Math.round(p * 100)}%`;
const dayText = (s: string) => new Date(`${s}T12:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const short = (label: string) => label.replace(/^Chapter\s+/, 'Ch ');
/** "Ch 1–3" for a review's chapters. */
const range = (labels: string[]) => (labels.length > 1 ? `Ch ${labels[0].replace(/^Chapter\s+/, '')}–${labels[labels.length - 1].replace(/^Chapter\s+/, '')}` : labels.map(short).join(''));
/** A bar's counts; an older Kea's map has only mastered of total (the rest grey). */
const marksOf = (x: { mastered: number; total: number; marks?: Marks4 }): Marks4 => x.marks || { m: x.mastered, a: 0, x: 0, n: Math.max(0, x.total - x.mastered) };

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
  if (n.kind === 'review') return `Take ${reviewName(n.id)}`;
  const ch = m.chapters.find((c) => c.label === n.label);
  const sub = ch?.subchapters.find((s) => s.id === n.sub);
  if (n.review) return `Master the missed questions: ${n.label}${sub && !sub.implicit ? ` · ${sub.title}` : ''}`;
  return `Continue: ${n.label}${sub && !sub.implicit ? ` · ${sub.title}` : ''}`;
}
const reviewName = (id: string) => id.replace(/^Review/, 'cumulative review');
const goNext = (courseId: string, n: MasteryNext) => {
  if (!n || n.kind === 'done') return;
  if (n.kind === 'test') return openMastery({ kind: 'test', courseId, label: n.label });
  if (n.kind === 'review') return openMastery({ kind: 'review', courseId, id: n.id });
  openMastery({ kind: 'learn', courseId, label: n.label, sub: n.sub, review: false });
};

// ---------- When new questions can't be written here (H2, M3: audit 2026-12-11) ----------
/** Whether the screen should say why instead of waiting: nothing can be written here, or the last try failed. */
const blocked = (w?: MasteryWrite | null) => !!w && (!w.can || (!!w.error && !w.writing));
/** The write state, kept current as things change (a build continuing, own AI set up). */
function useWrite(courseId: string, first?: MasteryWrite) {
  const [w, setW] = useState<MasteryWrite | undefined>(first);
  useEffect(() => setW(first), [first]);
  useEffect(() => {
    if (!api.scholar.mastery.write) return;
    const load = () => api.scholar.mastery.write?.(courseId).then(setW, () => {});
    return api.scholar.onChanged(load);
  }, [courseId]);
  return w;
}
/** Why new questions aren't coming, in plain words, with the way forward. */
export function CantWrite({ courseId, write, labels }: { courseId: string; write: MasteryWrite; labels: string[] }) {
  const [asked, setAsked] = useState('');
  const [busy, setBusy] = useState(false);
  if (write.why === 'otherPc') {
    const pc = write.madeOn || 'the computer that made it';
    return (
      <div className="ms-note warn" data-testid="ms-cant-write">
        <p>New questions for this class are written on the PC that made it ({pc}). Open Kea there once and they’re written for you; they then show here.</p>
        {write.ask && !asked && (
          <button
            className="btn sm"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const r = await api.scholar.mastery.ask?.(courseId, labels).catch(() => null);
              setBusy(false);
              setAsked(r?.asked ? ('online' in r && r.online ? `Asked ${pc}. The questions show here once it has written them.` : `Asked ${pc}. It writes them the next time it’s on.`) : `${pc} couldn’t be asked from here. Open Kea there.`);
            }}
          >
            Ask {pc} to write them
          </button>
        )}
        {asked && <p className="muted">{asked}</p>}
      </div>
    );
  }
  if (write.why === 'noAi')
    return (
      <div className="ms-note warn" data-testid="ms-cant-write">
        <p>{write.text || 'New questions for this class are written by your own AI (your Claude plan, your own Anthropic key, or with Kea Plus any AI you connect), which isn’t set up on this computer.'}</p>
        <button className="btn sm" onClick={() => openSettings(write.text ? 'connections' : 'assistant')}>
          Set up your own AI
        </button>
      </div>
    );
  if (write.why === 'stopped')
    return (
      <div className="ms-note warn" data-testid="ms-cant-write">
        <p>Making this class stopped before these questions were written.{write.error ? ` ${write.error}` : ''}</p>
        <button
          className="btn sm"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await api.scholar.ownClass.continue(write.buildId).catch(() => false);
            setBusy(false);
          }}
        >
          Continue making the class
        </button>
      </div>
    );
  return (
    <div className="ms-note warn" data-testid="ms-cant-write">
      <p>The last try to write new questions didn’t work: {write.error} They’re asked for again when you come back to this chapter.</p>
    </div>
  );
}

const BUILD_STATE: Record<string, string> = { stopped: 'Making your class stopped.', failed: 'Making your class didn’t finish.', 'needs-ai': 'Making your class needs your own AI.' };

export function MasteryMap({ c }: { c: ScholarCourseDetail }) {
  const m = useMap(c.id);
  const write = useWrite(c.id, m?.write);
  if (!m) return null;
  if (m.making) {
    // (What the build is really doing: a stopped or failed one says so, with Continue. M3.)
    const b = m.build;
    const halted = !!b && !!BUILD_STATE[b.status];
    return (
      <section className="ms-map">
        <div className="ms-map-head">
          <h2 className="sch-h2">Your path</h2>
        </div>
        {halted ? (
          <div className="ms-note warn">
            <p>
              {BUILD_STATE[b!.status]} {b!.error || ''}
            </p>
            <button className="btn sm" onClick={() => (b!.status === 'needs-ai' ? openSettings('assistant') : void api.scholar.ownClass.continue(b!.id))}>
              {b!.status === 'needs-ai' ? 'Set up your own AI' : 'Continue making the class'}
            </button>
          </div>
        ) : (
          <div className="muted ms-note">
            <Loader2 size={14} className="spin" /> Your class is still being made. Its chapters show here once the first chapter’s questions are written.
          </div>
        )}
      </section>
    );
  }
  const n = m.next;
  const s = m.settings;
  const every = s?.reviewEvery ?? 0;
  return (
    <section className="ms-map">
      <div className="ms-map-head">
        <div className="ms-map-title">
          <h2 className="sch-h2">Your path</h2>
          <span className="muted">
            In order: master every question kind for each concept, one subchapter after another, then pass the chapter test{s ? ` (${s.testSize} questions, ${s.passMark}%)` : ''} to open the next chapter.
            {every ? ` Every ${every} chapters, a cumulative review of everything so far.` : ''}
          </span>
        </div>
        {n && n.kind !== 'done' ? (
          <button className="btn primary ms-continue" onClick={() => goNext(c.id, n)}>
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
              Next target: {m.pace.next.review ? m.pace.next.label.toLowerCase() : `the ${m.pace.next.label} test`} by {dayText(m.pace.next.date)}.
            </span>
          )}
          <span className="muted">Targets keep your pace; nothing locks by date.</span>
        </div>
      )}
      {write ? (
        blocked(write) && (write.why === 'stopped' || m.chapters.some((ch) => ch.unlocked && !ch.test.passed && !ch.written)) && <CantWrite courseId={c.id} write={write} labels={m.chapters.filter((ch) => ch.unlocked && !ch.written).map((ch) => ch.label)} />
      ) : (
        m.ai === false &&
        m.chapters.some((ch) => ch.unlocked && !ch.written) && (
          <div className="ms-note warn">
            New questions are written by your own AI, which isn’t set up.{' '}
            <button className="link-btn" onClick={() => openSettings('assistant')}>
              Set up your own AI
            </button>
          </div>
        )
      )}
      <MasteryLegend className="ms-legend" />
      <ol className="ms-chapters">
        {m.chapters.map((ch, i) => (
          <MapChapter key={ch.label} courseId={c.id} ch={ch} prev={m.chapters[i - 1]} writing={!!m.writing} current={!!n && n.kind !== 'done' && n.kind !== 'review' && n.label === ch.label} testSize={s?.testSize ?? 15} passMark={s?.passMark ?? 80} />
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
  const marks = marksOf(ch);
  const unfinished = ch.pct < 1;
  const prevReview = prev?.review && !prev.review.passed ? prev.review : null;
  return (
    <>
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
            {ch.unlocked && unfinished && (
              <button className="btn sm" onClick={() => learn(null)} title="Starts at the first subchapter you haven’t finished">
                {ch.mastered ? 'Continue' : 'Start'}
              </button>
            )}
            {ch.unlocked && ch.mastered > 0 && !unfinished && (
              <button className="btn sm" onClick={() => learn(null, true)} title="Go over questions on what you’ve mastered (new questions; misses count)">
                <RotateCcw size={13} /> Review
              </button>
            )}
          </div>
          {!ch.unlocked ? (
            <>
              <div className="muted ms-ch-lock">{prevReview ? `Locked: pass ${reviewName(prevReview.id)} to open it.` : `Locked: pass the ${prev?.label || 'previous chapter'} test to open it.`}</div>
              {ch.total > 0 && <MasteryBar className="ms-ch-mbar" label={ch.label} unit="items" marks={marks} />}
            </>
          ) : (
            <>
              <div className="ms-ch-bar">
                <MasteryBar label={ch.label} unit="items" marks={marks} />
                <span className="ms-pct">{pctText(ch.pct)}</span>
              </div>
              {!ch.written && !passed && (
                <div className="muted ms-ch-note">
                  {writing ? <Loader2 size={12} className="spin" /> : null} {writing ? 'Its questions are being written…' : 'Its questions are written when you start it.'}
                </div>
              )}
              {subs.length > 0 && (
                <div className="ms-subs">
                  {subs.map((s, si) => {
                    const open = s.open !== false;
                    return (
                      <button
                        key={s.id}
                        className={`ms-sub ${open ? '' : 'locked'}`}
                        onClick={() => learn(s.id)}
                        disabled={!open || (passed && s.pct === 1)}
                        title={open ? `${s.title}: ${s.mastered} of ${s.total} mastered` : `Opens when “${subs[si - 1]?.title || 'the subchapter before it'}” is mastered`}
                      >
                        <span className="ms-sub-name">
                          {!open && <Lock size={11} />} {s.title}
                        </span>
                        <MasteryBar size="sm" label={s.title} unit="items" marks={marksOf(s)} />
                        <span className="ms-pct">{pctText(s.pct)}</span>
                      </button>
                    );
                  })}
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
      {ch.review && <ReviewRow courseId={courseId} r={ch.review} chapterPassed={passed} />}
    </>
  );
}

/** A cumulative review on the path, between the chapters it sits between. */
function ReviewRow({ courseId, r, chapterPassed }: { courseId: string; r: MasteryReviewInfo; chapterPassed: boolean }) {
  const passed = !!r.passed;
  return (
    <li className={`ms-ch ms-review ${passed ? 'passed' : ''} ${r.ready ? 'current' : ''} ${!chapterPassed ? 'locked' : ''}`}>
      <div className="ms-ch-mark" aria-hidden>
        {passed ? <CheckCircle2 size={18} /> : <Layers size={15} />}
      </div>
      <div className="ms-ch-body">
        <div className="ms-ch-top">
          <div className="ms-ch-name">
            <b>{r.title}</b>
            <span className="muted">
              Everything in {range(r.chapters)} · {r.size} questions, older chapters more · {r.passMark}% to continue
              {r.target ? ` · target ${dayText(r.target)}` : ''}
            </span>
          </div>
          {r.ready && (
            <button className="btn sm primary" onClick={() => openMastery({ kind: 'review', courseId, id: r.id })}>
              Take the review
            </button>
          )}
        </div>
        <div className="muted ms-ch-lock">
          {passed
            ? `Passed${r.best != null ? ` · best ${r.best}%` : ''}.`
            : r.ready
              ? `Open now. ${r.tries ? `Last try ${r.last?.pct ?? 0}%; these are new questions.` : 'Pass it to open the next chapter.'}`
              : r.back
                ? `Last try ${r.last?.pct ?? 0}%. ${r.back} missed question${r.back === 1 ? '' : 's'} went back to master again in ${r.chapters.length > 1 ? 'their chapters' : 'its chapter'}; then the review opens with new questions.`
                : `Opens when you pass the ${r.chapters[r.chapters.length - 1]} test. The next chapter opens when you pass it.`}
        </div>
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
  // The lesson asked for on this question (once per question: reopening the panel shows the same one).
  const [ask, setAsk] = useState<{ text: string; at: number } | null>(null);
  const [why, setWhy] = useState(false);
  const [progress, setProgress] = useState<MasterySub[]>([]);
  const [testReady, setTestReady] = useState(false);
  const [next, setNext] = useState<MasteryNext>(null);
  const [waiting, setWaiting] = useState<string[]>([]);
  const [count, setCount] = useState({ right: 0, asked: 0 });
  // (Whether new questions can come at all: never a spinner that waits on nothing. H2.)
  const write = useWrite(courseId, data?.write);

  const begin = (t: Turn<MasteryItem> | null) => {
    setTurn(t);
    setShown(t ? show(t.q as MasteryVariant) : null);
    setAnswer(null);
    setTried([]);
    setPhase('ask');
    setWhy(false);
    setSide(false);
    setAsk(null);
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
      setNext(d.next ?? null);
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
  const after = (r: { progress: MasterySub[]; testReady: boolean; next?: MasteryNext } | null) => {
    if (!r) return;
    setProgress(r.progress);
    setTestReady(r.testReady);
    if (r.next !== undefined) setNext(r.next);
  };
  /** The Teach panel, on the concept (never on this question: it isn't told the question or its answer). */
  const teach = () => {
    setSide(true);
    setAsk((a) => a || { text: '', at: Date.now() });
  };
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
      api.scholar.mastery.answer(courseId, turn.item.id, turn.q.k, outcome).then(after);
      if (ok) return setPhase('right');
      setTried([answer]);
      setAnswer(null);
      teach();
      return setPhase('learn');
    }
    // After a miss: found it (marked, doesn't count: assisted), or another wrong one set aside.
    if (ok) {
      api.scholar.mastery.answer(courseId, turn.item.id, turn.q.k, 'retry').then(after);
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
    api.scholar.mastery.answer(courseId, turn.item.id, turn.q.k, 'missed').then(after);
    setAnswer(null);
    teach();
    setPhase('learn');
  };
  const nextQ = () => begin(batchRef.current?.next() || null);
  const latest = useRef({ phase, check, nextQ, ok: given(answer) });
  latest.current = { phase, check, nextQ, ok: given(answer) };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.shiftKey) return;
      // (Typing in the Teach panel's follow-up box isn't an answer.)
      if ((e.target as HTMLElement | null)?.closest?.('.ms-side')) return;
      const l = latest.current;
      if (l.phase === 'right' || l.phase === 'found') (e.preventDefault(), l.nextQ());
      else if ((l.phase === 'ask' || l.phase === 'learn') && l.ok) (e.preventDefault(), l.check());
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  // (The question goes in only to see whether its answer is the concept's own name: then nothing names the concept until
  // it's found, and Teach covers every choice alike. It's never sent.)
  const subject = useMemo(() => {
    if (!item) return null;
    const others = [...new Map((data?.items || []).filter((i) => i.sub === item.sub).map((i) => [i.kw.id, { term: i.kw.term, teach: i.kw.teach }])).values()];
    return conceptSubject(courseId, data?.code || '', item, label, shown?.q as any, others);
  }, [item?.id, shown?.q.k, courseId, data?.code, label]);
  const named = !!subject?.named;
  const what = named ? 'this' : item?.kw.term;

  if (locked)
    return (
      <div className="ms-empty">
        <Lock size={20} />
        <p>{sub ? 'This subchapter opens when the ones before it are mastered: they’re learned in order.' : 'This chapter is locked: pass the chapter before it (and any cumulative review) first.'}</p>
        <button className="btn" onClick={onClose}>
          Back to the class
        </button>
      </div>
    );
  if (data === undefined) return <div className="spinner" />;
  if (!data) return <div className="ms-empty">Kea couldn’t open this chapter.</div>;
  const here = review ? null : data.sub ?? sub;
  const subs = progress.filter((s) => !s.implicit);
  const chapterMarks = progress.reduce((a, s) => { const m = marksOf(s); return { m: a.m + m.m, a: a.a + m.a, x: a.x + m.x, n: a.n + m.n }; }, { m: 0, a: 0, x: 0, n: 0 });
  const chapterPct = progress.reduce((n, s) => n + s.mastered, 0) / Math.max(1, progress.reduce((n, s) => n + s.total, 0));
  const hereSub = subs.find((s) => s.id === here);
  const b = batchRef.current;
  const done = !turn && b?.done();
  const waitingTerms = data.items.filter((i) => waiting.includes(i.id)).map((i) => i.kw.term);
  const learning = phase === 'learn' || phase === 'found' || (phase === 'checking' && tried.length > 0);
  const nextSub = next?.kind === 'learn' && next.label === label && next.sub && next.sub !== here ? subs.find((s) => s.id === next.sub) : null;
  return (
    <div className={`ms-learn ${side && item ? 'with-side' : ''}`}>
      <div className="ms-col">
        <div className="ms-head">
          <div className="ms-head-title">
            <b>
              {data.label}: {data.title}
              {hereSub ? ` · ${hereSub.title}` : ''}
            </b>
            <span className="muted">
              {review ? 'Review: new questions on what you’ve mastered' : `${Math.round(chapterPct * 100)}% of the chapter mastered`}
              {b ? ` · ${b.left()} to go` : ''}
            </span>
          </div>
          {subs.length > 0 && (
            <div className="ms-head-subs">
              {subs.map((s) => (
                <div key={s.id} className={`ms-head-sub ${(item?.sub ?? here) === s.id ? 'on' : ''} ${s.open === false ? 'locked' : ''}`}>
                  <span>
                    {s.open === false && <Lock size={10} />} {s.title}
                  </span>
                  <MasteryBar size="sm" label={s.title} unit="items" marks={marksOf(s)} />
                </div>
              ))}
            </div>
          )}
          {!subs.length && (
            <div className="ms-head-subs one">
              <MasteryBar size="sm" label={data.label} unit="items" marks={chapterMarks} />
            </div>
          )}
        </div>

        {turn && shown && item ? (
          <div className={`st-q ms-q ${phase === 'right' ? 'right' : phase === 'found' ? 'found' : learning ? 'help' : ''}`}>
            <div className="ms-q-tags">
              {/* (The concept only once answered: on a "what is this?" question it would give the answer away.) */}
              {/* (On a naming question, not until it's found.) */}
              {((learning && !(named && phase !== 'found')) || phase === 'right') && <span className="ms-tag">{item.kw.term}</span>}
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
                <button className="st-idk" onClick={dontKnow} title="Learn it now: Teach explains the concept (not this answer), and a new question on it comes back later">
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
                  {tried.length ? 'Not that one. ' : ''}Read the lesson, then pick the answer you think is right. It won’t count yet: a new question on {named ? 'it' : <b>{what}</b>} comes back in a few questions.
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
                <button className="btn sm" onClick={teach}>
                  <Lightbulb size={13} /> Open the lesson
                </button>
              )}
              <span className="grow" />
              {(phase === 'ask' || phase === 'learn' || phase === 'checking') && (
                <>
                  {phase === 'learn' && (
                    <button className="btn" onClick={nextQ}>
                      Skip for now
                    </button>
                  )}
                  <button className="btn primary" disabled={!given(answer) || phase === 'checking'} onClick={check}>
                    {phase === 'checking' ? <Loader2 size={14} className="spin" /> : null} Check
                  </button>
                </>
              )}
              {(phase === 'right' || phase === 'found') && (
                <button className="btn primary" onClick={nextQ} autoFocus>
                  Next <ArrowRight size={14} />
                </button>
              )}
            </div>
          </div>
        ) : done ? (
          <div className="ms-empty ms-finished">
            <Trophy size={22} />
            <h3>{review ? 'Review done.' : count.asked ? (hereSub ? `${hereSub.title}: everything here is mastered.` : 'Everything here is mastered.') : 'Nothing left to learn here.'}</h3>
            {count.asked > 0 && (
              <p className="muted">
                {count.right} of {count.asked} right on the first try this time.
              </p>
            )}
            <div className="ms-finished-btns">
              {nextSub ? (
                <button className="btn primary" onClick={() => openMastery({ kind: 'learn', courseId, label, sub: nextSub.id, review: false })}>
                  Continue: {nextSub.title} <ArrowRight size={14} />
                </button>
              ) : testReady ? (
                <button className="btn primary" onClick={() => openMastery({ kind: 'test', courseId, label })}>
                  Take the {label} test
                </button>
              ) : next && (next.kind === 'review' || (next.kind === 'learn' && next.review && next.label !== label)) ? (
                <button className="btn primary" onClick={() => goNext(courseId, next)}>
                  {next.kind === 'review' ? `Take ${reviewName(next.id)}` : `Next: the missed questions in ${next.label}`} <ArrowRight size={14} />
                </button>
              ) : null}
              <button className="btn" onClick={onClose}>
                Back to the class
              </button>
            </div>
          </div>
        ) : blocked(write) ? (
          <div className="ms-empty">
            <CantWrite courseId={courseId} write={write!} labels={[label]} />
            <button className="btn" onClick={onClose}>
              Back to the class
            </button>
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
      {side && item && subject && ask && <LearnSide key={subject.k} courseId={courseId} label={label} item={item} subject={subject} ask={ask} onClose={() => setSide(false)} />}
    </div>
  );
}

/**
 * The Teach panel beside the question: Study's own lesson stage (Teach.tsx), with its follow-up box, Different way and
 * Try one, on the concept. What shows first, while the lesson is written: the class's own teaching note for it, and
 * the chapter's notes one tap away. None of it is told the question in front of the student or its answer.
 */
function LearnSide({ courseId, label, item, subject, ask, onClose }: { courseId: string; label: string; item: MasteryItem; subject: ReturnType<typeof conceptSubject>; ask: { text: string; at: number }; onClose(): void }) {
  const [notes, setNotes] = useState<string | null | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    // (In a narrow window the lesson sits under the question: brought into view, never left below the fold.)
    const el = ref.current;
    const col = el?.previousElementSibling as HTMLElement | null;
    const main = el?.closest('.st-main') as HTMLElement | null;
    if (el && col && main && el.offsetTop > col.offsetTop + 40) {
      const top = el.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop;
      if (top > main.scrollTop + main.clientHeight * 0.6) main.scrollTo({ top: top - main.clientHeight * 0.35, behavior: 'smooth' });
    }
  }, [item.id]);
  const read = () => {
    setOpen(!open);
    if (notes === undefined) api.scholar.ownClass.notes(courseId, label).then(setNotes, () => setNotes(null));
  };
  // (A naming question: the panel is about the subchapter and its look-alikes, never the one concept, and shows no
  // concept's teaching note first.)
  const named = !!subject.named;
  const intro = (
    <div className="ms-side-intro">
      <div className="muted ms-side-sub">
        {item.subTitle} · {item.typeLabel}
      </div>
      {named ? <p className="ms-teach muted">How to tell the choices apart, each the same way: the lesson isn’t told which one is right.</p> : item.kw.teach && <LessonText className="ms-teach" text={item.kw.teach} />}
      <button className="btn sm" onClick={read}>
        <BookOpen size={13} /> {open ? 'Close the chapter notes' : 'Read the chapter notes'}
      </button>
      {open && (notes === undefined ? <div className="spinner" /> : notes ? <LessonText className="ms-notes" text={notes} /> : <p className="muted">No notes for this chapter.</p>)}
    </div>
  );
  return (
    <aside className="ms-side" aria-label="Teach" ref={ref}>
      <div className="ms-side-head">
        <Lightbulb size={15} />
        <b>Teach: {named ? item.subTitle || label : item.kw.term}</b>
        <span className="grow" />
        <button className="icon-btn sm" onClick={onClose} title="Close the lesson">
          <X size={15} />
        </button>
      </div>
      <div className="ms-side-body">
        <TeachStage subject={subject as any} ask={ask} shown intro={intro} onNext={onClose} nextLabel="Back to the question" />
      </div>
    </aside>
  );
}

// ---------- The chapter test and the cumulative review ----------
type ExamRoute = Extract<MasteryRoute, { kind: 'test' }> | Extract<MasteryRoute, { kind: 'review' }>;
interface ExamData {
  title: string;
  heading: string;
  sub: string;
  passMark: number;
  questions: MasteryTestQuestion[];
}

export function MasteryExam({ route, onClose }: { route: ExamRoute; onClose(): void }) {
  const { courseId } = route;
  const isReview = route.kind === 'review';
  const [t, setT] = useState<ExamData | null | undefined>(undefined);
  const [state, setState] = useState<'locked' | 'writing' | 'passed' | null>(null);
  const [first, setFirst] = useState<MasteryWrite | undefined>(undefined);
  const write = useWrite(courseId, first);
  const [shown, setShown] = useState<Shown[]>([]);
  const [answers, setAnswers] = useState<Ans[]>([]);
  const [cur, setCur] = useState(0);
  const [grading, setGrading] = useState(false);
  const [result, setResult] = useState<MasteryResult | null>(null);
  const [rresult, setRResult] = useState<MasteryReviewResult | null>(null);
  const key = route.kind === 'review' ? route.id : route.label;
  const load = () =>
    (route.kind === 'review' ? api.scholar.mastery.review?.(courseId, route.id) ?? Promise.resolve(null) : api.scholar.mastery.test(courseId, route.label)).then((r: any) => {
      if (!r) return setT(null);
      if ('locked' in r) return setState(r.passed ? 'passed' : 'locked');
      if ('short' in r) return setFirst(r.write), setState('writing');
      setState(null);
      setT(
        route.kind === 'review'
          ? { title: r.title, heading: `${r.title}: ${range(r.chapters)}`, sub: `${r.questions.length} questions over everything so far, older chapters more · ${r.passMark}% to continue · answers are checked at the end`, passMark: r.passMark, questions: r.questions }
          : { title: r.title, heading: `${route.label} test: ${r.title}`, sub: `${r.questions.length} questions over the whole chapter · ${r.passMark}% to pass · answers are checked at the end`, passMark: r.passMark, questions: r.questions }
      );
      setShown(r.questions.map((x: MasteryTestQuestion) => show(x.q)));
      setAnswers(r.questions.map(() => null));
      setCur(0);
    }, () => setT(null));
  useEffect(() => {
    load();
  }, [courseId, key]);
  useEffect(() => (state === 'writing' ? api.scholar.onChanged(load) : undefined), [state]);
  const finish = async () => {
    if (!t) return;
    setGrading(true);
    const rights = await Promise.all(shown.map((s, i) => (given(answers[i]) ? gradeAnswer(s, answers[i]) : Promise.resolve(false))));
    const results = t.questions.map((x, i) => ({ item: x.item, k: x.q.k, right: rights[i] }));
    if (route.kind === 'review') setRResult((await api.scholar.mastery.reviewDone?.(courseId, route.id, results)) ?? null);
    else setResult(await api.scholar.mastery.testDone(courseId, route.label, results));
    setGrading(false);
    document.querySelector('.st-main')?.scrollTo({ top: 0 });
  };
  if (state === 'locked' || state === 'passed')
    return (
      <div className="ms-empty">
        <Lock size={20} />
        <p>{state === 'passed' ? 'This review is passed already.' : isReview ? 'The review opens when you pass the chapter test before it and everything it covers is mastered.' : `The ${key} test opens when everything in the chapter is mastered.`}</p>
        <button className="btn" onClick={onClose}>
          Back to the class
        </button>
      </div>
    );
  if (state === 'writing' && blocked(write))
    return (
      <div className="ms-empty">
        <CantWrite courseId={courseId} write={write!} labels={isReview ? [] : [key]} />
        <button className="btn" onClick={onClose}>
          Back to the class
        </button>
      </div>
    );
  if (state === 'writing')
    return (
      <div className="ms-empty">
        <Loader2 size={20} className="spin" />
        <p>Writing fresh questions for your {isReview ? 'review' : 'test'} (it never repeats one you’ve seen). It opens here by itself; it usually takes a minute.</p>
        <button className="btn" onClick={onClose}>
          Back to the class
        </button>
      </div>
    );
  if (t === undefined) return <div className="spinner" />;
  if (!t) return <div className="ms-empty">Kea couldn’t open this {isReview ? 'review' : 'test'}.</div>;
  if (result) return <TestResult r={result} title={t.title} courseId={courseId} onClose={onClose} />;
  if (rresult) return <ReviewResult r={rresult} courseId={courseId} onClose={onClose} />;
  const x = t.questions[cur];
  const s = shown[cur];
  const answered = answers.filter(given).length;
  const last = cur === t.questions.length - 1;
  return (
    <div className={`ms-testwrap ${isReview ? 'review' : ''}`}>
      <div className="ms-head">
        <div className="ms-head-title">
          <b>
            {isReview && <Layers size={14} />} {t.heading}
          </b>
          <span className="muted">{t.sub}</span>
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
          {isReview && x.label && <span className="ms-tag soft">{short(x.label)}</span>}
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
/** (The name 0.145 used.) */
export const MasteryTest = MasteryExam;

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
              Learn the reset parts again, in order, with new questions; then the test opens again.
            </p>
          )}
        </div>
      )}
      {r.passed && r.review && (
        <div className="ms-result-block">
          <b>Next: {r.review.title}</b>
          <p>
            Before {r.next || 'the next chapter'}: a review of everything in {range(r.review.chapters)} ({r.review.size} new questions, older chapters more, {r.review.passMark}% to continue).
          </p>
        </div>
      )}
      <div className="ms-finished-btns">
        {r.passed && r.review ? (
          <button className="btn primary" onClick={() => openMastery({ kind: 'review', courseId, id: r.review!.id })}>
            Take the review <ArrowRight size={14} />
          </button>
        ) : r.passed && r.next ? (
          <button className="btn primary" onClick={() => openMastery({ kind: 'learn', courseId, label: r.next!, sub: null, review: false })}>
            Start {r.next} <ArrowRight size={14} />
          </button>
        ) : !r.passed ? (
          <button className="btn primary" onClick={() => openMastery({ kind: 'learn', courseId, label: r.label, sub: null, review: false })}>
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

function ReviewResult({ r, courseId, onClose }: { r: MasteryReviewResult; courseId: string; onClose(): void }) {
  const first = r.back[0];
  return (
    <div className={`ms-result ${r.passed ? 'passed' : 'failed'}`}>
      <div className="ms-result-top">
        <div className="ms-result-big">{r.pct}%</div>
        <div>
          <h3>{r.passed ? `Passed: ${r.title}.` : `Not yet: ${r.passMark}% opens the next chapter.`}</h3>
          <div className="muted">
            {r.score} of {r.total} right on everything in {range(r.chapters)}.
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
          <p>
            Nothing is wiped: your chapters keep their progress and their passed tests. Only the questions you missed go back to master again, each in its own chapter:{' '}
            <b>{r.back.map((x) => `${short(x.label)} (${x.count})`).join(', ')}</b>. Get a new question on each right, then the review opens again with new questions.
          </p>
        </div>
      )}
      <div className="ms-finished-btns">
        {r.passed && r.next ? (
          <button className="btn primary" onClick={() => openMastery({ kind: 'learn', courseId, label: r.next!, sub: null, review: false })}>
            Start {r.next} <ArrowRight size={14} />
          </button>
        ) : !r.passed && first ? (
          <button className="btn primary" onClick={() => openMastery({ kind: 'learn', courseId, label: first.label, sub: first.sub, review: false })}>
            <RotateCcw size={14} /> Master the missed ones: {short(first.label)}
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
  return r.kind === 'learn' ? <MasteryLearn key={id} route={r} onClose={onClose} /> : <MasteryExam key={id} route={r} onClose={onClose} />;
}
