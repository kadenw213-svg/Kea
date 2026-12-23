// Finding Codex's program inside npm's global package (electron/core/engine/cli.cjs findCodex). npm puts only codex.cmd
// on the PATH, so Kea looks in the package for codex.exe: under vendor\<triple>\bin since Codex 0.179 (found by the
// rebuild's engine spike, 2026-12-22: Kea didn't see an installed Codex), under vendor\<triple>\codex before.
//   node --test test/sessions/findCodex.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { findCodex } = require('../../electron/core/engine/cli.cjs');

async function findIn(layout) {
  const appData = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-codex-'));
  const exe = path.join(appData, 'npm', 'node_modules', '@openai', 'codex', ...layout, 'codex.exe');
  fs.mkdirSync(path.dirname(exe), { recursive: true });
  fs.writeFileSync(exe, '');
  const was = process.env.APPDATA;
  process.env.APPDATA = appData;
  try {
    return { found: await findCodex(true), exe };
  } finally {
    if (was === undefined) delete process.env.APPDATA;
    else process.env.APPDATA = was;
    fs.rmSync(appData, { recursive: true, force: true });
  }
}

const layouts = {
  'Codex 0.179: the platform package, vendor\\<triple>\\bin': ['node_modules', '@openai', 'codex-win32-x64', 'vendor', 'x86_64-pc-windows-msvc', 'bin'],
  'before 0.179: the platform package, vendor\\<triple>\\codex': ['node_modules', '@openai', 'codex-win32-x64', 'vendor', 'x86_64-pc-windows-msvc', 'codex'],
  'older still: vendor\\<triple>\\codex in the package itself': ['vendor', 'x86_64-pc-windows-msvc', 'codex'],
  'ARM: the arm64 platform package': ['node_modules', '@openai', 'codex-win32-arm64', 'vendor', 'aarch64-pc-windows-msvc', 'bin']
};
for (const [name, layout] of Object.entries(layouts)) {
  test(`codex.exe is found in npm's global package (${name})`, async () => {
    const { found, exe } = await findIn(layout);
    assert.deepEqual(found, [exe]);
  });
}
