// Organization pipelines (Kea 0.138): the page's side of packs/work/main/orgPipelines.cjs, typed. Runner PCs per organization
// (one main, one backup) and approving pipeline changes that use saved connections.
import { api } from '../../../src/core/packs/api/api';

type Res<T> = { ok: true; value: T } | { ok: false; error: string };
export interface OrgRunner {
  id: string;
  name: string;
  role: 'main' | 'backup';
  accountName: string | null;
  lastSeen: number | null;
  appVersion: string | null;
  online: boolean;
}
export interface OrgPipelineChange {
  what: 'added' | 'removed' | 'changed';
  title: string;
  type: string;
}
export interface OrgPipeline {
  id: string;
  name: string;
  path: string;
  sha256: string;
  connections: string[];
  changedByName: string | null;
  changedAt: number | null;
  needsApproval: boolean;
  changes: OrgPipelineChange[];
}
export interface OrgPipelinesInfo {
  org: { id: string; name: string };
  available: boolean;
  state?: string;
  text?: string;
  can?: { view: boolean; run: boolean; edit: boolean; runner: boolean; notify: boolean };
  runners?: OrgRunner[];
  settings?: { backupAfterMin: number };
  /** Changes waiting for approval. */
  pipelines?: OrgPipeline[];
  waiting?: number;
  /** This PC's role for the organization. */
  role?: 'main' | 'backup' | null;
}
interface OrgBridge {
  overview(): Promise<Res<{ orgs: OrgPipelinesInfo[]; me: { id: string; name: string } }>>;
  setRole(orgId: string, role: 'main' | 'backup' | null): Promise<Res<any>>;
  setBackupAfter(orgId: string, minutes: number): Promise<Res<any>>;
  approve(orgId: string, pipelineId: string, sha: string): Promise<Res<any>>;
  status(): Promise<Res<Record<string, { at: number; error: string; active?: boolean; takeover?: boolean; role?: string }>>>;
}
const OLD_APP: Res<any> = { ok: false, error: 'Restart Kea to finish its update first.' };
const missing = new Proxy({}, { get: () => async () => OLD_APP });
export const orgPipelines: OrgBridge = ((api as any).orgPipelines || missing) as OrgBridge;
