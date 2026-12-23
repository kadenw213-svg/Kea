// The settings’ values in the window. They are stored flat ("files.autosave": true) in settings.json by the main
// process.
import { create } from 'zustand';
import { api } from '../../lib/api';
import { themeOf } from '../../lib/themes';
import { DEFAULTS, onSectionAdded } from './registry';

interface SettingsStore {
  values: Record<string, any>;
  loaded: boolean;
  open: boolean;
  section: string;
  set(patch: Record<string, any>): void;
  ui(patch: Partial<Pick<SettingsStore, 'open' | 'section'>>): void;
}

export const useSettings = create<SettingsStore>((set, get) => ({
  values: { ...DEFAULTS },
  loaded: false,
  open: false,
  section: 'start',
  set(patch) {
    set({ values: { ...get().values, ...patch } });
    // Store only differences from defaults, so changing a default later reaches everyone.
    const stored: Record<string, any> = {};
    for (const [k, v] of Object.entries(patch)) stored[k] = v === DEFAULTS[k] ? null : v;
    api.settings.set(stored);
  },
  ui(patch) {
    set(patch);
  }
}));

// (A section added after the store was made brings its defaults, under anything already set.)
onSectionAdded(() => useSettings.setState((s) => ({ values: { ...DEFAULTS, ...s.values } })));

/** Whether the theme is a dark one. */
export const themeDark = (v: Record<string, any> = useSettings.getState().values) => themeOf(v['appearance.theme']).dark;
/** Whether PDF and textbook pages show dark: as the theme, unless always white or always dark is picked. */
export function pagesDark(v: Record<string, any> = useSettings.getState().values) {
  const p = v['pdf.darkPages'];
  return p === 'dark' ? true : p === 'light' ? false : themeDark(v);
}
export const usePagesDark = () => useSettings((s) => pagesDark(s.values));
export const useThemeDark = () => useSettings((s) => themeDark(s.values));
// (A reader's page colour is its own view setting, PdfEditor and ReadingPane: it never changes the theme or
// pdf.darkPages.)

/** Read one setting outside React. */
export function setting<T = any>(key: string): T {
  const v = useSettings.getState().values[key];
  return (v === undefined ? DEFAULTS[key] : v) as T;
}
/** Read one setting in a component (re-renders when it changes). */
export function useSetting<T = any>(key: string): T {
  return useSettings((s) => (s.values[key] === undefined ? DEFAULTS[key] : s.values[key])) as T;
}

export function openSettings(section = 'start') {
  useSettings.getState().ui({ open: true, section });
}

// The backdrop (Appearance → Background), since Kea 0.98: Kea's own snowy mountains (the default), a solid colour, your
// own picture, or none. It's drawn behind the whole window (body::before) under a scrim in the theme's background
// colour (body::after; "how much it shows" is how see-through the scrim is). Screens leave their dead space see-through
// (--canvas), side panels and bars are frosted (--pane, with a blur), cards nearly solid (--card), menus and dialogs
// frosted (--flyout). Pages, sheets, inputs and reading panes keep their solid surfaces: long text never sits on the
// picture. Without a backdrop all of these are the theme's ordinary solid colours. (styles/global.css, "Backdrop".)
export type Backdrop = 'photos' | 'mountains' | 'color' | 'picture' | 'none';
/** The backdrop chosen: someone who picked a picture before 0.98 (no backdrop setting yet) keeps it. */
export function backdropOf(v: Record<string, any> = useSettings.getState().values): Backdrop {
  const b = v['appearance.backdrop'];
  if (b === 'photos' || b === 'mountains' || b === 'color' || b === 'picture' || b === 'none') return b;
  return v['appearance.background'] ? 'picture' : 'photos';
}
