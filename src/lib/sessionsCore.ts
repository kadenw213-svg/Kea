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
  /** 'brief': what Kea told a project session at its start; 'auto': a prompt a trusted project allowed by itself. */
  t: 'user' | 'text' | 'tool' | 'note' | 'error' | 'brief' | 'auto';
  /** ('auto') The trusted kind it fell in (trust.cjs: files, kea, web, pipelines, commands). */
  cls?: string;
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
  /** A project session (2026-12-11): its folder, name and daily limit. */
  project?: { folder: string; name: string; dailyLimit: number } | null;
  /** Trusted for normal work (the person agreed): the prompts Kea allowed by itself are in `items` as 'auto'. */
  trust?: { folder: string; at: number } | null;
  autoAllowed?: number;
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
  /** Kea 0.152: the person's connections in Kea it may use (refs as in an AI step's "Outside tools it may use"). */
  connectors?: string[];
  /** Only Kea's connections: the person's own and their plugins' MCP servers stay off for this session. */
  onlyKea?: boolean;
  /** A session in a project folder: the brief Kea gathered for it (projectBrief.ts). */
  brief?: string;
}

/** Kea 0.152, Projects: a folder linked to its Claude Code sessions (electron/sessions/projects.cjs). */
export interface Project {
  id: string;
  name: string;
  folder: string;
  /** Sessions linked by hand ("claude:<id>"); every session that ran in the folder belongs too. */
  sessions: string[];
  /** The sessions' transcripts travel with the folder (.kea\sessions), the person agreed. */
  portable?: boolean;
  /** Kea's connections a session opened from the project may use. */
  connectors?: string[];
  onlyKea?: boolean;
  last?: string;
  /** 2026-12-11: what the project is for (its sessions' brief starts with it). */
  description?: string;
  /** The Claude model its sessions use ('' : Claude Code's own default; 'opus', 'sonnet', or a full id). */
  model?: string;
  /** Dollars its sessions and pipeline runs may spend in a day before everything asks again (0: no limit). */
  dailyLimit?: number;
  /** "Trusted for normal work": the person agreed in Kea's dialog (trust.cjs lists what it allows). */
  trustedWork?: { on: true; at: number } | null;
  /** Sessions brought in from the folder that this PC hasn't opened yet: { session id: the PC it came from }. */
  foreign?: Record<string, string>;
  created?: number;
  updated?: number;
}
export interface ProjectView extends Project {
  /** Where you left off: the newest of its sessions. */
  lastSession: SessionSummary | null;
  count: number;
  /** "OneDrive", "Kea cloud"…, or '' (it may still be a USB drive or a folder you copy). */
  synced: string;
  /** Session copies in the folder (.kea\sessions). */
  copies: number;
  exists: boolean;
  /** The folder is inside a git work tree. */
  git?: boolean;
  /** The last session came from the folder (this PC) and hasn't been opened here yet: the PC it came from. */
  fromPc?: string;
}
export interface ProjectSync {
  restored: string[];
  updated: string[];
  same: string[];
  kept: string[];
  conflicts: { id: string; newId: string; pc: string }[];
  copied: string[];
  skipped: { id: string; why: string }[];
}
/** A sync's outcome in plain words ('' when nothing happened). */
export function syncText(r: ProjectSync | null | undefined): string {
  if (!r) return '';
  const parts: string[] = [];
  const n = (k: number, one: string) => `${k} ${one}${k === 1 ? '' : 's'}`;
  if (r.restored.length) parts.push(`${n(r.restored.length, 'session')} brought in from the folder`);
  if (r.updated.length) parts.push(`${n(r.updated.length, 'session')} updated with work from another PC`);
  if (r.copied.length) parts.push(`${n(r.copied.length, 'session')} copied into the folder`);
  if (r.conflicts.length) parts.push(`${n(r.conflicts.length, 'session')} continued on two PCs: both kept (this PC’s as a separate session)`);
  const big = r.skipped.filter((x) => /200 MB/.test(x.why)).length;
  if (big) parts.push(`${n(big, 'session')} too big to copy (over 200 MB)`);
  return parts.join('; ');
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
