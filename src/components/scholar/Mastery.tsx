// RETIRED in Kea 0.174: a made class now studies on the same engine as a real class (MadeClass.tsx, madeStudy.cjs), and
// nothing opens these screens any more. Kept until the new path has shipped; then this file can be deleted.
//
// Made-by-you classes, studied by mastery (electron/scholar/mastery.cjs; Kea Suite memory/mastery-classes.md):
//   MasteryMap   on the class page: chapters and subchapters with their four-part skill bars (SkillBar), locks,
//                tests, cumulative reviews, the pace, and Continue. Linear: subchapters open in order, nothing skipped.
//   MasteryLearn one subchapter, one question at a time, concepts in building order (src/lib/masteryQueue.ts). Right
//                first try: "Right." and on. "I don't know" or a wrong pick: the answer is NOT shown; the Teach panel
//                (Teach.tsx TeachStage, the one real Study uses, follow-ups and all) opens beside the question with a
//                lesson on the concept, never on this question; the person can then find the right answer (marked,
//                but it doesn't count: the item is "assisted") and a fresh question on it comes back a few questions
//                later.
//   MasteryExam  the chapter test (15 fresh questions over the whole chapter, 80% opens the next chapter; a fail sends
//                only the missed items back to practice, said before it starts) and the cumulative review (20 fresh
//                questions over every chapter so far, older ones weighted more, 80% to continue; a fail sends only the
//                missed items back). Answers are checked at the end; the results go over every question (your answer,
//                the right one, why) and each missed concept opens its lesson.
// Progress is counted in one unit everywhere, skills (concept × question kind), with words from masteryQueue.ts; a
// practice miss or "I don't know" is "learning" (a calm colour), only a test's misses are "missed" (2026-12-13 review).
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, Check, CheckCircle2, HelpCircle, Info, Layers, Loader2, Lock, Play, RotateCcw, Target, Trophy, X } from 'lucide-react';
import { api, Marks4, MasteryWrite, MasteryChapter, MasteryItem, MasteryLearn as LearnData, MasteryMap as MapData, MasteryNext, MasteryResult, MasteryReviewInfo, MasteryReviewResult, MasterySub, MasteryTestQuestion, MasteryVariant, ScholarCourseDetail } from '../../lib/api';
import { answerWords, conceptSubject, createBatch, offersLearnFirst, rightWords, SKILL_KINDS, SKILL_MEANING, skillsTip, skillsWords, Turn } from '../../lib/masteryQueue';
import { useScholar } from './scholarStore';
import { MathText } from './MathText';
import { LessonText } from './lesson/LessonText';
import { StudyImage } from './StudyImage';
import { judgeBlank } from '../../lib/blank';
import { parseNumber } from './Study';
import { openSettings, setting } from '../../lib/settings';
import { TeachStage } from './Teach';
import { Tutor } from './Tutor';
import { OwnAiSetup } from './MakeClass';
import { useOwnAi } from '../../lib/ownAi';
import '../../styles/mastery.css';

// ---------- Where the study area goes ----------
export type MasteryRoute =
  | { kind: 'learn'; courseId: string; label: string; sub: string | null; review: boolean }
  | { kind: 'test'; courseId: string; label: string }
  | { kind: 'review'; courseId: string; id: string }
  /** A chapter's last (failed) test, gone over again from the class page. */
  | { kind: 'last'; courseId: string; label: string };
const enc = encodeURIComponent;
export function masteryId(r: MasteryRoute) {
  if (r.kind === 'learn') return `mastery:learn:${enc(r.courseId)}:${enc(r.label)}:${enc(r.sub || '')}:${r.review ? 1 : 0}`;
  if (r.kind === 'review') return `mastery:review:${enc(r.courseId)}:${enc(r.id)}`;
  if (r.kind === 'last') return `mastery:last:${enc(r.courseId)}:${enc(r.label)}`;
  return `mastery:test:${enc(r.courseId)}:${enc(r.label)}`;
}
export function parseMasteryId(id: string): MasteryRoute | null {
  const p = id.split(':');
  if (p[0] !== 'mastery') return null;
  const d = (s?: string) => decodeURIComponent(s || '');
  if (p[1] === 'learn') return { kind: 'learn', courseId: d(p[2]), label: d(p[3]), sub: d(p[4]) || null, review: p[5] === '1' };
  if (p[1] === 'test') return { kind: 'test', courseId: d(p[2]), label: d(p[3]) };
  if (p[1] === 'review') return { kind: 'review', courseId: d(p[2]), id: d(p[3]) };
  if (p[1] === 'last') return { kind: 'last', courseId: d(p[2]), label: d(p[3]) };
  return null;
}
export const openMastery = (r: MasteryRoute) => useScholar.getState().set({ study: masteryId(r) });
export const masteryTitle = (r: MasteryRoute) => (r.kind === 'test' ? `${r.label} test` : r.kind === 'last' ? `${r.label} test · your last try` : r.kind === 'review' ? r.id.replace(/^Review/, 'Cumulative review') : `${r.label}${r.review ? ' · review' : ''}`);

