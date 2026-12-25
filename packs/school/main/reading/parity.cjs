// The scan engine's other duties, checked between the real class database and the side-by-side one the new reading
// fills (sync/compare.cjs PARITY). Each is kept only when it is shown to be: `ok: null` means nobody could check.
//   old, now: one class of classVault.readDatabase() from each database;  audit: the engine's `reading-audit`
// No Electron in here.
'use strict';
const { norm, sameWork } = require('../sync/compare.cjs');

const live = (c) => (c?.items || []).filter((i) => i.date);
const twin = (list, i) => {
  const k = norm(i.title);
  return list.find((x) => norm(x.title) === k || sameWork(norm(x.title), k)) || null;
};

function parity(old, now, audit = null, o = {}) {
  const mine = live(now);
  const out = [];
  // Hand-in links: every item the scan gave one still has one.
  const linked = live(old).filter((i) => i.submission_url);
  const lost = linked.filter((i) => !twin(mine, i)?.submission_url);
  out.push({ duty: 'handInLinks', ok: !lost.length, note: lost.length ? `${lost.length} of ${linked.length} hand-in links are not in the new reading` : `${linked.length} kept` });
  // Extensions: the student's own extended dates (o.extended: [{ title, date }] from the scan's history).
  if (o.extended) {
    const moved = o.extended.filter((x) => twin(mine, x)?.date?.slice(0, 10) !== x.date);
    out.push({ duty: 'extensions', ok: !moved.length, note: moved.length ? `${moved.length} of ${o.extended.length} extended dates are not kept` : `${o.extended.length} kept` });
  }
  // Curriculum: chapters, outcomes and the weekly readings.
  const weekly = (c) => (c?.items || []).filter((i) => i.item_type === 'weekly_reading').length;
  const had = { chapters: old?.chapters?.length || 0, outcomes: old?.outcomes?.length || 0, weekly: weekly(old) };
  const has = { chapters: now?.chapters?.length || 0, outcomes: now?.outcomes?.length || 0, weekly: weekly(now) };
  const short = Object.keys(had).filter((k) => has[k] < had[k]);
  out.push({ duty: 'curriculum', ok: !short.length, note: short.length ? short.map((k) => `${has[k]} of ${had[k]} ${k === 'weekly' ? 'weekly readings' : k}`).join(', ') : 'kept' });
  // History: every item the new reading made has its history.
  if (audit?.history) out.push({ duty: 'history', ok: audit.history.items === audit.history.with_history, note: `${audit.history.with_history} of ${audit.history.items} items have their history` });
  // (Hidden graded work is raised by the daily check from the gradebook; finding what it is was the scan's reading.
  // Nothing here can show the new reading does that, so it stays unchecked.)
  return out;
}

/** The student's own extended due dates the scan applied, from a class database's item history: [{ title, date }]. */
async function extendedDates(dbFile, courseId) {
  const fs = require('fs');
  const path = require('path');
  if (!fs.existsSync(dbFile)) return null;
  const SQL = await require('sql.js')({ locateFile: (f) => path.join(path.dirname(require.resolve('sql.js')), f) });
  const db = new SQL.Database(fs.readFileSync(dbFile));
  try {
    const st = db.prepare("SELECT DISTINCT i.title AS title, i.date AS date FROM academic_items i JOIN item_events e ON e.row_id = i.id WHERE i.course_id = ? AND e.reason LIKE 'Your own due date%' AND i.status NOT IN ('superseded', 'cancelled') AND i.date IS NOT NULL");
    st.bind([courseId]);
    const out = [];
    while (st.step()) {
      const r = st.getAsObject();
      out.push({ title: String(r.title), date: String(r.date).slice(0, 10) });
    }
    st.free();
    return out;
  } catch {
    return null; // (a database from before the item history)
  } finally {
    db.close();
  }
}

module.exports = { parity, extendedDates };
