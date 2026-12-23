// Claude Code and Codex sessions (opt-in: Settings → AI & tools → Advanced → "Claude Code and Codex sessions", off
// by default). The window's side: the calls to the main process (electron/sessions/index.cjs), and one store for the
// session list, Kea's notes on them and the sessions running now. Only this feature names "Claude Code" and "Codex";
// everywhere else in Kea it's "your Claude plan".
import { create } from 'zustand';
import { api } from './api';
import { useSettings } from '../core/settings';
import type { Project, ProjectSync, ProjectView, Run, RunPrompt, RunReport, SearchHit, SessionMeta, SessionRead, SessionsStatus, SessionSummary, StartOptions } from './sessionsCore';

export * from './sessionsCore';

type Op = 'status' | 'list' | 'search' | 'read' | 'meta' | 'synced' | 'saveCopy' | 'terminal' | 'runs' | 'start' | 'send' | 'answer' | 'stop' | 'close' | 'remove' | 'again' | 'wait' | 'projects' | 'projectSave' | 'projectRemove' | 'projectLink' | 'projectSync' | 'projectOpen' | 'trustInfo' | 'wrapUp';
declare module './api' {
  interface KeaApi {
    sessions?: (op: Op, args?: any) => Promise<any>;
    onSessions?: (cb: (kind: 'run' | 'removed' | 'prompt' | 'open', payload: any) => void) => () => void;
  }
}

export const SESSIONS_KEY = 'sessions.enabled';
/** Whether the feature is on (off by default). */
export const sessionsOn = () => useSettings.getState().values[SESSIONS_KEY] === true;
export const useSessionsOn = () => useSettings((s) => s.values[SESSIONS_KEY] === true);

const call = <T = any>(op: Op, args?: any): Promise<T> => {
  if (!api.sessions) return Promise.reject(new Error('This Kea can’t manage sessions.'));
  return api.sessions(op, args);
};
export const sessionsApi = {
  status: (fresh = false) => call<SessionsStatus>('status', { fresh }),
  list: (fresh = false) => call<{ sessions: SessionSummary[]; meta: Record<string, SessionMeta>; tags: string[]; roots: { claude: string; codex: string } }>('list', { fresh }),
  search: (q: string) => call<SearchHit[]>('search', { q }),
  read: (key: string) => call<SessionRead>('read', { key }),
  setMeta: (key: string, patch: SessionMeta) => call<SessionMeta | null>('meta', { key, patch }),
  synced: (folder: string) => call<string>('synced', { folder }),
  saveCopy: (key: string, folder: string) => call<string>('saveCopy', { key, folder }),
  terminal: (key: string) => call<boolean>('terminal', { key }),
  runs: () => call<Run[]>('runs'),
  start: (o: StartOptions) => call<Run>('start', o),
  send: (id: string, text: string) => call<Run>('send', { id, text }),
  answer: (id: string, requestId: string, decision: 'allow' | 'always' | 'deny', message?: string) => call<Run>('answer', { id, requestId, decision, message }),
  stop: (id: string) => call<boolean>('stop', { id }),
  close: (id: string) => call<boolean>('close', { id }),
  remove: (id: string) => call<boolean>('remove', { id }),
  again: (id: string) => call<Run>('again', { id }),
  wait: (id: string) => call<RunReport>('wait', { id }),
  // Projects (Kea 0.152): a folder linked to its sessions; open goes back to where you left off.
  projects: (fresh = false) => call<ProjectView[]>('projects', { fresh }),
  /** `consent`: the person agreed, in Kea's dialog on this PC, to keep the project's sessions in its folder. */
  saveProject: (project: Partial<Project>, consent = false, trustConsent = false) => call<ProjectView>('projectSave', { project, consent, trustConsent }),
  /** What "Trusted for normal work" allows and what still asks (the dialog's lists, from electron/sessions/trust.cjs). */
  trustInfo: () => call<{ allows: { id: string; label: string }[]; asks: string[] }>('trustInfo'),
  /** Ask a project session to save what it learned in the folder's notes. */
  wrapUp: (id: string) => call<Run>('wrapUp', { id }),
  removeProject: (id: string) => call<boolean>('projectRemove', { id }),
  linkProject: (id: string, key: string, on = true) => call<Project>('projectLink', { id, key, on }),
  syncProject: (id: string) => call<ProjectSync>('projectSync', { id }),
  /** `confirm`: the key of a session from another PC that the person chose to continue. */
  openProject: (id: string, terminal = false, confirm = '', brief = '') => call<{ run: Run | null; sync: ProjectSync | { error: string }; session: string; fromPc?: string; confirm?: boolean }>('projectOpen', { id, terminal, confirm, brief })
};

interface SessionsState {
  status: SessionsStatus | null;
  sessions: SessionSummary[];
  meta: Record<string, SessionMeta>;
  tags: string[];
  loading: boolean;
  loaded: boolean;
  error: string;
  runs: Record<string, Run>;
  /** What the Sessions area shows: a session's key, or a run's id. */
  selected: { key?: string; run?: string; project?: string } | null;
  view: 'projects' | 'sessions' | 'background' | 'setup';
  projects: ProjectView[];
}
export const useSessions = create<SessionsState>(() => ({ status: null, sessions: [], meta: {}, tags: [], loading: false, loaded: false, error: '', runs: {}, selected: null, view: 'projects', projects: [] }));

export async function loadProjects(fresh = false) {
  try {
    useSessions.setState({ projects: await sessionsApi.projects(fresh) });
  } catch {}
}

export async function loadSessions(fresh = false) {
  useSessions.setState({ loading: true, error: '' });
  try {
    const r = await sessionsApi.list(fresh);
    useSessions.setState({ sessions: r.sessions, meta: r.meta, tags: r.tags, loading: false, loaded: true });
  } catch (err: any) {
    useSessions.setState({ loading: false, error: String(err?.message || err) });
  }
}
export async function loadStatus(fresh = false) {
  try {
    useSessions.setState({ status: await sessionsApi.status(fresh) });
  } catch {}
}
export async function loadRuns() {
  try {
    const list = await sessionsApi.runs();
    useSessions.setState({ runs: Object.fromEntries(list.map((r) => [r.id, r])) });
  } catch {}
}
export async function saveMeta(key: string, patch: SessionMeta) {
  const m = await sessionsApi.setMeta(key, patch);
  useSessions.setState((s) => {
    const meta = { ...s.meta };
    if (m) meta[key] = m;
    else delete meta[key];
    const tags = [...new Set(Object.values(meta).flatMap((x) => x.tags || []))];
    return { meta, tags };
  });
  return m;
}

/** Pending permission prompts across every running session (the cards shown anywhere in Kea). */
export function pendingPrompts(runs: Record<string, Run>): { run: Run; prompt: RunPrompt }[] {
  return Object.values(runs).flatMap((run) => run.prompts.map((prompt) => ({ run, prompt })));
}

let wired = false;
/** Listen to the main process once (runs changing, prompts, "open this run" from a notification). */
export function wireSessions(onOpen?: (runId: string) => void) {
  if (wired || !api.onSessions) return;
  wired = true;
  api.onSessions((kind, p) => {
    if (kind === 'run') useSessions.setState((s) => ({ runs: { ...s.runs, [p.id]: p } }));
    else if (kind === 'removed')
      useSessions.setState((s) => {
        const runs = { ...s.runs };
        delete runs[p];
        return { runs, selected: s.selected?.run === p ? null : s.selected };
      });
    else if (kind === 'open') {
      useSessions.setState({ selected: { run: p.runId } });
      onOpen?.(p.runId);
    }
  });
}
