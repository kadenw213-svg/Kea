// Anonymous problem reports from Kea's AI (src/lib/problemScrub.ts): what could point at a person is taken out before
// a report leaves Kea, the same way KeaC cleans it again (server/lib/aiReports.mjs, checked here when KeaC is beside Kea).
//   node --test test/assistant/problemScrub.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { scrub, withoutFileNames } from '../../src/lib/problemScrub.ts';

const SAMPLES = [
  ['Mail jo.smith+x@school.org or see https://canvas.example.edu/courses/12345 and C:\\Users\\Jo\\essay.docx, /Users/jo/a.txt, call +1 (555) 123-4567, id 9876543, ask @jo_s.\nKea 0.124.0 on 12/2',
    'Mail [email] or see [link] and [file] [file] call [number], id [number], ask [handle]. Kea 0.124.0 on 12/2'],
  ['Asked to   make a chart\n\nfrom a table', 'Asked to make a chart from a table'],
  ['Replace failed: That text wasn’t found.', 'Replace failed: That text wasn’t found.']
];

test('emails, links, file paths, phone numbers, long numbers and handles are taken out; the rest stays', () => {
  for (const [a, b] of SAMPLES) assert.equal(scrub(a), b);
  assert.equal(scrub(null), '');
});

test('names of open files are taken out, with or without their extension', () => {
  assert.equal(withoutFileNames('Fixing spacing in History Essay draft and History Essay.docx', ['History Essay.docx', 'a.md']), 'Fixing spacing in [file] draft and [file]');
});

test('KeaC cleans the same way (when the KeaC repo is beside this one)', async (t) => {
  const keac = path.join(process.env.KEAC_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'KeaC'), 'server', 'lib', 'aiReports.mjs');
  if (!fs.existsSync(keac)) return t.skip('KeaC isn’t beside Kea here (or set KEAC_DIR)');
  const mod = await import(pathToFileURL(keac).href);
  for (const [a] of SAMPLES) assert.equal(mod.scrub(a), scrub(a));
});
