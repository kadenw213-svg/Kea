// Kea's included AI (the Kea account engine) is a last resort: for someone who has connected no AI of their own. It
// runs on the owner's API credits, which are small, so it answers chats and the few School tasks studying can't do
// without, and nothing Kea does behind the screen: no scans, research, pipelines, project brain, briefing or guides.
// The Kea account server holds the same rules and the caps (KeaC server/lib/includedAi.mjs, feature
// includedAiCaps); this is the copy that stops such a call on this PC before it is sent, in plain words.
'use strict';

const CONNECT_WORDS = 'Connect an AI of your own in Settings → AI: Gemini is free with a Google account.';
const BACKGROUND_WORDS = `This runs only on an AI of your own. Kea’s included AI answers in the chat and helps you study, and nothing more. ${CONNECT_WORDS}`;
/** Kinds of call (x-kea-kind) that are background work: a background job, the project brain, an assignment guide. */
const BLOCKED_KINDS = ['job', 'brain', 'guides'];
/** Features (x-kea-feature) that are background work whatever their kind. */
const BLOCKED_FEATURES = /^(pipeline|research|brain|playbook|briefing|job|scan|site:|guide:|grade:|plan:|study:question-spare$)/;

/** Whether a call is background work the included AI doesn't do. */
const isBackground = (kind, feature) => BLOCKED_KINDS.includes(String(kind || '')) || BLOCKED_FEATURES.test(String(feature || ''));

/**
 * Why a call can't run on the included AI, or null: { error, code: 'own_ai_only', connect }. The owner's own account
 * is not held to it (its calls are the owner's to spend).
 */
function refuse(kind, feature, { owner = false } = {}) {
  if (owner || !isBackground(kind, feature)) return null;
  return { error: BACKGROUND_WORDS, code: 'own_ai_only', connect: 'gemini-cli' };
}

module.exports = { refuse, isBackground, CONNECT_WORDS, BACKGROUND_WORDS, BLOCKED_KINDS, BLOCKED_FEATURES };
