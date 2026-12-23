// Runs inside an Electron window (exportElectron.cjs), bundled by test/video/freeRun.mjs. Kea 0.151's free-format
// cuts, built and exported for real, then measured against the quality floor:
// - each case's edit_plan (from a storyboard: an AI's, or a fixed one in the tests) applied to stand-in media, captions
//   in the style's look, the floor applied (as the director's check_quality does), the mix normalised (as
//   normalize_loudness does), exported with Kea's real exporter;
// - measured on the export: clicks and level jumps at every audio edit, LUFS and true peak; on the music-only mix (the
//   exporter's own mixer): its fade in, duck depth under speech, envelope smoothness, the ending;
// - measured on the layout: every overlay's box (real canvas text widths) against each platform's UI zones, pop-ins,
//   elements on a cut, type problems; the same for a second export shape;
// - frames with the platforms' UI drawn over them (zones, and each overlay's box: green clear, red under the UI).
// Results go out as "@@ {json}" console lines.
import { Input, BufferSource, ALL_FORMATS, CanvasSink, AudioBufferSink } from 'mediabunny';
import { newProject, projectDuration, clipEnd, type MediaItem, type Project } from '../../../src/editors/video/model';
import { probe } from '../../../src/editors/video/media';
import { exportProject } from '../../../src/editors/video/exporter';
import { mixdown } from '../../../src/editors/video/audio';
import { measureLoudness } from '../../../src/editors/video/loudness';
import { applyPlan } from '../../../src/editors/video/proEdit';
import { restyleCaptions } from '../../../src/editors/video/restyle';
import { laneTrack } from '../../../src/editors/video/lanes';
import { textClip, overwrite } from '../../../src/editors/video/ops';
import { textFont } from '../../../src/editors/video/compositor';
import { synthRoomTone, wavOf } from '../../../src/editors/video/sfxSynth';
import { audioEdits, checkQuality, editPointProblems, fixQuality, levelDb, maxSlopeDb, overlayElements, platformsFor, truePeakDb, uiZones, type Platform } from '../../../src/editors/video/guardrails';
import { useSettings } from '../../../src/core/settings';

declare const require: any;
const fs = require('fs');
const path = require('path');
const out = (o: any) => console.log('@@ ' + JSON.stringify(o));

interface Case {
  name: string;
  files: { id: string; path: string }[];
  plan: any;
  cues: { start: number; end: number; text: string }[];
  captions: { look: string; maxWords?: number; text?: any; accent?: string; size?: number; y?: number; outline?: number; upper?: boolean } | null;
  platforms: string[];
  alt?: { width: number; height: number; platforms?: string[] };
  export: { width: number; height: number; fps: number };
  lufs: number;
  snaps?: number[];
}
interface Cfg {
  dir: string;
  cases: Case[];
}

const cv = document.createElement('canvas').getContext('2d')!;
/** Real text widths, as the compositor draws them. */
const measure = (line: string, st: any) => {
  cv.font = textFont(st);
  if ('letterSpacing' in cv) (cv as any).letterSpacing = st.letterSpacing ? `${(st.letterSpacing * st.size).toFixed(2)}px` : '0px';
  return cv.measureText(line).width;
};

async function decodeAudio(file: string): Promise<{ x: Float32Array; ch: Float32Array[]; rate: number } | null> {
  const input = new Input({ source: new BufferSource(new Uint8Array(fs.readFileSync(file))), formats: ALL_FORMATS });
  const at = await input.getPrimaryAudioTrack();
  if (!at) return null;
  const parts: AudioBuffer[] = [];
  for await (const { buffer } of new AudioBufferSink(at).buffers()) parts.push(buffer);
  const rate = parts[0]?.sampleRate || 48000;
  const n = parts.reduce((a, b) => a + b.length, 0);
  const ch = [new Float32Array(n), new Float32Array(n)];
  let o = 0;
  for (const b of parts) {
    for (let k = 0; k < 2; k++) ch[k].set(b.getChannelData(Math.min(k, b.numberOfChannels - 1)), o);
    o += b.length;
  }
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = (ch[0][i] + ch[1][i]) / 2;
  return { x, ch, rate };
}

