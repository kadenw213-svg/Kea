// Which AI runs Kea, in components: the hooks for the route actually used, and choosing it (the rules are in
// aiChoice.ts).
import { setting, useSetting, useSettings } from '../settings';
import { choiceOf, claudeRouteOf, routeOf, useClaudePlan, type AiRoute, type EngineChoice, type EngineId } from './aiChoice';

/** The engine choice in a component (re-renders when it changes). */
export function useEngineChoice(): EngineChoice {
  const engine = useSetting<string>('ai.engine');
  const model = useSetting<string>('ai.model');
  const effort = useSetting<string>('ai.effort');
  return choiceOf({ 'ai.engine': engine, 'ai.model': model, 'ai.effort': effort });
}
/** Which of the four ways AI features run (aiChoice.ts routeOf), in a component. */
export function useAiProvider(): AiRoute {
  const c = useEngineChoice();
  const s = useClaudePlan((x) => x.allowed);
  return routeOf(c, s);
}
/** The same for what is about Claude only (aiChoice.ts claudeRouteOf): 'plan' is the person's Claude plan. */
export function useClaudeRoute(): AiRoute {
  const c = useEngineChoice();
  const s = useClaudePlan((x) => x.allowed);
  return claudeRouteOf(c, s);
}
/**
 * Choose the AI that runs Kea (the picker, and the older "use my Claude plan" / "use my API key" buttons). Each
 * engine's last model is remembered (ai.models), so switching back finds it.
 */
export function chooseEngine(engine: EngineId, model?: string) {
  const kept = (setting('ai.models') as Record<string, string> | undefined) || {};
  const now = choiceOf({ 'ai.engine': setting('ai.engine'), 'ai.model': setting('ai.model') });
  const models = { ...kept, [now.engine]: now.model, ...(model !== undefined ? { [engine]: model } : {}) };
  useSettings.getState().set({ 'ai.engine': engine, 'ai.model': model !== undefined ? model : models[engine] || '', 'ai.models': models });
}
/** The older names: Kea's AI, the Claude plan, a Claude API key, another AI of the person's. */
export function chooseRoute(p: AiRoute, ownModel = '') {
  if (p === 'plan') chooseEngine('claude-code');
  else if (p === 'api') chooseEngine('api', 'own:anthropic:claude-opus-5-5');
  else if (p === 'own') chooseEngine('api', ownModel);
  else chooseEngine('kea-account');
}
