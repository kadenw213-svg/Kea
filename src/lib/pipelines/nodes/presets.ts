// Pipelines, the AI presets in the app (Kea biz2; the steps are in ../aiPresets.ts): one request on the person's
// normal AI route. Kea's AI (the default) and an own API key get structured output for Extract and Classify: one tool,
// "give_result", whose input is the answer's JSON schema, and the answer is read from it. On an own Claude plan the
// request goes through a hidden chat and the JSON is read from the text.
import { api } from '../../api';
import { uid } from '../../util';
import { editorRegistry } from '../../../store';
import { ask, stop as stopAsk, onKea, onOwnPlan, capModel } from '../../assistant';
import { setting } from '../../settings';
import { useAssistant, chatOf } from '../../../components/assistant/assistantStore';
import { setPresetAsk, jsonIn } from '../aiPresets';
import { usageCost } from '../variants';
import { askAnyModel, claudeFor } from './ownRoute';

setPresetAsk(async (req, ctx) => {
  // (The step's model, else Settings → Pipelines, else Sonnet: these are short, single requests.)
  const chosen = req.model || String(setting('pipelines.model') || '');
  // (Your own AI, or a model on this PC: nodes/ownRoute.ts. Claude models go on as before.)
  const any = await askAnyModel(chosen, req, ctx);
  if (any) return any;
  // (A model of your own while Kea Plus is off comes here too: Sonnet on the usual route.)
  const claude = claudeFor(chosen, 'default');
  const model = claude && claude !== 'default' ? capModel(claude) : 'claude-sonnet-5-5';
  const feature = `pipeline:${ctx.node.type}`;
  if (onOwnPlan()) {
    const chatId = `pipeline:${ctx.execId}:${ctx.node.id}:preset:${uid()}`;
    editorRegistry.set(chatId, { save: async () => true, ai: { noun: 'pipeline step', toolsOnly: true, tools: [], getDocument: async () => ({ full: '', sections: [] }), context: () => `[Kea pipeline step “${ctx.node.title}”. ${req.system}]` } as any });
    ctx.onStop(() => stopAsk(chatId));
    try {
      await ask(chatId, req.prompt + (req.schema ? '\n\nAnswer with the JSON object only.' : ''), { feature, model, look: false, quiet: true });
      const items = chatOf(chatId).items;
      const text = items.filter((i) => i.kind === 'assistant' && i.text.trim()).pop()?.text || '';
      const err = items.filter((i) => i.kind === 'error').pop()?.text;
      if (!text) throw new Error(err || 'The AI didn’t answer.');
      const u = chatOf(chatId).usage;
      return { text, data: req.schema ? jsonIn(text) : null, cost: usageCost(model, u), tokens: (u?.input || 0) + (u?.output || 0) };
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
  const tools = req.schema ? [{ name: 'give_result', description: 'Give the answer. Call this exactly once with the result.', input_schema: req.schema }] : [];
  const r = await api.assistant.send(reqId, {
    via: onKea() ? 'kea' : 'api',
    kind: 'panel',
    tags: { feature, reason: 'pipeline step', conv: `pipe-${uid()}` },
    model,
    effort: 'low',
    system: req.schema ? `${req.system} Give your answer by calling the give_result tool.` : req.system,
    messages: [{ role: 'user', content: req.prompt }],
    tools
  });
  if (ctx.stopped()) throw new Error('Stopped.');
  if (r.error || !r.content) throw new Error(r.error || 'The AI didn’t answer. Try again.');
  let cost = 0;
  if (r.usage) {
    cost = usageCost(r.model || model, { input: r.usage.input_tokens, output: r.usage.output_tokens, cached: r.usage.cache_read_input_tokens });
    api.usage?.add({ feature, byModel: { [r.model || model]: { input: r.usage.input_tokens || 0, output: r.usage.output_tokens || 0, cacheRead: r.usage.cache_read_input_tokens || 0, cacheWrite: r.usage.cache_creation_input_tokens || 0 } }, tools: [] }).catch(() => {});
  }
  const text = r.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('\n');
  const use = r.content.find((b: any) => b.type === 'tool_use' && b.name === 'give_result');
  const data = use && use.input && typeof use.input === 'object' ? use.input : req.schema ? jsonIn(text) : null;
  return { text, data, cost, tokens: r.usage ? (r.usage.input_tokens || 0) + (r.usage.output_tokens || 0) + (r.usage.cache_read_input_tokens || 0) : 0 };
});
