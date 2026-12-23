// Kea's connections for Claude Code sessions started from Kea (Kea 0.152): the Sessions area, background tasks and the
// "Ask Claude Code" pipeline step can let a session use the person's MCP servers and saved APIs as Kea has them set up,
// so nothing has to be configured again in Claude Code. The session reaches them through Kea's own MCP server
// (electron/core/tools/server.cjs openConnectors, passed with --mcp-config), which hands each call to this window:
//   - only what's on the session's allow-list is offered (refs as in an AI step's "Outside tools it may use");
//   - each call goes through the main process, which adds the saved key for that service only (agentTools.ts): the
//     session sees tools and their answers, never a key or token;
//   - a tool that changes or sends things asks the person first in Kea, every time, whatever Claude Code's own
//     permission mode is;
//   - answers are marked as outside data, never instructions.
import { api } from './api';
import { ask as dialog } from '../store';
import { agentTools, type AgentTool } from './pipelines/agentTools';
import { useMcpServers } from '../core/connect/mcpServers';
import { useSavedApis } from '../core/connect/savedApis';

async function web(op: string, args: Record<string, any>) {
  if (!api.pipelinesWeb) throw new Error('This copy of Kea can’t reach outside tools yet. Restart Kea to finish its update.');
  const r = await api.pipelinesWeb(op, args);
  if (r && typeof r === 'object' && typeof r.error === 'string') throw new Error(r.error);
  return r;
}

/** Ask the person before a session's call that changes or sends things (Kea's own dialog; never answered by itself). */
async function approve(label: string, req: { message: string; approve: { rows: { key: string; title: string; fields: { label: string; value: string }[] }[] } }) {
  const rows = req.approve.rows;
  const detail = rows.map((r) => `${r.title}\n${r.fields.map((f) => `${f.label}: ${f.value}`).join('\n')}`).join('\n\n');
  const b = await dialog(`${label} wants to use one of your connections`, `${req.message.replace(/^The AI step|^AI step/, label)}\n\n${detail}`.slice(0, 4000), [
    { id: 'no', label: 'Don’t allow' },
    { id: 'yes', label: 'Allow this once', primary: true }
  ]);
  return { approval: { decisions: Object.fromEntries(rows.map((r) => [r.key, b === 'yes' ? 'approve' : 'reject'])) as Record<string, 'approve' | 'reject'> } };
}

/** The tools a session's allow-list gives (and what on it isn't connected any more). */
export async function connectorTools(refs: string[], label = 'A Claude Code session'): Promise<{ tools: AgentTool[]; missing: string[] }> {
  if (!useMcpServers.getState().loaded) await useMcpServers.getState().reload();
  if (!useSavedApis.getState().loaded) await useSavedApis.getState().reload();
  return agentTools(refs, useMcpServers.getState().servers, useSavedApis.getState().apis, {
    web,
    askFirst: true,
    ask: (r: any) => approve(label, r),
    // (Each call stands alone here; a session's own turn limit caps how many it makes.)
    maxCalls: 1000,
    toolTimeout: 120,
    stepTitle: label
  });
}

/** For the MCP server: the tools, as MCP lists them (with whether each only reads). */
export async function listConnectorTools(refs: string[], label?: string) {
  const { tools } = await connectorTools(refs, label);
  // (Whether it only reads is Kea's own decision, carried as a field: audit 2026-12-11 L3, no matching on its words.)
  return tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema, annotations: { readOnlyHint: !t.changes, destructiveHint: t.changes, openWorldHint: true } }));
}

/** For the MCP server: run one tool. { ok, text } like the editors' tools. */
export async function callConnectorTool(refs: string[], name: string, input: any, label?: string): Promise<{ ok: boolean; text: string }> {
  const { tools } = await connectorTools(refs, label);
  const t = tools.find((x) => x.name === name);
  if (!t) return { ok: false, text: `“${name}” isn’t one of the connections this session may use.` };
  try {
    const out = await t.run(input || {});
    return { ok: true, text: String(out ?? '') };
  } catch (e: any) {
    return { ok: false, text: String(e?.message || e) };
  }
}
