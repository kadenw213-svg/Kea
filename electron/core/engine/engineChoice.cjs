// Which AI runs Kea: the one choice in Settings → AI and the chat's picker (the engine, its model, how hard it
// thinks), read in the main process. The settings:
//   ai.engine   'kea-account' (Kea's AI, the default) | 'claude-code' | 'codex' | 'gemini-cli' | 'antigravity' | 'api'
//   ai.model    the model for that engine ('' or 'auto': the engine's own choice; for 'api' "own:<connection>:<model>")
//   ai.effort   low | medium | high | xhigh | max
// They replace assistant.provider, assistant.ownModel, assistant.model, assistant.funnel and assistant.effort (data
// move 3, dataMoves/0003-one-engine.cjs).
//
// School's own AI calls (lessons, questions, concept maps, guides, marking, made classes) ask "which way" (route()):
// Kea's AI, the person's Claude plan, their Claude API key, or another AI of theirs. Codex, Gemini CLI and
// Antigravity CLI are "another AI of theirs" too since Stage 9: each call is one run through the adapter
// (engineChat.cjs, the model named "own:@<engine>:<model>"), so School teaches and writes questions on whichever
// engine is chosen. A class scan is the one thing those three don't run: it stays as it was with them (the Kea
// account's scan, or the person's Claude plan), and the class sync that needs no AI keeps the classes current.
'use strict';

const ENGINES = ['kea-account', 'claude-code', 'codex', 'gemini-cli', 'antigravity', 'api'];
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const settings = () => require('../settings.cjs');
const get = (k, d) => {
  try {
    return settings().get(k, d);
  } catch {
    return d;
  }
};

/** The choice as it stands: { engine, model, effort }. */
function chosen() {
  const e = String(get('ai.engine', 'kea-account') || 'kea-account');
  const engine = ENGINES.includes(e) ? e : 'kea-account';
  const m = String(get('ai.model', '') || '');
  const effort = String(get('ai.effort', 'medium') || 'medium');
  return { engine, model: m === 'auto' ? '' : m, effort: EFFORTS.includes(effort) ? effort : 'medium' };
}

/** The person's own AI connection the 'api' engine is set to, key included (this process only), or null. */
function connection() {
  const c = chosen();
  if (c.engine !== 'api' || !c.model.startsWith('own:')) return null;
  try {
    return require('./ownAi.cjs').connFor(c.model);
  } catch {
    return null;
  }
}
/** Whether a connection is Anthropic's own API at its own address (School's "your Claude API key" way works on it). */
const isClaudeKey = (conn) => !!conn && conn.provider === 'anthropic' && !conn.baseUrl && !!conn.key;

/**
 * The older way School's calls go for the chosen engine: 'kea' | 'plan' | 'api' | 'own'.
 *   kea-account → kea;  claude-code → plan (kea while the plan is switched off from the Kea account server);
 *   api → api when the model is on a Claude key, own for every other connection;
 *   codex, gemini-cli, antigravity → own (each call a run of that program: engineChat.cjs).
 */
function route() {
  const c = chosen();
  if (c.engine === 'claude-code') {
    try {
      if (!require('./ownAi.cjs').claudePlanAllowed()) return 'kea';
    } catch {}
    return 'plan';
  }
  if (c.engine === 'api') {
    // (A Claude key, also one named but not connected yet: School then says to add the key.)
    const conn = connection();
    return isClaudeKey(conn) || (!conn && /^own:anthropic:/.test(c.model)) ? 'api' : 'own';
  }
  if (viaEngine()) return 'own';
  return 'kea';
}
/** The chosen engine when it is a program School's calls run through one at a time (Codex, Gemini CLI, Antigravity CLI), or ''. */
function viaEngine() {
  const c = chosen();
  return require('./engineChat.cjs').ENGINES[c.engine] ? c.engine : '';
}
/** The "own:<connection>:<model>" School runs on when route() is 'own', or ''. */
const ownModel = () => {
  const c = chosen();
  if (viaEngine()) return require('./engineChat.cjs').brainFor(c.engine, c.model);
  return c.engine === 'api' && c.model.startsWith('own:') ? c.model : '';
};
/** The Claude API key School's own calls use when route() is 'api': the chosen connection's, or ''. */
function claudeKey() {
  const conn = connection();
  return isClaudeKey(conn) ? String(conn.key) : '';
}
/** The Claude model School's "your Claude API key" calls may be told to use, from the chosen connection. */
const claudeModel = () => {
  const m = ownModel();
  return m && isClaudeKey(connection()) ? m.split(':').slice(2).join(':') : '';
};

module.exports = { ENGINES, EFFORTS, chosen, route, viaEngine, ownModel, claudeKey, claudeModel, connection };
