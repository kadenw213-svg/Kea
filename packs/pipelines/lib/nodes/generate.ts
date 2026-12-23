// Pipelines, phase 7 (Kea 0.136): what the Generate steps do (declared in ../genSpecs.ts).
// - Voice-over, Music, Sound effect, Image, Video clip, Talking avatar: plan the jobs (one per piece of text, picture
//   note…), price every one at the price cards and refuse before sending anything over the step's spending limit,
//   then hand each job to the main process (electron/pipelines/generate/), which signs it with the person's own key
//   from a Connection, polls the provider and saves the file. A job the provider is still working on survives Kea
//   closing; running the step again (Continue) picks it up instead of paying twice.
// - Assemble video: a new video project, the files imported, one edit_plan built from code (genSpecs assemblePlan),
//   loudness evened out, saved, and exported when asked. The editor's own tools, run headless like a Module step.
import { api } from '../../../../src/core/packs/api/api';
import { runToolHeadless } from '../../../../src/core/packs/api/editorTools';
import { jobStatus, type JobView } from '../../../../src/core/packs/api/jobs';
import { safeFileName } from '../../../../src/core/packs/api/fileNames';
import { specOf } from '../specs';
import { moduleTools } from '../moduleTools';
import { registerRun, fileName, hooksOf, joinPath, keepFile, newQuietly, type RunCtx } from '../runtime';
import { assembleExport, assemblePlan, connectionOf, genItems, KIND_OF_TYPE, migrateGenConfig, modelFor, notesIn, OPENAI_VOICE_ENDED_TEXT, openaiVoiceEnded, parseDialogue, planJobs, providerOf, unverifiedHint, readBin, roleOfFile, type AsmMedia, type GenKind, type InFiles } from '../genSpecs';
import { money, overCap, priceJob } from '../../../../src/core/packs/api/genPrices';
import type { Item } from '../types';
import { runLocalVoice } from './local';
// (Your own generation services, Kea 0.152: their list, for the estimate and the price of each job.)
import { useGenServices } from '../../../../src/core/packs/api/genServices';
import { customServiceOf } from '../genCustom';

/** One call to the main process's generate side; its { error } becomes a thrown error in its own words. */
async function gen(op: string, args: Record<string, any> = {}): Promise<any> {
  if (!api.pipelinesGen) throw new Error('This copy of Kea can’t run Generate steps yet. Restart Kea to finish its update.');
  const r = await api.pipelinesGen(op, args);
  if (r && typeof r === 'object' && typeof r.error === 'string') throw new Error(r.error);
  return r;
}

