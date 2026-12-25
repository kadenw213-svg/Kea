// The check for class reading where the AI points and code checks (packs/school/main/reading), on a COPY of a Kea
// profile: every document the scan engine saved as text is put through the new reading, and what comes out is held
// against the items the scan engine has.
//
//   node scripts/school-reading-compare.cjs --profile "<a copy of a Kea profile>" [--engine claude-code] [--model m]
//        [--out report.json] [--answers <folder>] [--class CODE] [--limit n] [--mode docs|shadow] [--no-ai]
//
//   docs    (default) each document by itself, saving nothing: for every item the new reading would save, whether the
//           scan has the same work on the same day (agree), on another day (differs: each one is listed to be looked
//           at), or not at all (extra); and for every scan item that came from the document, whether the new reading
//           has it, flagged it, or missed it.
//   shadow  the documents read in the order the scan got them, saved into a fresh side-by-side database, then each
//           class compared with the strict gate (sync/compare.cjs). Only the documents: the copy holds none of the
//           class site's own answers, so work the scan took from the site's lists shows as "in the scan only".
// The profile is only read: the class database is copied into a temporary folder first. The AI is asked through the
// engine adapter with the account already signed in on this PC (it spends some of that plan); --answers keeps each
// answer so a second run asks nothing. --no-ai runs the no-AI path (suggestions only).
// Exit code 0 when no new item is on a different day from the scan.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const args = process.argv.slice(2);
const opt = (name, d = '') => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] || '' : d;
};
const has = (name) => args.includes(`--${name}`);
const profile = opt('profile');
if (!profile) {
  console.error('Usage: node scripts/school-reading-compare.cjs --profile "<a copy of a Kea profile>" [--engine claude-code] [--mode docs|shadow]');
  process.exit(2);
}
const engineName = opt('engine', 'claude-code');
const mode = opt('mode', 'docs');
const only = opt('class');
const limit = Number(opt('limit', '0')) || 0;

const electron = require('../test/worker/electronStub.cjs');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-reading-compare-'));
electron._paths.userData = path.join(scratch, 'userData');
electron._paths.appData = electron._paths.userData;
fs.mkdirSync(electron._paths.userData, { recursive: true });

const { outPath } = require('./harnessOut.cjs');
const { runHidden } = require('../electron/core/engine/procTree.cjs');
const { createReader } = require('../packs/school/main/reading/read.cjs');
const { askOn } = require('../packs/school/main/reading/ask.cjs');
const D = require('../packs/school/main/reading/documents.cjs');
const C = require('../packs/school/main/sync/compare.cjs');
const { parity, extendedDates } = require('../packs/school/main/reading/parity.cjs');
const { readDatabase } = require('../packs/school/main/classVault.cjs');

const ENGINE_DIR = path.join(__dirname, '..', 'packs', 'school', 'resources', 'scholar', 'engine');
const day = (v) => (v ? String(v).slice(0, 10) : null);

