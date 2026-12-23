// Runs inside an Electron window (exportElectron.cjs), bundled by test/video/export-styles.test.mjs. Builds the same
// short edit from stand-in clips in every style preset (and once plain), exports each with Kea's real exporter (the
// 16-bit renderer, and the basic one for one preset), then decodes the files with mediabunny and reports: duration,
// tracks, and how much chosen frames differ from the plain edit (where a style's look, finish, transitions, text and
// end card should show) and from each other. Results go out as "@@ {json}" console lines.
import { Input, BufferSource, ALL_FORMATS, CanvasSink } from 'mediabunny';
import { newProject, projectDuration, type MediaItem, type Project } from '../../../src/editors/video/model';
import { probe } from '../../../src/editors/video/media';
import { exportProject } from '../../../src/editors/video/exporter';
import { applyPlan, standInSfx, beatsOfMedia } from '../../../src/editors/video/proEdit';
import { STYLE_PRESETS, styleById } from '../../../src/editors/video/stylePresets';
import { restyleCaptions } from '../../../src/editors/video/restyle';
import { laneTrack } from '../../../src/editors/video/lanes';
import { textClip, overwrite } from '../../../src/editors/video/ops';
import { useSettings } from '../../../src/core/settings';

declare const require: any;
const fs = require('fs');
const path = require('path');
const out = (o: any) => console.log('@@ ' + JSON.stringify(o));

interface Cfg {
  dir: string;
  clips: string[];
  music: string;
  width: number;
  height: number;
  fps: number;
  presets: string[];
  basic: string[];
}

