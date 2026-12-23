// Pipelines audit 2026-12-09 (not a test; run by hand, prints a table): every template, a test run and a real run with the stand-ins.
import { outPath } from '../../../scripts/harnessOut.cjs';
import fs from 'node:fs'; import path from 'node:path';
import { makeApp, standInServer, ai, gmail } from './appHarness.mjs';
const app = await makeApp(); const { K } = app;
const docs = path.join(app.dir, 'Documents');
const out = [];
for (const t of K.TEMPLATES) {
  const f = t.make();
  const p = app.save(`Documents/Kea test pipelines/Templates/${t.name.replace(/[^\w ]+/g, '')}`, f);
  const row = { id: t.id, name: t.name, steps: f.nodes.length, problems: K.validate(f).map((x) => `${x.level}: ${x.text}`) };
  for (const mode of ['dry', 'real']) {
    const t0 = Date.now(); let asked = [];
    const tab = `bg:${p.toLowerCase()}:${mode}`;
    // (Real: the person answers every question with a sample, approves everything.)
    const run = K.runPipeline(tab, f, { path: p, dry: mode === 'dry', quiet: true, trigger: mode === 'dry' ? 'test' : 'manual' });
    // answer asks
    const iv = setInterval(() => { const a = K.usePipelineRuns.getState().runs[tab]?.ask; if (a) { asked.push(a.message.slice(0, 80)); a.answer({ files: [path.join(docs, 'note.txt')], text: 'Our new summer smoothie menu', values: { Topic: 'basil', Name: 'Ann', Email: 'ann@example.com' }, pick: a.compare?.options?.[0]?.label, approval: a.approve ? { rows: a.approve.rows.map((r) => ({ key: r.key, approved: true })) } : undefined }); } }, 30);
    fs.writeFileSync(path.join(docs, 'note.txt'), 'A short note about basil.');
    const r = await Promise.race([run, new Promise((ok) => setTimeout(() => ok(null), 60000))]);
    clearInterval(iv);
    if (!r) { K.stopPipeline(tab); row[mode] = { s: 'HANG' }; continue; }
    const failed = Object.entries(r.nodes).filter(([, n]) => n.status === 'failed').map(([id, n]) => `${f.nodes.find((x) => x.id === id)?.title}: ${n.error}`);
    row[mode] = { s: r.status, ms: Date.now() - t0, asked: asked.length, failed, done: Object.values(r.nodes).filter((n) => n.status === 'done').length, skipped: Object.values(r.nodes).filter((n) => n.status === 'skipped').length };
  }
  out.push(row);
  console.log(JSON.stringify(row));
}
fs.writeFileSync(outPath(process.env.OUT || path.join(app.dir, 'templates.json'), 'OUT'), JSON.stringify(out, null, 1));
process.exit(0);
