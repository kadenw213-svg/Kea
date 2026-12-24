// Settings → Connections shows what Stage 7 left for the window (docs/contracts/stage7.md, section 6): what each
// connection may do and spend, the tools Kea built, and what Kea couldn't do. Each part only when it has something.
// (The harness walk shows it with a made-up key: scripts/walk/eval.js.)
// Run: node --test test/connections/limits.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const read = (f) => fs.readFileSync(path.join(import.meta.dirname, '..', '..', f), 'utf8').replace(/\r\n/g, '\n');

test('Connections has the limits, the saved tools and the gaps, each only when there is something', () => {
  const page = read('src/components/connections/Connections.tsx');
  assert.match(page, /\{!searching && <ConnectionExtras \/>\}/);
  const s = read('src/components/connections/Limits.tsx');
  for (const part of ['limits.length > 0', 'tools.length > 0', 'found.gaps.length > 0']) assert.ok(s.includes(`{${part} && (`), part);
  // What a connection may do: the three levels, in the person's words; the change is the person's own.
  for (const v of ['read', 'change', 'public']) assert.match(s, new RegExp(`value: '${v}', label: '`));
  assert.match(s, /connectionLimits\.set\(c\.name, change\)/);
  // The cap: an amount and its period, with what is spent and left; an empty amount takes the cap away.
  assert.match(s, /return c\.cap \? void set\(\{ cap: null \}\) : undefined;/);
  assert.match(s, /`\$\{usd\(c\.spent\)\} spent, \$\{usd\(c\.left \?\? 0\)\} left`/);
  // A saved tool: Test again only for one that failed or is untested; Open folder; Remove asks first.
  assert.match(s, /\(t\.state === 'failed' \|\| t\.state === 'untested'\) && \(/);
  assert.match(s, /api\.openPath\(t\.folder\)/);
  assert.match(s, /if \(!\(await confirmDanger\(`Remove “\$\{t\.title \|\| t\.id\}”\?`/);
  // The gaps: removable, and whether they are shared. The one switch for it is here: Settings → AI doesn't draw it.
  assert.match(fs.readFileSync(new URL('../../src/core/settings/sections/assistant.ts', import.meta.url), 'utf8'), /key: 'assistant\.gapReports',[^}]*when: \(\) => false/);
  assert.match(s, /gapsApi\.remove\(g\.id\)/);
  assert.match(s, /set\(\{ 'assistant\.gapReports': !share \}\)/);
});
