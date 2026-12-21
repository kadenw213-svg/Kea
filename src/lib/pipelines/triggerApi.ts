// Pipelines, triggers on this PC (Kea 0.133): the page's side of the trigger service (electron/pipelineTriggers.cjs)
// and of Connections (electron/credentials.cjs), typed. Kept here rather than in lib/api.ts so the pipeline code stays
// in one place.
import { api } from '../api';
import { publishedOf } from './versions';
import { parseFlow } from './format';
import type { Flow, Item } from './types';

export interface TriggerStatus {
  type: string;
  lastFired: string | null;
  nextRun: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
  note: string;
}
export interface PipelineStatus {
  known: boolean;
  active: boolean;
  missing: boolean;
  name: string;
  triggers: Record<string, TriggerStatus>;
  background: boolean;
}
export interface ActivePipeline {
  path: string;
  name: string;
  active: boolean;
  missing: boolean;
  error: string | null;
  triggers: ({ node: string; type: string; title: string } & Partial<TriggerStatus>)[];
}
export interface TriggerLogEntry {
  at: string;
  path?: string;
  name?: string;
  node?: string;
  type?: string;
  /** on, off, fired, done, failed, skipped, paused, error */
  what: string;
  text: string;
}
export interface FireEvent {
  id: string;
  path: string;
  node: string;
  type: string;
  items: Item[];
  at: string;
  /** A run sent from another of the person's PCs (type "remote"): the pipeline as it was sent, and from where. */
  flow?: string;
  from?: string;
}
export interface Credential {
  id: string;
  name: string;
  /** 'address' (Kea 0.137): a secret web address (a Slack, Discord, Teams or Zapier webhook). */
  kind: 'bearer' | 'key' | 'header' | 'basic' | 'query' | 'address' | 'oauth';
  allowedHosts: string[];
  /** A "Sign in with a service" connection: how it signs in (never its tokens or secret). */
  oauth?: { preset: string; scopes: string; builtIn: boolean; authUrl: string; tokenUrl: string; clientId: string; expiresAt: number; signInAgain: boolean };
  headerName?: string;
  paramName?: string;
  /** ****last4: the value itself never comes back to the page. */
  hint: string;
  updatedAt: number;
}
type Res<T> = { ok: true; value: T } | { ok: false; error: string };

