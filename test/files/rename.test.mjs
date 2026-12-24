// Rename anything (Kea 0.194, owner 2026-12-22): a tab's right-click menu, Kea's ⋯ menu and Files all rename the file;
// the extension stays; a pipeline's runs, versions, memory and research move with it; open tabs follow.
//   node --test test/files/rename.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { bundleWith, src } from '../stubBundle.mjs';

const read = (p) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

test('the new name keeps the extension; bad names get a plain message', async () => {
  const R = await bundleWith(`export { newFileName } from '${src('src/lib/renameFile.ts')}';`, {
    'src/lib/api': 'export const api = {};',
    'src/store': 'export const prompt = async () => null; export const toast = () => {}; export const useTabs = { getState: () => ({ tabs: [] }) };'
  });
  assert.equal(R.newFileName('Essay.docx', 'Final essay'), 'Final essay.docx');
  assert.equal(R.newFileName('Essay.docx', 'Essay v1.2'), 'Essay v1.2.docx', 'a dot in the name is not an extension');
  assert.equal(R.newFileName('Essay.docx', 'Final.docx'), 'Final.docx');
  assert.equal(R.newFileName('notes', 'todo'), 'todo');
  assert.equal(R.newFileName('a.md', 'trailing. '), 'trailing.md');
  assert.throws(() => R.newFileName('a.md', '  '), /Type a name/);
  assert.throws(() => R.newFileName('a.md', 'a/b'), /can’t have any of/);
});

test('Rename is in the open file’s ⋯ menu, the editors’ File menus and every file’s menu in Files', () => {
  assert.match(read('src/core/shell/Shell.tsx'), /void renameTab\(tab\.id\)\)\} data-testid="menu-rename"/);
  const f = read('src/components/home/FilesPage.tsx');
  assert.match(f, /cloudFile\(it\) \? renameCloud\(it\) : void renamePath\(it\.path\)/);
  for (const m of ['src/editors/doc/DocEditor.tsx', 'src/editors/sheet/SheetMenus.tsx', 'src/editors/photo/menus.tsx']) assert.match(read(m), /label="Rename…" onClick=\{\(\) => void renameTab\(useTabs\.getState\(\)\.activeId\)\}/, m);
  // (A pipeline is renamed as a whole, its folder, by the Pipelines pack: packs/pipelines/test/folder.test.mjs.)
  assert.match(read('src/lib/renameFile.ts'), /if \(PIPELINE\.test\(path\)\) return renamePipeline\(path\);/);
  assert.match(read('src/lib/renameFile.ts'), /api\.pipelinesPack\?\.op\('rename', \{ dir, name: typed\.trim\(\) \}\)/);
});
