// Stage 14's sweep, kept from coming back (docs/contracts/stage14.md):
// - a toast never covers the message box (it shows at the top of the window);
// - Work's screen has no "Work" heading repeating the picked workspace's name;
// - Payroll's pages and the organization engine's messages say Kea, not KeaS or the Kea Hub;
// - the daily briefing follows Personal's preferences.
//   node --test test/core/sweep14.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const read = (p) => fs.readFileSync(path.join(process.cwd(), p), 'utf8').replace(/\r\n/g, '\n');
function files(dir, ok, out = []) {
  for (const e of fs.readdirSync(path.join(process.cwd(), dir), { withFileTypes: true })) {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) files(p, ok, out);
    else if (ok(p)) out.push(p);
  }
  return out;
}

test('toasts show at the top of the window, clear of the message box', () => {
  const rule = read('src/styles/global.css').split('.toasts {')[1].split('}')[0];
  assert.match(rule, /\n\s*top: 10px;/);
  assert.doesNotMatch(rule, /\bbottom:/);
});

test('Work’s screen doesn’t repeat the workspace’s name as a heading', () => {
  assert.doesNotMatch(read('packs/work/ui/WorkScreen.tsx'), /work-title|<h1[^>]*>\s*Work\s*<\/h1>/);
  assert.doesNotMatch(read('packs/work/ui/work.css'), /\.work-title/);
});

test('Payroll’s pages and the organization engine speak of Kea: no KeaS, no Kea Hub, in anything a person reads', () => {
  const web = files('packs/work/main/engine/web/src', (p) => /\.(tsx?|html)$/.test(p)).concat(['packs/work/main/engine/web/index.html', 'packs/work/main/engine/web/public/manifest.webmanifest']);
  const engine = files('packs/work/main/engine', (p) => /\.mjs$/.test(p) && !p.includes('/web/'));
  const found = [];
  for (const f of [...web, ...engine]) {
    read(f).split('\n').forEach((line, i) => {
      const t = line.trim();
      // (Comments, the X-KeaS header and names in code are not wording.)
      if (/^(\/\/|\*|\/\*|--|\{\/\*)/.test(t) || /x-keas/i.test(line)) return;
      const said = [...line.matchAll(/'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`|"(?:[^"\\]|\\.)*"|>[^<>{}]+</g)].map((m) => m[0]).join(' ');
      if (/\bKeaS\b|Kea Hub|\b[Tt]he Hub\b/.test(said)) found.push(`${f}:${i + 1}: ${t.slice(0, 120)}`);
    });
  }
  assert.deepEqual(found, []);
});

test('the briefing follows Personal’s preferences: hidden, or without what ran; what waits is never dropped while shown', () => {
  const { withPrefs } = require('../../electron/core/brain/briefing.cjs');
  const b = { due: { overdue: [1], today: [2], soon: [3] }, ran: ['a job'], waiting: { questions: ['q'], paused: [], running: 1, outbox: 2 }, research: ['r'], notes: { tidied: ['n'], stale: [] } };
  assert.equal(withPrefs(b, null), b, 'Personal off: as it was');
  assert.equal(withPrefs(b, { show: true, ran: true, days: 7 }), b);
  const quiet = withPrefs(b, { ran: false });
  assert.deepEqual(quiet.ran, []);
  assert.deepEqual([quiet.due, quiet.waiting], [b.due, b.waiting]);
  const off = withPrefs(b, { show: false });
  assert.deepEqual([off.due, off.ran, off.waiting.questions, off.research], [{ overdue: [], today: [], soon: [] }, [], [], []]);
});
