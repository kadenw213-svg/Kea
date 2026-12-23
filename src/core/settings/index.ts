// App settings. Every option is declared once, in its section's file under sections/ (label, type, default, whether
// it's "advanced"); sections.ts lists the sections in order and adds them to the registry, and the Settings window
// draws itself from that. Values are stored flat ("files.autosave": true) in settings.json by the main process.
import './sections';

export type { Field, FieldType, Section } from './types';
export { DEFAULTS, SECTIONS } from './registry';
export { backdropOf, openSettings, pagesDark, setting, themeDark, usePagesDark, useSetting, useSettings, useThemeDark } from './store';
export type { Backdrop } from './store';
export { PHOTO_SETS, photosFor } from './photos';
export { loadSettings } from './load';
