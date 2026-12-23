// Direct a video (Kea 0.149), the app's side of the cut: built in Kea's video editor with its own tools, run headless
// like a Module step (no AI): import → set_project → edit_plan (directorCore cutPlan: shots in order, transitions, one
// look, lines, music ducked under the voice, sound effects) → level_dialogue → normalize_loudness → import_captions →
// saved as a .keavideo in the production folder and shown in the editor. Exports go through export_video.
import { runToolHeadless } from '../../../../src/core/packs/api/editorTools';
import { jobStatus, type JobView } from '../../../../src/core/packs/api/jobs';
import { safeFileName } from '../../../../src/core/packs/api/fileNames';
import { useTabs } from '../../../../src/core/packs/api/store';
import { moduleTools } from '../moduleTools';
import { readBin } from '../genSpecs';
import { cutPlan, toSrt, type CutInput } from '../directorCore';
import { fileName, hooksOf, keepFile, newQuietly, openQuietly, type RunCtx } from '../runtime';
import { cutCaptions, setCutOps, type CutResult } from './director';

/** One editor tool; a tool that starts a job is waited for. Returns its text and the job's result. */
async function tool(ctx: RunCtx, tabId: string, name: string, input: any): Promise<{ text: string; result: any }> {
  const hooks = await hooksOf(tabId);
  const r = await runToolHeadless(tabId, moduleTools(hooks, tabId), { name, input }, ctx.stopped);
  if (!r.ok) throw new Error(`${name.replace(/_/g, ' ')}: ${r.text}`);
  const job = /\bjob ([\w-]{6,})/i.exec(r.text)?.[1];
  if (!job) return { text: r.text, result: null };
  let v: JobView | null = null;
  for (;;) {
    v = jobStatus(job) as JobView | null;
    if (!v || v.status !== 'running') break;
    if (ctx.stopped()) throw new Error('Stopped.');
    ctx.note(`${name.replace(/_/g, ' ')}: ${Math.round(v.progress * 100)}%`);
    await new Promise((res) => setTimeout(res, 400));
  }
  if (v?.status === 'error') throw new Error(`${name.replace(/_/g, ' ')}: ${v.error || 'it failed'}`);
  return { text: r.text, result: v?.result ?? null };
}
const tabOf = (p: string) => useTabs.getState().tabs.find((t) => !!t.path && t.path.toLowerCase() === p.toLowerCase());

