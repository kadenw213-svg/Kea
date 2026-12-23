// "Your own AI" in the window (Kea 0.137): the person's own AI connections (electron/core/engine/ownAi.cjs keeps them and their
// keys; the page never sees a key), the model ids pipeline steps save, and which steps can run on them.
//
// A step's model setting is one string:
//   - "default": Settings → Pipelines → Model for AI steps;
//   - a Claude model ("claude-sonnet-5-5"): the person's usual route (Kea's AI, their Anthropic key or Claude plan);
//   - "own:<connection id>:<model>": one of their own connections ("own:3f9a…:gpt-5", "own:77c1…:llama3.2:3b");
//   - "local:<key>": a model Kea downloads to this PC (localModels.ts, "local:llm/light").
// Kept here rather than in lib/api/, like the pipeline bridges (pipelines/triggerApi.ts).
import { create } from 'zustand';
import { api } from './api';
import { LOCAL_MODELS } from '../../packs/pipelines/lib/localModels';
import { aiProvider, ownMain, usePlus } from '../core/account/plus';
import { setting } from '../core/settings';
import { BADGE_TEXT, brainGroups, findConnIn, kindDefault, kindKey, portableBrain, portableRef, setBrainLookup, splitRef, TASK_KINDS, type BrainEnv, type ConnType } from './brains';

export interface OwnProvider {
  id: string;
  label: string;
  key: 'yes' | 'optional' | 'no';
  local: boolean;
  base: string;
  keyHelp: string;
  org: boolean;
  models: string[];
}
export interface OwnConnection {
  id: string;
  provider: string;
  providerLabel: string;
  /** Its connection type (Kea 0.147): Anthropic's API, Gemini's API, or OpenAI-compatible. */
  type?: 'anthropic' | 'gemini' | 'openai';
  name: string;
  baseUrl: string;
  defaultBase: string;
  local: boolean;
  hasKey: boolean;
  /** The key's last 4 characters ("****abcd"); never the key. */
  hint: string;
  /** Audit 2026-12-11 H4: the saved connection (Settings → Connections) whose key it uses, when it uses one. */
  credential?: string;
  /** This connection's own default model (tests use it; the picker lists it first). */
  model: string;
  customModels: string[];
  org: string;
  project: string;
  timeout: number | null;
  maxTokens: number | null;
  temperature: number | null;
  updatedAt: string;
}
export interface OwnModelList {
  models: { id: string; label: string }[];
  /** Read from the provider just now (false: Kea's built-in list). */
  live: boolean;
  error?: string;
}
export interface OwnAnswer {
  text: string;
  data: Record<string, any> | null;
  usage: { input: number; output: number };
  model: string;
  provider: string;
  connection: string;
}

type Bridge = (op: string, args?: Record<string, any>) => Promise<any>;
const bridge = (): Bridge | undefined => (api as any)?.ownAi;

/** One request to the main process; its { error } becomes a thrown Error (with .code). */
export async function ownCall<T = any>(op: string, args: Record<string, any> = {}): Promise<T> {
  const b = bridge();
  if (!b) throw new Error('This copy of Kea can’t use your own AI yet. Restart Kea to finish its update.');
  const r = await b(op, args);
  if (r && typeof r === 'object' && typeof r.error === 'string' && r.error) throw Object.assign(new Error(r.error), { code: r.code || null });
  return r as T;
}

// ---------- Model ids ----------
export const OWN = 'own:';
export const LOCAL = 'local:';
export const ownModelId = (conn: string, model: string) => `${OWN}${conn}:${model}`;
/** A connection's model as a choice that follows the person to other PCs (Kea 0.155: "own:openai:gpt-6.2-sol"). */
export const ownChoiceId = (c: Pick<OwnConnection, 'provider' | 'name' | 'providerLabel'>, model: string) => ownModelId(portableRef(c), model);
/** "own:<conn>:<model>" → its parts (the model may contain ":"), or null. */
export function parseOwnModel(id: unknown): { conn: string; model: string } | null {
  const s = String(id || '');
  if (!s.startsWith(OWN)) return null;
  const rest = s.slice(OWN.length);
  const i = rest.indexOf(':');
  if (i < 1 || i === rest.length - 1) return null;
  return { conn: rest.slice(0, i), model: rest.slice(i + 1) };
}
export const isOwnModel = (id: unknown) => !!parseOwnModel(id);
/** "local:llm/light" → "llm/light" when it's one of Kea's downloadable text models, else null. */
export function localTextModel(id: unknown): string | null {
  const s = String(id || '');
  if (!s.startsWith(LOCAL)) return null;
  const key = s.slice(LOCAL.length);
  return LOCAL_MODELS.some((m) => m.key === key && m.task === 'text') ? key : null;
}
/** A model that isn't Claude (one of the person's own, or one on this PC). */
export const notClaude = (id: unknown) => isOwnModel(id) || !!localTextModel(id);

