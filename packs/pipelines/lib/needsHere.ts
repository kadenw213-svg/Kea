// What a pipeline needs that isn't set up on this computer (M7, audit 2026-12-11). Pipelines travel (Kea cloud ›
// Pipelines by default), but MCP servers, saved APIs, custom generation services and own-AI connections are kept on
// each PC, as they hold keys and sign-ins. Opened on another PC, the pipeline says plainly what's missing, each with a
// Connect button (FlowEditor's NeedsHere), instead of a step failing halfway through a run.
// Which AI choices are checked here too: the pipeline's own choices (its settings and each step's) travel with it, and
// a choice this PC has no connection for is listed. Since Kea 0.155 a choice names the provider and the connection's
// name ("own:openai@Work%20key:gpt-6.2-sol", PC-independent), so another PC with a connection of that provider has it
// (the same rules as lib/brains.ts findConnIn); a choice from before names a connection id, which only its own PC has.
// Pure (types only), so the tests load it directly.
import type { Flow } from './types';

/** "openai@Work%20key" → { provider, label } (lib/brains.ts splitRef; kept here so this file imports only types). */
function splitRef(ref: string): { provider: string; label: string } {
  const s = String(ref || '');
  const at = s.indexOf('@');
  if (at < 1) return { provider: s, label: '' };
  let label = s.slice(at + 1);
  try {
    label = decodeURIComponent(label);
  } catch {}
  return { provider: s.slice(0, at), label };
}
/** Whether a connection here answers a reference: its id, or (portable) one of the same provider. */
const hasConn = (conns: { id: string; provider: string }[], ref: string) => conns.some((c) => c.id === ref) || (!!splitRef(ref).provider && conns.some((c) => c.provider === splitRef(ref).provider));

export type NeedKind = 'mcp' | 'api' | 'service' | 'ai';
export interface Need {
  kind: NeedKind;
  /** The server address, the saved API's or service's name, or the AI connection (its id, or provider[@name]). */
  name: string;
  /** (An AI) the model it names, and its provider's name when Kea knows it. */
  model?: string;
  provider?: string;
  /** The steps that use it, by title. */
  steps: string[];
}
export interface Have {
  /** Connected MCP servers' addresses (any form: compared without case or a trailing slash). */
  mcp: string[];
  apis: string[];
  services: string[];
  /** Own AI connections here (or, as before 0.155, only their ids). */
  conns: (string | { id: string; provider: string; name?: string; model?: string; customModels?: string[] })[];
  /** Kea's providers ({ id, label }), to name a missing one. */
  providers?: { id: string; label: string }[];
}

const key = (s: string) => String(s || '').trim().replace(/\/+$/, '').toLowerCase();
const REF = /^(mcp|api):(.+)#([^#]+)$/;
const OWN = /^own:([^:]+):./;

export function needsHere(flow: Pick<Flow, 'nodes'> & { settings?: any }, have: Have): Need[] {
  const out = new Map<string, Need>();
  const conns = have.conns.map((c) => (typeof c === 'string' ? { id: c, provider: '' } : c));
  const sets = { mcp: new Set(have.mcp.map(key)), api: new Set(have.apis.map(key)), service: new Set(have.services.map(key)), ai: new Set<string>() };
  const add = (kind: NeedKind, name: string, step: string, extra: Partial<Need> = {}) => {
    if (!name || name.includes('{{') || sets[kind].has(key(name))) return;
    const k = `${kind}|${key(name)}`;
    const n = out.get(k) || { kind, name, steps: [], ...extra };
    if (step && !n.steps.includes(step)) n.steps.push(step);
    out.set(k, n);
  };
  const brains = (v: unknown, step: string) => {
    if (typeof v === 'string') {
      const m = OWN.exec(v.trim());
      if (m) {
        const model = v.trim().slice(4 + m[1].length + 1);
        if (hasConn(conns, m[1])) return;
        const pid = splitRef(m[1]).provider;
        const pr = have.providers?.find((p) => p.id === pid);
        add('ai', m[1], step, { model, ...(pr ? { provider: pr.label } : {}) });
      }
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
  // (A choice that names its provider: which one, and its connection's name when it had one.)
  if (n.provider) {
    const label = splitRef(n.name).label;
    return `${label ? `“${label}” (${n.provider})` : n.provider}${n.model ? `, ${n.model},` : ''} isn’t connected here${where}`;
  }
  return `An AI connection from another computer${where}`;
}