const IMG = /\.(png|jpe?g|webp)$/i;
const AUD = /\.(wav|mp3|m4a|ogg|flac)$/i;
const VID = /\.(mp4|mov|webm)$/i;
function inFilesOf(items: Item[]): InFiles {
  const files = items.flatMap((i) => (i.files || []).map((f) => ({ f, json: i.json || {} })));
  const image = files.find((x) => IMG.test(x.f));
  const audio = files.find((x) => AUD.test(x.f));
  const videos = files.filter((x) => VID.test(x.f));
  const imageUrl = items.map((i) => String(i.json?.image_url || '')).find((u) => /^https:\/\//.test(u));
  // (The Kea 0.148 steps measure what they're given: a Generate step's file says its seconds.)
  const video = videos[videos.length - 1];
  return { image: image?.f, audio: audio?.f, imageUrl, audioSeconds: Number(audio?.json.seconds) || undefined, ...(video ? { video: video.f, videoSeconds: Number(video.json.seconds) || undefined, videos: videos.map((v) => v.f) } : {}) };
}
/** The steps that work on a file that comes in: what each needs, in plain words when it's missing. */
const NEEDS: Partial<Record<GenKind, (f: InFiles, c: Record<string, any>) => string>> = {
  lipsync: (f) => (!f.video ? 'Link a step that gives the video of the face (a Video clip or Talking avatar step, or a video file).' : !f.audio ? 'Link a step that gives the voice as a sound file (a Voice-over step).' : ''),
  upscale: (f, c) => (c.media === 'image' ? (!f.image ? 'Link a step that gives a picture.' : '') : c.media === 'video' || c.provider === 'runway' ? (!f.video ? 'Link a step that gives a video.' : '') : !f.video && !f.image ? 'Link a step that gives a picture or a video.' : ''),
  interpolate: (f) => (!f.video ? 'Link a step that gives a video.' : ''),
  cutout: (f) => (!f.image ? 'Link a step that gives a picture (PNG, JPEG or WebP).' : ''),
  foley: (f) => (!f.video ? 'Link a step that gives a video.' : ''),
  vedit: (f) => (!f.video ? 'Link a step that gives the video to edit.' : ''),
  perform: (f) => (!(f.videos || []).length ? 'Link the performance video (someone acting it out).' : !f.image && (f.videos || []).length < 2 ? 'Link a picture (or a video) of the character too.' : ''),
  transcribe: (f) => (!f.audio && !f.video ? 'Link a step that gives a sound or video file.' : ''),
  clone: (f) => (!f.audio ? 'Link a sound file of the speaker (at least 10 seconds).' : '')
};

// What each step has spent (or holds for jobs under way) in a run: one counter per run and step, shared by the step's
// versions running at the same time and by its runs once for each item. A job's price is held here BEFORE it is sent
// (audit M6: each version read "spent" once, before any job, and three versions each spent up to the limit).
// Counters older than a day are dropped (audit L8: they were never cleared).
const spentIn = new Map<string, { spent: number; at: number; jobs: string[] }>();
function ledgerOf(key: string) {
  const now = Date.now();
  for (const [k, v] of spentIn) if (now - v.at > 24 * 3600_000) spentIn.delete(k);
  let l = spentIn.get(key);
  if (!l) spentIn.set(key, (l = { spent: 0, at: now, jobs: [] }));
  l.at = now;
  return l;
}
/** A Generate step that failed in a run gives the jobs it finished in that run back, so Continue picks them up free. */
async function releaseJobs(ctx: RunCtx) {
  const l = spentIn.get(`${ctx.execId}:${ctx.node.id}`);
  if (!l?.jobs?.length) return;
  const ids = l.jobs.splice(0);
  await gen('unclaim', { ids }).catch(() => null);
}
// Live-priced jobs (Hedra prices each video when it's asked) of one run and step are started one at a time, so each
// knows what the ones before it cost.
const liveLocks = new Map<string, Promise<void>>();
async function oneLiveJob<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const before = liveLocks.get(key) || Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((r) => (release = r));
  const tail = before.then(() => mine);
  liveLocks.set(key, tail);
  await before;
  try {
    return await fn();
  } finally {
    release();
    if (liveLocks.get(key) === tail) liveLocks.delete(key);
  }
}

const NOTHING: Record<GenKind, string> = {
  voice: 'There’s no text to say. Type it, or link a step that gives text (an AI step’s script).',
  music: 'Describe the music.',
  sfx: 'Describe the sound.',
  image: 'There’s no picture to make: describe one, or (with “each [B-roll] note”) link a script that has notes like [B-roll: …].',
  video: 'Describe the clip.',
  avatar: 'Give the avatar a script, or link a Voice-over step.',
  lipsync: 'Link a video and a voice-over.',
  upscale: 'Link a picture or a video.',
  interpolate: 'Link a video.',
  cutout: 'Link a picture.',
  foley: 'Link a video.',
  vedit: 'Describe what to change in the video.',
  perform: 'Link a character and a performance video.',
  transcribe: 'Link a sound or video file.',
  clone: 'Link a sound file of the speaker.'
};

