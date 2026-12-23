// The window's preload script (electron/preload.cjs) is joined from one part per module (scripts/preload.cjs), because a
// sandboxed preload can't load other files. The joined file is committed, so it must match its parts, and two parts
// must never give window.api the same name (the later one would silently win).
//   node --test test/core/preload.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const P = require('../../scripts/preload.cjs');
const ROOT = path.resolve(import.meta.dirname, '..', '..');

test('electron/preload.cjs is what its parts make (after changing a part: node scripts/preload.cjs)', () => {
  assert.ok(P.parts().length > 0, 'there are parts');
  assert.equal(P.upToDate(), true, 'electron/preload.cjs is out of date. Run: node scripts/preload.cjs');
});

test('each part gives window.api its own names, and uses nothing but what a part is handed', () => {
  const calls = [];
  const ipcRenderer = new Proxy({}, { get: (_t, k) => (...a) => (calls.push([k, a[0]]), k === 'invoke' ? Promise.resolve(null) : undefined) });
  const owner = new Map();
  for (const f of P.parts()) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert.doesNotMatch(src, /\brequire\s*\(/, `${f}: a part can't load other files (the window is sandboxed)`);
    const part = require(path.join(ROOT, f));
    assert.equal(typeof part, 'function', `${f} exports one function`);
    const piece = part({ ipcRenderer, webUtils: {}, webFrame: {} });
    for (const name of Object.keys(piece)) {
      assert.equal(owner.has(name), false, `window.api.${name} is in ${f} and in ${owner.get(name)}`);
      owner.set(name, f);
    }
  }
  assert.ok(owner.size > 50);
});
