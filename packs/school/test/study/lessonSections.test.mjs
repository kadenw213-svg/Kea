// A Teach lesson split into its parts (packs/school/lib/lessonSections.ts), for the lesson stage and the phone's lesson sheet:
// today's format and the proposed one, read by their headings, and safe while the lesson is still being written.
// Run: node --test packs/school/test/study/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLesson, kindOf, settle, holdBack, splitParagraphs, outlineOf, writingLine } from '../../lib/lessonSections.ts';

const TODAY = `## Cellular respiration

Cells run on **ATP**. Most of it is made in the mitochondria.

### Where it went wrong

Ribosomes *use* ATP; they don't make it.

### Step 1: Glycolysis

Glucose is split into two pyruvate.

### Step 2 - The Krebs cycle

Pyruvate is taken apart; carbon leaves as $\\text{CO}_2$.

### Remember

Mitochondria make most ATP.`;

const PROPOSED = `## Cellular respiration

The big idea, and why it is true.

### Where it went wrong

The belief behind it.

### Why it matters

Cyanide stops the last stage.

### How it works

Three stages.

### This question

1. First.
2. Second.

### Background

Where it comes from.

### Example

Another case.

### Remember

The idea and the clue.

### Go deeper

Edge cases.`;

test('today’s lessons: the concept, where it went wrong, numbered steps, remember', () => {
  const p = parseLesson(TODAY);
  assert.equal(p.title, 'Cellular respiration');
  assert.match(p.lead, /^Cells run on \*\*ATP\*\*/);
  assert.deepEqual(p.sections.map((s) => s.kind), ['wrong', 'step', 'step', 'remember']);
  assert.deepEqual(p.sections.filter((s) => s.kind === 'step').map((s) => [s.n, s.title]), [[1, 'Glycolysis'], [2, 'The Krebs cycle']]);
  assert.equal(p.format, 'steps');
  assert.ok(p.sections.every((s) => !s.partial));
});

test('the proposed lessons: every named part, the optional ones too', () => {
  const p = parseLesson(PROPOSED);
  assert.deepEqual(p.sections.map((s) => s.kind), ['wrong', 'why', 'how', 'question', 'background', 'example', 'remember', 'deeper']);
  assert.equal(p.format, 'named');
  assert.equal(p.sections[3].body, '1. First.\n2. Second.');
});

test('headings are recognised by their words, whatever the case or decoration', () => {
  assert.equal(kindOf('Where your answer went wrong'), 'wrong');
  assert.equal(kindOf('**Remember**'), 'remember');
  assert.equal(kindOf('Step 3: Balance it'), 'step');
  assert.equal(kindOf('STEP 10'), 'step');
  assert.equal(kindOf('Why it matters'), 'why');
  assert.equal(kindOf('Going deeper'), 'deeper');
  assert.equal(kindOf('A worked example'), 'example');
  assert.equal(kindOf('Something new'), 'other');
});

test('an unknown heading stays a plain part, in order, and nothing is lost', () => {
  const p = parseLesson('## Idea\n\nLead.\n\n### A detour\n\nText.\n\n### Remember\n\nKeep it.');
  assert.deepEqual(p.sections.map((s) => [s.kind, s.heading]), [['other', 'A detour'], ['remember', 'Remember']]);
});

test('a lesson with no headings at all is all lead (a follow-up answer)', () => {
  const p = parseLesson('Just a short answer.\n\nAnd another paragraph.');
  assert.equal(p.title, null);
  assert.equal(p.sections.length, 0);
  assert.equal(p.lead, 'Just a short answer.\n\nAnd another paragraph.');
});

test('a heading inside a fenced block is not a heading', () => {
  const p = parseLesson('## Idea\n\n```\n### not a heading\n```\n\n### Remember\n\nx');
  assert.deepEqual(p.sections.map((s) => s.kind), ['remember']);
  assert.match(p.lead, /not a heading/);
});

