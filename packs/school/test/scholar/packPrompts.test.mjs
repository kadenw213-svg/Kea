// School's part of the sidebar's prompt (packs/school/pack.json "prompts", packs/school/prompts/): the classes rules for
// every chat once the person has classes, the academic-writing rules in documents only, neither in a lean chat (a
// pipeline step); and what the two files say. The core adds whichever hold, in this order, after its own rules
// (src/lib/assistant.ts systemFor; src/core/packs/registry.ts packPrompts).
//   node --test packs/school/test/scholar/packPrompts.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { when } from '../../../../src/core/packs/when.ts';

const read = (p) => fs.readFileSync(path.join(process.cwd(), p), 'utf8').replace(/\r\n/g, '\n');
const manifest = JSON.parse(read('packs/school/pack.json'));
const chosen = (facts) => manifest.prompts.filter((p) => when(p.when, facts)).map((p) => p.id);

test('which of School’s prompts a chat gets: classes with classes, academic writing in documents, none when lean', () => {
  assert.deepEqual(manifest.prompts.map((p) => p.id), ['academic', 'classes'], 'academic writing first, then classes');
  assert.deepEqual(chosen({ classes: true, editor: 'document', lean: false }), ['academic', 'classes']);
  assert.deepEqual(chosen({ classes: true, editor: 'spreadsheet', lean: false }), ['classes']);
  assert.deepEqual(chosen({ classes: true, editor: 'chat', lean: false }), ['classes']);
  assert.deepEqual(chosen({ classes: false, editor: 'document', lean: false }), [], 'no classes: the core prompt holds only the core’s rules');
  assert.deepEqual(chosen({ classes: true, editor: 'pipeline', lean: true }), []);
  for (const p of manifest.prompts) assert.ok(fs.existsSync(path.join(process.cwd(), 'packs/school', p.file)), `${p.file} is there`);
  // (The window entry hands the core the text of each.)
  const entry = read('packs/school/ui/index.tsx');
  assert.match(entry, /import academic from '\.\.\/prompts\/academic\.md\?raw';\nimport classes from '\.\.\/prompts\/classes\.md\?raw';/);
  assert.match(entry, /prompts: \{ academic, classes \},\n  facts: async \(\) => \(\{ classes: await checkClasses\(\) \}\),/);
});

test('the classes rules say what the code does; the depth-review switch is gone (Stage 9’s settings review)', () => {
  const classes = read('packs/school/prompts/classes.md');
  assert.doesNotMatch(classes, /on their plan/);
  assert.match(classes, /uses AI allowance, so search first/);
  assert.doesNotMatch(read('packs/school/ui/settings.ts'), /scholar\.depthReviews/);
});
