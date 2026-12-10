// Claude Code and Codex sessions (opt-in, Settings → AI & tools → Advanced): the shapes the main process sends
// (electron/sessions/*.cjs) and the pure helpers the Sessions area uses (grouping by folder, names, times, tokens).
// No app imports, so tests bundle it directly.

export type Cli = 'claude' | 'codex';

export interface SessionSummary {
  key: string;
  cli: Cli;
  id: string;
  folder: string;
  start: number;
  last: number;
  title: string;
  firstPrompt: string;
  lastPrompt: string;
  messages: number;
  prompts: number;
  model: string;
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
  files: string[];
  branch: string;
  version: string;
  entrypoint: string;
  size: number;
  /** One of Kea's own runs (its Claude tab, class scans, test runs): hidden unless asked for. */
  kea: boolean;
}
export interface SessionMeta {
  name?: string;
  description?: string;
  tags?: string[];
  folder?: string;
  updated?: number;
}
export interface ReadTool {
  id?: string;
  name: string;
  summary: string;
  input: string;
  result: string;
  error?: boolean;
}
export interface ReadMessage {
  role: 'user' | 'assistant';
  text: string;
  tools?: ReadTool[];
  time: number;
  model?: string;
}
export interface SessionRead {
  title: string;
  messages: ReadMessage[];
  truncated: number;
  files: { path: string; edits: number }[];
}
export interface SearchHit {
  key: string;
  where: '' | 'name' | 'details' | 'content';
  snippet: string;
}
export interface CliState {
  installed: boolean;
  loggedIn: boolean;
  version: string;
  account?: string;
  plan?: string;
  method: string;
  help: string;
}
export interface SessionsStatus {
  claude: CliState;
  codex: CliState;
}
export interface RunItem {
  t: 'user' | 'text' | 'tool' | 'note' | 'error';
  text?: string;
  id?: string;
  name?: string;
  summary?: string;
  result?: string;
  error?: boolean;
  time: number;
}
export interface RunPrompt {
  requestId: string;
  tool: string;
  summary: string;
  detail: string;
  suggestions: unknown[];
  reason: string;
  time: number;
}
export type RunStatus = 'queued' | 'starting' | 'working' | 'asking' | 'idle' | 'done' | 'failed' | 'stopped';
export interface Run {
  id: string;
  kind: 'chat' | 'background' | 'pipeline';
  cli: Cli;
  name: string;
  folder: string;
  task: string;
  sessionId: string;
  model: string;
  mode: string;
  sandbox: string;
  allowedTools: string;
  maxTurns: number;
  budget: number;
  status: RunStatus;
  busy: boolean;
  created: number;
  started: number;
  ended: number;
  items: RunItem[];
  prompts: RunPrompt[];
  currentTool: string;
  files: string[];
  usage: { input: number; output: number; cacheRead: number; cacheWrite: number; cost: number; turns: number };
  text: string;
  error: string;
  liveModel?: string;
  liveMode?: string;
  source?: string;
}
export interface RunReport {
  id: string;
  status: RunStatus;
  ok: boolean;
  text: string;
  files: string[];
  usage: Run['usage'];
  sessionId: string;
  error: string;
  folder: string;
  cli: Cli;
}
export interface StartOptions {
  kind: 'chat' | 'background' | 'pipeline';
  cli: Cli;
  folder: string;
  prompt?: string;
  resume?: string;
  model?: string;
  mode?: string;
  sandbox?: string;
  allowedTools?: string;
  maxTurns?: number;
  budget?: number;
  name?: string;
}

export const CLI_NAME: Record<Cli, string> = { claude: 'Claude Code', codex: 'Codex' };

/** Claude Code's permission modes as the person picks them ('' = their own Claude Code settings decide). */
export const CLAUDE_MODES: { value: string; label: string; warn?: string }[] = [
  { value: '', label: 'Ask me (your Claude Code settings decide)' },
  { value: 'acceptEdits', label: 'Accept file edits without asking' },
  { value: 'plan', label: 'Plan only (no changes)' },
  { value: 'auto', label: 'Auto (Claude Code decides what’s safe)', warn: 'Claude Code decides by itself which actions are safe enough to run without asking you.' },
  { value: 'dontAsk', label: 'Don’t ask (refuse anything not allowed)' },
  { value: 'bypassPermissions', label: 'Skip all permission checks', warn: 'Claude Code will run any command and change any file without asking, including deleting files. Use it only in a folder you can afford to lose, or a throwaway copy.' }
];
export const CODEX_SANDBOXES: { value: string; label: string; warn?: string }[] = [
  { value: 'read-only', label: 'Read only (Codex can look, not change)' },
  { value: 'workspace-write', label: 'Can change files in this folder' },
  { value: 'danger-full-access', label: 'Full access (no sandbox)', warn: 'Codex will run any command anywhere on this PC without a sandbox and without asking. Use it only in a throwaway copy.' }
];
export const modeWarning = (cli: Cli, mode: string) => (cli === 'codex' ? CODEX_SANDBOXES : CLAUDE_MODES).find((m) => m.value === mode)?.warn || '';

