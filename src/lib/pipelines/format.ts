// Pipelines (Kea 0.131): the .keaflow file. A pipeline is an ordinary file (JSON), so it syncs through Kea cloud like any
// other, and one kept in an organization's shared work folder is shared with the team. Pure: no imports from the app,
// so the tests load it directly (test/pipelines/pipelines.test.mjs). The shapes are in types.ts, the node types in
// specs.ts.
//
//   { v: 1, name, nodes: [{ id, type, title, x, y, config }], edges: [{ from, to, fromPort?, toPort? }], inputs?,
//     settings?, lastRun? }
import type { Execution, Flow, FlowEdge, FlowNode, Item, NodeExec, RunStatus } from './types';
import { defaultConfig, specOf } from './specs';

export type { Flow, FlowNode, FlowEdge, Item, Execution, NodeExec } from './types';

export const FLOW_VERSION = 1;
export const FLOW_EXT = 'keaflow';
/** The sidecar file beside a pipeline that keeps its last runs ("Ads.keaflow" → "Ads.kearuns"). */
export const RUNS_EXT = 'kearuns';
export const runsPathOf = (flowPath: string) => flowPath.replace(/\.keaflow$/i, '') + `.${RUNS_EXT}`;

const num = (v: any, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : d);
const str = (v: any, d = '') => (typeof v === 'string' ? v : d);
const obj = (v: any) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

/** A blank pipeline. */
export function blankFlow(name = 'Untitled pipeline'): Flow {
  return { v: 1, name, nodes: [], edges: [] };
}

export class FlowFormatError extends Error {}

/** Items as stored: anything odd is dropped, so a hand-edited file can't break the run log. */
export function cleanItems(v: any): Item[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((x) => x && typeof x === 'object')
    .slice(0, 500)
    .map((x) => ({
      json: obj(x.json),
      ...(Array.isArray(x.files) ? { files: x.files.filter((f: any) => typeof f === 'string') } : {}),
      ...(typeof x.text === 'string' ? { text: x.text } : {})
    }));
}

const STATUSES: NodeExec['status'][] = ['waiting', 'running', 'done', 'needs', 'failed', 'skipped'];
const RUN_STATUSES: RunStatus[] = ['running', 'needs', 'done', 'failed', 'stopped'];

/** One stored execution, repaired. A run that was going when it was saved can't still be going: it shows as stopped. */
export function cleanExecution(raw: any, ids?: Set<string>): Execution | null {
  if (!raw || typeof raw !== 'object' || !raw.nodes || typeof raw.nodes !== 'object') return null;
  const nodes: Record<string, NodeExec> = {};
  for (const [id, r] of Object.entries<any>(raw.nodes)) {
    if ((ids && !ids.has(id)) || !r || typeof r !== 'object') continue;
    // (Format 0 drafts stored { files, text } on the node: that is one item.)
    const items = Array.isArray(r.items) ? cleanItems(r.items) : r.files || r.text ? cleanItems([{ json: {}, files: r.files, text: r.text }]) : [];
    let status: NodeExec['status'] = STATUSES.includes(r.status) ? r.status : 'waiting';
    if (status === 'running') status = 'failed';
    nodes[id] = {
      status,
      items,
      ...(r.error || r.status === 'running' ? { error: r.status === 'running' ? 'Kea closed while this step was running.' : str(r.error) } : {}),
      ...(r.note ? { note: str(r.note) } : {}),
      ...(Array.isArray(r.steps) ? { steps: r.steps.filter((s: any) => typeof s === 'string').slice(0, 200) } : {}),
      ...(typeof r.attempts === 'number' ? { attempts: r.attempts } : {}),
      ...(typeof r.startedAt === 'number' ? { startedAt: r.startedAt } : {}),
      ...(typeof r.endedAt === 'number' ? { endedAt: r.endedAt } : {})
    };
  }
  let status: RunStatus = RUN_STATUSES.includes(raw.status) ? raw.status : 'stopped';
  if (status === 'running') status = 'stopped';
  return { id: str(raw.id, 'run'), trigger: str(raw.trigger, 'manual'), status, startedAt: num(raw.startedAt, 0), ...(typeof raw.endedAt === 'number' ? { endedAt: raw.endedAt } : {}), nodes };
}

/**
 * Read a .keaflow file: parse, upgrade older shapes, and repair what can be repaired (missing settings get their
 * defaults, links to steps that don't exist are dropped, duplicate ids renamed). Throws FlowFormatError, in plain
 * words, when it isn't a pipeline at all or comes from a newer Kea.
 */