/** Frames of an exported file with the platforms' UI zones and each overlay's box drawn on (for a person to look at). */
async function overlaySheet(file: string, p: Project, platforms: Platform[], times: number[], to: string, title: string) {
  const input = new Input({ source: new BufferSource(new Uint8Array(fs.readFileSync(file))), formats: ALL_FORMATS });
  const vt = await input.getPrimaryVideoTrack();
  if (!vt) return null;
  const duration = await input.computeDuration();
  const W = p.settings.width;
  const H = p.settings.height;
  const tw = 360;
  const th = Math.round((tw * H) / W);
  const sink = new CanvasSink(vt, { width: tw, height: th, fit: 'fill' });
  const zones = uiZones(platforms, W, H);
  const els = overlayElements(p, measure);
  const sheet = document.createElement('canvas');
  sheet.width = tw * times.length;
  sheet.height = th + 28;
  const g = sheet.getContext('2d')!;
  g.fillStyle = '#111';
  g.fillRect(0, 0, sheet.width, sheet.height);
  const k = tw / W;
  const colours: Record<string, string> = { tiktok: '#ff2d55', reels: '#c13584', shorts: '#ff0000', youtube: '#ff8800', linkedin: '#0a66c2', x: '#9aa0a6' };
  for (const [i, t] of times.entries()) {
    const c = await sink.getCanvas(Math.min(t, duration - 0.05));
    const x0 = i * tw;
    if (c) g.drawImage(c.canvas as any, x0, 0, tw, th);
    g.save();
    g.beginPath();
    g.rect(x0, 0, tw, th);
    g.clip();
    for (const z of zones) {
      g.fillStyle = `${colours[z.platform] || '#fff'}33`;
      g.strokeStyle = colours[z.platform] || '#fff';
      g.lineWidth = 1;
      g.fillRect(x0 + z.x * k, z.y * k, z.w * k, z.h * k);
      g.strokeRect(x0 + z.x * k, z.y * k, z.w * k, z.h * k);
    }
    for (const e of els.filter((e) => e.rect && t >= e.start && t < e.end)) {
      const r = e.rect!;
      const under = zones.some((z) => Math.max(0, Math.min(r.x + r.w, z.x + z.w) - Math.max(r.x, z.x)) * Math.max(0, Math.min(r.y + r.h, z.y + z.h) - Math.max(r.y, z.y)) > r.w * r.h * 0.02);
      g.strokeStyle = under ? '#ff3b30' : '#34c759';
      g.lineWidth = 2;
      g.strokeRect(x0 + r.x * k, r.y * k, r.w * k, r.h * k);
    }
    g.restore();
    g.fillStyle = '#ddd';
    g.font = '12px Inter, sans-serif';
    g.fillText(`${title} · ${t.toFixed(1)} s`, x0 + 6, th + 18);
  }
  const b64 = sheet.toDataURL('image/png').split(',')[1];
  fs.writeFileSync(to, Buffer.from(b64, 'base64'));
  return to;
}

async function exportTo(p: Project, file: string, e: { width: number; height: number; fps: number }) {
  useSettings.setState((s: any) => ({ values: { ...s.values, 'video.renderer': 'studio' } }));
  const total = projectDuration(p);
  await exportProject(p, { format: 'mp4', width: e.width, height: e.height, fps: e.fps, quality: 'medium', bitrate: 0, range: [0, total], audio: true, path: file, codec: 'avc', hardware: 'auto' } as any, () => {}, new AbortController().signal);
  return total;
}

const idsIn = (v: any, map: Record<string, string>): any => {
  if (Array.isArray(v)) return v.map((x) => idsIn(x, map));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typeof x === 'string' && map[x] && /media_id|room_tone|^(whoosh|pop|hit)$/.test(k) ? map[x] : idsIn(x, map)]));
  return v;
};

