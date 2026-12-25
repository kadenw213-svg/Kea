// Kea's included AI (the Kea account engine) has one job (owner, 2026-12-25): setting things up. It runs the agent
// that connects the person's own AI plan (setup:*, engine/setup.cjs) and the other services they ask Kea to connect
// (connect:*, core/connect/connectAgent.cjs). Everything else in Kea, the chat and every feature, runs on the
// person's own AI: asked of the included AI it is refused here, before anything is sent, with one plain line and the
// offer to set an AI up. It runs on the owner's API credits; each account has a small one-time allowance for it.
// The Kea account server holds the same rule and the allowance (KeaC server/lib/includedAi.mjs, feature
// setupOnly). What works with no AI at all is untouched: class sync, the calendar, the questions already written and
// their code-made versions.
'use strict';

/** The features (x-kea-feature) the included AI runs. */
const SETUP_FEATURES = /^(connect|setup):/;
const OWN_AI_WORDS = 'Kea needs an AI of your own for this. Set one up now?';
/** The AI the offer starts with (the chat's set-up card offers the others too). */
const CONNECT = 'claude-code';

/** Whether a call is part of setting something up. */
const isSetup = (feature) => SETUP_FEATURES.test(String(feature || ''));

let offer = null; // (kind, feature, reason) => void: the window's offer to set an AI up (adapter.cjs sets it)
/**
 * Why a call can't run on the included AI, or null: { error, code: 'own_ai_only', connect, setup: true }. The owner's
 * own account is not held to it (its calls are the owner's to spend).
 */
function refuse(kind, feature, { owner = false, reason = '' } = {}) {
  if (owner || isSetup(feature)) return null;
  try {
    offer && offer(String(kind || ''), String(feature || ''), String(reason || ''));
  } catch {}
  return { error: OWN_AI_WORDS, code: 'own_ai_only', connect: CONNECT, setup: true };
}

/** What a person started themselves (not what Kea writes ahead or does behind the screen): the offer shows for these. */
const ASKED = ['panel', 'teach', 'mark', 'questions', 'steps', 'concept-map', 'explain'];
const BEHIND = /^(pipeline|research|brain|playbook|briefing|job|scan|site:|guide:|grade:|plan:|study:question-spare$)/;
const personAsked = (kind, feature, reason) => ASKED.includes(kind) && !BEHIND.test(feature) && !/^(ahead|setup|chapter)\b/i.test(reason);

module.exports = { refuse, isSetup, personAsked, onOffer: (fn) => (offer = fn), SETUP_FEATURES, OWN_AI_WORDS, CONNECT };
