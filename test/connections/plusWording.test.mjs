// The tour never suggests using a Claude subscription through Kea Plus (M5, audit 2026-12-11; memory kea-plus-own-ai):
// Kea Plus is "connect your own AI key or a local model", and the tour's AI step doesn't offer the plan route.
// Run: node --test test/connections/plusWording.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const read = (f) => fs.readFileSync(path.join(import.meta.dirname, '..', '..', f), 'utf8');

test('the tour and the AI connection say "your own AI key or a local model", never a Claude plan through Kea Plus', () => {
  for (const f of ['src/components/Welcome.tsx', 'src/components/connections/Connections.tsx']) {
    const s = read(f);
    assert.ok(!/pay for Claude/i.test(s), `${f}: "pay for Claude"`);
    assert.ok(!/Claude plan[^.]*Kea Plus/i.test(s.replace(/\/\*[\s\S]*?\*\//g, '')), `${f}: a Claude plan offered with Kea Plus`);
  }
  // (The tour's AI step shows the same card as Settings → Connections, so the sentence lives there once; the tour's own
  // line above the card says what the AI does instead of repeating it: UI audit 2026-12-11.)
  assert.match(read('src/components/connections/Connections.tsx'), /Have your own AI key or a local model\? Connect it with Kea Plus\./);
  // (The plan button is only outside the tour.)
  assert.match(read('src/components/connections/Connections.tsx'), /\{!tour && \(\s*<button[^\n]*\n\s*Use my own Claude plan/);
});
