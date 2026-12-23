// Pipelines (Kea 0.131): the .keaflow file. A pipeline is an ordinary file (JSON), so it syncs through Kea cloud like any
// other, and one kept in an organization's shared work folder is shared with the team. Pure: no imports from the app,
// so the tests load it directly (packs/pipelines/test/pipelines.test.mjs). The shapes are in types.ts, the node types in
// specs.ts.
//
//   { v: 1, name, nodes: [{ id, type, title, x, y, config }], edges: [{ from, to, fromPort?, toPort? }], inputs?,
//     settings?, lastRun? }
import { cleanCalls, cleanUsage } from './usage';
import type { Execution, Flow, FlowEdge, FlowNode, Item, NodeExec, Pin, RunStatus, StickyNote } from './types';
import { defaultConfig, specOf } from './specs';
import { hasOutsideText, narrowRules, pipelineMode } from './sessionModes';
import { mcpStepChanges } from '../../../src/core/packs/api/mcpSafety';

export type { Flow, FlowNode, FlowEdge, Item, Execution, NodeExec } from './types';

export const FLOW_VERSION = 1;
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

/** One stored execution, repaired. A run that was going (or waiting for an answer) when it was saved can't still be: it shows as stopped, so Continue finishes it. */
export function cleanExecution(raw: any, ids?: Set<string>): Execution | null {
  if (!raw || typeof raw !== 'object' || !raw.nodes || typeof raw.nodes !== 'object') return null;
  const nodes: Record<string, NodeExec> = {};
  for (const [id, r] of Object.entries<any>(raw.nodes)) {
    if ((ids && !ids.has(id)) || !r || typeof r !== 'object') continue;
    // (Format 0 drafts stored { files, text } on the node: that is one item.)
    const items = Array.isArray(r.items) ? cleanItems(r.items) : r.files || r.text ? cleanItems([{ json: {}, files: r.files, text: r.text }]) : [];
    let status: NodeExec['status'] = STATUSES.includes(r.status) ? r.status : 'waiting';
    // (Video test 2026-12-20: a step waiting for an answer when Kea closed kept "Needs you", so the run had no Continue.)
    if (status === 'running' || status === 'needs') status = 'failed';
    nodes[id] = {
      status,
      items,
      ...(r.error || r.status === 'running' || r.status === 'needs' ? { error: r.status === 'running' ? 'Kea closed while this step was running.' : r.status === 'needs' ? 'Kea closed while this step was waiting for you. Continue asks again.' : str(r.error) } : {}),
      ...(r.note ? { note: str(r.note) } : {}),
      ...(Array.isArray(r.steps) ? { steps: r.steps.filter((s: any) => typeof s === 'string').slice(0, 200) } : {}),
      ...(typeof r.attempts === 'number' ? { attempts: r.attempts } : {}),
      ...(typeof r.startedAt === 'number' ? { startedAt: r.startedAt } : {}),
      ...(typeof r.endedAt === 'number' ? { endedAt: r.endedAt } : {}),
      ...(r.ports && typeof r.ports === 'object' && !Array.isArray(r.ports) ? { ports: Object.fromEntries(Object.entries<any>(r.ports).map(([k, v]) => [k, cleanItems(v)])) } : {}),
      ...(typeof r.inCount === 'number' ? { inCount: r.inCount } : {}),
      ...(r.empty ? { empty: true } : {}),
      ...(r.pinned ? { pinned: true } : {}),
      // (Kea 0.143: what it spent, and the pipelines a "Run a pipeline" step called.)
      ...(cleanUsage(r.usage) ? { usage: cleanUsage(r.usage) } : {}),
      ...(cleanCalls(r.calls) ? { calls: cleanCalls(r.calls) } : {}),
      ...(Array.isArray(r.variants) ? { variants: r.variants.filter((v: any) => v && typeof v === 'object').slice(0, 6).map((v: any) => ({ label: str(v.label, 'Version'), status: ['waiting', 'running', 'done', 'failed', 'skipped'].includes(v.status) ? (v.status === 'running' || v.status === 'waiting' ? 'failed' : v.status) : 'failed', ...(typeof v.ms === 'number' ? { ms: v.ms } : {}), ...(typeof v.cost === 'number' ? { cost: v.cost } : {}), ...(v.error ? { error: str(v.error) } : {}) })) } : {})
    };
  }
  let status: RunStatus = RUN_STATUSES.includes(raw.status) ? raw.status : 'stopped';
  if (status === 'running' || status === 'needs') status = 'stopped';
  return {
    id: str(raw.id, 'run'),
    trigger: str(raw.trigger, 'manual'),
    status,
    startedAt: num(raw.startedAt, 0),
    ...(typeof raw.endedAt === 'number' ? { endedAt: raw.endedAt } : {}),
    ...(raw.dry ? { dry: true } : {}),
    ...(Array.isArray(raw.partial) ? { partial: raw.partial.filter((x: any) => typeof x === 'string') } : {}),
    nodes
  };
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

/**
 * Which AI choices naming one of this PC's connections by its id (before Kea 0.155) become the form that works on every
 * PC ("own:openai@Work%20key:gpt-6.2-sol", lib/brains.ts portableBrain). The window registers the rewrite once its
 * connections are known (lib/ownAi.ts); without it (tests, a run before they're read) choices are kept as they are.
 */
function portableChoices(v: any): any {
  const fix = (globalThis as any).__keaPortableBrain as ((s: string) => string) | undefined;
  if (!fix) return v;
  if (typeof v === 'string') return v.startsWith('own:') ? fix(v) : v;
  if (Array.isArray(v)) return v.map(portableChoices);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, portableChoices(x)]));
  return v;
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
    const config = { ...(spec ? defaultConfig(type) : {}), ...portableChoices(obj(n.config)) };
    // (Audit 2026-12-11 H4: "Ask Claude Code" saved with a mode that skips or auto-approves permission checks becomes
    // "Ask me"; pipelines no longer offer those modes.)
    if (type === 'claude-session') {
      config.mode = pipelineMode(config.mode);
      // (And with outside text in its prompt, only narrow "Allowed without asking" rules: sessionModes.ts.)
      if (hasOutsideText(config.prompt) && config.allowedTools) config.allowedTools = narrowRules(config.allowedTools).kept;
    }
    // (An MCP step saved with changes: false from the server's own hint asks again unless Kea's rules say it only reads.)
    if (type === 'mcp' && config.changes === false) config.changes = mcpStepChanges(config);
    nodes.push({ id, type, title: (str(n.title).trim() || spec?.title || type).slice(0, 120), x: num(n.x, 80 + i * 260), y: num(n.y, 120), config });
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
  // (Every setting is kept, including ones a newer Kea added that this one doesn't know: saving here never drops them.)
  if (raw.settings && typeof raw.settings === 'object' && !Array.isArray(raw.settings)) {
    const { folder, failAlert, ...rest } = raw.settings;
    // (Its fail-alert setting is cleaned, as before; a damaged one is dropped.)
    const fa = cleanFailAlert(failAlert);
    flow.settings = { ...rest, ...(rest.ai && typeof rest.ai === 'object' ? { ai: portableChoices(rest.ai) } : {}), ...(typeof folder === 'string' ? { folder } : {}), ...(fa ? { failAlert: fa } : {}) };
  }
  const last = cleanExecution(raw.lastRun, ids);
  if (last) flow.lastRun = last;
  const notes = cleanNotes(raw.notes);
  if (notes.length) flow.notes = notes;
  if (raw.pins && typeof raw.pins === 'object' && !Array.isArray(raw.pins)) {
    const pins: Record<string, Pin> = {};
    for (const [id, p] of Object.entries<any>(raw.pins)) if (ids.has(id) && p && typeof p === 'object') pins[id] = { items: cleanItems(p.items), ...(p.ports && typeof p.ports === 'object' ? { ports: Object.fromEntries(Object.entries<any>(p.ports).map(([k, v]) => [k, cleanItems(v)])) } : {}), ...(typeof p.at === 'number' ? { at: p.at } : {}) };
    if (Object.keys(pins).length) flow.pins = pins;
  }
  if (raw.block && typeof raw.block === 'object') {
    const io2 = (v: any, out = false) => (Array.isArray(v) ? v : []).filter((x: any) => x && typeof x.key === 'string' && x.key.trim()).map((x: any) => ({ key: x.key.trim(), label: str(x.label, x.key), ...(!out && x.default !== undefined ? { default: x.default } : {}) }));
    flow.block = { what: str(raw.block.what), inputs: io2(raw.block.inputs), outputs: io2(raw.block.outputs, true) };
  }
  return flow;
}

