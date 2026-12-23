// Work: organizations on the Kea account server, and KeaS servers joined with a server pass.
import type { HubResult } from './account';

// ---------- Work mode: organizations on the Kea Hub (packs/work/main/hubOrg.cjs; types in packs/work/ui/types.ts) ----------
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
  /** An org route on the Hub (/v1/orgs..., /v1/todo...), signed in as this Kea's account. */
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

/** This module’s part of window.api. */
export interface WorkPart {
  hubOrg: HubOrgApi;
  servers: ServersApi;
  /** kea://join links opened from outside Kea (the installed Kea registers kea://). */
  work: { pendingJoin(): Promise<string | null>; onJoinLink(cb: (link: string) => void): () => void };
}