/** What a session is called: the name you gave it, else the tool's title, else its first prompt. */
export function sessionName(s: Pick<SessionSummary, 'title' | 'firstPrompt' | 'id'>, m?: SessionMeta): string {
  return (m?.name || s.title || s.firstPrompt || `Session ${s.id.slice(0, 8)}`).trim();
}

/** The folder a session belongs to: the one you linked it to, else the one it ran in. */
export const folderOf = (s: Pick<SessionSummary, 'folder'>, m?: SessionMeta) => m?.folder || s.folder || '';
const norm = (f: string) => f.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();

export interface FolderGroup {
  folder: string;
  label: string;
  sessions: SessionSummary[];
  last: number;
  linked: number;
}
/** Sessions grouped by folder, the most recently used folder first (same folder however it's written). */
export function groupByFolder(list: SessionSummary[], meta: Record<string, SessionMeta>): FolderGroup[] {
  const groups = new Map<string, FolderGroup>();
  for (const s of list) {
    const m = meta[s.key];
    const f = folderOf(s, m);
    const k = norm(f) || '(no folder)';
    let g = groups.get(k);
    if (!g) {
      g = { folder: f, label: folderLabel(f), sessions: [], last: 0, linked: 0 };
      groups.set(k, g);
    }
    g.sessions.push(s);
    g.last = Math.max(g.last, s.last);
    if (m?.folder) g.linked++;
  }
  for (const g of groups.values()) g.sessions.sort((a, b) => b.last - a.last);
  return [...groups.values()].sort((a, b) => b.last - a.last);
}
/** A folder's short name with its parent ("repos\Kea"), or "No folder". */
export function folderLabel(f: string): string {
  if (!f) return 'No folder';
  const parts = f.split(/[\\/]+/).filter(Boolean);
  return parts.length > 1 ? parts.slice(-2).join('\\') : parts[0] || f;
}

/** Filter: which tools, Kea's own runs or not, and a tag. */
export function filterSessions(list: SessionSummary[], meta: Record<string, SessionMeta>, o: { cli?: Cli | ''; keaRuns?: boolean; tag?: string }): SessionSummary[] {
  return list.filter((s) => (!o.cli || s.cli === o.cli) && (o.keaRuns || !s.kea || !!meta[s.key]) && (!o.tag || (meta[s.key]?.tags || []).includes(o.tag)));
}

export function tokensText(t: { input: number; output: number; cacheRead: number; cacheWrite: number }): string {
  const total = t.input + t.output + t.cacheRead + t.cacheWrite;
  if (!total) return '';
  return `${compact(total)} tokens`;
}
export function compact(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e4) return `${Math.round(n / 1e3)}k`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}k`;
  return String(n);
}
/** "just now", "5 min ago", "Tue 14:02", "Nov 3". */
export function whenText(t: number, now = Date.now()): string {
  if (!t) return '';
  const d = now - t;
  if (d < 60000) return 'just now';
  if (d < 3600000) return `${Math.round(d / 60000)} min ago`;
  const a = new Date(t);
  if (d < 86400000 * 6) return a.toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  return a.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(new Date(now).getFullYear() !== a.getFullYear() ? { year: 'numeric' } : {}) });
}
export const shortModel = (m: string) => m.replace(/^claude-/, '').replace(/-\d{8}$/, '');

export const RUN_LABEL: Record<RunStatus, string> = { queued: 'Waiting in the queue', starting: 'Starting', working: 'Working', asking: 'Needs your permission', idle: 'Ready', done: 'Done', failed: 'Failed', stopped: 'Stopped' };
export const runEnded = (r: Pick<Run, 'status'>) => r.status === 'done' || r.status === 'failed' || r.status === 'stopped';
