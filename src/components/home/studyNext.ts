// Home's "Continue studying" card (2026-12-13 usability review): what the student studied last, read from the id the
// full-window study area opened (useScholar's `study`, studyIds.ts), so Home can offer to pick it up again. Plain
// TypeScript with no React or window: test/home/studyNext.test.mjs runs it directly. The card is ContinueStudy.tsx.

/** The last thing studied, kept in settings as `home.lastStudy`. */
export interface LastStudy {
  /** The study area's id, to open it again ("stream:…", "hub:…"); for a made class's path, its mastery id. */
  id: string;
  kind: 'stream' | 'page' | 'mastery';
  courseId: string;
  /** The class's code ('' for a made class's path, whose id doesn't carry it: filled in from the class list). */
  code: string;
  /** What was studied, in a few words: "Ch 3, Ch 4", "Study for Quiz 4", "Chapter 2 · 2.1". */
  label: string;
  /** When (ISO). */
  at: string;
}

const short = (label: string) => String(label || '').replace(/^Chapter\s+/i, 'Ch ');
const json = (s: string) => {
  try {
    return JSON.parse(decodeURIComponent(s));
  } catch {
    return null;
  }
};
/** "Ch 3, Ch 4", or "Ch 1, Ch 2 and 4 more". */
export function chaptersText(chapters: string[]) {
  const list = (chapters || []).filter(Boolean).map(short);
  if (!list.length) return '';
  return list.length <= 3 ? list.join(', ') : `${list.slice(0, 2).join(', ')} and ${list.length - 2} more`;
}

/**
 * What a study id is worth remembering as, or null for ones that aren't "studying a class" (a single saved set, a Kea
 * Hub practice set, the readings, the question editor).
 */
export function lastStudyOf(id: string | null | undefined, now = new Date()): LastStudy | null {
  if (!id) return null;
  const at = now.toISOString();
  if (id.startsWith('stream:')) {
    const s = json(id.slice(7));
    if (!s?.courseId) return null;
    const label = s.title || chaptersText(s.chapters) || (s.bookmarks ? 'Bookmarked questions' : 'The whole class');
    return { id, kind: 'stream', courseId: String(s.courseId), code: String(s.code || ''), label: String(label), at };
  }
  if (id.startsWith('hub:')) {
    const s = json(id.slice(4));
    if (!s?.courseId) return null;
    const picked: string[] = Array.isArray(s.selected) && s.selected.length ? s.selected : [];
    const label = s.title && s.title !== 'Study' ? s.title : chaptersText(picked) || 'Study';
    return { id, kind: 'page', courseId: String(s.courseId), code: String(s.code || ''), label: String(label), at };
  }
  if (id.startsWith('mastery:')) {
    const p = id.split(':');
    const d = (x?: string) => {
      try {
        return decodeURIComponent(x || '');
      } catch {
        return '';
      }
    };
    const courseId = d(p[2]);
    if (!courseId) return null;
    const label = p[1] === 'learn' ? [d(p[3]), d(p[4])].filter(Boolean).join(' · ') : p[1] === 'test' ? `${d(p[3])} test` : p[1] === 'review' ? 'Cumulative review' : '';
    if (!label) return null;
    return { id, kind: 'mastery', courseId, code: '', label, at };
  }
  return null;
}

/** "just now", "5 min ago", "3 h ago", "yesterday", "4 days ago", or the date. */
export function agoText(iso: string, now = new Date()) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const min = Math.round((now.getTime() - t) / 60000);
  if (min < 2) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 20) return `${h} h ago`;
  const days = Math.round(h / 24);
  if (days <= 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** A class made in Kea ("Made by you"): its path writes its own questions as you go. */
export const isMadeClass = (c: { synthetic?: boolean; term?: string }) => !!c.synthetic && c.term === 'Made by you';

/**
 * Which classes the card offers, and how (round 2 of the review: HIST 201, with no questions at all, was offered like
 * any other and led to a page of empty chapters). `counts`: each class's saved practice questions (null while they're
 * read; a class not in it is taken to have some). A class with none is never the big Continue action unless every class
 * is like that, and is listed last with that said (`empty`). Made classes always count as having questions.
 * The lead is the class studied last, else a made class, else the first class with questions, else the first class.
 */
export function studyChoices<C extends { id: string; synthetic?: boolean; term?: string }>(classes: C[], lastId: string | null | undefined, counts: Record<string, number> | null, more = 4) {
  const empty = new Set(classes.filter((c) => !isMadeClass(c) && counts != null && counts[c.id] === 0).map((c) => c.id));
  const has = (c: C) => !empty.has(c.id);
  const last = lastId ? classes.find((c) => c.id === lastId && has(c)) : undefined;
  const lead = last || classes.find(isMadeClass) || classes.find(has) || classes[0];
  const rest = classes.filter((c) => c !== lead);
  const others = [...rest.filter(has), ...rest.filter((c) => !has(c))].slice(0, more);
  return { lead, resumed: !!last, others, empty };
}
