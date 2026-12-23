// Pipelines, the AI presets in the app (Kea biz2; the steps are in ../aiPresets.ts): one request on the step's AI
// ("Which AI", Kea 0.147: lib/brainRoute.ts). Kea's AI (the default) and the Claude API key get structured output for
// Extract and Classify: one tool, "give_result", whose input is the answer's JSON schema, and the answer is read from
// it. On the Claude plan the request goes through a hidden chat and the JSON is read from the text. The person's own
// connections and models on this PC: nodes/ownRoute.ts (their own JSON modes).
import { api } from '../../../../src/core/packs/api/api';
import { uid } from '../../../../src/core/packs/api/util';
import { editorRegistry } from '../../../../src/core/packs/api/store';
import { ask, stop as stopAsk, capModel } from '../../../../src/core/packs/api/assistant';
import { useAssistant, chatOf } from '../../../../src/core/packs/api/assistantStore';
import { setPresetAsk, jsonIn } from '../aiPresets';
import { usageCost } from '../variants';
import { askAnyModel } from './ownRoute';
import { stepBrain } from '../../../../src/core/packs/api/brainRoute';
import { pipeConv } from '../untrusted';
import { useTabs } from '../../../../src/core/packs/api/store';

setPresetAsk(async (req, ctx) => {
  // (The step's AI, else Settings → Pipelines, else Sonnet on the usual route: these are short, single requests.)
  const brain = await stepBrain(req.model || 'default', { type: ctx.node.type, config: ctx.config, step: ctx.step, flowKinds: (ctx.flow?.settings as any)?.ai });
  // (Your own AI, or a model on this PC: nodes/ownRoute.ts.)
  if (brain.via === 'own' || brain.via === 'local') {
    const any = await askAnyModel(brain.model, req, ctx);
    if (any) return any;
  }
  const model = brain.model && brain.model !== 'default' && !/^(own|local):/.test(brain.model) ? (brain.via === 'plan' && /^claude-fable/.test(brain.model) ? 'claude-fable-5-2' : capModel(brain.model)) : 'claude-sonnet-5-5';
  const feature = `pipeline:${ctx.node.type}`;
  // (Prompt audit 2026-12-14 M8: every request of a pipeline is filed under that pipeline, not a new id each time.)
  const conv = pipeConv(ctx.file || useTabs.getState().tabs.find((t) => t.id === ctx.tabId)?.path || ctx.tabId);
  if (brain.via === 'plan') {
    const chatId = `pipeline:${ctx.execId}:${ctx.node.id}:preset:${uid()}`;
    // (Office stress test 2026-12-09: the step's instructions are the whole system prompt, with no web tools: before,
    // each preset carried the sidebar's ~8,000-token prompt and Claude Code's WebFetch and WebSearch, on text from
    // anyone's email, with its real instructions in this context line.)
    editorRegistry.set(chatId, { save: async () => true, ai: { noun: 'pipeline step', toolsOnly: true, tools: [], getDocument: async () => ({ full: '', sections: [] }), context: () => `[Kea pipeline step “${ctx.node.title}”.]`, conv: () => conv } as any });
    ctx.onStop(() => stopAsk(chatId));
    try {
      await ask(chatId, req.prompt + (req.schema ? '\n\nAnswer with the JSON object only.' : ''), { feature, model, via: 'plan', engine: brain.engine, look: false, quiet: true, web: false, system: req.system });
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
    via: brain.via === 'kea' ? 'kea' : 'api',
    kind: 'panel',
    tags: { feature, reason: 'pipeline step', conv },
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
