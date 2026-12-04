// Pipelines: the AI's tools on an open pipeline (Kea 0.131), from the editor's AiHooks like every other editor's, so the
// side panel ("make me a pipeline that…") and the Home chat (editor_tools / use_editor) can build, change and run one.
// They are generic over the node-type registry (specs.ts): a new node type works with the AI with no change here.
// Each change is one undo step (the editor's commit).
import type { AssistantTool } from '../../store';
import type { Flow, FlowNode } from './types';
import { allSpecs, categoryOf, cleanConfig, describeSpec, fieldsOf, specOf } from './specs';
import { makeNode } from './format';
import { autoLayout, linkProblem, validate } from './graph';
import './webSpecs';

export interface FlowAccess {
  get(): Flow;
  /** Replace the pipeline (one undo step). */
  commit(next: Flow, label: string): void;
  /** Start a run; resolves when it has started (not when it ends). */
  run(): Promise<string>;
}

/** A node by id or by its title (any case). */
export function findNode(flow: Flow, ref: any): FlowNode {
  const r = String(ref ?? '').trim();
  const n = flow.nodes.find((x) => x.id === r) || flow.nodes.find((x) => x.title.toLowerCase() === r.toLowerCase());
  if (!n) throw new Error(`No step “${r}”. Steps: ${flow.nodes.map((x) => `${x.id} “${x.title}”`).join(', ') || 'none yet'}.`);
  return n;
}

const changed = (n: FlowNode) => {
  const spec = specOf(n.type);
  const defs = Object.fromEntries((spec ? fieldsOf(spec) : []).map((f) => [f.key, f.default]));
  return Object.fromEntries(Object.entries(n.config).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(defs[k])));
};

/** The pipeline as the AI reads it. */
export function describeFlow(flow: Flow): string {
  const lines = [`Pipeline “${flow.name}”: ${flow.nodes.length} step${flow.nodes.length === 1 ? '' : 's'}, ${flow.edges.length} link${flow.edges.length === 1 ? '' : 's'}.${flow.settings?.folder ? ` Work folder: ${flow.settings.folder}.` : ''}`];
  for (const n of flow.nodes) lines.push(`- ${n.id} “${n.title}” (${n.type}, at ${n.x},${n.y}) settings changed from default: ${JSON.stringify(changed(n))}`);
  if (flow.edges.length) lines.push('Links:', ...flow.edges.map((e) => `- ${e.from}${e.fromPort && e.fromPort !== 'out' ? `.${e.fromPort}` : ''} → ${e.to}${e.toPort && e.toPort !== 'in' ? `.${e.toPort}` : ''}`));
  const p = validate(flow);
  lines.push(p.length ? `Problems:\n${p.map((x) => `- ${x.level}: ${x.text}`).join('\n')}` : 'No problems: it can run.');
  const r = flow.lastRun;
  if (r) lines.push(`Last run: ${r.status}, ${new Date(r.startedAt).toLocaleString()}. ${Object.entries(r.nodes).map(([id, n]) => `${id} ${n.status}${n.error ? ` (${n.error})` : ''}`).join('; ')}`);
  return lines.join('\n');
}

