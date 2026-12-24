// Subscripts in study text (usability review 2026-12-13: "V_f/n_f" showed raw underscores and "P_fV_f" lowered the
// wrong letters). MathText draws "V_f", "n_f", "x_1", "H_2O" as real subscripts without breaking the rest of its math.
//   node --test packs/school/test/scholar/mathText.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
let html;
let mathPlain;
before(async () => {
  const out = path.join(os.tmpdir(), `kea-mathtext-${process.pid}.cjs`);
  // (One bundle with React in it, so the component and the renderer share one React.)
  const contents = `export { MathText, mathPlain } from './packs/school/ui/MathText.tsx'; export { createElement } from 'react'; export { renderToStaticMarkup } from 'react-dom/server';`;
  await require('esbuild').build({ stdin: { contents, resolveDir: repo, loader: 'tsx' }, bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', outfile: out, logLevel: 'silent' });
  const mod = require(out);
  const { MathText, createElement, renderToStaticMarkup } = mod;
  mathPlain = mod.mathPlain;
  fs.rmSync(out, { force: true });
  html = (text) => renderToStaticMarkup(createElement(MathText, { text }));
});

test('final and initial values, indices and formulas get real subscripts', () => {
  assert.equal(html('V_f/n_f'), 'V<sub>f</sub>/n<sub>f</sub>');
  assert.equal(html('x_1 + x_2'), 'x<sub>1</sub> + x<sub>2</sub>');
  assert.equal(html('H_2O'), 'H<sub>2</sub>O', 'only the 2 is lowered');
  assert.equal(html('C_6H_12O_6'), 'C<sub>6</sub>H<sub>12</sub>O<sub>6</sub>');
  assert.equal(html('P_fV_f'), 'P<sub>f</sub>V<sub>f</sub>', 'the next symbol’s capital starts a new symbol');
  assert.equal(html('4N_fN_m/(N_f + N_m)'), '4N<sub>f</sub>N<sub>m</sub>/(N<sub>f</sub> + N<sub>m</sub>)');
  assert.equal(html('PᵢVᵢ = P_fV_f'), 'PᵢVᵢ = P<sub>f</sub>V<sub>f</sub>');
});

test('word subscripts, constants and Greek letters', () => {
  assert.equal(html('d_gas/d_air'), 'd<sub>gas</sub>/d<sub>air</sub>');
  assert.equal(html('r_max'), 'r<sub>max</sub>');
  assert.equal(html('moles × N_A'), 'moles × N<sub>A</sub>');
  assert.equal(html('P_He + P_Ne'), 'P<sub>He</sub> + P<sub>Ne</sub>');
  assert.equal(html('V_STP'), 'V<sub>STP</sub>');
  assert.equal(html('K_a1'), 'K<sub>a1</sub>');
  assert.equal(html('λ_max'), 'λ<sub>max</sub>');
});

test('LaTeX a writer slipped in, as in the gas-law steps', () => {
  assert.equal(html('\\frac{V_i}{n_i} = \\frac{V_f}{n_f}'), 'V<sub>i</sub>/n<sub>i</sub> = V<sub>f</sub>/n<sub>f</sub>');
});

test('what already worked still does', () => {
  assert.equal(html('log_(b)(x)'), 'log<sub>b</sub>(x)');
  assert.equal(html('K_{sp}'), 'K<sub>sp</sub>');
  assert.equal(html('e^(rt)'), 'e<sup>rt</sup>');
  assert.equal(html('Ag^+'), 'Ag<sup>+</sup>');
  assert.equal(html('Fill in ____ here'), 'Fill in ____ here', 'a blank is not a subscript');
  assert.equal(html('$8,000'), '$8,000');
  assert.equal(html('plain text'), 'plain text');
});

// Retest 2026-12-13: an ion's charge written in Unicode ("Fe³⁺", "SCN⁻") was squashed in a question's font, so it's
// drawn as a real superscript (with a true minus sign).
test('Unicode charges and powers become real superscripts', () => {
  assert.equal(html('FeSCN²⁺(aq) ⇌ Fe³⁺(aq) + SCN⁻(aq)'), 'FeSCN<sup>2+</sup>(aq) ⇌ Fe<sup>3+</sup>(aq) + SCN<sup>−</sup>(aq)');
  assert.equal(html('raising [Fe³⁺].'), 'raising [Fe<sup>3+</sup>].');
  assert.equal(html('an area in m²'), 'an area in m<sup>2</sup>');
  assert.equal(html('Fe(NO₃)₃'), 'Fe(NO₃)₃', 'Unicode subscripts read fine and stay');
  assert.equal(html('PᵢVᵢ'), 'PᵢVᵢ');
});

// Retest 2026-12-13: a matching question's dropdown (a native <select>, plain text only) showed "P_fV_f/T_f".
test('plain text for dropdowns: no raw underscores or carets', () => {
  assert.equal(mathPlain('P_1V_1/T_1'), 'P₁V₁/T₁');
  assert.equal(mathPlain('P_iV_i/T_i'), 'PᵢVᵢ/Tᵢ');
  assert.equal(mathPlain('P_fV_f/T_f'), 'PfVf/Tf', 'f has no lowered form: written plainly, not "P_f"');
  assert.equal(mathPlain('P_iV_i = P_fV_f'), 'PiVi = PfVf', 'one text is written one way, not half lowered');
  assert.equal(mathPlain('P_He + P_Ne'), 'P(He) + P(Ne)');
  // (The real card: Unicode ᵢ already in it, and f, which has no lowered form.)
  assert.equal(mathPlain('PᵢVᵢ/Tᵢ = P_fV_f/T_f'), 'PiVi/Ti = PfVf/Tf');
  assert.equal(mathPlain('PᵢVᵢ = P_2V_2'), 'PᵢVᵢ = P₂V₂');
  assert.equal(mathPlain('H_2O'), 'H₂O');
  assert.equal(mathPlain('x^2 + y^3'), 'x² + y³');
  assert.equal(mathPlain('Ag^+'), 'Ag⁺');
  assert.equal(mathPlain('K_{sp}'), 'Kₛₚ');
  assert.equal(mathPlain('\\Delta H'), 'Δ H');
  assert.equal(mathPlain('Fe³⁺ and plain words'), 'Fe³⁺ and plain words', 'Unicode already plain stays');
  assert.equal(mathPlain('Fill in ____ here'), 'Fill in ____ here');
  for (const s of ['P_fV_f/T_f', 'd_gas/d_air', 'V_STP', 'C_6H_12O_6', 'e^(rt)']) assert.ok(!/[_^]/.test(mathPlain(s)), s);
});