export function parseFlow(input: string | Uint8Array | null | undefined, fallbackName = 'Untitled pipeline'): Flow {
  if (input == null) return blankFlow(fallbackName);
  const text = typeof input === 'string' ? input : new TextDecoder().decode(input);
  if (!text.trim()) return blankFlow(fallbackName);
  let raw: any;
  try {
    raw = JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    throw new FlowFormatError('This file isn’t a Kea pipeline (it isn’t readable as one).');
  }
  return upgradeFlow(raw, fallbackName);
}

/** Bring any earlier or partial pipeline object up to the current shape. */
export function upgradeFlow(raw: any, fallbackName = 'Untitled pipeline'): Flow {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new FlowFormatError('This file isn’t a Kea pipeline.');
  const v = raw.v ?? raw.version ?? 0;
  if (typeof v === 'number' && v > FLOW_VERSION) throw new FlowFormatError(`This pipeline was made by a newer Kea (format ${v}). Update Kea to open it.`);
  // (Format 0, the drafts before 1: `steps` instead of `nodes`, `links` instead of `edges`, `kind` instead of `type`.)
  const nodesIn: any[] = Array.isArray(raw.nodes) ? raw.nodes : Array.isArray(raw.steps) ? raw.steps : [];
  const edgesIn: any[] = Array.isArray(raw.edges) ? raw.edges : Array.isArray(raw.links) ? raw.links : [];
  const seen = new Set<string>();
  const nodes: FlowNode[] = [];
  nodesIn.forEach((n, i) => {
    if (!n || typeof n !== 'object') return;
    const type = str(n.type) || str(n.kind);
    const spec = specOf(type);
    // (A node type this Kea doesn't know, from a newer Kea or a module that isn't installed, is kept as it is: it
    // shows as unknown and won't run, but saving doesn't lose it.)
    let id = str(n.id).trim() || `n${i + 1}`;
    for (let k = 2; seen.has(id); k++) id = `${str(n.id).trim() || 'n'}-${k}`;
    seen.add(id);
    if (!type) return;
    nodes.push({ id, type, title: (str(n.title).trim() || spec?.title || type).slice(0, 120), x: num(n.x, 80 + i * 260), y: num(n.y, 120), config: { ...(spec ? defaultConfig(type) : {}), ...obj(n.config) } });
  });
  const ids = new Set(nodes.map((n) => n.id));
  const edges: FlowEdge[] = [];
  for (const e of edgesIn) {
    const from = str(e?.from ?? e?.source);
    const to = str(e?.to ?? e?.target);
    const fromPort = str(e?.fromPort) || 'out';
    const toPort = str(e?.toPort) || 'in';
    if (!ids.has(from) || !ids.has(to) || from === to) continue;
    if (edges.some((x) => x.from === from && x.to === to && (x.fromPort || 'out') === fromPort && (x.toPort || 'in') === toPort)) continue;
    edges.push({ from, to, ...(fromPort !== 'out' ? { fromPort } : {}), ...(toPort !== 'in' ? { toPort } : {}) });
  }
  const flow: Flow = { v: 1, name: str(raw.name, fallbackName).trim() || fallbackName, nodes, edges };
  if (Array.isArray(raw.inputs)) flow.inputs = raw.inputs.filter((x: any) => x && typeof x.id === 'string').map((x: any) => ({ id: x.id, label: str(x.label, x.id), kind: x.kind === 'text' ? 'text' : 'file' }));
  if (raw.settings && typeof raw.settings === 'object') flow.settings = { ...(typeof raw.settings.folder === 'string' ? { folder: raw.settings.folder } : {}) };
  const last = cleanExecution(raw.lastRun, ids);
  if (last) flow.lastRun = last;
  return flow;
}

/** The file's bytes (pretty JSON, so a person or git can read it). */
export function serializeFlow(flow: Flow): string {
  const out: any = {
    v: FLOW_VERSION,
    name: flow.name,
    nodes: flow.nodes.map((n) => ({ id: n.id, type: n.type, title: n.title, x: Math.round(n.x), y: Math.round(n.y), config: n.config })),
    edges: flow.edges.map((e) => ({ from: e.from, to: e.to, ...(e.fromPort && e.fromPort !== 'out' ? { fromPort: e.fromPort } : {}), ...(e.toPort && e.toPort !== 'in' ? { toPort: e.toPort } : {}) }))
  };
  if (flow.inputs?.length) out.inputs = flow.inputs;
  if (flow.settings && Object.keys(flow.settings).length) out.settings = flow.settings;
  if (flow.lastRun) out.lastRun = flow.lastRun;
  return `${JSON.stringify(out, null, 2)}\n`;
}