test('while streaming: the last part is partial, and a heading still arriving is held back', () => {
  const half = TODAY.slice(0, TODAY.indexOf('### Step 2') + '### Ste'.length);
  const p = parseLesson(half, false);
  assert.deepEqual(p.sections.map((s) => [s.kind, s.partial]), [['wrong', false], ['step', true]]);
  assert.ok(!p.sections.some((s) => /Ste$/.test(s.body)), 'no half heading in the text');
  // Once the heading's line ends it's a part of its own.
  const more = parseLesson(TODAY.slice(0, TODAY.indexOf('### Step 2') + '### Step 2 - The Krebs cycle\n'.length), false);
  assert.equal(more.sections.at(-1).n, 2);
  assert.equal(more.sections.at(-1).partial, true);
  // Before any ### heading, the lead is the part being written.
  assert.equal(parseLesson('## Cellular respiration\n\nCells run', false).leadPartial, true);
  assert.equal(parseLesson('## Cellular respiration\n\nCells run', true).leadPartial, false);
});

test('every prefix of a lesson parses without losing or reordering what came before', () => {
  for (const text of [TODAY, PROPOSED]) {
    let prev = [];
    for (let i = 1; i <= text.length; i += 7) {
      const p = parseLesson(text.slice(0, i), false);
      const kinds = p.sections.map((s) => s.kind);
      assert.deepEqual(kinds.slice(0, prev.length), prev, `prefix ${i}`);
      prev = kinds;
    }
    assert.deepEqual(prev, parseLesson(text).sections.map((s) => s.kind));
  }
});

test('settle: finished paragraphs stay as they are, the one being written is the tail', () => {
  assert.deepEqual(settle('One.\n\nTwo.\n\nThr', false), { paragraphs: ['One.', 'Two.'], tail: 'Thr' });
  assert.deepEqual(settle('One.\n\nTwo.', true), { paragraphs: ['One.', 'Two.'], tail: '' });
  // A $$ block with a blank line inside stays one paragraph.
  assert.deepEqual(splitParagraphs('A\n\n$$\nx = 1\n\ny = 2\n$$\n\nB'), ['A', '$$\nx = 1\n\ny = 2\n$$', 'B']);
});

test('holdBack: unclosed math and bold wait until they close', () => {
  assert.equal(holdBack('so $x ='), 'so');
  assert.equal(holdBack('so $x$ and $$y'), 'so $x$ and');
  assert.equal(holdBack('a **bold'), 'a bold');
  assert.equal(holdBack('a **bold** word'), 'a **bold** word');
  assert.equal(holdBack('costs \\$5 now'), 'costs \\$5 now');
});

test('the outline: written parts, the one being written, then what usually comes', () => {
  const half = TODAY.slice(0, TODAY.indexOf('### Step 1') + '### Step 1: Glycolysis\n\nGlu'.length);
  const o = outlineOf(parseLesson(half, false), { done: false, dunno: false, tryOne: true });
  assert.deepEqual(o.map((x) => [x.label, x.state]), [
    ['Cellular respiration', 'done'],
    ['Where it went wrong', 'done'],
    ['Step 1', 'writing'],
    ['Remember', 'todo'],
    ['Try one', 'todo']
  ]);
  // "I don't know": no "Where it went wrong" to come.
  const start = outlineOf(parseLesson('', false), { done: false, dunno: true, tryOne: false });
  assert.deepEqual(start.map((x) => x.label), ['The idea', 'Steps', 'Remember']);
  // The proposed format, once its headings show it.
  const named = outlineOf(parseLesson(PROPOSED.slice(0, PROPOSED.indexOf('### How')), false), { done: false, dunno: false, tryOne: true });
  assert.deepEqual(named.filter((x) => x.state === 'todo').map((x) => x.label), ['How it works', 'This question', 'Remember', 'Try one']);
  // Finished: only what was written, then Try one.
  const done = outlineOf(parseLesson(TODAY), { done: true, dunno: false, tryOne: true });
  assert.ok(done.every((x) => x.state === 'done' || x.kind === 'try'));
});

test('the line under a lesson being written says what it’s on', () => {
  assert.equal(writingLine(parseLesson('', false), false), 'Preparing your lesson…');
  assert.equal(writingLine(parseLesson('## Idea\n\nCells', false), true), 'Writing the idea…');
  assert.equal(writingLine(parseLesson('## I\n\nx\n\n### Step 2: B\n\ny', false), true), 'Writing step 2…');
  assert.equal(writingLine(parseLesson('## I\n\nx\n\n### Why it matters\n\ny', false), true), 'Writing “Why it matters”…');
});
