// The Library's Style tab (Kea 0.150): finish the whole timeline in a style preset with one click, add effects
// (adjustment layers), arrange selected clips in a layout, and set the caption look. Every choice the AI tools have
// (apply_style, add_adjustment_layer, apply_layout, import_captions look) is here by hand too.
import { useState } from 'react';
import { Sparkles, Columns2, Rows3, Grid2x2, PictureInPicture2, ZoomIn, Maximize, Captions, Wand2, Clapperboard } from 'lucide-react';
import { toast } from '../../store';
import type { MediaItem } from './model';
import { projectDuration } from './model';
import { overwrite } from './ops';
import { useVE, useVEStore } from './state';
import { STYLE_PRESETS, type CaptionLook } from './stylePresets';
import { restyleProject, restyleCaptions, adjustClip } from './restyle';
import { ADJUST_PRESETS } from './finish';
import { applyLayout, LAYOUT_KINDS, type LayoutKind } from './layouts';
import { laneTrack } from './lanes';
import { standInSfx } from './proEdit';

const LAYOUT_ICONS: Record<LayoutKind, typeof Columns2> = { split2: Columns2, split3: Rows3, grid: Grid2x2, pip: PictureInPicture2, closeup: ZoomIn, full: Maximize };
const CAPTION_LOOKS: { id: CaptionLook; label: string; hint: string }[] = [
  { id: 'karaoke', label: 'Karaoke', hint: 'Bold, the word being said lights up.' },
  { id: 'pop', label: 'Pop', hint: 'Each word pops as it’s said.' },
  { id: 'highlight', label: 'Highlight', hint: 'A coloured box behind the word being said.' },
  { id: 'reveal', label: 'Reveal', hint: 'Words appear as they’re said.' },
  { id: 'boxed', label: 'Boxed', hint: 'White on a dark box.' },
  { id: 'subtitle', label: 'Subtitles', hint: 'Plain, film-style subtitles.' }
];
/** A little picture of each caption look (CSS only). */
const lookPreview = (id: CaptionLook) => {
  const word = (w: string, on: boolean) => <span className={on ? `on ${id}` : ''}>{w}</span>;
  return (
    <span className={`ve-cap-look ${id}`}>
      {word(id === 'subtitle' || id === 'boxed' ? 'Mornings' : 'MORNINGS', false)} {word(id === 'subtitle' || id === 'boxed' ? 'are' : 'ARE', id !== 'boxed' && id !== 'subtitle')} {id === 'reveal' ? null : word(id === 'subtitle' || id === 'boxed' ? 'loud' : 'LOUD', false)}
    </span>
  );
};

