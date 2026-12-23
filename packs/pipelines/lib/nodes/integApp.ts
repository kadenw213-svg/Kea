// Pipelines (Kea 0.138): the app's side of the other-app, MCP and Convert steps, and of "When another pipeline fails".
// The steps themselves are pure (nodes/apps.ts, mcp.ts, convert.ts); this hands them the main process's web side and
// the file system, and reports failed runs to the trigger service.
import { api } from '../../../../src/core/packs/api/api';
import { setAppWeb } from './apps';
import { setMcpWeb } from './mcp';
import { setConvertFiles } from './convert';
import { triggers } from '../triggerApi';
import type { Execution, Flow } from '../types';

async function web(op: string, args: Record<string, any>) {
  if (!api.pipelinesWeb) throw new Error('This copy of Kea can’t reach the web from pipelines yet. Restart Kea to finish its update.');
  const r = await api.pipelinesWeb(op, args);
  if (r && typeof r === 'object' && typeof r.error === 'string') throw new Error(r.error);
  return r;
}
setAppWeb(web);
setMcpWeb(web);
setConvertFiles({
  read: async (p) => (await api.readFile(p)).data,
  exists: (p) => api.fileExists(p).catch(() => false),
  write: async (p, bytes) => {
    await api.context.copyIn(p.replace(/[\\/][^\\/]*$/, ''), []).catch(() => null); // (makes the folder)
    await api.writeFile(p, bytes);
  }
});

/** The tools an MCP server offers (the step's “Find tools”). */
export const mcpTools = (a: { url: string; credential?: string; allowLocal?: boolean }) => web('mcp-tools', a) as Promise<{ server: { name: string }; tools: { name: string; title?: string; description: string; input_schema: any; changes: boolean }[] }>;

/** A real run failed: the trigger service starts the "When another pipeline fails" triggers that match. */
export async function reportFailed(a: { path: string | null; flow: Flow; exec: Execution; trigger?: string; triggered: boolean }) {
  if (!a.path || a.exec.dry || a.exec.status !== 'failed') return;
  const bad = a.flow.nodes.map((n) => [n, a.exec.nodes[n.id]] as const).find(([, r]) => r?.status === 'failed' && r.error && r.error !== 'Stopped.');
  await triggers
    .failed({ path: a.path, name: (a.path.split(/[\\/]/).pop() || a.flow.name || '').replace(/\.keaflow$/i, ''), step: bad?.[0].title || '', error: bad?.[1]?.error || '', trigger: a.trigger || a.exec.trigger || '', triggered: a.triggered, runId: a.exec.id })
    .catch(() => 0);
}
