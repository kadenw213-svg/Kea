// Kea for Android: a small app of its own (rebuilt in 0.122, plans/kea/phone-rebuild.md), built into mobile/dist for
// Capacitor. It shares only pure code with Kea on the PC (item rules, the Study queue, the study merge rules, themes);
// the class data comes from Kea cloud's phone feed. public/ holds the phone-sized backdrop photos.
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

// The built-in sign-in clients (VITE_KEA_GOOGLE_CLIENT_ID, VITE_KEA_MICROSOFT_CLIENT_ID), from the owner's file outside
// the repo (scripts/oauth-clients.cjs). Ones already in the environment win; without either, sign-in isn't available
// in this build and the phone says so.
{
  const require = createRequire(import.meta.url);
  const { readOwnerFile, mobileEnv } = require('../scripts/oauth-clients.cjs');
  const { config, warning } = readOwnerFile();
  for (const [k, v] of Object.entries(mobileEnv(config))) if (!process.env[k]) process.env[k] = v;
  if (!process.env.VITE_KEA_GOOGLE_CLIENT_ID && !process.env.VITE_KEA_MICROSOFT_CLIENT_ID && !process.env.KEA_OAUTH_CHECKED) console.warn(`Warning: ${warning || 'no built-in sign-in client for the phone app'}`);
}

export default defineConfig({
  root: here('.'),
  base: './',
  publicDir: here('./public'),
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2020',
    // Kea on the PC's CommonJS modules, bundled as they are.
    commonjsOptions: { include: [/node_modules/, /electron[\\/]scholar[\\/].*\.cjs$/, /electron[\\/]wikiCore\.cjs$/],transformMixedEsModules: true }
  }
});
