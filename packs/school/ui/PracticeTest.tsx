// The practice test (ux review 2026-12-13, items 9-10): "how would I do on the real thing?". A set number of questions
// (20 by default) drawn from the test's chapters, spread over their topics; no answers or feedback until the end, like
// the real test; then the score overall and by topic, and every question missed with your answer, the right one and its
// stored explanation, each with a way to study that topic. Advanced: how many questions, a time limit, which chapters.
//
// Answers are saved like the Study stream's (the class's `stream-<courseId>` attempt bucket, study.cjs saveAttempt), so
// the chapters' mastery bars and Weak spots follow; a question left unanswered counts as wrong in the score but isn't
// saved as a miss (it wasn't tried). Each test's scores are kept in the setting study.practiceTests (studyReady.ts
// addHistory), shown on the readiness card and on the Saved sets page. A test left before Finish saves nothing.
// Each test also keeps its score by topic and the questions missed (their keys, the order shown, your answers: the
// newest few per class, studyReady.addHistory), so a past test's results and "Review what I missed" reopen later from
// the history (scope.review: Resources.tsx, the scores on the start page).
// No AI anywhere: blanks are marked by Kea's own matching (judgeBlank), written-answer questions aren't asked.
//
// A real class (the owner, 2026-12-24: tests don't recycle the same questions): a test asks one question for each
// must-know line, and Kea's main process chooses which version of it (questions.cjs, `use: 'test'`): one written for
// tests that practice has never shown, else one not yet seen, else the one answered longest ago, and never the one
// the line's last test asked while it has another. A past test's review opens the versions that test asked.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ClipboardCheck, Clock, Play, RotateCcw } from 'lucide-react';
import { api, StudyQuestion } from '../../../src/core/packs/api/app';
import { judgeBlank } from '../lib/blank';
import { useSetting, useSettings } from '../../../src/core/packs/api/settings';
import { useScholar } from './scholarStore';
import { Answer, QuestionCard, Shown, grade, openStudySet, showQuestion } from './Study';
import { openStream } from './StudyStream';
import { studyPageId } from './studyIds';
import { HISTORY_KEY, PracticeEntry, PracticeHistory, PracticeScope, TESTABLE, TestResult, addHistory, canReview, chapterId, chapterRange, drawTest, findTest, historyOf, missedOf, REVIEW_KEEP, pctOf, practiceId, scoreTest, shortCh, testKeyOf, topicKey } from './studyReady';
import './styles/studyReady.css';

type Q = StudyQuestion & { k: string };
const given = (a: Answer) => a !== null && a !== undefined && a !== '' && !(Array.isArray(a) && (!a.length || a.every((x) => typeof x === 'number' && x < 0)));
const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const dayShort = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

interface Done {
  run: Shown[];
  answers: Answer[];
  results: (boolean | null)[];
  score: TestResult;
  minutes: number;
  /** A past test reopened: when it was taken, and how many of its missed questions are no longer saved. */
  past?: { at: string; gone: number; kept: boolean };
}

