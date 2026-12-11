// Direct a video (Kea 0.149), the app's side: the AI the director steps ask (the step's "Which AI": Directing or Judging
// in Which AI does what, Claude unless changed) and the frames they look at.
// - The AI: one request with a short system prompt of its own (not the sidebar's) and the pictures as content blocks,
//   on whichever route the step's AI is: Kea's AI or the Claude API key (api.assistant.send, no tools), the person's
//   own Claude plan (Claude Code, straight through assistant.planSend, no tools), or their own connection (Gemini also
//   takes video). Every answer's usage (input, cache read and write, output, turns, time) goes back to the step, which
//   keeps it per stage in the production.
// - Frames: decoded on this PC with mediabunny (the video editor's own decoder), scaled down to the size asked for and
//   sent as JPEG, so judging uses a small part of the AI allowance a full-size frame would.
import { Input, ALL_FORMATS, BlobSource, CanvasSink } from 'mediabunny';
import { api } from '../../api';
import { uid } from '../../util';
import { capModel } from '../../assistant';
import { stepBrain, type StepBrain } from '../../brainRoute';
import { brainConn, factsOf, parseBrain, KEA_FACTS, LOCAL_FACTS } from '../../brains';
import { claudeFor } from './ownRoute';
import { usageCost } from '../variants';
import { setDirectorAi, setFrameTools, type Block, type Frame } from './director';
import { frameTimes } from '../directorCore';
import { warmNextFor } from '../warmNext';

function factsFor(b: StepBrain) {
  if (b.via === 'kea') return KEA_FACTS;
  if (b.via === 'local') return LOCAL_FACTS;
  if (b.via === 'own') {
    const c = brainConn(b.model);
    return factsOf(String(parseBrain(b.model).model || ''), c?.type || 'openai', !!c?.local);
  }
  return factsOf(b.model === 'default' ? 'claude-opus-5-5' : b.model);
}
const brainOf = (model: string, type: string, ctx: any) => stepBrain(model || 'default', { type, step: ctx.step, flowKinds: ctx.flow?.settings?.ai });

setDirectorAi({
  async sees(model, type, ctx) {
    const b = await brainOf(model, type, ctx);
    const f = factsFor(b);
    return { vision: f.vision, video: f.video, label: b.label };
  },
  async ask(req, ctx) {
    const b = await brainOf(req.model, req.type, ctx);
    const t0 = Date.now();
    const f = factsFor(b);
    // (Video only to an AI that takes it; pictures only to one that sees.)
    const content = req.content.filter((x) => x.type === 'text' || (x.type === 'image' ? f.vision : f.video));
    if (b.via === 'local') throw new Error('Models Kea downloads to this PC are too small to direct or judge a video. Pick another AI for this step under Which AI.');
    if (b.via === 'plan') {
      const model = /^claude-fable/.test(b.model) ? 'claude-fable-5-2' : capModel(claudeFor(b.model === 'default' ? 'claude-opus-5-5' : b.model, 'claude-opus-5-5'));
      const id = uid();
      let text = '';
      const off = api.assistant.onPlanEvent(({ id: rid, ev }) => {
        if (rid !== id || ev.type !== 'assistant' || ev.parent_tool_use_id) return;
        for (const blk of ev.message?.content || []) if (blk.type === 'text' && blk.text) text = blk.text;
      });
      ctx.onStop(() => void api.assistant.planStop(id));
      try {
        const r = await api.assistant.planSend(id, { tabId: `pipeline:${ctx.execId}:${ctx.node.id}:director`, content, model, effort: req.effort || 'medium', system: req.system, web: false, connectors: false, warmNext: warmNextFor(ctx, { again: true }) });
        if (r.error) throw new Error(r.error);
        const u = r.usage || {};
        const usage = { input: u.input_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0, output: u.output_tokens || 0 };
        return { text, usage, turns: r.turns || 1, ms: Date.now() - t0, model, via: 'plan', cost: usageCost(model, { input: usage.input + usage.cacheWrite, output: usage.output, cached: usage.cacheRead }) };
      } finally {
        off();
      }
    }
    const model = b.via === 'own' ? b.model : capModel(claudeFor(b.model === 'default' ? 'claude-opus-5-5' : b.model, 'claude-opus-5-5'));
    const reqId = uid();
    ctx.onStop(() => void api.assistant.stop(reqId));
    const r = await api.assistant.send(reqId, { via: b.via === 'own' ? 'own' : b.via === 'kea' ? 'kea' : 'api', kind: 'panel', tags: { feature: `pipeline:director:${req.stage}`, reason: 'pipeline step', conv: `dir-${reqId}` }, model, effort: req.effort || 'medium', system: req.system, messages: [{ role: 'user', content }], tools: [] });
    if (ctx.stopped()) throw new Error('Stopped.');
    if (r.error || !r.content) throw new Error(r.error || 'The AI didn’t answer. Try again.');
    const u = r.usage || {};
    const usage = { input: u.input_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0, output: u.output_tokens || 0 };
    if (r.usage) api.usage?.add({ feature: `pipeline:director:${req.stage}`, byModel: { [r.model || model]: { input: usage.input, output: usage.output, cacheRead: usage.cacheRead, cacheWrite: usage.cacheWrite } }, tools: [] }).catch(() => {});
    return { text: r.content.filter((x: any) => x.type === 'text').map((x: any) => x.text).join('\n'), usage, turns: Number(u.turns) || 1, ms: Date.now() - t0, model: r.model || model, via: b.via, cost: b.via === 'kea' ? 0 : usageCost(r.model || model, { input: usage.input + usage.cacheWrite, output: usage.output, cached: usage.cacheRead }) };
  }
});

