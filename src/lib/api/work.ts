// Work: organizations in Kea (on this PC, or on their owner's through the Kea account server). Also the KeaS servers
// joined with a server pass, which Kea cloud's sync choices and team folders still read.
import type { HubResult } from './account';

// ---------- Work mode: organizations (packs/work/main/hubOrg.cjs; types in packs/work/ui/types.ts) ----------
/** A shift or org class session for the calendar. */
export interface WorkEvent {
  id: string;
  kind: 'shift' | 'class';
  orgId: string;
  orgName: string;
  title: string;
  start: string;
  end: string;
  date: string;
  location?: string | null;
  meetingUrl?: string | null;
}
export interface HubOrgApi {
  /** An org route (/v1/orgs..., /v1/todo...), sent to the organization wherever it lives. Never payroll. */
  call<T = any>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<HubResult<T>>;
  saveCsv(orgId: string, formId: string, format?: 'sheets' | 'long'): Promise<HubResult<string | null>>;
  events(from?: string, to?: string): Promise<HubResult<{ events: WorkEvent[]; offline: boolean; at?: number }>>;
  saveIcs(from?: string, to?: string): Promise<HubResult<string | null>>;
}

// ---------- KeaS servers joined with a server pass (electron/core/connect/servers.cjs) ----------
export interface JoinedServer {
  serverId: string;
  url: string;
  name: string | null;
  joinedAt: number;
  /** The server stopped taking this account's pass ("This organization signed you out"). */
  signedOut: boolean;
  message: string | null;
  passUntil: number | null;
  /** From Work's list of organizations: the server didn't answer just now. */
  offline?: boolean;
  error?: string | null;
}
export interface ServersApi {
  list(): Promise<HubResult<JoinedServer[]>>;
  /** A join link (kea://join?s=...&c=...), or the address and code from Advanced. */
  join(a: { link?: string; address?: string; code?: string }): Promise<HubResult<{ org: any; alreadyMember?: boolean; pending?: boolean; server: JoinedServer }>>;
  again(serverId: string): Promise<HubResult<JoinedServer>>;
  remove(serverId: string): Promise<HubResult<JoinedServer[]>>;
  parse(text: string): Promise<HubResult<{ url: string | null; code: string }>>;
  onChanged(cb: () => void): () => void;
}

export interface WorkHostStatus {
  signedIn: boolean;
  connected: boolean;
  error: string | null;
  orgs: { id: string; handle: string; page: string }[];
  here: { id: string; name: string; handle: string | null }[];
}

/** This module’s part of window.api. */
export interface WorkPart {
  hubOrg: HubOrgApi;
  servers: ServersApi;
  /** kea://join links opened from outside Kea (the installed Kea registers kea://). */
  work: {
    pendingJoin(): Promise<string | null>;
    onJoinLink(cb: (link: string) => void): () => void;
    /** Organizations that live on this PC: whether their staff can reach them through the Kea account server. */
    host(): Promise<HubResult<WorkHostStatus>>;
    /** Payroll's own window for an organization on this PC. `need`: what to ask the person for first. */
    payroll: {
      status(orgId: string): Promise<HubResult<{ initialized: boolean | null; remembered?: boolean; error?: string }>>;
      open(orgId: string): Promise<HubResult<{ opened?: true; need?: 'setup' | 'unlock' }>>;
      setup(orgId: string, passphrase: string): Promise<HubResult<{ opened: true }>>;
      unlock(orgId: string, passphrase: string): Promise<HubResult<{ opened: true }>>;
    };
    /** One file with the organization in it (null: cancelled). `move`: it stops running on this PC. */
    exportOrg(orgId: string, move: boolean): Promise<HubResult<{ file: string; name: string; moved: string | null } | null>>;
    importOrg(): Promise<HubResult<{ orgId: string; name: string; payroll: boolean } | null>>;
  };
}
