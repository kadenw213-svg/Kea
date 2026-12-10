// Pipelines in the app (Kea P8–P9): what the pure Compare and "Tell me" steps hand off to the app.
// - The AI judge: one request on the step's AI (Kea's AI, their API key, their own connection, or their own Claude
//   plan straight through Claude Code: planOnce.ts), with the judge's model (Opus by default; Kea's AI picks its own)
//   and its own short system prompt. Its cost counts toward the step's spend.
// - "Tell me": a toast, a system notification, and an entry in the waiting list Studio and Alerts show.
import { api } from '../../api';
import { uid } from '../../util';
import { toast, useTabs } from '../../../store';
import { triggers } from '../triggerApi';
import { capModel } from '../../assistant';
import { stepBrain, type StepBrain } from '../../brainRoute';
import { brainConn, factsOf, parseBrain, KEA_FACTS, LOCAL_FACTS } from '../../brains';
import { setJudge, type JudgeRequest } from './compare';
import { frameTools } from './director';
import { setNotifier } from './task';
import { usageCost } from '../variants';
import { addTold } from '../waiting';
import { askAnyModel, claudeFor } from './ownRoute';
import { planOnce } from './planOnce';

// ---------- Pictures and video for the judge (Kea 0.147; made smaller on every route: plan-route audit 2026-12-10) ----------
const MIME: Record<string, string> = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' };
/** At most this many pictures (frames included) in one judging request. */
const MAX_PICTURES = 12;
const MAX_VIDEO_BYTES = 20 * 1024 * 1024;
const clampTo = (v: any, d: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(Number(v) || d)));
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
 * The versions' pictures, each made `size` pixels on its long side (512 unless the step says otherwise), and their
 * videos as a few frames spread over the clip (whole videos only when "What the judge looks at" asks for them and the
 * AI takes video in), as content blocks, each after a line naming its version. Before (plan-route audit 2026-12-10):
 * every picture went at full size (up to 5 MB) on Kea's AI and keys, a video only by its name unless the AI took video,
 * and nothing at all on the person's own Claude plan, which judged pictures by their file names.
 */
async function mediaBlocks(req: JudgeRequest, b: StepBrain, step: (t: string) => void): Promise<any[]> {
  const media = req.media || [];
  if (!media.length) return [];
  const f = factsFor(b);
  if (!f.vision) {
    step(`The judge read the versions’ text and file names: ${b.label} can’t see pictures.`);
    return [];
  }
  const tools = frameTools();
  const size = clampTo(req.size, 512, 128, 2048);
  const perVideo = clampTo(req.frames, 3, 1, 8);
  const out: any[] = [];
  let pictures = 0;
  let videoBytes = 0;
  let left = 0;
  for (const m of media) {
    const name = baseName(m.path);
    if (m.kind === 'video' && req.sees === 'video' && f.video) {
      // (An AI that watches video gets the clip itself, as before.)
      let data: Uint8Array;
      try {
        data = (await api.readFile(m.path)).data;
      } catch {
        step(`Couldn’t read ${name} for the judge; it judged that version without it.`);
        continue;
      }
      if ((videoBytes += data.length) > MAX_VIDEO_BYTES) throw new Error('The videos to judge are over 20 MB together, too much to send at once. Shorten or shrink them first (a Convert step), or judge fewer versions.');
      out.push({ type: 'text', text: `Version ${m.label}: ${name}` }, { type: 'video', source: { type: 'base64', media_type: MIME[(m.path.split('.').pop() || '').toLowerCase()] || 'video/mp4', data: base64(data) } });
      continue;
    }
    const room = MAX_PICTURES - pictures;
    if (room <= 0) {
      left++;
      continue;
    }
    try {
      if (!tools || (m.kind === 'video' && !tools.sample)) throw new Error('no frame tools');
      const frames = m.kind === 'video' ? await tools.sample!(m.path, Math.min(perVideo, room), size) : [await tools.still(m.path, size)];
      frames.forEach((fr, k) => out.push({ type: 'text', text: `Version ${m.label}: ${name}${m.kind === 'video' ? ` (frame ${k + 1} of ${frames.length})` : ''}` }, { type: 'image', source: { type: 'base64', media_type: fr.mime, data: fr.data } }));
      pictures += frames.length;
    } catch {
      step(`Couldn’t read ${name} for the judge; it judged that version without it.`);
    }
  }
  if (left) step(`The judge looked at ${MAX_PICTURES} pictures; ${left} more file${left === 1 ? ' wasn’t' : 's weren’t'} sent (at most ${MAX_PICTURES} a request).`);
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
    // (Plan-route audit 2026-12-10: the judge's own system prompt, its pictures, no tools and no web. Before, a hidden
    // sidebar chat: the sidebar's 18,002-character prompt, Claude Code's WebSearch and WebFetch, and no pictures.)
    const a = await planOnce(ctx, { tag: 'judge', content: [...media, { type: 'text', text: req.prompt }], system: req.system, model: /^claude-fable/.test(brain.model) ? 'claude-fable-5-2' : model, effort: 'medium', feature: 'pipeline:judge' });
    ctx.spend?.(a.cost);
    if (!a.text.trim()) throw new Error('The AI judge didn’t answer.');
    return a.text;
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
