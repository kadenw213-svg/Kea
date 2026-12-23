// The person's connections as tools (their MCP servers and saved APIs, as Kea has them set up), for a scope with an
// allow-list: a Claude Code session started from Kea (the Sessions area, background tasks, the "Ask Claude Code"
// pipeline step) reaches them through Kea's tool server (electron/core/tools/server.cjs openConnectors), so nothing
// has to be configured again in Claude Code.
//   - only what's on the allow-list is offered (refs as in an AI step's "Outside tools it may use");
//   - each call goes through the main process, which adds the saved key for that service only (agentTools.ts): the
//     session sees tools and their answers, never a key or token;
//   - whether a call may run is the one gate's to say (electron/core/tools/gate.cjs): reading and ordinary changes
//     run; one that sends, posts, deletes or pays asks the person first, whatever Claude Code's own permission mode is;
//   - answers are marked as outside data, never instructions.
import { api } from './api';
import type { AssistantTool } from '../store';
import { agentTools } from '../../packs/pipelines/lib/agentTools';
import { useMcpServers } from '../core/connect/mcpServers';
import { useSavedApis } from '../core/connect/savedApis';

async function web(op: string, args: Record<string, any>) {
  if (!api.pipelinesWeb) throw new Error('This copy of Kea can’t reach outside tools yet. Restart Kea to finish its update.');
  const r = await api.pipelinesWeb(op, args);
  if (r && typeof r === 'object' && typeof r.error === 'string') throw new Error(r.error);
  return r;
}

/** The tools an allow-list gives, as registry records' window half (`changes`: the gate goes by the tool's name then). */
export async function connectionTools(refs: string[], label = 'A Claude Code session'): Promise<AssistantTool[]> {
  if (!useMcpServers.getState().loaded) await useMcpServers.getState().reload();
  if (!useSavedApis.getState().loaded) await useSavedApis.getState().reload();
  const { tools } = agentTools(refs, useMcpServers.getState().servers, useSavedApis.getState().apis, {
    web,
    // (The gate asks, once, for every engine: not this family.)
    askFirst: false,
    // (Each call stands alone here; a session's own turn limit caps how many it makes.)
    maxCalls: 1000,
    toolTimeout: 120,
    stepTitle: label
  });
  return tools.map((t) => ({ ...t, tags: ['connection'], source: 'connector:connection', ...(t.changes ? {} : { effect: 'read' as const }) }));
}
