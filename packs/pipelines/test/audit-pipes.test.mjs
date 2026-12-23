// Audit 2026-12-11 (pipelines, media and connections): the fixes that are pure logic, against the real step
// declarations. No AI, no provider, no money.
//   node --test packs/pipelines/test/audit-pipes.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { bundleWith } from './stubBundle.mjs';

let P;
before(async () => {
  globalThis.window = globalThis;
  P = await bundleWith("export * from './specs'; export * from './pickerGroups'; export * from './directorSpecs'; export * from './genSpecs';");
});

test('H2: the Directing steps never offer “Your own service” (they have no field to name it)', () => {
  for (const t of ['dir-bible', 'dir-sound', 'dir-keyframes', 'dir-shots']) {
    const spec = P.specOf(t);
    for (const f of spec.fields.filter((x) => /provider/i.test(x.key) && x.type === 'select')) {
      const vals = f.options.map((o) => o.value);
      assert.ok(!vals.includes('custom'), `${t}.${f.key}`);
      assert.ok(!vals.includes('local'), `${t}.${f.key}`);
      assert.ok(vals.length >= 1, `${t}.${f.key} still offers providers`);
    }
  }
  // The Generate steps still offer it (with their service field).
  assert.ok(P.specOf('gen-image').fields.find((f) => f.key === 'provider').options.some((o) => o.value === 'custom'));
});

test('M1: the Directing steps have their own picker group, “Directing a video”, and are found by what people call the job', () => {
  const groups = P.pickerGroups(P.allSpecs());
  const dir = groups.find((g) => g.group.id === 'direct');
  assert.equal(dir?.group.label, 'Directing a video');
  assert.deepEqual(dir.list.map((s) => s.type).sort(), ['dir-assemble', 'dir-bible', 'dir-export', 'dir-keyframes', 'dir-pick', 'dir-polish', 'dir-review', 'dir-shots', 'dir-sound', 'dir-storyboard']);
  assert.ok(!(groups.find((g) => g.group.id === 'data')?.list || []).some((s) => s.type.startsWith('dir-')), 'none under Spreadsheets and data');
  const find = (q) => P.pickerGroups(P.allSpecs(), q).flatMap((g) => g.list.map((s) => s.type));
  for (const [q, t] of [['storyboard', 'dir-storyboard'], ['short film', 'dir-storyboard'], ['podcast', 'dir-storyboard'], ['music video', 'dir-storyboard'], ['ad', 'dir-storyboard'], ['best take', 'dir-pick'], ['lip sync', 'dir-polish'], ['directing', 'dir-export']]) assert.ok(find(q).includes(t), `${q} → ${t}`);
});

test('M2/M3: connections have one place, Settings → Connections; nothing points to the old Settings → Pipelines → Connections', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { root } = await import('./stubBundle.mjs');
  const stale = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(ts|tsx|cjs|mjs|js)$/.test(e.name) && /Pipelines → Connections/.test(fs.readFileSync(p, 'utf8'))) stale.push(path.relative(root, p));
    }
  })(path.join(root, 'src'));
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(cjs|js)$/.test(e.name) && /Pipelines → Connections/.test(fs.readFileSync(p, 'utf8'))) stale.push(path.relative(root, p));
    }
  })(path.join(root, 'electron'));
  assert.deepEqual(stale, []);
  // Settings → Pipelines no longer has its own list: it points to Settings → Connections.
  const panel = fs.readFileSync(path.join(root, 'packs/pipelines/ui/settings/PipelinesPanel.tsx'), 'utf8');
  assert.doesNotMatch(panel, /credentials\.(list|set|remove)|export function Connections/);
  assert.match(panel, /openSettings\('connections'\)/);
  // The manual form lives in Settings → Connections, under Advanced.
  const pipe = fs.readFileSync(path.join(root, 'src/components/connections/PipeConnections.tsx'), 'utf8');
  assert.match(pipe, /\(advanced \|\| byHand\) && \(/);
  assert.match(pipe, /Add a key by hand/);
});