// ---------- Frames ----------
const MIME: Record<string, string> = { mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
async function blobOf(path: string): Promise<Blob> {
  const f = await api.readFile(path);
  return new Blob([f.data as BlobPart], { type: MIME[(path.split('.').pop() || '').toLowerCase()] || 'application/octet-stream' });
}
function scaled(src: CanvasImageSource, w: number, h: number, maxSide: number): HTMLCanvasElement {
  const k = Math.min(1, maxSide / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k));
  c.height = Math.max(1, Math.round(h * k));
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height);
  return c;
}
async function asFrame(c: HTMLCanvasElement, type = 'image/jpeg'): Promise<Frame> {
  const url = c.toDataURL(type, 0.85);
  return { data: url.slice(url.indexOf(',') + 1), mime: type, width: c.width, height: c.height };
}
async function canvasesAt(path: string, times: number[]): Promise<{ canvas: CanvasImageSource; w: number; h: number }[]> {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(await blobOf(path)) });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error(`${path.split(/[\\/]/).pop()} has no picture.`);
    const sink = new CanvasSink(track);
    const out: { canvas: CanvasImageSource; w: number; h: number }[] = [];
    for (const t of times) {
      const w = await sink.getCanvas(Math.max(0, t));
      if (w) out.push({ canvas: w.canvas as CanvasImageSource, w: (w.canvas as any).width, h: (w.canvas as any).height });
    }
    return out;
  } finally {
    (input as any).dispose?.();
  }
}
setFrameTools({
  async grab(path, times, maxSide) {
    const list = await canvasesAt(path, times);
    return Promise.all(list.map((x) => asFrame(scaled(x.canvas, x.w, x.h, maxSide))));
  },
  async still(path, maxSide) {
    const bmp = await createImageBitmap(await blobOf(path));
    return asFrame(scaled(bmp, bmp.width, bmp.height, maxSide));
  },
  async sample(path, n, maxSide) {
    const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(await blobOf(path)) });
    let end = 0;
    try {
      end = await input.computeDuration();
    } finally {
      (input as any).dispose?.();
    }
    const list = await canvasesAt(path, frameTimes(end || 1, n));
    return Promise.all(list.map((x) => asFrame(scaled(x.canvas, x.w, x.h, maxSide))));
  },
  async sheet(tiles, cols, maxSide) {
    const imgs = await Promise.all(tiles.map(async (t) => ({ bmp: await createImageBitmap(await (await fetch(`data:${t.frame.mime};base64,${t.frame.data}`)).blob()), label: t.label })));
    const tw = Math.max(...imgs.map((i) => i.bmp.width));
    const th = Math.max(...imgs.map((i) => i.bmp.height)) + 22;
    const rows = Math.ceil(imgs.length / cols);
    const c = document.createElement('canvas');
    c.width = tw * cols;
    c.height = th * rows;
    const g = c.getContext('2d')!;
    g.fillStyle = '#111';
    g.fillRect(0, 0, c.width, c.height);
    g.font = 'bold 15px sans-serif';
    imgs.forEach((im, i) => {
      const x = (i % cols) * tw;
      const y = Math.floor(i / cols) * th;
      g.drawImage(im.bmp, x + (tw - im.bmp.width) / 2, y + 22);
      g.fillStyle = '#fff';
      g.fillText(im.label, x + 6, y + 16);
    });
    return asFrame(scaled(c, c.width, c.height, maxSide));
  },
  async lastFrame(path, out) {
    const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(await blobOf(path)) });
    const end = await input.computeDuration();
    (input as any).dispose?.();
    const [x] = await canvasesAt(path, [Math.max(0, end - 0.05)]);
    if (!x) throw new Error('Kea couldn’t read the clip’s last frame.');
    const c = scaled(x.canvas, x.w, x.h, 4096);
    const url = c.toDataURL('image/png');
    const bin = atob(url.slice(url.indexOf(',') + 1));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    if (!(await api.writeFile(out, bytes))) throw new Error('Kea couldn’t save the clip’s last frame.');
    return out;
  }
});

export type { Block };
