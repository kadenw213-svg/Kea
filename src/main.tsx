import { createRoot } from 'react-dom/client';
// (First, so the pipeline steps load before the chat: they and lib/assistant.ts import each other, and the steps'
// side has to be entered first for both to be whole when the app starts.)
import './lib/projectLive';
import { App } from './App';
import './styles/global.css';
import './styles/light.css';
import './styles/home.css';
import './styles/settings.css';
import './styles/modes.css';
import './styles/hub.css';
import './styles/redesign.css';
import '../packs/pipelines/ui/studio.css';
import { loadSettings } from './core/settings';
import { loadPacks } from './core/packs/registry';

// Settings load first so the app starts with the right look and behaviour; then the packs that are on, so their
// places are there on the first screen.
loadSettings()
  .catch((err) => console.error('settings', err))
  .then(() => loadPacks())
  .catch((err) => console.error('packs', err))
  .finally(() => createRoot(document.getElementById('root')!).render(<App />));