async function runGenerate(ctx: RunCtx, kind: GenKind): Promise<Item[]> {
  // (Audit 2026-12-11 M6: settings saved with a retired or non-commercial default are brought up to date, said plainly.)
  const mig = migrateGenConfig(ctx.config);
  for (const n of mig.notes) ctx.step(n);
  const c = mig.config;
  const prov = providerOf(c.provider);
  if (!prov || !prov.kinds.includes(kind)) throw new Error(`Choose a provider for this step.`);
  // On this PC (Kea 0.137): no key, no money, no job book; the model downloads once.
  if (prov.id === 'local') return runLocalVoice(ctx, kind, NOTHING[kind]);
  if (prov.id === 'custom') {
    if (!customServiceOf(c.service)) await useGenServices.getState().reload().catch(() => {});
    const svc = customServiceOf(c.service);
    if (!svc) throw new Error(`There’s no service called “${String(c.service || '')}” on this PC. Set it up in Settings → Connections → Your own generation service.`);
    if (!svc.kinds.includes(kind as any)) throw new Error(`${svc.name} isn’t set up to make ${kind === 'image' ? 'pictures' : kind === 'video' ? 'video clips' : kind === 'voice' ? 'voice-overs' : kind === 'music' ? 'music' : 'sound effects'}. Add it under what it makes, in its settings.`);
  }
  if ((kind === 'avatar' || kind === 'lipsync') && c.consent !== true) throw new Error('Confirm that you have the right to use this face and voice (“I have the right…” in this step).');
  if (kind === 'perform' && c.consent !== true) throw new Error('Confirm that you have the right to use these faces (“I have the right…” in this step).');
  if (kind === 'clone' && c.consent !== true) throw new Error('Confirm that you have the speaker’s consent to clone their voice (in this step).');
  if (kind === 'clone' && !String(c.name || '').trim()) throw new Error('Give the new voice a name.');
  // (OpenAI's voice models are switched off on 2027-01-06: a plain answer before anything is sent. Kea 0.148.)
  if (kind === 'voice' && prov.id === 'openai' && openaiVoiceEnded()) throw new Error(OPENAI_VOICE_ENDED_TEXT);
  if (kind === 'voice' && c.dialogue && (prov.id === 'elevenlabs' || prov.id === 'gemini')) {
    const d = parseDialogue(String(c.text || ''), String(c.speakers || ''));
    if (!d.lines.length) throw new Error('The dialogue has no lines. Write one line per turn: “Name: what they say”.');
    if (d.missing.length) throw new Error(`Give ${d.missing.map((n) => `“${n}”`).join(', ')} a voice in “Voices for the speakers” (one line each: Name = voice).`);
    const names = new Set(d.lines.map((l) => l.speaker.toLowerCase()));
    if (prov.id === 'gemini' && names.size > 2) throw new Error('Gemini’s voices take at most 2 speakers. Use ElevenLabs for more (up to 10).');
    if (prov.id === 'elevenlabs' && new Set(d.lines.map((l) => l.voice)).size > 10) throw new Error('ElevenLabs takes at most 10 different voices in one dialogue.');
  }
  const inFiles = inFilesOf(ctx.items);
  const need = NEEDS[kind]?.(inFiles, c);
  if (need) throw new Error(need);
  // The steps priced by length: measure what came in when its step didn't say (a file from elsewhere).
  if (['lipsync', 'transcribe'].includes(kind) && inFiles.audio && !inFiles.audioSeconds) inFiles.audioSeconds = (await gen('probe', { path: inFiles.audio }).catch(() => null))?.seconds || undefined;
  if (['upscale', 'interpolate', 'foley', 'vedit', 'perform', 'transcribe'].includes(kind) && inFiles.video && !inFiles.videoSeconds) inFiles.videoSeconds = (await gen('probe', { path: inFiles.video }).catch(() => null))?.seconds || undefined;
  if (['lipsync', 'upscale', 'interpolate', 'foley', 'vedit', 'perform', 'transcribe'].includes(kind) && !(kind === 'upscale' && !inFiles.video) && !(kind === 'transcribe' ? (inFiles.audio ? inFiles.audioSeconds : inFiles.videoSeconds) : kind === 'lipsync' ? inFiles.audioSeconds : inFiles.videoSeconds))
    ctx.step(`Kea couldn’t tell how long the file that came in is, so it’s priced at ${Number(c.seconds) || 10} s (Advanced → Length for the estimate).`);
  const jobs = planJobs(kind, c, inFiles);
  if (!jobs.length) throw new Error(NOTHING[kind]);
  // (Ad stress test 2026-12-09: a 60-second script's 12 picture notes made 6 pictures and said nothing, so the edit
  // spread 6 pictures over 12 lines.)
  if (kind === 'image' && c.split === 'notes') {
    const all = notesIn(String(c.prompt || '')).length;
    if (all > jobs.length) ctx.step(`The script has ${all} picture notes; only the first ${jobs.length} get a picture (“At most this many pictures” is ${jobs.length}). Raise it to make them all.`);
  }
  const cap = Number(c.maxSpend) || 0;
  const runKey = `${ctx.execId}:${ctx.node.id}`;
  const ledger = ledgerOf(runKey);
  // Price everything first: nothing is sent when the whole would go over the limit.
  const prices = jobs.map((j) => priceJob(kind, j.provider, j.params));
  const all = prices.reduce((a, p) => a + (p.dollars || 0), 0);
  const first = overCap(ledger.spent, { dollars: prices.some((p) => p.dollars === null && !p.live) ? null : all, how: prices.find((p) => p.dollars === null)?.how || '', live: prices.every((p) => p.live) }, cap);
  if (first) throw new Error(first);
  // (The versions' spend cap and the pipeline's daily spending limit, as well as the step's own.)
  const left = () => Math.min(cap > 0 ? Math.max(0, cap - ledger.spent) : Infinity, ctx.spendLeft ? ctx.spendLeft() : Infinity);
  if (all > left() + 1e-9 && !prices.every((p) => p.live)) throw new Error(`This would cost about ${money(all)}, more than this step may still spend in this run (${money(left())}: its versions’ spend cap or the pipeline’s daily spending limit). Nothing was sent.`);
  ctx.step(`Estimate: ${jobs.length} × ${prov.title}, about ${money(all)}${prices.some((p) => p.live) ? ' (priced by the provider when it runs)' : ''}${cap > 0 ? `; limit $${cap.toFixed(2)}` : ''}.`);
  const folder = String(c.folder || '').trim() || joinPath(ctx.folder, 'Generated');
  const name = String(c.fileName || '').trim() || ctx.node.title;
  const base = ctx.index !== undefined ? `${name} ${ctx.index + 1}` : name;
  const run = runKey;
  ctx.onStop(() => void gen('stop', { run }).catch(() => {}));
  const secs = Number(c.timeout) > 0 ? Number(c.timeout) : specOf(ctx.node.type)?.timeout || 900;
  const out: Item[] = [];
  // (The values of the one item this run is for; Kea's own markers and the last made file's values aren't carried.)
  const carry = ctx.items.length === 1 && ctx.items[0].json ? Object.fromEntries(Object.entries(ctx.items[0].json).filter(([k]) => !/^(kind|role|provider|model|seconds|cost|file|job|prompt|text|script|testRun|path|_.*)$/.test(k))) : null;
  for (let k = 0; k < jobs.length; k++) {
    if (ctx.stopped()) throw new Error('Stopped.');
    const job = jobs[k];
    const made = (refuse: string) => new Error(out.length ? `${refuse} (${out.length} of ${jobs.length} were made.)` : refuse);
    const live = !!prices[k].live;
    // Hold the price before sending, against every cap (synchronously: versions running at once see each other's).
    let held = 0;
    if (!live) {
      const refuse = overCap(ledger.spent, prices[k], cap);
      if (refuse) throw made(refuse);
      const why = ctx.reserve ? ctx.reserve(prices[k].dollars || 0) : '';
      if (why) throw made(why);
      held = prices[k].dollars || 0;
      ledger.spent += held;
    }
    ctx.note(`${prov.title}${jobs.length > 1 ? ` (${k + 1} of ${jobs.length})` : ''}: ${job.label}…`);
    let s: any;
    try {
      const submit = () => {
        const room = left();
        // (A live-priced job is told what it may still spend under every cap; Hedra checks its own price against it.)
        return gen('submit', {
          provider: job.provider,
          kind,
          params: { ...job.params, ...(Number.isFinite(room) ? { capLeft: Math.max(0, room + (live ? 0 : held)) } : {}) },
          credential: connectionOf(c),
          folder,
          base,
          n: k + 1,
          numbered: jobs.length > 1,
          // (Ad stress test 2026-12-09: versions with the same settings, "3 takes to pick from", shared one job: one
          // was made and the others failed "The job didn’t finish". Each version is its own job.)
          key: `${ctx.flow.name}|${ctx.node.id}|${ctx.index ?? 0}|${k}${ctx.variant ? `|v${ctx.variant}` : ''}`,
          run
        }).then((r: any) => {
          // A live price is known now: it counts at once, so the next job (and the other versions) see it.
          if (live && !r.reused && typeof r.cost === 'number') {
            held = r.cost;
            ledger.spent += held;
            ctx.spend?.(held);
          }
          return r;
        });
      };
      s = live ? await oneLiveJob(runKey, submit) : await submit();
    } catch (e: any) {
      if (held) {
        ledger.spent -= held;
        ctx.spend?.(-held);
      }
      // (Audit 2026-12-11 M7: a model or provider Kea hasn't verified yet says so when it fails like a wrong id would.)
      const hint = unverifiedHint(job.provider, modelFor(kind, c), String(e?.message || e));
      if (hint !== String(e?.message || e)) throw new Error(hint);
      throw e;
    }
    // (Audit 2026-12-11 H1: the last try was cut off by Kea closing mid-send. Said plainly, once, with what to check.)
    if (s.interrupted) ctx.step(s.interrupted.sameRequestId ? `The last try of this was cut off when Kea closed while sending it. Kea sent the same request id again, so ${s.interrupted.provider} doesn’t charge for it twice.` : `The last try of this was cut off when Kea closed while sending it. ${s.interrupted.provider} may have made (and charged for) that one: check your ${s.interrupted.provider} account.`);
    if (s.reused) ctx.step(`Picked up the ${prov.title} job started before (${s.providerJob || s.id}); it isn’t paid for again.`);
    else if (s.providerJob) ctx.step(`${prov.title} job ${s.providerJob} started.`);
    if (s.state === 'pending') ctx.note(`Waiting for ${prov.title}${s.providerJob ? ` (job ${s.providerJob})` : ''}…`);
    const w = await gen('wait', { id: s.id, pollMs: Math.max(1, Number(c.pollSeconds) || 5) * 1000, timeoutMs: secs * 1000, run });
    if (kind !== 'clone') ledger.jobs.push(s.id);
    // What it really cost replaces what was held (a picked-up job was paid for before: nothing).
    const cost = s.reused ? 0 : typeof w.cost === 'number' ? w.cost : live ? held : prices[k].dollars;
    const delta = (cost || 0) - held;
    if (delta) {
      ledger.spent += delta;
      ctx.spend?.(delta);
    }
    if (kind === 'clone') ctx.step(`New ElevenLabs voice “${w.meta?.name || c.name}”: ${w.meta?.voice_id || '?'}${w.meta?.requires_verification ? ' (ElevenLabs asks you to verify it in your account before it can be used)' : ''}.`);
    else ctx.step(`${(w.files || []).map((f: any) => fileName(f.path)).join(', ')}${s.reused ? '' : ` · about ${money(cost)}`}`);
    // (Ad stress test 2026-12-09: run once per item, the item's own values (a caption, a deal, a language) were dropped,
    // so a caption couldn't follow its picture and a Slack line after it came out empty. They're kept now, under the
    // made file's own values.)
    out.push(...genItems(kind, job, w.files || [], cost ?? null, s.providerJob ? { job: s.providerJob } : {}, w.meta || null).map((it) => (carry ? { ...it, json: { ...carry, ...it.json } } : it)));
  }
  return out;
}

