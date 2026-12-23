// Pipelines code audit 2026-12-05, L9: Kea's page may turn the camera on only while a pipeline's teleprompter is open
// (electron/core/logins/appPermissions.cjs, used by core/app/session.cjs; Teleprompter.tsx says when it opens and closes).
// Before: the session guard allowed "media" with video to Kea's page at any time.
//   node --test packs/pipelines/test/audit-camera.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const perms = require('../../../electron/core/logins/appPermissions.cjs');

test('L9: the camera only while a teleprompter is open in that window; the microphone as before', () => {
  const { appMayUse } = perms.makeGuard('');
  const APP = 'app://kea/index.html';
  const video = { mediaTypes: ['video'] };
  assert.equal(appMayUse('media', APP, video, 7), false, 'no teleprompter open: no camera');
  assert.equal(appMayUse('media', APP, { mediaTypes: ['audio'] }, 7), true, 'voice typing still listens');
  assert.equal(perms.setCamera(7, true), true);
  assert.equal(appMayUse('media', APP, video, 7), true, 'teleprompter open: the camera may start');
  assert.equal(appMayUse('media', APP, { mediaTypes: ['video', 'audio'] }, 7), true);
  assert.equal(appMayUse('media', APP, video, 8), false, 'not for another window');
  assert.equal(appMayUse('media', 'https://evil.example/', video, 7), false, 'never for another page');
  perms.setCamera(7, false);
  assert.equal(appMayUse('media', APP, video, 7), false, 'closed: no camera again');
  perms.setCamera(7, true);
  perms.forgetWindow(7);
  assert.equal(appMayUse('media', APP, video, 7), false, 'a window that reloads or closes forgets it');
});

test('L9: Kea’s own session uses the guard, and the teleprompter tells it when it opens and closes', () => {
  const main = fs.readFileSync(path.resolve(here, '../../../electron/core/app/session.cjs'), 'utf8');
  assert.match(main, /require\('\.\.\/logins\/appPermissions\.cjs'\)/);
  assert.match(fs.readFileSync(path.resolve(here, '../../../electron/main.cjs'), 'utf8'), /session\.register\(\);/);
  assert.match(main, /'media:camera'/);
  assert.doesNotMatch(main, /const APP_PERMISSIONS = new Set/, 'no second copy of the rules');
  const tp = fs.readFileSync(path.resolve(here, '../ui/flow/Teleprompter.tsx'), 'utf8');
  assert.match(tp, /teleprompterCamera\?\.\(true\)/);
  assert.match(tp, /teleprompterCamera\?\.\(false\)/);
});
