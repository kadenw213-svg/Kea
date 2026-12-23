// Pipelines in the app (Kea 0.137): what the pure business steps hand off to the app.
// - Send email and the chat posts: the main process sends (electron/core/connect/outbound.cjs); the page names a
//   connection, never sees a webhook address.
// - The activity log: <pipeline>.keaactivity beside the pipeline file (activity.ts).
// - Document from a template: files read and written through Kea, the PDF made by Kea's document editor.
// - "When this pipeline fails, tell me": a notification, an entry in Studio and Alerts with "Fix it", and optionally an
//   email or chat post (failAlert.ts).
import { api } from '../../../../src/core/packs/api/api';
import { editorRegistry, toast, useTabs } from '../../../../src/core/packs/api/store';
import { setOutbound } from './send';
import { setMailReply } from './mail';
import { setDocFiles } from './doctemplate';
import { appendActivity, activityPathOf, type ActivityEntry } from '../activity';
import { failSettingsOf, failureNotice, fixPrompt, noticeText, type FailureNotice } from '../failAlert';
import { CHAT_SERVICE, chatPayload } from '../sendSpecs';
import { addFailed } from '../waitingStore';
import { triggers } from '../triggerApi';
import type { Execution, Flow } from '../types';
import type { RunCtx } from '../engine';

/** The pipeline file a run belongs to (its tab's file, or a background run's "bg:<path>"). */
export const pathOfTab = (tabId: string) => useTabs.getState().tabs.find((t) => t.id === tabId)?.path || (tabId.startsWith('bg:') ? tabId.slice(3) : '');

async function out(op: 'email' | 'post' | 'reply', args: Record<string, any>) {
  if (!api.pipelinesOutbound) throw new Error('This copy of Kea can’t send from pipelines yet. Restart Kea to finish its update.');
  const r = await api.pipelinesOutbound(op, args);
  if (!r) throw new Error('Kea couldn’t send it.');
  if (!r.ok) throw new Error(r.code === 'NO_ACCOUNT' ? 'Connect Gmail first: Settings → Google account → Connect.' : r.error);
  return r.value;
}

// The activity log: one file per pipeline, written one run at a time (so two steps never overwrite each other).
let writing: Promise<void> = Promise.resolve();
export function logActivity(flowPath: string, entries: ActivityEntry[]): Promise<void> {
  if (!flowPath || !/\.keaflow$/i.test(flowPath) || !entries.length) return Promise.resolve();
  const file = activityPathOf(flowPath);
  writing = writing.then(async () => {
    const old = (await api.fileExists(file).catch(() => false)) ? new TextDecoder().decode((await api.readFile(file)).data) : '';
    await api.writeFile(file, new TextEncoder().encode(appendActivity(old, entries)));
  }).catch(() => {});
  return writing;
}
/** The activity log's entries for a pipeline file (oldest first). */
export async function readActivity(flowPath: string) {
  const { parseActivity } = await import('../activity');
  const file = activityPathOf(flowPath);
  if (!(await api.fileExists(file).catch(() => false))) return [];
  return parseActivity(new TextDecoder().decode((await api.readFile(file)).data));
}

setOutbound({
  email: (m) => out('email', m),
  post: (a) => out('post', a),
  log: (entries, ctx: RunCtx) => logActivity(pathOfTab(ctx.tabId), entries),
  // (Kea 0.143: Send email "as a Gmail draft", and "me" as the person's own address.)
  draft: (m) => out('reply', { to: m.to, cc: m.cc, bcc: m.bcc, subject: m.subject, body: m.body, html: m.html, attachments: m.attachments, draft: true }),
  self: async () => (await api.google.status().catch(() => null))?.email || ''
});
// (Kea 0.139: Reply to the email, in Gmail. Outlook replies go through the other-app steps' web request.)
setMailReply((a) => out('reply', a));

