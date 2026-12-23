// The MCP-server step's tool chooser (Kea 0.138): "Find tools" asks the server for its tools (through the main process:
// electron/core/connect/mcpClient.cjs), lists them by name with what each does, and choosing one fills in the step's tool,
// clears its settings and notes whether the tool changes things (so "Ask me before it runs the tool" applies). The
// list is kept on this PC per server, so the settings form (SchemaForm) can draw the tool's settings without asking again.
import { useState } from 'react';
import { Loader2, Search } from 'lucide-react';
import type { FieldSpec, FlowNode } from '../../lib/types';
import { withSafety } from '../../../../src/core/packs/api/mcpSafety';
import { mcpKeyOf, useMcpServers } from '../../../../src/core/packs/api/mcpServers';

export interface McpTool {
  name: string;
  title?: string;
  description: string;
  input_schema: any;
  changes: boolean;
}
const KEY = 'kea.pipelines.mcpTools';
const read = (): Record<string, McpTool[]> => {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}') || {};
  } catch {
    return {};
  }
};
const keyOf = (url: any) => String(url || '').trim().replace(/\/+$/, '').toLowerCase();
/** The tools last found on a server (this PC). */
export const knownMcpTools = (url: any): McpTool[] | null => read()[keyOf(url)] || null;
export const knownMcpTool = (url: any, name: any) => knownMcpTools(url)?.find((t) => t.name === name);
function remember(url: string, tools: McpTool[]) {
  try {
    const all = read();
    all[keyOf(url)] = tools;
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {}
}

export function McpToolField({ node, onChange }: { f: FieldSpec; node: FlowNode; onChange: (key: string, v: any) => void }) {
  const url = String(node.config.url || '').trim();
  const [tools, setTools] = useState<McpTool[] | null>(() => knownMcpTools(url));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [server, setServer] = useState('');
  const find = async () => {
    setBusy(true);
    setErr('');
    try {
      const { mcpTools } = await import('../../lib/nodes/integApp');
      const r = await mcpTools({ url, credential: String(node.config.connection || ''), allowLocal: !!node.config.allowLocal });
      // (Whether a tool asks first is Kea's decision: the tools marked safe in Kea, or Kea's own list. Audit 2026-12-11.)
      const safe = useMcpServers.getState().servers.find((s) => mcpKeyOf(s.url) === mcpKeyOf(url))?.safe;
      const list = withSafety({ url, safe, tools: r.tools as McpTool[] }).tools as McpTool[];
      remember(url, list);
      setTools(list);
      setServer(r.server?.name || '');
    } catch (e: any) {
      setErr(String(e?.message || e));
    } finally {
      setBusy(false);
    }
  };
  const cur = tools?.find((t) => t.name === node.config.tool);
  return (
    <div className="fl-tools" data-testid="flow-mcp-tools">
      <div className="fl-row">
        <button className="btn sm tonal" onClick={find} disabled={busy || !url}>
          {busy ? <Loader2 size={14} className="spin-slow" /> : <Search size={14} />} {tools ? 'Find tools again' : 'Find tools'}
        </button>
        {server && <span className="fl-help">{server}</span>}
      </div>
      {!url && <span className="fl-help">Type the server’s address first.</span>}
      {tools && (
        <select
          className="select"
          size={Math.min(8, Math.max(3, tools.length))}
          value={String(node.config.tool || '')}
          onChange={(e) => {
            const t = tools.find((x) => x.name === e.target.value);
            onChange('*', { tool: e.target.value, args: {}, ...(t ? { changes: t.changes } : {}) });
          }}
        >
          {tools.map((t) => (
            <option key={t.name} value={t.name}>
              {t.title || t.name.replace(/[_-]/g, ' ')}
              {t.changes ? '' : ' (reads only)'}
            </option>
          ))}
        </select>
      )}
      {cur && <span className="fl-help">{cur.description.slice(0, 300)}</span>}
      {!tools && node.config.tool && <span className="fl-help">Uses “{String(node.config.tool)}”. Press Find tools to see its settings as a form.</span>}
      {err && <span className="fl-help bad">{err}</span>}
    </div>
  );
}
