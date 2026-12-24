// What a class site's areas are (announcements, grades, assignment folders, quizzes, discussions, the calendar, the
// content list): where D2L's API keeps each one, which of its entries count, and each entry reduced to the parts that
// matter. A Canvas school's answers arrive in the same shape (canvas.cjs), so this is the one description of a class
// site's data for both. The daily pre-check (precheck.cjs) and the class sync's site adapters (sync/d2l.cjs) both
// read through it. No Electron in here: the signed-in reader is handed in.
'use strict';
const crypto = require('crypto');

const hash = (v) => crypto.createHash('sha1').update(JSON.stringify(v)).digest('hex');
/** A gradebook category row (its total), not a graded item: D2L's GradeObjectType 9. */
const isCategory = (g) => g?.GradeObjectType === 9 || /^category$/i.test(String(g?.GradeObjectTypeName || ''));

/** The areas, reading through `getJson(rel)` → { status, data } (the signed-in class site, or recorded answers). */
function makeAreas({ getJson }) {
  const browser = { getJson };
  /**
   * What each area looks like, reduced to the parts that matter (so a changed view counter doesn't count as news).
   * `key` names each entry for the "what's new" summary.
   */
  const AREAS = {
    news: {
      rel: (v, ou) => `/d2l/api/le/${v.le}/${ou}/news/`,
      list: (d) => (Array.isArray(d) ? d : []).filter((n) => !n.IsHidden),
      entry: (n) => ({ id: n.Id, title: n.Title, at: n.LastModifiedDate || n.StartDate, body: hash(n.Body?.Text || n.Body?.Html || '') }),
      label: 'announcement'
    },
    grades: {
      rel: (v, ou) => `/d2l/api/le/${v.le}/${ou}/grades/values/myGradeValues/`,
      list: (d) => (Array.isArray(d) ? d : []),
      entry: (g) => ({ id: g.GradeObjectIdentifier, title: g.GradeObjectName, grade: g.DisplayedGrade, points: g.PointsNumerator, comment: hash(g.Comments?.Text || ''), ...(isCategory(g) ? { category: true } : {}) }),
      label: 'grade'
    },
    final: {
      rel: (v, ou) => `/d2l/api/le/${v.le}/${ou}/grades/final/values/myGradeValue`,
      list: (d) => (d ? [d] : []),
      entry: (g) => ({ id: 'final', title: 'Overall grade', grade: g.DisplayedGrade }),
      label: 'overall grade'
    },
    dropbox: {
      rel: (v, ou) => `/d2l/api/le/${v.le}/${ou}/dropbox/folders/`,
      list: (d) => (Array.isArray(d) ? d : []).filter((f) => !f.IsHidden),
      entry: (f) => ({ id: f.Id, title: f.Name, due: f.DueDate, start: f.Availability?.StartDate, end: f.Availability?.EndDate }),
      label: 'assignment'
    },
    quizzes: {
      rel: (v, ou) => `/d2l/api/le/${v.le}/${ou}/quizzes/`,
      list: (d) => (d?.Objects || []).filter((q) => q.IsActive !== false),
      entry: (q) => ({ id: q.QuizId, title: q.Name, due: q.DueDate, start: q.StartDate, end: q.EndDate }),
      label: 'quiz'
    },
    // Discussion topics (graded "online assignments" are often discussions): every forum's topics, with their dates.
    discussions: {
      rel: (v, ou) => `/d2l/api/le/${v.le}/${ou}/discussions/forums/`,
      expand: async (v, ou, forums) => {
        const out = [];
        for (const f of (Array.isArray(forums) ? forums : []).filter((x) => !x.IsHidden).slice(0, 40)) {
          const r = await browser.getJson(`/d2l/api/le/${v.le}/${ou}/discussions/forums/${f.ForumId}/topics/`).catch(() => null);
          for (const t of Array.isArray(r?.data) ? r.data : []) out.push({ ...t, ForumName: f.Name });
        }
        return out;
      },
      list: (d) => (Array.isArray(d) ? d : []).filter((t) => !t.IsHidden),
      entry: (t) => ({ id: t.TopicId, title: `${t.ForumName}: ${t.Name}`, due: t.DueDate ?? null, start: t.StartDate ?? t.UnlockStartDate ?? null, end: t.EndDate ?? t.UnlockEndDate ?? null, points: t.ScoreOutOf ?? null, grade: t.GradeItemId ?? null }),
      label: 'discussion topic'
    },
    calendar: {
      rel: (v, ou) => {
        const from = new Date(Date.now() - 7 * 864e5).toISOString();
        const to = new Date(Date.now() + 240 * 864e5).toISOString();
        return `/d2l/api/le/${v.le}/${ou}/calendar/events/myEvents/?startDateTime=${from}&endDateTime=${to}`;
      },
      // Only what's still ahead: events dropping out of the window as days pass aren't changes.
      list: (d) => (Array.isArray(d) ? d : d?.Objects || []).filter((e) => new Date(e.EndDateTime || e.StartDateTime || 0) >= new Date(Date.now() - 864e5)),
      entry: (e) => ({ id: e.CalendarEventId, title: e.Title, start: e.StartDateTime, end: e.EndDateTime }),
      label: 'calendar date'
    },
    content: {
      rel: (v, ou) => `/d2l/api/le/${v.le}/${ou}/content/toc`,
      list: (d) => {
        const out = [];
        const walk = (mods) => {
          for (const m of mods || []) {
            if (m.IsHidden) continue;
            for (const t of m.Topics || []) if (!t.IsHidden) out.push({ ...t, module: m.Title });
            walk(m.Modules);
          }
        };
        walk(d?.Modules);
        return out;
      },
      // (Table-of-contents topics carry open and close dates and the graded tool they launch, not a due date.)
      entry: (t) => ({ id: t.TopicId ?? t.Identifier, title: `${t.module}: ${t.Title}`, at: t.LastModifiedDate, due: t.DueDate ?? null, start: t.StartDateTime ?? null, end: t.EndDateTime ?? null, tool: t.ToolId ?? null, grade: t.GradeItemId ?? null }),
      label: 'content page'
    }
  };
  return AREAS;
}

module.exports = { makeAreas, hash, isCategory };