// ---------- Document from a template ----------
setDocFiles({
  read: async (p) => (await api.readFile(p)).data,
  exists: (p) => api.fileExists(p).catch(() => false),
  write: async (p, bytes) => {
    const dir = p.replace(/[\\/][^\\/]*$/, '');
    await api.context.copyIn(dir, []).catch(() => null); // (makes the folder)
    await api.writeFile(p, bytes);
  },
  pdf: async (p) => {
    const { openQuietly } = await import('../runtime');
    const { tabId, opened } = await openQuietly(p);
    try {
      const end = Date.now() + 30000;
      while (Date.now() < end && !editorRegistry.get(tabId)?.debugPdf) await new Promise((r) => setTimeout(r, 120));
      const make = editorRegistry.get(tabId)?.debugPdf;
      if (!make) throw new Error('the document didn’t open in time');
      // (Give the editor a moment to lay the document out.)
      await new Promise((r) => setTimeout(r, 400));
      return await make();
    } finally {
      if (opened && !useTabs.getState().tabs.find((t) => t.id === tabId)?.dirty) useTabs.getState().closeTab(tabId);
    }
  }
});

// ---------- "When this pipeline fails, tell me" ----------
/** Open the failed pipeline with the AI asked to fix the step ("Fix it"). */
export async function fixFailed(fix: { path: string; stepId: string; step: string; error: string }) {
  const { openPaths } = await import('../../../../src/core/packs/api/open');
  await openPaths([fix.path]);
  const end = Date.now() + 15000;
  let tab = useTabs.getState().tabs.find((t) => t.path?.toLowerCase() === fix.path.toLowerCase());
  while (!tab && Date.now() < end) {
    await new Promise((r) => setTimeout(r, 150));
    tab = useTabs.getState().tabs.find((t) => t.path?.toLowerCase() === fix.path.toLowerCase());
  }
  if (!tab) return toast('Kea couldn’t open the pipeline.', 'error');
  useTabs.getState().setActive(tab.id);
  const [{ setAssistantOpen }, { ask }] = await Promise.all([import('../../../../src/core/packs/api/assistantStore'), import('../../../../src/core/packs/api/assistant')]);
  setAssistantOpen(true, tab.id);
  setTimeout(() => ask(tab!.id, fixPrompt(fix), { feature: 'pipeline:fix' }), 300);
}

/** A run ended failed: tell the person when the pipeline's setting says so. */
export async function onRunEnded(a: { tabId: string; path: string | null; flow: Flow; exec: Execution; triggered: boolean }) {
  const name = (a.path?.split(/[\\/]/).pop() || a.flow.name || 'A pipeline').replace(/\.keaflow$/i, '');
  const n: FailureNotice | null = failureNotice(a.flow, a.exec, a.triggered, name);
  if (!n) return;
  const path = a.path || pathOfTab(a.tabId);
  addFailed({ title: n.title, message: n.message, ...(path ? { fix: { path, stepId: n.stepId, step: n.step, error: n.error } } : {}) });
  toast(`${n.title}: ${n.message}`, 'error');
  triggers.notify({ title: n.title, body: n.message, ...(path ? { path } : {}) }).catch(() => {});
  // Also an email or a chat post, when set (the person chose these for failure notices, so they aren't asked first).
  const s = failSettingsOf(a.flow);
  const text = noticeText(n);
  const log: ActivityEntry[] = [];
  const at = new Date().toISOString();
  if (s.email)
    await out('email', { to: s.email, subject: n.title, body: text, html: false, attachments: [] })
      .then(() => log.push({ at, run: a.exec.id, step: 'Failure notice', kind: 'email', to: s.email!, what: n.title, result: 'sent', approved: 'not asked' }))
      .catch((e) => log.push({ at, run: a.exec.id, step: 'Failure notice', kind: 'email', to: s.email!, what: n.title, result: 'failed', detail: String(e?.message || e) }));
  if (s.chat?.connection) {
    const service = CHAT_SERVICE[s.chat.type] || 'slack';
    await out('post', { connection: s.chat.connection, service, payload: chatPayload(service, { message: text, title: n.title, item: { json: { pipeline: name, step: n.step, error: n.error } } }) })
      .then((r) => log.push({ at, run: a.exec.id, step: 'Failure notice', kind: service === 'zapier' ? 'webhook' : 'post', to: s.chat!.connection, what: n.title, result: 'sent', detail: `answered ${r?.status}`, approved: 'not asked' }))
      .catch((e) => log.push({ at, run: a.exec.id, step: 'Failure notice', kind: service === 'zapier' ? 'webhook' : 'post', to: s.chat!.connection, what: n.title, result: 'failed', detail: String(e?.message || e) }));
  }
  if (path) await logActivity(path, log);
}
