// What the project-folder steps do (declared in ../projectSpecs.ts): "Run a skill" reads its SKILL.md fresh and runs it
// as the AI step does; "Add to the post queue" and "Post stats" go through the social service (socialClient.ts; posts
// only wait for approval there); "Update the folder's notes" merges notes into the folder's .kea-memory.md (notesCore).
import { registerRun, runOf } from '../engine';
import { defaultConfig } from '../specs';
import { nextSlots, notesIn } from '../projectSpecs';
import { skillPrompt } from '../../projectSkills';
import { socialApi, NOT_YET } from '../../socialClient';
import { api } from '../../api';
import { useTabs } from '../../../store';
import { findProject } from '../../projects';
import { readNotes, saveNotes } from '../../projectMemory';
import { mergeFact, privateReason } from '../../notesCore';
import type { Item } from '../types';
import '../projectSpecs';

const isAbs = (p: string) => /^[a-zA-Z]:[\\/]|^[\\/]{2}|^\//.test(p);
const dirOf = (p: string) => p.replace(/[\\/][^\\/]*$/, '');
const join = (d: string, rel: string) => `${d.replace(/[\\/]+$/, '')}${d.includes('/') && !d.includes('\\') ? '/' : '\\'}${rel.replace(/^[\\/]+/, '')}`;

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
    const file = isAbs(raw) ? raw : join(folder, raw);
    let text = '';
    try {
      text = new TextDecoder().decode((await api.readFile(file)).data);
    } catch {
      throw new Error(`Kea couldn’t read the skill ${raw}. Is it still in the project folder?`);
    }
    const ai = runOf('ai');
    if (!ai) throw new Error('The AI step isn’t available in this Kea.');
    ctx.note(`Following the skill ${raw.split(/[\\/]/).slice(-2, -1)[0] || raw}…`);
    return ai.fn({ ...ctx, config: { ...defaultConfig('ai'), ...ctx.config, prompt: skillPrompt(text, String(ctx.config.task || '{{ $text }}')) } });
  },
  { paid: true }
);

registerRun(
  'social-queue-add',
  async (ctx) => {
    const platforms = String(ctx.config.platforms || '')
      .split(/[,\s]+/)
      .map((x) => x.trim().toLowerCase())
      .filter(Boolean);
    const folder = await projectFolder(ctx);
    const slots = nextSlots(String(ctx.config.slots || ''), ctx.items.length * Math.max(1, platforms.length) + 1);
    if (ctx.dry) {
      ctx.step(`Test run: would queue ${ctx.items.length} post${ctx.items.length === 1 ? '' : 's'} for ${platforms.join(', ')}, first at ${slots[0]?.toLocaleString() || 'the next slot'}. Nothing is posted until you approve it.`);
      return ctx.items;
    }
    const s = socialApi();
    if (!s) throw new Error(NOT_YET);
    // (Times already taken in the queue are skipped, so two runs don't post at once.)
    const taken = new Set((await s.queueList({ folder }).catch(() => [])).map((p) => p.at && new Date(p.at).getTime()).filter(Boolean));
    const free = slots.filter((d) => !taken.has(d.getTime()));
    const out: Item[] = [];
    let i = 0;
    for (const it of ctx.items) {
      const caption = String(ctx.config.caption || it.text || '').trim();
      if (!caption) throw new Error('A post has no caption. Check the step before it gives one ({{ $json.caption }}).');
      for (const platform of platforms) {
        const at = free[i++]?.toISOString();
        const q = await s.queueAdd({ folder, platform, caption, media: it.files || [], at, title: ctx.flow.name, source: ctx.execId });
        out.push({ json: { ...(it.json || {}), queued: q.id, platform, at: q.at || at, status: q.status }, files: it.files });
      }
    }
    ctx.step(`${out.length} post${out.length === 1 ? '' : 's'} waiting for your approval in the post queue.`);
    return out;
  },
  { dry: 'self' }
);

registerRun(
  'social-stats',
  async (ctx) => {
    const folder = await projectFolder(ctx);
    if (ctx.dry) return [{ json: { test: true, period: `last ${ctx.config.days || 7} days`, posts: [] } }];
    const s = socialApi();
    if (!s) throw new Error(NOT_YET);
    const st = await s.stats(folder);
    const since = Date.now() - Math.max(1, Number(ctx.config.days) || 7) * 86400000;
    const posts = (st.posts || []).filter((p) => !p.at || new Date(p.at).getTime() >= since);
    return [{ json: { period: st.period || `last ${ctx.config.days || 7} days`, platforms: st.platforms || {}, posts }, text: JSON.stringify({ platforms: st.platforms || {}, posts }).slice(0, 30000) }];
  },
  { dry: 'self' }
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
