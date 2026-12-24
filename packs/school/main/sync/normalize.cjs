// A class site's answers as plain entries the class sync, the vault and the side-by-side check all read the same
// way, whichever site they came from. The input is the shape D2L's API answers in (a Canvas school's answers are put
// into it by canvas.cjs; a page read as text is put into it by the general reader), so there is one set of rules.
//
// An entry:
//   { key          '<area>:<id>', the same every sync
//     area         news | dropbox | quizzes | discussions | calendar | content | grades | final | page | line
//     kind         what it is (the scan engine's kinds: assignment, quiz, exam, discussion, lab_handout, reading,
//                  lecture… ; or announcement, grade, page, event)
//     title, date ('YYYY-MM-DD' in the student's own time zone, or null), time ('HH:MM' or null)
//     opens, closes (ISO), points, url, module
//     text         its own words as plain text (instructions, an announcement's body, a page)
//     rubric       [{ name, criteria: [{ name, levels: [{ points, text }] }] }]
//     files        [{ title, url }]
//     modified     when the site says it last changed (ISO) or ''
//     stamp        a fingerprint of everything above: an entry whose stamp didn't change isn't read again }
// No Electron in here.
'use strict';
const { makeAreas, hash, isCategory } = require('./d2lAreas.cjs');
const { htmlToText } = require('../compact.cjs');
const { classify } = require('./extract.cjs');

const LIST = makeAreas({ getJson: async () => ({ status: 404, data: null }) });
const pad = (n) => String(n).padStart(2, '0');
/** An ISO time as the student's own day and clock time. */
function local(isoTime) {
  if (!isoTime) return { date: null, time: null };
  const d = new Date(isoTime);
  if (Number.isNaN(d.getTime())) return { date: null, time: null };
  return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
}
const rich = (v, home) => {
  if (!v) return '';
  if (typeof v === 'string') return /<\/?[a-z][^>]*>/i.test(v) ? htmlToText(v, home) : v.trim();
  return (v.Html || v.Content ? htmlToText(v.Html || v.Content, home) : String(v.Text || '')).trim();
};
const abs = (u, home) => {
  try {
    return u ? new URL(u, home || undefined).href : '';
  } catch {
    return '';
  }
};
const rubricOf = (a) =>
  (a?.Rubrics || [])
    .map((r) => ({
      name: String(r.Name || 'Rubric'),
      criteria: (r.CriteriaGroups || []).flatMap((g) => g.Criteria || []).map((c) => ({ name: String(c.Name || '').trim(), levels: (c.Cells || []).map((x) => ({ points: x.Points ?? null, text: rich(x.Description) || String(x.Description || '') })) }))
    }))
    .filter((r) => r.criteria.length);
const filesOf = (x, home) => [
  ...(x.Attachments || []).map((f) => ({ title: String(f.FileName || f.Name || 'file'), url: abs(f.KeaUrl || f.Url || '', home) })),
  ...(x.KeaFiles || []).map((f) => ({ title: String(f.FileName || 'file'), url: abs(f.KeaUrl || '', home) })),
  ...(x.LinkAttachments || []).map((f) => ({ title: String(f.LinkName || 'link'), url: abs(f.Href || '', home) }))
];
const finish = (e) => {
  const clean = Object.fromEntries(Object.entries(e).filter(([, v]) => v !== undefined));
  return { ...clean, stamp: hash(clean).slice(0, 16) };
};

