// Every Study button outside a class page (the calendar item's Study, the item sheet's "Study for this", the class's
// week list, the Week overview) opens through here. A made-by-you class studies by mastery only (H1, audit
// 2026-12-11; Kea Suite memory/mastery-classes.md), so it goes to its mastery path (src/lib/masteryRoute.ts); every
// other class gets the ordinary Study page as before.
import { api } from '../../lib/api';
import { masteryStudyFor } from '../../lib/masteryRoute';
import { openMastery } from './Mastery';
import { openStudyHub, type StudyScope } from './StudyHub';
import { openScholar } from './scholarStore';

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