// (A step that fails part-way gives back what it made in this run (releaseJobs), so Continue doesn't pay for it again.)
for (const [type, kind] of Object.entries(KIND_OF_TYPE))
  registerRun(type, (ctx) => runGenerate(ctx, kind).catch(async (e) => {
    if (!ctx.dry) await releaseJobs(ctx);
    throw e;
  }), { paid: true });

// ---------- Assemble video ----------
/** Why index_media's result has nothing to caption from ('' when it has a transcript). */
export function captionNote(out: string): string {
  const line = out.split('\n').reverse().find((l) => l.trim().startsWith('['));
  try {
    const list = JSON.parse(line || '[]') as { transcript?: string }[];
    const t = String(list[0]?.transcript || 'none');
    if (/^\d+ segments?$/.test(t)) return /^0 /.test(t) ? 'no speech was heard in it.' : '';
    return t === 'none' ? 'it couldn’t be transcribed.' : t;
  } catch {
    return '';
  }
}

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
      const out = await tool(ctx, tabId, tools, 'index_media', { media_id: m.id });
      // (Video test 2026-12-20: with no speech model the transcript failed quietly and the run said Done, no captions.)
      const got = captionNote(out);
      if (got) ctx.step(`No captions for ${fileName(m.path)}: ${got}`);
    }
  }
  // The music's beats, so a style cuts the pictures on them.
  let beats: number[] | undefined;
  const song = media.find((m) => m.role === 'music');
  if (song && c.style !== 'none' && c.stBeats !== false) {
    try {
      const b = JSON.parse(await tool(ctx, tabId, tools, 'detect_beats', { media_id: song.id }));
      if (b.confidence >= 0.15) beats = b.beats;
    } catch {
      /* cut where they fall */
    }
  }
  const { plan, summary } = assemblePlan(media, { aspect: c.aspect, kenBurns: c.kenBurns, imageSeconds: c.imageSeconds, musicDb: c.musicDb, duck: c.duck, sfxDb: c.sfxDb, captions: c.captions, fadeOut: c.fadeOut, style: c.style, styleConfig: c, beats, endCard: { brand: c.brand, offer: c.offer, cta: c.cta }, guidelines: String(c.guidelines || ''), formatNotes: String(c.formatNotes || ''), platforms: String(c.platforms || '').split(/[,; ]+/).map((x) => x.trim().toLowerCase()).filter((x) => x && x !== 'auto') });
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
    const ex = assembleExport(project, c);
    ctx.note(ex.what === 'sound' ? 'Exporting the sound…' : 'Exporting the video…');
    const target = ex.path;
    const text = await tool(ctx, tabId, tools, 'export_video', { path: target, format: ex.format });
    video = /"path"\s*:\s*"([^"]+)"/.exec(text)?.[1]?.replace(/\\\\/g, '\\') || target;
    ctx.step(`Exported ${fileName(video)}.`);
  }
  return [{ json: { project, ...(video ? { video } : {}), ...summary, aspect: c.aspect || '9:16' }, files: [video || project] }];
});
