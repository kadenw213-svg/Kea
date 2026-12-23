// Practice tests and saved sets: the one place for everything besides the Study page's chapters (ux review
// 2026-12-13, item 10: the 66 saved sets had no way in). Opened from the Study page's "Other ways to study" line (the
// player's "sets:<courseId>"), and still the School 'resources' view for every class.
//   1. Practice tests you took (PracticeTest.tsx), by test, with every score and Take another. Each score reopens that
//      test's results and what you missed (kept for the newest few tests per class: studyReady.addHistory).
//   2. Practice exams you took before practice tests (sets with a score), and the ones Kea made, folded.
//   3. Your own sets: made here or imported from Quizlet (cards: Flashcards, Learn, Match open from them).
// The chapters themselves are studied from the Study page only (one place, not two lists of chapters).
import { useMemo, useState } from 'react';
import { ClipboardCheck, ClipboardList, ClipboardPaste, Layers, Plus } from 'lucide-react';
import type { ScholarCourse, StudySet } from '../../../src/core/packs/api/app';
import { useSetting } from '../../../src/core/packs/api/settings';
import { SetRow, openStudySet, useStudySets } from './Study';
import { HISTORY_KEY, PracticeEntry, PracticeHistory, canReview, chapterRange, pctOf, practiceId } from './studyReady';
import './styles/studyReady.css';

const dayShort = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

