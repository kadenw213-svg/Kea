// The lesson's look (Kea 0.167, owner 2026-12-13): wider, pictures beside the text, no tinted boxes behind text, no
// white pictures in dark mode (a drawing on a white page is shown inverted, a photo as it is), and a picture that never
// runs over its caption.
//   node --test packs/school/test/scholar/teachLook.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const css = fs.readFileSync(path.join(repo, 'packs/school/ui/styles/study.css'), 'utf8');
const tail = css.slice(css.indexOf('Teach, wider and calmer'));
let D;
before(async () => {
  const out = path.join(os.tmpdir(), `kea-darkpic-${process.pid}.cjs`);
  await require('esbuild').build({ entryPoints: [path.join(repo, 'packs/school/ui/lesson/darkPicture.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
  D = require(out);
  fs.rmSync(out, { force: true });
});

const img = (w, h, px) => {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set(px(x, y), (y * w + x) * 4);
  return d;
};

test('a diagram on a white page, or on nothing, counts as a page; a photo does not', () => {
  const diagram = img(20, 20, (x, y) => (x === 10 || y === 10 ? [20, 20, 20, 255] : [255, 255, 255, 255]));
  assert.equal(D.looksLikePage(diagram, 20, 20), true);
  const seeThrough = img(20, 20, (x, y) => (x === y && x > 1 && x < 18 ? [0, 0, 0, 255] : [0, 0, 0, 0]));
  assert.equal(D.looksLikePage(seeThrough, 20, 20), true);
  const photo = img(20, 20, (x, y) => [90 + x * 4, 120, 60 + y * 3, 255]);
  assert.equal(D.looksLikePage(photo, 20, 20), false);
  const whiteMiddleDarkEdges = img(20, 20, (x, y) => (x < 3 || y < 3 || x > 16 || y > 16 ? [30, 60, 30, 255] : [255, 255, 255, 255]));
  assert.equal(D.looksLikePage(whiteMiddleDarkEdges, 20, 20), false, 'corners decide it too');
});

test('dark mode: page-like pictures inverted with their colours kept, nothing forced white', () => {
  assert.match(tail, /html:not\(\[data-theme='light'\]\) img\[data-light='1'\] \{\s*filter: invert\(0\.9\) hue-rotate\(180deg\);/);
  assert.match(tail, /\.st-image img \{\s*background: none;/);
  assert.match(tail, /\.tc-fig-box\.in \{\s*min-height: 0;\s*background: none;/);
  for (const f of ['StudyImage.tsx', 'lesson/Figure.tsx']) assert.match(fs.readFileSync(path.join(repo, 'packs/school/ui', f), 'utf8'), /onLoad=\{\(e\) => markPage\(e\.currentTarget(?:, text)?\)\}/);
});

test('wider lesson with pictures beside the text; a picture is sized by itself, never over its caption', () => {
  assert.match(tail, /html \.st-stream\.teaching \{\s*max-width: min\(1180px, 100%\);/);
  assert.match(tail, /grid-template-columns: minmax\(0, 1fr\) minmax\(260px, 36%\);/);
  assert.match(tail, /\.tc-fig-box \{\s*height: auto;/);
  assert.match(tail, /max-height: 320px;/);
  const doc = fs.readFileSync(path.join(repo, 'packs/school/ui/lesson/LessonDoc.tsx'), 'utf8');
  assert.match(doc, /<aside className="tc-doc-pics">/);
});

test('no tinted boxes behind text: sections, "You picked", Try one and the follow-up box', () => {
  assert.match(tail, /\.tc-sec-wrong,\s*\.tc-sec-remember,\s*\.tc-sec-example \{[^}]*background: none;/);
  assert.match(tail, /\.ex-whynot \{[^}]*background: none;/);
  // ("Your answer" after a choice is a badge again, spaced from the choice's words: retest 2026-12-13.)
  assert.doesNotMatch(tail, /\.ex-yours \{/);
  assert.match(tail, /\.tc-try-card \{[^}]*background: none;/);
  assert.match(tail, /\.tc-sec h3 \{[^}]*text-transform: none;/);
});
