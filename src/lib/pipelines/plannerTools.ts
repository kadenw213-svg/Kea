// The pipeline builder's own tools (Kea 0.167): the pipeline's hidden memory (memory.ts) and research runs with their
// reports (electron/pipelines/research.cjs). Research is offered only on the person's own Claude subscription.
import type { AssistantTool } from '../../store';
import { biz } from './places';
import { SECTIONS, applyLines, type Memory } from './memory';

export interface PlannerAccess {
  /** The pipeline's file ('' while it's unsaved). */
  path(): string;
  name(): string;
  memory(): Memory;
  setMemory(m: Memory): Promise<void>;
  /** Research runs are on: Kea runs on the person's own Claude subscription. */
  canResearch(): boolean;
}

export interface ResearchRun {
  slug: string;
  topic: string;
  status: 'running' | 'done' | 'failed' | 'stopped';
  startedAt: string;
  endedAt: string;
  error: string;
  digest: string;
  report: string;
  /** It came in with an imported pipeline file (someone else's): never put into the memory. */
  imported?: boolean;
}

/**
 * The memory lines for a finished report (pure, tested): one per finding in its digest (its bullets, at most 8), each
 * marked [research:<slug>] so steps and the sidebar can go back to the whole report.
 */
export function researchLines(r: Pick<ResearchRun, 'slug' | 'topic' | 'digest' | 'endedAt'>): string[] {
  const mark = `[research:${r.slug}]`;
  const found = String(r.digest || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^([-*•]|\d+[.)])\s+/.test(l))
    .map((l) => l.replace(/^([-*•]|\d+[.)])\s+/, '').replace(/\*\*/g, '').trim())
    .filter(Boolean)
    .slice(0, 8);
  const head = `+ Research: ${mark} “${String(r.topic).slice(0, 120)}”, finished ${String(r.endedAt || '').slice(0, 10)}${found.length ? '' : ' (read its digest with research_read)'}`;
  return [head, ...found.map((f) => `+ Research: ${mark} ${f.slice(0, 360)}`)];
}

export const researchList = (path: string) => (path ? biz<ResearchRun[]>('research.list', { path }).catch(() => [] as ResearchRun[]) : Promise.resolve([] as ResearchRun[]));