export function pipelineTools(acc: FlowAccess): AssistantTool[] {
  const types = () => allSpecs().map((s) => s.type);
  return [
    {
      name: 'list_node_types',
      description: 'The kinds of step a pipeline can have, with each one’s ports and every setting (type, options, default). Read it before adding steps. With `type`: just that one.',
      input_schema: { type: 'object', properties: { type: { type: 'string' } } },
      run({ type }) {
        const specs = type ? [specOf(String(type))].filter(Boolean) : allSpecs();
        if (!specs.length) throw new Error(`No node type “${type}”. Types: ${types().join(', ')}.`);
        return `Node types (by category). Data moves between steps as items ({ json, files, text }); settings marked “{{ }} references allowed” can use {{ $text }}, {{ $files }}, {{ $json.name }} or {{ $node["Step title"].text }}.\n${specs
          .sort((a, b) => a!.category.localeCompare(b!.category))
          .map((s) => describeSpec(s!))
          .join('\n')}\nCategories: ${[...new Set(allSpecs().map((s) => s.category))].map((c) => categoryOf(c).label).join(', ')}.`;
      }
    },
    {
      name: 'describe_pipeline',
      description: 'The pipeline as it is now: its steps (id, type, title, settings that differ from the defaults), links, problems that would stop a run, and the last run.',
      input_schema: { type: 'object', properties: {} },
      run: () => describeFlow(acc.get())
    },
    {
      name: 'add_node',
      description: 'Add a step. `type` from list_node_types; `config` sets any of its settings (the rest keep their defaults); `after`: a step (id or title) to link it after, placed to its right. Returns the new step’s id.',
      input_schema: {
        type: 'object',
        properties: { type: { type: 'string' }, title: { type: 'string' }, config: { type: 'object' }, after: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' } },
        required: ['type']
      },
      run({ type, title, config, after, x, y }) {
        const flow = acc.get();
        const spec = specOf(String(type));
        if (!spec) throw new Error(`No node type “${type}”. Types: ${types().join(', ')}.`);
        const clean = cleanConfig(spec.type, config || {});
        if (clean.problems.length) throw new Error(clean.problems.join(' '));
        const prev = after !== undefined && after !== '' ? findNode(flow, after) : null;
        const right = flow.nodes.reduce((m, n) => Math.max(m, n.x), -200);
        const at = { x: typeof x === 'number' ? x : prev ? prev.x + 280 : right + 280, y: typeof y === 'number' ? y : prev ? prev.y : 160 };
        // (Not on top of another step.)
        while (typeof y !== 'number' && flow.nodes.some((n) => Math.abs(n.x - at.x) < 200 && Math.abs(n.y - at.y) < 100)) at.y += 140;
        const node = makeNode(flow, spec.type, at, title ? String(title).slice(0, 120) : undefined, clean.config);
        const next: Flow = { ...flow, nodes: [...flow.nodes, node], edges: [...flow.edges] };
        if (prev) {
          const why = linkProblem(next, { from: prev.id, to: node.id });
          if (why) throw new Error(why);
          next.edges.push({ from: prev.id, to: node.id });
        }
        acc.commit(next, `Add ${spec.title}`);
        return `Added ${node.id} “${node.title}” (${spec.title})${prev ? `, linked after ${prev.id}` : ''}.`;
      }
    },
    {
      name: 'update_node',
      description: 'Change a step: its title, any of its settings (merged into what it has), or its place on the canvas.',
      input_schema: { type: 'object', properties: { node: { type: 'string', description: 'Step id or title' }, title: { type: 'string' }, config: { type: 'object' }, x: { type: 'number' }, y: { type: 'number' } }, required: ['node'] },
      run({ node, title, config, x, y }) {
        const flow = acc.get();
        const n = findNode(flow, node);
        const clean = cleanConfig(n.type, config || {});
        if (clean.problems.length) throw new Error(clean.problems.join(' '));
        const upd: FlowNode = { ...n, ...(title ? { title: String(title).slice(0, 120) } : {}), ...(typeof x === 'number' ? { x } : {}), ...(typeof y === 'number' ? { y } : {}), config: { ...n.config, ...clean.config } };
        acc.commit({ ...flow, nodes: flow.nodes.map((m) => (m.id === n.id ? upd : m)) }, `Change ${upd.title}`);
        return `Updated ${n.id} “${upd.title}”.`;
      }
    },
    {
      name: 'remove_node',
      description: 'Remove a step and its links.',
      input_schema: { type: 'object', properties: { node: { type: 'string' } }, required: ['node'] },
      run({ node }) {
        const flow = acc.get();
        const n = findNode(flow, node);
        acc.commit({ ...flow, nodes: flow.nodes.filter((m) => m.id !== n.id), edges: flow.edges.filter((e) => e.from !== n.id && e.to !== n.id) }, `Remove ${n.title}`);
        return `Removed ${n.id} “${n.title}”.`;
      }
    },
    {
      name: 'connect',
      description: 'Link one step’s output into another’s input, so its items go there. Ports default to "out" and "in".',
      input_schema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, from_port: { type: 'string' }, to_port: { type: 'string' } }, required: ['from', 'to'] },
      run({ from, to, from_port, to_port }) {
        const flow = acc.get();
        const a = findNode(flow, from);
        const b = findNode(flow, to);
        const e = { from: a.id, to: b.id, ...(from_port && from_port !== 'out' ? { fromPort: String(from_port) } : {}), ...(to_port && to_port !== 'in' ? { toPort: String(to_port) } : {}) };
        const why = linkProblem(flow, e);
        if (why) throw new Error(why);
        acc.commit({ ...flow, edges: [...flow.edges, e] }, 'Link steps');
        return `Linked ${a.id} “${a.title}” → ${b.id} “${b.title}”.`;
      }
    },
    {
      name: 'disconnect',
      description: 'Remove the link between two steps.',
      input_schema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' } }, required: ['from', 'to'] },
      run({ from, to }) {
        const flow = acc.get();
        const a = findNode(flow, from);
        const b = findNode(flow, to);
        const edges = flow.edges.filter((e) => !(e.from === a.id && e.to === b.id));
        if (edges.length === flow.edges.length) throw new Error(`${a.id} and ${b.id} aren’t linked.`);
        acc.commit({ ...flow, edges }, 'Unlink steps');
        return `Unlinked ${a.id} → ${b.id}.`;
      }
    },
    {
      name: 'layout',
      description: 'Tidy the canvas: steps in columns from left to right in the order they run.',
      input_schema: { type: 'object', properties: {} },
      run() {
        const flow = acc.get();
        const pos = autoLayout(flow);
        acc.commit({ ...flow, nodes: flow.nodes.map((n) => ({ ...n, ...(pos[n.id] || {}) })) }, 'Tidy up');
        return 'Tidied.';
      }
    },
    {
      name: 'set_pipeline',
      description: 'The pipeline’s own settings: its name, and the folder its steps put new files in (empty: the pipeline’s own folder).',
      input_schema: { type: 'object', properties: { name: { type: 'string' }, folder: { type: 'string' } } },
      run({ name, folder }) {
        const flow = acc.get();
        const next: Flow = { ...flow, ...(name ? { name: String(name).slice(0, 120) } : {}), ...(folder !== undefined ? { settings: { ...flow.settings, folder: String(folder) } } : {}) };
        acc.commit(next, 'Pipeline settings');
        return 'Saved the pipeline’s settings.';
      }
    },
    {
      name: 'run_pipeline',
      description: 'Run the pipeline now (as if the person pressed Run). It returns once the run has started; checkpoints wait for the person, and the run log in the pipeline shows each step. Only run it when the person asked for it.',
      input_schema: { type: 'object', properties: {} },
      run: () => acc.run()
    }
  ];
}
