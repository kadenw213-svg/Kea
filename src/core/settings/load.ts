// Reading the stored settings when the window starts, and following them as they change.
import { api } from '../../lib/api';
import { applyAppearance } from './applyAppearance';
import { DEFAULTS } from './registry';
import { useSettings } from './store';

export async function loadSettings() {
  const stored = await api.settings.get();
  useSettings.setState({ values: { ...DEFAULTS, ...stored }, loaded: true });
  applyAppearance();
  api.settings.onChange((all) => {
    useSettings.setState({ values: { ...DEFAULTS, ...all } });
  });
  useSettings.subscribe((s, prev) => {
    if (s.values !== prev.values) applyAppearance();
  });
}
