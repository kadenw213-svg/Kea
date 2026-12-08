// Pipelines: the MCP servers the person connected (Kea 0.143), kept on this PC (localStorage), so each server's tools
// show in the step list as blocks of their own ("Notion: Search pages"), each one an "Use a tool from an MCP server"
// step with the server, its sign-in and the tool already filled in. The sign-in itself is a Connection in the main
// process (credentials.cjs); only its name is here. Tools are also remembered where the step's tool chooser looks
// (McpToolField's list), so the step draws the tool's settings as a form straight away.
import { create } from 'zustand';

export interface McpServerTool {
  name: string;
  title?: string;
  description: string;
  input_schema: any;
  changes: boolean;
}
export interface McpServer {
  url: string;
  name: string;
  /** The Connection that signs in to it ('' when it needs none). */
  connection: string;
  tools: McpServerTool[];
  addedAt: number;
}

const KEY = 'kea.pipelines.mcpServers';
const TOOLS_KEY = 'kea.pipelines.mcpTools';
const keyOf = (url: string) => String(url || '').trim().replace(/\/+$/, '').toLowerCase();
function read(): McpServer[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(v) ? v.filter((s) => s && typeof s.url === 'string') : [];
  } catch {
    return [];
  }
}
function write(list: McpServer[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {}
}

export const useMcpServers = create<{ servers: McpServer[]; reload(): void; save(s: Omit<McpServer, 'addedAt'>): void; remove(url: string): void }>((set) => ({
  servers: read(),
  reload: () => set({ servers: read() }),
  save: (s) => {
    const list = read().filter((x) => keyOf(x.url) !== keyOf(s.url));
    const next = [...list, { ...s, addedAt: Date.now() }];
    write(next);
    // (The step's tool chooser keeps its own list per server: fill it too.)
    try {
      const all = JSON.parse(localStorage.getItem(TOOLS_KEY) || '{}') || {};
      all[keyOf(s.url)] = s.tools;
      localStorage.setItem(TOOLS_KEY, JSON.stringify(all));
    } catch {}
    set({ servers: next });
  },
  remove: (url) => {
    const next = read().filter((x) => keyOf(x.url) !== keyOf(url));
    write(next);
    set({ servers: next });
  }
}));

/** A tool's name in plain words: its title, else "search_pages" → "Search pages". */
export const toolLabel = (t: Pick<McpServerTool, 'name' | 'title'>) => t.title || (t.name.charAt(0).toUpperCase() + t.name.slice(1)).replace(/[_-]+/g, ' ');

/** The step a server's tool becomes: an MCP step with the server, sign-in and tool filled in. */
export function mcpToolStep(s: Pick<McpServer, 'url' | 'name' | 'connection'>, t: McpServerTool): { type: 'mcp'; title: string; config: Record<string, any> } {
  return { type: 'mcp', title: `${s.name}: ${toolLabel(t)}`.slice(0, 80), config: { url: s.url, connection: s.connection || '', tool: t.name, changes: t.changes, args: {} } };
}

/** Search the connected servers' tools (every word must appear in the server, tool name, title or description). */
export function searchMcpTools(servers: McpServer[], q: string): { server: McpServer; tool: McpServerTool }[] {
  const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
  const out: { server: McpServer; tool: McpServerTool }[] = [];
  for (const server of servers)
    for (const tool of server.tools || []) {
      const hay = `${server.name} mcp ${tool.name} ${tool.title || ''} ${tool.description || ''}`.toLowerCase();
      if (words.every((w) => hay.includes(w))) out.push({ server, tool });
    }
  return out;
}
