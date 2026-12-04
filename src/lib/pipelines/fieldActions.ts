// Pipelines: what an 'action' field's button does (a field of type 'action' names one of these). Each gets the step and
// a way to change its settings. Phase 6: "Sign in to these sites…" for the web steps' own browser session.
import { api } from '../api';
import { toast } from '../../store';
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
  }
};

export async function runFieldAction(name: string | undefined, node: FlowNode, set: (key: string, value: any) => void) {
  const a = name ? FIELD_ACTIONS[name] : undefined;
  if (a) await a(node, set);
}
