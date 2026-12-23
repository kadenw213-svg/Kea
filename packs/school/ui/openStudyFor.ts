// Every Study button outside a class page (the calendar item's Study, the item sheet's "Study for this", the class's
// week list, the Week overview) opens through here. Since Kea 0.180 a class you made opens the same Study page as a
// scanned class (owner, 2026-12-16: "format the generated classes just like the scanned ones"); only a made class that
// is still being made goes to its class page, which says so.
import { api, type ScholarItem } from '../../../src/core/packs/api/app';
import { openStudyHub, type StudyScope } from './StudyHub';
import { openScholar } from './scholarStore';
import { TEST_KINDS, testChapters } from './studyReady';

/** Whether this is a made class that isn't ready yet (madeStudy.cjs map: making). */
async function stillMaking(courseId: string) {
  try {
    return !!(await api.scholar.made?.map(courseId))?.making;
  } catch {
    return false;
  }
}

export async function openStudyFor(scope: StudyScope) {
  if (await stillMaking(scope.courseId)) return openScholar({ name: 'class', courseId: scope.courseId });
  openStudyHub(scope);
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
