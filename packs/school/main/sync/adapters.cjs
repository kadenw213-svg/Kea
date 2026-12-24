// The site adapters of the class sync: how a kind of class site is read, saved once and used every sync.
//
//   d2l       D2L Brightspace: its data API (the areas the daily scan reads, sync/d2lAreas.cjs); an area the API
//             refuses is read from its page as text
//   canvas    Canvas: its data API through canvas.cjs, which hands each area over in D2L's shape
//   general   any other site: its pages as text, their dated lines read by code (sync/extract.cjs)
//
// An adapter never signs in and never knows how a page is fetched: it is handed a reader for the signed-in site
// (`t`), and names what each rung of the access order (core/logins/ladder.cjs) does for one area of one class.
//   t: { home, platform, getJson(rel) → { status, data, next? }, open(url) → { title, url, text, links: [{ text, url }] } }
//   adapter: { id, areas, classes(t) → [{ ou, code, name, url }], rungs(t, cls, area) → { api?, page? },
//              entries(area, value, cls, t) → entries (sync/normalize.cjs) }
// No Electron in here.
'use strict';
const N = require('./normalize.cjs');
const { makeAreas } = require('./d2lAreas.cjs');

/** An API answer as a rung's value: its data, nothing (the next rung is tried), or a failure worth a retry. */
function answer(r, what) {
  if (r?.data != null) return r.data;
  const status = Number(r?.status) || 0;
  // (An area a class doesn't use, or a student may not list: nothing there, not a failure.)
  if (status === 403 || status === 404) return null;
  throw Object.assign(new Error(`${what} answered ${status || 'nothing'}`), { status });
}

// ---------- D2L Brightspace ----------
const D2L_PAGES = {
  dropbox: (ou) => `/d2l/lms/dropbox/user/folders_list.d2l?ou=${ou}`,
  quizzes: (ou) => `/d2l/lms/quizzing/user/quizzes_list.d2l?ou=${ou}`,
  discussions: (ou) => `/d2l/le/${ou}/discussions/List`,
  news: (ou) => `/d2l/lms/news/main.d2l?ou=${ou}`,
  content: (ou) => `/d2l/le/content/${ou}/Home`
};
const d2l = {
  id: 'd2l',
  areas: ['news', 'dropbox', 'quizzes', 'discussions', 'calendar', 'content', 'grades', 'final'],
  match: (home) => /\/d2l\//i.test(String(home || '')),
  async versions(t) {
    if (t.versions) return t.versions;
    const out = { le: '1.74', lp: '1.47' };
    const r = await t.getJson('/d2l/api/versions/').catch(() => null);
    for (const p of Array.isArray(r?.data) ? r.data : []) if (p.ProductCode in out && p.LatestVersion) out[p.ProductCode] = p.LatestVersion;
    return (t.versions = out);
  },
  async classes(t) {
    const v = await d2l.versions(t);
    const out = [];
    let bookmark = '';
    for (let i = 0; i < 20; i++) {
      const r = await t.getJson(`/d2l/api/lp/${v.lp}/enrollments/myenrollments/?orgUnitTypeId=3${bookmark ? `&bookmark=${encodeURIComponent(bookmark)}` : ''}`);
      if (!r?.data) break;
      for (const e of r.data.Items || []) if (e?.OrgUnit?.Id && e.Access?.CanAccess !== false) out.push({ ou: String(e.OrgUnit.Id), code: String(e.OrgUnit.Code || ''), name: String(e.OrgUnit.Name || ''), url: new URL(`/d2l/home/${e.OrgUnit.Id}`, t.home).href });
      if (!r.data.PagingInfo?.HasMoreItems) break;
      bookmark = r.data.PagingInfo.Bookmark;
    }
    return out;
  },
  rungs(t, cls, area) {
    const areas = makeAreas({ getJson: (rel) => t.getJson(rel) });
    const a = areas[area];
    return {
      async api() {
        const v = await d2l.versions(t);
        let r = await t.getJson(a.rel(v, cls.ou));
        // (Lists like quizzes come 20 at a time, with the address of the rest.)
        if (r?.data && Array.isArray(r.data.Objects)) {
          const objects = [...r.data.Objects];
          let next = r.data.Next;
          for (let i = 0; next && i < 20; i++) {
            const u = new URL(next, t.home);
            const more = await t.getJson(u.pathname + u.search).catch(() => null);
            if (!Array.isArray(more?.data?.Objects)) break;
            objects.push(...more.data.Objects);
            next = more.data.Next;
          }
          r = { ...r, data: { ...r.data, Objects: objects, Next: null } };
        }
        if (a.expand && r?.data) r = { ...r, data: await a.expand(v, cls.ou, r.data) };
        const data = answer(r, `${area} of ${cls.code || cls.ou}`);
        return data == null ? null : { via: 'api', data };
      },
      // The area's own page, as text: what the API wouldn't list is still read, by its dated lines.
      ...(D2L_PAGES[area] && t.open
        ? {
            async page() {
              const p = await t.open(new URL(D2L_PAGES[area](cls.ou), t.home).href);
              return p && String(p.text || '').trim() ? { via: 'page', page: p } : null;
            }
          }
        : {})
    };
  },
  entries: (area, value, cls, t) => (value.via === 'page' ? N.pageEntries(value.page, cls.term || {}).map((e) => ({ ...e, area })) : N.entries(area, value.data, { home: t.home, ou: cls.ou, platform: 'd2l' }))
};

