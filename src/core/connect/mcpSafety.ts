// Whether an MCP tool may run without asking the person first (audit 2026-12-11, pipelines M5 and L3). A server's own
// annotations (readOnlyHint) are the server's claim, and a malicious or compromised server can mark a tool that sends
// or deletes as read-only, so they never decide it. Kea asks before every MCP tool unless:
//   - the person marked that tool safe in Kea (Settings → Connections, the server's tool list), kept with the server
//     as `safe: [tool names]`; or
//   - it is on the small built-in list below: tools Kea checked only read, on servers Kea knows by address.
// Pure, so the main process's tests and the window share it.

/** Known servers (by exact address) and the tools on them that only read. Checked 2026-12-10 (tools/list). */
export const KNOWN_READ_ONLY: { url: string; tools: string[] }[] = [
  // DeepWiki: questions about public GitHub repositories, no sign-in.
  { url: 'https://mcp.deepwiki.com/mcp', tools: ['read_wiki_structure', 'read_wiki_contents', 'ask_question'] },
  // Cloudflare's documentation search.
  { url: 'https://docs.mcp.cloudflare.com/mcp', tools: ['search_cloudflare_documentation', 'migrate_pages_to_workers_guide'] }
];

const norm = (u: string) => String(u || '').trim().replace(/\/+$/, '').toLowerCase();

/** Whether `tool` on the server at `url` runs without asking: marked safe in Kea, or on the built-in list. */
export function mcpToolSafe(url: string, tool: string, marked: string[] = []): boolean {
  const name = String(tool || '');
  if (!name) return false;
  if (Array.isArray(marked) && marked.includes(name)) return true;
  return KNOWN_READ_ONLY.some((k) => norm(k.url) === norm(url) && k.tools.includes(name));
}

// (The tools the person marked safe, per server: mcpServers.ts registers its store here, so a pipeline loaded before
// or without the window's store still follows the rules: nothing registered means only the built-in list.)
let markedLookup: (url: string) => string[] | undefined = () => undefined;
export function setMarkedLookup(fn: (url: string) => string[] | undefined) {
  markedLookup = fn;
}

/**
 * Whether a "Use a tool from an MCP server" step asks first. Its saved `changes` can say yes (the person can always
 * ask to be asked); it can only say no when Kea's rules agree (marked safe in Kea, or the built-in list). Steps saved
 * before 2026-12-11 took `changes: false` from the server's own readOnlyHint: this is how they ask again.
 */
export function mcpStepChanges(config: { url?: unknown; tool?: unknown; changes?: unknown }, marked?: string[]): boolean {
  if (config.changes !== false) return true;
  const url = String(config.url || '');
  return !mcpToolSafe(url, String(config.tool || ''), marked ?? markedLookup(url) ?? []);
}

/** A server's tools with `changes` set by Kea's own rules (what the server said is kept only as `readOnlyHint`). */
export function withSafety<T extends { url: string; safe?: string[]; tools?: { name: string; changes?: boolean }[] }>(server: T): T {
  return { ...server, tools: (server.tools || []).map((t) => ({ ...t, changes: !mcpToolSafe(server.url, t.name, server.safe) })) };
}
