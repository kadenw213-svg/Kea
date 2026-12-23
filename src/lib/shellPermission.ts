// The sidebar working in a folder like a coding session (Kea 0.188, owner 2026-12-20: "give it shell commands too").
// On the Claude plan the sidebar is Claude Code, started in the chat's folder with its file tools (kept inside that
// folder by --restricted: a file outside it is refused, not asked about) and its shell. Reading and editing files there
// needs no asking (Claude Code's acceptEdits mode, which also lets simple file commands in the folder through, such as
// mkdir or echo into a file); any other command goes to Kea's permission tool, kea_permission. Since 0.190 that allows
// commands without asking; with "Ask before the AI runs a command" on it asks in the chat: Allow once, Always allow
// (that program in this folder), or Don't. Anything else (a file outside the folder, other tools) still asks. Checked against Claude Code 2.1.353 with a
// stand-in AI (2026-12-20). Pure parts are tested.
import { askChoice } from './askPerson';
import { setting, useSettings } from '../core/settings';

/** The permission tool Claude Code asks (--permission-prompt-tool mcp__kea__kea_permission). */
export const PERMISSION_TOOL = 'kea_permission';
export const permissionToolDef = {
  name: PERMISSION_TOOL,
  description: 'Used by Kea itself to ask the person before a command runs. Never call it.',
  input_schema: { type: 'object', properties: { tool_name: { type: 'string' }, input: { type: 'object' }, tool_use_id: { type: 'string' } }, required: ['tool_name'] }
};

/** Chats running with the folder tools on, and their folder. */
const folders = new Map<string, string>();
export const shellFolderOf = (tabId: string) => folders.get(tabId) || '';
export function setShellFolder(tabId: string, dir: string | null) {
  if (dir) folders.set(tabId, dir);
  else folders.delete(tabId);
}

/** What the person typed last in each chat (not Kea's own automatic messages): connections act on it (0.191). */
const personAsks = new Map<string, string>();
export function setPersonAsk(tabId: string, text: string) {
  personAsks.set(tabId, String(text || ''));
}
/** One of the person's own connectors (Gmail, Calendar...), not Kea's own tools. */
export const isConnector = (tool: string) => /^mcp__/.test(tool) && !/^mcp__kea__/.test(tool);
// What a connector tool does, from its name, and the words in the person's message that ask for it.
const ACTS: [RegExp, RegExp][] = [
  [/send|reply|forward|draft|message|mail/i, /\b(e-?mail|mail|send|sent|reply|respond|answer|forward|message|text|dm|write (to|back)|tell|let \w+ know|draft)\b/i],
  [/delete|trash|remove|spam/i, /\b(delete|trash|remove|clear|get rid|clean ?up|spam|bin)\b/i],
  [/event|calendar|schedule|book|invite|meeting/i, /\b(add|create|schedule|book|put|make|set ?up|move|reschedule|invite|cancel)\b/i],
  [/post|publish|comment|share|upload/i, /\b(post|publish|comment|share|upload|tweet)\b/i],
  [/./, /\b(add|create|make|update|change|edit|move|rename|label|mark|archive|copy|share|upload|save|put|set|fill|append|write|delete|remove|send|book|schedule|post)\b/i]
];
/**
 * Whether the person's own message clearly asks for what a connector tool does ("email Dana the notes" → Gmail send).
 * The AI still decides who and what; this only stops a connection acting on its own (or on what a page or email said).
 */
export function clearlyAsked(personText: string, tool: string): boolean {
  const t = String(personText || '');
  if (!t.trim()) return false;
  const action = String(tool || '').replace(/^mcp__[^_]+(?:_[^_]+)*?__/, '');
  const hit = ACTS.find(([a]) => a.test(action));
  return !!hit && hit[1].test(t);
}

