// Home's "Continue studying" card (2026-12-13 usability review: Home had no way back into studying). One big action,
// the class and topic studied last (a made class: its path's next step), then a Study row for each other class. What
// was studied last is remembered here, from the study area's id (studyNext.ts), as `home.lastStudy`.
// A class with no practice questions yet is never the big action; it's listed last, saying so (studyNext.studyChoices).
import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, BookOpenCheck, Plus } from 'lucide-react';
import { api, type ScholarCourse } from '../../lib/api';
import { useSettings } from '../../lib/settings';
import { openScholar, useScholar } from '../scholar/scholarStore';
import { useColors } from '../scholar/kinds';
import { splitPast } from '../scholar/pastClasses';
import { openStudyFor } from '../scholar/openStudyFor';
import { openClassStudy } from '../scholar/StudyHub';
import { useSchoolHome } from './homeData';
import { agoText, isMadeClass, lastStudyOf, studyChoices, type LastStudy } from './studyNext';
import { isoDay } from './upNextRules';
import { Skeleton } from './UpNext';
import { WHead } from './widgets';

// Remember what's studied, whichever door it was opened from (Home, a class page, the calendar, Study).
let watching = false;
export function watchStudy() {
  if (watching) return;
  watching = true;
  useScholar.subscribe((s, prev) => {
    if (s.study === prev.study) return;
    const last = lastStudyOf(s.study);
    if (last) useSettings.getState().set({ 'home.lastStudy': last });
  });
}
watchStudy();

const madeByYou = isMadeClass;

/** Study a whole class: a made class goes on along its path (Continue), any other opens its Study page. */
export async function studyClass(c: ScholarCourse) {
  openScholar({ name: 'class', courseId: c.id });
  if (madeByYou(c)) return void openStudyFor({ courseId: c.id, code: c.code, title: 'Study', chapters: [] });
  const d = await api.scholar.course(c.id).catch(() => null);
  openClassStudy(c, (d?.chapters || []).map((ch) => ch.label));
}

/** Pick up the last thing studied (a made class: wherever its path is now, which may have moved on). */
function resume(last: LastStudy, c: ScholarCourse) {
  if (last.kind === 'mastery') return studyClass(c);
  openScholar({ name: 'class', courseId: c.id });
  useScholar.getState().set({ study: last.id });
}

export function ContinueStudy({ title, visible }: { title: string; visible: boolean }) {
  const last = useSettings((s) => s.values['home.lastStudy']) as LastStudy | undefined;
  const pastDays = Number(useSettings((s) => s.values['scholar.pastClassDays'])) || 0;
  const hidePast = useSettings((s) => s.values['scholar.hidePastClasses']) !== false;
  const data = useSchoolHome(visible, 7);
  const current = useMemo(() => (data ? splitPast(data.courses, isoDay(new Date()), hidePast ? pastDays : null).current.filter((c) => !c.withdrawn && !c.archived) : []), [data, hidePast, pastDays]);
  const colors = useColors(current.map((c) => c.id));
  useEffect(() => watchStudy(), []);
  // Each class's saved practice questions (made classes write theirs as you go, so they aren't counted).
  const version = useScholar((s) => s.version);
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const ids = current.filter((c) => !madeByYou(c)).map((c) => c.id).join('|');
  useEffect(() => {
    if (!visible || !ids) return;
    let live = true;
    Promise.all(ids.split('|').map((id) => api.scholar.studyPool({ courseId: id, chapters: [] }).then((p) => [id, (p || []).length] as const, () => [id, -1] as const)))
      .then((l) => live && setCounts(Object.fromEntries(l)))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [visible, ids, version]);

  // Without anything studied yet: a made class first (it has a path to continue), else the first class with questions.
  const { lead, resumed, others, empty } = useMemo(() => studyChoices(current, last?.courseId, counts), [current, last?.courseId, counts]);
  const lastCourse = resumed ? lead : undefined;

  return (
    <>
      <WHead title={title} />
      {!data ? (
        <Skeleton rows={3} tall />
      ) : !current.length ? (
        // (Up next already offers "Add your classes": this card says what it will do, without a second big button.)
        <>
          <p className="kw-empty">Once your classes are in, this is where you pick up studying where you left off: practice questions for each chapter, made for your quizzes and exams.</p>
          <button className="kh-line" data-nav onClick={() => openScholar({ name: 'add' })}>
            <Plus size={14} />{' '}
            <span className="kh-ell" style={{ whiteSpace: 'normal' }}>
              Or make your own class, on anything you want to learn
            </span>
          </button>
        </>
      ) : (
        <>
          {lead && (
            <button className="kh-action" data-nav onClick={() => (lastCourse && last ? resume(last, lastCourse) : studyClass(lead))} style={{ ['--kc' as any]: colors.course(lead.id) }}>
              <span className="kh-action-ic">
                <BookOpenCheck size={20} />
              </span>
              <span className="kh-main">
                <span className="kh-title" title={`${lastCourse ? 'Continue' : madeByYou(lead) ? 'Continue' : 'Study'} ${lead.code}`}>
                  {lastCourse || madeByYou(lead) ? 'Continue' : 'Study'} {lead.code}
                </span>
                <span className="kh-sub" style={{ whiteSpace: 'normal' }}>{lastCourse && last ? `${last.label} · ${agoText(last.at)}` : madeByYou(lead) ? 'The next step on your path' : empty.has(lead.id) ? 'No practice questions yet: see how to get them' : 'Practice questions by chapter and topic'}</span>
              </span>
              <span className="kh-cta">
                {lastCourse || madeByYou(lead) ? 'Continue' : 'Start'} <ArrowRight size={15} />
              </span>
            </button>
          )}
          {others.length > 0 && (
            <ul className="kh-list" aria-label="Your other classes">
              {others.map((c, i) => (
                <li key={c.id}>
                  <button className="kh-row" data-nav tabIndex={i === 0 ? 0 : -1} onClick={() => void studyClass(c)} aria-label={`${madeByYou(c) ? 'Continue' : 'Study'} ${c.code}${empty.has(c.id) ? ', no practice questions yet' : ''}`} title={empty.has(c.id) ? 'This class has no practice questions yet. Its Study page says how to get them.' : undefined}>
                    <span className="kh-dot" style={{ background: colors.course(c.id) }} />
                    <span className="kh-name" title={c.name}>
                      {c.code}
                    </span>
                    <span className="kh-meta">{madeByYou(c) ? 'Made by you · Continue' : empty.has(c.id) ? 'No questions yet' : 'Study'}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}
