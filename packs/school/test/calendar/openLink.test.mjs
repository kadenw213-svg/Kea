// "Open in Kea" from Google Calendar (Kea 0.194): each copied item links to <Kea account>/open?i=&d=, which hands over to
// kea://open; Kea finds the item (a day either side) and shows its panel on the calendar.
//   node --test packs/school/test/calendar/openLink.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { bundleWith, src } from '../../../pipelines/test/stubBundle.mjs';

test('kea://open links: the item and its day; anything else is ignored', async () => {
  const M = await bundleWith(`export { parseOpenLink } from '${src('packs/school/ui/openLink.ts')}';`, {
    'src/lib/api': 'export const api = {};',
    'src/store': 'export const toast = () => {};',
    'src/components/home/homeData': 'export const openItem = () => {};',
    'src/components/home/upNextRules': 'export const isoDay = (d) => d.toISOString().slice(0, 10);'
  });
  assert.deepEqual(M.parseOpenLink('kea://open?i=d2l%3A123&d=2026-12-24'), { id: 'd2l:123', day: '2026-12-24' });
  assert.deepEqual(M.parseOpenLink('kea://open/?i=x'), { id: 'x', day: null });
  assert.equal(M.parseOpenLink('kea://open?d=2026-12-24'), null);
  assert.equal(M.parseOpenLink('kea://join?s=a&c=b'), null);
  assert.equal(M.parseOpenLink('https://example.com/open?i=x'), null);
});

test('the app takes kea://open at start and while open', () => {
  const main = fs.readFileSync(path.join(process.cwd(), 'electron/main.cjs'), 'utf8');
  assert.match(main, /links\.fromArgv\(argv, win\.get\(\), win\.bringToFront\)/);
  assert.match(main, /links\.register\(\);/);
  const links = fs.readFileSync(path.join(process.cwd(), 'electron/core/app/links.cjs'), 'utf8');
  assert.match(links, /\{ re: \/\^kea:\\\/\\\/open\\\?\/i, channel: 'scholar:openLink', ask: 'scholar:pendingOpenLink' \}/);
  assert.match(links, /win\.webContents\.send\(k\.channel, link\)/);
  assert.match(links, /handleApp\(ipcMain, k\.ask,/);
  // (The window listens while the School pack is on: its window entry starts and stops it.)
  assert.match(fs.readFileSync(path.join(process.cwd(), 'packs/school/ui/index.tsx'), 'utf8'), /const offLinks = startOpenLinks\(\);[\s\S]*offLinks\(\);/);
});
