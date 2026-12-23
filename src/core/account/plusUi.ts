// Kea Plus in the window: following what main says, paying (Stripe Checkout in the browser), waiting for the payment,
// managing it, and the hooks for the route actually used (the store and the rules are in plus.ts).
import { api, type PlusState } from '../../lib/api';
import { openSettings, setting, useSetting, useSettings } from '../settings';
import { toast } from '../../store';
import { choiceOf, claudeRouteOf, routeOf, usePlus, type AiRoute, type EngineChoice, type EngineId } from './plus';

/** Plus turned on while Kea waited for the payment: say so, and go straight to setting up their own AI. */
function turnedOn() {
  toast('Kea Plus is on', 'success');
  usePlus.setState({ openConnect: true });
  openSettings('assistant');
}

function apply(s: PlusState) {
  const prev = usePlus.getState().state;
  usePlus.setState({ state: s });
  if (prev?.waiting && !s.waiting && s.lastWait === 'active' && s.active) turnedOn();
}

/** What Kea kept (at once), or after asking the server (`refresh`). */
export async function loadPlus(refresh = false) {
  const b = api.plus;
  if (!b) return;
  if (refresh) usePlus.setState({ busy: 'check', error: '' });
  try {
    const r = await b.status({ refresh });
    if (r.ok) apply(r.value);
    else if (refresh) usePlus.setState({ error: r.error });
  } catch {}
  if (refresh) usePlus.setState({ busy: '' });
}

let watching = false;
/** Once, at start (AccountWatch): keeps the window's copy current. */
export function watchPlus() {
  if (watching || !api.plus) return;
  watching = true;
  api.plus.onChanged((s) => apply(s));
  // (Signing in or out changes the gate at once; the server is asked by main.)
  api.hub?.onChanged?.(() => void loadPlus());
  loadPlus();
}

/** "Get Kea Plus": Stripe Checkout in the browser; this page then waits for the payment. */
export async function checkoutPlus() {
  const b = api.plus;
  if (!b) return;
  usePlus.setState({ busy: 'checkout', error: '' });
  try {
    const r = await b.checkout();
    if (!r.ok) usePlus.setState({ error: r.error });
    else {
      apply(r.value.state);
      if (r.value.already) {
        toast('Kea Plus is already on for this account', 'success');
        usePlus.setState({ openConnect: true });
        openSettings('assistant');
      }
    }
  } catch (e: any) {
    usePlus.setState({ error: String(e?.message || e) });
  }
  usePlus.setState({ busy: '' });
}

/** "Manage or cancel": Stripe's billing page in the browser. */
export async function portalPlus() {
  const b = api.plus;
  if (!b) return;
  usePlus.setState({ busy: 'portal', error: '' });
  try {
    const r = await b.portal();
    if (!r.ok) usePlus.setState({ error: r.error });
  } catch (e: any) {
    usePlus.setState({ error: String(e?.message || e) });
  }
  usePlus.setState({ busy: '' });
}

export async function cancelPlusWait() {
  const r = await api.plus?.cancelWait().catch(() => null);
  if (r?.ok) apply(r.value);
}

/** The engine choice in a component (re-renders when it changes). */
export function useEngineChoice(): EngineChoice {
  const engine = useSetting<string>('ai.engine');
  const model = useSetting<string>('ai.model');
  const effort = useSetting<string>('ai.effort');
  return choiceOf({ 'ai.engine': engine, 'ai.model': model, 'ai.effort': effort });
}
/** Which of the four ways AI features run (plus.ts routeOf), in a component. */
export function useAiProvider(): AiRoute {
  const c = useEngineChoice();
  const s = usePlus((x) => x.state);
  return routeOf(c, s);
}
/** The same for what is about Claude only (plus.ts claudeRouteOf): 'plan' is the person's Claude plan. */
export function useClaudeRoute(): AiRoute {
  const c = useEngineChoice();
  const s = usePlus((x) => x.state);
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