export function ResourcesView({ courses, courseId }: { courses: ScholarCourse[]; courseId?: string }) {
  const sets = useStudySets();
  const history = useSetting<PracticeHistory>(HISTORY_KEY);
  const [filter, setFilter] = useState<string>(courseId || '');
  const shown = courseId || filter;
  const inClass = (s: StudySet) => !shown || s.courseId === shown;
  const codeOf = (id: string) => courses.find((c) => c.id === id)?.code || (sets || []).find((s) => s.courseId === id)?.courseCode || '';

  // Practice tests taken, newest test first, each with its scores newest first.
  const tests = useMemo(() => {
    const out: { courseId: string; key: string; title: string; chapters: string[]; itemId?: string; entries: PracticeHistory[string][string] }[] = [];
    for (const [cid, byTest] of Object.entries(history || {}))
      if (!shown || cid === shown)
        for (const [key, entries] of Object.entries(byTest || {})) {
          if (!entries?.length) continue;
          const last = entries[entries.length - 1];
          out.push({ courseId: cid, key, title: last.title, chapters: last.chapters || [], itemId: last.itemId, entries: [...entries].reverse() });
        }
    return out.sort((a, b) => b.entries[0].at.localeCompare(a.entries[0].at));
  }, [history, shown]);
  const ready = (sets || []).filter((s) => s.status === 'ready' && inClass(s));
  const taken = ready.filter((s) => s.kind === 'exam' && s.attempts > 0 && s.source !== 'mine');
  const kea = ready.filter((s) => s.kind === 'exam' && !s.attempts && s.source !== 'mine' && !s.bank);
  const mine = (sets || []).filter((s) => s.source === 'mine' && inClass(s));
  const making = (sets || []).filter((s) => s.status !== 'ready' && s.source !== 'mine' && inClass(s));
  const classes = courses.length > 1 && !courseId;
  const scopeOf = (t: (typeof tests)[number]) => ({ courseId: t.courseId, code: codeOf(t.courseId), title: t.title || chapterRange(t.chapters), chapters: t.chapters, ...(t.itemId ? { itemId: t.itemId } : {}) });
  const review = (t: (typeof tests)[number], e: PracticeEntry) => openStudySet(practiceId({ ...scopeOf(t), review: { key: t.key, at: e.at } }));

  return (
    <div className={courseId ? 'res sets-page' : 'sch-page res sets-page'}>
      {!courseId && (
        <>
          <h1 className="sch-title">Practice tests and saved sets</h1>
          <p className="sch-sub">The practice tests you took (open one to see its results and what you missed), practice exams Kea made, and sets you made or imported. Chapters are studied from each class’s Study page.</p>
        </>
      )}
      {classes && (
        <div className="seg-mini res-classes">
          <button className={!filter ? 'on' : ''} onClick={() => setFilter('')}>
            All classes
          </button>
          {courses.map((c) => (
            <button key={c.id} className={filter === c.id ? 'on' : ''} onClick={() => setFilter(c.id)}>
              {c.code}
            </button>
          ))}
        </div>
      )}

      {sets === null ? (
        <div className="spinner" />
      ) : (
        <>
          <section className="sets-sec">
            <h2 className="sch-h2">Practice tests you took</h2>
            {!tests.length && !taken.length ? (
              <div className="muted res-empty">
                <ClipboardCheck size={15} /> None yet. Take one from the Study page (Practice test), or from a coming test’s card there; your scores show here.
              </div>
            ) : (
              <div className="st-list">
                {tests.map((t) => (
                  <div key={`${t.courseId}|${t.key}`} className="st-row ready sets-test">
                    <ClipboardCheck size={16} />
                    <div className="st-text">
                      <div className="st-title">
                        {!shown && <span className="st-code">{codeOf(t.courseId)}</span>}
                        {t.title}
                      </div>
                      <div className="muted st-meta">
                        {t.entries.slice(0, 6).map((e, i) => (
                          <span key={i} className="sets-score">
                            {i ? ' · ' : ''}
                            {canReview(e) ? (
                              <button className="link-btn" onClick={() => review(t, e)} title={`Open this test’s results (${dayShort(e.at)})`}>
                                <b>{pctOf(e)}%</b> {dayShort(e.at)}
                              </button>
                            ) : (
                              <>
                                <b>{pctOf(e)}%</b> {dayShort(e.at)}
                              </>
                            )}
                          </span>
                        ))}
                        {t.entries.length > 6 ? ` · and ${t.entries.length - 6} more` : ''}
                      </div>
                    </div>
                    {canReview(t.entries[0]) && (
                      <button className="btn sm" onClick={() => review(t, t.entries[0])} title="The last one’s score by topic, and every question you missed with the right answer">
                        {t.entries[0].missed?.length ? 'Review what I missed' : 'See results'}
                      </button>
                    )}
                    {t.chapters.length > 0 && (
                      <button className="btn sm tonal" onClick={() => openStudySet(practiceId(scopeOf(t)))}>
                        Take another
                      </button>
                    )}
                  </div>
                ))}
                {/* (Practice exams taken before there were practice tests: their best score.) */}
                {taken.map((s) => (
                  <SetRow key={s.id} s={s} showCourse={!shown} />
                ))}
              </div>
            )}
          </section>

          {(kea.length > 0 || making.length > 0) && (
            <section className="sets-sec">
              <details>
                <summary>
                  <h2 className="sch-h2 sets-inline">Practice exams Kea made</h2> <span className="muted">({kea.length + making.length})</span>
                </summary>
                <p className="muted sets-note">Each is a fixed set of questions on a chapter or a test. Take one to answer it question by question with the answer after each.</p>
                <div className="st-list">
                  {[...making, ...kea].map((s) => (
                    <SetRow key={s.id} s={s} showCourse={!shown} />
                  ))}
                </div>
              </details>
            </section>
          )}

          <section className="sets-sec res-practice">
            <div className="res-practice-head">
              <h2 className="sch-h2">Your own sets</h2>
              <button className="link-btn" onClick={() => openStudySet('edit:new')}>
                <Plus size={13} /> Make a set
              </button>
              <button className="link-btn" onClick={() => openStudySet('edit:import')}>
                <ClipboardPaste size={13} /> Import from Quizlet
              </button>
            </div>
            {!mine.length ? (
              <div className="muted res-empty">
                <ClipboardList size={15} /> Sets you make or import show here: study them as flashcards, Learn or Match.
              </div>
            ) : (
              <div className="st-list">
                {mine.map((s) => (
                  <SetRow key={s.id} s={s} showCourse={!shown} />
                ))}
              </div>
            )}
          </section>
          <p className="muted res-foot">
            <Layers size={13} /> Every question here is also in its chapter on the Study page, with its mastery.
          </p>
        </>
      )}
    </div>
  );
}
