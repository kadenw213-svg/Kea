// Project folders in the app (2026-12-11): the window's side of a project's tools (projectTools.ts), for
//   - a Claude Code session opened from Sessions → Projects: Kea's MCP server hands each call here ("proj_tools_*",
//     controlBridge.ts) with the folder its one-time token was opened for, never a folder the session names;
//   - the sidebar (Home's Ask, a document's sidebar): project_build ("set up my cleaning business…"), the social media
//     template, and project_tool on a project folder that already exists;
//   - the brief a project session starts with (projectBrief.ts).
// Files go through Kea's own file calls; runs through the pipeline runner; schedules through the trigger service; the
// post queue through electron/social (socialClient.ts).
import { api, type DirEntry } from './api';
import { spaceOfPath } from './spaces';
import { ask as dialog, type AssistantTool } from '../store';
import { setting } from '../core/settings';
import { parseNotes } from './notesCore';
import { runFile, runHistory, usePipelineRuns } from './pipelines/runner';
import { publish } from './pipelines/versions';
import { triggers } from './pipelines/triggerApi';
import { must, credentials } from '../core/connect/credentials';
import { isTrigger } from './pipelines/specs';
import { socialApi, queueCounts, type QueueCounts } from './socialClient';
import { projectToolDefs, listPipelines, runLine, notesPath, insideFolder, type ProjectEnv } from './projectTools';
import { buildBrief } from './projectBrief';
import { skillInfo, SKILLS_DIR, SKILL_FILE } from './projectSkills';
import { buildProject } from './projectBuild';
import { socialPlan, socialQuestions, type ProjectPlan, type SocialAnswers } from './projectTemplates';
import { PLATFORMS, type Platform } from './pipelines/stepSkills';
import type { Flow, Item } from './pipelines/types';
import type { Change } from './pipelines/aiTools';

const dec = (b: Uint8Array) => new TextDecoder().decode(b);
const join = (a: string, b: string) => `${a.replace(/[\\/]+$/, '')}\\${b.replace(/^[\\/]+/, '')}`;

/** Spending per project folder today (dollars), from the runs started through its tools on this PC. */
const spent = new Map<string, { day: string; dollars: number }>();
const today = () => new Date().toISOString().slice(0, 10);
export const spentToday = (folder: string) => {
  const s = spent.get(folder.toLowerCase());
  return s && s.day === today() ? s.dollars : 0;
};
const addSpend = (folder: string, d: number) => spent.set(folder.toLowerCase(), { day: today(), dollars: spentToday(folder) + (Number(d) || 0) });

