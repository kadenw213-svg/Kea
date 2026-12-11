// Audit 2026-12-11 (pipelines, media and connections): the fixes that are pure logic, against the real step
// declarations. No AI, no provider, no money.
//   node --test test/pipelines/audit-pipes.test.mjs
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
