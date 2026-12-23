// Pipelines, "Open in Kea" at run time (Kea 0.143; declared in ../creatorSpecs.ts): the files that come in open in
// front, in their editors (a tab a step already opened in the background is shown), then the run waits for Done while
// the person looks them over. With "export", a video project is saved and exported as an MP4 next to it, with the video
// editor's own export, the way Assemble video does it. Also the hook that brings a waiting run's pipeline to the front
// for the teleprompter (nodes/task.ts setFocusRun).
import { useTabs } from '../../../../src/core/packs/api/store';
import { runToolHeadless } from '../../../../src/core/packs/api/editorTools';
import { jobStatus, type JobView } from '../../../../src/core/packs/api/jobs';
import { moduleTools } from '../moduleTools';
import { registerRun, fileName, filesIn, hooksOf, keepFile, type RunCtx } from '../runtime';
import { filesToOpen } from '../creatorSpecs';
import { setFocusRun } from './task';
import { triggers } from '../triggerApi';
import type { Item } from '../types';

const tabOf = (p: string) => useTabs.getState().tabs.find((t) => !!t.path && t.path.toLowerCase() === p.toLowerCase());

/** Show a file in front: its tab if it's open (a background tab is revealed), else open it. Returns its tab id. */
async function showFile(p: string): Promise<string | null> {
  const have = tabOf(p);
  if (have) {
    useTabs.getState().reveal(have.id, true);
    return have.id;
  }
  const { openPaths } = await import('../../../../src/core/packs/api/open');
  await openPaths([p]);
  return tabOf(p)?.id || null;
}

async function exportVideo(ctx: RunCtx, project: string): Promise<string> {
  const id = tabOf(project)?.id || (await showFile(project));
  if (!id) throw new Error(`Kea couldn’t open ${fileName(project)} to export it.`);
  const saved = (await keepFile(id, ctx.folder)) || project;
  const hooks = await hooksOf(id);
  const tools = moduleTools(hooks, id);
  const target = saved.replace(/\.keavideo$/i, '.mp4');
  ctx.note(`Exporting ${fileName(target)}…`);
  const r = await runToolHeadless(id, tools, { name: 'export_video', input: { path: target, format: 'mp4', quality: ctx.config.quality || 'high' } }, ctx.stopped);
  if (!r.ok) throw new Error(`Export: ${r.text}`);
  const job = /\bjob ([\w-]{6,})/i.exec(r.text)?.[1];
  if (job)
    for (;;) {
      const v = jobStatus(job) as JobView | null;
      if (!v || v.status !== 'running') {
        if (v?.status === 'error') throw new Error(`Export: ${v.error || 'it failed'}`);
        break;
      }
      if (ctx.stopped()) throw new Error('Stopped.');
      ctx.note(`Exporting: ${Math.round(v.progress * 100)}%`);
      await new Promise((res) => setTimeout(res, 400));
    }
  ctx.step(`Exported ${fileName(target)}.`);
  return target;
}

registerRun(
  'open-in-kea',
  async (ctx) => {
    const c = ctx.config;
    const files = filesToOpen(filesIn(ctx.items), String(c.which || 'all'));
    if (!files.length) {
      // (Audit 2026-12-09: a test run of "Product → research → script → record → edit" failed here, because the AI
      // steps before it make no files in a test run.)
      if (ctx.dry) {
        ctx.step('Test run: no files came in to open (the steps before it make none in a test run), so it was passed by.');
        return ctx.items;
      }
      throw new Error('No files came in to open. Link the step that makes them (an AI edit, Save, Assemble video).');
    }
    if (ctx.dry) {
      ctx.step(`Test run: would open ${files.map(fileName).join(', ')}${c.wait !== false ? ' and wait for you' : ''}${c.export ? ', then export the video' : ''}.`);
      return ctx.items;
    }
    for (const f of files) {
      ctx.note(`Opening ${fileName(f)}…`);
      await showFile(f);
    }
    ctx.step(`Opened ${files.map(fileName).join(', ')}.`);
    if (c.wait !== false) {
      const a = await ctx.ask({ message: String(c.message || '').trim() || 'Look it over, save, then press Done.', attach: false });
      if (a.text) ctx.step(a.text);
    }
    if (!c.export) return ctx.items;
    const projects = files.filter((f) => /\.keavideo$/i.test(f));
    if (!projects.length) {
      ctx.step('Nothing to export: no video project came in.');
      return ctx.items;
    }
    const out: Item[] = [];
    for (const p of projects) {
      const mp4 = await exportVideo(ctx, p);
      out.push({ json: { project: p, video: mp4, name: fileName(mp4), path: mp4 }, files: [mp4] });
    }
    return out;
  },
  { dry: 'self' }
);

// The teleprompter's run comes to the front: its pipeline tab if it's open here, else a notification that opens it.
setFocusRun((tabId, why) => {
  const t = useTabs.getState().tabs.find((x) => x.id === tabId);
  if (t) {
    useTabs.getState().reveal(tabId, true);
    return;
  }
  const path = tabId.startsWith('bg:') ? tabId.slice(3) : '';
  triggers.notify({ title: why, body: 'Your script is ready in the teleprompter. Open the pipeline to record.', ...(path ? { path } : {}) }).catch(() => {});
});