/** The project tools' environment for one folder, in the app. */
export function envFor(folder: string, o: { name?: string; dailyLimit?: number } = {}): ProjectEnv {
  return {
    folder,
    name: o.name,
    fs: {
      list: async (dir) => (await api.listDir(dir, { hidden: true, allTypes: true })).map((e) => ({ name: e.name, path: e.path, dir: e.dir, mtime: e.mtime })),
      read: async (p) => {
        try {
          if (!(await api.fileExists(p))) return null;
          return dec((await api.readFile(p)).data);
        } catch {
          return null;
        }
      },
      write: async (p, text) => {
        if (!insideFolder(folder, p)) throw new Error('Outside the project folder.');
        await api.writeFile(p, new TextEncoder().encode(text));
      }
    },
    runs: (p) => runHistory(p),
    live: (p) => usePipelineRuns.getState().runs[`bg:${p.toLowerCase()}`]?.exec || null,
    async start(p, flow: Flow, inputs) {
      // (A start step that takes values (a form, a manual start) gets the inputs as its item.)
      const first = flow.nodes.find((n) => isTrigger(n.type) && ['manual', 'form', 'input', 'chat'].includes(n.type)) || flow.nodes.find((n) => isTrigger(n.type));
      const items: Item[] = inputs ? [{ json: inputs, ...(typeof inputs.text === 'string' ? { text: inputs.text } : {}) }] : [];
      const run = runFile(p, { trigger: 'ai', usePublished: false, quiet: true, ...(first && inputs ? { start: { node: first.id, items } } : {}) });
      run.then((ex) => addSpend(folder, Number((ex as any).usage?.cost ?? (ex as any).cost ?? 0))).catch(() => {});
      // (It has started when the runner holds it; a pipeline that can't start says why at once.)
      const early = await Promise.race([run.then(() => 'ended', (e) => `failed: ${String(e?.message || e)}`), new Promise<string>((r) => setTimeout(() => r('running'), 400))]);
      if (early.startsWith('failed')) return `It didn’t start: ${early.slice(8)}`;
      return early === 'ended' ? `“${flow.name}” ran. pipeline_run_status shows how it went.` : `Started “${flow.name}”. Follow it with pipeline_run_status.`;
    },
    schedule: {
      async status(p) {
        const s = await triggers.status(p);
        const next = Object.values(s.triggers || {}).map((t) => t.nextRun).filter(Boolean)[0] || null;
        return { active: !!s.active, next, error: Object.values(s.triggers || {}).map((t) => t.lastError).filter(Boolean)[0] || null };
      },
      async set(p, on) {
        if (on) {
          const flow = JSON.parse(dec((await api.readFile(p)).data));
          await publish(p, flow);
        }
        const s = await must(triggers.setActive(p, on));
        return on ? `On: its triggers run the version saved now${s.triggers ? ` (${Object.values(s.triggers).map((t) => `${t.type}${t.nextRun ? `, next ${t.nextRun}` : ''}`).join('; ')})` : ''}.` : 'Off: nothing starts it by itself now.';
      }
    },
    social: socialApi(),
    dailyLimit: o.dailyLimit ?? (Number(setting('projects.dailyLimit')) || 0),
    spentToday: () => spentToday(folder),
    confirm: async (title, body) =>
      (await dialog(title, body, [
        { id: 'no', label: 'Don’t run it' },
        { id: 'yes', label: 'Run it', primary: true }
      ])) === 'yes',
    connections: async () => {
      const r = await credentials.list().catch(() => null);
      return { connections: r && r.ok ? r.value.map((c) => ({ name: c.name, kind: c.kind, hosts: c.allowedHosts || [] })) : [], apis: [], mcp: [], services: [] };
    }
  };
}

// ---------- For a Claude Code session (electron/core/tools/server.cjs openProject → controlBridge.ts) ----------
const projectInfo = new Map<string, { name?: string; dailyLimit?: number }>();
export function setProjectInfo(folder: string, info: { name?: string; dailyLimit?: number }) {
  projectInfo.set(folder.toLowerCase(), info);
}
export async function listProjectTools(folder: string) {
  return projectToolDefs(envFor(folder, projectInfo.get(folder.toLowerCase()))).map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.input_schema,
    annotations: { readOnlyHint: /^(pipelines_list|pipeline_read|pipeline_validate|pipeline_explain|pipeline_estimate|pipeline_run_status|skills_list|skill_read|skill_versions|notes_read|social_queue_list|social_queue_status|social_stats|social_platforms|pipeline_list_node_types|pipeline_get_node_schema|pipeline_ai_choices)$/.test(t.name), destructiveHint: false, openWorldHint: false }
  }));
}
export async function callProjectTool(folder: string, name: string, input: any): Promise<{ ok: boolean; text: string }> {
  const t = projectToolDefs(envFor(folder, projectInfo.get(folder.toLowerCase()))).find((x) => x.name === name);
  if (!t) return { ok: false, text: `“${name}” isn’t one of this project’s tools.` };
  try {
    return { ok: true, text: String((await t.run(input || {})) ?? '') };
  } catch (e: any) {
    return { ok: false, text: String(e?.message || e).replace(/^Error: /, '') };
  }
}

