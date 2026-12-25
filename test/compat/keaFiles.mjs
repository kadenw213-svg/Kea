// Kea's main-process files, by the names they had when they all sat flat in electron/ (every release before the
// rebuild's Stage 1, Kea 0.197), wherever the release under test keeps them (newest place first). The compatibility
// tests load old releases and the current code the same way through this.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const NOW = {
  'settings.cjs': 'core/settings.cjs',
  'hub.cjs': 'core/account/hub.cjs',
  // (Kea Plus's own module, 0.145 to 0.216; gone since.)
  'plus.cjs': 'core/account/plus.cjs',
  'servers.cjs': 'core/connect/servers.cjs',
  'serversCore.cjs': 'core/connect/serversCore.cjs',
  // (Stage 2: the Claude Code engine; Stage 1 kept the old name in core/engine.)
  'assistantPlan.cjs': ['core/engine/claudeCodeEngine.cjs', 'core/engine/assistantPlan.cjs'],
  'scholar/claudeRoute.cjs': 'core/engine/claudeRoute.cjs',
  'scholar/usage.cjs': 'core/governor/usage.cjs',
  // (Stage 4: where jobs run, the owner's API credits or plan, is the core's.)
  'scholar/backend.cjs': 'core/engine/backend.cjs',
  // (Stage 4: Work is a pack.)
  'hubOrg.cjs': '../packs/work/main/hubOrg.cjs',
  // (Stage 13: organizations live in Kea; Work's entry opens them.)
  'work.cjs': '../packs/work/main/index.cjs'
};

/** The file's full path in the Kea at `dir`. */
export function keaFile(dir, name) {
  const now = [NOW[name] || []].flat().map((p) => join(dir, 'electron', p)).find((p) => existsSync(p));
  if (now) return now;
  // (Stage 4: School's files are in its pack.)
  const pack = name.startsWith('scholar/') ? join(dir, 'packs', 'school', 'main', name.slice('scholar/'.length)) : '';
  return pack && existsSync(pack) ? pack : join(dir, 'electron', name);
}

/** require() for the Kea at `dir`: req('./hub.cjs'), req.resolve('./scholar/remote.cjs'). */
export function keaRequire(dir) {
  const base = createRequire(join(dir, 'electron', 'x.cjs'));
  const at = (id) => keaFile(dir, String(id).replace(/^\.\//, ''));
  const req = (id) => base(at(id));
  req.resolve = (id) => base.resolve(at(id));
  return req;
}
