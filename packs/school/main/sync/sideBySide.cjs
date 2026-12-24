// The side-by-side check, run on a profile's own files: for every class of every class site, what the scan engine's
// class database holds against what the class sync reads (sync/compare.cjs says how they compare).
//
// The sync's side comes from one of:
//   recorded   the class site's own answers as the daily check saved them (<site>/scholar/data/digests/kea-precheck/
//              <day>/<CODE>-<area>.json: exactly what the site sent), run through the site's adapter. Nothing is
//              fetched, so it runs on a copy of a profile with no sign-in.
//   snapshots  what the class sync itself kept after it ran in Kea (<site>/sync/<CODE>.json).
// and, either way, the dated lines of the class's documents as text (the syllabus, the schedule: the database's saved
// text of them), counted separately so the report says how much comes from the site's records alone.
// No Electron in here.
'use strict';
const fs = require('fs');
const path = require('path');
const S = require('./sync.cjs');
const A = require('./adapters.cjs');
const C = require('./compare.cjs');
const { createLadder } = require('../../../../electron/core/packs/api.cjs').ladder;

/** The newest saved answer for each area of each class: { CODE: { area: file } }. */
function recordedFiles(siteDir) {
  const base = path.join(siteDir, 'scholar', 'data', 'digests', 'kea-precheck');
  const out = {};
  let days = [];
  try {
    days = fs.readdirSync(base).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  } catch {}
  for (const d of days)
    for (const f of fs.readdirSync(path.join(base, d))) {
      const m = /^(.+)-([a-z]+)\.json$/.exec(f);
      if (!m || f.endsWith('.min.json') || !A.d2l.areas.includes(m[2])) continue;
      (out[m[1]] = out[m[1]] || {})[m[2]] = path.join(base, d, f);
    }
  return out;
}
/** An adapter whose only rung hands back a saved answer. */
const recordedAdapter = (adapter, files) => ({
  ...adapter,
  rungs: (_t, cls, area) => ({
    api: async () => {
      const f = files[cls.code]?.[area];
      return f ? { via: 'api', data: JSON.parse(fs.readFileSync(f, 'utf8')) } : null;
    }
  })
});

const siteInfo = (siteDir) => {
  for (const f of ['school.json', path.join('scholar', 'school.json')]) {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(siteDir, f), 'utf8'));
      if (j && j.home) return j;
    } catch {}
  }
  return {};
};

/**
 * One class site's folder (<profile>/packs/school/profiles/<site>).
 * o: { home?, platform?, recorded? ({ CODE: { area: data } } instead of the saved files), documents (default true) }
 * → { site, source: 'recorded' | 'snapshots' | 'none', classes: [{ code, name, source, result, siteOnly, documents }] }
 */
async function compareSite(siteDir, o = {}) {
  const { readDatabase } = require('../classVault.cjs');
  const dbFile = path.join(siteDir, 'scholar', 'data', 'academic_sync.db');
  const info = siteInfo(siteDir);
  const home = o.home || info.home || '';
  const files = recordedFiles(siteDir);
  const classes = [];
  for (const c of await readDatabase(dbFile)) {
    const course = c.course;
    if (course.is_synthetic) continue;
    const code = course.course_code;
    const cls = { ou: String(course.d2l_identifier || ''), code, name: course.name || '', term: termOf(course) };
    const adapter = A.pick(course.d2l_url || home, o.platform || info.platform);
    let snapshot = null;
    let source = 'none';
    const rec = o.recorded?.[code];
    if (rec || files[code]) {
      const given = rec ? { ...adapter, rungs: (_t, _c, area) => ({ api: async () => (rec[area] != null ? { via: 'api', data: rec[area] } : null) }) } : recordedAdapter(adapter, files);
      const r = await S.syncClass({ adapter: given, t: { home: home || course.d2l_url || '', platform: adapter.id }, cls, before: null, ladder: (rungs) => createLadder(rungs, { retries: 0 }) });
      snapshot = r.snapshot;
      source = 'recorded';
    } else {
      snapshot = S.read(S.fileFor(path.join(siteDir, 'sync'), code));
      if (snapshot) source = 'snapshots';
    }
    const docs = o.documents === false ? [] : c.sources.filter((s) => String(s.text || '').trim());
    // (Neither yet: the class's documents alone still say whether their dated lines are read the same.)
    if (source === 'none' && docs.length) source = 'documents';
    const old = c.items.map((i) => ({ id: i.id, kind: i.item_type, title: i.title, date: i.date ? String(i.date).slice(0, 10) : null, time: i.due_time ? String(i.due_time).slice(0, 5) : null }));
    const texts = docs.map((s) => ({ title: s.title || s.source_type || 'Document', url: s.url || `source:${s.id}`, text: s.text }));
    const siteOnly = C.compareClass(old, S.withLines(snapshot, [], cls.term));
    const result = texts.length ? C.compareClass(old, S.withLines(snapshot, texts, cls.term)) : siteOnly;
    classes.push({ code, name: cls.name, source, result, siteOnly: { same: siteOnly.same, score: siteOnly.score, ready: siteOnly.ready }, documents: texts.length });
  }
  return { site: path.basename(siteDir), classes };
}
const termOf = (course) => ({ from: course.start_date ? String(course.start_date).slice(0, 10) : undefined, to: course.end_date ? String(course.end_date).slice(0, 10) : undefined, year: course.start_date ? Number(String(course.start_date).slice(0, 4)) : undefined });

/** Every class site of a profile. → { sites: [compareSite's answer], text } */
async function compareProfile(profile, o = {}) {
  const base = path.join(profile, 'packs', 'school', 'profiles');
  let ids = [];
  try {
    ids = fs.readdirSync(base, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {}
  const sites = [];
  for (const id of ids) if (fs.existsSync(path.join(base, id, 'scholar', 'data', 'academic_sync.db'))) sites.push(await compareSite(path.join(base, id), o));
  return { sites, text: words(sites) };
}

/** The report in plain words. */
function words(sites) {
  const out = [];
  const all = sites.flatMap((s) => s.classes);
  if (!all.length) return 'No classes from a class site in this profile.';
  for (const s of sites) {
    out.push(`Class site "${s.site}"`);
    for (const c of s.classes) {
      if (c.source === 'none') {
        out.push(`${c.code}: nothing to compare yet. No saved answers from the daily check and no sync snapshot for this class.`);
        continue;
      }
      out.push(C.words([{ code: c.code, result: c.result }]).split('\n').slice(0, -2).join('\n'));
      const docsText = `${c.documents} class document${c.documents === 1 ? '' : 's'} as text`;
      if (c.source === 'documents') out.push(`  Read from ${docsText} only: there are no saved answers from the class site and no sync snapshot for this class yet, so the site’s own records weren’t compared.`);
      else out.push(`  Read from ${c.source === 'recorded' ? 'the class site’s saved answers' : 'the class sync’s snapshot'}${c.documents ? ` and ${docsText}` : ''}. From the site’s own records alone: ${c.siteOnly.same} the same (${c.siteOnly.score}%).`);
    }
    out.push('');
  }
  const compared = all.filter((c) => c.source !== 'none');
  const ready = compared.filter((c) => c.result.ready).length;
  out.push(`${ready} of ${compared.length} compared class${compared.length === 1 ? '' : 'es'} match${all.length - compared.length ? `; ${all.length - compared.length} had nothing to compare` : ''}.`);
  return out.join('\n');
}

module.exports = { compareSite, compareProfile, recordedFiles, words };
