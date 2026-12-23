// Kea cloud: where things sync, shared work folders, context folders and their cards, spaces.
import type { HubResult } from './account';

export type TeamAccess = 'view' | 'edit' | 'manage';
export interface TeamFolder { id: string; orgId: string; name: string; access: TeamAccess; claude: boolean; size: number; fileCount: number; updatedAt: number; here?: TeamFolderHere | null }
export interface TeamFolderGroup { org: { id: string; name: string; src: string }; folders: TeamFolder[]; canCreate: boolean; quota: { limit: number; used: number } | null; error?: string }
export interface TeamFolderHere { src: string; orgId: string; folderId: string; orgName: string; name: string; access: TeamAccess; claude: boolean; root: string; files: number; lastSync: number; lastError: string | null; gone: boolean }
export interface TeamFolderGrant { kind: 'account' | 'role' | 'org'; id?: string | null; access: TeamAccess }
export type ShareResult<T> = { ok: true; value: T } | { ok: false; error: string; status: number | null };
export interface SharePerson {
  id: string;
  name: string;
  email: string;
  access: 'view' | 'edit' | 'manage';
}

// ---------- Where your things sync (electron/core/account/syncChoice.cjs) ----------
export type SyncKind = 'kea' | 'drive' | 'folder' | 'keas' | 'off';
export interface SyncPlace {
  id: string;
  kind: SyncKind;
  /** For a drive: google, onedrive or dropbox (its logo). */
  brand?: string;
  label: string;
  detail: string;
  root: string | null;
  available: boolean;
  locked: boolean;
  why?: 'needsOnline' | 'notJoined' | 'signedOut' | 'noFolder' | 'notHere' | null;
}
export interface SyncStatus {
  choice: string;
  place: SyncPlace;
  options: SyncPlace[];
  docsRoot: string | null;
}
export interface SyncPreview {
  from: SyncPlace;
  to: SyncPlace;
  documents: number;
  classes: boolean;
  phone: boolean;
  text: string;
}
export interface SyncApi {
  status(): Promise<HubResult<SyncStatus>>;
  preview(choice: string): Promise<HubResult<SyncPreview>>;
  choose(choice: string, folder?: string): Promise<HubResult<SyncStatus & { copied: { documents: { copied: number; same: number; kept: number } | null; phone: boolean } }>>;
  pickFolder(): Promise<HubResult<string | null>>;
}

// ---------- Kea cloud: documents in the person's Kea storage (electron/core/account/keaCloud.cjs) ----------
export type KeaCloudState = 'signedOut' | 'off' | 'offline' | 'full' | 'error' | 'syncing' | 'synced' | 'drive' | 'local';
export type KeaCloudFileState = 'synced' | 'pending' | 'full' | 'local' | 'error';
export interface KeaCloudStatus {
  /** Documents can be used now (Kea cloud: signed in online; a drive: it's on this computer). */
  signedIn: boolean;
  /** Where they sync (Settings → Where your things sync). */
  place?: { id: string; kind: SyncKind; label: string; brand: string | null; why: SyncPlace['why'] };
  enabled: boolean;
  email: string | null;
  /** The folder on this PC that mirrors the person's Kea storage. */
  root: string;
  state: KeaCloudState;
  message: string | null;
  last: number | null;
  pending: number;
  files: number;
  storage: { used: number; quota: number } | null;
  /** Recent clashes: the other device's version was kept as `copy`. */
  conflicts: { rel: string; copy: string; at: number }[];
  /** Kea 0.116: files that couldn't sync and why (each is tried again; the others keep syncing). */
  problems?: { name: string; message: string; at: number }[];
}
export interface KeaCloudApi {
  status(): Promise<HubResult<KeaCloudStatus>>;
  states(paths: string[]): Promise<HubResult<Record<string, KeaCloudFileState>>>;
  /** Where a new document called `name` goes (a free name in Kea cloud's folder). */
  newPath(name: string): Promise<HubResult<string>>;
  rename(path: string, name: string): Promise<HubResult<string>>;
  remove(path: string): Promise<HubResult<boolean>>;
  syncNow(): Promise<HubResult<KeaCloudStatus>>;
  open(): Promise<HubResult<string>>;
  /** Kea 0.116: keep the file as it is on disk beside it, "(from another device)", before saving over it. */
  keepCopy?(path: string): Promise<HubResult<string | null>>;
  /** Kea 0.116: every context folder in Kea cloud, made on any device. */
  projects?(): Promise<HubResult<{ dir: string; name: string; kind: 'class' | 'work' | 'personal'; at: number }[]>>;
  /** Kea 0.116: what sync did lately. */
  log?(): Promise<HubResult<{ at: number; m: string }[]>>;
  /** Kea 0.116: files another device changed came down. Returns an unsubscribe. */
  onChanged?(fn: (p: { files: string[] }) => void): () => void;
}
/** Where a set of context cards is kept: a context folder, or one file (by its key: path or google:<id>). */
export type CardScope = { dir: string } | { file: string };