setCutOps({
  async build(ctx, p, f) {
    const name = safeFileName(`${p.storyboard.title} cut`) || 'Cut';
    // (A cut made before is replaced: its tab is reused when it's open.)
    const before = p.cut?.project && tabOf(p.cut.project);
    const tabId = before ? before.id : await newQuietly('video', name, p.folder);
    const hooks = await hooksOf(tabId);
    const paths = [...new Set([...f.input.shots.flatMap((s) => [...s.parts.map((x) => x.path), ...(s.still ? [s.still] : [])]), ...Object.values(f.input.voices).map((v) => v.path), ...(f.input.music ? [f.input.music.path] : []), ...f.input.sfx.map((x) => x.path), ...(f.input.hold ? [f.input.hold] : [])])];
    let bin = readBin((await hooks.getDocument()).full);
    for (const path of paths) {
      if (bin.some((b) => b.path.toLowerCase() === path.toLowerCase())) continue;
      if (ctx.stopped()) throw new Error('Stopped.');
      ctx.note(`Importing ${fileName(path)}…`);
      await tool(ctx, tabId, 'add_media_to_timeline', { path, append: true });
    }
    bin = readBin((await hooks.getDocument()).full);
    const idOf = (path: string) => bin.find((b) => b.path.toLowerCase() === path.toLowerCase());
    const notes: string[] = [];
    const need = (path: string) => {
      const m = idOf(path);
      if (!m) notes.push(`${fileName(path)} couldn’t be imported.`);
      return m;
    };
    const input: CutInput = {
      aspect: f.input.aspect,
      look: f.input.look,
      mix: f.input.mix,
      fadeOut: f.input.fadeOut,
      shots: f.input.shots.map((s) => ({ n: s.n, lipsync: s.lipsync, transition: s.transition, parts: s.parts.map((x) => ({ m: need(x.path), s: x.seconds })).filter((x) => x.m).map((x) => ({ id: x.m!.id, seconds: x.m!.duration || x.s })), ...(s.still && need(s.still) ? { still: { id: idOf(s.still)!.id } } : {}) })).filter((s) => s.parts.length || s.still),
      voices: Object.fromEntries(Object.entries(f.input.voices).map(([n, v]) => [n, need(v.path) ? { id: idOf(v.path)!.id, seconds: idOf(v.path)!.duration || v.seconds } : null]).filter((x) => x[1])),
      music: f.input.music && need(f.input.music.path) ? { id: idOf(f.input.music.path)!.id, seconds: idOf(f.input.music.path)!.duration || f.input.music.seconds } : null,
      hold: f.input.hold && idOf(f.input.hold)?.id,
      style: f.input.style,
      overrides: f.input.overrides,
      endCard: f.input.endCard,
      leadTrim: f.input.leadTrim,
      seed: f.input.seed,
      bpm: f.input.bpm,
      platforms: f.input.platforms
    };
    // The music's beats, so the style can cut on them (Kea 0.150; the editor finds them from the sound itself).
    if (input.style && input.music && p.cfg.assemble?.stBeats !== false) {
      try {
        const b = JSON.parse((await tool(ctx, tabId, 'detect_beats', { media_id: input.music.id })).text);
        if (b.confidence >= 0.15 && Array.isArray(b.beats)) input.beats = b.beats;
      } catch (e: any) {
        notes.push(`Beats not found: ${e.message}`);
      }
    }
    const { plan, slots, voiceAt, total, endCard } = cutPlan(input);
    // (The beats are already in the cut's slots; edit_plan snaps nothing again.)
    if (plan.style && input.beats) plan.beats = input.beats;
    // Sound effects at their shots (a cue in the storyboard at the shot's start, then every 0.8 s; the picture-matched
    // sound from Polish at the start).
    const sfx = f.input.sfx.map((x) => ({ m: idOf(x.path), at: (slots.find((s) => s.n === x.n)?.start ?? 0) + Math.max(0, x.offset) * 0.8 })).filter((x) => x.m);
    if (sfx.length) plan.sfx = sfx.map((x) => ({ media_id: x.m!.id, at: Math.round(x.at * 100) / 100, volume_db: -8 }));
    ctx.note('Putting the cut together…');
    await tool(ctx, tabId, 'set_project', { aspect: f.input.aspect }).catch(() => null);
    await tool(ctx, tabId, 'edit_plan', plan);
    // The mix: lines levelled, then the whole to the target loudness with the peak limiter.
    let loudness: CutResult['loudness'] = null;
    if (Object.keys(input.voices).length) await tool(ctx, tabId, 'level_dialogue', { target_lufs: f.input.mix.dialogue }).catch((e) => notes.push(`Lines not levelled: ${e.message}`));
    try {
      loudness = (await tool(ctx, tabId, 'normalize_loudness', { target_lufs: f.input.mix.target, limiter: true })).result;
    } catch (e: any) {
      notes.push(`Loudness left as it was: ${e.message}`);
    }
    const styled = f.captions !== 'boxed' && f.captions !== 'none';
    const cues = cutCaptions(f.words, voiceAt, slots, !!p.sound?.song, styled ? f.captionWords : undefined);
    if (cues.length && f.captions !== 'none') await tool(ctx, tabId, 'import_captions', { srt: toSrt(cues), ...(styled ? { look: f.captions, max_words: f.captionWords, ...(f.text ? { text: f.text } : {}) } : {}) }).catch((e) => notes.push(`Captions not added: ${e.message}`));
    // The quality floor once more over the finished cut (the captions came in after edit_plan), then measured for the
    // review: overlays under the platforms' UI, pop-ins, elements on a cut, type and transition problems (Kea 0.151).
    let guard: Record<string, any> | null = null;
    try {
      guard = JSON.parse((await tool(ctx, tabId, 'check_quality', { fix: true, ...(input.platforms?.length ? { platforms: input.platforms } : {}) })).text).facts || null;
    } catch (e: any) {
      notes.push(`Quality floor not measured: ${e.message}`);
    }
    const project = await keepFile(tabId, p.folder);
    if (!project) throw new Error('The cut couldn’t be saved.');
    // (Kea 0.187: in the background unless asked, like every other step: memory/silent-background-editing.md.)
    if (p.cfg.assemble?.open === true) useTabs.getState().reveal(tabId, true);
    else ctx.opened(tabId);
    return { project, slots, voiceAt, total, loudness, captions: f.captions !== 'none' ? cues.length : 0, notes, plan, guard, ...(input.style ? { style: input.style } : {}), ...(input.beats ? { beats: input.beats } : {}), ...(endCard ? { endCard } : {}) };
  },
  async exportCut(ctx, project, path, settings, aspect, platforms) {
    const tabId = tabOf(project)?.id || (await openQuietly(project)).tabId;
    const hooks = await hooksOf(tabId);
    const doc = (await hooks.getDocument()).full;
    const was = /(\d+)\s*[×x]\s*(\d+)/.exec(doc);
    if (aspect) {
      await tool(ctx, tabId, 'set_project', { aspect });
      // A new shape has its own platform UI: the floor again for it (overlays moved clear of its buttons).
      const named = (platforms || []).filter((x) => x);
      await tool(ctx, tabId, 'check_quality', { fix: true, ...(named.length ? { platforms: named } : {}) }).catch(() => null);
    }
    try {
      const r = await tool(ctx, tabId, 'export_video', { path, ...settings });
      const res = r.result;
      return (res && typeof res === 'object' && res.path) || (typeof res === 'string' && /"path"\s*:\s*"([^"]+)"/.exec(res)?.[1]?.replace(/\\\\/g, '\\')) || path;
    } finally {
      if (aspect && was) await tool(ctx, tabId, 'set_project', { width: Number(was[1]), height: Number(was[2]) }).catch(() => null);
    }
  },
  async preview(ctx, project, path) {
    const tabId = tabOf(project)?.id || (await openQuietly(project)).tabId;
    const r = await tool(ctx, tabId, 'export_video', { path, format: 'mp4', height: 360, fps: 12, bitrate_kbps: 400 });
    return (r.result && typeof r.result === 'object' && r.result.path) || path;
  }
});