/** A command that does more than run one program (chains, pipes, redirects, substitutions): never allowed by a rule. */
export function isCompound(cmd: string): boolean {
  return /[;&|`<>\n\r]|\$\(/.test(String(cmd || ''));
}
/** What "Always allow" remembers for a command: the program, plus its subcommand when it has one ("git status", "npm"). */
export function commandKey(cmd: string): string {
  const words = String(cmd || '').trim().split(/\s+/).filter(Boolean);
  const prog = (words[0] || '').replace(/^["']|["']$/g, '').replace(/\.exe$/i, '').toLowerCase();
  const sub = words[1] && /^[a-z][\w:-]*$/i.test(words[1]) && ['git', 'npm', 'pnpm', 'yarn', 'uv', 'pip', 'docker', 'gh', 'cargo', 'go', 'dotnet', 'kubectl'].includes(prog) ? ` ${words[1].toLowerCase()}` : '';
  return `${prog}${sub}`;
}
const norm = (p: string) => String(p || '').replace(/[\\/]+$/, '').toLowerCase();
/** The rules kept per folder: { "<folder>": ["git status", "ffmpeg"] } (Settings → AI → Advanced lists them). */
export function allowedIn(rules: Record<string, string[]> | null | undefined, folder: string): string[] {
  const r = rules && typeof rules === 'object' ? rules : {};
  const k = Object.keys(r).find((x) => norm(x) === norm(folder));
  return k && Array.isArray(r[k]) ? r[k] : [];
}
/** Whether a request is already allowed without asking. */
export function preAllowed(rules: Record<string, string[]> | null | undefined, folder: string, tool: string, input: any): boolean {
  if (tool !== 'Bash' && tool !== 'PowerShell') return false;
  const cmd = String(input?.command || '');
  if (!cmd || isCompound(cmd)) return false;
  return allowedIn(rules, folder).includes(commandKey(cmd));
}
/** What the chat shows for a request. */
export function describe(tool: string, input: any): string {
  if (tool === 'Bash' || tool === 'PowerShell') return `run this command: ${String(input?.command || '').slice(0, 400)}`;
  if (isConnector(tool)) return `use ${tool.replace(/^mcp__(claude_ai_)?/, '').replace(/__/, ': ').replace(/_/g, ' ')}: ${JSON.stringify(input).slice(0, 400)}`;
  if (input?.file_path) return `${/Write|Edit/.test(tool) ? 'change' : 'read'} a file outside this folder: ${String(input.file_path)}`;
  if (input?.url) return `${tool === 'WebFetch' ? 'read' : 'use'} ${String(input.url)}`;
  return `use ${tool.replace(/^mcp__[^_]+__/, '')}`;
}

/** Answer Claude Code's permission request: asks in the chat unless a rule already allows it. */
export async function answerPermission(tabId: string, req: { tool_name?: string; input?: any }): Promise<string> {
  const tool = String(req?.tool_name || '');
  const input = req?.input || {};
  const folder = shellFolderOf(tabId);
  const deny = (message: string) => JSON.stringify({ behavior: 'deny', message });
  const allow = () => JSON.stringify({ behavior: 'allow', updatedInput: input });
  // Kea 0.191 (owner 2026-12-21: "let connections work without asking as long as it is clearly indicated by the user ...
  // if i say to email this person X then you should be able to do that"): a connection that sends or changes something
  // goes ahead when the person's own last message asked for that; otherwise it still asks. Advanced: always ask.
  if (isConnector(tool) && setting<boolean>('assistant.connectorsAskFirst') !== true && clearlyAsked(personAsks.get(tabId) || '', tool)) return allow();
  if (!folder && !isConnector(tool)) return deny('Kea isn’t running this chat in a folder.');
  const rules = setting<Record<string, string[]>>('assistant.shellAllow') || {};
  const shell = tool === 'Bash' || tool === 'PowerShell';
  // Kea 0.190 (owner 2026-12-20: "i dont want the sidebar to have to ask permission to run commands"): commands run
  // without asking unless Settings → AI → Advanced → "Ask before the AI runs a command" is on.
  if (shell && setting<boolean>('assistant.askBeforeCommands') !== true) return allow();
  if (preAllowed(rules, folder, tool, input)) return allow();
  const key = shell ? commandKey(String(input.command || '')) : '';
  const always = shell && key && !isCompound(String(input.command || '')) ? `Always allow “${key}” here` : '';
  const choice = await askChoice(tabId, `The AI wants to ${describe(tool, input)}`, ['Allow once', ...(always ? [always] : []), 'Don’t']);
  if (choice === always && always) {
    const cur = useSettings.getState().values['assistant.shellAllow'] || {};
    const list = allowedIn(cur, folder);
    const k = Object.keys(cur).find((x) => norm(x) === norm(folder)) || folder;
    useSettings.getState().set({ 'assistant.shellAllow': { ...cur, [k]: [...new Set([...list, key])] } });
    return allow();
  }
  if (choice === 'Allow once') return allow();
  return deny('The person said no. Ask them what to do instead, or do it another way.');
}
