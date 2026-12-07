// Pipelines in the app (Kea P8–P9): what the pure Compare and "Tell me" steps hand off to the app.
// - The AI judge: one request on the person's normal AI route (Kea's AI, their API key, or their own plan through a
//   hidden chat), with the judge's model (Opus by default; Kea's AI picks its own). Its cost counts toward the
//   step's spend.
// - "Tell me": a toast, a system notification, and an entry in the waiting list Studio and Alerts show.
import { api } from '../../api';
import { uid } from '../../util';
import { toast, editorRegistry, useTabs } from '../../../store';
import { triggers } from '../triggerApi';
import { ask, stop as stopAsk, onKea, onOwnPlan, capModel } from '../../assistant';
import { useAssistant, chatOf } from '../../../components/assistant/assistantStore';
import { setJudge } from './compare';
import { setNotifier } from './task';
import { usageCost } from '../variants';
import { addTold } from '../waiting';
import { askAnyModel, claudeFor } from './ownRoute';

setJudge(async (req, ctx) => {
  // (The judge on your own AI or a model on this PC: nodes/ownRoute.ts.)
  const any = await askAnyModel(req.model, { system: req.system, prompt: req.prompt }, { ...ctx, note: () => {}, step: () => {} });
  if (any) {
    if (!any.text.trim()) throw new Error('The AI judge didn’t answer.');
    return any.text;
  }
  const model = capModel(claudeFor(req.model, 'claude-sonnet-5-5'));
  if (onOwnPlan()) {
    const chatId = `pipeline:${ctx.execId}:${ctx.node.id}:judge:${uid()}`;
    editorRegistry.set(chatId, { save: async () => true, ai: { noun: 'pipeline step', toolsOnly: true, tools: [], getDocument: async () => ({ full: '', sections: [] }), context: () => `[Kea pipeline step “${ctx.node.title}” (Compare: the AI judge). ${req.system}]` } as any });
    ctx.onStop(() => stopAsk(chatId));
    try {
      await ask(chatId, req.prompt, { feature: 'pipeline:judge', model, look: false, quiet: true });
      const items = chatOf(chatId).items;
      const answer = items.filter((i) => i.kind === 'assistant' && i.text.trim()).pop()?.text || '';
      const err = items.filter((i) => i.kind === 'error').pop()?.text;
      ctx.spend?.(usageCost(model, chatOf(chatId).usage));
      if (!answer) throw new Error(err || 'The AI judge didn’t answer.');
      return answer;
    } finally {
      editorRegistry.delete(chatId);
      const s = useAssistant.getState();
      if (s.chats[chatId]) {
        const chats = { ...s.chats };
        delete chats[chatId];
        s.set({ chats });
      }
    }
  }
  const reqId = uid();
  ctx.onStop(() => void api.assistant.stop(reqId));
  const r = await api.assistant.send(reqId, { via: onKea() ? 'kea' : 'api', kind: 'panel', tags: { feature: 'pipeline:judge', reason: 'pipeline step', conv: `pipe-${uid()}` }, model, effort: 'medium', system: req.system, messages: [{ role: 'user', content: req.prompt }], tools: [] });
  if (ctx.stopped()) throw new Error('Stopped.');
  if (r.error || !r.content) throw new Error(r.error || 'The AI judge didn’t answer. Try again.');
  if (r.usage) {
    ctx.spend?.(usageCost(r.model || model, { input: r.usage.input_tokens, output: r.usage.output_tokens, cached: r.usage.cache_read_input_tokens }));
    api.usage?.add({ feature: 'pipeline:judge', byModel: { [r.model || model]: { input: r.usage.input_tokens || 0, output: r.usage.output_tokens || 0, cacheRead: r.usage.cache_read_input_tokens || 0, cacheWrite: r.usage.cache_creation_input_tokens || 0 } }, tools: [] }).catch(() => {});
  }
  return r.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('\n');
});

setNotifier(async ({ title, message, files, tabId }) => {
  toast(`${title}: ${message}`, 'success');
  addTold({ title, message, files, tabId });
  // (A Windows notification too when Kea isn't in front: the trigger service's, which brings the pipeline up on click.)
  if (!document.hasFocus() || document.hidden) {
    const path = useTabs.getState().tabs.find((t) => t.id === tabId)?.path || (tabId.startsWith('bg:') ? tabId.slice(3) : '');
    triggers.notify({ title, body: message, ...(path ? { path } : {}) }).catch(() => {});
  }
});