async function main() {
  const base = path.join(profile, 'packs', 'school', 'profiles');
  const alt = path.join(profile, 'profiles');
  const root = fs.existsSync(base) ? base : alt;
  const sites = fs.existsSync(root) ? fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() && fs.existsSync(path.join(root, e.name, 'scholar', 'data', 'academic_sync.db'))).map((e) => e.name) : [];
  if (!sites.length) {
    console.error('No class database in that profile.');
    process.exit(2);
  }
  const answersDir = opt('answers') ? outPath(opt('answers'), '--answers') : path.join(scratch, 'answers');
  fs.mkdirSync(answersDir, { recursive: true });
  let asked = 0;
  let cached = 0;
  const usage = { input: 0, output: 0 };
  let ask = null;
  if (!has('no-ai')) {
    const adapter = require('../electron/core/engine/adapter.cjs');
    const live = askOn(adapter, { engine: engineName, model: opt('model'), effort: opt('effort', 'low') }, { log: (l) => console.error(l), used: (u) => u && ((usage.input += u.input_tokens || u.input || 0), (usage.output += u.output_tokens || u.output || 0)) });
    ask = async (q) => {
      const file = path.join(answersDir, `${crypto.createHash('sha1').update(`${engineName}|${opt('model')}|${q.system}|${q.prompt}`).digest('hex')}.txt`);
      if (fs.existsSync(file)) return cached++, fs.readFileSync(file, 'utf8');
      asked++;
      const text = await live(q);
      if (text) fs.writeFileSync(file, text);
      return text;
    };
  }
  const report = { engine: has('no-ai') ? 'none' : engineName, model: opt('model') || 'default', mode, classes: [] };
  for (const site of sites) {
    const dataDir = path.join(scratch, site, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    const realDb = path.join(dataDir, 'academic_sync.db');
    fs.copyFileSync(path.join(root, site, 'scholar', 'data', 'academic_sync.db'), realDb);
    const shadowDb = path.join(dataDir, 'reading', 'shadow.db');
    fs.mkdirSync(path.dirname(shadowDb), { recursive: true });
    const env = { ...process.env, KEA_ENGINE_DATA_DIR: dataDir, ACADEMIC_SYNC_DB_PATH: mode === 'shadow' ? shadowDb : realDb, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', KEA_TASK: 'reading-compare', KEA_RUN_ID: `${Date.now()}` };
    const engine = (a) => runHidden('uv', ['run', '--frozen', '--project', ENGINE_DIR, 'academic-sync', ...a], { cwd: ENGINE_DIR, env });
    if (mode === 'shadow') {
      const r = await engine(['reading-shadow-init', '--from', realDb]);
      if (r.code !== 0) throw new Error(`The side-by-side database couldn’t be set up: ${r.out.slice(-400)}`);
    }
    const reader = createReader({ engine, dataDir, ask, by: engineName, log: (l) => console.error(l) });
    for (const c of await readDatabase(realDb)) {
      const code = c.course.course_code;
      if (c.course.is_synthetic || (only && code !== only)) continue;
      let docs = D.fromSources(c.sources);
      if (limit) docs = docs.slice(0, limit);
      const items = c.items.filter((i) => i.date).map((i) => ({ id: i.id, kind: i.item_type, title: i.title, date: day(i.date), time: i.due_time ? String(i.due_time).slice(0, 5) : null, sources: safeList(i.source_ids_json), derived: !!i.is_derived }));
      const cls = { code, documents: docs.length, asked: 0, states: {}, agree: 0, differs: [], extra: [], missed: [], flagged: [], flags: {}, flagList: [], uncoveredList: [], uncovered: 0, saved: 0 };
      const r = await reader.readClass(code, docs, { save: mode === 'shadow', maxAsks: 10000 });
      cls.asked = r.asked;
      const produced = [];
      for (const d of r.docs) {
        cls.states[d.state] = (cls.states[d.state] || 0) + 1;
        cls.uncovered += d.uncovered.length;
        for (const f of d.flags) cls.flags[f.code] = (cls.flags[f.code] || 0) + 1;
        for (const f of d.flags) cls.flagList.push({ code: f.code, why: f.why, title: f.title || '', kind: f.kind || '', dates: f.dates || [], lines: f.lines || [], doc: d.title, key: d.key });
        for (const u of d.uncovered) cls.uncoveredList.push({ line: u.line, kind: u.kind, dates: u.dates, doc: d.title, key: d.key });
        for (const it of d.items) produced.push({ ...it, doc: d.key, docTitle: d.title });
        // What the scan took from this document and the new reading did not save.
        const sid = String(d.key).replace(/^source:/, '');
        for (const old of items.filter((i) => i.sources.includes(sid))) {
          const k = C.norm(old.title);
          const same = (t) => C.norm(t) === k || C.sameWork(C.norm(t), k);
          if (d.items.some((it) => same(it.title) && it.date === old.date)) continue;
          if (d.items.some((it) => same(it.title))) continue; // (listed under "differs")
          const flag = d.flags.find((f) => f.title && same(f.title));
          (flag ? cls.flagged : cls.missed).push({ title: old.title, kind: old.kind, date: old.date, doc: d.title, derived: old.derived, ...(flag ? { flag: flag.code } : {}), state: d.state });
        }
      }
      cls.saved = produced.length;
      cls.items = produced.map((it) => ({ title: it.title, kind: it.kind, date: it.date, due_time: it.due_time || null, origin: it.origin, lines: it.lines, key: it.doc, doc: it.docTitle, action: it.action || '' }));
      for (const it of produced) {
        const k = C.norm(it.title);
        const twins = items.filter((i) => C.norm(i.title) === k || C.sameWork(C.norm(i.title), k));
        if (twins.some((i) => i.date === it.date)) cls.agree++;
        else if (twins.length) cls.differs.push({ title: it.title, kind: it.kind, date: it.date, scan: [...new Set(twins.map((i) => i.date))], origin: it.origin, doc: it.docTitle, lines: it.lines });
        else cls.extra.push({ title: it.title, kind: it.kind, date: it.date, origin: it.origin, doc: it.docTitle, lines: it.lines });
      }
      if (mode === 'shadow') {
        const mine = (await readDatabase(shadowDb)).find((x) => x.course.course_code === code);
        const now = (mine?.items || []).map((i) => ({ key: `item:${i.id}`, area: 'reading', kind: i.item_type, title: i.title, date: day(i.date), time: i.due_time ? String(i.due_time).slice(0, 5) : null }));
        const old = c.items.map((i) => ({ id: i.id, kind: i.item_type, title: i.title, date: day(i.date), time: i.due_time ? String(i.due_time).slice(0, 5) : null }));
        cls.audit = await reader.audit(code);
        const extended = await extendedDates(realDb, c.course.id);
        const g = C.compareClass(old, now, { parity: parity(c, mine, cls.audit, extended ? { extended } : {}) });
        cls.gate = { ready: g.ready, why: g.why, same: g.same, old: g.old - g.undatedOld.length, now: g.now, dateDiffers: g.dateDiffers, kindDiffers: g.kindDiffers.length, timeDiffers: g.timeDiffers.length, onlyOld: g.onlyOld.length, onlyOldGraded: g.onlyOld.filter((i) => C.WORK.has(i.kind)).length, onlyNew: g.onlyNew.length };
      }
      report.classes.push(cls);
    }
  }
  report.asked = asked;
  report.cached = cached;
  report.usage = usage;
  const sum = (f) => report.classes.reduce((n, c) => n + f(c), 0);
  report.totals = { documents: sum((c) => c.documents), saved: sum((c) => c.saved), agree: sum((c) => c.agree), differs: sum((c) => c.differs.length), extra: sum((c) => c.extra.length), flagged: sum((c) => c.flagged.length), missed: sum((c) => c.missed.length), flags: sum((c) => Object.values(c.flags).reduce((a, b) => a + b, 0)), uncovered: sum((c) => c.uncovered) };
  if (opt('out')) fs.writeFileSync(outPath(opt('out'), '--out'), JSON.stringify(report, null, 1));
  console.log(words(report));
  fs.rmSync(scratch, { recursive: true, force: true });
  process.exit(report.totals.differs ? 1 : 0);
}
const safeList = (v) => {
  try {
    const j = typeof v === 'string' ? JSON.parse(v) : v;
    return Array.isArray(j) ? j.map(String) : [];
  } catch {
    return [];
  }
};

function words(r) {
  const out = [`Class reading on ${r.engine}${r.model !== 'default' ? ` (${r.model})` : ''}, ${r.mode === 'shadow' ? 'saved side by side' : 'document by document'}: ${r.asked} AI call${r.asked === 1 ? '' : 's'}${r.cached ? `, ${r.cached} answers reused` : ''}.`, ''];
  for (const c of r.classes) {
    out.push(`${c.code}: ${c.documents} documents (${Object.entries(c.states).map(([k, v]) => `${v} ${k}`).join(', ')}); ${c.saved} items would be saved: ${c.agree} as the scan has them, ${c.differs.length} on another day, ${c.extra.length} the scan doesn’t have.`);
    out.push(`  Flags: ${Object.entries(c.flags).map(([k, v]) => `${v} ${k}`).join(', ') || 'none'}; ${c.uncovered} dated work lines not accounted for.`);
    out.push(`  From these documents the scan has ${c.flagged.length + c.missed.length} more: ${c.flagged.length} flagged for the person, ${c.missed.length} neither saved nor flagged.`);
    for (const d of c.differs) out.push(`    another day: ${d.title} (${d.kind}): new ${d.date}, scan ${d.scan.join(' / ')} [${d.doc}, lines ${d.lines.join(',')}]`);
    for (const m of c.missed.slice(0, 60)) out.push(`    not read: ${m.title} (${m.kind}, ${m.date})${m.derived ? ' [the scan worked it out by a rule]' : ''} [${m.doc}: ${m.state}]`);
    if (c.gate) out.push(`  Strict gate: ${c.gate.ready ? 'ready' : 'not ready'} (${c.gate.same} of ${c.gate.old} the same; ${c.gate.why.join('; ')}).`);
  }
  const t = r.totals;
  out.push('', `All classes: ${t.documents} documents, ${t.saved} items saved, ${t.agree} as the scan, ${t.differs} on another day, ${t.extra} extra, ${t.flags} flags, ${t.flagged} of the scan’s items flagged and ${t.missed} not read.`);
  return out.join('\n');
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
