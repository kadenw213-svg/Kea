// The banner a pipeline shows when it was made on another computer and uses things this one doesn't have (M7, audit
// 2026-12-11; what counts: lib/pipelines/needsHere.ts). Each line says what's missing and has its Connect button:
// an MCP server connects right here (ConnectInPlace's McpConnect); saved APIs and generation services open Settings →
// Connections; an AI connection opens Settings → AI. It hides once everything is there, or when closed.
import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Plug, X } from 'lucide-react';
import type { Flow } from '../../lib/pipelines/types';
import { needsHere, needText, type Need } from '../../lib/pipelines/needsHere';
import { useMcpServers } from '../../lib/pipelines/mcpServers';
import { useSavedApis } from '../../lib/pipelines/savedApis';
import { useGenServices } from '../../lib/pipelines/genServices';
import { useOwnAi } from '../../lib/ownAi';
import { openSettings } from '../../lib/settings';
import { McpConnect } from '../../components/connections/ConnectInPlace';

export function NeedsHere({ flow }: { flow: Flow }) {
  const mcp = useMcpServers();
  const apis = useSavedApis();
  const gen = useGenServices();
  const own = useOwnAi();
  const [closed, setClosed] = useState(false);
  const [open, setOpen] = useState('');
  const [all, setAll] = useState(false);
  useEffect(() => {
    if (!mcp.loaded) void mcp.reload().catch(() => {});
    if (!apis.loaded) void apis.reload().catch(() => {});
    if (!gen.loaded) void gen.reload().catch(() => {});
    if (!own.loaded) void own.load().catch(() => {});
  }, []);
  const ready = mcp.loaded && apis.loaded && gen.loaded && own.loaded;
  const needs = useMemo(
    () => (ready ? needsHere(flow, { mcp: mcp.servers.map((s) => s.url), apis: apis.apis.map((a) => a.name), services: gen.list.map((s) => s.name), conns: own.connections, providers: own.providers }) : []),
    [ready, flow, mcp.servers, apis.apis, gen.list, own.connections, own.providers]
  );
  if (closed || !needs.length) return null;
  const connect = (n: Need) => (n.kind === 'ai' ? openSettings('assistant') : openSettings('connections'));
  return (
    <div className="flow-needs" role="status" data-testid="flow-needs">
      <AlertTriangle size={16} className="flow-needs-icon" />
      <div className="flow-needs-body">
        <b>This pipeline uses {needs.length === 1 ? 'something that isn’t' : `${needs.length} things that aren’t`} set up on this computer.</b>
        <span className="muted"> Its steps that need {needs.length === 1 ? 'it' : 'them'} stop with this note until {needs.length === 1 ? 'it’s' : 'they’re'} connected here.</span>
        <ul>
          {/* (Two lines at most each, and the first two of a long list: five long lines pushed the canvas down by a
              third of a small window. UI audit 2026-12-11.) */}
          {(all || needs.length <= 3 ? needs : needs.slice(0, 2)).map((n) => {
            const id = `${n.kind}|${n.name}`;
            return (
              <li key={id}>
                <span className="flow-needs-text" title={needText(n)}>
                  {needText(n)}
                </span>
                {n.kind === 'mcp' ? (
                  open === id ? (
                    <McpConnect url={n.name} connection="" onConnected={() => setOpen('')} />
                  ) : (
                    <button className="btn sm" onClick={() => setOpen(id)}>
                      <Plug size={13} /> Connect
                    </button>
                  )
                ) : (
                  <button className="btn sm" onClick={() => connect(n)}>
                    <Plug size={13} /> {n.kind === 'ai' ? 'Choose or connect an AI' : 'Connect'}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        {!all && needs.length > 3 && (
          <button className="link-btn flow-needs-more" onClick={() => setAll(true)} data-testid="flow-needs-more">
            Show the other {needs.length - 2}
          </button>
        )}
      </div>
      <button className="icon-btn sm" title="Hide this note" onClick={() => setClosed(true)}>
        <X size={14} />
      </button>
    </div>
  );
}
