// Connections (Kea 0.133): the page's side of the saved keys, sign-ins, MCP servers and saved APIs
// (electron/core/connect/credentials.cjs and electron/pipelines/{connStore,keyServices,oauth,doctor}.cjs), typed.
import { api } from '../../lib/api';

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
export type Res<T> = { ok: true; value: T } | { ok: false; error: string };

interface CredentialBridge {
  list(): Promise<Res<Credential[]>>;
  set(input: { id?: string; name: string; kind: Credential['kind']; secret?: string | { user: string; password: string }; allowedHosts: string[] | string; headerName?: string; paramName?: string }): Promise<Res<Credential>>;
  remove(name: string): Promise<Res<boolean>>;
  oauthPresets(): Promise<Res<OAuthPreset[]>>;
  oauthConnect(input: { id?: string; name?: string; preset?: string; clientId?: string; clientSecret?: string; authUrl?: string; tokenUrl?: string; scopes?: string; allowedHosts?: string }): Promise<Res<Credential>>;
  /** Kea 0.143, paste any key (electron/core/connect/keyServices.cjs): the services Kea knows keys for. */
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
  /** Kea 0.150: MCP servers and saved APIs, kept in the profile folder (electron/core/connect/connStore.cjs). */
  storeGet(kind: 'mcpServers' | 'apis'): Promise<Res<{ list: any[]; exists: boolean }>>;
  storePut(kind: 'mcpServers' | 'apis', list: any[]): Promise<Res<any[]>>;
  /** Kea 0.150: test every saved connection (electron/core/connect/doctor.cjs). */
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
/** A ready-made "Sign in with a service" setup (electron/core/connect/oauth.cjs PRESETS). */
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
/** Connections (an older preload without them gets harmless no-ops). */
export const credentials: CredentialBridge = ((api as any).credentials || new Proxy({}, { get: () => noop })) as CredentialBridge;

/** Unwrap a { ok, value | error } answer: the value, or throw the error's plain words. */
export async function must<T>(p: Promise<Res<T>>): Promise<T> {
  const r = await p;
  if (!r) throw new Error('This Kea can’t do that yet. Update Kea.');
  if (!r.ok) throw new Error(r.error);
  return r.value;
}