async function runCase(cfg: Cfg, c: Case) {
  const dir = path.join(cfg.dir, c.name);
  fs.mkdirSync(dir, { recursive: true });
  // The bin: stand-in clips, voice, music, and Kea's own room tone.
  const bin: MediaItem[] = [];
  const map: Record<string, string> = {};
  const room = path.join(dir, 'Kea room tone.wav');
  fs.writeFileSync(room, Buffer.from(wavOf(synthRoomTone(8))));
  for (const f of [...c.files, { id: 'room', path: room }]) {
    const m = await probe(f.path, path.basename(f.path));
    bin.push(m);
    map[f.id] = m.id;
  }
  const p = newProject(c.plan.settings?.width || 1080, c.plan.settings?.height || 1920, 30);
  p.media = bin;
  const plan = idsIn(c.plan, map);
  if (plan.room_tone === true || (plan.room_tone === undefined && !plan.music?.length)) plan.room_tone = map.room;
  const r = applyPlan(p, plan);
  // Captions as the director imports them, in the style's look.
  if (c.cues.length && c.captions) {
    const cap = laneTrack(p, 'captions');
    for (const q of c.cues) overwrite(p, [textClip(p, q.start, Math.max(0.3, q.end - q.start), { text: q.text, box: '#000000' }, cap.id)]);
    for (const x of p.clips.filter((x) => x.trackId === cap.id)) x.props.y = Math.round(p.settings.height * 0.1);
    if (c.captions.look !== 'none') restyleCaptions(p, c.captions.look as any, c.captions);
  }
  const platforms = platformsFor(p.settings.width, p.settings.height, c.platforms) as Platform[];
  const fixed = fixQuality(p, { platforms, measure });
  // The mix to the target loudness, the peak limiter on (normalize_loudness).
  const total = projectDuration(p);
  const pre = await mixdown(p, 0, total, () => {});
  const lufs0 = measureLoudness([pre.getChannelData(0), pre.getChannelData(1)], pre.sampleRate).lufs;
  if (Number.isFinite(lufs0)) p.settings.master = { gain: Math.round((c.lufs - lufs0) * 100) / 100, limiter: true };
  const q = checkQuality(p, { platforms, measure });
  // Export and measure the file.
  const file = path.join(dir, `${c.name}.mp4`);
  await exportTo(p, file, c.export);
  const a = await decodeAudio(file);
  const edits = audioEdits(p).filter((t) => t > 0.02 && t < total - 0.02);
  const pts = a ? editPointProblems(a.x, a.rate, edits) : [];
  const loud = a ? measureLoudness(a.ch, a.rate) : null;
  // The music's gain on its own, through the same mixer: a steady probe tone in the music's place, so what's measured
  // is the fades and the duck the edit applies (not the song's own drums).
  const music = p.tracks.find((t) => t.kind === 'audio' && t.name === 'Music');
  let mus: Record<string, any> | null = null;
  if (music && p.clips.some((x) => x.trackId === music.id)) {
    const only = JSON.parse(JSON.stringify(p)) as Project;
    for (const t of only.tracks) if (t.kind === 'audio') t.muted = t.id !== music.id;
    only.settings.master = undefined;
    const song = only.media.find((m) => m.id === only.clips.find((x) => x.trackId === music.id)!.mediaId)!;
    const toneFile = path.join(dir, 'probe tone.wav');
    const tone = new Float32Array(Math.ceil((song.duration + 1) * 48000));
    for (let i = 0; i < tone.length; i++) tone[i] = 0.25 * Math.sin((2 * Math.PI * 330 * i) / 48000);
    fs.writeFileSync(toneFile, Buffer.from(wavOf(tone, 48000)));
    const probeM = await probe(toneFile, 'probe tone.wav');
    only.media.push(probeM);
    for (const x of only.clips) if (x.trackId === music.id) x.mediaId = probeM.id;
    const b = await mixdown(only, 0, total, () => {});
    const x = b.getChannelData(0);
    const rate = b.sampleRate;
    const speech = p.clips.filter((x) => p.tracks.find((t) => t.id === x.trackId)?.name === 'A1' || p.tracks.find((t) => t.id === x.trackId)?.name === 'Dialogue').map((x) => [x.start, clipEnd(x)] as [number, number]);
    const inSpeech = (t: number) => speech.some(([s, e]) => t >= s - 0.3 && t <= e + 0.7);
    const clear: number[] = [];
    const under: number[] = [];
    for (let t = 0.1; t < total - 0.1; t += 0.1) {
      const l = levelDb(x, rate, t, t + 0.1);
      if (speech.some(([s, e]) => t >= s + 0.3 && t + 0.1 <= e - 0.1)) under.push(l);
      else if (!inSpeech(t) && t > 2.5 && t < total - 3) clear.push(l);
    }
    const med = (v: number[]) => (v.length ? [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)] : null);
    const mc = p.clips.find((x) => x.trackId === music.id)!;
    mus = {
      fadeIn: mc.props.fadeIn,
      fadeOut: mc.props.fadeOut,
      startDb: levelDb(x, rate, 0, 0.05),
      openDb: levelDb(x, rate, Math.min(total / 2, mc.props.fadeIn + 0.1), Math.min(total / 2, mc.props.fadeIn + 0.4)),
      endDb: levelDb(x, rate, total - 0.05, total),
      clearDb: med(clear),
      underDb: med(under),
      duckDb: med(clear) !== null && med(under) !== null ? Math.round((med(clear)! - med(under)!) * 10) / 10 : null,
      maxSlope50ms: maxSlopeDb(x, rate, { win: 0.05, from: 0.15, to: total - 0.15 })
    };
  }
  const times = (c.snaps || []).length ? c.snaps! : [0.8, total / 3, (2 * total) / 3, total - 0.6];
  const sheet = await overlaySheet(file, p, platforms, times, path.join(dir, `${c.name} UI overlay.png`), `${c.name} ${p.settings.width}×${p.settings.height} · ${platforms.join(', ')}`);
  fs.writeFileSync(path.join(dir, `${c.name}.keavideo.json`), JSON.stringify(p));
  const res: Record<string, any> = {
    step: 'case',
    name: c.name,
    file,
    sheet,
    total,
    summary: r.summary,
    platforms,
    fixed,
    quality: q.facts,
    problems: [...q.design, ...q.intro, ...q.transitions, ...q.audio].map((x) => x.problem),
    ui: q.ui,
    audio: { edits: edits.length, clicks: pts.filter((x) => x.click).length, abrupt: pts.filter((x) => x.abrupt).length, minRampMs: pts.some((x) => x.rampMs !== null) ? Math.min(...pts.filter((x) => x.rampMs !== null).map((x) => x.rampMs!)) : null, points: pts, lufs: loud ? Math.round(loud.lufs * 10) / 10 : null, truePeak: a ? truePeakDb(a.ch) : null, target: c.lufs },
    music: mus,
    texts: p.clips.filter((x) => x.kind === 'text').map((x) => ({ t: Math.round(x.start * 100) / 100, text: x.text!.text.replace(/\n/g, ' / ').slice(0, 40), font: x.text!.font, size: x.text!.size, role: x.text!.role, in: x.text!.animIn, out: x.text!.animOut, dur: x.text!.animDuration })),
    transitions: p.clips.filter((x) => x.trIn && x.kind === 'media').map((x) => [Math.round(x.start * 100) / 100, x.trIn!.type, x.trIn!.duration])
  };
  // A second export shape: the director reframes, then the floor runs again for that shape's platforms.
  if (c.alt) {
    const alt = JSON.parse(JSON.stringify(p)) as Project;
    alt.settings.width = c.alt.width;
    alt.settings.height = c.alt.height;
    const ap = platformsFor(alt.settings.width, alt.settings.height, c.alt.platforms) as Platform[];
    const before = checkQuality(alt, { platforms: ap, measure }).facts.ui_overlaps;
    fixQuality(alt, { platforms: ap, measure });
    const aq = checkQuality(alt, { platforms: ap, measure });
    const af = path.join(dir, `${c.name} ${c.alt.width}x${c.alt.height}.mp4`);
    const ex = { width: Math.round(c.alt.width / 4 / 2) * 2, height: Math.round(c.alt.height / 4 / 2) * 2, fps: 15 };
    await exportTo(alt, af, ex);
    const asheet = await overlaySheet(af, alt, ap, times, path.join(dir, `${c.name} ${c.alt.width}x${c.alt.height} UI overlay.png`), `${c.name} ${c.alt.width}×${c.alt.height} · ${ap.join(', ')}`);
    res.alt = { width: c.alt.width, height: c.alt.height, platforms: ap, overlapsBeforeFix: before, quality: aq.facts, file: af, sheet: asheet };
  }
  out(res);
}

async function main(cfg: Cfg) {
  for (const c of cfg.cases) {
    try {
      await runCase(cfg, c);
    } catch (e: any) {
      out({ step: 'case', name: c.name, error: String(e?.stack || e) });
    }
  }
  out({ step: 'done' });
}

(window as any).__run = (cfg: Cfg) =>
  main(cfg).catch((e) => {
    out({ step: 'error', error: String(e?.stack || e) });
  });
