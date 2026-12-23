// Bundles pipelineEntry.ts for Node: Kea's real pipeline code (packs/pipelines/lib, every step type and run function),
// with everything outside it (the store, the main-process API, settings, the assistant) replaced by a do-nothing stand-in.
// Used by the pipeline builder check (pipelines.mjs) and its MCP server (pipeMcp.mjs).
import path from 'node:path';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const PACK_API = 'src/core/packs/api/';
// (Real code: the pipelines, the funnel and a few pure helpers. Anything else answers any name with itself.)
const REAL = /^(packs\/pipelines\/lib\/|src\/lib\/(funnel|util|fileNames|fileTypes|askPerson)\.ts$|scripts\/ai-eval\/(pipelineEntry|officeEntry)\.ts$|src\/editors\/sheet\/model)/;
const STUB = `const f = function () { return p; }; const p = new Proxy(f, { get: (t, k) => (k === '__esModule' ? true : k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : k === Symbol.iterator ? function* () {} : p), apply: () => p, construct: () => p, getPrototypeOf: () => proto }); const proto = new Proxy({}, { get: (t, k) => (k === 'then' ? undefined : p) }); module.exports = p;`;

// (The main-process API: every call fails the way a missing connection does, so steps take their "not connected" path.)
const API = `const mk = () => new Proxy(function () {}, { get: (t, k) => (k === 'then' ? undefined : mk()), apply: () => Promise.reject(new Error('Not available in the builder check.')) }); module.exports = { api: mk() };`;

// (entry: another entry beside this one, e.g. officeEntry.ts for the office stress test. 2026-12-09.)
export async function bundlePipelines(out, entry = 'pipelineEntry.ts') {
  await require('esbuild').build({
    entryPoints: [path.join(here, entry)], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'error',
    define: { 'import.meta.env.DEV': 'false' },
    plugins: [{
      name: 'stub',
      setup(b) {
        b.onResolve({ filter: /.*/ }, async (a) => {
          if (a.kind === 'entry-point' || a.pluginData) return;
          if (a.path.endsWith('?raw')) return { path: path.resolve(a.resolveDir, a.path.slice(0, -4)), namespace: 'raw' };
          if (a.path.endsWith('?url')) return { path: a.path, namespace: 'stub' };
          if (!a.path.startsWith('.')) return { path: a.path, namespace: 'stub' };
          let r = await b.resolve(a.path, { resolveDir: a.resolveDir, kind: a.kind, pluginData: 1 }).catch(() => null);
          let rel = r?.path ? path.relative(root, r.path).split(path.sep).join('/') : '';
          // (A pack API file stands for the core file it gives: that file decides whether it is real or a stand-in.)
          const given = rel.startsWith(PACK_API) && /from '([^']+)'/.exec(await fs.readFile(r.path, 'utf8'));
          if (given) {
            r = await b.resolve(given[1], { resolveDir: path.dirname(r.path), kind: a.kind, pluginData: 1 }).catch(() => null);
            rel = r?.path ? path.relative(root, r.path).split(path.sep).join('/') : rel;
          }
          if (rel && REAL.test(rel)) return { path: r.path };
          return { path: rel || a.path, namespace: 'stub' };
        });
        b.onLoad({ filter: /.*/, namespace: 'stub' }, (a) => ({ contents: a.path === 'src/lib/api.ts' ? API : STUB, loader: 'js' }));
        b.onLoad({ filter: /.*/, namespace: 'raw' }, async (a) => ({ contents: await fs.readFile(a.path, 'utf8'), loader: 'text' }));
      }
    }]
  });
  return out;
}
