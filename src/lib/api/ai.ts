// Kea’s AI: usage, the sidebar’s engine, on-device AI, Kea’s browser and the page in front, web search, outside apps
// driving the editors.
/** The Claude plan's usage windows (from Claude Code): used is 0–1, resetsAt a timestamp in ms. */
export interface PlanUsage {
  fiveHour: { used: number; resetsAt: number | null; status: string } | null;
  week: { used: number; resetsAt: number | null; status: string } | null;
  status: string;
  at: number;
}
export interface UsageTotals {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  calls: number;
  cost: number;
}
export interface UsageSummary {
  days: number;
  total: UsageTotals;
  byFeature: Record<string, UsageTotals>;
  byModel: Record<string, UsageTotals>;
}
export type AiTier = 'light' | 'balanced' | 'best';
export interface AiSettings {
  slider: number;
  tier: AiTier;
  contextSize: number;
  maxTokens: number;
  gpu: boolean;
  gpuLayers: 'auto' | number;
  threads: number;
  temperature: number;
  keepLoaded: boolean;
  custom: boolean;
}
export interface AiModelState {
  tier: AiTier;
  label: string;
  model: string;
  license: string;
  size: number;
  minRam: number;
  blurb: string;
  installed: boolean;
  download: { status: 'downloading' | 'paused' | 'verifying' | 'done' | 'error'; received: number; total: number; error?: string } | null;
}
export interface AiHardware {
  gpu: string | false;
  gpuNames: string[];
  vramTotal: number;
  vramFree: number;
  unified: boolean;
  ramTotal: number;
  ramFree: number;
  cpuThreads: number;
  cpuName: string;
}
export interface AiState {
  hardware: AiHardware;
  settings: AiSettings;
  recommended: { slider: number; tier: AiTier; contextSize: number; maxTokens: number };
  presets: { tier: AiTier; contextSize: number; maxTokens: number }[];
  models: AiModelState[];
}
export interface AiGenerateRequest {
  system?: string;
  history?: { role: 'user' | 'assistant'; text: string }[];
  prompt: string;
  maxTokens?: number;
  temperature?: number;
  jsonSchema?: any;
}
export type AiEvent =
  | { type: 'token'; id: string; text: string }
  | { type: 'done'; id: string; text: string; tokensPerSecond?: number; aborted?: boolean }
  | { type: 'error'; id: string; message: string };
export interface AiApi {
  state(): Promise<AiState>;
  setSettings(patch: Partial<AiSettings>): Promise<AiSettings>;
  resetSettings(): Promise<AiSettings>;
  download(tier: AiTier): Promise<boolean>;
  pauseDownload(tier: AiTier): Promise<boolean>;
  deleteModel(tier: AiTier): Promise<boolean>;
  generate(req: AiGenerateRequest): Promise<string>;
  stop(id: string): Promise<boolean>;
  count(text: string): Promise<number>;
  benchmark(): Promise<{ loadMs: number; tokensPerSecond: number }>;
  onEvent(cb: (e: AiEvent) => void): () => void;
  onDownload(cb: (m: AiModelState) => void): () => void;
}

/** This module’s part of window.api. */
export interface AiPart {
  /** Approximate Claude usage on this PC (electron/core/governor/usageTally.cjs). */
  usage: {
    summary(days: number): Promise<UsageSummary>;
    /** `call`: the run's labels for the per-call report on the person's own plan (Kea 0.126). */
    add(a: { feature: string; ev?: any; byModel?: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }>; model?: string; tools?: string[]; calls?: number; call?: { feature?: string; reason?: string; conv?: string; kind?: string; shape?: Record<string, any> } }): Promise<boolean>;
    forget(): Promise<{ ok: boolean; deleted?: number; error?: string }>;
  };
  /** Other apps using Kea (electron/core/tools/server.cjs): the Settings "Connect an app" surface and its activity feed. */
  control: {
    status(): Promise<{ enabled: boolean; url: string | null; clients: { id: string; name: string; createdAt: string; lastUsed: string | null }[] }>;
    setEnabled(on: boolean): Promise<{ enabled: boolean; url: string | null }>;
    addClient(name: string): Promise<{ id: string; name: string; config: string; configStdio: string }>;
    revokeClient(id: string): Promise<boolean>;
    onActivity(cb: (ev: { client: string; kind: string; name?: string; ok?: boolean; active: boolean }) => void): () => void;
  };
  /** One model call and the Claude key as a connection (electron/core/engine/turn.cjs), Claude Code's sign-in and usage (claudeCodeEngine.cjs), the window's picture (adapter.cjs). Conversations run through api.aiEngine. */
  assistant: {
    status(): Promise<{ hasKey: boolean; hint: string; models: string[] }>;
    setKey(key: string): Promise<{ ok: boolean; error?: string }>;
    /** A thumbs up or down on an answer or lesson (Research; Kea's AI only). */
    rate(r: { conv: string; feature: string; rating: 1 | -1 | 0; reason?: string }): Promise<boolean>;
    send(id: string, req: { via?: 'kea' | 'api' | 'own'; kind?: 'panel' | 'teach' | 'mark' | 'questions' | 'steps' | 'other'; tags?: { feature?: string; reason?: string; conv?: string }; model: string; effort: string; system: string; messages: unknown[]; tools: unknown[] }): Promise<{ content?: any[]; stop_reason?: string; usage?: any; model?: string; error?: string; code?: string | null; retryAt?: number | null; stopped?: boolean; retry?: boolean }>;
    stop(id: string): Promise<boolean>;
    capture(rect: { x: number; y: number; width: number; height: number }): Promise<{ dataUrl: string; width: number; height: number }>;
    onEvent(cb: (ev: { id: string; type: 'text' | 'thinking' | 'tool'; text?: string; name?: string }) => void): () => void;
    planStatus(): Promise<{ installed: boolean; loggedIn: boolean; email: string; plan: string; method: string }>;
    planSignIn(): Promise<{ loggedIn: boolean; email?: string; command?: string }>;
    planUsage(): Promise<PlanUsage | null>;
    planUsageRefresh(): Promise<PlanUsage | null>;
    /** The person's own Claude connectors found on this PC (Settings → AI, Advanced): names only. */
    connectors?(): Promise<{ on: boolean; checkedAt: number | null; connectors: { name: string; id: string; scope: 'user' | 'claude.ai' | 'folder'; folder?: string; status?: string; usable: boolean; off: boolean }[] }>;
    onPlanUsage(cb: (u: PlanUsage) => void): () => void;
  };
  ai: AiApi;
  tools: import('./tools').ToolsApi;
  aiEngine: import('./tools').EngineApi;
  keaBrowser?(op: string, args?: Record<string, any>): Promise<{ ok: true; value: any } | { ok: false; error: string }>;
  freeSearch?(query: string, o?: { count?: number; sites?: string[] }): Promise<{ ok: true; value: { title: string; url: string; snippet: string }[] } | { ok: false; error: string }>;
}