/** [[research:<slug>]] (its digest) and [[research:<slug>#<section>]] in a step's instructions, filled in from the reports. */
export async function expandResearch(text: string, path: string): Promise<string> {
  const refs = [...String(text || '').matchAll(/\[\[research:([a-z0-9-]+)(?:#([^\]]{1,80}))?\]\]/gi)];
  if (!refs.length || !path) return text;
  let out = text;
  for (const m of refs) {
    const got = await biz<string>('research.read', { path, slug: m[1], section: m[2] || '' }).catch((e) => `(Research report “${m[1]}” isn’t available: ${String(e?.message || e)})`);
    // (A function, so $& or $$ in a report stays as written.)
    out = out.replace(m[0], () => `\n[From the research report “${m[1]}”${m[2] ? `, section ${m[2]}` : ''}]\n${got}\n`);
  }
  return out;
}

export function plannerTools(acc: PlannerAccess): AssistantTool[] {
  const tools: AssistantTool[] = [
    {
      name: 'pipeline_memory',
      description: 'This pipeline\'s memory as it is now (goal, plan, decisions, rejected ideas, open questions, services, research, about the person), with each entry\'s id. You see it with every message already; call this when the person asks what you remember, then tell them in plain words (no ids).',
      input_schema: { type: 'object', properties: {} },
      run() {
        const m = acc.memory();
        if (!m.entries.length) return 'Nothing yet.';
        return SECTIONS.map((s) => {
          const list = m.entries.filter((e) => e.section === s);
          return list.length ? `${s}:\n${list.map((e) => `- [${e.id}] ${e.text}`).join('\n')}` : '';
        })
          .filter(Boolean)
          .join('\n');
      }
    },
    {
      name: 'pipeline_memory_edit',
      description: 'Change this pipeline\'s memory when the person asks ("forget that", "that\'s wrong, it\'s …"): lines like "- d3" (remove), "= d3: new text" (replace), "+ Decisions: text" (add). Answer the person with what changed.',
      input_schema: { type: 'object', properties: { lines: { type: 'string' } }, required: ['lines'] },
      async run({ lines }) {
        const r = applyLines(acc.memory(), String(lines || ''));
        await acc.setMemory(r.memory);
        return `Memory: ${r.added} added, ${r.changed} changed, ${r.removed} removed.`;
      }
    },
    {
      name: 'research_status',
      description: 'Whether research runs are available here, and this pipeline\'s research reports: each one\'s slug, topic, status (running, done, failed, stopped) and, when done, its digest.',
      input_schema: { type: 'object', properties: {} },
      async run() {
        if (!acc.canResearch()) return 'Research runs are off: they need Kea on the person\'s own Claude subscription (Settings → AI → Which AI: your Claude plan). Say so plainly if they ask for research; you can still look things up with your own web search when you have it.';
        if (!acc.path()) return 'Research runs are available, but the pipeline must be saved first (reports are kept beside it). Ask the person to save it (Ctrl+S).';
        const list = await researchList(acc.path());
        if (!list.length) return 'Research runs are available. No reports yet.';
        return list.map((r) => `- ${r.slug}: “${r.topic}”, ${r.status}${r.error ? ` (${r.error})` : ''}${r.status === 'done' && r.digest ? `\n  Digest: ${r.digest.replace(/\n+/g, ' ').slice(0, 800)}` : ''}`).join('\n');
      }
    }
  ];
  if (!acc.canResearch()) return tools;
  return [
    ...tools,
    {
      name: 'research_start',
      description:
        'Start a deep research run in the background on the person\'s own Claude subscription: parallel research agents on the web, then a cited report and a short digest kept beside this pipeline. It uses a large share of their plan\'s limits. Only after you questioned the person about exactly what to find out and why, proposed the run in one line (topic, angles, that it uses a large share of their plan\'s limits), and they said go in their last message: then confirmed: true. `brief`: what they want to learn and for what decision, with everything relevant they told you. Runs take about 10 to 40 minutes; check with research_status.',
      input_schema: {
        type: 'object',
        properties: { topic: { type: 'string' }, angles: { type: 'array', items: { type: 'string' } }, brief: { type: 'string' }, confirmed: { type: 'boolean' } },
        required: ['topic', 'brief', 'confirmed']
      },
      async run({ topic, angles, brief, confirmed }) {
        if (confirmed !== true) return 'Not started. Propose the run to the person in one line first and start it only once they say go.';
        if (!acc.path()) return 'Not started: the pipeline must be saved first (reports are kept beside it). Ask the person to save it (Ctrl+S).';
        const r = await biz<{ slug: string }>('research.start', { path: acc.path(), topic, angles: Array.isArray(angles) ? angles.slice(0, 10) : [], brief, pipeline: acc.name() });
        return `Started research “${r.slug}”. It runs in the background (about 10 to 40 minutes); Kea tells the person when it's done and adds it to the memory. Tell the person it's running and carry on planning meanwhile.`;
      }
    },
    {
      name: 'research_read',
      description: 'Read a finished research report: its digest (no section), or one section by a word from its heading ("hooks", "pricing", "what this means for the pipeline"). Read only what the current question needs.',
      input_schema: { type: 'object', properties: { slug: { type: 'string' }, section: { type: 'string' } }, required: ['slug'] },
      async run({ slug, section }) {
        if (!acc.path()) return 'The pipeline isn\'t saved, so it has no reports.';
        return biz<string>('research.read', { path: acc.path(), slug, section: section || '' });
      }
    },
    {
      name: 'research_stop',
      description: 'Stop a research run that is still going (only when the person asks).',
      input_schema: { type: 'object', properties: { slug: { type: 'string' } }, required: ['slug'] },
      async run({ slug }) {
        const ok = await biz<boolean>('research.stop', { path: acc.path(), slug });
        return ok ? 'Stopped.' : 'It isn\'t running.';
      }
    }
  ];
}