const dayText = (s: string) => new Date(`${s}T12:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const short = (label: string) => label.replace(/^Chapter\s+/, 'Ch ');
/** "Ch 1–3" for a review's chapters. */
const range = (labels: string[]) => (labels.length > 1 ? `Ch ${labels[0].replace(/^Chapter\s+/, '')}–${labels[labels.length - 1].replace(/^Chapter\s+/, '')}` : labels.map(short).join(''));
/** A bar's counts; an older Kea's map has only mastered of total (the rest grey). */
const marksOf = (x: { mastered: number; total: number; marks?: Marks4 }): Marks4 => x.marks || { m: x.mastered, a: 0, x: 0, n: Math.max(0, x.total - x.mastered) };
const sumMarks = (list: Marks4[]) => list.reduce((a, m) => ({ m: a.m + m.m, a: a.a + m.a, x: a.x + m.x, n: a.n + m.n }), { m: 0, a: 0, x: 0, n: 0 });

/**
 * A made class's bar: the four-part mastery bar (mastery.css .mbar), in made-class words (masteryQueue.ts SKILL_KINDS):
 * mastered, learning (calm, never red), missed on a test, not started. Words for screen readers and the tooltip.
 */
function SkillBar({ marks, label, size = 'md', className = '' }: { marks: Marks4; label?: string; size?: 'sm' | 'md'; className?: string }) {
  const total = marks.m + marks.a + marks.x + marks.n;
  const tip = skillsTip(marks, label);
  return (
    <span className={`mbar ms-bar ${size} ${className}`} role="img" aria-label={tip} title={tip}>
      {total ? SKILL_KINDS.map((k) => (marks[k.key] ? <span key={k.key} className={`mbar-seg ${k.key}`} style={{ flexGrow: marks[k.key] }} /> : null)) : <span className="mbar-seg n" style={{ flexGrow: 1 }} />}
    </span>
  );
}
function SkillLegend({ className = '' }: { className?: string }) {
  return (
    <ul className={`mbar-legend ms-bar ${className}`} aria-label="What the bar’s parts mean">
      {SKILL_KINDS.map((k) => (
        <li key={k.key} title={k.long}>
          <span className={`mbar-swatch ${k.key}`} aria-hidden />
          {k.name}
        </li>
      ))}
    </ul>
  );
}
/** "Written by AI for study; …": the class's own note on what it is, else the plain general one. */
function aiNote(about = '') {
  const own = /[^.;]*\bwritten by (?:an? )?AI\b[^.]*\.?/i.exec(about)?.[0]?.trim();
  return own ? own.charAt(0).toUpperCase() + own.slice(1) : 'Written by AI for study. Check anything that matters against a trusted source.';
}
/** A chapter's summary: two lines, with More to read the rest. */
function Summary({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  // (More only when the two lines really cut it off, at this width.)
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => !open && setLong(el.scrollHeight > el.clientHeight + 2);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text, open]);
  if (!text) return null;
  return (
    <div className={`ms-ch-sum ${open ? 'open' : ''}`}>
      <span ref={ref}>{text}</span>
      {(long || open) && (
        <button className="link-btn sm" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? 'Less' : 'More'}
        </button>
      )}
    </div>
  );
}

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
  // (Nothing tried anywhere yet: "Start", not "Continue", on a class never begun. Retest 2026-12-13.)
  const begun = m.chapters.some((c) => {
    const k = marksOf(c);
    return k.m + k.a + k.x > 0 || c.test.tries > 0;
  });
  return `${begun ? 'Continue' : 'Start'}: ${n.label}${sub && !sub.implicit ? ` · ${sub.title}` : ''}`;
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
    return write.text ? (
      <div className="ms-note warn" data-testid="ms-cant-write">
        <p>{write.text}</p>
        <button className="btn sm" onClick={() => openSettings('connections')}>
          Connect it
        </button>
      </div>
    ) : (
      <div className="ms-note" data-testid="ms-cant-write">
        <OwnAiSetup line="New questions for this class are written by your own AI, which isn’t set up on this computer." />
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

/**
 * Under a question asked again (out of fresh ones, none written here): a quiet grey line on where new ones come from.
 * Never a block: the session goes on either way (2026-12-13 retest).
 */
function ReuseNote({ write }: { courseId: string; write?: MasteryWrite; label: string }) {
  const own = useOwnAi();
  useEffect(() => {
    if (!own.loaded) void own.load().catch(() => {});
  }, []);
  if (!write || write.can) return null;
  if (write.why === 'otherPc') return <div className="muted ms-reuse-note">Fresh questions for this class are written on the PC that made it{write.madeOn ? ` (${write.madeOn})` : ''}.</div>;
  if (write.why === 'stopped') return <div className="muted ms-reuse-note">Fresh questions come once making the class continues.</div>;
  return (
    <div className="muted ms-reuse-note">
      Fresh questions are written by your own AI{own.allowed ? '' : ', part of Kea Plus'}.{' '}
      <button className="link-btn sm" onClick={() => openSettings(own.allowed ? 'assistant' : 'plus')}>
        {own.allowed ? 'Set it up' : 'See Kea Plus'}
      </button>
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
            Work through each chapter in order, then pass its test{s ? ` (${s.testSize} questions, ${s.passMark}% to pass)` : ''} to open the next one.
            {every ? ` Every ${every} chapters, a review of everything so far.` : ''}
          </span>
          <span className="muted ms-skill-meaning">{SKILL_MEANING}</span>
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
      {/* (The class's own note on what it is: "Written by AI for study; local protocols always govern real practice".) */}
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
      {write ? (
        blocked(write) && (write.why === 'stopped' || m.chapters.some((ch) => ch.unlocked && !ch.test.passed && !ch.written)) && <CantWrite courseId={c.id} write={write} labels={m.chapters.filter((ch) => ch.unlocked && !ch.written).map((ch) => ch.label)} />
      ) : (
        m.ai === false &&
        m.chapters.some((ch) => ch.unlocked && !ch.written) && (
          <div className="ms-note">
            <OwnAiSetup line="New questions are written by your own AI, which isn’t set up on this computer." />
          </div>
        )
      )}
      <SkillLegend className="ms-legend" />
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
                {ch.target ? ` · target ${dayText(ch.target)}` : ''}
              </span>
            </div>
            {ch.unlocked && unfinished && (
              <button className="btn sm" onClick={() => learn(null)} title="Starts at the first subchapter you haven’t finished">
                {/* (Begun: anything tried or a test taken. "Start" after a failed test contradicted the Continue above.) */}
                {marks.m + marks.a + marks.x > 0 || ch.test.tries > 0 ? 'Continue' : 'Start'}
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
              {ch.total > 0 && <SkillBar className="ms-ch-mbar" label={ch.label} marks={marks} />}
            </>
          ) : (
            <>
              <Summary text={ch.summary} />
              <div className="ms-ch-bar">
                <SkillBar label={ch.label} marks={marks} />
                <span className="ms-pct mbar-words">{skillsWords(marks)}</span>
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
                        title={open ? skillsTip(marksOf(s), s.title) : `Opens when “${subs[si - 1]?.title || 'the subchapter before it'}” is mastered`}
                      >
                        <span className="ms-sub-name">
                          {!open && <Lock size={11} />} {s.title}
                        </span>
                        <SkillBar size="sm" label={s.title} marks={marksOf(s)} />
                        <span className="ms-pct">
                          {s.mastered} of {s.total}
                        </span>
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
                      Chapter test ready: {testSize} questions. Pass with {passMark}%. Any concept you miss goes back to practice.
                    </span>
                    {goOverOf(ch) && (
                      <button className="btn sm" onClick={() => openMastery({ kind: 'last', courseId, label: ch.label })}>
                        Go over the last test
                      </button>
                    )}
                    <button className="btn sm primary" onClick={() => openMastery({ kind: 'test', courseId, label: ch.label })}>
                      Take the test
                    </button>
                  </>
                ) : (
                  <>
                    <span className="muted">{ch.test.last ? `Last try ${ch.test.last.pct}%: master what you missed and the test opens again.` : 'The test opens when every skill in this chapter is mastered.'}</span>
                    {goOverOf(ch) && (
                      <button className="btn sm" onClick={() => openMastery({ kind: 'last', courseId, label: ch.label })} title="Your answers, the right answers and why, and a lesson on each concept you missed">
                        Go over the last test
                      </button>
                    )}
                  </>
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

/** A chapter's last failed test, kept to go over again (mastery.cjs lastTestOf). Older Kea: absent. */
interface GoOver {
  at: string;
  title: string;
  questions: MasteryTestQuestion[];
  /** The person's answer to each, in words (null: none given, or a test taken before answers were kept). */
  yours: (string | null)[];
  rights: boolean[];
  result: MasteryResult;
}
const goOverOf = (ch: MasteryChapter): GoOver | null => ((ch.test as { goOver?: GoOver | null }).goOver as GoOver) || null;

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
              ? `Open now. ${r.tries ? `Last try ${r.last?.pct ?? 0}%.` : 'Pass it to open the next chapter.'}`
              : r.back
                ? `Last try ${r.last?.pct ?? 0}%. ${r.back} missed question${r.back === 1 ? '' : 's'} went back to master again in ${r.chapters.length > 1 ? 'their chapters' : 'its chapter'}; then the review opens again.`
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
  // The concepts a question has been answered on in this batch ("Read the lesson first" is offered only before the first).
  const [askedKw, setAskedKw] = useState<Set<string>>(() => new Set());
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
      // The first answer to this question is the one that counts. (A question asked again moments after it was last
      // shown here doesn't master it: masteryQueue.ts `counts`. Saved as found-with-help, it comes back next time.)
      const outcome = ok ? 'right' : 'missed';
      batchRef.current?.answer(outcome);
      setAskedKw((s) => new Set(s).add(turn.item.kw.id));
      setCount((c) => ({ right: c.right + (ok ? 1 : 0), asked: c.asked + 1 }));
      api.scholar.mastery.answer(courseId, turn.item.id, turn.q.k, ok && turn.counts === false ? 'retry' : outcome).then(after);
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
    setAskedKw((s) => new Set(s).add(turn.item.kw.id));
    setCount((c) => ({ ...c, asked: c.asked + 1 }));
    api.scholar.mastery.answer(courseId, turn.item.id, turn.q.k, 'missed').then(after);
    setAnswer(null);
    teach();
    setPhase('learn');
  };
  // (Out of fresh questions with none coming here: every other skill first, then one seen before. Retest 2026-12-13.)
  const nextQ = () => begin(batchRef.current?.next({ reuse: blocked(write) }) || null);
  useEffect(() => {
    const b = batchRef.current;
    if (turn || !b || b.done() || !blocked(write)) return;
    const t = b.next({ reuse: true });
    if (t) begin(t);
  }, [turn, write, data]);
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
  const chapterMarks = sumMarks(progress.map(marksOf));
  const hereSub = subs.find((s) => s.id === here);
  const curSub = subs.find((s) => s.id === (item?.sub ?? here)) || hereSub;
  const b = batchRef.current;
  const done = !turn && b?.done();
  const waitingTerms = data.items.filter((i) => waiting.includes(i.id)).map((i) => i.kw.term);
  const learning = phase === 'learn' || phase === 'found' || (phase === 'checking' && tried.length > 0);
  const typed = shown?.q.type === 'num' || shown?.q.type === 'blank';
  const nextSub = next?.kind === 'learn' && next.label === label && next.sub && next.sub !== here ? subs.find((s) => s.id === next.sub) : null;
  // (Everything this session covered is mastered: one subchapter, or after a test what it sent back in the others.)
  const covered = new Set(data.items.map((i) => i.sub));
  const allMastered = progress.filter((s) => covered.has(s.id)).every((s) => s.mastered >= s.total);
  return (
    <div className={`ms-learn ${side && item ? 'with-side' : ''}`}>
      <div className="ms-col">
        <div className="ms-head">
          <div className="ms-head-title">
            <b>
              {data.label}: {data.title}
              {curSub ? ` · ${curSub.title}` : ''}
            </b>
            {/* (One unit, skills: "4 of 15 skills mastered · Breathing" and the chapter's, never % and "to go" mixed.) */}
            <span className="muted">
              {review
                ? `Review: new questions on what you’ve mastered · ${skillsWords(chapterMarks)} in ${data.label}`
                : curSub
                  ? `${skillsWords(marksOf(curSub))} in ${curSub.title}${subs.length > 1 ? ` · ${chapterMarks.m} of ${chapterMarks.m + chapterMarks.a + chapterMarks.x + chapterMarks.n} in ${data.label}` : ''}`
                  : `${skillsWords(chapterMarks)} in ${data.label}`}
            </span>
          </div>
          {subs.length > 0 && (
            <div className="ms-head-subs">
              {subs.map((s) => (
                <div key={s.id} className={`ms-head-sub ${(item?.sub ?? here) === s.id ? 'on' : ''} ${s.open === false ? 'locked' : ''}`}>
                  <span>
                    {s.open === false && <Lock size={10} />} {s.title}
                  </span>
                  <SkillBar size="sm" label={s.title} marks={marksOf(s)} />
                </div>
              ))}
            </div>
          )}
          {!subs.length && (
            <div className="ms-head-subs one">
              <SkillBar size="sm" label={data.label} marks={chapterMarks} />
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
              {turn.again && !turn.reused && <span className="ms-tag again">Back again: a new question</span>}
              {turn.reused && <span className="ms-tag again">Back again: a question you’ve seen, choices shuffled</span>}
            </div>
            {/* (Teach before testing: the first question on a new concept offers its lesson first, plainly, before the
                question; nothing is marked. It used to be a small button bottom-left. Retest 2026-12-13.) */}
            {phase === 'ask' && !side && offersLearnFirst(item, askedKw) && (
              <div className="ms-learnfirst">
                <BookOpen size={16} aria-hidden />
                <span>
                  <b>New concept.</b> Read a short lesson on it first, or answer now if you already know it. Reading first never counts against you.
                </span>
                <button className="btn sm" onClick={teach}>
                  Read the lesson first
                </button>
              </div>
            )}
            <div className="st-q-head">
              <div className="st-stem">
                <MathText text={shown.q.q} />
                <StudyImage src={(shown.q as any).image} credit={(shown.q as any).image_credit} text={[shown.q.q, ...(((shown.q as any).choices as string[]) || [])].join(' ')} />
              </div>
              {phase === 'ask' && (
                <button className="st-idk" onClick={dontKnow} title="Learn it now: a lesson on the concept (not this answer) opens, and a new question on it comes back later. It’s how you learn here, not a fail.">
                  <HelpCircle size={15} /> I don’t know
                </button>
              )}
            </div>
            <Answers s={shown} answer={answer} setAnswer={(a) => phase !== 'right' && phase !== 'found' && setAnswer(a)} tried={tried} right={phase === 'right' || phase === 'found' ? answer : null} locked={phase === 'right' || phase === 'found' || phase === 'checking'} />
            {phase === 'right' && (
              <div className="ms-verdict right">
                <CheckCircle2 size={16} />
                <b>Right.</b>
                {turn.counts === false && <span>You saw this question a moment ago, so it doesn’t count yet: it comes back next time.</span>}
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
            {phase === 'ask' && side && (
              <div className="ms-verdict help">
                <span>Read the lesson beside this question, then answer when you’re ready. Reading first doesn’t count against you.</span>
              </div>
            )}
            {learning && phase !== 'found' && (
              <div className="ms-verdict help">
                <span>
                  {tried.length ? 'Not that one. ' : ''}Read the lesson, then {typed ? 'type' : 'pick'} the answer you think is right. It won’t count yet: a new question on {named ? 'it' : <b>{what}</b>} comes back in a few questions.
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
            {turn.reused && phase === 'ask' && <ReuseNote courseId={courseId} write={write} label={label} />}
            <div className="ms-q-foot">
              {learning && !side && (
                <button className="btn sm" onClick={teach}>
                  Open the lesson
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
            <h3>{review ? 'Review done.' : allMastered ? (count.asked ? (hereSub ? `${hereSub.title}: everything here is mastered.` : 'Everything here is mastered.') : 'Nothing left to learn here.') : 'Done for now.'}</h3>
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
 * Beside the question, the lesson panel is as tall as the study area's visible height (less a margin), so its footer
 * (Back to the question, Practice question, Ask) is always on screen. (CSS alone can't: .st-main is an inline-size
 * container, so 100cqh fell back to the whole window and ignored the bars above the study area; at 1000x800 the footer
 * was ~100 px below the fold. 2026-12-13.) Under the question (narrow), it's left to its own height.
 */
function useFitPanel(ref: { current: HTMLElement | null }) {
  useEffect(() => {
    const el = ref.current;
    const main = el?.closest('.st-main') as HTMLElement | null;
    if (!el || !main) return;
    const fit = () => {
      const col = el.previousElementSibling as HTMLElement | null;
      const beside = !!col && Math.abs(el.offsetTop - col.offsetTop) < 40;
      el.style.maxHeight = beside ? `${Math.max(240, main.clientHeight - 24)}px` : '';
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(main);
    return () => ro.disconnect();
  }, []);
}

/**
 * The Teach panel beside the question: Study's own lesson stage (Teach.tsx), with its follow-up box, Different way and
 * Try one, on the concept. What shows first, while the lesson is written: the class's own teaching note for it. None
 * of it is told the question in front of the student or its answer. (No chapter notes since 2026-12-11: the
 * owner wants no AI-written textbook in any class; this panel is the only teaching.)
 */
function LearnSide({ label, item, subject, ask, onClose, closeLabel = 'Back to the question' }: { courseId: string; label: string; item: MasteryItem; subject: ReturnType<typeof conceptSubject>; ask: { text: string; at: number }; onClose(): void; closeLabel?: string }) {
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
  useFitPanel(ref);
  // (A naming question: the panel is about the subchapter and its look-alikes, never the one concept, and shows no
  // concept's teaching note first.)
  const named = !!subject.named;
  // "Teach me this" (Kea 0.172): the concept’s own lesson, as a plain chat since 0.178 (Tutor.tsx, TeachChat.tsx). A naming question keeps the
  // older lesson, which teaches every choice alike so the concept's name gives nothing away; so does a concept the
  // tutor can't find in the class outline.
  const [older, setOlder] = useState(false);
  const code = String((subject as any).courseCode || '');
  const chapter = String((item as any).label || label || '');
  const tutor = !named && !older && !!code && !!chapter && setting('study.lesson.tutor') !== false;
  const intro = (
    <div className="ms-side-intro">
      <div className="muted ms-side-sub">
        {item.subTitle} · {item.typeLabel}
      </div>
      {named ? <p className="ms-teach muted">How to tell the choices apart, each the same way: the lesson isn’t told which one is right.</p> : item.kw.teach && <LessonText className="ms-teach" text={item.kw.teach} />}
    </div>
  );
  // (The lesson chat has its own heading and close button: TeachChat.tsx.)
  if (tutor)
    return (
      <aside className="ms-side teach-side" aria-label="Teach" ref={ref}>
        <Tutor target={{ code, chapter, outlineId: item.kw.id, name: item.kw.term }} onClose={onClose} closeLabel={closeLabel} onFallback={() => setOlder(true)} />
      </aside>
    );
  return (
    <aside className="ms-side" aria-label="Teach" ref={ref}>
      {/* (A plain grey panel, owner 2026-12-13: no lightbulb, no "Teach:", no tinted header.) */}
      <div className="ms-side-head">
        <b>{named ? item.subTitle || label : item.kw.term}</b>
        <span className="grow" />
        <button className="icon-btn sm" onClick={onClose} title="Close the lesson">
          <X size={15} />
        </button>
      </div>
      <div className="ms-side-body">
        <TeachStage subject={subject as any} ask={ask} shown intro={intro} onNext={onClose} nextLabel={closeLabel} />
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
  /** The class's code (for the lessons opened from the results). */
  code: string;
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
  const [rights, setRights] = useState<boolean[]>([]);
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
      // (The cost is said before the test starts: what a fail sends back, and that the rest is kept.)
      setT(
        route.kind === 'review'
          ? { title: r.title, heading: `${r.title}: ${range(r.chapters)}`, sub: `${r.questions.length} questions over everything so far, older chapters more. Pass with ${r.passMark}% to continue. Any concept you miss goes back to practice in its chapter; everything else keeps its progress. Answers are checked at the end.`, passMark: r.passMark, questions: r.questions, code: r.code || '' }
          : { title: r.title, heading: `${route.label} test: ${r.title}`, sub: `${r.questions.length} questions over the whole chapter. Pass with ${r.passMark}%. Any concept you miss goes back to practice; everything else keeps its progress. Answers are checked at the end.`, passMark: r.passMark, questions: r.questions, code: r.code || '' }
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
    const marked = await Promise.all(shown.map((s, i) => (given(answers[i]) ? gradeAnswer(s, answers[i]) : Promise.resolve(false))));
    setRights(marked);
    // (`y`: the answer in words, kept with the latest try so it can be gone over again from the class page.)
    const results = t.questions.map((x, i) => ({ item: x.item, k: x.q.k, right: marked[i], y: answerWords(shown[i].q as any, shown[i].order, answers[i]) }));
    if (route.kind === 'review') setRResult((await api.scholar.mastery.reviewDone?.(courseId, route.id, results)) ?? null);
    else setResult(await api.scholar.mastery.testDone(courseId, route.label, results as any));
    setGrading(false);
    document.querySelector('.st-main')?.scrollTo({ top: 0 });
  };
  if (state === 'locked' || state === 'passed')
    return (
      <div className="ms-empty">
        <Lock size={20} />
        <p>{state === 'passed' ? 'This review is passed already.' : isReview ? 'The review opens when you pass the chapter test before it and everything it covers is mastered.' : `The ${key} test opens when every skill in the chapter is mastered.`}</p>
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
  if (result || rresult) return <ExamResult courseId={courseId} exam={t} shown={shown} answers={answers} rights={rights} test={result} review={rresult} onClose={onClose} />;
  const x = t.questions[cur];
  const s = shown[cur];
  const answered = answers.filter(given).length;
  const last = cur === t.questions.length - 1;
  const here = given(answers[cur]);
  return (
    <div className={`ms-testwrap ${isReview ? 'review' : ''}`}>
      <div className="ms-head">
        <div className="ms-head-title">
          <b>
            {isReview && <Layers size={14} />} {t.heading}
          </b>
          <span className="muted">{t.sub}</span>
        </div>
        {/* (The dots: one per question, filled once answered, ringed for the one on screen; clearly visible.) */}
        <div className="ms-dots-row">
          <span className="ms-dots-count">
            Question {cur + 1} of {t.questions.length}
          </span>
          <div className="st-dots ms-dots" role="tablist" aria-label="Questions">
            {t.questions.map((_, i) => (
              <button key={i} role="tab" aria-selected={i === cur} className={`${i === cur ? 'cur' : ''} ${given(answers[i]) ? 'answered' : ''}`} onClick={() => setCur(i)} aria-label={`Question ${i + 1}${given(answers[i]) ? ', answered' : ''}`} title={`Question ${i + 1}${given(answers[i]) ? ' (answered)' : ''}`} />
            ))}
          </div>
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
            <StudyImage src={(s.q as any).image} credit={(s.q as any).image_credit} text={[s.q.q, ...(((s.q as any).choices as string[]) || [])].join(' ')} />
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
          {/* (The main button is never "Skip": Next once answered; before that, Skip for now is a plain button.) */}
          {!last ? (
            here ? (
              <button className="btn primary" onClick={() => setCur(cur + 1)}>
                Next <ArrowRight size={14} />
              </button>
            ) : (
              <button className="btn" onClick={() => setCur(cur + 1)}>
                Skip for now
              </button>
            )
          ) : (
            <button className={`btn ${answered === t.questions.length ? 'primary' : ''}`} disabled={grading} onClick={finish} title={answered < t.questions.length ? `${t.questions.length - answered} not answered: they count as wrong` : undefined}>
              {grading ? <Loader2 size={14} className="spin" /> : null} Finish and see my score
            </button>
          )}
        </div>
        {last && answered < t.questions.length && <div className="muted ms-unanswered">{t.questions.length - answered} not answered yet: they count as wrong. Pick a dot above to go back to one.</div>}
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

/** A test question as the lesson panel's item (its concept, kind and subchapter). */
const lessonItem = (x: MasteryTestQuestion): MasteryItem => ({
  id: x.item,
  sub: x.sub || x.item.split(':')[0].split('.').slice(0, 2).join('.'),
  subTitle: x.subTitle,
  kw: { id: x.kwId || x.item.split(':')[0], term: x.kw, teach: x.teach || '' },
  type: x.item.split(':')[1] || '',
  typeLabel: x.typeLabel,
  state: 'f',
  variants: [],
});

/**
 * The results of a chapter test or a cumulative review (2026-12-13 usability review: a fail used to teach nothing):
 * the score, the missed concepts (each opens its lesson beside the results), what happens now, and every question gone
 * over: your answer, the right answer and why. (The test's questions are never asked again, so showing their answers
 * gives nothing away; practice questions still never show theirs.)
 */
function ExamResult({ courseId, exam, shown, answers, rights, test, review, onClose, yours, at }: { courseId: string; exam: ExamData; shown: Shown[]; answers: Ans[]; rights: boolean[]; test: MasteryResult | null; review: MasteryReviewResult | null; onClose(): void; /** The answers in words (the last test, gone over again). */ yours?: (string | null)[]; /** When it was taken (the last test). */ at?: string }) {
  const [lesson, setLesson] = useState<{ x: MasteryTestQuestion; at: number } | null>(null);
  const r = (test || review)!;
  const passed = r.passed;
  // (A missed concept → its first missed question, for its lesson.)
  const byTerm = new Map<string, MasteryTestQuestion>();
  exam.questions.forEach((x, i) => !rights[i] && !byTerm.has(x.kw) && byTerm.set(x.kw, x));
  const open = (x: MasteryTestQuestion) => setLesson({ x, at: Date.now() });
  const item = lesson ? lessonItem(lesson.x) : null;
  const subject = useMemo(() => {
    if (!item || !lesson) return null;
    const others = [...new Map(exam.questions.filter((q) => (q.sub || '') === (lesson.x.sub || '')).map((q) => [q.kw, { term: q.kw, teach: q.teach || '' }])).values()];
    return conceptSubject(courseId, exam.code, item, lesson.x.label || (test?.label ?? ''), null, others);
  }, [lesson?.at]);
  const lessonAsk = useMemo(() => (lesson ? { text: '', at: lesson.at } : null), [lesson?.at]);
  const label = test?.label || lesson?.x.label || '';
  const backCount = test?.back?.length ?? r.missed.length;
  const first = review?.back[0];
  return (
    <div className={`ms-learn ms-result-wrap ${lesson ? 'with-side' : ''}`}>
      <div className="ms-col">
        <div className={`ms-result ${passed ? 'passed' : 'failed'}`}>
          <div className="ms-result-top">
            <div className="ms-result-big">{r.pct}%</div>
            <div>
              <h3>{passed ? (test ? `Passed: ${test.label} is done.` : `Passed: ${review!.title}.`) : `Not yet: ${r.passMark}% opens the next chapter.`}</h3>
              <div className="muted">
                {test ? `${r.score} of ${r.total} right on the ${test.label} test (${exam.title}).` : `${r.score} of ${r.total} right on everything in ${range(review!.chapters)}.`}
                {at ? ` Taken ${new Date(at).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}.` : ''}
              </div>
            </div>
          </div>
          {r.missed.length > 0 && (
            <div className="ms-result-block">
              <b>{passed ? 'Worth another look' : 'Missed'}</b>
              <div className="ms-chips">
                {r.missed.map((k) => {
                  const x = byTerm.get(k);
                  return x ? (
                    <button key={k} className={`ms-tag ms-chip-btn ${lesson?.x.kw === k ? 'on' : ''}`} onClick={() => open(x)} title={`Read the lesson on ${k}`}>
                      <BookOpen size={12} /> {k}
                    </button>
                  ) : (
                    <span key={k} className="ms-tag">
                      {k}
                    </span>
                  );
                })}
              </div>
              <span className="muted ms-chip-hint">Pick one to read its lesson beside your results.</span>
            </div>
          )}
          {!passed && (
            <div className="ms-result-block">
              <b>What happens now</b>
              {test ? (
                <p>
                  Only what you missed goes back to practice: {backCount} skill{backCount === 1 ? '' : 's'}
                  {test.reset.length && !test.implicit ? (
                    <>
                      {' '}
                      in <b>{test.reset.map((s) => s.title).join(', ')}</b>
                    </>
                  ) : null}
                  . Everything else keeps its progress. Get a new question on each right, then the test opens again.
                </p>
              ) : (
                <p>
                  Nothing is wiped: your chapters keep their progress and their passed tests. Only what you missed goes back to practice, each in its own chapter: <b>{review!.back.map((x) => `${short(x.label)} (${x.count})`).join(', ')}</b>. Get a new question on each right, then the review opens again.
                </p>
              )}
            </div>
          )}
          {passed && test?.review && (
            <div className="ms-result-block">
              <b>Next: {test.review.title}</b>
              <p>
                Before {test.next || 'the next chapter'}: a review of everything in {range(test.review.chapters)} ({test.review.size} new questions, older chapters more, {test.review.passMark}% to continue).
              </p>
            </div>
          )}
          <div className="ms-finished-btns">
            {passed && test?.review ? (
              <button className="btn primary" onClick={() => openMastery({ kind: 'review', courseId, id: test.review!.id })}>
                Take the review <ArrowRight size={14} />
              </button>
            ) : passed && r.next ? (
              <button className="btn primary" onClick={() => openMastery({ kind: 'learn', courseId, label: r.next!, sub: null, review: false })}>
                Start {r.next} <ArrowRight size={14} />
              </button>
            ) : !passed && test ? (
              <button className="btn primary" onClick={() => openMastery({ kind: 'learn', courseId, label: test.label, sub: null, review: false })}>
                <RotateCcw size={14} /> Practise what I missed
              </button>
            ) : !passed && first ? (
              <button className="btn primary" onClick={() => openMastery({ kind: 'learn', courseId, label: first.label, sub: first.sub, review: false })}>
                <RotateCcw size={14} /> Practise what I missed: {short(first.label)}
              </button>
            ) : null}
            <button className="btn" onClick={onClose}>
              Back to the class
            </button>
          </div>
          <ExamReview exam={exam} shown={shown} answers={answers} rights={rights} onLesson={open} yours={yours} />
        </div>
      </div>
      {lesson && item && subject && lessonAsk && <LearnSide key={subject.k} courseId={courseId} label={label} item={item} subject={subject} ask={lessonAsk} onClose={() => setLesson(null)} closeLabel="Back to my results" />}
    </div>
  );
}

/** Every question of the test gone over: the missed ones first, open; the right ones behind a button. */
function ExamReview({ exam, shown, answers, rights, onLesson, yours: words }: { exam: ExamData; shown: Shown[]; answers: Ans[]; rights: boolean[]; onLesson(x: MasteryTestQuestion): void; yours?: (string | null)[] }) {
  const [showRight, setShowRight] = useState(false);
  const rows = exam.questions.map((x, i) => ({ x, i, s: shown[i], a: answers[i], ok: !!rights[i] }));
  const missed = rows.filter((r) => !r.ok);
  const right = rows.filter((r) => r.ok);
  const row = ({ x, i, s, a, ok }: (typeof rows)[number]) => {
    const yours = words ? words[i] || '' : s ? answerWords(s.q as any, s.order, a) : '';
    return (
      <li key={i} className={`ms-gq ${ok ? 'ok' : 'miss'}`}>
        <div className="ms-gq-head">
          <span className="st-num">{i + 1}</span>
          {ok ? <CheckCircle2 size={15} className="ms-gq-ok" /> : <X size={15} className="ms-gq-x" />}
          <span className="muted">
            {x.kw} · {x.typeLabel}
          </span>
          <span className="grow" />
          {!ok && (
            <button className="link-btn sm" onClick={() => onLesson(x)}>
              <BookOpen size={12} /> Lesson on this
            </button>
          )}
        </div>
        <div className="ms-gq-stem">
          <MathText text={s.q.q} />
          <StudyImage src={(s.q as any).image} credit={(s.q as any).image_credit} text={[s.q.q, ...(((s.q as any).choices as string[]) || [])].join(' ')} />
        </div>
        <div className="ms-gq-ans">
          <span className="muted">Your answer:</span> {yours ? <MathText text={yours} /> : <i className="muted">No answer</i>}
        </div>
        {!ok && (
          <div className="ms-gq-ans">
            <span className="muted">Right answer:</span> <MathText text={rightWords(s.q as any)} />
          </div>
        )}
        {s.q.explain && (
          <div className="ms-why">
            <MathText text={s.q.explain} />
          </div>
        )}
      </li>
    );
  };
  return (
    <div className="ms-result-block ms-goover">
      <b>Go over the test</b>
      <span className="muted">{missed.length ? `The ${missed.length} you missed, with the right answer and why.` : 'You got every question right.'}</span>
      {missed.length > 0 && <ol className="ms-gq-list">{missed.map(row)}</ol>}
      {right.length > 0 && (
        <button className="link-btn sm ms-gq-more" onClick={() => setShowRight(!showRight)} aria-expanded={showRight}>
          {showRight ? 'Hide' : 'Show'} the {right.length} you got right
        </button>
      )}
      {showRight && <ol className="ms-gq-list">{right.map(row)}</ol>}
    </div>
  );
}

/**
 * A chapter's last failed test, gone over again from the class page (2026-12-13 retest: after leaving the results there
 * was no way back to them): the same results screen, from what mastery.cjs kept with the latest try.
 */
function LastTest({ route, onClose }: { route: Extract<MasteryRoute, { kind: 'last' }>; onClose(): void }) {
  const m = useMap(route.courseId);
  if (m === undefined) return <div className="spinner" />;
  const ch = m?.chapters.find((c) => c.label === route.label);
  const g = ch ? goOverOf(ch) : null;
  if (!g)
    return (
      <div className="ms-empty">
        <p>There’s no failed test to go over in {route.label}{ch?.test.passed ? ': its test is passed' : ''}.</p>
        <button className="btn" onClick={onClose}>
          Back to the class
        </button>
      </div>
    );
  const exam: ExamData = { title: g.title, heading: `${route.label} test: ${g.title}`, sub: '', passMark: g.result.passMark, questions: g.questions, code: '' };
  // (Shown in the written order: the answers are kept in words, so the order they were shown in doesn't matter.)
  const shown = g.questions.map((x) => ({ q: x.q, order: 'choices' in x.q ? x.q.choices.map((_, i) => i) : [] }));
  return <ExamResult courseId={route.courseId} exam={exam} shown={shown} answers={g.questions.map(() => null)} rights={g.rights} test={g.result} review={null} onClose={onClose} yours={g.yours} at={g.at} />;
}

/** The study area's body for a mastery id. */
export function MasteryView({ id, onClose }: { id: string; onClose(): void }) {
  const r = useMemo(() => parseMasteryId(id), [id]);
  if (!r) return null;
  if (r.kind === 'last') return <LastTest key={id} route={r} onClose={onClose} />;
  return r.kind === 'learn' ? <MasteryLearn key={id} route={r} onClose={onClose} /> : <MasteryExam key={id} route={r} onClose={onClose} />;
}
