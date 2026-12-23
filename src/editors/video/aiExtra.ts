// Phase-2 video tools and MCP resources: understand raw clips (index), assemble them from an edit plan (apply_edl),
// caption them from the transcript, and export (lossless where possible). These flow to both the Claude sidebar and
// the MCP control server automatically (they're part of the video editor's AiHooks). Heavy work runs as jobs.
import type { AssistantTool } from '../../store';
import type { AssistantEnv } from './assistant';
import type { Project, Clip, MediaItem, TransitionType, TextStyle } from './model';
import { mediaOf, clipEnd, projectDuration, snapToFrame, serializeProject, TRANSITIONS } from './model';
import { clipsForMedia, overwrite, textClip, setTransition, defaultTransition, addTrack, freeTrack } from './ops';
import { mediaKey } from './media';
import { buildIndex, getIndex, indexSummary, tc, type MediaIndex } from './mediaIndex';
import { exportVideo } from './losslessExport';
import { buildMasks } from './segmentMask';
import { addCaptions } from './proEdit';
import { restyleCaptions } from './restyle';
import { laneTrack } from './lanes';
import type { CaptionLook } from './stylePresets';

const CAPTION_LOOKS: CaptionLook[] = ['clean', 'karaoke', 'pop', 'highlight', 'reveal', 'boxed', 'subtitle'];
import { getAlignment, alignmentSummary } from './scriptAlign';
import { startJob, jobStatus, type JobView } from '../../lib/jobs';

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

// A tool call may wait 4 minutes at most (the MCP tool timeout is 5): a longer job is waited for again.
const JOB_WAIT_MS = 240_000;
/** One job as a tool's answer: its result when done, why it failed, or how far it is. */
export function jobLine(j: JobView | null, id: string): string {
  if (!j) return `There is no job ${id} (only the last 20 are kept).`;
  if (j.status === 'done') return `Job ${id} (${j.kind}) is done.${j.result === undefined ? '' : `\n${typeof j.result === 'string' ? j.result : JSON.stringify(j.result, null, 1)}`}`;
  if (j.status === 'error') return `Job ${id} (${j.kind}) failed: ${j.error || j.note || 'no reason given'}.`;
  if (j.status === 'canceled') return `Job ${id} (${j.kind}) was canceled.`;
  return `Job ${id} (${j.kind}) is still running: ${Math.round(j.progress * 100)}%${j.note ? `, ${j.note}` : ''}. Call job_wait again with this id to keep waiting.`;
}
/** Wait for a job to end, up to `maxMs` (or until the run is stopped). `status` and `sleep` are replaceable for tests. */
export async function waitForJob(id: string, o: { maxMs?: number; stopped?: () => boolean; status?: (id: string) => JobView | null; sleep?: (ms: number) => Promise<void> } = {}): Promise<string> {
  const { maxMs = JOB_WAIT_MS, stopped = () => false, status = (x: string) => jobStatus(x) as JobView | null, sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) } = o;
  const t0 = Date.now();
  for (;;) {
    const j = status(id);
    if (!j || j.status !== 'running' || stopped() || Date.now() - t0 >= maxMs) return jobLine(j, id);
    await sleep(500);
  }
}

/* ---------- MCP resources (cheap reads of the index) ---------- */

export function videoResources(store: AssistantEnv['store'], tabId: string) {
  const p = store.getState().project;
  const out: { uri: string; name: string; mimeType: string; description?: string }[] = [{ uri: `kea://video/${tabId}/project`, name: 'Video project (JSON)', mimeType: 'application/json', description: 'The whole timeline as structured JSON (media bin, tracks, clips).' }];
  if (getAlignment(store)) out.push({ uri: `kea://video/${tabId}/script`, name: 'Script ↔ takes', mimeType: 'application/json', description: 'Every script line with its takes in the footage (times, scores, what was said) from align_script.' });
  for (const m of p.media) {
    const idx = getIndex(mediaKey(m));
    if (!idx) continue;
    out.push({ uri: `kea://video/${tabId}/media/${m.id}/index`, name: `${m.name} — index`, mimeType: 'application/json', description: 'Scenes, silences and a transcript summary.' });
    if (idx.transcript) out.push({ uri: `kea://video/${tabId}/media/${m.id}/transcript`, name: `${m.name} — transcript`, mimeType: 'text/plain', description: 'Timed transcript to edit from.' });
    if (idx.contactSheet) out.push({ uri: `kea://video/${tabId}/media/${m.id}/contactsheet`, name: `${m.name} — contact sheet`, mimeType: 'image/jpeg', description: 'Keyframes as one image.' });
  }
  return out;
}

