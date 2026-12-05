// Pipelines, phase 7 (Kea 0.136): what the Generate steps do (declared in ../genSpecs.ts).
// - Voice-over, Music, Sound effect, Image, Video clip, Talking avatar: plan the jobs (one per piece of text, picture
//   note…), price every one at the price cards and refuse before sending anything over the step's spending limit,
//   then hand each job to the main process (electron/pipelines/generate/), which signs it with the person's own key
//   from a Connection, polls the provider and saves the file. A job the provider is still working on survives Kea
//   closing; running the step again (Continue) picks it up instead of paying twice.
// - Assemble video: a new video project, the files imported, one edit_plan built from code (genSpecs assemblePlan),
//   loudness evened out, saved, and exported when asked. The editor's own tools, run headless like a Module step.
import { api } from '../../api';
import { runToolHeadless } from '../../editorTools';
import { jobStatus, type JobView } from '../../jobs';
import { safeFileName } from '../../fileNames';
import { specOf } from '../specs';
import { moduleTools } from '../moduleTools';
import { registerRun, fileName, hooksOf, joinPath, keepFile, newQuietly, type RunCtx } from '../runtime';
import { assemblePlan, connectionOf, genItems, KIND_OF_TYPE, planJobs, providerOf, readBin, roleOfFile, type AsmMedia, type GenKind } from '../genSpecs';
import { money, overCap, priceJob } from '../genPrices';
import type { Item } from '../types';
import { runLocalVoice } from './local';

/** One call to the main process's generate side; its { error } becomes a thrown error in its own words. */
async function gen(op: string, args: Record<string, any> = {}): Promise<any> {
  if (!api.pipelinesGen) throw new Error('This copy of Kea can’t run Generate steps yet. Restart Kea to finish its update.');
  const r = await api.pipelinesGen(op, args);
  if (r && typeof r === 'object' && typeof r.error === 'string') throw new Error(r.error);
  return r;
}

