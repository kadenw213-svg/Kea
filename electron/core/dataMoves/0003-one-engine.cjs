// One choice of AI (the rebuild's Stage 3): Settings → AI has an engine, its model and how hard it thinks, where it
// had "Run AI features on" with a separate model for Claude, another for "another AI", a switch that picked the model
// per message, and an effort. The older settings become the new ones, so the same AI answers after the update:
//   assistant.provider  kea → ai.engine kea-account;  plan → claude-code;  api → api;  own → api
//                       (never set, with "Never fall back to Kea's shared Claude" on from before Kea's own AI: claude-code)
//   assistant.model, assistant.funnel   the Claude model: "auto" while Kea picked per message (a Fable choice is kept
//                       as it is), else the model. Kept for Claude Code; on an API key it is that model on the Claude key
//   assistant.ownModel  → ai.model when "another AI" ran everything
//   assistant.effort    → ai.effort
// The Claude API key itself (assistant-key.bin) becomes a connection under Your own AI when Kea next starts
// (ownAi.cjs adoptClaudeKey: it needs Windows' key protection, which a data move has no use of).
// The copy taken before this move stays in the profile's backups folder.
'use strict';

const GONE = ['assistant.provider', 'assistant.ownModel', 'assistant.model', 'assistant.funnel', 'assistant.effort'];
const SETTINGS = ['settings.json', 'settings.json.bak'];
const CLAUDE = /^claude-[a-z0-9-]{3,40}$/;
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

/** The new settings for a profile's old ones (pure). → the keys to set. */
function moved(v) {
  const out = {};
  if (v['ai.engine'] !== undefined) return out; // (already chosen on the new settings: nothing is overwritten)
  const had = GONE.some((k) => v[k] !== undefined);
  const p = v['assistant.provider'];
  const ownOnly = v['claude.ownOnly'] === true || (v['claude.ownOnly'] == null && v['claude.sharedFallback'] === false);
  const engine = p === 'plan' ? 'claude-code' : p === 'api' || p === 'own' ? 'api' : p == null && ownOnly ? 'claude-code' : 'kea-account';
  if (!had && engine === 'kea-account') return out;
  const raw = typeof v['assistant.model'] === 'string' && CLAUDE.test(v['assistant.model']) ? v['assistant.model'] : '';
  const auto = v['assistant.funnel'] !== false;
  const claude = auto && !/fable/.test(raw) ? 'auto' : raw || 'auto';
  out['ai.engine'] = engine;
  if (engine === 'claude-code') out['ai.model'] = claude;
  else if (p === 'own') out['ai.model'] = typeof v['assistant.ownModel'] === 'string' && v['assistant.ownModel'].startsWith('own:') ? v['assistant.ownModel'] : '';
  // (On their Claude API key Fable was never offered: Opus is the top choice there.)
  else if (p === 'api') out['ai.model'] = `own:anthropic:${!raw || /fable/.test(raw) ? 'claude-opus-5-5' : raw}`;
  else out['ai.model'] = 'auto';
  // (What each engine was last set to, so switching back finds it.)
  out['ai.models'] = { 'claude-code': claude, ...(out['ai.model'] && engine === 'api' ? { api: out['ai.model'] } : {}) };
  if (EFFORTS.includes(v['assistant.effort'])) out['ai.effort'] = v['assistant.effort'];
  return out;
}

module.exports = {
  id: 3,
  name: 'one-engine',
  about: 'Turns “Run AI features on”, its models and effort into the one engine choice in Settings → AI.',
  touches: () => [...SETTINGS],
  run(ctx) {
    const done = {};
    for (const file of SETTINGS) {
      const values = ctx.readJson(file, null);
      if (!values || typeof values !== 'object' || Array.isArray(values)) continue;
      const set = moved(values);
      const gone = GONE.filter((k) => values[k] !== undefined);
      if (!gone.length && !Object.keys(set).length) continue;
      Object.assign(values, set);
      for (const k of gone) delete values[k];
      ctx.writeJson(file, values);
      if (file === SETTINGS[0]) Object.assign(done, { set, removed: gone });
    }
    return done;
  },
  _test: { moved, GONE }
};