/**
 * The pipeline steps with a "Which AI" (Kea 0.147: every AI step runs on any connected AI). What a step needs of its
 * AI (tools, web search, video) is checked per model: lib/brains.ts stepNeeds and cantDo. Web search is Claude's own
 * tool, so Search the web lists only Claude brains.
 */
export const stepTakesAnyModel = (_type?: string) => true;

// ---------- The connections, kept for the window ----------
interface OwnState {
  loaded: boolean;
  allowed: boolean;
  claudePlan: boolean;
  plusText: string;
  available: boolean;
  providers: OwnProvider[];
  connections: OwnConnection[];
  models: Record<string, OwnModelList & { loading?: boolean }>;
  problem: string;
  load(force?: boolean): Promise<void>;
  loadModels(id: string, refresh?: boolean): Promise<void>;
}
let loading: Promise<void> | null = null;
export const useOwnAi = create<OwnState>((set, get) => ({
  loaded: false,
  allowed: true,
  claudePlan: true,
  plusText: '',
  available: true,
  providers: [],
  connections: [],
  models: {},
  problem: '',
  load(force = false) {
    if (get().loaded && !force) return Promise.resolve();
    if (loading && !force) return loading;
    loading = ownCall('list')
      .then((r) => set({ loaded: true, allowed: r.allowed !== false, claudePlan: r.claudePlan !== false, plusText: String(r.plusText || ''), available: r.available !== false, providers: r.providers || [], connections: r.connections || [], problem: '' }))
      .catch((e) => set({ loaded: true, problem: String(e?.message || e) }))
      .finally(() => {
        loading = null;
      });
    return loading;
  },
  async loadModels(id, refresh = false) {
    const cur = get().models[id];
    if (cur?.loading || (cur && !refresh)) return;
    set({ models: { ...get().models, [id]: { models: cur?.models || [], live: false, loading: true } } });
    try {
      const r = await ownCall<OwnModelList>('models', { id, refresh });
      set({ models: { ...get().models, [id]: { models: r.models || [], live: !!r.live, error: r.error } } });
    } catch (e: any) {
      set({ models: { ...get().models, [id]: { models: [], live: false, error: String(e?.message || e) } } });
    }
  }
}));

// (Kea Plus turning on or off reaches every picker at once: core/account/plus.ts keeps the gate main last sent.)
usePlus.subscribe((p) => {
  if (p.state && useOwnAi.getState().allowed !== p.state.allowed) useOwnAi.setState({ allowed: p.state.allowed, claudePlan: p.state.claudePlan });
});

/** The models a connection offers in a picker: its own default, the live (or built-in) list, and names typed by hand. */
export function modelsOf(c: OwnConnection, list?: OwnModelList): { id: string; label: string }[] {
  const out = new Map<string, string>();
  if (c.model) out.set(c.model, c.model);
  for (const m of list?.models || []) out.set(m.id, m.label || m.id);
  if (!list?.models?.length) for (const m of useOwnAi.getState().providers.find((p) => p.id === c.provider)?.models || []) out.set(m, m);
  for (const m of c.customModels || []) out.set(m, m);
  return [...out].map(([id, label]) => ({ id, label }));
}

/** A model id in words: "gpt-5 · My OpenAI", "Qwen 2.5 1.5B (on this PC)"; Claude ids are left to the caller. */
export function ownModelLabel(id: unknown): string {
  const p = parseOwnModel(id);
  if (p) {
    const { connections, providers } = useOwnAi.getState();
    const c = findConnIn(connections, p.conn, p.model);
    const pr = providers.find((x) => x.id === splitRef(p.conn).provider);
    return c ? `${p.model} · ${c.name}` : pr ? `${p.model} · ${pr.label} (not connected)` : `${p.model} (a removed connection)`;
  }
  const k = localTextModel(id);
  if (k) return `${LOCAL_MODELS.find((m) => m.key === k)?.label || k} (on this PC)`;
  return String(id || '');
}