async function frames(file: string, times: number[], w: number, h: number, snap = false) {
  const snaps: HTMLCanvasElement[] = [];
  const input = new Input({ source: new BufferSource(new Uint8Array(fs.readFileSync(file))), formats: ALL_FORMATS });
  const duration = await input.computeDuration();
  const vt = await input.getPrimaryVideoTrack();
  const at = await input.getPrimaryAudioTrack();
  const pics: Uint8ClampedArray[] = [];
  if (vt) {
    const sink = new CanvasSink(vt, { width: w, height: h, fit: 'fill' });
    for (const t of times) {
      const c = await sink.getCanvas(Math.min(t, duration - 0.05));
      const cv = document.createElement('canvas');
      cv.width = w;
      cv.height = h;
      const ctx = cv.getContext('2d', { willReadFrequently: true })!;
      if (c) ctx.drawImage(c.canvas as any, 0, 0, w, h);
      pics.push(ctx.getImageData(0, 0, w, h).data);
      if (c && snap) {
        const big = document.createElement('canvas');
        big.width = (c.canvas as any).width;
        big.height = (c.canvas as any).height;
        big.getContext('2d')!.drawImage(c.canvas as any, 0, 0);
        snaps.push(big);
      }
    }
  }
  if (snap && snaps.length) {
    // A contact sheet of the sampled frames, beside the video (for a person to look at).
    const sw = snaps[0].width;
    const sh = snaps[0].height;
    const sheet = document.createElement('canvas');
    sheet.width = sw * snaps.length;
    sheet.height = sh;
    snaps.forEach((c, i) => sheet.getContext('2d')!.drawImage(c, i * sw, 0));
    const b64 = sheet.toDataURL('image/png').split(',')[1];
    fs.writeFileSync(file.replace(/\.mp4$/, '.png'), Buffer.from(b64, 'base64'));
  }
  return { duration, video: !!vt, audio: !!at, codec: vt ? await vt.getCodec() : null, frames: await (vt ? vt.computePacketStats(400).then((s) => s.packetCount) : 0), pics };
}
const diff = (a: Uint8ClampedArray, b: Uint8ClampedArray) => {
  let s = 0;
  for (let i = 0; i < a.length; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
  return Math.round((s / ((a.length / 4) * 3)) * 100) / 100;
};

async function main(cfg: Cfg) {
  // One bin for every edit: the clips, the music and the stand-in sound effects (made here, as the editor does).
  const bin: MediaItem[] = [];
  const importPaths = async (paths: string[]) => {
    const made: MediaItem[] = [];
    for (const p of paths) {
      const m = await probe(p, path.basename(p));
      bin.push(m);
      made.push(m);
    }
    return made;
  };
  await importPaths([...cfg.clips, cfg.music]);
  const sfx = await standInSfx(importPaths, bin, cfg.dir);
  const clipIds = bin.slice(0, cfg.clips.length).map((m) => m.id);
  const song = bin[cfg.clips.length];
  const probeP = newProject(1080, 1920, 30);
  probeP.media = bin;
  const beats = await beatsOfMedia(probeP, song);
  out({ step: 'bin', media: bin.map((m) => ({ name: m.name, kind: m.kind, duration: m.duration, w: m.width, h: m.height })), sfx, bpm: beats.bpm, confidence: beats.confidence });

  const build = (preset: string | null): { p: Project; report: any } => {
    const p = newProject(1080, 1920, 30);
    p.media = bin.map((m) => ({ ...m }));
    const pr = preset ? styleById(preset)! : null;
    const r = applyPlan(p, {
      ...(preset ? { style: preset, sfx_media: sfx, beats: beats.beats, end_card: { brand: 'North Brew', offer: '20% off this week', cta: 'Shop now' } } : { fade_out: 0.5 }),
      // (Both fill the tall frame from the landscape clips, so the difference is the style itself.)
      broll: clipIds.map((id, i) => ({ media_id: id, at: i * 2.2, in: 0.2, out: 2.4, framing: 'cover', ...(i ? { transition_in: { type: 'dissolve', duration: 0.4 } } : {}) })),
      titles: [{ text: 'Mornings are loud', at: 0, duration: 2, preset: 'callout' }],
      music: [{ media_id: song.id, at: 0, volume_db: -16 }],
      seed: 1
    } as any);
    // Captions as the director imports them (plain cues), then in the style's look.
    const cap = laneTrack(p, 'captions');
    for (const [a, b, text] of [[0.3, 2, 'mornings are loud and busy'], [2.4, 4.2, 'one calm cold brew changes that']] as [number, number, string][]) overwrite(p, [Object.assign(textClip(p, a, b - a, { text, box: '#000000' }, cap.id), {})]);
    for (const c of p.clips.filter((x) => x.trackId === cap.id)) c.props.y = Math.round(1920 * 0.1);
    const captions = pr ? restyleCaptions(p, pr.captions.look, { accent: pr.captions.accent, size: pr.captions.size, y: pr.captions.y, outline: pr.captions.outline, maxWords: pr.captions.maxWords, upper: pr.captions.upper }) : 2;
    return { p, report: { summary: r.summary, style: r.style ? { ...r.style, captions } : null, endCard: r.endCard } };
  };

  const exportOne = async (name: string, p: Project, renderer: 'studio' | 'basic') => {
    useSettings.setState((s: any) => ({ values: { ...s.values, 'video.renderer': renderer } }));
    const file = path.join(cfg.dir, `${name}.mp4`);
    const total = projectDuration(p);
    const t0 = performance.now();
    await exportProject(p, { format: 'mp4', width: cfg.width, height: cfg.height, fps: cfg.fps, quality: 'medium', bitrate: 0, range: [0, total], audio: true, path: file, codec: 'avc', hardware: 'auto' }, () => {}, new AbortController().signal);
    return { file, total, ms: Math.round(performance.now() - t0) };
  };

  // The sample times: the hook (0.6 s), inside shot 2 (3.0 s), the cut into shot 3 (4.4 s), inside shot 4 (7.6 s),
  // and the end card (1 s before the end of a styled edit).
  const plain = build(null);
  const plainOut = await exportOne('plain', plain.p, 'studio');
  const T = [0.6, 3.0, 4.4, 7.6];
  const W = 72;
  const H = 128;
  const base = await frames(plainOut.file, T, W, H, true);
  out({ step: 'export', name: 'plain', renderer: 'studio', file: plainOut.file, total: plainOut.total, ms: plainOut.ms, duration: base.duration, video: base.video, audio: base.audio, codec: base.codec, packets: base.frames, change: diff(base.pics[0], base.pics[3]) });
  for (const [preset, renderer] of [...cfg.presets.map((x) => [x, 'studio']), ...cfg.basic.map((x) => [x, 'basic'])] as [string, 'studio' | 'basic'][]) {
    const b = build(preset);
    const name = renderer === 'basic' ? `${preset}-basic` : preset;
    const e = await exportOne(name, b.p, renderer);
    const times = [...T, Math.max(0, e.total - 1)];
    const f = await frames(e.file, times, W, H, true);
    out({
      step: 'export',
      name,
      preset,
      renderer,
      file: e.file,
      total: e.total,
      ms: e.ms,
      duration: f.duration,
      video: f.video,
      audio: f.audio,
      codec: f.codec,
      packets: f.frames,
      vsPlain: T.map((_, i) => diff(f.pics[i], base.pics[i])),
      card: diff(f.pics[4], f.pics[3]),
      report: { transitions: b.report.style?.transitions, punchIns: b.report.style?.punchIns, pushes: b.report.style?.pushes, finish: b.report.style?.finish, shakes: b.report.style?.shakes, leaks: b.report.style?.leaks, sfx: b.report.style?.sfx, captions: b.report.style?.captions, look: b.report.style?.look, endCard: b.report.endCard }
    });
  }
  out({ step: 'done', presets: STYLE_PRESETS.length });
}

(window as any).__run = (cfg: Cfg) =>
  main(cfg).catch((e) => {
    out({ step: 'error', error: String(e?.stack || e) });
  });
