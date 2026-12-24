// The look, applied to the window from the settings (docs/contracts/stage5.md): the theme's colours (light or dark,
// following Windows unless one is picked), the interface font and the sizes. One look: warm plain surfaces, one green
// accent, orange only for "Kea needs you"; no backdrop, no glass, no accent or logo colours to choose.
import { api } from '../../lib/api';
import { themeOf } from '../../lib/themes';
import { useSettings } from './store';

export function applyAppearance() {
  const v = useSettings.getState().values;
  const root = document.documentElement.style;
  const theme = themeOf(v['appearance.theme']);
  for (const [k, val] of Object.entries(theme.c)) root.setProperty(`--${k}`, val);
  root.setProperty('color-scheme', theme.dark ? 'dark' : 'light');
  document.documentElement.dataset.theme = theme.dark ? 'dark' : 'light';
  document.documentElement.dataset.palette = theme.dark ? 'night' : 'paper';
  api.setTitleOverlay?.(theme.c.bg, theme.c['text-2']);

  const fonts: Record<string, string> = {
    inter: "'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif",
    segoe: "'Segoe UI Variable Text', 'Segoe UI', 'Inter', system-ui, -apple-system, sans-serif",
    system: 'system-ui, -apple-system, sans-serif'
  };
  root.setProperty('--font', fonts[v['appearance.uiFont']] || fonts.segoe);
  document.documentElement.classList.toggle('reduce-motion', !!v['appearance.reduceMotion']);
  // Sizes of individual parts (Appearance → Advanced).
  const num = (k: string, d: number) => (Number.isFinite(Number(v[k])) && v[k] !== '' && v[k] != null ? Number(v[k]) : d);
  root.setProperty('--tb-zoom', String(num('appearance.toolbarSize', 1)));
  root.setProperty('--menu-font', `${num('appearance.menuFont', 13)}px`);
  root.setProperty('--chat-w', `${Math.min(640, Math.max(320, num('ai.sidebarWidth', 420)))}px`);
  root.setProperty('--ai-font', `${num('appearance.aiFont', 14)}px`);
  // (The lesson panel's own width, once the student has dragged it or set one: blank or 0 fits the window.)
  const teachW = num('study.teachWidth', 0);
  if (teachW >= 340) root.setProperty('--teach-w', `${Math.min(760, teachW)}px`);
  else root.removeProperty('--teach-w');
  api.setZoom(Number(v['appearance.scale']) || 1);
}
// (Following Windows: when its mode changes, the look follows at once.)
if (typeof window !== 'undefined') window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => applyAppearance());
