// Kea Plus in the window: the copy of what main last said (electron/core/account/plus.cjs asks the Kea account server and keeps the
// answer; the rules are in electron/core/account/plusCore.cjs), and which AI route is really used. Kea Plus, $5 a month: connect
// your own AI of any kind, a supporter badge, and 10 GB of Kea cloud. Kea's own AI stays free for everyone, and nothing
// else is locked. (Kept small, with only the settings reader: pipelines and their tests import it. Paying, waiting and
// the hooks are in plusUi.ts.)
//
// With your own key or Claude plan chosen in Settings → AI but no Kea Plus, AI features run on Kea's AI instead
// (aiProvider), the same as the main process does (scholar/claudeRoute.cjs provider()), so the sidebar, Scholar and
// pipelines keep working instead of failing.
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

// ---------- Which AI route is really used ----------
export type AiRoute = 'kea' | 'api' | 'plan' | 'own';
/**
 * Settings → AI → Run AI features on, as it runs now: your own key, plan or other AI only while Kea Plus allows it.
 * 'own' (Kea 0.186, the owner 2026-12-20: "work with any AI with no Claude connected at all"): one of the person's own
 * AI connections (OpenAI, Gemini, any OpenAI-compatible, a model on this PC) runs everything, `assistant.ownModel`.
 */
export function routeOf(raw: unknown, s: PlusState | null, own = ''): AiRoute {
  if (raw === 'own') return own && s?.allowed !== false ? 'own' : 'kea';
  const p: AiRoute = raw === 'plan' || raw === 'api' ? raw : 'kea';
  if (p === 'kea' || !s) return p;
  if (!s.allowed) return 'kea';
  if (p === 'plan' && s.claudePlan === false) return 'kea';
  return p;
}
/** The AI chosen to run everything when Run AI features on is "Another AI I've connected" ("own:<conn>:<model>"). */
export const ownMain = (): string => String(setting('assistant.ownModel') || '');
export const aiProvider = (): AiRoute => routeOf(setting('assistant.provider'), usePlus.getState().state, ownMain());
