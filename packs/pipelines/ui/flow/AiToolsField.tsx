// The AI step's "Outside tools it may use" (Kea 0.150): tick the MCP tools and saved-API operations the AI may call while
// it works (packs/pipelines/lib/agentTools.ts). A whole server or API at once, or single tools. Nothing connected yet: connect
// an MCP server or add an API right here, and carry on building.
import { useState } from 'react';
import { ChevronDown, ChevronRight, Network, Plug } from 'lucide-react';
import type { FieldSpec, FlowNode } from '../../lib/types';
import { toolLabel, useMcpServers } from '../../../../src/core/connect/mcpServers';
import { useSavedApis } from '../../../../src/core/connect/savedApis';
import { apiRef, mcpRef, parseRef } from '../../lib/agentTools';
import { McpPanel } from '../../../../src/components/connections/QuickConnect';
import { ApiPanel } from '../../../../src/components/connections/ApiPanel';

export function AiToolsField({ f, node, onChange }: { f: FieldSpec; node: FlowNode; onChange: (key: string, v: any) => void }) {
  const servers = useMcpServers((s) => s.servers);
  const apis = useSavedApis((s) => s.apis);
  const value: string[] = Array.isArray(node.config[f.key]) ? node.config[f.key] : [];
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState<'' | 'mcp' | 'api'>('');
  const has = (r: string) => value.includes(r);
  const set = (next: string[]) => onChange(f.key, [...new Set(next)]);
  const toggleAll = (prefix: string, all: string) => (has(all) ? set(value.filter((x) => x !== all)) : set([...value.filter((x) => !x.startsWith(prefix)), all]));
  const toggleOne = (prefix: string, all: string, one: string, every: string[]) => {
    if (has(all)) return set([...value.filter((x) => x !== all), ...every.filter((x) => x !== one)]);
    set(has(one) ? value.filter((x) => x !== one) : [...value, one]);
  };
  // (Entries for something no longer connected stay listed, so the person sees them and can take them off.)
  const gone = value.filter((r) => {
    const p = parseRef(r);
    if (!p) return false;
    return p.kind === 'mcp' ? !servers.some((s) => s.url.replace(/\/+$/, '').toLowerCase() === p.target.replace(/\/+$/, '').toLowerCase()) : !apis.some((a) => a.name.toLowerCase() === p.target.toLowerCase());
  });
  const count = (prefix: string, all: string, n: number) => (has(all) ? n : value.filter((x) => x.startsWith(prefix)).length);
  return (
    <div className="fl-aitools" data-testid="flow-ai-tools">
      {!servers.length && !apis.length && <span className="fl-help">No outside tools yet. Connect an MCP server or add an API, and the AI can use it while it works.</span>}
      {servers.map((s) => {
        const prefix = `mcp:${s.url}#`;
        const all = mcpRef(s.url);
        const every = s.tools.map((t) => mcpRef(s.url, t.name));
        const n = count(prefix, all, s.tools.length);
        const isOpen = open === all;
        return (
          <div key={s.url} className="fl-aitools-group" data-ai-tools-server={s.name}>
            <div className="fl-aitools-head">
              <button className="icon-btn sm" onClick={() => setOpen(isOpen ? null : all)} aria-label={isOpen ? 'Hide tools' : 'Show tools'}>
                {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </button>
              <label className="fl-aitools-label">
                <input type="checkbox" checked={has(all)} ref={(el) => el && (el.indeterminate = !has(all) && n > 0)} onChange={() => toggleAll(prefix, all)} />
                <Plug size={13} /> {s.name}
              </label>
              <span className="fl-help">
                {n} of {s.tools.length} tools
              </span>
            </div>
            {isOpen && (
              <div className="fl-aitools-list">
                {s.tools.map((t) => {
                  const one = mcpRef(s.url, t.name);
                  return (
                    <label key={t.name} className="fl-aitools-item" title={t.description}>
                      <input type="checkbox" checked={has(all) || has(one)} onChange={() => toggleOne(prefix, all, one, every)} />
                      <span>{toolLabel(t)}</span>
                      <span className={`qc-tag ${t.changes ? '' : 'ro'}`}>{t.changes ? 'changes things · asks first' : 'reads only'}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
      {apis.map((a) => {
        const prefix = `api:${a.name}#`;
        const all = apiRef(a.name);
        const every = a.ops.map((o) => apiRef(a.name, o.id));
        const n = count(prefix, all, a.ops.length);
        const isOpen = open === all;
        return (
          <div key={a.name} className="fl-aitools-group" data-ai-tools-api={a.name}>
            <div className="fl-aitools-head">
              <button className="icon-btn sm" onClick={() => setOpen(isOpen ? null : all)} aria-label={isOpen ? 'Hide operations' : 'Show operations'}>
                {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </button>
              <label className="fl-aitools-label">
                <input type="checkbox" checked={has(all)} ref={(el) => el && (el.indeterminate = !has(all) && n > 0)} onChange={() => toggleAll(prefix, all)} />
                <Network size={13} /> {a.name}
              </label>
              <span className="fl-help">
                {n} of {a.ops.length} operations
              </span>
            </div>
            {isOpen && (
              <div className="fl-aitools-list">
                {a.ops.map((o) => {
                  const one = apiRef(a.name, o.id);
                  return (
                    <label key={o.id} className="fl-aitools-item" title={`${o.method} ${o.path}`}>
                      <input type="checkbox" checked={has(all) || has(one)} onChange={() => toggleOne(prefix, all, one, every)} />
                      <span>{o.summary}</span>
                      <span className={`qc-tag ${o.changes ? '' : 'ro'}`}>{o.changes ? `${o.method} · asks first` : 'reads only'}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
      {gone.map((r) => (
        <div key={r} className="fl-aitools-gone">
          <span className="fl-help bad">Not connected any more: {r.replace(/^(mcp|api):/, '').replace(/#\*$/, '')}</span>
          <button className="btn link sm" onClick={() => set(value.filter((x) => x !== r))}>
            Take it off
          </button>
        </div>
      ))}
      <div className="fl-row">
        <button className={`btn sm ${adding === 'mcp' ? 'tonal' : 'ghost'}`} onClick={() => setAdding(adding === 'mcp' ? '' : 'mcp')} data-testid="ai-tools-add-mcp">
          <Plug size={13} /> Connect an MCP server
        </button>
        <button className={`btn sm ${adding === 'api' ? 'tonal' : 'ghost'}`} onClick={() => setAdding(adding === 'api' ? '' : 'api')} data-testid="ai-tools-add-api">
          <Network size={13} /> Add an API
        </button>
      </div>
      {adding === 'mcp' && <McpPanel onConnected={(url) => (set([...value, mcpRef(url)]), setAdding(''))} />}
      {adding === 'api' && <ApiPanel onSaved={(name) => (set([...value, apiRef(name)]), setAdding(''))} />}
    </div>
  );
}
