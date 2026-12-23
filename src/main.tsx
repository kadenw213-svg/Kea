import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles/global.css';
import './styles/light.css';
import './styles/home.css';
import './styles/settings.css';
import './styles/shell.css';
import './styles/hub.css';
import './styles/redesign.css';
import './styles/studio.css';
import { loadSettings } from './core/settings';

// Settings load first so the app starts with the right look and behaviour.
loadSettings()
  .catch((err) => console.error('settings', err))
  .finally(() => createRoot(document.getElementById('root')!).render(<App />));
