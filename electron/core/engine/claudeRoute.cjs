// Which Claude does the work: the person's own first, Kea's shared Claude only as a fallback (the owner's decision).
//
// - Own Claude: Claude Code on this PC (signed in with their Claude account). Every Claude feature uses it first:
//   class scans, practice questions, guides and Teach lessons.
// - Kea's shared Claude (the Kea owner's plan, through the Kea account) is used only when:
//     * this PC has no Claude connected, or
//     * their own run failed because Claude Code is signed out, or because their plan hit its usage limit
//       (read from Claude Code's own error and usage-limit output: never an ordinary failure such as a bad prompt,
//       a server hiccup or a run they stopped).
// - Every fallback is still a shared-Claude request: the account's limits and the locked models apply.
// - Settings → Claude Assistant → "Use my own Claude" (claude.ownOnly, off by default; also beside every mention of
//   the shared Claude) turns the fallback off: more privacy and no shared limits. (It replaces the Advanced setting
//   claude.sharedFallback; someone who had turned that off has "Use my own Claude" on.)
const settings = () => require('../settings.cjs');

// Claude Code's usage-limit messages (the reading runStops.cjs pauses a run on, plus Kea's own wording), and its signed-out ones.
const LIMIT = /hit your (?:session |usage |weekly |daily |5-hour |opus )?limit|usage limit reached|limit (?:will )?resets?|Claude AI usage limit|reached your Claude plan’s usage limit/i;
const SIGNED_OUT = /not logged in|please run \/?login|invalid api key|oauth token (?:has )?expired|authentication_error|isn’t signed in/i;

const NOTES = {
  limit: 'Used the shared Claude because yours is at its limit.',
  signedOut: 'Used the shared Claude because yours is signed out.',
  none: 'Used the shared Claude because this PC has no Claude connected.',
  credits: 'This month’s AI credits ran out, so Kea’s backup wrote this.',
};

/** Whether only this person's own Claude is used, never Kea's shared Claude ("Use my own Claude"). */
function ownOnly() {
  const v = settings().get('claude.ownOnly', null);
  if (v != null) return v === true;
  // (Carried over once from the old Advanced setting, so the switch shows what Kea does.)
  if (settings().get('claude.sharedFallback', true) === false) {
    try {
      settings().set({ 'claude.ownOnly': true });
    } catch {}
    return true;
  }
  return false;
}
/**
 * Whether falling back to Kea's shared Claude is allowed. On the person's own Claude plan (Kea 0.137, owner 2026-12-05)
 * their work never goes through the Kea account server unless they chose it: "Never fall back" is on unless they
 * turned it off themselves (claude.ownOnly false). Otherwise, as before: on unless "Use my own Claude" is on.
 */
function fallbackOn() {
  // (On another AI of their own, nothing ever goes to Kea's shared Claude.)
  if (settings().get('assistant.provider', null) === 'own') return false;
  if (settings().get('assistant.provider', null) === 'plan') return settings().get('claude.ownOnly', null) === false;
  return !ownOnly();
}

/**
 * Why an own run's failure allows the fallback: 'limit', 'signedOut', or null (an ordinary failure, or a stopped run).
 * `text`: Claude Code's error output and failed result. `stopped`: the person (or Kea) stopped it.
 */
function fallbackReason(text, { stopped = false } = {}) {
  if (stopped) return null;
  const t = String(text || '');
  if (LIMIT.test(t)) return 'limit';
  if (SIGNED_OUT.test(t)) return 'signedOut';
  return null;
}
const noteFor = (reason) => NOTES[reason] || NOTES.none;

/**
 * Where AI features run (Settings → AI → Run AI features on): 'kea' (the default: Kea's own AI through the Kea
 * account), 'api' (the person's own key), 'plan' (their own Claude plan through Claude Code) or 'own' (another AI of
 * theirs: OpenAI, Gemini, a local model…, with no Claude at all: ownRoute.cjs). Someone who had turned
 * on "Use my own Claude" before Kea's own AI existed is moved to their own plan, once, so nothing of theirs moves.
 */
function provider() {
  const p = settings().get('assistant.provider', null);
  // (Kea 0.186: another AI of the person's own, ownRoute.cjs. Never Claude Code, Kea's AI or the shared Claude, even
  // when it can't run right now (Kea Plus ended, the connection removed): the work then says why, plainly.)
  if (p === 'own') return 'own';
  if (p == null && ownOnly()) {
    try {
      settings().set({ 'assistant.provider': 'plan' });
    } catch {}
    return 'plan';
  }
  const own = p === 'plan' || p === 'api' ? p : 'kea';
  // (Your own key or plan is an own-AI path behind Kea Plus (open to everyone for now), and the plan can be switched off
  // from the Kea account server: ../ownAi.cjs. When either is closed, the work runs on Kea's own AI instead.)
  if (own !== 'kea') {
    try {
      if (require('./ownAi.cjs').gateFor(own)) return 'kea';
    } catch {}
  }
  return own;
}
module.exports = { provider, ownOnly, fallbackOn, fallbackReason, noteFor, NOTES, LIMIT, SIGNED_OUT };
