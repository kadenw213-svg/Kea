// Pipelines: the MCP servers the person connected (Kea 0.143), so each server's tools show in the step list as blocks of
// their own ("Notion: Search pages"), each one an "Use a tool from an MCP server" step with the server, its sign-in and
// the tool already filled in. The sign-in itself is a Connection in the main process (credentials.cjs); only its name is
// here. Tools are also remembered where the step's tool chooser looks (McpToolField's list), so the step draws the tool's
// settings as a form straight away.
// Kea 0.150: kept in the profile folder (electron/core/connect/connStore.cjs), which survives updates and a cleared cache.
// localStorage stays as a quick copy for the first paint; the first time the profile has none, the servers saved here
// before 0.150 are moved over.
import { create } from 'zustand';
import { credentials } from './credentials';
import { setMarkedLookup, withSafety } from './mcpSafety';

export interface McpServerTool {
  name: string;
  title?: string;
  description: string;
  input_schema: any;
  /** Whether Kea asks first (Kea's rules, mcpSafety.ts withSafety; never the server's own claim). */
  changes: boolean;
  /** What the server said (advice only). */
  readOnlyHint?: boolean;
}
export interface McpServer {
  url: string;
  name: string;
  /** The Connection that signs in to it ('' when it needs none). */
  connection: string;
  tools: McpServerTool[];
  /** Tools the person marked safe in Kea (they run without asking first). Audit 2026-12-11: mcpSafety.ts. */
  safe?: string[];
  addedAt: number;
}

const KEY = 'kea.pipelines.mcpServers';
const TOOLS_KEY = 'kea.pipelines.mcpTools';
export const mcpKeyOf = (url: string) => String(url || '').trim().replace(/\/+$/, '').toLowerCase();
const keyOf = mcpKeyOf;
function readLocal(): McpServer[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(v) ? v.filter((s) => s && typeof s.url === 'string').map(withSafety) : [];
  } catch {
    return [];
  }
}
function writeLocal(list: McpServer[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
    // (The step's tool chooser keeps its own list per server: fill it too.)
    const all = JSON.parse(localStorage.getItem(TOOLS_KEY) || '{}') || {};
    for (const s of list) all[keyOf(s.url)] = s.tools;
    localStorage.setItem(TOOLS_KEY, JSON.stringify(all));
  } catch {}
}
/** Write to the profile; a failure is kept quiet here (the local copy still has it) and tried again on the next change. */
async function writeProfile(list: McpServer[]) {
  try {
    await credentials.storePut?.('mcpServers', list);
  } catch {}
}

export const useMcpServers = create<{ servers: McpServer[]; loaded: boolean; reload(): Promise<void>; save(s: Omit<McpServer, 'addedAt'>): void; remove(url: string): void; markSafe(url: string, tool: string, safe: boolean): void }>((set, get) => ({
  servers: readLocal(),
  loaded: false,
  reload: async () => {
    try {
      const r = await credentials.storeGet?.('mcpServers');
      if (!r || !r.ok) return;
      const local = readLocal();
      if (!r.value.exists && local.length) {
        // (Before 0.150 they were only in this window's storage: move them to the profile once.)
        await writeProfile(local);
        set({ servers: local, loaded: true });
        return;
      }
      // (Whether each tool asks first is Kea's decision, worked out again on every load: audit 2026-12-11.)
      const list = (Array.isArray(r.value.list) ? r.value.list : []).map(withSafety);
      writeLocal(list);
      set({ servers: list, loaded: true });
    } catch {}
  },
  save: (s) => {
    const prev = get().servers.find((x) => keyOf(x.url) === keyOf(s.url));
    const list = get().servers.filter((x) => keyOf(x.url) !== keyOf(s.url));
    // (The tools the person marked safe stay marked when the server's tools are looked up again.)
    const next = [...list, withSafety({ ...s, ...(s.safe || prev?.safe ? { safe: s.safe || prev?.safe } : {}), addedAt: Date.now() })];
    writeLocal(next);
    void writeProfile(next);
    set({ servers: next });
  },
  /** The person marks one of a server's tools safe in Kea (runs without asking first), or asks first again. */
  markSafe: (url, tool, safe) => {
    const next = get().servers.map((x) => {
      if (keyOf(x.url) !== keyOf(url)) return x;
      const list = new Set(x.safe || []);
      if (safe) list.add(tool);
      else list.delete(tool);
      return withSafety({ ...x, safe: [...list] });
    });
    writeLocal(next);
    void writeProfile(next);
    set({ servers: next });
  },
  remove: (url) => {
    const next = get().servers.filter((x) => keyOf(x.url) !== keyOf(url));
    writeLocal(next);
    void writeProfile(next);
    set({ servers: next });
  }
}));
// (The tools marked safe in Kea, for MCP steps in pipelines: mcpSafety.ts mcpStepChanges.)
setMarkedLookup((url) => useMcpServers.getState().servers.find((s) => keyOf(s.url) === keyOf(url))?.safe);
// (Read from the profile as soon as the window starts.)
if (typeof window !== 'undefined') void useMcpServers.getState().reload();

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