/** "When this pipeline fails, tell me" as stored (failAlert.ts): only known values, and never a web address. */
function cleanFailAlert(v: any): NonNullable<Flow['settings']>['failAlert'] | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const out: NonNullable<NonNullable<Flow['settings']>['failAlert']> = {};
  if (v.off === true) out.off = true;
  if (v.manual === true) out.manual = true;
  if (typeof v.email === 'string' && v.email.trim()) out.email = v.email.trim().slice(0, 300);
  if (v.chat && typeof v.chat === 'object' && ['slack', 'discord', 'teams', 'hookout'].includes(v.chat.type) && typeof v.chat.connection === 'string' && v.chat.connection.trim() && !/^https?:/i.test(v.chat.connection.trim())) out.chat = { type: v.chat.type, connection: v.chat.connection.trim().slice(0, 80) };
  return Object.keys(out).length ? out : undefined;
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
  if (flow.notes?.length) out.notes = flow.notes.map((n) => ({ id: n.id, x: Math.round(n.x), y: Math.round(n.y), w: Math.round(n.w), h: Math.round(n.h), text: n.text, ...(n.color ? { color: n.color } : {}) }));
  if (flow.pins && Object.keys(flow.pins).length) out.pins = flow.pins;
  if (flow.block) out.block = flow.block;
  if (flow.lastRun) out.lastRun = flow.lastRun;
  return `${JSON.stringify(out, null, 2)}\n`;
}

