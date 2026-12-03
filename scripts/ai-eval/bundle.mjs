// Bundles sidebarEntry.ts (or scoutEntry.ts) for Node: Kea's real tool definitions, with the editor, the window and the stores stubbed.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const REAL = ['src/lib/editorTools.ts', 'src/lib/docParts.ts', 'src/editors/doc/aiTools.ts', 'src/editors/doc/aiReview.ts', 'src/lib/docNotes.ts', 'src/editors/doc/docMeta.ts', 'src/lib/funnel.ts', 'src/lib/design/guide.ts', 'src/lib/contextCardsCore.ts', 'scripts/ai-eval/sidebarEntry.ts', 'scripts/ai-eval/scoutEntry.ts'];
const STUB = `const f = function () { return p; }; const p = new Proxy(f, { get: (t, k) => (k === '__esModule' ? true : k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : p), apply: () => p, getPrototypeOf: () => proto }); const proto = new Proxy({}, { get: (t, k) => (k === 'then' ? undefined : p) }); module.exports = p;`;
// (esbuild's import helper copies a module's own keys onto an object whose prototype is the module's: the stub answers
// any name through that prototype.)
/** `entry`: sidebarEntry.ts (the sidebar check), or scoutEntry.ts (the same plus the context cards, for the scout check). */
export async function bundle(out, entry = 'sidebarEntry.ts') {
  await require('esbuild').build({
    entryPoints: [path.join(here, entry)], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'error',
    plugins: [{
      name: 'stub',
      setup(b) {
        b.onResolve({ filter: /.*/ }, async (a) => {
          if (a.kind === 'entry-point' || a.pluginData) return;
          if (a.path.endsWith('?raw')) return { path: path.resolve(a.resolveDir, a.path.slice(0, -4)), namespace: 'raw' };
          if (!a.path.startsWith('.')) return { path: a.path, namespace: 'stub' };
          const r = await b.resolve(a.path, { resolveDir: a.resolveDir, kind: a.kind, pluginData: 1 }).catch(() => null);
          const rel = r?.path ? path.relative(root, r.path).split(path.sep).join('/') : '';
          if (REAL.includes(rel)) return { path: r.path };
          return { path: rel || a.path, namespace: 'stub' };
        });
        b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: STUB, loader: 'js' }));
        b.onLoad({ filter: /.*/, namespace: 'raw' }, async (a) => ({ contents: await (await import('node:fs/promises')).readFile(a.path, 'utf8'), loader: 'text' }));
      }
    }]
  });
  return out;
}
