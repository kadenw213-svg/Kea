// For the Pipelines audit tests: bundle app code with esbuild, with some of its modules replaced by stand-ins (the store,
// the AI, the main-process API), so code that normally needs the whole app runs in plain Node.
//   const M = await bundleWith("export * from './nodes/generate';", { 'src/lib/api': 'export const api = {...}' });
// Keys are module paths from the repo root without an extension; a stand-in may import real modules by absolute path.
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
export const root = path.resolve(here, '../../..');
export const src = (p) => path.resolve(root, p).replace(/\\/g, '/');
let n = 0;

export async function bundleWith(contents, stubs = {}, resolveDir = path.join(root, 'packs/pipelines/lib')) {
  const wanted = new Map(Object.entries(stubs).map(([k, v]) => [path.resolve(root, k).toLowerCase(), v]));
  const plugin = {
    name: 'stubs',
    setup(b) {
      // (Vite's "?url" imports, e.g. the PDF worker, are a file's address in the app: a placeholder string here.)
      b.onResolve({ filter: /\?url$/ }, (args) => ({ path: args.path, namespace: 'url-stub' }));
      b.onLoad({ filter: /.*/, namespace: 'url-stub' }, () => ({ contents: 'export default "";', loader: 'js' }));
      // (And "?raw" imports, the guideline texts: their real text, so a bundle of the whole app still builds.)
      b.onResolve({ filter: /\?raw$/ }, (args) => ({ path: path.resolve(args.resolveDir, args.path.replace(/\?raw$/, '')), namespace: 'raw-stub' }));
      b.onLoad({ filter: /.*/, namespace: 'raw-stub' }, (args) => ({ contents: `export default ${JSON.stringify(fs.existsSync(args.path) ? fs.readFileSync(args.path, 'utf8') : '')};`, loader: 'js' }));
      b.onResolve({ filter: /.*/ }, (args) => {
        if (!args.path.startsWith('.') && !path.isAbsolute(args.path)) return null;
        const abs = path.resolve(args.resolveDir || root, args.path).replace(/\.(ts|tsx|js|mjs|cjs)$/, '').toLowerCase();
        return wanted.has(abs) ? { path: abs, namespace: 'stub' } : null;
      });
      b.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ contents: wanted.get(args.path), loader: 'ts', resolveDir: root }));
    }
  };
  const out = path.join(os.tmpdir(), `kea-audit-${process.pid}-${++n}.cjs`);
  await require('esbuild').build({ stdin: { contents, resolveDir, loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent', plugins: [plugin], define: { 'import.meta.env.DEV': 'false' } });
  const m = require(out);
  fs.rmSync(out, { force: true });
  return m;
}
