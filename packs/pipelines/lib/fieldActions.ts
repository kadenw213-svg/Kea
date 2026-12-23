// Pipelines: what an 'action' field's button does (a field of type 'action' names one of these). Each gets the step and
// a way to change its settings. Phase 6: "Sign in to these sites…" for the web steps' own browser session.
import { api } from '../../../src/core/packs/api/api';
import { toast } from '../../../src/core/packs/api/store';
import { must, triggers } from './triggerApi';
import type { FlowNode } from './types';

type Action = (node: FlowNode, set: (key: string, value: any) => void) => Promise<void>;

const first = (s: any) =>
  String(s || '')
    .split(/[\n,]+/)
    .map((x) => x.trim())
    .filter(Boolean)[0] || '';

export const FIELD_ACTIONS: Record<string, Action> = {
  // A visible window on the step's own session: the person signs in to the site once; the AI never sees it.
  'web-sign-in': async (node, set) => {
    let profile = String(node.config.profile || '').trim();
    if (!profile) {
      profile = `p${Math.random().toString(36).slice(2, 10)}`;
      set('profile', profile);
    }
    let url = first(node.config.startUrls) || first(node.config.urls) || first(node.config.sites);
    if (url && !/^https?:\/\//i.test(url)) url = `https://${url.replace(/^\*\./, '')}`;
    if (!url) {
      toast('Add an allowed site or an address first, then sign in.', 'error');
      return;
    }
    if (!api.pipelinesWeb) return void toast('Restart Kea to finish its update first.', 'error');
    toast('Sign in in the window that opened, then close it. The pipeline uses that sign-in from now on.');
    const r = await api.pipelinesWeb('sign-in', { profile, url, allowLocal: !!node.config.allowLocal });
    if (r?.error) toast(r.error, 'error');
  },
  // (Kea 0.139) The Web agent's learned addresses: the next run starts a new map (the step's memory keeps the old one
  // until then, and it's ignored because it is older than this).
  'web-forget-addresses': async (_node, set) => {
    set('addressesForgotAt', Date.now());
    toast('Learned addresses forgotten. The next run clicks through from the start pages again.', 'success');
  },
  // (Kea 0.139) The New email trigger: Google's consent for reading Gmail, asked only here. "Mark as read" on the step
  // asks for changing mail instead (it includes reading).
  'mail-read-access': async (node) => mailAccess(!!node.config.markRead),
  // Reply to the email: drafts and read marks in Gmail need the permission to change mail.
  'mail-change-access': async () => mailAccess(true)
};

async function mailAccess(modify: boolean) {
  toast('Google opens in your browser: choose your account and allow what Kea asks for, then come back.');
  try {
    const r = await must(triggers.mailAccess(modify));
    if (modify ? r.modify : r.read) toast(modify ? 'Done: Kea can read your Gmail, save drafts and mark mail as read.' : 'Done: Kea can read your Gmail. Turn the pipeline on to start.', 'success');
    else toast('Google didn’t give Kea that permission. Press the button again and tick every box Google shows.', 'error');
  } catch (e: any) {
    toast(String(e?.message || e), 'error');
  }
}

export async function runFieldAction(name: string | undefined, node: FlowNode, set: (key: string, value: any) => void) {
  const a = name ? FIELD_ACTIONS[name] : undefined;
  if (a) await a(node, set);
}
