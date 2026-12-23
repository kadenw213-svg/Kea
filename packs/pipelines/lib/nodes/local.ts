// Pipelines, "On this PC (free)" (Kea 0.137): what the local steps do (declared in ../localSpecs.ts and, for the
// Voice-over provider, ../genSpecs.ts). Each first makes sure its model is on this PC: a run the person started asks
// before a first download (with the size); a run a trigger started never downloads and says how to get the model.
// The download's progress shows in the run log. The work runs in the main process (electron/core/engine/local.cjs,
// the Kea engine) or, for Whisper and OCR, the code Kea already uses for captions and scanned PDFs.
import { api } from '../../../../src/core/packs/api/api';
import { ask } from '../../../../src/core/packs/api/store';
import { registerRun, fileName, filesIn, joinPath, textIn, type RunCtx } from '../runtime';
import { downloadDecision, downloadQuestion, localModel, progressText, refuseText, sizeText, type LocalState } from '../localModels';
import { AUDIO_VIDEO, PICTURE, fieldsSchema, localPrompt, srtOf } from '../localSpecs';
import { genItems, planJobs, type GenKind } from '../genSpecs';
import type { Item } from '../types';

/** One call to the main process's local side; its { error } becomes a thrown error in its own words. */
export async function local(op: string, args: Record<string, any> = {}): Promise<any> {
  if (!api.pipelinesLocal) throw new Error('This copy of Kea can’t run models on this PC yet. Restart Kea to finish its update.');
  const r = await api.pipelinesLocal(op, args);
  if (r && typeof r === 'object' && typeof r.error === 'string') throw new Error(r.error);
  return r;
}

/** Ask before a first download; true when the person agreed. */
export async function confirmDownload(key: string): Promise<boolean> {
  const q = downloadQuestion(key);
  const b = await ask(q.title, q.message, [
    { id: 'cancel', label: 'Not now' },
    { id: 'ok', label: `Download (${sizeText(localModel(key)?.size || 0)})`, primary: true }
  ]);
  return b === 'ok';
}

/** Make sure a step's model is on this PC (asking first, downloading with progress in the run log). */
export async function ensureModel(ctx: RunCtx, key: string): Promise<void> {
  const state: LocalState = await local('state', { key });
  const d = downloadDecision(state, { trigger: ctx.trigger, dry: ctx.dry });
  if (d === 'ready') return;
  if (d === 'refuse') throw new Error(refuseText(key));
  ctx.note(`Waiting for you: download ${localModel(key)?.label || key}?`);
  if (!(await confirmDownload(key))) throw new Error(`Not downloaded, so this step didn’t run. ${refuseText(key).split('. ')[1] || ''}`.trim());
  ctx.note(progressText(key, state));
  const off = api.onPipelinesLocalState?.((s) => s.key === key && ctx.note(progressText(key, s as LocalState)));
  ctx.onStop(() => void local('pause', { key }).catch(() => {}));
  try {
    await local('ensure', { key });
  } finally {
    off?.();
  }
  ctx.step(`Downloaded ${localModel(key)?.label || key} (${sizeText(localModel(key)?.size || 0)}); it stays on this PC.`);
}

// ---------- Voice-over, On this PC ----------
/** The Voice-over step with the "local" provider (called from nodes/generate.ts). */
export async function runLocalVoice(ctx: RunCtx, kind: GenKind, NOTHING: string): Promise<Item[]> {
  const c = ctx.config;
  const key = String(c.localModel || 'tts/kokoro');
  const jobs = planJobs(kind, c);
  if (!jobs.length) throw new Error(NOTHING);
  await ensureModel(ctx, key);
  const folder = String(c.folder || '').trim() || joinPath(ctx.folder, 'Generated');
  const name = String(c.fileName || '').trim() || ctx.node.title;
  const base = ctx.index !== undefined ? `${name} ${ctx.index + 1}` : name;
  const out: Item[] = [];
  for (let k = 0; k < jobs.length; k++) {
    if (ctx.stopped()) throw new Error('Stopped.');
    const job = jobs[k];
    ctx.note(`Saying it on this PC${jobs.length > 1 ? ` (${k + 1} of ${jobs.length})` : ''}: ${job.label}…`);
    const r = await local('speak', { model: key.split('/')[1], voice: job.params.voice, text: job.params.text, speed: job.params.speed, folder, name: jobs.length > 1 ? `${base} ${k + 1}` : base });
    ctx.step(`${fileName(r.path)} · ${r.seconds} s of speech in ${(r.ms / 1000).toFixed(1)} s, free`);
    out.push(...genItems(kind, job, [{ path: r.path, kind: 'audio', bytes: r.bytes }], 0, { seconds: r.seconds, voice: job.params.voice }));
  }
  return out;
}