test('M6: old saved settings: FLUX.2 [dev] becomes FLUX 3 with a run-log note (unless kept for non-commercial use); gpt-image-2 by date', () => {
  const before = Date.parse('2027-02-09T23:00:00Z');
  const after = Date.parse('2027-02-10T00:00:00Z');
  let m = P.migrateGenConfig({ provider: 'fal', falModel: 'fal-ai/flux-2', prompt: 'x' }, before);
  assert.equal(m.config.falModel, 'fal-ai/flux-3-image');
  assert.match(m.notes[0], /FLUX\.2 \[dev\].*non-commercial licence.*FLUX 3 instead/);
  m = P.migrateGenConfig({ provider: 'fal', falModel: 'fal-ai/flux-2', nonCommercial: true }, before);
  assert.equal(m.config.falModel, 'fal-ai/flux-2');
  assert.deepEqual(m.notes, []);
  // gpt-image-2: still the (verified) default until OpenAI turns it off; then the newer model, said plainly.
  assert.equal(P.openaiImageDefault(before), 'gpt-image-2');
  assert.deepEqual(P.migrateGenConfig({ provider: 'openai', oaModel: 'gpt-image-2' }, before).notes, []);
  m = P.migrateGenConfig({ provider: 'openai', oaModel: 'gpt-image-2' }, after);
  assert.equal(m.config.oaModel, 'gpt-image-2.6-sunburst');
  assert.match(m.notes[0], /turned off gpt-image-2 on 10 February 2027/);
  // Other settings are left alone, and the object passed in isn't changed.
  const c = { provider: 'fal', falModel: 'fal-ai/flux-3.1-image' };
  assert.equal(P.migrateGenConfig(c, after).config, c);
  // The option to keep it shows only when FLUX.2 [dev] is chosen.
  const f = P.specOf('gen-image').fields.find((x) => x.key === 'nonCommercial');
  assert.deepEqual(f.showIf, { key: 'falModel', equals: 'fal-ai/flux-2' });
});

test('M7: defaults are verified ids; unverified models and providers are flagged in the picker and fail with a plain line', () => {
  const img = P.specOf('gen-image').fields;
  const oa = img.find((f) => f.key === 'oaModel');
  const gm = img.find((f) => f.key === 'gmModel');
  assert.ok(P.modelVerified(oa.default), oa.default);
  assert.equal(gm.default, 'gemini-3.1-flash-image');
  assert.ok(P.modelVerified(gm.default));
  for (const f of [oa, gm, P.specOf('gen-avatar').fields.find((x) => x.key === 'hdModel')])
    for (const o of f.options) assert.equal(/not yet verified/.test(o.label), !P.modelVerified(o.value), `${f.key} ${o.value}: ${o.label}`);
  assert.match(gm.options.find((o) => o.value === 'gemini-nano-banana-3').label, /not yet verified/);
  // Providers whose address or sign-in isn't verified: flagged where they're picked, in Generate and in Directing.
  const vprov = P.specOf('gen-video').fields.find((f) => f.key === 'provider').options;
  assert.match(vprov.find((o) => o.value === 'luma').label, /not yet verified/);
  assert.doesNotMatch(vprov.find((o) => o.value === 'runway').label, /not yet verified/);
  assert.match(P.specOf('gen-lipsync').fields.find((f) => f.key === 'provider').options.find((o) => o.value === 'sync').label, /not yet verified/);
  assert.match(P.specOf('dir-shots').fields.find((f) => f.key === 'provider').options.find((o) => o.value === 'luma').label, /not yet verified/);
  for (const t of ['dir-bible', 'dir-keyframes']) assert.equal(P.specOf(t).fields.find((f) => f.key === 'gmModel').default, 'gemini-3.1-flash-image');
  // Failing: a plain line when it looks like a wrong id, address or sign-in; other errors untouched.
  assert.match(P.unverifiedHint('gemini', 'gemini-nano-banana-3', 'Google Gemini: models/gemini-nano-banana-3 is not found (404)'), /hasn’t verified the model “gemini-nano-banana-3” with Google Gemini yet.*Advanced/);
  assert.match(P.unverifiedHint('sync', 'sync-3', 'sync.so refused the key (401)'), /hasn’t verified how Kea signs in to it.*for sync\.so/);
  assert.match(P.unverifiedHint('luma', 'ray-3.2', 'getaddrinfo ENOTFOUND agents.lumalabs.ai'), /its address \(agents\.lumalabs\.ai\)/);
  assert.equal(P.unverifiedHint('gemini', 'gemini-3.1-flash-image', 'not found (404)'), 'not found (404)', 'verified: as it was');
  assert.equal(P.unverifiedHint('gemini', 'gemini-nano-banana-3', 'Over the spending limit.'), 'Over the spending limit.');
});

