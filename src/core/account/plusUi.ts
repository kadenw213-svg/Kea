// Kea Plus in the window: following what main says, paying (Stripe Checkout in the browser), waiting for the payment,
// managing it, and the hooks for the route actually used (the store and the rules are in plus.ts).
import { api, type PlusState } from '../../lib/api';
import { openSettings, useSetting } from '../../lib/settings';
import { toast } from '../../store';
import { routeOf, usePlus, type AiRoute } from './plus';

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

/** The same in a component (re-renders when either changes). */
export function useAiProvider(): AiRoute {
  const raw = useSetting<string>('assistant.provider');
  const s = usePlus((x) => x.state);
  return routeOf(raw, s);
}
/** The person chose their own key or plan, but it's paused because Kea Plus isn't on. */
export function useOwnRoutePaused(): boolean {
  const raw = useSetting<string>('assistant.provider');
  const s = usePlus((x) => x.state);
  return (raw === 'plan' || raw === 'api') && routeOf(raw, s) === 'kea' && !!s && !s.allowed;
}
