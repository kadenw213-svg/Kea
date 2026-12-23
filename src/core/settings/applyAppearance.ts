// The look, applied to the window from the settings: the theme’s colours, the accent, the logo, corners, fonts, sizes
// and the backdrop.
import { useBackdrop } from '../../components/Backdrop';
import { api } from '../../lib/api';
import { LIGHT_ACCENTS, themeOf } from '../../lib/themes';
import { photosFor } from './photos';
import { backdropOf, useSettings } from './store';

const ACCENTS: Record<string, [string, string, string]> = {
  // accent, stronger, text on accent
  blue: ['#a8c7fa', '#7cacf8', '#062e6f'],
  purple: ['#d0bcff', '#b69df8', '#381e72'],
  teal: ['#80d5cf', '#4fbdb6', '#003734'],
  green: ['#9fd8a8', '#7cc58a', '#0a3816'],
  orange: ['#ffb68a', '#fb9a63', '#4a1f00'],
  pink: ['#ffb0c8', '#f48fb1', '#5e1133']
};

function hexToRgb(h: string) {
  const m = /^#?([0-9a-f]{6})$/i.exec(h.trim());
  if (!m) return [168, 199, 250];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

let bgPath = '';
let bgUrl = '';
const rgba = (hex: string, a: number) => {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
};
async function applyBackground(v: Record<string, any>, theme: { dark: boolean; c: Record<string, string> }, num: (k: string, d: number) => number) {
  const html = document.documentElement;
  const root = html.style;
  const kind = backdropOf(v);
  // (High contrast: solid panels, always. Windows' "Transparency effects" turned off: solid too, but only when
  // Advanced → Follow Windows' transparency setting is on; Kea's own See-through panels decides otherwise.)
  const solidOnly = !!(window.matchMedia?.('(forced-colors: active)').matches || (v['appearance.followWindowsTransparency'] === true && window.matchMedia?.('(prefers-reduced-transparency: reduce)').matches));
  const off = () => {
    html.classList.remove('has-bg', 'bg-acrylic');
    root.removeProperty('--app-bg-color');
    useBackdrop.setState({ images: [] });
  };
  if (kind === 'none') return off();
  let image = '';
  let images: string[] = [];
  if (kind === 'photos') {
    const set = photosFor(theme.dark);
    const one = Number(v['appearance.photo']);
    images = one >= 1 && one <= set.length ? [set[one - 1]] : set;
  } else if (kind === 'mountains') image = `/backdrops/snowy-ridge-${theme.dark || v['appearance.backdropLight'] === false ? 'dark' : 'light'}.jpg`;
  else if (kind === 'picture') {
    const file = String(v['appearance.background'] || '');
    if (!file) return off();
    if (file !== bgPath) {
      bgPath = file;
      try {
        const e = await api.readFile(file);
        const ext = (file.match(/\.(\w+)$/)?.[1] || 'png').toLowerCase();
        if (bgUrl) URL.revokeObjectURL(bgUrl);
        bgUrl = URL.createObjectURL(new Blob([e.data as BlobPart], { type: `image/${ext === 'jpg' ? 'jpeg' : ext === 'svg' ? 'svg+xml' : ext}` }));
      } catch {
        bgUrl = '';
      }
    }
    if (!bgUrl || bgPath !== file) return off();
    image = bgUrl;
  }
  if (image) images = [image];
  const c = theme.c;
  // How much shows: the scrim over the picture is the theme's background at (1 - strength). A solid colour is itself.
  const strength = Math.max(0.05, Math.min(1, num('appearance.backgroundStrength', 0.38)));
  useBackdrop.setState({
    images,
    every: Math.max(1, Math.min(120, num('appearance.photoEvery', 5))) * 60_000,
    fade: Math.max(0, Math.min(60, num('appearance.photoFade', 20))) * 1000,
    shuffle: v['appearance.photoOrder'] === 'shuffle',
    blur: Math.max(0, Math.min(40, num('appearance.backgroundBlur', 0)))
  });
  root.setProperty('--app-bg-color', kind === 'color' ? String(v['appearance.backdropColor'] || '#1b2330') : c.bg);
  // (Light themes' bright daytime photos need less of a white veil to show at all; the glass below is a little more
  // solid there instead, so text keeps its contrast.)
  root.setProperty('--scrim', kind === 'color' ? 'transparent' : rgba(c.bg, (1 - strength) * (theme.dark ? 1 : 0.72)));
  const acrylic = !solidOnly && v['appearance.acrylic'] !== false;
  // Glass (Kea 0.100): clearly see-through, with a strong blur behind it, so panels belong to the scene.
  root.setProperty('--pane', acrylic ? rgba(c.surface, theme.dark ? 0.4 : 0.58) : c.surface);
  root.setProperty('--card', acrylic ? rgba(c.surface, theme.dark ? 0.42 : 0.62) : c.surface);
  root.setProperty('--flyout', acrylic ? rgba(c['surface-2'], 0.86) : c['surface-2']);
  html.classList.add('has-bg');
  html.classList.toggle('bg-acrylic', acrylic);
}

export function applyAppearance() {
  const v = useSettings.getState().values;
  const root = document.documentElement.style;
  const theme = themeOf(v['appearance.theme']);
  for (const [k, val] of Object.entries(theme.c)) root.setProperty(`--${k}`, val);
  root.setProperty('color-scheme', theme.dark ? 'dark' : 'light');
  document.documentElement.dataset.theme = theme.dark ? 'dark' : 'light';
  document.documentElement.dataset.palette = v['appearance.theme'] || 'dark';
  api.setTitleOverlay?.(theme.c.bg, theme.c['text-2']);
  let [accent, strong, on] = ACCENTS[v['appearance.accent']] || ACCENTS.blue;
  if (v['appearance.accent'] === 'custom') {
    accent = v['appearance.accentCustom'] || accent;
  } else if (!theme.dark) accent = LIGHT_ACCENTS[v['appearance.accent']] || LIGHT_ACCENTS.blue;
  if (v['appearance.accent'] === 'custom' || !theme.dark) {
    const [r, g, b] = hexToRgb(accent);
    const k = theme.dark ? 0.85 : 0.82;
    strong = `rgb(${Math.round(r * k)}, ${Math.round(g * k)}, ${Math.round(b * k)})`;
    on = 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#111' : '#fff';
  }
  const [r, g, b] = hexToRgb(accent.startsWith('#') ? accent : '#a8c7fa');
  root.setProperty('--accent', accent);
  root.setProperty('--accent-strong', strong);
  root.setProperty('--on-accent', on);
  root.setProperty('--accent-soft', `rgba(${r}, ${g}, ${b}, 0.14)`);
  // The logo's colour (a gradient from light to deep): Settings → Look & feel → Logo colour.
  const shade = (hex: string, k: number) => {
    const [lr, lg, lb] = hexToRgb(hex);
    const ch = (x: number) => Math.max(0, Math.min(255, Math.round(k > 1 ? x + (255 - x) * (k - 1) : x * k)));
    return `rgb(${ch(lr)}, ${ch(lg)}, ${ch(lb)})`;
  };
  const LOGO: Record<string, [string, string]> = { silver: ['#f6f7f8', '#8b9199'], white: ['#ffffff', '#d4d7db'], green: ['#a9c487', '#5f7d45'], orange: ['#f6b26b', '#c2652b'], gold: ['#f3dc9a', '#b08a3e'] };
  const lc = v['appearance.logoColor'] || 'silver';
  const logoBase = lc === 'accent' ? (accent.startsWith('#') ? accent : '#a8c7fa') : lc === 'custom' ? v['appearance.logoCustom'] || '#8fae6b' : '';
  let [l1, l2] = LOGO[lc] || LOGO.silver;
  if (logoBase) [l1, l2] = [shade(logoBase, 1.25), shade(logoBase, 0.72)];
  if (!theme.dark && (lc === 'silver' || lc === 'white')) [l1, l2] = ['#5b6470', '#2a3038'];
  root.setProperty('--logo-1', l1);
  root.setProperty('--logo-2', l2);

  // Panel contrast: the theme's own panels, moved away from the background (lighter on dark themes, darker on light).
  const c = Number(v['appearance.surfaceContrast']) || 0;
  if (c) {
    ['surface', 'surface-2', 'surface-3', 'surface-4'].forEach((name, i) => {
      const [r, g, b] = hexToRgb(theme.c[name]);
      const d = c * (3 + i) * (theme.dark ? 1 : -1);
      const ch = (x: number) => Math.max(0, Math.min(255, x + d)).toString(16).padStart(2, '0');
      root.setProperty(`--${name}`, `#${ch(r)}${ch(g)}${ch(b)}`);
    });
  }

  // (Square by default since Kea 0.100; switches, dots and pictures stay round whatever this says.)
  const rad = Number(v['appearance.radius'] ?? 0);
  // (Small corners since Kea 0.96: 2, 4, 6 and 8 px at the normal setting.)
  root.setProperty('--radius-sm', `${2 * rad}px`);
  root.setProperty('--radius', `${4 * rad}px`);
  root.setProperty('--radius-lg', `${6 * rad}px`);
  root.setProperty('--radius-xl', `${8 * rad}px`);
  root.setProperty('--r-scale', String(rad));

  const fonts: Record<string, string> = {
    inter: "'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif",
    segoe: "'Segoe UI Variable Text', 'Segoe UI', 'Inter', system-ui, -apple-system, sans-serif",
    system: 'system-ui, -apple-system, sans-serif'
  };
  root.setProperty('--font', fonts[v['appearance.uiFont']] || fonts.segoe);
  document.documentElement.classList.toggle('reduce-motion', !!v['appearance.reduceMotion']);
  // Sizes of individual parts (Appearance → advanced).
  const num = (k: string, d: number) => (Number.isFinite(Number(v[k])) && v[k] !== '' && v[k] != null ? Number(v[k]) : d);
  root.setProperty('--tb-zoom', String(num('appearance.toolbarSize', 1)));
  root.setProperty('--tab-zoom', String(num('appearance.tabSize', 1)));
  root.setProperty('--menu-font', `${num('appearance.menuFont', 13)}px`);
  applyBackground(v, theme, num);
  root.setProperty('--ai-w', `${Math.min(640, Math.max(300, num('ai.sidebarWidth', 380)))}px`);
  root.setProperty('--ai-font', `${num('appearance.aiFont', 13)}px`);
  // (The lesson panel's own width, once the student has dragged it or set one: blank or 0 fits the window.)
  const teachW = num('study.teachWidth', 0);
  if (teachW >= 340) root.setProperty('--teach-w', `${Math.min(760, teachW)}px`);
  else root.removeProperty('--teach-w');
  api.setZoom(Number(v['appearance.scale']) || 1);
}