test('L1 cuts: the unused exports and the credentials.available bridge are gone; My blocks can forget a block', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { root, bundleWith } = await import('./stubBundle.mjs');
  const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
  const gone = {
    'packs/pipelines/lib/versions.ts': ['unpublish'],
    'packs/pipelines/lib/blocks.ts': ['blockOf'],
    'packs/pipelines/lib/genCustom.ts': ['customServices'],
    'packs/pipelines/lib/genSpecs.ts': ['GEN_TYPES'],
    'packs/pipelines/lib/localSpecs.ts': ['LOCAL_TYPES', 'localNote'],
    'packs/pipelines/lib/directorSpecs.ts': ['DIRECTOR_TYPES'],
    'packs/pipelines/lib/orgSpecs.ts': ['ORG_TRIGGERS', 'targetValue'],
    'packs/pipelines/lib/sendSpecs.ts': ['SERVICE_HOSTS'],
    'src/core/connect/genPrices.ts': ['RUNWAY_PER_S'],
    'packs/pipelines/lib/engine.ts': ['portLabel'],
    'packs/pipelines/lib/expr.ts': ['hasRefs'],
    'packs/pipelines/lib/format.ts': ['FLOW_EXT'],
    'packs/pipelines/lib/artDirector.ts': ['PAIR_SCHEMA'],
    'src/lib/ownAi.ts': ['CLAUDE_ONLY_WHY', 'OWN_AI_STEPS'],
    'packs/pipelines/ui/flow/ExprField.tsx': ['ClearBtn'],
    'packs/pipelines/ui/flow/icons.tsx': ['registerIcon']
  };
  for (const [f, names] of Object.entries(gone)) for (const n of names) assert.doesNotMatch(read(f), new RegExp(`export (const|function|async function) ${n}\b`), `${f} ${n}`);
  assert.doesNotMatch(read('electron/core/engine/ownAi.cjs'), /resetCache/);
  for (const f of ['electron/preload.cjs', 'electron/core/connect/credentials.cjs', 'src/core/connect/credentials.ts']) assert.doesNotMatch(read(f), /credentials:available|available\(\): Promise<boolean>/, f);
  // forgetBlock is used: the step picker's "Remove from My blocks" (the file stays).
  assert.match(read('packs/pipelines/ui/flow/NodePicker.tsx'), /onClick=\{\(\) => forgetBlock\(b\.path\)\}/);
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
  const B = await bundleWith("export { useBlocks, forgetBlock } from './blocks';", { 'src/lib/api': 'export const api = new Proxy({}, { get: () => async () => null });' });
  B.useBlocks.setState({ blocks: [{ path: 'C:\b\One.keaflow', title: 'One' }, { path: 'C:\b\Two.keaflow', title: 'Two' }] });
  B.forgetBlock('c:\b\one.keaflow');
  assert.deepEqual(B.useBlocks.getState().blocks.map((b) => b.title), ['Two']);
  assert.deepEqual(JSON.parse(store.get('kea.pipelines.blocks')).map((b) => b.title), ['Two']);
});