interface TriggerBridge {
  setActive(path: string, on: boolean): Promise<Res<PipelineStatus>>;
  status(path: string): Promise<PipelineStatus>;
  list(): Promise<ActivePipeline[]>;
  log(n?: number): Promise<TriggerLogEntry[]>;
  forget(path: string): Promise<Res<boolean>>;
  sample(path: string, node: string): Promise<Item[] | null>;
  pickGoogle(kind: 'form' | 'sheet'): Promise<Res<{ id: string; name: string; questions?: string[]; tabs?: string[]; warning?: string } | null>>;
  /** Google's consent for the New email trigger: reading Gmail (with `modify`, also changing it). Kea 0.139. */
  mailAccess(modify: boolean): Promise<Res<{ read: boolean; modify: boolean }>>;
  hello(): Promise<boolean>;
  took(id: string): Promise<boolean>;
  needs(id: string, message: string, name: string): Promise<boolean>;
  finished(id: string, r: { status: string; error?: string; files?: string[] }): Promise<boolean>;
  notify(a: { title: string; body: string; path?: string }): Promise<boolean>;
  /** A real run failed: start the "When another pipeline fails" triggers that match (electron/pipelineTriggers.cjs). */
  failed(info: { path: string; name: string; step: string; error: string; trigger: string; triggered: boolean; runId: string }): Promise<number>;
  onFire(cb: (ev: FireEvent) => void): () => void;
  onChanged(cb: () => void): () => void;
  onFocus(cb: (path: string) => void): () => void;
  /** Stop a run (one sent from another PC, stopped there). Older preloads don't have it. */
  onStop?(cb: (id: string) => void): () => void;
}
interface CredentialBridge {
  list(): Promise<Res<Credential[]>>;
  set(input: { id?: string; name: string; kind: Credential['kind']; secret?: string | { user: string; password: string }; allowedHosts: string[] | string; headerName?: string; paramName?: string }): Promise<Res<Credential>>;
  remove(name: string): Promise<Res<boolean>>;
  oauthPresets(): Promise<Res<OAuthPreset[]>>;
  oauthConnect(input: { id?: string; name?: string; preset?: string; clientId?: string; clientSecret?: string; authUrl?: string; tokenUrl?: string; scopes?: string; allowedHosts?: string }): Promise<Res<Credential>>;
  /** Kea 0.143, paste any key (electron/pipelines/keyServices.cjs): the services Kea knows keys for. */
  services(): Promise<Res<KeyService[]>>;
  /** What a pasted text is: a key (and for which services), a chat webhook address, an MCP server's address. */
  recognize(text: string): Promise<Res<{ kind: 'key' | 'address' | 'mcp' | 'unknown'; candidates: { id: string; name: string; sure: boolean }[] }>>;
  /** Check the key with the service's free call and save it under the name steps look for. `pick`: say which service. */
  quickAdd(input: { secret: string; service?: string; name?: string; check?: boolean }): Promise<(Res<{ credential: Credential; service: string; checked: boolean; note: string }>) & { pick?: string[]; mcp?: boolean }>;
  /** Connect an MCP server by its address (signing in through the browser when it asks): its tools. */
  mcpConnect(input: { url: string; name?: string; key?: string; connection?: string; allowLocal?: boolean }): Promise<(Res<{ url: string; server: { name: string; version?: string }; tools: { name: string; title?: string; description: string; input_schema: any; changes: boolean }[]; connection: string; signedIn?: boolean }>) & { needsKey?: boolean }>;
  /** A short list of well-known remote MCP servers. */
  mcpKnown(): Promise<Res<{ id: string; name: string; url: string; auth: 'oauth' | 'key' | 'none'; what: string; keyService?: string }[]>>;
  /** Kea 0.150: a key for one site (a step's own API), saved only for that site. */
  addForSite(input: { name: string; secret: string; host: string; kind?: 'bearer' | 'key' | 'header' | 'query' | 'basic'; headerName?: string; paramName?: string }): Promise<Res<{ credential: Credential; service: string; checked: boolean; note: string }>>;
  /** Kea 0.150: MCP servers and saved APIs, kept in the profile folder (electron/pipelines/connStore.cjs). */
  storeGet(kind: 'mcpServers' | 'apis'): Promise<Res<{ list: any[]; exists: boolean }>>;
  storePut(kind: 'mcpServers' | 'apis', list: any[]): Promise<Res<any[]>>;
  /** Kea 0.150: test every saved connection (electron/pipelines/doctor.cjs). */
  doctor(only?: { name?: string; url?: string }): Promise<Res<DoctorResult[]>>;
}
/** One connection the doctor tested: its state in plain words, and what fixes it. */
export interface DoctorResult {
  key: string;
  group: 'keys' | 'signins' | 'webhooks' | 'mcp' | 'ai';
  name: string;
  state: 'ok' | 'problem' | 'unchecked';
  words: string;
  fix?: { kind: 'replace-key' | 'sign-in' | 'reconnect-mcp' | 'refresh-mcp' | 'open-ai' | 'retry' | 'none'; service?: string; id?: string; url?: string; getKey?: string; soft?: boolean };
  tools?: any[];
}
/** A service Kea knows keys for (no key shapes: those stay in the main process). */
export interface KeyService {
  id: string;
  name: string;
  group: 'ai' | 'create' | 'apps' | 'chat';
  /** The connection name steps look for by default ("ElevenLabs key"). */
  connName: string;
  hosts: string[];
  kind: Credential['kind'];
  /** Kea can check a key with a free call. */
  checks: boolean;
  /** Where to make a key. */
  getKey: string;
  help?: string;
  /** Kea 0.150, guided setup: the steps on the service's site, what the key looks like, which permissions to pick. */
  guide?: { steps: string[]; looks: string; perms: string };
}
/** A ready-made "Sign in with a service" setup (electron/pipelines/oauth.cjs PRESETS). */
export interface OAuthPreset {
  id: string;
  /** Where the person registers their own app for it (the social platforms, 2026-12-11). */
  setupUrl?: string;
  label: string;
  authUrl: string;
  tokenUrl: string;
  scopes: string;
  hosts: string[];
  needsSecret: boolean;
  /** Kea has its own client for it: the person only picks their account. */
  builtIn: boolean;
  help: string;
  clientHelp?: string;
}

const noop = async () => null as any;
const missingBridge = new Proxy({}, { get: (_t, k) => (k === 'onFire' || k === 'onChanged' || k === 'onFocus' ? () => () => {} : noop) });
/** The trigger service (an older preload without it gets harmless no-ops). */
export const triggers: TriggerBridge = ((api as any).pipelineTriggers || missingBridge) as TriggerBridge;
export const credentials: CredentialBridge = ((api as any).credentials || missingBridge) as CredentialBridge;

/** Unwrap a { ok, value | error } answer: the value, or throw the error's plain words. */
export async function must<T>(p: Promise<Res<T>>): Promise<T> {
  const r = await p;
  if (!r) throw new Error('This Kea can’t do that yet. Update Kea.');
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

/**
 * The version of a pipeline that triggers run (Kea 0.135): the published one (versions.ts, the .keaversions sidecar),
 * so edits stay a draft until Publish. A pipeline never published (one made before drafts existed) runs its saved file,
 * so nothing that already ran stops running.
 */
export async function publishedFlow(path: string): Promise<Flow> {
  const pub = await publishedOf(path).catch(() => null);
  if (pub) return pub;
  const f = await api.readFile(path);
  return parseFlow(f.data, path.split(/[\\/]/).pop()?.replace(/\.keaflow$/i, '') || 'Pipeline');
}

/** "3 min ago", "in 2 h" for trigger times. */
export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return '';
  const d = Date.parse(iso) - now;
  const a = Math.abs(d);
  const words = a < 45_000 ? 'a moment' : a < 3_600_000 ? `${Math.round(a / 60_000)} min` : a < 86_400_000 ? `${Math.round(a / 3_600_000)} h` : `${Math.round(a / 86_400_000)} days`;
  if (a < 45_000) return d < 0 ? 'just now' : 'in a moment';
  return d < 0 ? `${words} ago` : `in ${words}`;
}