export const NOTE_COLORS = ['yellow', 'blue', 'green', 'pink', 'purple', 'grey'];
/** Sticky notes as stored: sizes kept sensible, text kept short enough to draw. */
export function cleanNotes(v: any): StickyNote[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  return v
    .filter((n) => n && typeof n === 'object')
    .slice(0, 200)
    .map((n, i) => {
      let id = str(n.id).trim() || `note${i + 1}`;
      while (seen.has(id)) id = `${id}-2`;
      seen.add(id);
      return { id, x: num(n.x, 80), y: num(n.y, 40), w: Math.max(140, Math.min(1200, num(n.w, 260))), h: Math.max(80, Math.min(1200, num(n.h, 150))), text: str(n.text).slice(0, 20000), ...(NOTE_COLORS.includes(n.color) ? { color: n.color } : {}) };
    });
}

// ---------- Copy and paste ----------
/** The clipboard form of some steps (and notes): the links between them only. */
export function copyPart(flow: Flow, ids: Iterable<string>, noteIds: Iterable<string> = []): string {
  const set = new Set(ids);
  const notesSet = new Set(noteIds);
  return JSON.stringify({ kea: 'pipeline-part', v: 1, nodes: flow.nodes.filter((n) => set.has(n.id)), edges: flow.edges.filter((e) => set.has(e.from) && set.has(e.to)), notes: (flow.notes || []).filter((n) => notesSet.has(n.id)), pins: Object.fromEntries(Object.entries(flow.pins || {}).filter(([k]) => set.has(k))) }, null, 1);
}

/**
 * Paste steps from text: Kea's clipboard form or a whole .keaflow (from anywhere). New ids where they'd clash, moved
 * so the top-left of what's pasted lands at `at`. Returns the new pipeline and the pasted ids, or null when the text
 * isn't a pipeline.
 */