const transcriptText = (idx: MediaIndex) => (idx.transcript ? idx.transcript.segments.map((s) => `[${tc(s.start)}–${tc(s.end)}] ${s.text}`).join('\n') : idx.transcriptNote || 'No transcript.');

export async function readVideoResource(store: AssistantEnv['store'], tabId: string, uri: string): Promise<{ text?: string; blob?: string; mimeType: string } | null> {
  const p = store.getState().project;
  if (uri === `kea://video/${tabId}/project`) return { text: serializeProject(p), mimeType: 'application/json' };
  if (uri === `kea://video/${tabId}/script`) {
    const a = getAlignment(store);
    return a ? { text: JSON.stringify(alignmentSummary(a)), mimeType: 'application/json' } : { text: 'No script yet — call align_script.', mimeType: 'text/plain' };
  }
  const m = new RegExp(`^kea://video/${tabId}/media/([^/]+)/(index|transcript|contactsheet)$`).exec(uri);
  if (!m) return null;
  const media = p.media.find((x) => x.id === m[1]);
  const idx = media && getIndex(mediaKey(media));
  if (!idx) return { text: `This clip hasn't been indexed yet — call index_media first.`, mimeType: 'text/plain' };
  if (m[2] === 'transcript') return { text: transcriptText(idx), mimeType: 'text/plain' };
  if (m[2] === 'contactsheet') return idx.contactSheet ? { blob: idx.contactSheet.split(',')[1], mimeType: 'image/jpeg' } : { text: 'No contact sheet.', mimeType: 'text/plain' };
  return { text: JSON.stringify({ mediaId: media!.id, duration: idx.duration, scenes: idx.scenes, silences: idx.silences, transcript: idx.transcript ? `${idx.transcript.segments.length} segments` : idx.transcriptNote }, null, 1), mimeType: 'application/json' };
}

/* ---------- The EDL applier (one undo step) ---------- */

export interface EdlEntry {
  kind: 'clip' | 'title' | 'gap';
  mediaId?: string;
  in?: number;
  out?: number;
  start?: number;
  transition?: { type?: TransitionType; duration?: number };
  text?: string;
  duration?: number;
  y?: number;
  style?: Partial<TextStyle>;
}
export interface Edl {
  replace?: boolean;
  settings?: { width?: number; height?: number; fps?: number };
  entries: EdlEntry[];
}

function applyEdl(p: Project, edl: Edl, resolve: (id: string) => MediaItem | undefined): string {
  if (edl.settings) {
    if (edl.settings.width) p.settings.width = even(edl.settings.width);
    if (edl.settings.height) p.settings.height = even(edl.settings.height);
    if (edl.settings.fps) p.settings.fps = Math.max(1, Math.round(edl.settings.fps));
  }
  if (edl.replace !== false) p.clips = [];
  const vTrack = p.tracks.find((t) => t.kind === 'video') || addTrack(p, 'video');
  const aTrack = p.tracks.find((t) => t.kind === 'audio') || addTrack(p, 'audio');
  const fps = p.settings.fps;
  const snap = (t: number) => Math.max(0, snapToFrame(t, fps));
  let at = 0;
  let n = 0;
  for (const e of edl.entries || []) {
    if (e.kind === 'clip') {
      const m = resolve(String(e.mediaId));
      if (!m) throw new Error(`EDL entry ${n + 1}: no media with id ${e.mediaId}.`);
      const start = snap(e.start !== undefined ? e.start : at);
      if (m.kind !== 'image') {
        const lo = e.in ?? 0;
        const hi = e.out ?? m.duration;
        if (!(lo >= 0) || !(hi > lo + 0.01) || (m.duration > 0 && hi > m.duration + 0.05)) throw new Error(`EDL entry ${n + 1}: in/out must be 0 ≤ in < out ≤ ${m.duration.toFixed(2)} s (the length of ${m.name}); got ${lo}–${hi}.`);
      } else if (e.in !== undefined && e.out !== undefined && !(e.out > e.in + 0.01)) throw new Error(`EDL entry ${n + 1}: out must be after in.`);
      const clips = clipsForMedia(p, m, start, { vTrack: m.kind === 'audio' ? undefined : vTrack.id, aTrack: aTrack.id, in: e.in, out: e.out, findFree: false });
      overwrite(p, clips);
      const vid = clips.find((c) => c.trackId === vTrack.id) || clips[0];
      at = Math.max(at, Math.max(...clips.map(clipEnd)));
      if (e.transition && vid) {
        const type = (e.transition.type && TRANSITIONS.some((x) => x.id === e.transition!.type) ? e.transition.type : 'dissolve') as TransitionType;
        const tr = defaultTransition(type);
        setTransition(p, vid.id, 'in', e.transition.duration ? { ...tr, duration: e.transition.duration } : tr);
      }
      n++;
    } else if (e.kind === 'title') {
      const dur = Math.max(0.1, e.duration ?? 3);
      const c = textClip(p, snap(e.start ?? at), dur, mapStyle(e.text ?? '', e.style), undefined);
      if (e.y !== undefined) c.props.y = e.y;
      overwrite(p, [c]);
      n++;
    } else if (e.kind === 'gap') {
      at += Math.max(0, e.duration ?? 0);
    }
  }
  return `Assembled ${n} item${n === 1 ? '' : 's'}; timeline is ${projectDuration(p).toFixed(1)} s.`;
}