/** This module’s part of window.api. */
export interface CloudPart {
  /** Shared work folders (electron/core/account/teamFolders.cjs): an organization's folders, kept on this PC download-only. */
  teamFolders: {
    list(): Promise<TeamFolderGroup[]>;
    here(): Promise<TeamFolderHere[]>;
    create(orgId: string, name: string): Promise<TeamFolderHere>;
    open(orgId: string, folderId: string): Promise<TeamFolderHere>;
    forget(orgId: string, folderId: string): Promise<boolean>;
    update(orgId: string, folderId: string, patch: { name?: string; claude?: boolean }): Promise<{ folder: TeamFolder }>;
    remove(orgId: string, folderId: string): Promise<{ ok: true; purgeAt: number }>;
    access(orgId: string, folderId: string, grants?: TeamFolderGrant[]): Promise<{ grants: (TeamFolderGrant & { name: string; member?: boolean })[]; alwaysManage: { owners: { id: string; name: string }[]; roles: { id: string; name: string }[] } }>;
    people(orgId: string): Promise<{ members: { id: string; name: string; you: boolean }[]; roles: { id: string; name: string }[] }>;
    fileClaude(file: string, claude: boolean | null): Promise<unknown>;
    whereIs(file: string): Promise<(TeamFolderHere & { rel: string }) | null>;
    upload(file: string): Promise<{ ok?: boolean; same?: boolean; skipped?: boolean; conflict?: boolean; keptAs?: string }>;
    syncNow(): Promise<TeamFolderHere[]>;
    onNote(cb: (m: string) => void): () => void;
  };
  /** Context folders: pick files (paths only), copy them in, move one to the Recycle Bin. */
  context: {
    pickFiles(opts?: { title?: string; from?: string }): Promise<string[]>;
    copyIn(dir: string, paths: string[]): Promise<string[]>;
    trash(p: string): Promise<boolean>;
  };
  /** Sharing context folders with other Kea accounts (electron/core/vault/contextShares.cjs). */
  contextShare: {
    available(): Promise<ShareResult<boolean>>;
    preview(dir: string): Promise<ShareResult<{ shared: boolean; files: number; bytes: number; refs: number; google: string[] }>>;
    status(dir: string): Promise<ShareResult<{ shared: false } | { shared: true; orgId: string; folderId: string; root: string; people: SharePerson[] }>>;
    share(a: { dir: string; email?: string; access?: 'view' | 'edit' }): Promise<ShareResult<{ orgId: string; folderId: string; root: string; moved: boolean; skipped: string[]; people: SharePerson[] }>>;
    unshare(a: { orgId: string; folderId: string; accountId: string }): Promise<ShareResult<SharePerson[]>>;
    withMe(): Promise<ShareResult<{ orgId: string; folderId: string; name: string; owner: { id: string; name: string; email: string }; access: 'view' | 'edit'; files: number; updatedAt: number }[]>>;
    add(a: { orgId: string; folderId: string }): Promise<ShareResult<TeamFolderHere>>;
    leave(a: { orgId: string; folderId: string }): Promise<ShareResult<boolean>>;
    removeFile(file: string): Promise<ShareResult<boolean>>;
    onProgress(fn: (p: { msg: string; n: number; total: number }) => void): () => void;
  };
  sync: SyncApi;
  keaCloud: KeaCloudApi;
  /** Context cards for Kea's AI (electron/core/vault/contextCards.cjs; src/lib/contextCards.ts). Optional: an older preload has none. */
  contextCards?: {
    list(scope: CardScope): Promise<{ id: string; text: string }[]>;
    save(scope: CardScope, card: { id: string; text: string; index?: string }): Promise<boolean>;
    remove(scope: CardScope, card: { id: string; index?: string }): Promise<boolean>;
    loadMap(scope: CardScope): Promise<any>;
    saveMap(scope: CardScope, data: any): Promise<boolean>;
  };
  spaces?(op: string, args?: Record<string, any>): Promise<{ ok: true; value: any } | { ok: false; error: string }>;
}
