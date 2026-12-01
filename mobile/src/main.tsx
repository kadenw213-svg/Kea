// Kea for Android (rebuilt in 0.122): the phone's own app, built into mobile/dist for Capacitor.
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { applyLook } from './theme';
import './app.css';
import './work.css';

// (The student's colours before the first screen draws.)
applyLook();
createRoot(document.getElementById('root')!).render(<App />);
