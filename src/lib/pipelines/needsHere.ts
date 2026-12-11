// What a pipeline needs that isn't set up on this computer (M7, audit 2026-12-11). Pipelines travel (Kea cloud ›
// Pipelines by default), but MCP servers, saved APIs, custom generation services and own-AI connections are kept on
// each PC, as they hold keys and sign-ins. Opened on another PC, the pipeline says plainly what's missing, each with a
// Connect button (FlowEditor's NeedsHere), instead of a step failing halfway through a run.
// Which AI choices name an own connection by its id on the PC it was made on, so they're checked here too: the
// pipeline's own choices (its settings and each step's) travel with it; a choice naming a connection this PC doesn't
// have is listed. Pure (types only), so the tests load it directly.
import type { Flow } from './types';

export type NeedKind = 'mcp' | 'api' | 'service' | 'ai';
export interface Need {
  kind: NeedKind;
  /** The server address, the saved API's or service's name, or the AI connection's id. */
  name: string;
  /** The steps that use it, by title. */
  steps: string[];
}
export interface Have {
  /** Connected MCP servers' addresses (any form: compared without case or a trailing slash). */
  mcp: string[];
  apis: string[];
  services: string[];
  /** Own AI connection ids. */
  conns: string[];
}

const key = (s: string) => String(s || '').trim().replace(/\/+$/, '').toLowerCase();
const REF = /^(mcp|api):(.+)#([^#]+)$/;
const OWN = /^own:([^:]+):./;

export function needsHere(flow: Pick<Flow, 'nodes'> & { settings?: any }, have: Have): Need[] {
  const out = new Map<string, Need>();
  const sets = { mcp: new Set(have.mcp.map(key)), api: new Set(have.apis.map(key)), service: new Set(have.services.map(key)), ai: new Set(have.conns.map(key)) };
  const add = (kind: NeedKind, name: string, step: string) => {
    if (!name || name.includes('{{') || sets[kind].has(key(name))) return;
    const k = `${kind}|${key(name)}`;
    const n = out.get(k) || { kind, name, steps: [] };
    if (step && !n.steps.includes(step)) n.steps.push(step);
    out.set(k, n);
  };
  const brains = (v: unknown, step: string) => {
    if (typeof v === 'string') {
      const m = OWN.exec(v.trim());
      if (m) add('ai', m[1], step);
    } else if (Array.isArray(v)) v.forEach((x) => brains(x, step));
    else if (v && typeof v === 'object') Object.values(v).forEach((x) => brains(x, step));
  };
  for (const n of flow.nodes || []) {
    if ((n as any).disabled) continue;
    const c = (n.config || {}) as Record<string, any>;
    const step = String(n.title || n.type);
    if (n.type === 'mcp' && c.url) add('mcp', String(c.url), step);
    for (const t of Array.isArray(c.tools) ? c.tools : []) {
      const m = REF.exec(String(t || '').trim());
      if (m) add(m[1] === 'mcp' ? 'mcp' : 'api', m[2], step);
    }
    if (c.provider === 'custom' && c.service) add('service', String(c.service), step);
    brains(c, step);
  }
  // (The pipeline's own Which AI choices, Pipeline settings → AI.)
  brains(flow.settings?.ai, 'Pipeline settings');
  return [...out.values()];
}

/** One line for a need, for the banner. */
export function needText(n: Need): string {
  const where = n.steps.length ? ` (${n.steps.slice(0, 3).join(', ')}${n.steps.length > 3 ? ` and ${n.steps.length - 3} more` : ''})` : '';
  if (n.kind === 'mcp') return `MCP server ${n.name}${where}`;
  if (n.kind === 'api') return `Saved API “${n.name}”${where}`;
  if (n.kind === 'service') return `Generation service “${n.name}”${where}`;
  return `An AI connection from another computer${where}`;
}
