// Kea's tools for one project folder (2026-12-11): what a Claude Code session opened from Sessions → Projects gets
// (over Kea's MCP server, "kea_project": electron/core/tools/server.cjs openProject), and what the sidebar uses on a project
// it builds or works on. Everything is scoped to the one folder: a pipeline, skill, note or file outside it is refused.
//   - the folder's pipelines: list, read, create, edit (through the builder's own changes and checks: aiTools.ts
//     applyChanges and problemsWithFixes, the 0.161 step skills and connection plan), run with inputs, a run's status,
//     results and errors, schedules on and off;
//   - the folder's skills (projectSkills.ts): list, read, write and revise (the earlier version is kept);
//   - the folder's notes (notesCore.ts: categories, a newer note replacing an older one, expiry);
//   - the post queue and stats (socialClient.ts): add, list and status. Never approve: only the person approves.
// Pure apart from what `env` hands in (the files, runs, triggers, the social service), so the tests drive it with a
// scratch folder.
import type { AssistantTool } from '../store';
import type { Execution, Flow } from './pipelines/types';
import { parseFlow, serializeFlow, upgradeFlow } from './pipelines/format';
import { applyChanges, describeFlow, pipelineTools, problemsWithFixes, runReport, type BrainChoice, type Change, type ConnectionsInfo, type FlowAccess } from './pipelines/aiTools';
import { estimateRun } from './pipelines/estimate';
import { findProblems } from './projectFind';
import { withPhoneApprovals } from './projectTemplates';
import { skillDir, skillInfo, skillPath, skillProblems, skillSlug, SKILLS_DIR, SKILL_FILE, versionName, versionsDir } from './projectSkills';
import * as N from './notesCore';
import { cleanPost, NOT_YET, type SocialApi } from './socialClient';

export interface FolderFs {
  list(dir: string): Promise<{ name: string; path: string; dir: boolean; mtime?: number }[]>;
  read(path: string): Promise<string | null>;
  write(path: string, text: string): Promise<void>;
}
export interface ProjectEnv {
  folder: string;
  /** The project's name (for its notes file's heading). */
  name?: string;
  fs: FolderFs;
  /** A pipeline's kept runs, newest first. */
  runs(path: string): Promise<Execution[]>;
  /** The run going now, if any. */
  live?(path: string): Execution | null;
  /** Start a real run (not waiting for it to end); returns what to tell the AI. */
  start(path: string, flow: Flow, inputs: Record<string, any> | null): Promise<string>;
  schedule?: { status(path: string): Promise<{ active: boolean; next?: string | null; error?: string | null }>; set(path: string, on: boolean): Promise<string> };
  social?: SocialApi | null;
  brains?(): BrainChoice[];
  connections?(): Promise<ConnectionsInfo> | ConnectionsInfo;
  /** The folder's daily spending limit (dollars, 0: none) and what was spent today. */
  dailyLimit?: number;
  spentToday?(): number;
  /** Ask the person in Kea (a run over the folder's daily limit). */
  confirm?(title: string, body: string): Promise<boolean>;
}