export function pastePart(flow: Flow, text: string, at?: { x: number; y: number }): { flow: Flow; ids: string[]; noteIds: string[] } | null {
  let raw: any;
  try {
    raw = JSON.parse(String(text || '').trim());
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || !(Array.isArray(raw.nodes) || Array.isArray(raw.steps))) return null;
  let part: Flow;
  try {
    part = upgradeFlow({ ...raw, v: 1, name: 'Pasted' });
  } catch {
    return null;
  }
  if (!part.nodes.length && !part.notes?.length) return null;
  const xs = [...part.nodes.map((n) => n.x), ...(part.notes || []).map((n) => n.x)];
  const ys = [...part.nodes.map((n) => n.y), ...(part.notes || []).map((n) => n.y)];
  const dx = at ? Math.round(at.x - Math.min(...xs)) : 40;
  const dy = at ? Math.round(at.y - Math.min(...ys)) : 40;
  const taken = new Set(flow.nodes.map((n) => n.id));
  const map = new Map<string, string>();
  for (const n of part.nodes) {
    let id = n.id;
    for (let k = 2; taken.has(id); k++) id = `${n.id.replace(/-\d+$/, '')}-${k}`;
    taken.add(id);
    map.set(n.id, id);
  }
  const nodes = part.nodes.map((n) => ({ ...n, id: map.get(n.id)!, x: n.x + dx, y: n.y + dy }));
  const edges = part.edges.map((e) => ({ ...e, from: map.get(e.from)!, to: map.get(e.to)! }));
  const noteTaken = new Set((flow.notes || []).map((n) => n.id));
  const notes = (part.notes || []).map((n) => {
    let id = n.id;
    for (let k = 2; noteTaken.has(id); k++) id = `${n.id.replace(/-\d+$/, '')}-${k}`;
    noteTaken.add(id);
    return { ...n, id, x: n.x + dx, y: n.y + dy };
  });
  const pins = { ...(flow.pins || {}) };
  for (const [k, p] of Object.entries(part.pins || {})) if (map.has(k)) pins[map.get(k)!] = p;
  const next: Flow = { ...flow, nodes: [...flow.nodes, ...nodes], edges: [...flow.edges, ...edges], ...(notes.length || flow.notes ? { notes: [...(flow.notes || []), ...notes] } : {}) };
  if (Object.keys(pins).length) next.pins = pins;
  return { flow: next, ids: nodes.map((n) => n.id), noteIds: notes.map((n) => n.id) };
}

