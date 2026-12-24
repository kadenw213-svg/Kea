// A Teach reply that isn't a lesson (packs/school/main/teach.cjs notALesson, Kea 0.128): a refusal or a turn a safety
// filter stopped part-way is never saved as the lesson. Seen in the 2026-12-03 A/B on a diphtheria-toxin question.
//   node --test packs/school/test/study/teachGuard.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Module = require('node:module');
const realLoad = Module._load;
const stub = new Proxy(function () {}, { get: (_t, k) => (k === '__esModule' ? false : k === 'getPath' ? () => process.env.TEMP : stub), apply: () => stub, construct: () => stub });
Module._load = (req, ...rest) => (req === 'electron' ? { app: stub, ipcMain: stub, BrowserWindow: stub, shell: stub, safeStorage: stub, net: stub, session: stub } : realLoad(req, ...rest));
const { _test: T } = require('../../main/teach.cjs');
Module._load = realLoad;

test('a refusal or an explanation of a safety stop is not a lesson', () => {
  assert.equal(T.notALesson('My earlier answer was stopped partway through by a safety filter, so I won’t restart that lesson.'), true);
  assert.equal(T.notALesson(''), true);
});

test('a real lesson, old or new format, is a lesson', () => {
  assert.equal(T.notALesson('## Cellular respiration\nThe big idea.\n### Step 1: Glycolysis\n...\n### Remember\nATP.'), false);
  assert.equal(T.notALesson('## Le Chatelier’s principle\nA system pushes back.\n### Why it matters\n...'), false);
});
