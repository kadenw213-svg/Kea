// Lanes: the named tracks edit_plan and the style presets write to (moved out of proEdit.ts in Kea 0.150 so the pure
// planning code and its tests don't pull in the decoders). Picture lanes stack, bottom to top: Main, B-roll, Overlay,
// Finish (the look's adjustment layer), FX (short shakes and light leaks), Titles, Captions.
import type { Project, Track } from './model';
import { addTrack } from './ops';

export type Lane = 'main' | 'broll' | 'overlay' | 'finish' | 'fx' | 'titles' | 'captions' | 'dialogue' | 'music' | 'sfx';
export const LANES: Record<Lane, { name: string; kind: 'video' | 'audio' }> = {
  main: { name: 'Main', kind: 'video' },
  broll: { name: 'B-roll', kind: 'video' },
  overlay: { name: 'Overlay', kind: 'video' },
  finish: { name: 'Finish', kind: 'video' },
  fx: { name: 'FX', kind: 'video' },
  titles: { name: 'Titles', kind: 'video' },
  captions: { name: 'Captions', kind: 'video' },
  dialogue: { name: 'Dialogue', kind: 'audio' },
  music: { name: 'Music', kind: 'audio' },
  sfx: { name: 'SFX', kind: 'audio' }
};
/** Picture lanes bottom to top. */
const VIDEO_ORDER = ['main', 'b-roll', 'overlay', 'finish', 'fx', 'titles', 'captions'];

/**
 * The track for a lane: one with the lane's name, else (main/dialogue) the first track of that kind, else an empty
 * default-named track (V2, A2…) above the main one, renamed, else a new track on top. The Finish and FX lanes go
 * under any Titles and Captions tracks, so grain and shake never touch the text.
 */
export function laneTrack(p: Project, lane: Lane): Track {
  const { name, kind } = LANES[lane];
  const named = p.tracks.find((t) => t.kind === kind && t.name.toLowerCase() === name.toLowerCase());
  if (named) return named;
  if (lane === 'main' || lane === 'dialogue') {
    const first = p.tracks.find((t) => t.kind === kind);
    if (first) return first;
  }
  const base = laneTrack(p, kind === 'video' ? 'main' : 'dialogue');
  const from = p.tracks.indexOf(base);
  const spare = p.tracks.find((t, i) => i > from && t.kind === kind && /^[VA]\d+$/.test(t.name) && !p.clips.some((c) => c.trackId === t.id));
  const t = spare || addTrack(p, kind);
  t.name = name;
  // Keep the picture lanes in their order (Main, B-roll, Overlay, Finish, FX, Titles, Captions): a new one goes under
  // the first lane that belongs above it.
  if (kind === 'video') {
    const rank = (n: string) => VIDEO_ORDER.indexOf(n.toLowerCase());
    const mine = rank(name);
    const above = p.tracks.find((x) => x !== t && x.kind === 'video' && rank(x.name) > mine);
    if (above && p.tracks.indexOf(t) > p.tracks.indexOf(above)) {
      p.tracks.splice(p.tracks.indexOf(t), 1);
      p.tracks.splice(p.tracks.indexOf(above), 0, t);
    }
  }
  return t;
}

export const findTrackByName = (p: Project, name: string) => p.tracks.find((t) => t.name.toLowerCase() === String(name).toLowerCase());