export function PracticeTest({ scope }: { scope: PracticeScope }) {
  const [all, setAll] = useState<Q[] | null>(null);
  // Advanced (kept for next time): how many questions, a time limit and its minutes (0: 1½ minutes a question).
  const count = useSetting<number>('study.practiceTest.count') || 20;
  const timed = useSetting<boolean>('study.practiceTest.timer') === true;
  const minutesSet = useSetting<number>('study.practiceTest.minutes') || 0;
  const history = useSetting<PracticeHistory>(HISTORY_KEY);
  const setS = (p: Record<string, any>) => useSettings.getState().set(p);
  const [chapters, setChapters] = useState<string[]>(scope.chapters);
  const [run, setRun] = useState<Shown[] | null>(null);
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [cur, setCur] = useState(0);
  const [began, setBegan] = useState(0);
  const [deadline, setDeadline] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  const [sure, setSure] = useState(false);
  const [marking, setMarking] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  // (Tests handed in on this page so far; and, for a past test reopened, the questions it asked.)
  const [taken, setTaken] = useState(0);
  const [asked, setAsked] = useState<Q[]>([]);

  useEffect(() => {
    let live = true;
    const keyed = (list?: StudyQuestion[]) => ((list || []) as Q[]).filter((q) => q.k);
    (async () => {
      const r = api.scholar.questionsFor ? await api.scholar.questionsFor({ courseId: scope.courseId, use: 'test' }).catch(() => null) : null;
      if (!r?.concept) return { all: keyed((await api.scholar.studyGet(`stream:${scope.courseId}`))?.questions), asked: [] as Q[] };
      // (A past test reopened: the questions it asked, by their keys, whichever version of each line they were.)
      const keys = scope.review ? (findTest(history, scope.courseId, scope.review.key, scope.review.at)?.missed || []).map((m) => m.k) : [];
      const old = keys.length ? await api.scholar.questionsFor!({ courseId: scope.courseId, keys }).catch(() => null) : null;
      return { all: keyed(r.questions), asked: keyed(old?.questions) };
    })().then(
      (x) => live && (setAsked(x.asked), setAll(x.all)),
      () => live && setAll([])
    );
    return () => {
      live = false;
    };
    // (Read again after a test is handed in: the next one draws other versions.)
  }, [scope.courseId, scope.review?.key, scope.review?.at, taken]);
  const want = new Set(chapters.map(chapterId));
  const available = (all || []).filter((q) => TESTABLE.has(q.type) && want.has(chapterId(q.chapter))).length;
  const n = Math.max(1, Math.min(count, available || count));
  const minutes = minutesSet > 0 ? minutesSet : Math.max(5, Math.round(n * 1.5));
  const testKey = testKeyOf(scope.itemId ? scope : { chapters });
  const past = historyOf(history, scope.courseId, testKey);
  // A past test reopened (scope.review): its results, from what was kept with it.
  const reviewed = useMemo<Done | null>(() => {
    if (!scope.review || !all) return null;
    const e = findTest(history, scope.courseId, scope.review.key, scope.review.at);
    if (!e || !canReview(e)) return null;
    const byK = new Map([...all, ...asked].map((q) => [q.k, q]));
    const kept = (e.missed || []).filter((m) => byK.has(m.k));
    const run: Shown[] = kept.map((m) => {
      const q = byK.get(m.k)!;
      const fresh = showQuestion(q);
      // (The order it was shown in, when it still fits the question.)
      return { q, order: m.o && m.o.length === fresh.order.length ? m.o : fresh.order };
    });
    return {
      run,
      answers: kept.map((m) => (m.a === undefined ? null : (m.a as Answer))),
      results: kept.map((m) => m.r),
      score: { right: e.right, total: e.total, pct: pctOf(e), topics: e.topics || [] },
      minutes: e.minutes || 0,
      past: { at: e.at, gone: (e.missed || []).length - kept.length, kept: !!e.missed }
    };
  }, [scope.review?.key, scope.review?.at, all, asked, history]);
  /** Reopen one of this test's past results. */
  const reopen = (e: PracticeEntry) => openStudySet(practiceId({ ...scope, review: { key: testKey, at: e.at } }));

  const begin = () => {
    const picked = drawTest(all || [], { count: n, chapters });
    setRun(picked.map(showQuestion));
    setAnswers(picked.map(() => null));
    setCur(0);
    setSure(false);
    setDone(null);
    setBegan(Date.now());
    setDeadline(timed ? Date.now() + minutes * 60000 : null);
    document.querySelector('.st-main')?.scrollTo({ top: 0 });
  };

  // The clock (only with a time limit): at zero the test is handed in as it stands.
  useEffect(() => {
    if (!deadline || done || marking) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [deadline, done, marking]);
  const finishRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (deadline && run && !done && !marking && now >= deadline) finishRef.current();
  }, [now]);

  const finish = async () => {
    if (!run || marking) return;
    setMarking(true);
    // Blanks: Kea's own matching (no AI); everything else by the stored answer.
    const judged = await Promise.all(run.map((s, i) => (s.q.type === 'blank' && given(answers[i]) ? judgeBlank(String(answers[i]), s.q.answer, s.q.accept || [], s.q.q).catch(() => false) : Promise.resolve(undefined))));
    const results = run.map((s, i) => (given(answers[i]) ? (grade(s, answers[i], undefined, judged[i]) ?? false) : null));
    const score = scoreTest(run.map((s, i) => ({ chapter: s.q.chapter, section: s.q.section || null, right: results[i] })));
    const mins = Math.max(1, Math.round((Date.now() - began) / 60000));
    // Saved with the class's answers, under a "quiz-" session: a Practice test is the quiz where Mastered is earned
    // (right: that idea's line is Mastered; a miss: Learning. conceptStates.cjs). A disputed answer's miss counts
    // neither way.
    const items: [string, boolean | null][] = run.map((s, i) => [s.q.k!, results[i] === false && s.q.answerDisputed ? null : results[i]]);
    const marked = items.filter(([, ok]) => ok != null);
    if (marked.length) api.scholar.studyAttempt(`stream-${scope.courseId.replace(/[^A-Za-z0-9-]+/g, '-')}`, { score: marked.filter(([, ok]) => ok).length, total: marked.length, n: items.length, items, sid: `quiz-${began.toString(36)}`, final: true } as any).then(() => setTaken((t) => t + 1), () => {});
    setS({ [HISTORY_KEY]: addHistory(useSettings.getState().values[HISTORY_KEY], scope.courseId, testKey, { at: new Date().toISOString(), right: score.right, total: score.total, title: scope.title, minutes: mins, chapters, ...(scope.itemId ? { itemId: scope.itemId } : {}), topics: score.topics, missed: missedOf(run, answers, results) }) });
    setDone({ run, answers, results, score, minutes: mins });
    setMarking(false);
    document.querySelector('.st-main')?.scrollTo({ top: 0 });
  };
  finishRef.current = finish;

  const backToStudy = () =>
    useScholar.getState().set({ study: studyPageId({ courseId: scope.courseId, code: scope.code, title: scope.itemId ? scope.title : 'Study', chapters: scope.chapters, ...(scope.itemId ? { itemId: scope.itemId } : { selected: chapters }) }) });
  const studyTopic = (chapter: string, key: string, name: string) => openStream({ courseId: scope.courseId, code: scope.code, chapters: [chapter], topics: [key], title: name });

  if (!all) return <div className="spinner" />;
  // (Reopened, until Take another starts a new one.)
  const shown = done || (!run ? reviewed : null);
  if (scope.review && !run && !reviewed)
    return (
      <div className="pt pt-setup">
        <span className="hub-code">{scope.code}</span>
        <h2>Practice test: {scope.title}</h2>
        <p className="pt-lead muted">That practice test’s results weren’t kept. Kea keeps the questions you missed on your newest {REVIEW_KEEP} practice tests in each class.</p>
        <button className="btn primary pt-go" onClick={begin}>
          <Play size={15} /> Take another
        </button>
      </div>
    );

  // ---------- Before: what it is, Start, Advanced ----------
  if (!run && !shown)
    return (
      <div className="pt pt-setup">
        <span className="hub-code">{scope.code}</span>
        <h2>Practice test: {scope.title}</h2>
        {available ? (
          <>
            <p className="pt-lead">
              {n} questions from {chapterRange(chapters)}, spread over its topics{timed ? `, ${minutes} minutes` : ''}. Like the real test: no answers until you finish. Then you see your score overall and by topic, and every question you missed with the right answer and why.
            </p>
            <button className="btn primary pt-go" onClick={begin}>
              <Play size={15} /> Start the test
            </button>
          </>
        ) : (
          <p className="pt-lead muted">There are no questions on {chapterRange(chapters) || 'these chapters'} to make a test from yet.</p>
        )}
        <details className="pt-adv">
          <summary>Advanced</summary>
          <label className="pt-field">
            <span>Questions</span>
            <input type="number" className="input sm" min={5} max={Math.max(5, available)} value={available ? n : count} onChange={(e) => setS({ 'study.practiceTest.count': Math.max(1, Math.min(200, Number(e.target.value) || 20)) })} />
            <span className="muted">of {available} on these chapters</span>
          </label>
          <label className="pt-field">
            <input type="checkbox" checked={timed} onChange={(e) => setS({ 'study.practiceTest.timer': e.target.checked })} />
            <span>Time limit</span>
            <input type="number" className="input sm" min={1} max={300} disabled={!timed} value={minutes} onChange={(e) => setS({ 'study.practiceTest.minutes': Math.max(1, Math.min(300, Number(e.target.value) || 0)) })} />
            <span className="muted">minutes{minutesSet ? '' : ' (1½ a question)'}</span>
          </label>
          {scope.chapters.length > 1 && (
            <div className="pt-field pt-chs">
              <span>Chapters</span>
              {scope.chapters.map((ch) => (
                <label key={ch} className="pt-ch">
                  <input type="checkbox" checked={chapters.includes(ch)} onChange={(e) => setChapters(e.target.checked ? scope.chapters.filter((c) => c === ch || chapters.includes(c)) : chapters.filter((c) => c !== ch))} />
                  {shortCh(ch)}
                </label>
              ))}
            </div>
          )}
        </details>
        {past.length > 0 && (
          <div className="pt-history">
            <div className="tb-h">Your scores on this test</div>
            {past.slice(0, 8).map((e, i) => (
              <div key={i} className="pt-hist-row">
                <b>{pctOf(e)}%</b>
                <span className="muted">
                  {e.right} of {e.total} right · {dayShort(e.at)}
                  {e.minutes ? ` · ${e.minutes} min` : ''}
                </span>
                {canReview(e) && (
                  <button className="link-btn" onClick={() => reopen(e)}>
                    {e.missed?.length ? 'Review what I missed' : 'See results'}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    );

  // ---------- After: the score, by topic, and what was missed ----------
  if (shown) {
    const done = shown;
    const missed = done.run.map((s, i) => i).filter((i) => done.results[i] !== true);
    return (
      <div className="pt pt-done">
        <div className="pt-score">
          <div className="pt-score-big">{done.score.pct}%</div>
          <div className="pt-score-words">
            <b>
              {done.score.right} of {done.score.total} right
            </b>
            <span className="muted">
              {done.past
                ? `${scope.title} · taken ${dayShort(done.past.at)}${done.minutes ? ` · ${done.minutes} min` : ''}`
                : `${scope.title} · ${done.minutes} min${past.length > 1 ? ` · last time ${pctOf(past[1])}%` : ''}`}
            </span>
          </div>
          <span className="grow" />
          <button className="btn" onClick={backToStudy}>
            <ArrowLeft size={14} /> Back to Study
          </button>
          <button className="btn primary" onClick={begin}>
            <RotateCcw size={14} /> {done.past ? 'Take another' : 'New practice test'}
          </button>
        </div>

        {done.score.topics.length > 0 && (
        <section className="pt-topics">
          <div className="tb-h">By topic</div>
          {done.score.topics.map((t) => (
            <div key={t.key} className="pt-topic">
              <span className="pt-topic-name">{t.name}</span>
              <span className={`pt-topic-bar ${t.right ? '' : 'none'}`} aria-hidden>
                <i style={{ width: `${(t.right / t.total) * 100}%` }} />
              </span>
              <span className="pt-topic-n">
                {t.right} of {t.total} right
              </span>
              {t.right < t.total ? (
                <button className="link-btn" onClick={() => studyTopic(t.chapter, t.key, t.name)}>
                  Study this topic
                </button>
              ) : (
                <span className="pt-topic-ok muted">All right</span>
              )}
            </div>
          ))}
        </section>
        )}

        <section className="pt-missed">
          <div className="tb-h">{missed.length ? `Review what I missed (${missed.length})` : done.score.right < done.score.total ? 'What I missed' : 'Nothing missed'}</div>
          {done.past && !done.past.kept && done.score.right < done.score.total && (
            <p className="muted">The questions you missed on this test weren’t kept: Kea keeps them for your newest {REVIEW_KEEP} practice tests in each class.</p>
          )}
          {!missed.length && !done.past?.gone && (!done.past || done.past.kept || done.score.right >= done.score.total) && <p className="muted">Every question right. A new practice test draws other questions.</p>}
          {!!done.past?.gone && (
            <p className="muted">
              {done.past.gone} question{done.past.gone === 1 ? ' you missed is' : 's you missed are'} no longer saved in this class, so {done.past.gone === 1 ? 'it' : 'they'} can’t be shown.
            </p>
          )}
          {missed.map((i) => {
            const s = done.run[i];
            const key = topicKey(s.q);
            return (
              <div key={i} className="pt-miss">
                <div className="pt-miss-head muted">
                  {s.q.section || shortCh(s.q.chapter || '')}
                  {done.results[i] === null ? ' · you didn’t answer this one' : ''}
                </div>
                <QuestionCard s={s} answer={done.answers[i]} setAnswer={() => {}} reveal result={false} onSelf={() => {}} dunno={done.results[i] === null} />
                <button className="btn sm pt-miss-study" onClick={() => studyTopic(s.q.chapter || '', key, s.q.section || shortCh(s.q.chapter || ''))}>
                  <ClipboardCheck size={13} /> Study {s.q.section || shortCh(s.q.chapter || '')}
                </button>
              </div>
            );
          })}
        </section>
      </div>
    );
  }

  // ---------- During: one question at a time, nothing marked ----------
  if (!run) return null;
  const s = run[cur];
  const answered = answers.filter(given).length;
  const left = run.length - answered;
  const setAnswer = (a: Answer) => setAnswers((p) => p.map((x, k) => (k === cur ? a : x)));
  return (
    <div className="pt pt-taking">
      <div className="pt-bar">
        <span className="pt-count">
          Question {cur + 1} <span className="muted">of {run.length}</span>
        </span>
        <span className="muted">{answered} answered</span>
        <span className="grow" />
        {deadline && (
          <span className={`pt-clock ${deadline - now < 60000 ? 'low' : ''}`} title="Time left">
            <Clock size={13} /> {clock(deadline - now)}
          </span>
        )}
      </div>
      <div className="st-dots pt-dots" role="tablist">
        {run.map((_, i) => (
          <button key={i} className={`${i === cur ? 'cur' : ''} ${given(answers[i]) ? 'answered' : ''}`} onClick={() => setCur(i)} aria-label={`Question ${i + 1}${given(answers[i]) ? ', answered' : ''}`} />
        ))}
      </div>
      <QuestionCard key={cur} num={cur + 1} s={s} answer={answers[cur]} setAnswer={setAnswer} reveal={false} result={null} onSelf={() => {}} />
      <div className="st-one-nav">
        {cur > 0 && (
          <button className="btn" onClick={() => setCur(cur - 1)}>
            <ArrowLeft size={14} /> Back
          </button>
        )}
        <span className="grow" />
        {cur < run.length - 1 ? (
          <button className={`btn ${given(answers[cur]) ? 'primary' : ''}`} onClick={() => setCur(cur + 1)}>
            {given(answers[cur]) ? 'Next' : 'Skip for now'} <ArrowRight size={14} />
          </button>
        ) : null}
      </div>
      <div className="pt-finish">
        {sure && left > 0 ? (
          <>
            <span className="muted">
              {left} question{left === 1 ? '' : 's'} not answered yet: {left === 1 ? 'it counts' : 'they count'} as wrong.
            </span>
            <button className="btn" onClick={() => setSure(false)}>
              Keep going
            </button>
            <button className="btn primary" disabled={marking} onClick={finish}>
              Finish anyway
            </button>
          </>
        ) : (
          <button className={`btn ${cur === run.length - 1 || !left ? 'primary' : ''}`} disabled={marking} onClick={() => (left ? setSure(true) : finish())}>
            {marking ? 'Marking…' : 'Finish and see my score'}
          </button>
        )}
      </div>
    </div>
  );
}
