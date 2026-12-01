// The backdrop behind the whole app (Settings → Look), as on the desktop since Kea 0.100: Kea's photos fading slowly
// from one to the next, or none. Phone-sized copies of the desktop's photos (mobile/public/backdrops, about 100 KB each).
// The scrim (the theme's background, see-through by "how much it shows") keeps text readable, and the panels turn to
// glass over it. Battery saver or "Reduce motion": the photo stays put.
import { useEffect, useState } from 'react';
import { THEMES } from '../../../src/lib/themes';
import { useLook, type Look } from '../theme';

export interface BackdropPrefs {
  kind: 'photos' | 'none';
  /** 0: all of them in turn; 1–5: just that one. */
  photo: number;
  /** How much the photo shows through (0.1–0.8). */
  show: number;
  /** Minutes each photo stays. */
  every: number;
}
const KEY = 'kea.backdrop';
export const BACKDROP_DEFAULT: BackdropPrefs = { kind: 'photos', photo: 0, show: 0.38, every: 10 };
const subs = new Set<() => void>();
export function getBackdrop(): BackdropPrefs {
  try {
    return { ...BACKDROP_DEFAULT, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    return BACKDROP_DEFAULT;
  }
}
export function setBackdrop(patch: Partial<BackdropPrefs>) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...getBackdrop(), ...patch }));
  } catch {}
  subs.forEach((f) => f());
}
export function useBackdropPrefs(): BackdropPrefs {
  const [p, setP] = useState(getBackdrop);
  useEffect(() => {
    const f = () => setP(getBackdrop());
    subs.add(f);
    return () => void subs.delete(f);
  }, []);
  return p;
}

const rgba = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
};
export const photosFor = (dark: boolean) => [1, 2, 3, 4, 5].map((n) => `./backdrops/${dark ? 'photo' : 'light'}-${n}.jpg`);

/** The glass and scrim colours for this look and backdrop (on <html>). */
function apply(l: Look, p: BackdropPrefs) {
  const t = THEMES[l.theme] || THEMES.dark;
  const html = document.documentElement;
  const s = html.style;
  if (p.kind === 'none') {
    html.classList.remove('has-bg');
    s.removeProperty('--card');
    s.removeProperty('--pane');
    s.removeProperty('--scrim');
    return;
  }
  html.classList.add('has-bg');
  const show = Math.max(0.1, Math.min(0.8, p.show));
  s.setProperty('--scrim', rgba(t.c.bg, 1 - show));
  s.setProperty('--card', rgba(t.c.surface, t.dark ? 0.42 : 0.62));
  s.setProperty('--pane', rgba(t.c.surface, t.dark ? 0.72 : 0.8));
}

export function Backdrop() {
  const look = useLook();
  const prefs = useBackdropPrefs();
  const dark = (THEMES[look.theme] || THEMES.dark).dark;
  const set = photosFor(dark);
  const list = prefs.photo >= 1 && prefs.photo <= set.length ? [set[prefs.photo - 1]] : set;
  const [at, setAt] = useState(() => Number(localStorage.getItem('kea.backdrop.at')) || 0);
  // Two layers: the next photo goes into the hidden one, then that one fades in.
  const [{ layers, front }, setShown] = useState<{ layers: [string, string]; front: 0 | 1 }>({ layers: ['', ''], front: 0 });

  useEffect(() => apply(look, prefs), [look, prefs]);
  useEffect(() => {
    if (prefs.kind === 'none') return;
    const src = list[at % list.length];
    const im = new Image();
    im.onload = () =>
      setShown((s) => {
        if (s.layers[s.front] === src) return s;
        if (!s.layers[s.front]) return { layers: s.front === 0 ? [src, s.layers[1]] : [s.layers[0], src], front: s.front };
        const back = s.front === 0 ? 1 : 0;
        return { layers: back === 0 ? [src, s.layers[1]] : [s.layers[0], src], front: back };
      });
    im.src = src;
  }, [at, list.join('|'), prefs.kind]);
  useEffect(() => {
    if (prefs.kind === 'none' || list.length < 2 || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const t = setInterval(() => {
      if (document.hidden) return;
      setAt((n) => {
        const next = (n + 1) % list.length;
        try {
          localStorage.setItem('kea.backdrop.at', String(next));
        } catch {}
        return next;
      });
    }, Math.max(1, prefs.every) * 60_000);
    return () => clearInterval(t);
  }, [list.length, prefs.every, prefs.kind]);

  if (prefs.kind === 'none') return null;
  return (
    <div className="backdrop" aria-hidden>
      {layers.map((src, i) => (
        <div key={i} className="backdrop-layer" style={{ backgroundImage: src ? `url("${src}")` : undefined, opacity: i === front ? 1 : 0 }} />
      ))}
      <div className="backdrop-scrim" />
    </div>
  );
}
