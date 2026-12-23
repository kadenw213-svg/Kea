// What Kea's AI may reach without asking (Kea 0.116.3, from the security audit), and files it reads or changes
// opening quietly instead of splitting the screen.
// Run: node --test test/security/aiGate.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

// insideAllowed, as written in src/lib/aiGate.ts (kept in step by the source check below).
const norm = (p) => p.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
function insideAllowed(p0, roots, files = [], open = []) {
  const p = norm(p0);
  if (!p || p.split('\\').includes('..')) return false;
  if (open.some((o) => norm(o) === p) || files.some((f) => norm(f) === p)) return true;
  return roots.filter(Boolean).some((r) => p.startsWith(`${norm(r)}\\`));
}

test('the AI opens files only in its folder, its linked files or open files without asking', () => {
  const folder = 'C:\\Users\\me\\Kea\\Context folders\\YMCA';
  assert.equal(insideAllowed(`${folder}\\Availability.xlsx`, [folder]), true);
  assert.equal(insideAllowed(`${folder}\\Week 3\\notes.md`, [folder]), true);
  assert.equal(insideAllowed('C:\\Users\\me\\.ssh\\id_ed25519', [folder]), false, 'anything else is asked about');
  assert.equal(insideAllowed(`${folder}\\..\\..\\secret.txt`, [folder]), false, 'no climbing out');
  assert.equal(insideAllowed(`${folder}-evil\\x.txt`, [folder]), false, 'a sibling folder with the same start is not inside');
  assert.equal(insideAllowed('D:\\Linked\\roster.xlsx', [folder], ['D:\\Linked\\roster.xlsx']), true, 'a linked file');
  assert.equal(insideAllowed('C:\\x\\open.docx', [], [], ['C:/x/open.docx']), true, 'already open');
  assert.equal(insideAllowed('C:\\x\\a.docx', ['']), false, 'no folder: nothing by default');
  const src = read('src/lib/aiGate.ts');
  assert.ok(src.includes("p.split('\\\\').includes('..')") && src.includes('startsWith(`${norm(r)}\\\\`)'), 'the test mirrors aiGate.ts');
});

test('every AI path to a file or a website goes through the gate', () => {
  assert.match(read('src/lib/workspaceTools.ts'), /await allowOpen\(path, \[p\?\.dir \|\| ''\]/);
  assert.match(read('src/lib/controlBridge.ts'), /await allowOpen\(String\(input\.path\), \[\]\)/);
  const tools = read('src/lib/editorTools.ts');
  assert.match(tools, /allowSite\(src, 'check'\)/, 'verify_source asks before contacting a site');
  assert.match(tools, /allowSite\(String\(url\), 'open'\)/, 'class_open asks before opening a site');
});

test('reading or changing a file never rearranges the screen unless the person asked to see it', () => {
  const ws = read('src/lib/workspaceTools.ts');
  assert.match(ws, /if \(show === true\) \{\s*if \(tab\.background\) useTabs\.getState\(\)\.reveal\(tab\.id, false\);\s*showBeside\(chatId, tab\.id, was\);\s*lastFile\.set\(chatId, tab\.id\);\s*\} else stayPut\(was\);/);
  // (Kea 0.137: and it loads in the background, no tab in the bar, unless the person asked to see it.)
  assert.match(ws, /openPaths\(\[path\], \{ background: show !== true \}\)/);
  assert.match(ws, /To only read a file, use read_project_file instead \(it opens nothing\)/);
});

test('the Drive picker answers only its own page, and redirects are checked too', () => {
  const p = read('electron/core/connect/drivePicker.cjs');
  assert.match(p, /u\.pathname\.startsWith\(new URL\(PAGE\)\.pathname\)/);
  assert.match(p, /'will-redirect'/);
});
