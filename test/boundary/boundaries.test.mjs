// The rebuild's four boundary rules (scripts/boundaries.cjs; Kea Suite/plans/kea/rethink/build-plan.md, section 1.3):
//   1. the core and the editors never import a pack's file;
//   2. a pack imports only the pack API and its own files, never another pack;
//   3. the core names no pack file any other way (globs, built paths, the installer's file lists), so Kea builds with
//      no packs;
//   4. core tests read no pack's files and a pack's tests read no other pack's, so turning a pack off and deleting it
//      leaves every other test passing.
// test/boundary/allow.json lists what breaks each rule today. It may only shrink: a violation that isn't listed fails
// here (fix the code, don't list it), and so does a listed one that is gone (node scripts/boundaries.cjs --prune).
//   node --test test/boundary/boundaries.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const B = require('../../scripts/boundaries.cjs');

/**
 * The most violations each rule may have: what it had when the rebuild started (Kea 0.195, Stage 0: core 173, packs
 * 589, noPacks 3, tests 55), lowered as stages take them out. The lists never get longer.
 * (Stage 1: core 148, noPacks 2, tests 53. "packs" went to 602, the one time it may rise: in the main process the
 * general halves of School's runner, workspace, profiles, browser, cloud and usage files moved into electron/core, so
 * School now imports them from the core, where before it imported its own file. Each goes when the pack API exists.
 * The window's moves, to src/core/account, connect and settings, took it down from 603.)
 */
// (Stage 3B: core 147, packs 595. The old API route, engine/assistant.cjs, is gone: School reaches Kea's AI and the
// person's Claude key through claudeRoute.cjs, which it imported already.)
// (Stage 4A: core 106, packs 368, noPacks 1. School and Personal are packs: the loader starts them, the core asks a
// loaded pack by name where it reached into School's files (core/packs/loader.cjs ask), School's main code takes the
// core through the pack API, and its window code takes window.api, the store and settings through it. What is left
// of School in the core: the shared-Claude and class blocks of account/hub.cjs, and the sidebar's assignment bar.)
const START = { core: 106, packs: 368, noPacks: 1, tests: 53 };

const found = B.violations();
const allow = B.readAllow();
const show = (list) => `\n  ${list.slice(0, 25).join('\n  ')}${list.length > 25 ? `\n  … and ${list.length - 25} more` : ''}\n`;

const RULE = {
  core: 'The core and the editors never import a pack’s file',
  packs: 'A pack imports only the pack API and its own files',
  noPacks: 'Kea builds with no packs: the core names no pack file by a glob, a built path or the installer’s lists',
  tests: 'With a pack off and deleted, the other tests pass: no core test reads a pack’s file, no pack’s test another pack’s'
};
for (const r of B.RULES) {
  test(`${RULE[r]} (today’s exceptions: ${(allow[r] || []).length}, only ever fewer)`, () => {
    const { added, gone } = B.compare(found[r], allow[r] || []);
    assert.equal(added.length, 0, `New boundary violation${added.length === 1 ? '' : 's'}. Change the code so the ${r === 'tests' ? 'test' : 'file'} doesn’t reach across; never add to test/boundary/allow.json:${show(added)}`);
    assert.equal(gone.length, 0, `These are fixed. Take them off the list with: node scripts/boundaries.cjs --prune${show(gone)}`);
    assert.ok((allow[r] || []).length <= START[r], `The list for "${r}" is longer than it was after the last stage (${START[r]}).`);
    assert.deepEqual(allow[r], [...new Set(allow[r])].sort(), 'the list is sorted, each violation once');
  });
}

test('the list file has the four rules and nothing else', () => {
  assert.deepEqual(Object.keys(allow).sort(), [...B.RULES].sort());
});

// ---------- The checker itself, on a made-up tree in the layout the rebuild is heading for ----------
const tree = {
  'electron/core/tools/registry.cjs': `const api = require('../packs/api.cjs');\nconst school = require('../../../packs/school/main/index.cjs');`,
  'electron/core/packs/api.cjs': `module.exports = {};`,
  'electron/core/vault/index.cjs': `module.exports = {};`,
  'electron/core/packs/loader.cjs': `const path = require('path');\nconst preload = path.join(__dirname, '..', '..', '..', 'packs', 'work', 'main', 'index.cjs');`,
  'src/core/shell/Rail.tsx': `import { x } from '../../../packs/work/ui/WorkScreen';\nconst screens = import.meta.glob('../../../packs/school/ui/*.tsx');\n// import '../../../packs/pipelines/ui/Map';`,
  'src/core/packs/api.ts': `export const api = {};`,
  'src/editors/doc/DocEditor.tsx': `import { a } from '../../core/packs/api';`,
  'packs/school/main/index.cjs': `const api = require('../../../electron/core/packs/api.cjs');\nconst vault = require('../../../electron/core/vault/index.cjs');\nconst own = require('./study.cjs');`,
  'packs/school/main/study.cjs': `const work = require('../../work/main/index.cjs');`,
  'packs/school/ui/ClassesScreen.tsx': `import { api } from '../../../src/core/packs/api';\nconst later = () => import('../../pipelines/ui/Map');`,
  'packs/work/main/index.cjs': `module.exports = {};`,
  'packs/work/ui/WorkScreen.tsx': `export const x = 1;`,
  'packs/pipelines/ui/Map.tsx': `export default 1;`,
  'packs/school/test/study.test.mjs': `import fs from 'node:fs';\nconst own = fs.readFileSync('packs/school/main/study.cjs');\nconst other = require('../../work/main/index.cjs');`,
  'test/core/registry.test.mjs': `const src = read('packs/school/main/index.cjs');\nconst ok = require('../../electron/core/tools/registry.cjs');\nconst p = path.join(repo, 'packs', 'work', 'main', 'index.cjs');`
};
const made = B.violations({ files: Object.keys(tree), read: (f) => tree[f], packageJson: { build: { extraResources: [{ from: 'packs/school', to: 'school' }], files: ['electron/**/*'] } } });