// ---------- Versions: draft, published, history ----------
/** The sidecar beside a pipeline that keeps its published version and earlier versions ("Ads.keaversions"). */
export const VERSIONS_EXT = 'keaversions';
export const versionsPathOf = (flowPath: string) => flowPath.replace(/\.keaflow$/i, '') + `.${VERSIONS_EXT}`;
export interface FlowVersion {
  id: string;
  at: number;
  /** What it was: "Published", "Saved", "Before restoring"… */
  label: string;
  flow: Flow;
}
export interface Versions {
  /** What triggers run (P4: schedules, forms, files). The editor's file is the draft. */
  published: FlowVersion | null;
  /** Earlier versions, newest first. */
  history: FlowVersion[];
  /**
   * Why the file couldn't be read whole (damaged, or written by a newer Kea), when it couldn't: then it must not be
   * written back, or the versions this Kea can't read would be lost (audit M2).
   */
  problem?: string;
}
/** A pipeline without its run data, for comparing and keeping versions. */
export const designOf = (f: Flow): Flow => {
  const { lastRun: _l, ...rest } = f;
  return rest;
};
export const sameDesign = (a: Flow | null | undefined, b: Flow | null | undefined) => !!a && !!b && serializeFlow(designOf(a)) === serializeFlow(designOf(b));
export const VERSIONS_NEWER = 'This pipeline’s version history was saved by a newer Kea.';
export const VERSIONS_DAMAGED = 'Kea couldn’t read this pipeline’s version history (the file may be damaged or only half written).';
export function parseVersions(text: string | null | undefined): Versions {
  // (Nothing there yet, or an empty file: no versions, and nothing to lose by writing.)
  if (!String(text ?? '').trim()) return { published: null, history: [] };
  let raw: any;
  try {
    raw = JSON.parse(String(text || ''));
  } catch {
    return { published: null, history: [], problem: VERSIONS_DAMAGED };
  }
  let problem = '';
  const one = (v: any): FlowVersion | null => {
    if (!v || typeof v !== 'object' || !v.flow) {
      if (v !== null && v !== undefined) problem ||= VERSIONS_DAMAGED;
      return null;
    }
    try {
      return { id: str(v.id, 'v'), at: num(v.at, 0), label: str(v.label, 'Saved'), flow: designOf(upgradeFlow(v.flow)) };
    } catch (e: any) {
      problem = /newer Kea/.test(String(e?.message)) ? VERSIONS_NEWER : problem || VERSIONS_DAMAGED;
      return null;
    }
  };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { published: null, history: [], problem: VERSIONS_DAMAGED };
  if (typeof raw.v === 'number' && raw.v > 1) problem = VERSIONS_NEWER;
  const out: Versions = { published: one(raw.published), history: (Array.isArray(raw.history) ? raw.history : []).map(one).filter(Boolean) as FlowVersion[] };
  return problem ? { ...out, problem } : out;
}
export const serializeVersions = (v: Versions) => `${JSON.stringify({ v: 1, published: v.published, history: v.history })}\n`;
/** Add a version to the history (not when it's the same as the newest), keeping `keep`. */
export function addVersion(v: Versions, flow: Flow, label: string, at = Date.now(), keep = 30): Versions {
  const design = designOf(flow);
  if (v.history[0] && sameDesign(v.history[0].flow, design) && v.history[0].label === label) return v;
  const entry: FlowVersion = { id: `v${at.toString(36)}`, at, label, flow: design };
  return { ...v, history: [entry, ...v.history].slice(0, Math.max(1, keep)) };
}
/** Publish: the version triggers run, also kept in the history. */
export function publishVersion(v: Versions, flow: Flow, at = Date.now(), keep = 30): Versions {
  const design = designOf(flow);
  const entry: FlowVersion = { id: `p${at.toString(36)}`, at, label: 'Published', flow: design };
  return { published: entry, history: [entry, ...v.history.filter((h) => !(h.label === 'Published' && sameDesign(h.flow, design)))].slice(0, Math.max(1, keep)) };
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
  /** Who it's for, in the template gallery (templates.ts): creators, business or school. */
  audience?: 'creator' | 'business' | 'school';
  /** A lucide icon name for its card. */
  icon?: string;
  /** What to try it with, in plain words. */
  sample?: string;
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
    what: 'The AI writes the script 3 ways; you pick the one you like (side by side, blind); you record it with a teleprompter; the AI edits the recording into a TikTok. The edit is saved.',
    make: () => ({
      v: 1,
      name: 'Scripts → record → edit',
      nodes: [
        node('n1', 'input', 'What it’s about', 80, 160, { mode: 'text', text: '' }),
        node('n2', 'ai', 'Write the script', 360, 160, {
          prompt: 'Write one short TikTok ad script (about 30 seconds) about: {{ $text }}\nStart with a hook in the first line, keep the words easy to say out loud, and end with a clear call to action. Answer with the script only.',
          variants: {
            count: 3,
            vary: ['prompt'],
            rows: [
              { label: 'Energetic', set: { prompt: 'Write one short, high-energy TikTok ad script (about 30 seconds) about: {{ $text }}\nFast hook in the first line, short punchy sentences, a clear call to action. Answer with the script only.' } },
              { label: 'Calm', set: { prompt: 'Write one short, calm and warm TikTok ad script (about 30 seconds) about: {{ $text }}\nA gentle hook in the first line, easy words, a soft call to action. Answer with the script only.' } },
              { label: 'Funny', set: { prompt: 'Write one short, funny TikTok ad script (about 30 seconds) about: {{ $text }}\nA surprising hook in the first line, one light joke, a clear call to action. Answer with the script only.' } }
            ],
            parallel: 3,
            cap: 2
          }
        }),
        node('n3', 'compare', 'Pick a script', 640, 160, { mode: 'person', message: 'Pick the script you’d rather record.' }),
        node('n4', 'record', 'Record it', 920, 160, { message: 'Read the script and record it. Press Done when you have a take you like.' }),
        node('n5', 'ai', 'Edit the recording', 1200, 160, {
          each: true,
          prompt: 'Edit this recording into a TikTok: index it, cut out pauses, false starts and filler words (only between words), frame it 9:16 on the speaker, add captions that highlight each word and a hook title in the first 2 seconds. Save the video project.'
        }),
        node('n6', 'save', 'Save the edit', 1480, 160, {})
      ],
      edges: [
        { from: 'n1', to: 'n2' },
        { from: 'n2', to: 'n3' },
        { from: 'n3', to: 'n4' },
        { from: 'n4', to: 'n5' },
        { from: 'n5', to: 'n6' }
      ]
    })
  }
];