export function StylePanel({ importPaths }: { importPaths?: (paths: string[]) => Promise<MediaItem[]> }) {
  const store = useVEStore();
  const sel = useVE((s) => s.sel);
  const hasClips = useVE((s) => s.project.clips.length > 0);
  const [busy, setBusy] = useState('');
  const [sfx, setSfx] = useState(true);
  const [whole, setWhole] = useState(false);

  const applyStyle = async (id: string) => {
    const pr = STYLE_PRESETS.find((x) => x.id === id)!;
    if (!hasClips) return toast('Put some clips on the timeline first');
    setBusy(id);
    try {
      const fx = sfx && pr.sfx && importPaths ? await standInSfx(importPaths, store.getState().project.media).catch(() => undefined) : undefined;
      let n = 0;
      store.getState().commit(`Style: ${pr.label}`, (p) => {
        const r = restyleProject(p, pr, { sfx: fx });
        n = Object.values(r.transitions).reduce((a, b) => a + b, 0) + r.punchIns + r.pushes + r.kenBurns;
      });
      toast(`${pr.label}: ${n} transitions and moves, the look and finish applied`);
    } finally {
      setBusy('');
    }
  };
  const addEffect = (id: string) => {
    const pr = ADJUST_PRESETS.find((x) => x.id === id)!;
    store.getState().commit(`Add ${pr.label}`, (p) => {
      const at = whole ? 0 : store.getState().playhead;
      const len = whole ? Math.max(1, projectDuration(p)) : /shake|impact/.test(id) ? 0.4 : 3;
      const t = laneTrack(p, whole ? 'finish' : 'fx');
      const c = adjustClip(t.id, at, len, pr.fx, pr.label);
      if (/impact|shake/.test(id) && !whole) c.kf.opacity = [{ t: 0, v: 100, ease: 'out' }, { t: len, v: 0, ease: 'linear' }];
      overwrite(p, [c]);
      store.getState().set({ sel: [c.id] });
    });
  };
  const layout = (kind: LayoutKind) => {
    const p0 = store.getState().project;
    const ids = sel.filter((id) => p0.clips.find((c) => c.id === id && c.kind === 'media' && p0.tracks.find((t) => t.id === c.trackId)?.kind === 'video'));
    if (!ids.length) return toast('Select the picture clips to arrange (on separate video tracks)');
    store.getState().commit(`Layout: ${kind}`, (p) =>
      void applyLayout(
        p,
        ids.map((id) => p.clips.find((c) => c.id === id)!),
        kind
      )
    );
  };
  const captions = (look: CaptionLook) => {
    let n = 0;
    store.getState().commit(`Captions: ${look}`, (p) => {
      n = restyleCaptions(p, look);
    });
    if (!n) toast('No captions yet: add them first (Text → Captions, or ask the AI)');
  };

  return (
    <div className="ve-presets ve-style-panel">
      <div className="ve-section-title">Edit style</div>
      <p className="ve-hint">One click finishes the whole timeline like a pro editor: the look on every shot, transitions with variety rules, punch-ins and pushes, the finish, the caption look{sfx ? ' and sound effects' : ''}. Undo puts it back.</p>
      <label className="ve-check">
        <input type="checkbox" checked={sfx} onChange={(e) => setSfx(e.target.checked)} /> Add sound effects (whooshes, pops, a hit)
      </label>
      <div className="ve-style-grid">
        {STYLE_PRESETS.map((pr) => (
          <button key={pr.id} className="ve-style-card" disabled={!!busy} onClick={() => applyStyle(pr.id)} title={pr.hint}>
            <span className={`ve-style-swatch ${pr.id}`}>
              <Clapperboard size={14} />
            </span>
            <b>{busy === pr.id ? 'Applying…' : pr.label}</b>
            <span className="dim">{pr.hint}</span>
          </button>
        ))}
      </div>

      <div className="ve-section-title">Effects</div>
      <p className="ve-hint">An adjustment layer: everything under it changes while it plays; titles and captions above stay clean.</p>
      <label className="ve-check">
        <input type="checkbox" checked={whole} onChange={(e) => setWhole(e.target.checked)} /> Over the whole video (otherwise at the playhead)
      </label>
      <div className="ve-chip-grid">
        {ADJUST_PRESETS.map((pr) => (
          <button key={pr.id} className="ve-chip" onClick={() => addEffect(pr.id)} title={pr.hint}>
            <Sparkles size={13} /> {pr.label}
          </button>
        ))}
      </div>

      <div className="ve-section-title">Layouts</div>
      <p className="ve-hint">Select clips on separate video tracks at the same time, then pick a layout.</p>
      <div className="ve-chip-grid">
        {LAYOUT_KINDS.map((l) => {
          const Icon = LAYOUT_ICONS[l.id];
          return (
            <button key={l.id} className="ve-chip" onClick={() => layout(l.id)} title={l.hint}>
              <Icon size={13} /> {l.label}
            </button>
          );
        })}
      </div>

      <div className="ve-section-title">Caption look</div>
      <div className="ve-cap-grid">
        {CAPTION_LOOKS.map((l) => (
          <button key={l.id} className="ve-cap-card" onClick={() => captions(l.id)} title={l.hint}>
            {lookPreview(l.id)}
            <span className="ve-preset-name">
              <Captions size={12} /> {l.label}
            </span>
          </button>
        ))}
      </div>
      <p className="ve-hint">
        <Wand2 size={12} /> Every setting is also in the clip’s Effects tab (Inspector), and the AI can do all of it.
      </p>
    </div>
  );
}
