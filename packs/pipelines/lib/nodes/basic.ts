// Pipelines: what the simple node types do (Kea 0.131): Manual start, Input, Checkpoint and Save. Declared in specs.ts.
import { api } from '../../../../src/core/packs/api/api';
import { editorRegistry, useTabs } from '../../../../src/core/packs/api/store';
import { safeFileName } from '../../../../src/core/packs/api/fileNames';
import { STREAMED_EXTS, extOf } from '../../../../src/core/packs/api/fileTypes';
import { registerRun, fileName, filesIn, joinPath, keepFile, checkFilesThere } from '../runtime';
import type { Item } from '../types';
import { resolveFolder } from '../places';

const fileItem = (p: string): Item => ({ json: { name: fileName(p), path: p }, files: [p] });

registerRun('manual', async (ctx) => [{ json: { trigger: ctx.trigger, startedAt: new Date().toISOString() } }], { dry: 'self' });

registerRun('input', async (ctx) => {
  const c = ctx.config;
  // A test run never stops to ask: what's set here, or sample text.
  if (ctx.dry && c.mode === 'text') return [{ json: {}, text: String(c.text || '').trim() || 'Sample text for a test run' }];
  if (ctx.dry && !(Array.isArray(c.paths) && c.paths.length)) return [{ json: { name: 'sample', testRun: true }, text: 'A test run has no file here: pin sample data on this step to test with a real one.' }];
  if (c.mode === 'text') {
    let text = String(c.text || '');
    if (!text.trim() || c.askEachRun) text = (await ctx.ask({ message: `Type the text for “${ctx.node.title}”.`, text: { label: ctx.node.title, value: text } })).text || '';
    if (!text.trim()) throw new Error('No text was given.');
    return [{ json: {}, text }];
  }
  let paths: string[] = Array.isArray(c.paths) ? c.paths.filter(Boolean) : [];
  // (Ad stress test 2026-12-09: "ask each run" with its files set stopped a test run here; a test uses the files set.)
  if (!paths.length || (c.askEachRun && !ctx.dry)) paths = (await ctx.ask({ message: `Choose the file${paths.length > 1 ? 's' : ''} for “${ctx.node.title}”.`, attach: true, needFiles: true, files: paths })).files;
  if (!paths.length) throw new Error('No file was chosen.');
  const missing: string[] = [];
  for (const p of paths) if (!(await api.fileExists(p).catch(() => false))) missing.push(fileName(p));
  if (missing.length && ctx.dry) return [{ json: { name: 'sample', testRun: true }, text: `A test run couldn’t find ${missing.join(', ')}: pin sample data on this step to test with a real file.` }];
  if (missing.length) throw new Error(`Kea can’t find ${missing.join(', ')}. It may have been moved or renamed.`);
  return paths.map(fileItem);
}, { dry: 'self' });

registerRun('checkpoint', async (ctx) => {
  const c = ctx.config;
  const a = await ctx.ask({ message: String(c.message || '').trim() || 'The pipeline is waiting for you. Press Done to carry on.', attach: c.attach !== false, needFiles: !!c.needFiles && c.attach !== false });
  return [...(c.passThrough ? ctx.items : []), ...a.files.map(fileItem), ...(a.text ? [{ json: {}, text: a.text }] : [])];
});

/** "2026-12-04 0930" for a run's own folder. */
const stamp = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;

registerRun('save', async (ctx) => {
  const c = ctx.config;
  // (A test run saves only into its scratch folder.)
  let folder = ctx.dry ? ctx.folder : String(c.folder || '').trim() || ctx.folder;
  // (Kea cloud or a shared work folder named by place: this PC's copy of it.)
  const place = ctx.dry ? null : await resolveFolder(folder);
  if (place) folder = place.path;
  if (!folder) throw new Error('There’s no folder to save into. Choose one in this step’s settings.');
  if (c.runFolder) folder = joinPath(folder, `${safeFileName(ctx.flow.name) || 'Pipeline'} ${stamp()}`);
  const out: Item[] = [];
  // Files still open with unsaved changes are saved first, so what's copied is what the person sees.
  const files: string[] = [];
  await checkFilesThere(filesIn(ctx.items).filter((p) => !useTabs.getState().tabs.some((t) => t.path && t.path.toLowerCase() === p.toLowerCase())));
  for (const p of filesIn(ctx.items)) {
    const tab = useTabs.getState().tabs.find((t) => t.path && t.path.toLowerCase() === p.toLowerCase());
    if (tab?.dirty && editorRegistry.get(tab.id)) files.push((await keepFile(tab.id, folder)) || p);
    else files.push(p);
  }
  ctx.note(`Saving ${files.length} file${files.length === 1 ? '' : 's'}…`);
  for (const p of files) {
    const target = joinPath(folder, fileName(p));
    if (c.replace && p.toLowerCase() !== target.toLowerCase() && !STREAMED_EXTS.includes(extOf(p))) {
      const f = await api.readFile(p);
      await api.context.copyIn(folder, []).catch(() => null); // (makes the folder)
      await api.writeFile(target, f.data);
      out.push({ json: { name: fileName(target), path: target, from: p }, files: [target] });
      continue;
    }
    const [name] = await api.context.copyIn(folder, [p]);
    if (!name) throw new Error(`Kea couldn’t copy ${fileName(p)}.`);
    const saved = joinPath(folder, name);
    out.push({ json: { name, path: saved, from: p }, files: [saved] });
  }
  if (c.saveText !== false) {
    const texts = ctx.items.filter((i) => !(i.files || []).length && (i.text || '').trim());
    for (let k = 0; k < texts.length; k++) {
      const base = safeFileName(String(c.textName || '').trim() || ctx.node.title) || 'Text';
      await api.context.copyIn(folder, []).catch(() => null);
      let name = `${base}${texts.length > 1 ? ` ${k + 1}` : ''}.md`;
      for (let i = 2; !c.replace && (await api.fileExists(joinPath(folder, name)).catch(() => false)); i++) name = `${base}${texts.length > 1 ? ` ${k + 1}` : ''} (${i}).md`;
      const target = joinPath(folder, name);
      await api.writeFile(target, new TextEncoder().encode(texts[k].text!));
      out.push({ json: { name, path: target }, files: [target], text: texts[k].text });
    }
  }
  // (Ad stress test 2026-12-09: a test run doesn't make the pictures, voice-overs or videos of the steps before, so a
  // right pipeline failed here and the AI builder's check sent it to "fix" it.)
  if (!out.length && ctx.dry) {
    ctx.step('Test run: nothing to save yet. The files of the steps before it are made only in a real run.');
    return ctx.items.length ? ctx.items : [{ json: { testRun: true } }];
  }
  if (!out.length) throw new Error('Nothing came in to save.');
  // A file copied into a shared work folder is sent up now (only an editor's save sends one up by itself).
  if (place?.kind === 'shared') for (const o of out) for (const f of o.files || []) await api.teamFolders.upload(f).catch(() => null);
  return out;
}, { dry: 'self' });
