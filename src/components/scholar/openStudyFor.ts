// Every Study button outside a class page (the calendar item's Study, the item sheet's "Study for this", the class's
// week list, the Week overview) opens through here. A made-by-you class studies by mastery only (H1, audit
// 2026-12-11; Kea Suite memory/mastery-classes.md), so it goes to its mastery path (src/lib/masteryRoute.ts); every
// other class gets the ordinary Study page as before.
import { api, type ScholarItem } from '../../lib/api';
import { masteryStudyFor } from '../../lib/masteryRoute';
import { openMastery } from './Mastery';
import { openStudyHub, type StudyScope } from './StudyHub';
import { openScholar } from './scholarStore';
import { TEST_KINDS, testChapters } from './studyReady';

/** The class's mastery map, or null for a class that isn't made by you (mastery.cjs map). */
async function masteryMapOf(courseId: string) {
  try {
    return (await api.scholar.mastery?.map(courseId)) ?? null;
  } catch {
    return null;
  }
}

export async function openStudyFor(scope: StudyScope) {
  const m = await masteryMapOf(scope.courseId);
  if (!m) return openStudyHub(scope);
  const to = masteryStudyFor(m, scope.chapters || []);
  if (to.kind === 'class') return openScholar({ name: 'class', courseId: scope.courseId });
  if (to.kind === 'review') return openMastery({ kind: 'review', courseId: scope.courseId, id: to.id });
  if (to.kind === 'test') return openMastery({ kind: 'test', courseId: scope.courseId, label: to.label });
  openMastery({ kind: 'learn', courseId: scope.courseId, label: to.label, sub: null, review: false });
}

/**
 * Every "study for this test" door (ux review 2026-12-13, item 11): the test's own Study page, its chapters ticked and
 * its readiness card (how ready you are, weakest topics, Practice test) at the top. Chapters: the test's own readings,
 * else what the class site says it covers; with neither, the class's Study page as a whole. Any other item (an
 * assignment, a reading) opens the Study page with its chapters ticked, without a test card.
 */
export function openStudyForItem(it: Pick<ScholarItem, 'id' | 'courseId' | 'courseCode' | 'title' | 'type' | 'readings' | 'covered'>) {
  const chapters = testChapters(it);
  return openStudyFor({ courseId: it.courseId, code: it.courseCode, title: it.title, chapters, ...(TEST_KINDS.has(it.type) ? { itemId: it.id } : {}), ...(chapters.length ? {} : { whole: true }) });
}
