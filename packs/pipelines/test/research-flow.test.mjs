// Research and scraping stress test (2026-12-09): whole pipelines against the stand-in sites (research/mockSites.cjs),
// in the audit's app harness (plain Node, AI stand-in, nothing real reached). Each test failed on the unchanged code.
//   node --test packs/pipelines/test/research-flow.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { makeApp } from './appHarness.mjs';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const sitesMod = require(path.join(here, 'research/mockSites.cjs'));
let sites;
let app;
before(async () => {
  sites = await sitesMod.start({ ports: 'any' });
  app = await makeApp();
});
after(async () => {
  await sites?.close();
});
const productsCss = (urls, extra = {}) => ({ urls, mode: 'css', each: 'li.product', selectors: [{ field: 'sku', selector: ':scope', attribute: 'data-sku' }, { field: 'name', selector: '.name', attribute: 'text' }, { field: 'price', selector: '.price', attribute: 'text' }], allowLocal: true, render: false, gapSeconds: 1, ...extra });
async function runSaved(rel, f) {
  const p = app.save(rel, f);
  const r = await app.K.runPipeline(`bg:${p.toLowerCase()}:${Math.random()}`, f, { path: p, quiet: true });
  return { r, out: (id) => r.nodes[id] };
}

// D1: "Remove duplicates" comparing whole items never found a repeat among items a web step read: each carries when it
// was read (fetched_at) and the page it came from, so "across runs" let every item through again (a job digest sent
// the same jobs every day), and a product shown on two pages of a listing was kept twice.
test('D1: whole-item duplicates ignore when and where a web step read them (across runs and across pages)', async () => {
  const { node, flow } = app;
  const f = flow('Seen products', [node('start', 'manual'), node('read', 'fetch', productsCss(sites.url('shop', '/products'), { nextSelector: 'a.next', maxPages: 5, gapSeconds: 1 })), node('dd', 'dedupe', { scope: 'ever' })], [['start', 'read'], ['read', 'dd']]);
  const one = await runSaved('Documents/research/Seen products', f);
  assert.equal(one.r.status, 'done', JSON.stringify(one.r.nodes));
  // 44 rows over 5 pages: one product is shown again on page 3.
  assert.equal(one.out('read').items.length, 44);
  assert.equal(one.out('dd').items.length, 43, 'the product shown on two pages is one item');
  const two = await runSaved('Documents/research/Seen products', f);
  assert.equal(two.out('dd').items.length, 0, 'nothing new the second time');
});
