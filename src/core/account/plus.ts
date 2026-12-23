// Kea Plus in the window: the copy of what main last said (electron/core/account/plus.cjs asks the Kea account server and keeps the
// answer; the rules are in electron/core/account/plusCore.cjs). Kea Plus, $5 a month: a supporter badge and 10 GB of Kea
// cloud. Every AI works without it, the person's own included (the rebuild's Stage 3).
//
// Also here: which AI runs Kea, as the window reads it (the one choice in Settings → AI: ai.engine, ai.model,
// ai.effort; electron/core/engine/engineChoice.cjs reads the same settings in the main process). (Kept small, with only
// the settings reader: pipelines and their tests import it. Paying, waiting and the hooks are in plusUi.ts.)
import { create } from 'zustand';
import type { PlusState } from '../../lib/api';
import { setting } from '../settings';

interface PlusStore {
  /** What main last said (null: not loaded yet, or a copy of Kea without Plus). */
  state: PlusState | null;
  busy: '' | 'checkout' | 'portal' | 'check';
  error: string;
  /** Plus just turned on: Settings → AI opens with "Connect an AI" open (OwnAiPanel reads and clears it). */
  openConnect: boolean;
}
export const usePlus = create<PlusStore>(() => ({ state: null, busy: '', error: '', openConnect: false }));

/** The words for the Get button: "Get Kea Plus — $5 a month". */
export const getPlusLabel = (s: PlusState | null) => `Get Kea Plus — ${s?.price || '$5 a month'}`;

// ---------- Which AI runs Kea ----------
export type EngineId = 'kea-account' | 'claude-code' | 'codex' | 'gemini-cli' | 'antigravity' | 'api';
export const ENGINE_IDS: EngineId[] = ['kea-account', 'claude-code', 'codex', 'gemini-cli', 'antigravity', 'api'];
/** The engines that are a program on this PC, signed in to the person's own plan (they bring their own tools and web). */
export const PROGRAMS: EngineId[] = ['claude-code', 'codex', 'gemini-cli', 'antigravity'];
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
export interface EngineChoice {
  engine: EngineId;
  /** '' : the engine's own choice ("Automatic"). On 'api': "own:<connection>:<model>". */
  model: string;
  effort: string;
}
/** The choice in a set of settings values. */
export function choiceOf(v: Record<string, unknown>): EngineChoice {
  const e = String(v['ai.engine'] || 'kea-account') as EngineId;
  const m = String(v['ai.model'] || '');
  const effort = String(v['ai.effort'] || 'medium');
  return { engine: ENGINE_IDS.includes(e) ? e : 'kea-account', model: m === 'auto' ? '' : m, effort: EFFORTS.includes(effort) ? effort : 'medium' };
}
/** The engine, model and effort chosen in Settings → AI (and the chat's picker). */
export const aiEngine = (): EngineChoice => choiceOf({ 'ai.engine': setting('ai.engine'), 'ai.model': setting('ai.model'), 'ai.effort': setting('ai.effort') });

/**
 * The four ways the window's AI features know (a pipeline step's "Which AI", School's panels):
 *   'kea'  Kea's AI through the Kea account      'plan'  a program on this PC (Claude Code, Codex, Gemini, Antigravity)
 *   'own'  an API key or a model on this PC      'api'   the person's Claude API key, named by a Claude model
 */
export type AiRoute = 'kea' | 'api' | 'plan' | 'own';
export function routeOf(c: EngineChoice, s: PlusState | null): AiRoute {
  if (c.engine === 'claude-code') return s?.claudePlan === false ? 'kea' : 'plan';
  if (PROGRAMS.includes(c.engine)) return 'plan';
  if (c.engine === 'api') return c.model.startsWith('own:') ? 'own' : 'kea';
  return 'kea';
}
/**
 * The same, for what is about Claude only (School's own AI calls, the Claude plan's usage bars and connectors):
 * 'plan' is the person's Claude plan and nothing else, 'api' a Claude key. As engineChoice.cjs route() in main.
 */
export function claudeRouteOf(c: EngineChoice, s: PlusState | null): AiRoute {
  if (c.engine === 'claude-code') return s?.claudePlan === false ? 'kea' : 'plan';
  if (c.engine === 'api') return /^own:anthropic:/.test(c.model) ? 'api' : c.model.startsWith('own:') ? 'own' : 'kea';
  return 'kea';
}
/** The AI chosen to run everything when it is an API key or a model on this PC ("own:<conn>:<model>"), else ''. */
export const ownMain = (): string => {
  const c = aiEngine();
  return c.engine === 'api' && c.model.startsWith('own:') ? c.model : '';
};
export const aiProvider = (): AiRoute => routeOf(aiEngine(), usePlus.getState().state);
/**
 * The program a 'plan' request runs on, and its model. A request that names a Claude model (a pipeline step that
 * chose one, "plan:…") is the person's Claude plan; anything else is the program chosen in Settings → AI.
 */
export function programFor(model?: string): { engine: EngineId; model: string } {
  const c = aiEngine();
  const named = !!model && model !== 'default' && model !== 'auto';
  if (c.engine !== 'claude-code' && PROGRAMS.includes(c.engine) && !named) return { engine: c.engine, model: c.model };
  return { engine: 'claude-code', model: named ? model! : c.engine === 'claude-code' ? c.model : '' };
}
