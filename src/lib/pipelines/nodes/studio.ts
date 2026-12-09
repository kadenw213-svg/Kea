// Pipelines in the app (Kea P8–P9): what the pure Compare and "Tell me" steps hand off to the app.
// - The AI judge: one request on the person's normal AI route (Kea's AI, their API key, or their own plan through a
//   hidden chat), with the judge's model (Opus by default; Kea's AI picks its own). Its cost counts toward the
//   step's spend.
// - "Tell me": a toast, a system notification, and an entry in the waiting list Studio and Alerts show.
import { api } from '../../api';
import { uid } from '../../util';
import { toast, editorRegistry, useTabs } from '../../../store';
import { triggers } from '../triggerApi';
import { ask, stop as stopAsk, capModel } from '../../assistant';
import { stepBrain, type StepBrain } from '../../brainRoute';
import { brainConn, factsOf, parseBrain, KEA_FACTS, LOCAL_FACTS } from '../../brains';
import { useAssistant, chatOf } from '../../../components/assistant/assistantStore';
import { setJudge, type JudgeRequest } from './compare';
import { setNotifier } from './task';
import { usageCost } from '../variants';
import { addTold } from '../waiting';
import { askAnyModel, claudeFor } from './ownRoute';

// ---------- Pictures and video for the judge (Kea 0.147) ----------
const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' };
const MAX_PICTURES = 6;
const MAX_PICTURE_BYTES = 5 * 1024 * 1024;
const MAX_VIDEO_BYTES = 20 * 1024 * 1024;
function base64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const baseName = (p: string) => String(p).split(/[\\/]/).pop() || p;
/** What the judge's AI can take in. */
function factsFor(b: StepBrain) {
  if (b.via === 'kea') return KEA_FACTS;
  if (b.via === 'local') return LOCAL_FACTS;
  if (b.via === 'own') {
    const c = brainConn(b.model);
    return factsOf(String(parseBrain(b.model).model || ''), c?.type || 'openai', !!c?.local);
  }
  return factsOf(b.model === 'default' ? 'claude-opus-5-5' : b.model);
}
/**
 * The versions' pictures (when the judge's AI sees) and video (when "What the judge looks at" asks for it: only an AI
 * that takes video in, else a plain error) as content blocks, each after a line naming its version.
 */
async function mediaBlocks(req: JudgeRequest, b: StepBrain, step: (t: string) => void): Promise<any[]> {
  const media = req.media || [];
  if (!media.length) return [];
  const f = factsFor(b);
  const videos = media.filter((m) => m.kind === 'video');
  // (Video goes only to an AI that takes it in; any other judges from the text, pictures and names, as before.)
  if (videos.length && !f.video) step(`The judge read the videos’ names, not the videos: ${b.label} doesn’t take video in.`);
  if (!f.vision || b.via === 'plan') {
    step(`The judge read the versions’ text and file names: ${b.via === 'plan' ? 'pictures aren’t sent to your Claude plan from a pipeline yet' : `${b.label} can’t see pictures`}.`);
    return [];
  }
  const out: any[] = [];
  let pictures = 0;
  let videoBytes = 0;
  for (const m of media) {
    if (m.kind === 'video' && !f.video) continue;
    if (m.kind === 'image' && pictures >= MAX_PICTURES) continue;
    const ext = (m.path.split('.').pop() || '').toLowerCase();
    let data: Uint8Array;
    try {
      data = (await api.readFile(m.path)).data;
    } catch {
      step(`Couldn’t read ${baseName(m.path)} for the judge; it judged that version without it.`);
      continue;
    }
    if (m.kind === 'image' && data.length > MAX_PICTURE_BYTES) {
      step(`${baseName(m.path)} is over 5 MB, so the judge didn’t look at it.`);
      continue;
    }
    if (m.kind === 'video' && (videoBytes += data.length) > MAX_VIDEO_BYTES) throw new Error(`The videos to judge are over 20 MB together, too much to send at once. Shorten or shrink them first (a Convert step), or judge fewer versions.`);
    out.push({ type: 'text', text: `Version ${m.label}: ${baseName(m.path)}` }, { type: m.kind, source: { type: 'base64', media_type: MIME[ext] || (m.kind === 'video' ? 'video/mp4' : 'image/png'), data: base64(data) } });
    if (m.kind === 'image') pictures++;
  }
  return out;
}

setJudge(async (req, ctx) => {
  // (Kea 0.147, "Which AI judges": any connected AI; pictures and video sent when it can take them: mediaBlocks.)
  const step = (t: string) => (ctx as any).step?.(t);
  const brain = await stepBrain(req.model, { type: 'compare', config: { judgeSees: req.sees }, step, flowKinds: (ctx as any).flow?.settings?.ai });
  const media = await mediaBlocks(req, brain, step);
  if ((brain.via === 'own' && !media.length) || brain.via === 'local') {
    // (Text only on your own AI or a model on this PC: one plain request, nodes/ownRoute.ts.)
    const any = await askAnyModel(brain.model, { system: req.system, prompt: req.prompt }, { ...ctx, note: () => {}, step: () => {} });
    if (any) {
      if (any.cost) ctx.spend?.(any.cost);
      if (!any.text.trim()) throw new Error('The AI judge didn’t answer.');
      return any.text;
    }
  }
  const model = brain.via === 'own' ? brain.model : capModel(claudeFor(brain.model === 'default' ? 'claude-opus-5-5' : brain.model, 'claude-opus-5-5'));
  if (brain.via === 'plan') {
    const chatId = `pipeline:${ctx.execId}:${ctx.node.id}:judge:${uid()}`;
    editorRegistry.set(chatId, { save: async () => true, ai: { noun: 'pipeline step', toolsOnly: true, tools: [], getDocument: async () => ({ full: '', sections: [] }), context: () => `[Kea pipeline step “${ctx.node.title}” (Compare: the AI judge). ${req.system}]` } as any });
    ctx.onStop(() => stopAsk(chatId));
    try {
      await ask(chatId, req.prompt, { feature: 'pipeline:judge', model: /^claude-fable/.test(brain.model) ? 'claude-fable-5-2' : model, via: 'plan', look: false, quiet: true });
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
  const r = await api.assistant.send(reqId, { via: brain.via === 'own' ? 'own' : brain.via === 'kea' ? 'kea' : 'api', kind: 'panel', tags: { feature: 'pipeline:judge', reason: 'pipeline step', conv: `pipe-${uid()}` }, model, effort: 'medium', system: req.system, messages: [{ role: 'user', content: media.length ? [...media, { type: 'text', text: req.prompt }] : req.prompt }], tools: [] });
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
