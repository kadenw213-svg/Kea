// Writing a planned project into its folder (2026-12-11): the social media template and the sidebar's "set up my
// business" both end here. Checked first (projectTemplates.ts planProblems: every skill specific, every pipeline able
// to run, every skill a step names written), then written: the folder's .kea-project.json (name and description),
// its notes, its skills (skills\<name>\SKILL.md) and its pipelines (pipelines\<name>.keaflow). Nothing is turned on:
// schedules stay off until the person (or a session they trust) turns them on. The outline it returns names every
// pipeline and step, and the Connections box lists what's missing.
import type { Flow } from '../../packs/pipelines/lib/types';
import { serializeFlow } from '../../packs/pipelines/lib/format';
import { describePlan, type HaveConns } from '../core/connect/connPlan';
import { specOf } from '../../packs/pipelines/lib/specs';
import { buildFlow, planProblems, type ProjectPlan } from './projectTemplates';
import { writeNotes, writeSkill, insideFolder, type ProjectEnv } from './projectTools';
import { findProblems } from './projectFind';

const join = (a: string, b: string) => `${a.replace(/[\\/]+$/, '')}${a.includes('/') && !a.includes('\\') ? '/' : '\\'}${b.replace(/^[\\/]+/, '')}`;

export interface BuiltProject {
  folder: string;
  pipelines: { name: string; path: string; flow: Flow; problems: string[] }[];
  skills: string[];
  notes: string[];
  /** The Connections box per pipeline, in words. */
  connections: string;
  outline: string;
}

/** The project in a few lines: each pipeline and its steps' titles, the skills, the notes. */
export function outlineOf(b: Pick<BuiltProject, 'pipelines' | 'skills' | 'notes'>, description = ''): string {
  return [
    description,
    ...b.pipelines.map((p) => `Pipeline “${p.name}”: ${p.flow.nodes.map((n) => `${n.title}${n.type === 'skill' ? ` [skill ${String(n.config.file || '').split(/[\\/]/).slice(-2, -1)[0]}]` : ` [${specOf(n.type)?.title || n.type}]`}`).join(' → ')}${p.problems.length ? ` (${p.problems.length} to fix)` : ''}`),
    b.skills.length ? `Skills: ${b.skills.join(', ')}` : '',
    b.notes.length ? `Notes: ${b.notes.length} seeded` : ''
  ]
    .filter(Boolean)
    .join('\n');
}

export async function buildProject(env: ProjectEnv, plan: ProjectPlan, have: HaveConns | null = null): Promise<BuiltProject> {
  const probs = planProblems(plan);
  if (probs.length) throw new Error(`Nothing was written: the plan has problems to fix first.\n- ${probs.join('\n- ')}`);
  const folder = env.folder;
  // The folder's project file: its name and what it's for (a Kea context folder, so the sidebar knows it too).
  const pf = join(folder, '.kea-project.json');
  let prev: Record<string, any> = {};
  try {
    prev = JSON.parse((await env.fs.read(pf)) || '{}') || {};
  } catch {}
  await env.fs.write(pf, `${JSON.stringify({ ...prev, name: plan.name, kind: prev.kind || 'work', description: plan.description, exclude: prev.exclude || [] }, null, 1)}\n`);
  const notes = await writeNotes({ ...env, name: plan.name }, plan.notes.map((n) => ({ text: n.text, category: n.cat, until: n.until, pin: n.pin })), 'project setup');
  const skills: string[] = [];
  for (const s of plan.skills) {
    await writeSkill(env, s.slug, s.text, 'project setup');
    skills.push(s.slug);
  }
  const pipelines: BuiltProject['pipelines'] = [];
  for (const pl of plan.pipelines) {
    const path = join(folder, pl.rel);
    if (!insideFolder(folder, path)) throw new Error(`The pipeline “${pl.name}” would be outside the project folder.`);
    const b = buildFlow(pl.name, pl.changes);
    // (What it's for, as a note on its canvas.)
    const flow: Flow = { ...b.flow, notes: [...(b.flow.notes || []), { id: 'about', text: pl.description, x: 40, y: -140, w: 320, h: 80, color: 'grey' }] };
    if ((await env.fs.read(path)) !== null) throw new Error(`There’s already a pipeline at ${path}. Pick another folder, or change it with pipeline_apply_changes.`);
    await env.fs.write(path, serializeFlow(flow));
    pipelines.push({ name: pl.name, path, flow, problems: [...b.problems, ...(await findProblems(env, flow)).filter((x) => x.startsWith('ERROR'))] });
  }
  const connections = pipelines.map((p) => `${p.name}:\n${describePlan(p.flow, have)}`).join('\n\n');
  const built = { folder, pipelines, skills, notes, connections, outline: '' };
  built.outline = outlineOf(built, plan.description);
  return built;
}