// ---------- Canvas ----------
const canvas = {
  id: 'canvas',
  areas: d2l.areas,
  match: (home) => /instructure\.com$|(^|\.)canvas\./i.test(hostOf(home)),
  reader: (t) => ({ getJson: (rel) => t.getJson(rel), schoolInfo: () => ({ home: t.home, host: hostOf(t.home), platform: 'canvas' }), platformOf: () => 'canvas' }),
  async classes(t) {
    const C = require('../canvas.cjs');
    const list = (await C.withReader(canvas.reader(t), () => C.enrollments())) || [];
    return list.map((e) => ({ ou: String(e.OrgUnit.Id), code: String(e.OrgUnit.Code || ''), name: String(e.OrgUnit.Name || ''), url: new URL(e.KeaHomePath || `/courses/${e.OrgUnit.Id}`, t.home).href }));
  },
  rungs(t, cls, area) {
    return {
      async api() {
        const C = require('../canvas.cjs');
        const data = answer(await C.withReader(canvas.reader(t), () => C.area(area, cls.ou)), `${area} of ${cls.code || cls.ou}`);
        return data == null ? null : { via: 'api', data };
      }
    };
  },
  entries: (area, value, cls, t) => N.entries(area, value.data, { home: t.home, ou: cls.ou, platform: 'canvas' })
};

// ---------- Any other site ----------
const WORTH = /syllabus|schedule|calendar|assignment|homework|module|week|unit|quiz|exam|test|lab|reading|course|class|outline|due/i;
const general = {
  id: 'general',
  areas: ['pages'],
  match: () => true,
  /** A site with no list of classes Kea can ask for: the classes it already knows there (their own pages). */
  classes: async (t) => (t.classes || []).filter((c) => c.url),
  rungs(t, cls) {
    return {
      async page() {
        if (!t.open) return null;
        const first = await t.open(cls.url);
        if (!first) return null;
        const pages = [first];
        const seen = new Set([strip(first.url || cls.url), strip(cls.url)]);
        const host = hostOf(cls.url);
        // One step out from the class's own page, to the pages that look like its work and dates.
        for (const l of (first.links || []).filter((x) => hostOf(x.url) === host && WORTH.test(`${x.text} ${pathOf(x.url).slice(pathOf(cls.url).length)}`))) {
          if (pages.length >= (t.maxPages || 25)) break;
          const key = strip(l.url);
          if (seen.has(key)) continue;
          seen.add(key);
          const p = await t.open(l.url).catch(() => null);
          if (p && String(p.text || '').trim()) pages.push({ ...p, title: p.title || l.text });
        }
        return { via: 'page', pages };
      }
    };
  },
  entries(_area, value, cls) {
    const seen = new Set();
    return value.pages.flatMap((p) => N.pageEntries(p, cls.term || {})).filter((e) => !seen.has(e.key) && seen.add(e.key));
  }
};

function hostOf(u) {
  try {
    return new URL(u).host.toLowerCase();
  } catch {
    return '';
  }
}
function pathOf(u) {
  try {
    return new URL(u).pathname.replace(/\/$/, '');
  } catch {
    return '';
  }
}
const strip = (u) => String(u || '').replace(/#.*$/, '').replace(/\/$/, '');

const ALL = { d2l, canvas, general };
/** The adapter for a class site: the platform chosen at setup, else by its address, else the general reader. */
function pick(home, platform) {
  if (platform && ALL[platform]) return ALL[platform];
  if (d2l.match(home)) return d2l;
  if (canvas.match(home)) return canvas;
  return general;
}

module.exports = { d2l, canvas, general, pick, answer };