// ---------- Which AI (Kea 0.147): what's connected, for the picker and the run (lib/brains.ts) ----------
interface BrainExtras {
  planReady: boolean;
  claudeKey: boolean;
  loaded: boolean;
}
export const useBrainExtras = create<BrainExtras>(() => ({ planReady: false, claudeKey: false, loaded: false }));
let extrasAt = 0;
/** Whether the Claude plan is signed in and an Anthropic key is saved here (asked at most once a minute). */
export function loadBrainExtras(force = false) {
  if (!force && Date.now() - extrasAt < 60_000) return;
  extrasAt = Date.now();
  const a: any = api;
  Promise.all([a?.assistant?.planStatus?.().catch(() => null), a?.assistant?.status?.().catch(() => null)])
    .then(([p, s]) => useBrainExtras.setState({ planReady: !!p?.loggedIn, claudeKey: !!s?.hasKey, loaded: true }))
    .catch(() => {});
}
const connType = (c: OwnConnection): ConnType => c.type || (c.provider === 'anthropic' ? 'anthropic' : c.provider === 'gemini' ? 'gemini' : 'openai');
/** What's connected right now, as lib/brains.ts takes it. */
export function brainEnvOf(own: Pick<OwnState, 'allowed' | 'claudePlan' | 'connections' | 'models' | 'providers'>, extras: BrainExtras, o: { usual: 'kea' | 'api' | 'plan' | 'own'; ownMain?: string; signedIn: boolean; pipelineDefault: string; kinds?: Record<string, string>; flowKinds?: Record<string, string> }): BrainEnv {
  return {
    usual: o.usual,
    ownMain: o.ownMain,
    signedIn: o.signedIn,
    plusAllowed: own.allowed,
    planReady: extras.planReady,
    planAllowed: own.claudePlan,
    claudeKey: extras.claudeKey,
    connections: own.connections.map((c) => ({ id: c.id, name: c.name, provider: c.provider, providerLabel: c.providerLabel, type: connType(c), local: c.local, models: modelsOf(c, own.models[c.id]) })),
    providers: own.providers.map((p) => ({ id: p.id, label: p.label, local: p.local })),
    locals: LOCAL_MODELS.filter((m) => m.task === 'text').map((m) => ({ key: m.key, label: m.label })),
    pipelineDefault: o.pipelineDefault,
    kinds: o.kinds || kindsNow(),
    ...(o.flowKinds ? { flowKinds: o.flowKinds } : {})
  };
}
/** "Which AI does what" (Settings → Pipelines): each kind of task's AI, as set. */
export function kindsNow(): Record<string, string> {
  return Object.fromEntries(TASK_KINDS.map((k) => [k.id, String(setting(kindKey(k.id)) || 'default')]));
}
/** What's connected right now, outside React (the pipeline AI builder's pipeline_ai_choices). */
export function brainEnvNow(): BrainEnv {
  return brainEnvOf(useOwnAi.getState(), useBrainExtras.getState(), { usual: aiProvider(), ownMain: ownMain(), signedIn: usePlus.getState().state?.signedIn !== false, pipelineDefault: String(setting('pipelines.model') || 'default') });
}
/** Every AI a step can run on, in words, for the pipeline AI builder. */
export function brainChoicesNow(stepType?: string): { id: string; label: string; sub: string; about: string; provider?: string }[] {
  const env = brainEnvNow();
  return brainGroups(env, stepType).flatMap((g) => g.options.filter((o) => !o.disabled).map((o) => ({ id: o.id, label: o.label, sub: o.sub, about: [o.badges.map((b) => BADGE_TEXT[b]).join(', '), o.price].filter(Boolean).join('; '), ...(g.conn ? { provider: g.conn.provider } : {}) })));
}

// (Pure code prices and names a step's AI through this: variants.ts usageCost, usage.ts serviceOf.)
setBrainLookup(
  (raw) => {
    const p = parseOwnModel(raw);
    if (!p) return null;
    // (Not read yet, as in a run a trigger started: read it now; this answer goes by the provider's id.)
    if (!useOwnAi.getState().loaded) void useOwnAi.getState().load().catch(() => {});
    const cs = useOwnAi.getState().connections;
    const c = findConnIn(cs, p.conn, p.model);
    if (!c) {
      const pr = useOwnAi.getState().providers.find((x) => x.id === splitRef(p.conn).provider);
      return pr ? { type: pr.id === 'gemini' ? 'gemini' : pr.id === 'anthropic' ? 'anthropic' : 'openai', local: pr.local, providerLabel: pr.label, name: pr.label, provider: pr.id } : null;
    }
    return { type: connType(c), local: c.local, providerLabel: c.providerLabel, name: c.name, provider: c.provider };
  },
  (kind, flowKinds) => kindDefault(kind, { flowKinds, kinds: kindsNow(), all: String(setting('pipelines.model') || 'default') })
);

// (Pipelines opened here rewrite Which AI choices naming this PC's connections by id into the form that works on every
// PC: pipelines/format.ts upgradeFlow. Only once the connections are read; before that, choices are kept as they are.)
(globalThis as any).__keaPortableBrain = (s: string) => {
  const st = useOwnAi.getState();
  return st.loaded ? portableBrain(s, st.connections) : s;
};

/** One answer from one of the person's own connections (main process; the key never comes here). */
export function ownComplete(req: { id?: string; model: string; system: string; prompt: string; schema?: any; maxTokens?: number }): Promise<OwnAnswer> {
  return ownCall<OwnAnswer>('complete', req);
}
export const ownStop = (id: string) => ownCall('stop', { id }).catch(() => {});
