// Pipelines: the Module step (Kea 0.131). One of an editor's own tools, run without the AI (runToolHeadless, exactly as
// use_tool runs it), on each file that comes in, or on a new, empty file when nothing comes in. A tool that starts a
// job (index_media, export_video) is waited for.
import { runToolHeadless } from '../../../../src/core/packs/api/editorTools';
import { jobStatus, type JobView } from '../../../../src/core/packs/api/jobs';
import { MODULE_CHOICES } from '../specs';
import { moduleTools, rememberTools } from '../moduleTools';
import { currentAction } from '../olderActions';
import { registerRun, fileName, filesIn, hooksOf, keepFile, kindOfPath, newQuietly, openQuietly, pathsIn } from '../runtime';
import type { Item } from '../types';

const label = (kind: string) => MODULE_CHOICES.find((m) => m.value === kind)?.label || kind;

registerRun('module', async (ctx) => {
  const c = ctx.config;
  const kind = String(c.module || '');
  const tool = String(c.tool || '');
  if (!kind || !tool) throw new Error('Choose a module and an action for this step.');
  const all = filesIn(ctx.items);
  const files = all.filter((p) => kindOfPath(p) === kind);
  if (all.length && !files.length) throw new Error(`This step works on ${label(kind).toLowerCase()} files, but what came in was: ${all.map(fileName).join(', ')}.`);
  const targets: (string | null)[] = files.length ? files : [null];
  const out: Item[] = [];
  for (const path of targets) {
    if (ctx.stopped()) throw new Error('Stopped.');
    ctx.note(path ? `Opening ${fileName(path)}…` : `Making a new ${label(kind).toLowerCase()}…`);
    let tabId: string;
    if (path) {
      const o = await openQuietly(path);
      tabId = o.tabId;
      if (o.opened) ctx.opened(tabId);
    } else {
      tabId = await newQuietly(kind, ctx.node.title, ctx.folder);
      ctx.opened(tabId);
    }
    const hooks = await hooksOf(tabId);
    const tools = moduleTools(hooks, tabId);
    rememberTools(kind, tools);
    const now = currentAction(tool, c.input, tools.map((t) => t.name));
    if (!tools.some((t) => t.name === now.tool)) throw new Error(`The ${label(kind)} module has no action “${tool}” any more. Pick another in this step’s settings.`);
    ctx.note(`${tool.replace(/_/g, ' ')}${path ? ` on ${fileName(path)}` : ''}…`);
    const r = await runToolHeadless(tabId, tools, { name: now.tool, input: now.input && typeof now.input === 'object' ? now.input : {} }, ctx.stopped);
    if (!r.ok) throw new Error(`${tool}${path ? ` on ${fileName(path)}` : ''}: ${r.text}`);
    ctx.step(`${tool}${path ? ` on ${fileName(path)}` : ''}: ${r.text.slice(0, 160)}`);
    let text = r.text;
    // A job (indexing, exporting): wait for it, showing its progress.
    const job = /\bjob ([\w-]{6,})/i.exec(r.text)?.[1];
    if (job) {
      let v: JobView | null = null;
      for (;;) {
        v = jobStatus(job) as JobView | null;
        if (!v || v.status !== 'running') break;
        if (ctx.stopped()) throw new Error('Stopped.');
        ctx.note(`${tool.replace(/_/g, ' ')}: ${Math.round(v.progress * 100)}%${v.note ? ` · ${v.note}` : ''}`);
        await new Promise((res) => setTimeout(res, 500));
      }
      if (v?.status === 'error') throw new Error(`${tool}: ${v.error || 'it failed'}`);
      if (v?.status === 'done') text = `${text}\n${typeof v.result === 'string' ? v.result : JSON.stringify(v.result ?? '').slice(0, 2000)}`;
    }
    const kept = c.save !== false ? await keepFile(tabId, ctx.folder) : path;
    const made = pathsIn(text).filter((p) => p !== kept);
    out.push({ json: { tool, result: r.text.slice(0, 2000) }, files: [...(kept ? [kept] : []), ...made], text });
  }
  return out;
});
