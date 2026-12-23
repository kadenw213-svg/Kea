// The AI step sees an item's "name" and "path" values unless they only repeat its files (packs/pipelines/lib/itemValues.ts;
// the AI review of 2026-12-06: form answers lost every person's name).
//   node --test packs/pipelines/test/itemValues.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bundleWith, src } from './stubBundle.mjs';

test('A form row keeps its name; a file item’s own name and path are left out', async () => {
  const { itemValues } = await bundleWith(`export * from '${src('packs/pipelines/lib/itemValues.ts')}';`, {});
  assert.deepEqual(itemValues({ json: { name: 'Ana Ruiz', email: 'a@x.org', path: '/signup' } }), { name: 'Ana Ruiz', email: 'a@x.org', path: '/signup' });
  assert.deepEqual(itemValues({ json: { name: 'Lab 9.pdf', path: 'C:\\D\\Lab 9.pdf', size: 3 }, files: ['C:\\D\\Lab 9.pdf'] }), { size: 3 });
  assert.deepEqual(itemValues({ json: { name: 'Lab 9' }, files: ['C:/D/Lab 9.pdf'] }), {});
  assert.deepEqual(itemValues({ json: { name: 'Ana' }, files: ['C:/D/Lab 9.pdf'] }), { name: 'Ana' });
  assert.deepEqual(itemValues({}), {});
});