/** The brief for a project session (projectBrief.ts), gathered from the folder. */
export async function gatherBrief(p: { name: string; folder: string; description?: string; trusted?: boolean }): Promise<string> {
  const env = envFor(p.folder, { name: p.name });
  let description = p.description || '';
  try {
    description = description || JSON.parse((await env.fs.read(join(p.folder, '.kea-project.json'))) || '{}').description || '';
  } catch {}
  const notes = parseNotes((await env.fs.read(notesPath(p.folder))) || '').facts.filter((f) => !f.doc);
  const list = await listPipelines(env).catch(() => []);
  const pipelines = await Promise.all(
    list.slice(0, 20).map(async (x) => {
      const runs = await env.runs(x.path).catch(() => []);
      const s = await env.schedule!.status(x.path).catch(() => null);
      return { name: x.name, trigger: s ? (s.active ? 'on' : 'off') : '', last: runLine(runs[0]) };
    })
  );
  const skillFiles = await env.fs.list(join(p.folder, SKILLS_DIR)).catch(() => []);
  const skills: { slug: string; description?: string }[] = [];
  for (const d of skillFiles.filter((e) => e.dir).slice(0, 12)) {
    const t = await env.fs.read(join(d.path, SKILL_FILE));
    if (t !== null) skills.push(skillInfo(d.name, d.path, t));
  }
  let queue: QueueCounts | null = null;
  let stats: string | null = null;
  const s = socialApi();
  if (s) {
    const q = await s.queueList({ folder: p.folder }).catch(() => null);
    if (q) queue = queueCounts(q);
    const st = await s.stats(p.folder).catch(() => null);
    if (st?.platforms) stats = Object.entries(st.platforms).map(([k, v]) => `${k}: ${v.followers ?? '?'} followers, ${v.views ?? 0} views, ${v.likes ?? 0} likes (${st.period || 'recent'})`).join('; ');
  }
  // (In a space: its latest session notes, so this session picks up where the last ones left off. Kea 0.184.)
  let log: { dir: string; notes: { id: string; title: string; day: string }[] } | null = null;
  const space = spaceOfPath(p.folder);
  if (space) {
    const dir = join(join(space.dir, '.kea'), 'log');
    const files = (await api.listDir(dir, { allTypes: true, hidden: true }).catch((): DirEntry[] => [])).filter((e) => !e.dir && /^[0-9a-f-]{36}\.md$/i.test(e.name));
    files.sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
    const notes: { id: string; title: string; day: string }[] = [];
    for (const f of files.slice(0, 5)) {
      const text = await api.readFile(f.path).then((r) => new TextDecoder().decode(r.data.slice(0, 400)), () => '');
      const title = String(text || '').split('\n')[0].replace(/^#\s*/, '').trim() || 'Session';
      notes.push({ id: f.name.slice(0, -3), title, day: f.mtime ? new Date(f.mtime).toISOString().slice(0, 10) : '' });
    }
    if (notes.length) log = { dir, notes };
  }
  return buildBrief({ name: p.name, folder: p.folder, description, notes, pipelines, skills, queue, stats, trusted: !!p.trusted, log });
}

// ---------- The sidebar: building a project or a whole business ----------
/** Words that mean the person is building something (the sidebar then uses the AI chosen for building). */
export { BUILD_INTENT } from './buildIntent';

async function defaultParent(): Promise<string> {
  const k = await api.knownFolders().catch(() => []);
  const docs = k.find((x) => /documents/i.test(x.id) || /documents/i.test(x.label));
  return join(docs?.path || 'C:\\Users\\Public\\Documents', 'Kea projects');
}
const folderName = (s: string) => String(s || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, 60);

/** After building: the project in Sessions → Projects (when that's on), with its model and description. */
async function registerProject(folder: string, name: string, description: string, model?: string) {
  const s = (api as any).sessions as undefined | ((op: string, a?: any) => Promise<any>);
  if (!s || setting('sessions.enabled') !== true) return '';
  try {
    await s('projectSave', { project: { folder, name, description, ...(model ? { model } : {}) } });
    return ' It’s in Sessions → Projects too, ready for Claude Code.';
  } catch (e: any) {
    return /already a project/i.test(String(e?.message)) ? '' : ` (Not added to Sessions → Projects: ${String(e?.message || e)})`;
  }
}

async function buildAndSay(folder: string, plan: ProjectPlan): Promise<string> {
  if (await api.fileExists(join(folder, '.kea-project.json'))) {
    const j = JSON.parse(dec((await api.readFile(join(folder, '.kea-project.json'))).data) || '{}');
    if (j.description) throw new Error(`${folder} is already a project (“${j.name}”). Use project_tool on it, or pick another folder.`);
  }
  const b = await buildProject(envFor(folder, { name: plan.name }), plan);
  const reg = await registerProject(folder, plan.name, plan.description, plan.model);
  const fix = b.pipelines.filter((p) => p.problems.length);
  return [
    `Built the project “${plan.name}” in ${folder}.${reg}`,
    b.outline,
    fix.length ? `To fix before they run:\n${fix.map((p) => `- ${p.name}: ${p.problems.join(' ')}`).join('\n')}` : 'Every pipeline can run. Their schedules are off until the person turns them on.',
    `Connections (tell the person what’s missing, in one short list):\n${b.connections}`
  ].join('\n\n');
}

export function businessTools(): AssistantTool[] {
  const platformIds = PLATFORMS.map((p) => p.id);
  return [
    {
      name: 'project_setup_social',
      description:
        'Set up a social media project: a folder with a description, notes (voice, audience, do and don’t), skills written for this account, and four pipelines (daily trend scout, content maker, post scheduler into the approval queue, weekly stats review), plus the Connections it needs. Call it with what the person said; it answers with the questions still missing, which you ask with ask_person one at a time (never guess the niche, platforms, voice or cadence).',
      input_schema: {
        type: 'object',
        properties: {
          niche: { type: 'string' },
          platforms: { type: 'array', items: { type: 'string', enum: platformIds } },
          voice: { type: 'string' },
          cadence: { type: 'string', description: 'e.g. "3 a week: Mon, Wed, Fri 18:00"' },
          competitors: { type: 'array', items: { type: 'string' }, description: 'Handles or links; [] for none' },
          audience: { type: 'string' },
          dos: { type: 'array', items: { type: 'string' } },
          donts: { type: 'array', items: { type: 'string' } },
          subreddits: { type: 'array', items: { type: 'string' } },
          terms: { type: 'array', items: { type: 'string' }, description: '2–5 search terms people type about the niche' },
          name: { type: 'string' },
          folder: { type: 'string', description: 'Where to make it (default: Documents\\Kea projects\\<name>)' }
        }
      },
      async run(i) {
        const a: Partial<SocialAnswers> = { ...i, platforms: (Array.isArray(i?.platforms) ? i.platforms : []).filter((p: string) => platformIds.includes(p as Platform)) };
        const q = socialQuestions(a);
        if (q.length) return `Not built yet. Ask the person (ask_person, one question at a time), then call again with everything:\n${q.map((x) => `- ${x.question}${x.choices ? ` Choices: ${x.choices.join(' / ')}` : ''}`).join('\n')}`;
        const name = folderName(a.name || `${a.niche} social`);
        const folder = i.folder ? String(i.folder) : join(await defaultParent(), name);
        return buildAndSay(folder, socialPlan({ ...(a as SocialAnswers), name }, folder));
      }
    },
    {
      name: 'project_build',
      description:
        'Build a whole project or business in one go, as a folder: its description, seeded notes, the skills its judgment steps run, and several linked pipelines, plus the Connections box for what’s missing. Use it for requests like “set up my cleaning business: bookings from my site, confirmations, invoices, reviews, social”. Before calling: ask_person for the details only the person knows (the business name, the site or form bookings come from, the services and prices, the email to send from, where reviews go); read step types with project_tool (pipeline_list_node_types, pipeline_get_node_schema). Rules: every step that needs judgment is a “Run a skill” step (type "skill", config.file "skills\\\\<skill name>\\\\SKILL.md") running one of `skills`, each a real SKILL.md written for this business (sources, steps, criteria, output fields, failures); stock steps only for plumbing (triggers, sending, saving, approvals). Anything that takes payment, sends to customers or posts must be approved: keep “Ask me before it sends” on, or put a Checkpoint in Approve mode ({ "mode": "approve" }) before it; Kea also sends each of those approvals to the person’s phone ("askPhone": true, set for you). Posts go through “Post to social media” (type social-post, one per platform), which only queues them for the person’s Approve. Pipelines reach each other through folders or Run a pipeline steps.',
      input_schema: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          folder: { type: 'string', description: 'Default: Documents\\Kea projects\\<name>' },
          description: { type: 'string', description: '2–4 sentences: what the business does and what the project runs' },
          notes: { type: 'array', items: { type: 'object', properties: { text: { type: 'string' }, category: { type: 'string', enum: ['people', 'decisions', 'design', 'preferences', 'facts'] }, pin: { type: 'boolean' } }, required: ['text'] } },
          skills: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, text: { type: 'string', description: 'The whole SKILL.md' } }, required: ['name', 'text'] } },
          pipelines: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, description: { type: 'string' }, changes: { type: 'array', items: { type: 'object' } } }, required: ['name', 'changes'] } },
          model: { type: 'string', description: 'The Claude model its Claude Code sessions use (default "opus")' }
        },
        required: ['name', 'description', 'skills', 'pipelines']
      },
      async run(i) {
        const name = folderName(i.name);
        if (!name) throw new Error('Give the project a name.');
        const folder = i.folder ? String(i.folder) : join(await defaultParent(), name);
        const plan: ProjectPlan = {
          name,
          description: String(i.description || '').slice(0, 800),
          notes: (Array.isArray(i.notes) ? i.notes : []).map((n: any) => ({ text: String(n.text || ''), cat: n.category, pin: n.pin === true })),
          skills: (Array.isArray(i.skills) ? i.skills : []).map((s: any) => ({ slug: String(s.name || ''), text: String(s.text || '') })),
          pipelines: (Array.isArray(i.pipelines) ? i.pipelines : []).map((p: any) => ({ name: folderName(p.name), rel: `pipelines\\${folderName(p.name)}.keaflow`, description: String(p.description || ''), changes: (Array.isArray(p.changes) ? p.changes : []) as Change[] })),
          model: String(i.model || 'opus')
        };
        return buildAndSay(folder, plan);
      }
    },
    {
      name: 'project_tool',
      description:
        'Use one of Kea’s project tools on a project folder (one with a .kea-project.json, e.g. one project_build made): pipelines_list, pipeline_read, pipeline_create, pipeline_edit, pipeline_validate, pipeline_connection_plan, pipeline_run, pipeline_run_status, pipeline_schedule, skills_list, skill_read, skill_write (revise a skill; the old version is kept), skill_versions, notes_read, notes_write, social_queue_add, social_queue_list, social_queue_status, social_stats, social_platforms, pipeline_list_node_types, pipeline_get_node_schema, pipeline_ai_choices. `input`: that tool’s settings. Everything stays inside the folder.',
      input_schema: { type: 'object', properties: { folder: { type: 'string' }, tool: { type: 'string' }, input: { type: 'object' } }, required: ['tool'] },
      async run({ folder, tool, input }) {
        // (The step-type reference needs no folder.)
        const f = String(folder || '').trim();
        if (!f && /^pipeline_(list_node_types|get_node_schema|ai_choices)$/.test(String(tool))) {
          const t = projectToolDefs(envFor('C:\\')).find((x) => x.name === tool)!;
          return t.run(input || {});
        }
        if (!f) throw new Error('Give the project folder.');
        if (!(await api.fileExists(join(f, '.kea-project.json')))) throw new Error(`${f} isn’t a project folder (it has no .kea-project.json).`);
        const r = await callProjectTool(f, String(tool), input || {});
        if (!r.ok) throw new Error(r.text);
        return r.text;
      }
    }
  ];
}
