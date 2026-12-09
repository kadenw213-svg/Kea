// The model funnel: each message goes to the size of model it needs.
// Run: node --test test/assistant/funnel.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { route, modelLabel } from '../../src/lib/funnel.ts';

const msg = (text, more = {}) => ({ text, selection: 0, assignment: false, attachments: 0, noun: 'document', ...more });

test('a small fix on highlighted text is quick (Haiku): grammar, spelling, a synonym, formatting', () => {
  for (const t of ['Give me a synonym for this word', 'fix the grammar here', 'check spelling and grammar in this', 'fix the grammar and spelling in this', 'make it bold'])
    assert.equal(route(msg(t, { selection: 80 })).tier, 'quick', t);
  assert.equal(route(msg('fix the grammar here', { selection: 80 })).model, 'claude-haiku-5-5');
});

test('rephrasing, shortening, simplifying and translating are Sonnet’s (Kea 0.117: it did them better in the side-by-side test)', () => {
  for (const t of ['Rephrase this', 'make it shorter', 'Make this more concise', 'Simplify', 'make this simpler for a middle schooler', 'translate this to Spanish'])
    assert.equal(route(msg(t, { selection: 120 })).model, 'claude-sonnet-5-5', t);
});

test('a long highlighted passage is not quick', () => {
  assert.notEqual(route(msg('fix the grammar here', { selection: 5000 })).tier, 'quick');
});

test('a short lookup with nothing highlighted is quick', () => {
  assert.equal(route(msg('What does ubiquitous mean?')).tier, 'quick');
  assert.equal(route(msg('define hegemony')).tier, 'quick');
});

test('grading, rubrics, whole-paper reviews, sources and outlines are deep, on the chosen model', () => {
  for (const t of [
    'Review this against my assignment’s rubric',
    'What grade would this get?',
    'Proofread my whole essay',
    'Check this before I submit it',
    'Help me with my thesis',
    'Find sources for this paragraph',
    'Make an outline I can fill in',
    'Make me a plan to finish this on time'
  ])
    assert.equal(route(msg(t), 'claude-fable-5-1', 'high').tier, 'deep', t);
  const r = route(msg('Review this against my rubric'), 'claude-fable-5-1', 'high');
  assert.equal(r.model, 'claude-fable-5-1');
  assert.equal(r.effort, 'high');
});

test('attachments and visual work are deep', () => {
  assert.equal(route(msg('Make this', { attachments: 1 })).tier, 'deep');
  assert.equal(route(msg('Add a title slide', { noun: 'presentation' })).tier, 'deep');
});

test('everything else is standard, on Sonnet', () => {
  const r = route(msg('Add a sentence after the second paragraph about the treaty'));
  assert.equal(r.tier, 'standard');
  assert.equal(r.model, 'claude-sonnet-5-5');
  assert.equal(r.effort, 'medium');
});

test('a long request on an assignment file is deep', () => {
  assert.equal(route(msg('x '.repeat(200), { assignment: true })).tier, 'deep');
});

test('model names read plainly', () => {
  assert.equal(modelLabel('claude-haiku-5-5'), 'Haiku 5.5');
  assert.equal(modelLabel('claude-opus-5-5'), 'Opus 5.5');
});

test('asking what the thesis is is ordinary; working on it is deep (Kea 0.117)', () => {
  assert.equal(route(msg('what is my thesis?')).tier, 'standard');
  for (const t of ['Help me with my thesis', 'make my argument stronger', 'is my thesis arguable?', 'write a thesis for this']) assert.equal(route(msg(t)).tier, 'deep', t);
});

test('the whole of a long file is deep; of a short one, ordinary (Kea 0.117)', () => {
  assert.equal(route(msg('summarize this', { size: 30000 })).tier, 'deep');
  assert.equal(route(msg('what are the main points?', { size: 30000 })).tier, 'deep');
  assert.equal(route(msg('summarize this', { size: 5000 })).tier, 'standard');
  assert.equal(route(msg('summarize this')).tier, 'standard', 'size unknown');
});

test('on Kea’s AI: Sonnet, deep work too, unless it’s data analysis or building something complicated (owner, 2026-11-29)', async () => {
  const { forKea, needsStrongest } = await import('../../src/lib/funnel.ts');
  const kea = (t, more = {}) => forKea(route(msg(t, more)), msg(t, more));
  for (const t of ['Find sources for this paragraph', 'what is my thesis?', 'summarize this', 'compare the strengths and weaknesses of cool roofs vs trees in my paper'])
    assert.equal(kea(t, { size: 30000 }).model, 'claude-sonnet-5-5', t);
  // (Owner, 2026-11-29: the jobs Sonnet missed things on in the test go to Opus.)
  for (const t of ['grade this against the rubric', 'review my whole essay before I submit it', 'check my whole lab report for mistakes', 'is my average right? check my calculations', 'analyze my argument and suggest how to restructure the essay', 'Do a final check before I submit this. Go through every requirement in the assignment'])
    assert.equal(kea(t).model, 'claude-opus-5-5', t);
  assert.equal(kea('check spelling and grammar in this', { selection: 80 }).model, 'claude-haiku-5-5', 'a small check stays small');
  assert.equal(kea('Make this', { attachments: 1 }).model, 'claude-sonnet-5-5', 'studying an attachment');
  for (const [t, more] of [
    ['analyze the survey data and tell me what stands out', {}],
    ['run a regression on these scores', {}],
    ['make a pivot table of sales by month', { noun: 'spreadsheet' }],
    ['add formulas that total each category', { noun: 'spreadsheet' }],
    ['build a budget spreadsheet for my club with a monthly forecast', {}],
    ['create a 10-slide presentation on photosynthesis', {}],
    ['Add a title slide', { noun: 'presentation' }],
    ['design a poster for the bake sale', {}]
  ]) {
    assert.equal(needsStrongest(msg(t, more)), true, t);
    assert.equal(kea(t, more).model, 'claude-opus-5-5', t);
  }
  // Quick and standard stay as they are.
  assert.equal(kea('fix the grammar here', { selection: 80 }).model, 'claude-haiku-5-5');
  assert.equal(kea('Add a sentence after the second paragraph about the treaty').model, 'claude-sonnet-5-5');
  const src = (await import('node:fs')).readFileSync(new URL('../../src/lib/assistant.ts', import.meta.url), 'utf8');
  // (Kea 0.147: the request's route, which a pipeline step's "Which AI" may set; Kea's AI follows the owner's rule.)
  assert.match(src, /const way: Route = via === 'kea' \? forKea\(picked, asked\) : picked;/);
});
