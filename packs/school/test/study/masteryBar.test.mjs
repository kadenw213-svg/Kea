// The friendlier mastery bar (2026-12-11): a short plain line ("6 of 10 mastered"), the legend with counts in its tooltip,
// "not tried" as the track, and the four states still told apart without colour (label, tooltip, patterns).
//   node --test packs/school/test/study/masteryBar.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
let M;

before(async () => {
  const entry = path.join(os.tmpdir(), `kea-mbar-${process.pid}.tsx`);
  fs.writeFileSync(entry, [`export * from ${JSON.stringify(path.join(root, 'packs/school/ui/MasteryBar.tsx'))};`, `export { createElement } from 'react';`, `export { renderToStaticMarkup } from 'react-dom/server';`].join('\n'));
  const out = entry.replace(/\.tsx$/, '.cjs');
  await require('esbuild').build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', outfile: out, logLevel: 'silent', nodePaths: [path.join(root, 'node_modules')], loader: { '.css': 'empty' } });
  M = require(out);
  fs.rmSync(out, { force: true });
  fs.rmSync(entry, { force: true });
});

test('the short line: plain and encouraging, never a score', () => {
  const w = (m, a, x, n, u) => M.progressWords({ m, a, x, n }, u);
  assert.equal(w(6, 2, 1, 1), '6 of 10 mastered');
  assert.equal(w(6, 2, 1, 1, 'questions'), '6 of 10 questions mastered');
  assert.equal(w(10, 0, 0, 0), 'All 10 mastered');
  assert.equal(w(0, 0, 0, 14), '0 of 14 mastered', 'one unit: never "14 to go" beside "0 of 12 mastered"');
  assert.equal(w(0, 0, 3, 9, 'questions'), '0 of 12 questions mastered');
  assert.doesNotMatch([w(6, 2, 1, 1), w(10, 0, 0, 0)].join(' '), /\bdown\b|learned/, 'one progress word: mastered (round 2)');
  assert.equal(w(0, 0, 0, 0), 'Nothing here yet');
  assert.doesNotMatch([w(6, 2, 1, 1), w(10, 0, 0, 0)].join(' '), /streak|badge|points|level/i);
});

test('the bar: the legend with counts on hover, words for screen readers, not tried as the track', () => {
  const html = M.renderToStaticMarkup(M.createElement(M.MasteryBar, { marks: { m: 6, a: 2, x: 1, n: 1 }, label: 'Chapter 2', unit: 'questions' }));
  assert.match(html, /role="img"/);
  assert.match(html, /aria-label="Chapter 2: 6 mastered, 2 assisted, 1 missed, 1 not tried, of 10 questions"/);
  const tip = /title="([^"]*)"/.exec(html)[1].replace(/&#x27;/g, "'");
  assert.deepEqual(tip.split('\n'), ['Chapter 2: 6 of 10 questions mastered', 'Mastered (right without help): 6', 'Assisted (right only after help): 2', 'Missed (wrong last time): 1', 'Not tried yet: 1']);
  assert.equal((html.match(/mbar-seg /g) || []).length, 4, 'one part per state that has any');
  const css = fs.readFileSync(path.join(root, 'packs/school/ui/styles/mastery.css'), 'utf8');
  assert.match(css, /prefers-reduced-motion: reduce\)\s*\{\s*\.mbar-seg\s*\{\s*animation: none/, 'the fill animation stops for reduced motion');
  assert.match(css, /\.reduce-motion \.mbar-seg/, 'and for Kea’s own Reduce motion setting');
});

test('the legend can say what each colour means in words, not only on hover', () => {
  const html = M.renderToStaticMarkup(M.createElement(M.MasteryLegend, { explain: true }));
  assert.match(html, /Assisted<span class="mbar-legend-why">\(right only after help\)<\/span>/);
  assert.doesNotMatch(M.renderToStaticMarkup(M.createElement(M.MasteryLegend, {})), /mbar-legend-why/);
});