/** One area's answer as entries. `o`: { home, ou, platform }. An area nobody described gives none. */
function entries(area, data, o = {}) {
  const a = LIST[area];
  if (!a || data == null) return [];
  const home = o.home || '';
  const ou = o.ou;
  const d2l = o.platform !== 'canvas';
  const out = [];
  // (The calendar: every event the site sent. The daily check's own list leaves out the days already past, because it
  // watches for changes; the sync keeps the class's whole calendar.)
  const list = area === 'calendar' ? (Array.isArray(data) ? data : data?.Objects || []) : a.list(data);
  for (const x of list) {
    if (area === 'news')
      out.push({ key: `news:${x.Id}`, area, kind: 'announcement', title: String(x.Title || 'Announcement'), ...when(x.StartDate || x.CreatedDate), url: d2l && ou ? abs(`/d2l/le/news/${ou}/${x.Id}/view`, home) : abs(x.KeaUrl || '', home), text: rich(x.Body, home), files: filesOf(x, home), modified: x.LastModifiedDate || x.StartDate || '' });
    else if (area === 'dropbox')
      out.push({
        key: `dropbox:${x.Id}`,
        area,
        kind: classify(x.Name) || 'assignment',
        title: String(x.Name || 'Assignment'),
        ...when(x.DueDate, true),
        opens: x.Availability?.StartDate || null,
        closes: x.Availability?.EndDate || null,
        points: x.Assessment?.ScoreDenominator ?? null,
        url: abs(x.KeaUrl || (d2l && ou ? `/d2l/lms/dropbox/user/folder_submit_files.d2l?db=${x.Id}&ou=${ou}` : ''), home),
        text: rich(x.CustomInstructions, home),
        rubric: rubricOf(x.Assessment),
        files: filesOf(x, home),
        modified: ''
      });
    else if (area === 'quizzes')
      out.push({
        key: `quiz:${x.QuizId}`,
        area,
        kind: gradedKind(x.Name, 'quiz'),
        title: String(x.Name || 'Quiz'),
        ...when(x.DueDate || x.EndDate, true),
        opens: x.StartDate || null,
        closes: x.EndDate || null,
        points: x.KeaPoints ?? null,
        url: abs(x.KeaUrl || (d2l && ou ? `/d2l/lms/quizzing/user/quiz_summary.d2l?qi=${x.QuizId}&ou=${ou}` : ''), home),
        text: rich(x.Description, home) || rich(x.Instructions, home),
        modified: ''
      });
    else if (area === 'discussions')
      out.push({
        key: `topic:${x.TopicId}`,
        area,
        kind: 'discussion',
        title: x.ForumName && x.ForumName !== 'Discussion' && x.ForumName !== x.Name ? `${x.ForumName}: ${x.Name}` : String(x.Name || 'Discussion'),
        ...when(x.DueDate ?? x.EndDate ?? x.UnlockEndDate ?? null, true),
        opens: x.StartDate ?? x.UnlockStartDate ?? null,
        closes: x.EndDate ?? x.UnlockEndDate ?? null,
        points: x.ScoreOutOf ?? null,
        url: abs(x.KeaUrl || (d2l && ou ? `/d2l/le/${ou}/discussions/topics/${x.TopicId}/View` : ''), home),
        text: rich(x.Description, home),
        modified: ''
      });
    else if (area === 'calendar') out.push({ key: `event:${x.CalendarEventId}`, area, kind: classify(x.Title) || 'event', title: String(x.Title || 'Event'), ...when(x.StartDateTime), closes: x.EndDateTime || null, text: rich(x.Description, home), location: String(x.Location || x.LocationName || '') || undefined, modified: '' });
    else if (area === 'content')
      out.push({
        key: `content:${x.TopicId ?? x.Identifier}`,
        area,
        kind: 'page',
        title: String(x.Title || 'Page'),
        module: String(x.module || ''),
        ...when(x.DueDate ?? null, true),
        opens: x.StartDateTime ?? null,
        closes: x.EndDateTime ?? null,
        url: abs(x.KeaUrl || x.Url || '', home),
        fileType: x.TypeIdentifier || undefined,
        text: rich(x.Description, home),
        modified: x.LastModifiedDate || ''
      });
    else if (area === 'grades' && !isCategory(x)) out.push({ key: `grade:${x.GradeObjectIdentifier}`, area, kind: 'grade', title: String(x.GradeObjectName || 'Grade'), date: null, time: null, grade: x.DisplayedGrade ?? null, points: x.PointsDenominator ?? null, earned: x.PointsNumerator ?? null, text: rich(x.Comments, home), modified: x.LastModifiedDate || x.LastModified || '' });
    else if (area === 'final') out.push({ key: 'grade:final', area, kind: 'grade', title: 'Overall grade', date: null, time: null, grade: x.DisplayedGrade ?? null, modified: '' });
  }
  return out.map(finish);
}
/** A due time's day and clock; `due`: 23:59 stays as the site gave it. */
function when(isoTime) {
  const { date, time } = local(isoTime);
  return { date, time };
}
/** A quiz area's entry is a quiz unless its own name says exam, test or practical. */
function gradedKind(title, fallback) {
  const k = classify(title);
  return ['exam', 'final_exam', 'lab_practical', 'pre_lab_quiz', 'quiz'].includes(k) ? k : fallback;
}

/** A page read as text → its page entry and one entry per dated line (extract.cjs). */
function pageEntries(page, o = {}) {
  const { datedLines } = require('./extract.cjs');
  const url = String(page.url || '');
  const id = hash(url || page.title || '').slice(0, 12);
  const text = String(page.text || '').trim();
  const out = [{ key: `page:${id}`, area: 'page', kind: 'page', title: String(page.title || url || 'Page').slice(0, 200), date: null, time: null, url, text, modified: page.modified || '' }];
  for (const l of datedLines(text, o)) out.push({ key: `line:${hash([url, l.kind, l.title.toLowerCase()]).slice(0, 12)}`, area: 'line', kind: l.kind, title: l.title, date: l.date, time: l.time, module: l.module || undefined, url, wording: l.wording, from: `page:${id}`, modified: '' });
  return out.map(finish);
}

module.exports = { entries, pageEntries, local, AREAS: Object.keys(LIST) };
