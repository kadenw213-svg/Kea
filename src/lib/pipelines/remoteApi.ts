// Pipelines from anywhere (Kea 0.136): the page's side of electron/pipelineRemote.cjs, typed. Webhook and Kea form
// links, and the PCs that run your pipelines while this one is off.
import { api } from '../api';

type Res<T> = { ok: true; value: T } | { ok: false; error: string };
export interface Availability {
  ok: boolean;
  /** ok | signedOut | old (the Kea account server is too old) | offline */
  state: string;
  text: string;
}
export interface HookInfo {
  available: boolean;
  state?: string;
  text?: string;
  missing?: boolean;
  id?: string;
  kind?: 'webhook' | 'kea_form';
  status?: 'active' | 'paused';
  signed?: boolean;
  queued?: number;
  running?: number;
  lastEventAt?: number | null;
  /** The full link (with its secret when this PC has it). */
  url?: string;
  hasSecret?: boolean;
  signingKey?: string | null;
}
export interface RunnerPc {
  id: string;
  name: string;
  on: boolean;
  online: boolean;
  lastSeen: number | null;
  appVersion: string | null;
}
export interface RunnersInfo {
  available: boolean;
  state?: string;
  text?: string;
  me: { id: string; name: string; on: boolean };
  list: RunnerPc[];
  lastPoll?: { at: number; error: string };
}
export interface RemoteRun {
  id: string;
  trigger: string;
  pipelineName: string;
  runner: string | null;
  status: string;
  summary: string | null;
  startedAt: number;
  finishedAt: number | null;
}

interface RemoteBridge {
  availability(): Promise<Res<Availability>>;
  /** path: the pipeline file (one in an organization's shared folder makes the trigger on the organization's server). */
  create(a: { kind: string; title: string; pipelineName?: string; config?: Record<string, any>; path?: string }): Promise<Res<{ hookId: string; kind: string; url: string; kept: boolean; orgId?: string; orgName?: string }>>;
  info(id: string): Promise<Res<HookInfo>>;
  rotate(id: string): Promise<Res<HookInfo>>;
  setSigned(id: string, on: boolean): Promise<Res<HookInfo>>;
  remove(id: string): Promise<Res<boolean>>;
  test(id: string): Promise<Res<{ ok: boolean; text: string }>>;
  runners(): Promise<Res<RunnersInfo>>;
  setRunner(on: boolean, name?: string): Promise<Res<RunnersInfo>>;
  removeRunner(id: string): Promise<Res<RunnersInfo>>;
  runs(n?: number): Promise<Res<{ runs: RemoteRun[]; waiting: number }>>;
}
const OLD_APP: Res<any> = { ok: false, error: 'Restart Kea to finish its update first.' };
const missing = new Proxy({}, { get: () => async () => OLD_APP });
/** The bridge (an older preload without it says to restart). */
export const remote: RemoteBridge = ((api as any).pipelineRemote || missing) as RemoteBridge;