test('who owns a file: by where it is, and by the plan’s map for what hasn’t moved', () => {
  for (const [f, o] of [
    ['packs/school/main/index.cjs', 'school'],
    ['packs/work/ui/WorkScreen.tsx', 'work'],
    ['electron/core/tools/registry.cjs', 'core'],
    ['src/core/chat/Chat.tsx', 'core'],
    ['src/editors/doc/DocEditor.tsx', 'editors'],
    ['packs/pipelines/ui/flow/FlowEditor.tsx', 'pipelines'],
    ['packs/school/main/study.cjs', 'school'],
    ['electron/core/account/hubsync.cjs', 'core'],
    ['packs/school/main/browser.cjs', 'school'],
    ['electron/core/logins/pageRead.cjs', 'core'],
    ['electron/editors/files.cjs', 'editors'],
    ['packs/work/main/hubOrg.preload.cjs', 'work'],
    ['packs/school/main/scholar.preload.cjs', 'school'],
    ['electron/core/ipc/hub.preload.cjs', 'core'],
    ['packs/work/main/hubOrg.cjs', 'work'],
    ['packs/personal/main/personalEvents.cjs', 'personal'],
    ['electron/core/connect/net.cjs', 'core'],
    ['packs/school/ui/Study.tsx', 'school'],
    ['src/core/account/HubAccount.tsx', 'core'],
    ['packs/work/ui/WorkScreen.tsx', 'work'],
    ['packs/pipelines/lib/engine.ts', 'pipelines'],
    ['src/core/connect/mcpServers.ts', 'core'],
    ['packs/school/lib/masteryQueue.ts', 'school'],
    ['src/lib/studyNotes.ts', 'core'],
    ['src/core/settings/sections/scholar.ts', 'core'],
    ['src/lib/api.ts', 'core'],
    ['packs/school/test/scholar/mastery.test.mjs', 'school'],
    ['test/settings/search.test.mjs', 'core'],
    ['scripts/test.cjs', null],
    ['mobile/src/App.tsx', null]
  ])
    assert.equal(B.ownerOf(f), o, f);
  assert.equal(B.isPackApi('electron/core/packs/api.cjs'), true);
  assert.equal(B.isPackApi('src/core/packs/api/screens.ts'), true);
  assert.equal(B.isPackApi('electron/core/packs/loader.cjs'), false);
});

test('rule 1 on the made-up tree: the core importing a pack is found; a comment and the pack API are not', () => {
  assert.deepEqual(made.core, ['electron/core/tools/registry.cjs -> packs/school/main/index.cjs', 'src/core/shell/Rail.tsx -> packs/work/ui/WorkScreen.tsx']);
});

test('rule 2 on the made-up tree: another pack, or the core past the pack API, is found; own files and the API are not', () => {
  assert.deepEqual(made.packs, [
    'packs/school/main/index.cjs -> electron/core/vault/index.cjs',
    'packs/school/main/study.cjs -> packs/work/main/index.cjs',
    'packs/school/ui/ClassesScreen.tsx -> packs/pipelines/ui/Map.tsx'
  ]);
});

test('rule 3 on the made-up tree: a glob, a built path and the installer’s list that name a pack are found', () => {
  assert.deepEqual(made.noPacks, ['electron/core/packs/loader.cjs -> packs/work/main/index.cjs', 'package.json -> packs/school/', 'src/core/shell/Rail.tsx -> packs/school/ui/']);
});

test('rule 4 on the made-up tree: a core test reading a pack, and a pack’s test reading another pack, are found', () => {
  assert.deepEqual(made.tests, [
    'packs/school/test/study.test.mjs -> packs/work/main/index.cjs',
    'test/core/registry.test.mjs -> packs/school/main/index.cjs',
    'test/core/registry.test.mjs -> packs/work/main/index.cjs'
  ]);
});

test('comparing with the list: what is new and what is gone', () => {
  assert.deepEqual(B.compare(['a -> b', 'c -> d'], ['a -> b', 'x -> y']), { added: ['c -> d'], gone: ['x -> y'] });
  const text = B.allowText({ core: ['a -> b'], packs: [], noPacks: [], tests: [] });
  assert.deepEqual(JSON.parse(text), { core: ['a -> b'], packs: [], noPacks: [], tests: [] });
});