/** The sidecar's contents: the newest `keep` runs, newest first. */
export function parseRuns(text: string | null | undefined): Execution[] {
  if (!text) return [];
  try {
    const raw = JSON.parse(text);
    return (Array.isArray(raw?.runs) ? raw.runs : []).map((r: any) => cleanExecution(r)).filter(Boolean) as Execution[];
  } catch {
    return [];
  }
}
export function serializeRuns(runs: Execution[], keep = 20): string {
  return `${JSON.stringify({ v: 1, runs: runs.slice(0, Math.max(1, keep)) })}\n`;
}
/** Put a run at the top of the history (replacing an older copy of the same run). */
export const addRun = (runs: Execution[], run: Execution, keep = 20) => [run, ...runs.filter((r) => r.id !== run.id)].slice(0, Math.max(1, keep));

/** A new step id that isn't taken ("n4"). */
export function newNodeId(flow: Pick<Flow, 'nodes'>): string {
  const taken = new Set(flow.nodes.map((n) => n.id));
  let i = flow.nodes.length + 1;
  while (taken.has(`n${i}`)) i++;
  return `n${i}`;
}

/** A new node of a type, with its defaults. */
export function makeNode(flow: Pick<Flow, 'nodes'>, type: string, at: { x: number; y: number }, title?: string, config: Record<string, any> = {}): FlowNode {
  return { id: newNodeId(flow), type, title: title || specOf(type)?.title || type, x: Math.round(at.x), y: Math.round(at.y), config: { ...defaultConfig(type), ...config } };
}

// ---------- Starters ----------
export interface Template {
  id: string;
  name: string;
  what: string;
  make(): Flow;
}

const node = (id: string, type: string, title: string, x: number, y: number, config: Record<string, any>): FlowNode => ({ id, type, title, x, y, config: { ...defaultConfig(type), ...config } });

export const TEMPLATES: Template[] = [
  {
    id: 'video-tiktok',
    name: 'Video → TikTok edit',
    what: 'Pick a video; the AI cuts out pauses and mistakes, then makes it a TikTok (9:16, captions, music under speech). The finished project is saved.',
    make: () => ({
      v: 1,
      name: 'Video → TikTok edit',
      nodes: [
        node('n1', 'input', 'Your video', 80, 160, { mode: 'file', paths: [] }),
        node('n2', 'ai', 'Rough cut, then make it a TikTok', 380, 160, {
          prompt:
            'Edit this video. First a rough cut: index it, then remove long pauses, false starts and filler words, cutting only between words. Then make it a TikTok: 9:16 framing that follows the speaker, captions that highlight each word, a short hook title in the first 2 seconds, and any music ducked under speech. Save the video project.'
        }),
        node('n3', 'save', 'Save the edit', 680, 160, {})
      ],
      edges: [
        { from: 'n1', to: 'n2' },
        { from: 'n2', to: 'n3' }
      ]
    })
  },
  {
    id: 'scripts-record-edit',
    name: 'Scripts → record → edit',
    what: 'The AI writes 3 short scripts; you read and record each one; the AI edits each recording into a TikTok. The edits are saved.',
    make: () => ({
      v: 1,
      name: 'Scripts → record → edit',
      nodes: [
        node('n1', 'input', 'What it’s about', 80, 160, { mode: 'text', text: '' }),
        node('n2', 'ai', 'Write 3 scripts', 360, 160, {
          prompt: 'Write 3 short TikTok ad scripts (about 30 seconds each) about: {{ $text }}\nStart each with a hook in the first line, keep the words easy to say out loud, and end with a clear call to action. Put all 3 in one document, each under its own heading, and save it.'
        }),
        node('n3', 'checkpoint', 'Read and record', 640, 160, { message: 'Read the scripts and record each one as its own video. When you’re done, attach the recordings and press Done.', attach: true, needFiles: true }),
        node('n4', 'ai', 'Edit each recording', 920, 160, {
          each: true,
          prompt: 'Edit this recording into a TikTok: index it, cut out pauses, false starts and filler words (only between words), frame it 9:16 on the speaker, add captions that highlight each word and a hook title in the first 2 seconds. Save the video project.'
        }),
        node('n5', 'save', 'Save the edits', 1200, 160, {})
      ],
      edges: [
        { from: 'n1', to: 'n2' },
        { from: 'n2', to: 'n3' },
        { from: 'n3', to: 'n4' },
        { from: 'n4', to: 'n5' }
      ]
    })
  }
];