const MAX_DEPTH = 4;
const SKIP_DIRS = /^(\.git|\.kea|node_modules|\.claude|versions)$/i;
const sepOf = (p: string) => (p.includes('\\') ? '\\' : '/');
const trimEnd = (p: string) => p.replace(/[\\/]+$/, '');
const join = (a: string, b: string) => `${trimEnd(a)}${sepOf(a)}${b.replace(/^[\\/]+/, '')}`;
const isAbs = (p: string) => /^[a-zA-Z]:[\\/]|^[\\/]{2}|^\//.test(p);
/** A path without "." and ".." parts (Windows or POSIX separators), lower case for comparing. */
function normal(p: string): string {
  const s = String(p).replace(/\//g, '\\');
  const head = /^[a-zA-Z]:\\|^\\\\[^\\]+\\[^\\]+\\|^\\/.exec(s)?.[0] || '';
  const out: string[] = [];
  for (const part of s.slice(head.length).split('\\')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!out.length) return '\u0000outside';
      out.pop();
    } else out.push(part);
  }
  return (head + out.join('\\')).toLowerCase();
}
/** Whether `p` is the folder or inside it (after resolving "..", any case, either slash). */
export function insideFolder(folder: string, p: string): boolean {
  const f = normal(trimEnd(folder));
  const x = normal(isAbs(p) ? p : join(folder, p));
  return x === f || x.startsWith(`${f}\\`);
}
/** A path the AI gave, as a whole path inside the folder, or throws in plain words. */
export function resolveIn(folder: string, ref: string, what = 'That file'): string {
  const r = String(ref || '').trim();
  if (!r) throw new Error(`${what} needs a name or a path inside the project folder.`);
  if (/^~|^%|\$\{?\w/.test(r)) throw new Error(`${what}: use a path inside the project folder, not ${r}.`);
  const full = isAbs(r) ? r : join(folder, r.replace(/\//g, sepOf(folder)));
  if (!insideFolder(folder, full)) throw new Error(`${what} is outside the project folder (${folder}). Kea’s project tools only work inside it.`);
  return full;
}

async function walk(fs: FolderFs, dir: string, test: (name: string) => boolean, depth = 0, out: { name: string; path: string; mtime?: number }[] = []) {
  if (depth > MAX_DEPTH || out.length > 300) return out;
  let entries: Awaited<ReturnType<FolderFs['list']>> = [];
  try {
    entries = await fs.list(dir);
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e.dir) {
      if (!SKIP_DIRS.test(e.name)) await walk(fs, e.path, test, depth + 1, out);
    } else if (test(e.name)) out.push(e);
  }
  return out;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);
const when = (t?: number) => (t ? new Date(t).toISOString().replace('T', ' ').slice(0, 16) : '');
export function runLine(r: Execution | null | undefined): string {
  if (!r) return 'never run';
  const failed = Object.entries(r.nodes || {}).find(([, n]) => n.status === 'failed');
  return `${r.status}${r.dry ? ' (test)' : ''} ${when(r.startedAt)}${failed ? `: ${clip(String(failed[1].error || 'failed'), 140)}` : ''}`;
}

/** Every pipeline in the folder: [{ name, rel, path }]. */
export async function listPipelines(env: ProjectEnv) {
  const files = await walk(env.fs, env.folder, (n) => /\.keaflow$/i.test(n));
  return files.map((f) => ({ name: f.name.replace(/\.keaflow$/i, ''), path: f.path, rel: f.path.slice(trimEnd(env.folder).length + 1), mtime: f.mtime || 0 }));
}
/** A pipeline by its name or its path inside the folder. */
async function findPipeline(env: ProjectEnv, ref: string): Promise<string> {
  const r = String(ref || '').trim();
  if (/\.keaflow$/i.test(r) || /[\\/]/.test(r)) {
    const p = resolveIn(env.folder, /\.keaflow$/i.test(r) ? r : `${r}.keaflow`, 'That pipeline');
    if ((await env.fs.read(p)) === null) throw new Error(`There’s no pipeline at ${p}.`);
    return p;
  }
  const all = await listPipelines(env);
  const hit = all.find((x) => x.name.toLowerCase() === r.toLowerCase()) || all.filter((x) => x.name.toLowerCase().includes(r.toLowerCase()))[0];
  if (!hit) throw new Error(`No pipeline “${r}” in this project. Pipelines here: ${all.map((x) => x.name).join(', ') || 'none yet'}.`);
  return hit.path;
}
async function loadFlow(env: ProjectEnv, path: string): Promise<Flow> {
  const text = await env.fs.read(path);
  if (text === null) throw new Error(`Kea couldn’t read ${path}.`);
  return parseFlow(text, path.split(/[\\/]/).pop()!.replace(/\.keaflow$/i, ''));
}

/** The folder's notes file. */
export const notesPath = (folder: string) => join(folder, '.kea-memory.md');
async function loadNotes(env: ProjectEnv): Promise<N.NotesFile> {
  return N.parseNotes((await env.fs.read(notesPath(env.folder))) || '');
}
async function saveNotesFile(env: ProjectEnv, nf: N.NotesFile) {
  const name = env.name || env.folder.split(/[\\/]/).pop() || 'Project';
  const text = N.writeNotes(name, N.trim(nf, name));
  if (text.length > N.NOTES_MAX) throw new Error('The folder’s notes are full. Forget or merge some first (notes_forget).');
  if ((await env.fs.read(notesPath(env.folder))) === text) return;
  await env.fs.write(notesPath(env.folder), text);
}
/** Write notes into the folder (privacy filter, merging, a newer note replacing an older one). */
export async function writeNotes(env: ProjectEnv, notes: { text: string; category?: string; until?: string; replaces?: string; pin?: boolean }[], src = 'Claude Code session'): Promise<string[]> {
  const nf = await loadNotes(env);
  let facts = nf.facts;
  const said: string[] = [];
  for (const n of (Array.isArray(notes) ? notes : []).slice(0, 20)) {
    const text = N.cleanText(n?.text);
    if (!text) continue;
    const why = N.privateReason(text);
    if (why) {
      said.push(`Not kept (notes never hold ${why}): ${clip(text, 60)}`);
      continue;
    }
    const until = /^\d{4}-\d{2}-\d{2}$/.test(String(n.until || '')) ? String(n.until) : undefined;
    // (`replaces`: part of the older note's text, or its id from notes_read.)
    const byId = n.replaces ? facts.find((f) => !f.old && f.id === String(n.replaces).trim()) : undefined;
    const r = N.mergeFact(facts, { text, cat: n.category, until, replaces: byId ? byId.text : n.replaces, pin: n.pin === true, src });
    facts = r.facts;
    said.push(`${r.how === 'added' ? 'Noted' : r.how === 'replaced' ? `Replaced “${clip(r.replaced!.text, 60)}” with` : r.how === 'updated' ? 'Updated' : 'Already noted'} [${r.fact.cat}] ${r.fact.text} (id ${r.fact.id})`);
  }
  if (facts !== nf.facts) await saveNotesFile(env, { ...nf, facts });
  return said;
}

/** Write a skill into the folder, keeping the version it replaces. Returns what to say. */
export async function writeSkill(env: ProjectEnv, name: string, text: string, why = ''): Promise<string> {
  const slug = skillSlug(name);
  if (!slug) throw new Error('Give the skill a name (lower case words, e.g. "daily-trend-scout").');
  const probs = skillProblems(text);
  if (probs.length) throw new Error(`Not saved: the skill isn’t specific enough yet.\n- ${probs.join('\n- ')}`);
  const file = skillPath(env.folder, slug);
  const before = await env.fs.read(file);
  if (before !== null && before === text) return `“${slug}” is unchanged.`;
  if (before !== null) await env.fs.write(join(versionsDir(env.folder, slug), versionName()), before);
  await env.fs.write(file, text);
  return `${before === null ? 'Saved' : 'Revised'} the skill “${slug}” (${file.slice(trimEnd(env.folder).length + 1)})${before !== null ? '; the earlier version is kept in its versions folder' : ''}.${why ? ` Why: ${clip(why, 200)}` : ''} A “Run a skill” step uses it with file "${SKILLS_DIR}\\${slug}\\${SKILL_FILE}".`;
}

/** Save a pipeline file in the folder. */
async function saveFlow(env: ProjectEnv, path: string, flow: Flow) {
  if (!insideFolder(env.folder, path)) throw new Error('That pipeline is outside the project folder.');
  await env.fs.write(path, serializeFlow(flow));
}

/** A pipeline name as a file name. */
const fileNameOf = (name: string) =>
  String(name || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, 80);

const REF_TOOLS = new Set(['pipeline_list_node_types', 'pipeline_get_node_schema', 'pipeline_ai_choices']);
// (The builder's own tools on one pipeline, given a `pipeline` setting: the same checks as in the pipeline editor.)
const ON_FLOW: Record<string, string> = {
  pipeline_read: 'pipeline_read',
  pipeline_validate: 'pipeline_validate',
  pipeline_explain: 'pipeline_explain',
  pipeline_estimate: 'pipeline_estimate',
  pipeline_connection_plan: 'pipeline_connection_plan',
  pipeline_step_skill: 'pipeline_step_skill'
};

/** The tools for one project folder. */
/**
 * The builder's changes as a session may send them (2026-12-11, seen in the real check: a session whose tools load
 * late guesses the shape): a JSON string, `edits` for `changes`, `id` or `step` for the step a change is about, and
 * "set"/"set_title" for "update". Anything else goes on to the builder's own checks unchanged.
 */
export function changesOf(input: Record<string, any>): Change[] {
  let c: any = input?.changes ?? input?.edits ?? [];
  if (typeof c === 'string') {
    try {
      c = JSON.parse(c);
    } catch {
      throw new Error('`changes` should be a list of changes, e.g. [{"op":"update","node":"keep","title":"Keep the echo"}].');
    }
  }
  if (!Array.isArray(c)) c = [c];
  const ABOUT = new Set(['update', 'remove', 'move']);
  return c.map((x: any) => {
    if (!x || typeof x !== 'object') return x;
    const y = { ...x };
    if (y.op === 'set' || y.op === 'set_title' || y.op === 'edit') y.op = 'update';
    if (ABOUT.has(y.op) && y.node === undefined && (y.id !== undefined || y.step !== undefined)) {
      y.node = y.id ?? y.step;
      delete y.id;
      delete y.step;
    }
    // (A link's port, however it was named: "approve.approve", {node, port}, fromPort, port, output…; seen in the
    // real business check, where a session tried eleven names before finding from_port.)
    if (y.op === 'connect' || y.op === 'disconnect') {
      for (const [end, key] of [['from', 'from_port'], ['to', 'to_port']] as const) {
        const v = y[end];
        if (v && typeof v === 'object') {
          y[end] = v.node ?? v.id ?? v.step;
          if (y[key] === undefined && (v.port ?? v.output ?? v.input) !== undefined) y[key] = v.port ?? v.output ?? v.input;
        } else if (typeof v === 'string' && /^[^.:]+[.:][^.:]+$/.test(v) && y[key] === undefined) {
          const [n, port] = v.split(/[.:]/);
          y[end] = n;
          y[key] = port;
        }
        const alias = end === 'from' ? ['fromPort', 'fromPortId', 'fromOutput', 'fromOut', 'output', 'out', 'sourceHandle', 'port'] : ['toPort', 'toPortId', 'toInput', 'input', 'targetHandle'];
        if (y[key] === undefined) for (const a of alias) if (typeof y[a] === 'string') {
          y[key] = y[a];
          break;
        }
      }
    }
    return y;
  });
}
/** Notes as a session may send them: the list, or one note's fields at the top, `note` for `text`. */
export function notesOf(input: Record<string, any>): { text: string; category?: string; until?: string; replaces?: string; pin?: boolean }[] {
  let n: any = input?.notes;
  if (typeof n === 'string') {
    try {
      n = JSON.parse(n);
    } catch {
      n = [{ text: n }];
    }
  }
  if (!n && (input?.text || input?.note)) n = [input];
  if (!Array.isArray(n)) n = n ? [n] : [];
  return n.map((x: any) => (typeof x === 'string' ? { text: x, category: input?.category } : { ...x, text: x?.text ?? x?.note, category: x?.category ?? input?.category }));
}

export function projectToolDefs(env: ProjectEnv): AssistantTool[] {
  const folder = env.folder;
  if (!folder || !isAbs(folder)) throw new Error('A project folder is a whole path.');
  // A FlowAccess over one pipeline file, for the builder's tools (aiTools.ts).
  const accessFor = (flow: Flow, runs: Execution[]) => {
    const box = { flow, changed: false };
    const acc: FlowAccess = {
      get: () => box.flow,
      commit: (next) => {
        box.flow = next;
        box.changed = true;
      },
      run: async () => 'Use pipeline_run to run it.',
      dryRun: async () => {
        throw new Error('Test runs happen in the pipeline’s window in Kea. Use pipeline_validate here.');
      },
      lastRun: () => runs[0] || null,
      history: async () => runs,
      brains: env.brains,
      connections: env.connections
    };
    return { acc, box };
  };
  const builder = pipelineTools(accessFor({ v: 1, name: 'x', nodes: [], edges: [] }, []).acc);
  const ref = builder.filter((t) => REF_TOOLS.has(t.name));
  const onFlow: AssistantTool[] = builder
    .filter((t) => ON_FLOW[t.name])
    .map((t) => ({
      name: t.name,
      description: `${t.description} (In this project: give \`pipeline\`, its name or path inside the folder.)`,
      input_schema: { ...t.input_schema, properties: { pipeline: { type: 'string', description: 'The pipeline’s name or path inside the project folder' }, ...(t.input_schema.properties || {}) }, required: ['pipeline', ...((t.input_schema.required || []) as string[])] },
      async run(input: any) {
        const path = await findPipeline(env, input?.pipeline);
        const flow = await loadFlow(env, path);
        const { acc, box } = accessFor(flow, await env.runs(path).catch(() => []));
        const inner = pipelineTools(acc).find((x) => x.name === t.name)!;
        const { pipeline: _p, ...rest } = input || {};
        const out = await inner.run(rest);
        if (box.changed) await saveFlow(env, path, box.flow);
        return out;
      }
    }));
  const social = (): SocialApi => {
    if (!env.social) throw new Error(NOT_YET);
    return env.social;
  };
  const tools: AssistantTool[] = [
    {
      name: 'pipelines_list',
      description: 'The project folder’s pipelines: each one’s name, file, whether its schedule or other trigger is on, and its last run (status, when, and the error if it failed).',
      input_schema: { type: 'object', properties: {} },
      async run() {
        const all = await listPipelines(env);
        if (!all.length) return `No pipelines in ${folder} yet. pipeline_create makes one.`;
        const lines = await Promise.all(
          all.map(async (p) => {
            const runs = await env.runs(p.path).catch(() => []);
            const live = env.live?.(p.path);
            const sch = env.schedule ? await env.schedule.status(p.path).catch(() => null) : null;
            return `- ${p.name} (${p.rel})${sch ? `: trigger ${sch.active ? `on${sch.next ? `, next ${sch.next}` : ''}` : 'off'}` : ''}; ${live ? `running now (${live.status})` : `last run ${runLine(runs[0])}`}`;
          })
        );
        return lines.join('\n');
      }
    },
    ...onFlow,
    {
      name: 'pipeline_create',
      description: 'Make a new pipeline in the project folder (pipelines\\<name>.keaflow) from builder changes, the same list pipeline_apply_changes takes ({op:"add", id, type, title, config, after}, {op:"connect"…}, {op:"settings"…}). It is checked like the builder’s own work and saved even with problems, which come back to fix with pipeline_edit. A step that needs judgment (research, writing, reviewing) is a “Run a skill” step (type "skill", config.file "skills\\<name>\\SKILL.md") running a skill you wrote with skill_write; stock steps are for plumbing (triggers, saving, sending, approvals).',
      input_schema: { type: 'object', properties: { name: { type: 'string' }, changes: { type: 'array', items: { type: 'object' } }, folder: { type: 'string', description: 'A folder inside the project for it (default "pipelines")' } }, required: ['name', 'changes'] },
      async run(input) {
        const { name, folder: sub } = input;
        const changes = changesOf(input);
        const n = fileNameOf(name);
        if (!n) throw new Error('Give the pipeline a name.');
        const path = resolveIn(folder, `${sub ? String(sub) : 'pipelines'}${sepOf(folder)}${n}.keaflow`, 'That pipeline');
        if ((await env.fs.read(path)) !== null) throw new Error(`“${n}” already exists. Change it with pipeline_edit.`);
        const made = applyChanges({ v: 1, name: n, nodes: [], edges: [] }, [...(Array.isArray(changes) ? changes : []), { op: 'layout' } as Change], { brains: env.brains?.() });
        // (Its approvals also go to the person's phone, unless a change turned that off: projectTemplates.ts.)
        const flow = withPhoneApprovals(made.flow, changes);
        const done = made.done;
        const extra = await findProblems(env, flow);
        await saveFlow(env, path, { ...flow, name: n });
        const probs = [...problemsWithFixes(flow), ...extra];
        return `Made “${n}” (${path.slice(trimEnd(folder).length + 1)}).\n${done.join('\n')}\n${probs.length ? `Problems left:\n${probs.join('\n')}` : 'No problems: it can run.'}`;
      }
    },
    {
      name: 'pipeline_edit',
      description: 'Change one of the folder’s pipelines: builder changes (as pipeline_apply_changes), all or nothing, checked the same way. Returns what changed and any problems left. Examples: [{"op":"update","node":"keep","title":"Keep the echo","config":{"folder":"Out"}}], [{"op":"add","id":"tell","type":"notify","title":"Tell me","after":"keep"}], [{"op":"remove","node":"old"}], [{"op":"connect","from":"approve","from_port":"approve","to":"send"}].',
      input_schema: { type: 'object', properties: { pipeline: { type: 'string' }, changes: { type: 'array', items: { type: 'object' } } }, required: ['pipeline', 'changes'] },
      async run(input) {
        const path = await findPipeline(env, input.pipeline);
        const flow0 = await loadFlow(env, path);
        const { flow, done } = applyChanges(flow0, changesOf(input), { brains: env.brains?.() });
        const extra = await findProblems(env, flow);
        await saveFlow(env, path, flow);
        const probs = [...problemsWithFixes(flow), ...extra];
        return `${done.join('\n')}\n${probs.length ? `Problems left:\n${probs.join('\n')}` : 'No problems: it can run.'}`;
      }
    },
    {
      name: 'pipeline_run',
      description: 'Run one of the folder’s pipelines for real. `inputs`: values for its start step (a form’s fields, or { "text": … }). Returns once it has started; follow it with pipeline_run_status. Each pipeline’s own spending limit applies, and a run over the folder’s daily limit is asked about in Kea.',
      input_schema: { type: 'object', properties: { pipeline: { type: 'string' }, inputs: { type: 'object' } }, required: ['pipeline'] },
      async run({ pipeline, inputs }) {
        const path = await findPipeline(env, pipeline);
        const flow = await loadFlow(env, path);
        const errs = problemsWithFixes(flow, 'errors').filter((p) => p.startsWith('ERROR'));
        if (errs.length) return `Not started: it can’t run yet.\n${errs.join('\n')}`;
        const runs = await env.runs(path).catch(() => []);
        const est = estimateRun(flow, runs[0] || null);
        const limit = Number(env.dailyLimit) || 0;
        const spent = env.spentToday?.() || 0;
        const cost = (Number(est.cost) || 0) + (Number(est.spend) || 0);
        if (limit > 0 && spent + cost > limit) {
          const ok = env.confirm ? await env.confirm('Run over the project’s daily limit?', `“${flow.name}” may cost about $${cost.toFixed(2)}, and this project has spent $${spent.toFixed(2)} of its $${limit.toFixed(2)} today.`) : false;
          if (!ok) return `Not started: it would go over the project’s daily limit ($${spent.toFixed(2)} of $${limit.toFixed(2)} spent today, this run about $${cost.toFixed(2)}). The person can raise the limit in the project.`;
        }
        return env.start(path, flow, inputs && typeof inputs === 'object' ? inputs : null);
      }
    },
    {
      name: 'pipeline_run_status',
      description: 'A pipeline’s run (the one going now, or the last), step by step: status, items in and out, errors, and the first item each step gave. `earlier: true` lists earlier runs too.',
      input_schema: { type: 'object', properties: { pipeline: { type: 'string' }, earlier: { type: 'boolean' } }, required: ['pipeline'] },
      async run({ pipeline, earlier }) {
        const path = await findPipeline(env, pipeline);
        const flow = await loadFlow(env, path);
        const runs = await env.runs(path).catch(() => []);
        const now = env.live?.(path) || runs[0] || null;
        const out = runReport(flow, now);
        return earlier ? `${out}\nEarlier runs: ${runs.slice(0, 10).map(runLine).join('; ') || 'none'}` : out;
      }
    },
    {
      name: 'pipeline_schedule',
      description: 'Turn a pipeline’s schedule (and its other triggers) on or off. On publishes what is saved now, so the schedule runs it.',
      input_schema: { type: 'object', properties: { pipeline: { type: 'string' }, on: { type: 'boolean' } }, required: ['pipeline', 'on'] },
      async run({ pipeline, on }) {
        if (!env.schedule) throw new Error('Schedules can’t be changed from here.');
        const path = await findPipeline(env, pipeline);
        return env.schedule.set(path, on === true);
      }
    },
    {
      name: 'skills_list',
      description: 'The project folder’s own skills (skills\\<name>\\SKILL.md): each one’s name, what it does and how many earlier versions are kept.',
      input_schema: { type: 'object', properties: {} },
      async run() {
        const files = await walk(env.fs, join(folder, SKILLS_DIR), (n) => n === SKILL_FILE, 1);
        if (!files.length) return 'No skills in this project yet. skill_write makes one.';
        const out: string[] = [];
        for (const f of files) {
          const slug = f.path.split(/[\\/]/).slice(-2, -1)[0];
          const versions = (await env.fs.list(versionsDir(folder, slug)).catch(() => [])).length;
          const i = skillInfo(slug, f.path, (await env.fs.read(f.path)) || '', versions);
          out.push(`- ${i.slug}: ${i.description || '(no description)'}${versions ? ` (${versions} earlier version${versions === 1 ? '' : 's'})` : ''}`);
        }
        return out.join('\n');
      }
    },
    {
      name: 'skill_read',
      description: 'One of the project’s skills in full (its SKILL.md). `version`: an earlier version’s file name from skill_versions.',
      input_schema: { type: 'object', properties: { skill: { type: 'string' }, version: { type: 'string' } }, required: ['skill'] },
      async run({ skill, version }) {
        const slug = skillSlug(skill);
        const p = version ? resolveIn(versionsDir(folder, slug), String(version), 'That version') : skillPath(folder, slug);
        if (!insideFolder(folder, p)) throw new Error('That skill is outside the project folder.');
        const t = await env.fs.read(p);
        if (t === null) throw new Error(`No skill “${slug}” in this project.`);
        return t;
      }
    },
    {
      name: 'skill_write',
      description:
        'Write or revise one of the project’s skills: a SKILL.md for a step that needs judgment, written for this request. It must have a header (---\\nname: <lower-case-name>\\ndescription: …\\n---) and a specific body: the exact sources (sites, feeds, APIs, accounts), the steps, what counts and how to judge it, the exact output (fields), and what to do when something fails (sections "## Sources" or "## Steps", "## What counts", "## Output", "## When … fails"). A skill that’s too generic is refused with what to add. Revising keeps the earlier version. Give `why` when revising (what the person asked, or what the stats showed).',
      input_schema: { type: 'object', properties: { skill: { type: 'string', description: 'Its name, e.g. "daily-trend-scout"' }, text: { type: 'string', description: 'The whole SKILL.md' }, why: { type: 'string' } }, required: ['skill', 'text'] },
      run: ({ skill, text, why }) => writeSkill(env, skill, String(text || ''), String(why || ''))
    },
    {
      name: 'skill_versions',
      description: 'The earlier versions kept of one of the project’s skills (newest first), to compare or go back to one with skill_write.',
      input_schema: { type: 'object', properties: { skill: { type: 'string' } }, required: ['skill'] },
      async run({ skill }) {
        const slug = skillSlug(skill);
        const list = (await env.fs.list(versionsDir(folder, slug)).catch(() => [])).filter((e) => !e.dir).sort((a, b) => b.name.localeCompare(a.name));
        return list.length ? list.map((e) => `- ${e.name}`).join('\n') : `“${slug}” has no earlier versions.`;
      }
    },
    {
      name: 'notes_read',
      description: 'The project folder’s notes (what Kea and earlier sessions learned: people and availability, decisions, design, preferences, facts). With `query`, only the ones that matter for it (within about 600 tokens); without, all current ones.',
      input_schema: { type: 'object', properties: { query: { type: 'string' } } },
      async run({ query }) {
        const nf = await loadNotes(env);
        const cands: N.Candidate[] = nf.facts.map((fact) => ({ fact, scope: 'project', where: 'folder' }));
        if (String(query || '').trim()) {
          const picked = N.pickNotes(cands, String(query), { cap: 600 });
          return picked.length ? picked.map((p) => `${p.line} (id ${p.fact.id})`).join('\n') : 'No notes match that.';
        }
        const live = cands.filter((c) => N.isActive(c.fact));
        return live.length ? live.map((c) => `${N.noteLine(c)} (id ${c.fact.id}${c.fact.pin ? ', pinned' : ''})`).join('\n') : 'No notes yet.';
      }
    },
    {
      name: 'notes_write',
      description:
        'Keep what you learned in the project folder’s notes, so later sessions and Kea’s pipelines know it ({"notes":[{"text":"…","category":"facts"}]}): one short self-contained sentence per note, with its category (people, decisions, design, preferences, facts), `until` (YYYY-MM-DD) for something that ends, and `replaces` (an older note’s id from notes_read, or part of its text) when it updates one (the older one is kept as history). Use it at the end of a piece of work, and before the conversation gets long. Never passwords, keys, codes, or card, bank or ID numbers.',
      input_schema: {
        type: 'object',
        properties: { notes: { type: 'array', items: { type: 'object', properties: { text: { type: 'string' }, category: { type: 'string', enum: ['people', 'decisions', 'design', 'preferences', 'facts'] }, until: { type: 'string' }, replaces: { type: 'string' }, pin: { type: 'boolean' } }, required: ['text'] } } },
        required: ['notes']
      },
      async run(input) {
        const said = await writeNotes(env, notesOf(input));
        return said.length ? said.join('\n') : 'Nothing to note.';
      }
    },
    {
      name: 'notes_forget',
      description: 'Remove one of the folder’s notes by its id (from notes_read), when it is wrong. A note that’s only out of date is better replaced with notes_write and `replaces`.',
      input_schema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
      async run({ id }) {
        const nf = await loadNotes(env);
        const f = nf.facts.find((x) => x.id === String(id));
        if (!f) throw new Error(`No note with id ${id}.`);
        await saveNotesFile(env, { ...nf, facts: nf.facts.filter((x) => x !== f) });
        return `Forgot: ${f.text}`;
      }
    },
    {
      name: 'social_queue_add',
      description: 'Put a post into the project’s post queue: it waits there until the person approves it (in Kea or on their phone); nothing is posted by this. `platform`: youtube, instagram, tiktok, facebook, threads, linkedin or x. `format` (optional): short or video (YouTube), reel, post, carousel or story (Instagram), video or draft (TikTok), reel or post (Facebook), post (the others). `media`: files inside the project folder. `at`: when to post (ISO date and time); without it, it posts as soon as it is approved. In a pipeline, use the “Post to social media” step (type social-post) instead.',
      input_schema: { type: 'object', properties: { platform: { type: 'string', enum: ['youtube', 'instagram', 'tiktok', 'facebook', 'threads', 'linkedin', 'x'] }, format: { type: 'string' }, caption: { type: 'string' }, media: { type: 'array', items: { type: 'string' } }, at: { type: 'string' }, title: { type: 'string' }, account: { type: 'string' } }, required: ['platform', 'caption'] },
      async run(input) {
        const media = (Array.isArray(input?.media) ? input.media : []).map((m: string) => resolveIn(folder, m, 'That media file'));
        const post = cleanPost({ ...input, media, folder, source: 'Claude Code session' });
        const q = await social().queueAdd(post as any);
        return `Queued ${q.id} for ${q.platform || input.platform}${q.at ? ` at ${q.at}` : ''}: waiting for the person’s approval (status ${q.status || 'waiting'}).`;
      }
    },
    {
      name: 'social_queue_list',
      description: 'The project’s post queue: each post’s id, platform, time, status (waiting for approval, approved, posting, posted, failed, rejected) and the start of its caption.',
      input_schema: { type: 'object', properties: { status: { type: 'string' } } },
      async run({ status }) {
        const list = await social().queueList({ folder, ...(status ? { status: String(status) } : {}) });
        return list.length ? list.slice(0, 50).map((p) => `- ${p.id} ${p.platform} ${p.at || ''} ${p.status}${p.error ? ` (${p.error})` : ''}: ${clip(String(p.caption || ''), 80)}`).join('\n') : 'The queue is empty.';
      }
    },
    {
      name: 'social_queue_status',
      description: 'One queued post’s status (waiting for approval, approved, posted with its link, or failed with why).',
      input_schema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
      async run({ id }) {
        const p = await social().queueStatus(String(id));
        if (!p || (p.folder && !insideFolder(folder, p.folder))) return `No post ${id} in this project’s queue.`;
        return `${p.id} ${p.platform} ${p.at || ''}: ${p.status}${p.error ? ` (${p.error})` : ''}`;
      }
    },
    {
      name: 'social_stats',
      description: 'The project’s numbers: each posted post’s views, likes, comments and shares, with totals per platform.',
      input_schema: { type: 'object', properties: {} },
      async run() {
        return JSON.stringify(await social().stats(folder)).slice(0, 12000);
      }
    },
    {
      name: 'social_platforms',
      description: 'The platforms Kea can post to and whether each is connected.',
      input_schema: { type: 'object', properties: {} },
      async run() {
        const list = await social().platforms();
        return list.map((p) => `- ${p.label}: ${p.connected ? 'connected' : 'not connected'}`).join('\n') || 'None.';
      }
    }
  ];
  return [...ref, ...tools];
}

/** Every tool name a project offers (none can approve a post). */
export const PROJECT_TOOL_NAMES = ['pipelines_list', 'pipeline_read', 'pipeline_validate', 'pipeline_explain', 'pipeline_estimate', 'pipeline_connection_plan', 'pipeline_step_skill', 'pipeline_create', 'pipeline_edit', 'pipeline_run', 'pipeline_run_status', 'pipeline_schedule', 'skills_list', 'skill_read', 'skill_write', 'skill_versions', 'notes_read', 'notes_write', 'notes_forget', 'social_queue_add', 'social_queue_list', 'social_queue_status', 'social_stats', 'social_platforms', 'pipeline_list_node_types', 'pipeline_get_node_schema', 'pipeline_ai_choices'];
export { describeFlow, upgradeFlow, skillDir };
