// Pipelines (audit 2026-12-11 H3): what's connected on this PC, for the AI builder's pipeline_connections tool. Names,
// kinds and addresses only, from the window's own lists: a Connection's key, hint or tokens are never read here.
import { credentials } from '../../../src/core/packs/api/credentials';
import { useSavedApis } from '../../../src/core/packs/api/savedApis';
import { useMcpServers } from '../../../src/core/packs/api/mcpServers';
import { useGenServices } from '../../../src/core/packs/api/genServices';
import type { ConnectionsInfo } from './aiTools';

export async function connectionsNow(): Promise<ConnectionsInfo> {
  let conns: ConnectionsInfo['connections'] = [];
  try {
    const r = await credentials.list();
    if (r?.ok) conns = r.value.map((c) => ({ name: c.name, kind: c.kind, hosts: (c.allowedHosts || []).slice(0, 8), ...(c.oauth ? { signIn: true, preset: c.oauth.preset, ...(c.oauth.signInAgain ? { signInAgain: true } : {}) } : {}) }));
  } catch {}
  let keyServices: ConnectionsInfo['keyServices'] = [];
  try {
    const r = await credentials.services();
    if (r?.ok) keyServices = r.value.map((k) => ({ id: k.id, checks: k.checks, kind: k.kind, hosts: k.hosts }));
  } catch {}
  const apis = useSavedApis.getState();
  if (!apis.loaded) await apis.reload().catch(() => {});
  const mcp = useMcpServers.getState();
  if (!mcp.loaded) await mcp.reload().catch(() => {});
  const gen = useGenServices.getState();
  if (!gen.loaded) await gen.reload().catch(() => {});
  return {
    connections: conns,
    keyServices,
    apis: useSavedApis.getState().apis.map((a) => ({ name: a.name, baseUrl: a.baseUrl, connection: a.connection || '', ops: (a.ops || []).map((o) => ({ id: o.id, method: o.method, path: o.path, changes: !!o.changes })) })),
    mcp: useMcpServers.getState().servers.map((s) => ({ url: s.url, name: s.name, connection: s.connection || '', tools: (s.tools || []).map((t) => ({ name: t.name, ...(t.title ? { title: t.title } : {}), changes: !!t.changes })) })),
    services: useGenServices.getState().list.map((s) => ({ name: s.name, kinds: s.kinds, connection: s.connection || '', price: { amount: s.price?.amount ?? null, unit: s.price?.unit || 'request' } }))
  };
}