const IMG = /\.(png|jpe?g|webp)$/i;
const AUD = /\.(wav|mp3|m4a|ogg|flac)$/i;
function inFilesOf(items: Item[]) {
  const files = items.flatMap((i) => (i.files || []).map((f) => ({ f, json: i.json || {} })));
  const image = files.find((x) => IMG.test(x.f));
  const audio = files.find((x) => AUD.test(x.f));
  const imageUrl = items.map((i) => String(i.json?.image_url || '')).find((u) => /^https:\/\//.test(u));
  return { image: image?.f, audio: audio?.f, imageUrl, audioSeconds: Number(audio?.json.seconds) || undefined };
}

// What each step has spent in a run (several calls when it runs once for each item).
const spentIn = new Map<string, number>();

const NOTHING: Record<GenKind, string> = {
  voice: 'There’s no text to say. Type it, or link a step that gives text (an AI step’s script).',
  music: 'Describe the music.',
  sfx: 'Describe the sound.',
  image: 'There’s no picture to make: describe one, or (with “each [B-roll] note”) link a script that has notes like [B-roll: …].',
  video: 'Describe the clip.',
  avatar: 'Give the avatar a script, or link a Voice-over step.'
};

async function runGenerate(ctx: RunCtx, kind: GenKind): Promise<Item[]> {
  const c = ctx.config;
  const prov = providerOf(c.provider);
  if (!prov || !prov.kinds.includes(kind)) throw new Error(`Choose a provider for this step.`);
  // On this PC (Kea 0.137): no key, no money, no job book; the model downloads once.
  if (prov.id === 'local') return runLocalVoice(ctx, kind, NOTHING[kind]);
  if (kind === 'avatar' && c.consent !== true) throw new Error('Confirm that you have the right to use this face and voice (“I have the right…” in this step).');
  const jobs = planJobs(kind, c, inFilesOf(ctx.items));
  if (!jobs.length) throw new Error(NOTHING[kind]);
  const cap = Number(c.maxSpend) || 0;
  const runKey = `${ctx.execId}:${ctx.node.id}`;
  let spent = spentIn.get(runKey) || 0;
  // Price everything first: nothing is sent when the whole would go over the limit.
  const prices = jobs.map((j) => priceJob(kind, j.provider, j.params));
  const all = prices.reduce((a, p) => a + (p.dollars || 0), 0);
  const first = overCap(spent, { dollars: prices.some((p) => p.dollars === null && !p.live) ? null : all, how: prices.find((p) => p.dollars === null)?.how || '', live: prices.every((p) => p.live) }, cap);
  if (first) throw new Error(first);
  ctx.step(`Estimate: ${jobs.length} × ${prov.title}, about ${money(all)}${prices.some((p) => p.live) ? ' (priced by the provider when it runs)' : ''}${cap > 0 ? `; limit $${cap.toFixed(2)}` : ''}.`);
  const folder = String(c.folder || '').trim() || joinPath(ctx.folder, 'Generated');
  const name = String(c.fileName || '').trim() || ctx.node.title;
  const base = ctx.index !== undefined ? `${name} ${ctx.index + 1}` : name;
  const run = runKey;
  ctx.onStop(() => void gen('stop', { run }).catch(() => {}));
  const secs = Number(c.timeout) > 0 ? Number(c.timeout) : specOf(ctx.node.type)?.timeout || 900;
  const out: Item[] = [];
  for (let k = 0; k < jobs.length; k++) {
    if (ctx.stopped()) throw new Error('Stopped.');
    const job = jobs[k];
    const refuse = overCap(spent, prices[k], cap);
    if (refuse) throw new Error(out.length ? `${refuse} (${out.length} of ${jobs.length} were made.)` : refuse);
    ctx.note(`${prov.title}${jobs.length > 1 ? ` (${k + 1} of ${jobs.length})` : ''}: ${job.label}…`);
    const s = await gen('submit', {
      provider: job.provider,
      kind,
      params: { ...job.params, ...(cap > 0 ? { capLeft: Math.max(0, cap - spent) } : {}) },
      credential: connectionOf(c),
      folder,
      base,
      n: k + 1,
      numbered: jobs.length > 1,
      key: `${ctx.flow.name}|${ctx.node.id}|${ctx.index ?? 0}|${k}`,
      run
    });
    if (s.reused) ctx.step(`Picked up the ${prov.title} job started before (${s.providerJob || s.id}); it isn’t paid for again.`);
    else if (s.providerJob) ctx.step(`${prov.title} job ${s.providerJob} started.`);
    if (s.state === 'pending') ctx.note(`Waiting for ${prov.title}${s.providerJob ? ` (job ${s.providerJob})` : ''}…`);
    const w = await gen('wait', { id: s.id, pollMs: Math.max(1, Number(c.pollSeconds) || 5) * 1000, timeoutMs: secs * 1000, run });
    const cost = s.reused ? 0 : typeof w.cost === 'number' ? w.cost : prices[k].dollars;
    spent += cost || 0;
    spentIn.set(runKey, spent);
    ctx.step(`${(w.files || []).map((f: any) => fileName(f.path)).join(', ')}${s.reused ? '' : ` · about ${money(cost)}`}`);
    out.push(...genItems(kind, job, w.files || [], cost ?? null, s.providerJob ? { job: s.providerJob } : {}));
  }
  return out;
}

for (const [type, kind] of Object.entries(KIND_OF_TYPE)) registerRun(type, (ctx) => runGenerate(ctx, kind));

// ---------- Assemble video ----------
/** Run one of the video editor's tools headless; a tool that starts a job is waited for. Returns its text. */
async function tool(ctx: RunCtx, tabId: string, tools: ReturnType<typeof moduleTools>, name: string, input: any): Promise<string> {
  const r = await runToolHeadless(tabId, tools, { name, input }, ctx.stopped);
  if (!r.ok) throw new Error(`${name.replace(/_/g, ' ')}: ${r.text}`);
  const job = /\bjob ([\w-]{6,})/i.exec(r.text)?.[1];
  if (!job) return r.text;
  let v: JobView | null = null;
  for (;;) {
    v = jobStatus(job) as JobView | null;
    if (!v || v.status !== 'running') break;
    if (ctx.stopped()) throw new Error('Stopped.');
    ctx.note(`${name.replace(/_/g, ' ')}: ${Math.round(v.progress * 100)}%${v.note ? ` · ${v.note}` : ''}`);
    await new Promise((res) => setTimeout(res, 400));
  }
  if (v?.status === 'error') throw new Error(`${name.replace(/_/g, ' ')}: ${v.error || 'it failed'}`);
  return `${r.text}\n${typeof v?.result === 'string' ? v.result : JSON.stringify(v?.result ?? '')}`;
}

registerRun('gen-assemble', async (ctx) => {
  const c = ctx.config;
  const wanted = ctx.items.flatMap((i) => (i.files || []).map((path) => ({ path, role: roleOfFile(path, i.json || {}) }))).filter((f) => f.role);
  const seen = new Set<string>();
  const files = wanted.filter((f) => !seen.has(f.path.toLowerCase()) && seen.add(f.path.toLowerCase()));
  if (!files.length) throw new Error('Nothing to assemble came in: link the Voice-over, Image, Music or Video clip steps (or files) to this step.');
  const name = String(c.name || '').trim() || ctx.flow.name || 'Assembled video';
  ctx.note('Making the video project…');
  const tabId = await newQuietly('video', safeFileName(name) || 'Assembled video', ctx.folder);
  ctx.opened(tabId);
  const hooks = await hooksOf(tabId);
  const tools = moduleTools(hooks, tabId);
  for (const f of files) {
    if (ctx.stopped()) throw new Error('Stopped.');
    ctx.note(`Importing ${fileName(f.path)}…`);
    await tool(ctx, tabId, tools, 'add_media_to_timeline', { path: f.path, append: true });
  }
  const bin = readBin((await hooks.getDocument()).full);
  const media: AsmMedia[] = files
    .map((f) => {
      const m = bin.find((b) => b.path.toLowerCase() === f.path.toLowerCase());
      return m ? { id: m.id, path: m.path, kind: m.kind, role: f.role, duration: m.duration, hasAudio: m.hasAudio } : null;
    })
    .filter(Boolean) as AsmMedia[];
  if (media.length < files.length) ctx.step(`${files.length - media.length} file${files.length - media.length === 1 ? '' : 's'} couldn’t be imported.`);
  if (c.captions) {
    for (const m of media.filter((x) => x.role === 'voice' || x.role === 'avatar')) {
      ctx.note(`Transcribing ${fileName(m.path)} for captions…`);
      await tool(ctx, tabId, tools, 'index_media', { media_id: m.id });
    }
  }
  const { plan, summary } = assemblePlan(media, { aspect: c.aspect, kenBurns: c.kenBurns, imageSeconds: c.imageSeconds, musicDb: c.musicDb, duck: c.duck, sfxDb: c.sfxDb, captions: c.captions, fadeOut: c.fadeOut });
  ctx.note('Putting it together…');
  // (The project's shape preset first, so the editor shows 9:16 and not just a 1080×1920 frame.)
  await tool(ctx, tabId, tools, 'set_project', { aspect: c.aspect || '9:16' }).catch(() => '');
  await tool(ctx, tabId, tools, 'edit_plan', plan);
  ctx.step(`Edit: ${[summary.voice && `${summary.voice} voice-over`, summary.avatar && `${summary.avatar} avatar`, summary.images && `${summary.images} picture${summary.images === 1 ? '' : 's'}`, summary.clips && `${summary.clips} clip${summary.clips === 1 ? '' : 's'}`, summary.music && 'music (ducked)', summary.sfx && `${summary.sfx} sound effect${summary.sfx === 1 ? '' : 's'}`].filter(Boolean).join(', ')} · ${summary.duration} s.`);
  if (Number(c.loudness) < 0) {
    ctx.note('Evening out the loudness…');
    try {
      await tool(ctx, tabId, tools, 'normalize_loudness', { target_lufs: Number(c.loudness) });
    } catch (e: any) {
      ctx.step(`Loudness left as it was: ${e.message}`);
    }
  }
  const project = await keepFile(tabId, ctx.folder);
  if (!project) throw new Error('The video project couldn’t be saved.');
  ctx.step(`Saved ${fileName(project)}.`);
  let video = '';
  if (c.export) {
    ctx.note('Exporting the video…');
    const target = project.replace(/\.keavideo$/i, '.mp4');
    const text = await tool(ctx, tabId, tools, 'export_video', { path: target, format: 'mp4' });
    video = /"path"\s*:\s*"([^"]+)"/.exec(text)?.[1]?.replace(/\\\\/g, '\\') || target;
    ctx.step(`Exported ${fileName(video)}.`);
  }
  return [{ json: { project, ...(video ? { video } : {}), ...summary, aspect: c.aspect || '9:16' }, files: [video || project] }];
});