const mapStyle = (text: string, s: Partial<TextStyle> = {}): Partial<TextStyle> => {
  const out: Partial<TextStyle> = { text };
  for (const k of ['font', 'size', 'color', 'bold', 'italic', 'align', 'box', 'outline', 'outlineWidth'] as const) if ((s as any)[k] !== undefined) (out as any)[k] = (s as any)[k];
  return out;
};

/* ---------- SRT ---------- */

const srtTime = (t: number) => {
  // Round to whole milliseconds first, so 1.9996 s is 00:00:02,000 (not 00:00:01,1000).
  const all = Math.round(Math.max(0, t) * 1000);
  const h = Math.floor(all / 3600000);
  const m = Math.floor((all % 3600000) / 60000);
  const s = Math.floor((all % 60000) / 1000);
  const ms = all % 1000;
  const pad = (x: number, n = 2) => String(x).padStart(n, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms, 3)}`;
};
const toSrt = (segs: { start: number; end: number; text: string }[]) => segs.map((s, i) => `${i + 1}\n${srtTime(s.start)} --> ${srtTime(s.end)}\n${s.text}\n`).join('\n');
function parseSrt(text: string): { start: number; end: number; text: string }[] {
  const t = (x: string) => {
    const m = /(\d+):(\d+):(\d+)[,.](\d+)/.exec(x);
    return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4] / 1000 : 0;
  };
  return text
    .replace(/\r/g, '')
    .split(/\n\n+/)
    .map((block) => {
      const lines = block.split('\n').filter((l) => l.trim());
      const ti = lines.findIndex((l) => l.includes('-->'));
      if (ti < 0) return null;
      const [a, b] = lines[ti].split('-->');
      return { start: t(a), end: t(b), text: lines.slice(ti + 1).join('\n') };
    })
    .filter((x): x is { start: number; end: number; text: string } => !!x && !!x.text);
}

/* ---------- Tools ---------- */

export function extraVideoTools(env: AssistantEnv, tabId: string): AssistantTool[] {
  const { store } = env;
  const fps = () => store.getState().project.settings.fps;
  const snap = (t: number) => Math.max(0, snapToFrame(t, fps()));
  const edit = (label: string, fn: (p: Project) => string) => {
    let msg = '';
    store.getState().commit(label, (p) => {
      msg = fn(p);
    });
    return msg;
  };
  const mediaById = (id?: string) => store.getState().project.media.find((m) => m.id === id);
  const captionTrack = (p: Project, name?: string) => {
    if (name) {
      const t = p.tracks.find((x) => x.name.toLowerCase() === name.toLowerCase());
      if (!t || t.kind !== 'video') throw new Error(`No video track called ${name}.`);
      return t;
    }
    return freeTrack(p, 'video', 0, projectDuration(p) || 1, undefined, true);
  };

  return [
    {
      name: 'job_wait',
      effect: 'read',
      description: 'Wait for long-running work a tool started (indexing, exporting, a rough cut, loudness) and get its result. Waits up to about 4 minutes; if the job is still running then, call it again with the same id.',
      input_schema: { type: 'object', properties: { jobId: { type: 'string', description: 'The job id the tool gave' } }, required: ['jobId'] },
      run: (i, isStopped) => waitForJob(String(i.jobId || ''), { stopped: () => !!isStopped?.() })
    },
    {
      name: 'read_index',
      description: 'Read what index_media made for a clip: its timed transcript (to edit from), or its scenes and silences.',
      input_schema: { type: 'object', properties: { media_id: { type: 'string', description: 'Bin media id' }, what: { type: 'string', enum: ['transcript', 'index'], description: 'transcript (default): the timed transcript. index: scenes, silences and a transcript summary.' } }, required: ['media_id'] },
      run(i) {
        const media = mediaById(String(i.media_id || ''));
        if (!media) throw new Error(`No media with id ${i.media_id}.`);
        const idx = getIndex(mediaKey(media));
        if (!idx) return 'This clip hasn’t been indexed yet. Call index_media, then job_wait.';
        if (i.what === 'index') return JSON.stringify({ mediaId: media.id, duration: idx.duration, scenes: idx.scenes, silences: idx.silences, transcript: idx.transcript ? `${idx.transcript.segments.length} segments` : idx.transcriptNote }, null, 1);
        return transcriptText(idx);
      }
    },
    {
      name: 'index_media',
      description: 'Build a local index of a clip so you can edit it cheaply: a timed transcript (the speech model downloads once if none is installed), scene-change list, silence spans and a keyframe contact sheet. Runs as a job: call job_wait with the jobId it returns, then read_index for the transcript or the scenes and silences. With no media_id, indexes every clip in the bin.',
      input_schema: { type: 'object', properties: { media_id: { type: 'string', description: 'Bin media id; omit to index all.' } } },
      run(i) {
        const items = i.media_id ? [mediaById(i.media_id)].filter(Boolean) as MediaItem[] : store.getState().project.media.filter((m) => m.kind !== 'image');
        if (!items.length) return 'There’s nothing to index (import a clip first).';
        const jobId = startJob('index', async (onProgress, signal) => {
          const summaries: ReturnType<typeof indexSummary>[] = [];
          for (let k = 0; k < items.length; k++) {
            const idx = await buildIndex(items[k], (p, note) => onProgress((k + p) / items.length, note ? `${items[k].name}: ${note}` : undefined), signal);
            summaries.push(indexSummary(idx));
          }
          return summaries;
        });
        return `Indexing ${items.length} clip${items.length === 1 ? '' : 's'} (job ${jobId}). Call job_wait {jobId:"${jobId}"}, then read_index {media_id, what:"transcript"} for the transcript.`;
      }
    },
    {
      name: 'apply_edl',
      description:
        'Assemble the timeline from an edit plan, in one undo step. edl = {replace?:true (clear first), settings?:{width,height,fps}, entries:[…]}. An entry is {kind:"clip", mediaId, in?, out?, start?, transition?:{type,duration}} (clips append end-to-end unless start is given; a video clip auto-links its audio), {kind:"title", text, start?, duration, y?, style?}, or {kind:"gap", duration}. Build it from the transcript/scenes/silences you read. Import files first (add_media_to_timeline with a path, or kea_open_file) so they’re in the bin.',
      input_schema: {
        type: 'object',
        properties: {
          edl: {
            type: 'object',
            properties: {
              replace: { type: 'boolean' },
              settings: { type: 'object', properties: { width: { type: 'number' }, height: { type: 'number' }, fps: { type: 'number' } } },
              entries: { type: 'array', items: { type: 'object', properties: { kind: { type: 'string', enum: ['clip', 'title', 'gap'] }, mediaId: { type: 'string' }, in: { type: 'number' }, out: { type: 'number' }, start: { type: 'number' }, duration: { type: 'number' }, text: { type: 'string' }, y: { type: 'number' }, transition: { type: 'object' }, style: { type: 'object' } }, required: ['kind'] } }
            },
            required: ['entries']
          }
        },
        required: ['edl']
      },
      run(i) {
        const edl = i.edl as Edl;
        if (!edl || !Array.isArray(edl.entries)) throw new Error('Give an edl with an entries array.');
        for (const e of edl.entries) if (e.kind === 'clip' && !mediaById(e.mediaId)) throw new Error(`No media with id ${e.mediaId} in the bin. Import it first.`);
        return edit('Apply edit plan', (p) => applyEdl(p, edl, (id) => p.media.find((m) => m.id === id)));
      }
    },
    {
      name: 'add_captions',
      description: 'Add burned-in captions from a clip’s transcript (index_media it first). Each caption appears as it’s said, wherever that clip sits (trims and cuts are followed). karaoke: true (or a colour) highlights each word as it’s spoken — exact with a "+ word timing" speech model. One undo step.',
      input_schema: { type: 'object', properties: { media_id: { type: 'string' }, track: { type: 'string', description: 'Video track name; default a new top track.' }, max_words: { type: 'number', description: 'Words per caption (default 5, 3 for karaoke).' }, karaoke: { description: 'true, or a highlight colour like "#FFD400".' }, mode: { type: 'string', enum: ['current', 'progress'], description: 'Karaoke: highlight just the current word, or every word said so far.' } }, required: [] },
      run(i) {
        const proj = store.getState().project;
        const media = i.media_id ? mediaById(i.media_id) : proj.media.find((m) => getIndex(mediaKey(m))?.transcript);
        if (!media) throw new Error('No indexed clip with a transcript. Run index_media first.');
        const idx = getIndex(mediaKey(media));
        if (!idx) throw new Error('Index this clip first with index_media.');
        if (!idx.transcript || !idx.transcript.segments.length) throw new Error(idx.transcriptNote || 'No speech was found in this clip.');
        return edit('Add captions', (p) => {
          const track = captionTrack(p, i.track);
          const n = addCaptions(p, media, track.id, { maxWords: i.max_words, karaoke: i.karaoke, mode: i.mode });
          return `Added ${n} caption${n === 1 ? '' : 's'} on ${track.name}.`;
        });
      }
    },
    {
      name: 'export_captions',
      description: 'Return a clip’s transcript as SRT or VTT subtitle text.',
      input_schema: { type: 'object', properties: { media_id: { type: 'string' }, format: { type: 'string', enum: ['srt', 'vtt'] } }, required: [] },
      run(i) {
        const proj = store.getState().project;
        const media = i.media_id ? mediaById(i.media_id) : proj.media.find((m) => getIndex(mediaKey(m))?.transcript);
        const idx = media && getIndex(mediaKey(media));
        if (!idx?.transcript) throw new Error('No transcript. Run index_media first.');
        const srt = toSrt(idx.transcript.segments);
        return (i.format === 'vtt' ? 'WEBVTT\n\n' + srt.replace(/,(\d{3})/g, '.$1') : srt);
      }
    },
    {
      name: 'import_captions',
      description: `Turn SRT subtitle text into burned-in caption clips at those times. One undo step. look (optional): ${CAPTION_LOOKS.join(', ')}: kinetic captions of max_words words, each word timed across its cue (karaoke lights the word being said, pop pops it, highlight puts a box behind it, reveal shows words as they're said), placed inside the platforms' safe zone.`,
      input_schema: { type: 'object', properties: { srt: { type: 'string' }, track: { type: 'string' }, look: { type: 'string', enum: CAPTION_LOOKS }, max_words: { type: 'number' }, accent: { type: 'string', description: 'Highlight colour, e.g. "#FFD400".' }, text: { type: 'object', description: 'The text treatment: {font, case: sentence|upper|lower, treatment: shadow|pill|outline|plate, weight}.' } }, required: ['srt'] },
      run(i) {
        const cues = parseSrt(String(i.srt || ''));
        if (!cues.length) throw new Error('No captions found in that text.');
        return edit('Import captions', (p) => {
          // (A caption look goes on the Captions lane, which the styles keep above the effects.)
          const track = i.look && !i.track ? laneTrack(p, 'captions') : captionTrack(p, i.track);
          // (Inside the platforms' safe band on a tall frame; a soft rounded plate that fades in and out.)
          const tall = p.settings.height > p.settings.width * 1.2;
          const y = Math.round(p.settings.height * (tall ? 0.1 : 0.33));
          const k = Math.min(p.settings.width, p.settings.height) / 1080;
          for (const c of cues) {
            const t = textClip(p, snap(c.start), Math.max(0.3, c.end - c.start), { text: c.text, align: 'center', box: '#000000', boxOpacity: 62, boxRadius: Math.round(24 * k), animIn: 'fade', animOut: 'fade', animDuration: 0.1, role: 'caption' }, track.id);
            t.props.y = y;
            overwrite(p, [t]);
          }
          if (i.look && CAPTION_LOOKS.includes(i.look) && track.name.toLowerCase() === 'captions') {
            const n = restyleCaptions(p, i.look, { maxWords: typeof i.max_words === 'number' ? i.max_words : undefined, accent: i.accent, text: i.text && typeof i.text === 'object' ? i.text : undefined });
            return `Added ${cues.length} caption${cues.length === 1 ? '' : 's'} on ${track.name}, in the ${i.look} look (${n} on screen in turn).`;
          }
          return `Added ${cues.length} caption${cues.length === 1 ? '' : 's'} on ${track.name}.`;
        });
      }
    },
    {
      name: 'remove_background',
      description:
        'Remove the background from a video clip with on-device AI — no green screen. The subject is cut out and whatever is behind the clip (another track, or the project background) shows through. Needs a background-removal model installed in Settings → AI image tools (MODNet is a small, fast default). Masks are precomputed as a job (call job_wait with the jobId it returns); the cutout appears in both preview and export once it finishes. Target a clip with clip_id, or every clip using a bin item with media_id. enabled:false turns it back off.',
      input_schema: { type: 'object', properties: { clip_id: { type: 'string' }, media_id: { type: 'string', description: 'Affects all clips using this bin item.' }, enabled: { type: 'boolean', description: 'Default true.' } }, required: [] },
      run(i) {
        const enabled = i.enabled !== false;
        const proj = store.getState().project;
        let media: MediaItem | undefined;
        const targets = proj.clips.filter((c) => {
          if (c.kind !== 'media') return false;
          if (i.clip_id) return c.id === i.clip_id;
          if (i.media_id) return c.mediaId === i.media_id;
          return false;
        });
        if (!targets.length) throw new Error('Give a clip_id or media_id that matches a video clip on the timeline.');
        const msg = edit(enabled ? 'Remove background' : 'Restore background', (p) => {
          let n = 0;
          for (const c of p.clips) {
            if (c.kind !== 'media') continue;
            if (i.clip_id ? c.id === i.clip_id : i.media_id ? c.mediaId === i.media_id : false) {
              c.removeBg = { enabled };
              if (!media) media = mediaOf(p, c) || undefined;
              n++;
            }
          }
          return `${enabled ? 'Enabled' : 'Disabled'} AI background removal on ${n} clip${n === 1 ? '' : 's'}.`;
        });
        if (!enabled) return msg;
        if (!media || media.kind === 'image') throw new Error('Background removal needs a video clip.');
        const target = media;
        const jobId = startJob('segment', async (onProgress, signal) => buildMasks(target, onProgress, signal));
        return `${msg} Masking frames (job ${jobId}). Call job_wait {jobId:"${jobId}"}; once done the cutout shows in preview and export.`;
      }
    },
    {
      name: 'export_video',
      description: 'Export the timeline to a file (runs as a job: call job_wait with its id). With lossless:true, stream-copies with no re-encode when the timeline is a single unmodified trimmed clip, otherwise re-encodes (the result says which). format: mp4 (default), webm, m4a or wav. Optional: width/height (keeps the aspect if one is given), fps, quality (medium|high|very-high), bitrate_kbps (overrides quality), codec (avc = plays everywhere, hevc = smaller, av1 = smallest; vp9/av1 in webm), hardware (auto = graphics card when available, best quality per bit | on | off = software), range [start, end] seconds (default the in/out marks or everything).',
      input_schema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Absolute output path.' },
          lossless: { type: 'boolean' },
          format: { type: 'string', enum: ['mp4', 'webm', 'm4a', 'wav'] },
          width: { type: 'number' },
          height: { type: 'number' },
          fps: { type: 'number' },
          quality: { type: 'string', enum: ['medium', 'high', 'very-high'] },
          bitrate_kbps: { type: 'number' },
          codec: { type: 'string', enum: ['auto', 'avc', 'hevc', 'av1', 'vp9'] },
          hardware: { type: 'string', enum: ['auto', 'on', 'off'] },
          range: { type: 'array', items: { type: 'number' } }
        },
        required: ['path']
      },
      run(i) {
        if (!i.path) throw new Error('Give an absolute output path.');
        const project = store.getState().project;
        const jobId = startJob('export', async (onProgress, signal) => {
          const range: [number, number] | undefined = Array.isArray(i.range) && i.range.length === 2 ? [Number(i.range[0]), Number(i.range[1])] : project.inPoint !== null && project.outPoint !== null ? [project.inPoint, project.outPoint] : undefined;
          const r = await exportVideo(project, { path: String(i.path), lossless: !!i.lossless, format: i.format, width: i.width, height: i.height, fps: i.fps, quality: i.quality, bitrate: i.bitrate_kbps, codec: i.codec, hardware: i.hardware, range }, (f, note) => onProgress(f, note), signal);
          return r;
        });
        return `Exporting (job ${jobId}). Call job_wait {jobId:"${jobId}"}; the result says the output path and whether it was stream-copied or re-encoded.`;
      }
    }
  ];
}
