// A drawing the question describes by colour isn't inverted in a dark theme (usability review 2026-12-13: "the black
// curve" showed white). darkPicture.namesColour decides it; study.css shows such a drawing on a light card.
//   node --test packs/school/test/scholar/darkPictureColour.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
let D;
before(async () => {
  const out = path.join(os.tmpdir(), `kea-darkcolour-${process.pid}.cjs`);
  await require('esbuild').build({ entryPoints: [path.join(repo, 'packs/school/ui/lesson/darkPicture.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
  D = require(out);
  fs.rmSync(out, { force: true });
});

test('a question that names a colour in its picture keeps the picture’s colours', () => {
  for (const t of [
    'In the graph, which phase does the black curve show?',
    'What does the white region between the plates represent?',
    'The red line is the cooling curve. Where does freezing begin?',
    'Which point on the blue curve is the boiling point? A: the dark dot B: the grey arrow',
    'The shaded area under the curve is the work done.',
    'Which structure is coloured green in the diagram?',
    'What does the gray band represent?',
    'The darker bands in the gel are…',
    'Choices: the light part · the black part'
  ])
    assert.equal(D.namesColour(t), true, t);
});

test('the same words not about the picture’s colours don’t count', () => {
  for (const t of [
    'Under a light microscope, which organelle is visible?',
    'Where in the chloroplast do the light-dependent reactions happen?',
    'Which part of the spectrum is visible light?',
    'What do red blood cells lack?',
    'The speed of light in a vacuum is…',
    'In the picture, a light beam shines through two beakers.',
    'Red algae store food as…',
    'This black bread mold grows upright hyphae…',
    'What is the structure labeled B?',
    ''
  ])
    assert.equal(D.namesColour(t), false, t);
  assert.equal(D.namesColour(null), false);
});

test('study.css: a kept drawing is on a light card, not inverted and not dimmed', () => {
  const css = fs.readFileSync(path.join(repo, 'packs/school/ui/styles/study.css'), 'utf8');
  const keep = /html:not\(\[data-theme='light'\]\) img\[data-keep='1'\] \{([^}]*)\}/.exec(css);
  assert.ok(keep, 'a rule for kept drawings');
  assert.match(keep[1], /filter: none/);
  assert.match(keep[1], /background: #f/);
  assert.match(css, /\.st-image img:not\(\[data-light='1'\]\):not\(\[data-keep='1'\]\)/, 'the photo dimming leaves it alone');
});
