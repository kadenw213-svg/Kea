// A project pipeline's own checks (2026-12-11), on top of the builder's (problemsWithFixes): every "Run a skill" step's
// skill is in the folder and specific enough; nothing that sends, pays or posts has its approval turned off; and an AI
// box with a one-line job is flagged as generic, to be written as a skill instead (the owner's rule: no generic boxes).
// Same wording as the builder's problems, so the AI fixes them the same way.
import type { Flow } from '../../packs/pipelines/lib/types';
import { skillProblems } from './projectSkills';
import type { ProjectEnv } from './projectTools';

const isAbs = (p: string) => /^[a-zA-Z]:[\\/]|^[\\/]{2}|^\//.test(p);
const join = (a: string, b: string) => `${a.replace(/[\\/]+$/, '')}${a.includes('/') && !a.includes('\\') ? '/' : '\\'}${b.replace(/^[\\/]+/, '')}`;
const GENERIC_TYPES = new Set(['ai', 'ai-write', 'ai-guidelines']);
const jobOf = (c: Record<string, any>) => String(c.prompt || c.instructions || c.task || '');

export async function findProblems(env: Pick<ProjectEnv, 'folder' | 'fs'>, flow: Flow): Promise<string[]> {
  const out: string[] = [];
  for (const n of flow.nodes) {
    const c = n.config || {};
    if (n.type === 'skill') {
      const f = String(c.file || '').trim();
      if (!f) continue;
      const p = isAbs(f) ? f : join(env.folder, f);
      const text = await env.fs.read(p).catch(() => null);
      if (text === null) out.push(`ERROR (stops a run) on ${n.id}: “${n.title}” runs the skill ${f}, which isn’t in the project yet. Write it with skill_write first.`);
      else {
        const probs = skillProblems(text);
        if (probs.length) out.push(`warning on ${n.id}: “${n.title}”’s skill isn’t specific enough: ${probs.join(' ')}`);
      }
    }
    if (c.askFirst === false) out.push(`ERROR (stops a run) on ${n.id}: “${n.title}” sends without asking. Anything that sends, pays or posts keeps “Ask me before it sends” on in a project (remove "askFirst": false), or goes through a Checkpoint in Approve mode.`);
    if (GENERIC_TYPES.has(n.type)) {
      const job = jobOf(c).replace(/\{\{[\s\S]*?\}\}/g, '').trim();
      if (job.length < 160) out.push(`warning on ${n.id}: “${n.title}” is a generic box (“${job.slice(0, 60)}”). Write a skill for this request with skill_write (sources, criteria, steps, output, failures) and make it a “Run a skill” step.`);
    }
  }
  return out;
}
