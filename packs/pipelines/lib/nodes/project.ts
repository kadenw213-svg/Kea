// What the project-folder steps do (declared in ../projectSpecs.ts): "Run a skill" reads its SKILL.md fresh and runs it
// as the AI step does; "Update the folder's notes" merges notes into the folder's .kea-memory.md (notesCore).
import { registerRun, runOf } from '../engine';
import { defaultConfig } from '../specs';
import { notesIn } from '../projectSpecs';
import { skillPrompt } from '../../../../src/core/packs/api/projectSkills';
import { api } from '../../../../src/core/packs/api/api';
import { useTabs } from '../../../../src/core/packs/api/store';
import { findProject } from '../../../../src/core/packs/api/projects';
import { readNotes, saveNotes } from '../../../../src/core/packs/api/projectMemory';
import { mergeFact, privateReason } from '../../../../src/core/packs/api/notesCore';
import type { Item } from '../types';
import '../projectSpecs';
import { guardedField } from '../untrusted';

const isAbs = (p: string) => /^[a-zA-Z]:[\\/]|^[\\/]{2}|^\//.test(p);
const dirOf = (p: string) => p.replace(/[\\/][^\\/]*$/, '');
const join = (d: string, rel: string) => `${d.replace(/[\\/]+$/, '')}${d.includes('/') && !d.includes('\\') ? '/' : '\\'}${rel.replace(/^[\\/]+/, '')}`;

/** ".keaskills\\<slug>\\SKILL.md" → that file beside the pipeline (<name>.keaskills\\<slug>\\SKILL.md); '' for any other reference. */
export function ownSkillPath(ref: string, pipelineFile: string): string {
  const r = String(ref || '').trim();
  if (!/^\.keaskills[\\/]/i.test(r) || !pipelineFile) return '';
  return `${String(pipelineFile).replace(/\.keaflow$/i, '')}${r.replace(/\//g, '\\')}`;
}

/** The pipeline file a run belongs to ("bg:<path>" runs, or the tab's file). */
function pipelinePath(tabId: string): string {
  if (tabId.startsWith('bg:')) return tabId.slice(3);
  return useTabs.getState().tabs.find((t) => t.id === tabId)?.path || '';
}
/** The project folder: the step's own setting, else the context folder the pipeline is in, else its folder. */
async function projectFolder(ctx: { config: Record<string, any>; tabId: string; folder: string }): Promise<string> {
  const set = String(ctx.config.folder || '').trim();
  if (set) return set;
  const file = pipelinePath(ctx.tabId);
  if (file) {
    const p = await findProject(dirOf(file)).catch(() => null);
    return p ? p.dir : dirOf(file);
  }
  return ctx.folder;
}

registerRun(
  'skill',
  async (ctx) => {
    const raw = String(ctx.config.file || '').trim();
    if (!raw) throw new Error('Choose the skill file (a SKILL.md in the project’s skills folder).');
    const folder = await projectFolder({ ...ctx, config: {} });
    // (A skill Kea wrote for this pipeline, pipeline_step_skill kind "custom": kept beside the pipeline in
    // <name>.keaskills, so the reference has no name in it and survives a rename or a move.)
    const own = ownSkillPath(raw, ctx.file || pipelinePath(ctx.tabId));
    const file = own || (isAbs(raw) ? raw : join(folder, raw));
    let text = '';
    try {
      text = new TextDecoder().decode((await api.readFile(file)).data);
    } catch {
      throw new Error(`Kea couldn’t read the skill ${raw}. Is it still in the project folder?`);
    }
    // (A skill names the research it builds on as [[research:<slug>]]: filled in from the pipeline's reports.)
    if (ctx.research && /\[\[research:/i.test(text)) text = await ctx.research(text);
    const ai = runOf('ai');
    if (!ai) throw new Error('The AI step isn’t available in this Kea.');
    ctx.note(`Following the skill ${raw.split(/[\\/]/).slice(-2, -1)[0] || raw}…`);
    // (Prompt audit 2026-12-14 H4: {{ }} values in "What to do this run" are outside text: inside <untrusted>. With
    // nothing typed, the AI step already gives what came in, marked as data, so nothing is added.)
    const task = String(ctx.config.task || '').trim() ? await guardedField(ctx, 'task', '') : '';
    return ai.fn({ ...ctx, config: { ...defaultConfig('ai'), ...ctx.config, prompt: skillPrompt(text, task) } });
  },
  { paid: true }
);

registerRun(
  'notes-update',
  async (ctx) => {
    const folder = await projectFolder(ctx);
    const max = Math.max(1, Math.min(30, Number(ctx.config.max) || 8));
    const incoming = ctx.items.flatMap((it) => notesIn(it, String(ctx.config.field || 'notes'))).slice(0, max);
    if (!incoming.length) {
      ctx.step('No notes came in.');
      return ctx.items;
    }
    if (ctx.dry) {
      ctx.step(`Test run: would note ${incoming.length}: ${incoming.map((n) => `“${n.text.slice(0, 60)}”`).join('; ')}`);
      return ctx.items;
    }
    const nf = await readNotes(folder);
    let facts = nf.facts;
    const said: string[] = [];
    for (const n of incoming) {
      if (privateReason(n.text)) continue;
      const r = mergeFact(facts, { text: n.text, cat: n.category, until: n.until, replaces: n.replaces, src: `pipeline ${ctx.flow.name}` });
      facts = r.facts;
      if (r.how !== 'same') said.push(`${r.how === 'replaced' ? 'Replaced' : r.how === 'updated' ? 'Updated' : 'Noted'}: ${r.fact.text}`);
    }
    await saveNotes({ dir: folder, name: folder.split(/[\\/]/).pop() || 'Project' }, { ...nf, facts });
    ctx.step(said.length ? said.join('\n') : 'Nothing new to note.');
    return ctx.items;
  },
  { dry: 'self' }
);
