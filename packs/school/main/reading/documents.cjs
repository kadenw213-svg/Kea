// The documents of a class that the new reading reads: what Kea fetched itself, as text.
//
//   fromSnapshot(snapshot)   from the class sync's snapshot (sync/sync.cjs): each announcement, and each content page
//                            of the class site with its own text. The site's own records (assignment folders,
//                            quizzes, discussions) are not documents: they reach the class database as records.
//   files(snapshot)          the content entries that are files (a syllabus PDF, a Word schedule): downloaded and
//                            turned into text by the caller (reading/live.cjs), then given to fromFile.
//   fromFile(entry, text, o) one of those, as a document
//   fromSources(sources)     for the side-by-side script: the documents the scan engine saved as text
// A document: { key, title, url, source_type, text, posted?, scanned?, recipe? }. `key` stays the same while the
// page is the same page, so a changed page replaces what it gave before.
// No Electron in here.
'use strict';

const MAX_TEXT = 400000;
const FILE = /\.(pdf|docx|pptx)(\?|#|$)/i;

/** The scan engine's source type for a page, from its title: what the page is decides which of two dates stands. */
function typeOf(title, fallback = 'd2l_content') {
  const t = String(title || '').toLowerCase();
  if (/\bsyllabus\b/.test(t)) return 'syllabus';
  if (/\b(schedule|calendar|due dates?|course outline|timeline)\b/.test(t)) return 'd2l_schedule_page';
  if (/\blab\b.*\b(handout|manual|report)\b/.test(t)) return 'lab_handout';
  return fallback;
}
const clean = (s) => String(s || '').replace(/\r\n?/g, '\n').slice(0, MAX_TEXT);

function fromSnapshot(snapshot) {
  const out = [];
  const general = snapshot?.adapter === 'general';
  for (const [area, a] of Object.entries(snapshot?.areas || {}))
    for (const e of a.entries || []) {
      if (area === 'announcements' && String(e.text || '').trim())
        out.push({ key: e.key, title: e.title, url: e.url || '', source_type: 'd2l_announcements', text: clean(`${e.title}\n\n${e.text}`), posted: e.modified || (e.date ? `${e.date}T${e.time || '00:00'}:00` : '') });
      else if (area === 'content' && String(e.detail || e.text || '').trim().length > 40 && !FILE.test(e.url || ''))
        out.push({ key: e.key, title: e.title, url: e.url || '', source_type: typeOf(e.title), text: clean(e.detail || e.text) });
      else if (e.area === 'page' && String(e.text || '').trim())
        // (A site Kea has no adapter for: its pages, read by a recipe when one works.)
        out.push({ key: e.key, title: e.title, url: e.url || '', source_type: typeOf(e.title, 'other'), text: clean(e.text), recipe: general });
    }
  return out;
}

/** Content entries that are files worth reading as text. */
const files = (snapshot) => (snapshot?.areas?.content?.entries || []).filter((e) => e.url && FILE.test(e.url)).map((e) => ({ key: e.key, title: e.title, url: e.url, stamp: e.stamp || e.modified || '', ext: FILE.exec(e.url)[1].toLowerCase() }));

/** o: { pagesWithoutText } from the engine's `doc-text`: a file that is mostly pictures of pages can't be read by code. */
const fromFile = (entry, text, o = {}) => ({ key: entry.key, title: entry.title, url: entry.url, source_type: typeOf(entry.title, entry.ext === 'pdf' ? 'linked_pdf' : 'linked_doc'), text: clean(text), ...(o.scanned ? { scanned: true } : {}) });

function fromSources(sources) {
  return (sources || [])
    .filter((s) => String(s.text || '').trim())
    .map((s) => ({ key: `source:${s.id}`, title: s.title || s.source_type || 'Document', url: s.url || '', source_type: s.source_type || 'other', text: clean(s.text), posted: s.source_type === 'd2l_announcements' ? String(s.modified_at || s.retrieved_at || '').replace(' ', 'T') : '', at: String(s.retrieved_at || '') }))
    .sort((a, b) => a.at.localeCompare(b.at));
}

module.exports = { fromSnapshot, files, fromFile, fromSources, typeOf };
