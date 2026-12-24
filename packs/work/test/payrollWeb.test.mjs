// Payroll's pages are built ahead and kept in the repo (packs/work/main/engine/web/dist). This fails when their
// source changed without a rebuild (node scripts/work-payroll-web.cjs), so the window never shows an older build.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const web = require('../../../scripts/work-payroll-web.cjs');

test('web/dist is what the source makes (after changing the pages: node scripts/work-payroll-web.cjs)', () => {
  assert.equal(web.problem(), null);
});
test('the built pages are whole: the page, its script and its styles', () => {
  const dist = new URL('../main/engine/web/dist/', import.meta.url);
  const html = fs.readFileSync(new URL('index.html', dist), 'utf8');
  const assets = [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+)"/g)].map((m) => m[1]);
  assert.ok(assets.some((a) => a.endsWith('.js')) && assets.some((a) => a.endsWith('.css')), html.slice(0, 300));
  for (const a of assets) assert.ok(fs.statSync(new URL(a, dist)).size > 1000, a);
});
