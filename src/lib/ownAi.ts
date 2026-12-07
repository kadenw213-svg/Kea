// "Your own AI" in the window (Kea 0.137): the person's own AI connections (electron/ownAi.cjs keeps them and their
// keys; the page never sees a key), the model ids pipeline steps save, and which steps can run on them.
//
// A step's model setting is one string:
//   - "default": Settings → Pipelines → Model for AI steps;
//   - a Claude model ("claude-sonnet-5-5"): the person's usual route (Kea's AI, their Anthropic key or Claude plan);
//   - "own:<connection id>:<model>": one of their own connections ("own:3f9a…:gpt-5", "own:77c1…:llama3.2:3b");
//   - "local:<key>": a model Kea downloads to this PC (localModels.ts, "local:llm/light").
// Kept here rather than in lib/api.ts, like the pipeline bridges (pipelines/triggerApi.ts).
import { create } from 'zustand';
import { api } from './api';
import { LOCAL_MODELS } from './pipelines/localModels';
import { usePlus } from './plus';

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
  name: string;
  baseUrl: string;
  defaultBase: string;
  local: boolean;
  hasKey: boolean;
  /** The key's last 4 characters ("****abcd"); never the key. */
  hint: string;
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
 * The pipeline steps that can run on any model: one request, text in and text out (JSON for Extract and Classify).
 * The AI step that works in Kea's editors, and the web steps, use Claude's tool use and web search, so they stay on
 * Claude for now.
 */
export const OWN_AI_STEPS = new Set(['ai-write', 'ai-summarize', 'ai-extract', 'ai-classify', 'compare']);
export const stepTakesAnyModel = (type?: string) => !type || OWN_AI_STEPS.has(type);
export const CLAUDE_ONLY_WHY = 'This step works in Kea’s editors (or searches the web) with tools that only Claude can use in Kea for now, so it runs on Claude.';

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

// (Kea Plus turning on or off reaches every picker at once: lib/plus.ts keeps the gate main last sent.)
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
    const c = useOwnAi.getState().connections.find((x) => x.id === p.conn);
    return c ? `${p.model} · ${c.name}` : `${p.model} (a removed connection)`;
  }
  const k = localTextModel(id);
  if (k) return `${LOCAL_MODELS.find((m) => m.key === k)?.label || k} (on this PC)`;
  return String(id || '');
}

/** One answer from one of the person's own connections (main process; the key never comes here). */
export function ownComplete(req: { id?: string; model: string; system: string; prompt: string; schema?: any; maxTokens?: number }): Promise<OwnAnswer> {
  return ownCall<OwnAnswer>('complete', req);
}
export const ownStop = (id: string) => ownCall('stop', { id }).catch(() => {});