// ---------- Transcribe ----------
registerRun('transcribe', async (ctx) => {
  const c = ctx.config;
  const key = String(c.localModel || 'speech/base-words');
  const files = [...new Set([...filesIn(ctx.items), ...(Array.isArray(c.files) ? c.files : [])])].filter((f) => AUDIO_VIDEO.test(f)).slice(0, Math.max(1, Number(c.maxFiles) || 20));
  if (!files.length) throw new Error('No sound or video files came in to transcribe (WAV, MP3, M4A, MP4, MOV…).');
  await ensureModel(ctx, key);
  const { decodeMono16k } = await import('../../../../src/core/packs/api/videoMediaIndex');
  const { forgetInput } = await import('../../../../src/core/packs/api/videoMedia');
  const { transcribe } = await import('../../../../src/core/packs/api/transcribe');
  const timing = String(c.timing || 'phrases');
  const out: Item[] = [];
  for (const [k, f] of files.entries()) {
    if (ctx.stopped()) throw new Error('Stopped.');
    ctx.note(`Listening to ${fileName(f)}${files.length > 1 ? ` (${k + 1} of ${files.length})` : ''}…`);
    let audio: Float32Array | null;
    try {
      audio = await decodeMono16k(f);
    } finally {
      forgetInput(f);
    }
    if (!audio || !audio.length) {
      ctx.step(`${fileName(f)} has no sound Kea can read; skipped.`);
      continue;
    }
    const seconds = Math.round((audio.length / 16000) * 100) / 100;
    const t0 = Date.now();
    const t = await transcribe(audio, { timestamps: timing === 'words' ? 'word' : timing === 'none' ? false : true, model: key.split('/')[1] });
    let srt = '';
    if (c.srt && t.segments.length) {
      const dir = String(c.folder || '').trim() || ctx.folder;
      srt = joinPath(dir, `${fileName(f).replace(/\.[^.]+$/, '')}.srt`);
      await api.writeFile(srt, new TextEncoder().encode(srtOf(t.segments)));
    }
    ctx.step(`${fileName(f)}: ${t.text.split(/\s+/).filter(Boolean).length} words from ${seconds} s in ${((Date.now() - t0) / 1000).toFixed(1)} s${srt ? `; captions ${fileName(srt)}` : ''}`);
    out.push({ json: { file: fileName(f), path: f, text: t.text, seconds, segments: timing === 'none' ? [] : t.segments, ...(t.words && timing === 'words' ? { words: t.words } : {}), model: key, ...(srt ? { captions: srt } : {}) }, text: t.text, files: srt ? [srt] : [] });
  }
  return out;
});

// ---------- AI step (on this PC) ----------
registerRun('ai-local', async (ctx) => {
  const c = ctx.config;
  const key = String(c.localModel || 'llm/light');
  if (!String(c.prompt || '').trim()) throw new Error('Say what it should do.');
  await ensureModel(ctx, key);
  const input = textIn(ctx.items) || ctx.items.map((i) => (i.json && Object.keys(i.json).length ? JSON.stringify(i.json) : '')).filter(Boolean).join('\n');
  const { names, schema } = fieldsSchema(String(c.fields || ''));
  const prompt = localPrompt(String(c.prompt), String(ctx.node.config.prompt || ''), input);
  ctx.note(`Thinking on this PC (${localModel(key)?.label || key})…`);
  const t0 = Date.now();
  const r = await local('llm', {
    tier: key.split('/')[1],
    system: String(c.system || '').trim() || 'You are a careful assistant inside an automation. Do exactly what is asked, briefly. No preamble.',
    prompt,
    maxTokens: Math.round((Number(c.maxTokens) || 300) * 1.4),
    temperature: Number.isFinite(Number(c.temperature)) ? Number(c.temperature) : 0.2,
    ...(schema ? { jsonSchema: schema } : {})
  });
  const answer = String(r.text || '').trim();
  let fields: Record<string, any> = {};
  if (schema) {
    try {
      fields = JSON.parse(answer);
    } catch {
      throw new Error('The model on this PC didn’t answer with the fields asked for. Try a bigger model, or simpler fields.');
    }
    fields = Object.fromEntries(names.map((n) => [n, fields[n] ?? '']));
  }
  ctx.step(`Answered in ${((Date.now() - t0) / 1000).toFixed(1)} s on this PC, free.`);
  return [{ json: { ...(ctx.items.length === 1 ? ctx.items[0].json || {} : {}), answer, ...fields, model: key }, text: schema ? names.map((n) => `${n}: ${fields[n]}`).join('\n') : answer }];
});

// ---------- Read text in pictures ----------
registerRun('ocr', async (ctx) => {
  const c = ctx.config;
  const files = [...new Set([...filesIn(ctx.items), ...(Array.isArray(c.files) ? c.files : [])])].filter((f) => PICTURE.test(f));
  if (!files.length) throw new Error('No pictures came in to read (PNG, JPG, WEBP…).');
  const { getOcrWorker } = await import('../../../../src/core/packs/api/pdfSecurity');
  ctx.note('Starting the text reader…');
  // (tesseract.js rejects with plain strings: give them words.)
  const plain = (e: any) => new Error(`The text reader couldn’t read it: ${typeof e === 'string' ? e : e?.message || JSON.stringify(e)}`);
  const worker = await getOcrWorker().catch((e) => Promise.reject(plain(e)));
  const min = Math.max(0, Math.min(100, Number(c.minConfidence) || 0));
  const out: Item[] = [];
  for (const [k, f] of files.entries()) {
    if (ctx.stopped()) throw new Error('Stopped.');
    ctx.note(`Reading ${fileName(f)}${files.length > 1 ? ` (${k + 1} of ${files.length})` : ''}…`);
    const url = api.video?.mediaUrl ? api.video.mediaUrl(f) : '';
    if (!url) throw new Error('This copy of Kea can’t open pictures for reading. Restart Kea to finish its update.');
    const blob = await (await fetch(url)).blob();
    const { data } = await worker.recognize(blob).catch((e: any) => Promise.reject(plain(e)));
    const lines: any[] = (data?.lines || []).filter((l: any) => !min || (l.confidence ?? 100) >= min);
    const text = min && data?.lines ? lines.map((l) => String(l.text || '').trim()).filter(Boolean).join('\n') : String(data?.text || '').trim();
    ctx.step(`${fileName(f)}: ${text.split(/\s+/).filter(Boolean).length} words (${Math.round(data?.confidence || 0)}% sure)`);
    out.push({ json: { file: fileName(f), path: f, text, confidence: Math.round(data?.confidence || 0) }, text, files: [f] });
  }
  return out;
});
