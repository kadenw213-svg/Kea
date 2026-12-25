// Where School's AI work runs: on the AI the person chose in Settings → AI, always. Nothing moves off it by itself.
//
// - An AI of their own (their Claude plan through Claude Code, an API key, any other AI they connected): every class
//   scan, question batch, guide and lesson runs on it. When it can't (signed out, at its plan's limit), the run says
//   so and stops; it is never sent anywhere else.
// - No AI of their own yet (ai.engine 'kea-account'): a class scan or a question batch is asked through the Kea
//   account (hub.cjs requestScan, requestQuestions). The account server runs those only for the Kea owner and the
//   accounts the owner marked; everyone else gets its plain line about setting up an AI of their own.
// (Before Kea 0.223 a switch, "Use my own Claude" (claude.ownOnly, and claude.sharedFallback before it), chose whether
// work on the person's own Claude could fall back to "the Kea account's worker". Both keys are ignored now.)
const settings = () => require('../settings.cjs');

// Claude Code's usage-limit messages (the reading runStops.cjs pauses a run on, plus Kea's own wording), and its signed-out ones.
const LIMIT = /hit your (?:session |usage |weekly |daily |5-hour |opus )?limit|usage limit reached|limit (?:will )?resets?|Claude AI usage limit|reached your Claude plan’s usage limit/i;
const SIGNED_OUT = /not logged in|please run \/?login|invalid api key|oauth token (?:has )?expired|authentication_error|isn’t signed in/i;

const NOTES = {
  none: 'Asked through your Kea account, because no AI of your own is set up here.',
  credits: 'This month’s AI credits ran out, so Kea’s backup wrote this.',
};

/** Whether a class scan or a question batch is asked through the Kea account: only with no AI of the person's own chosen. */
function fallbackOn() {
  return choice().chosen().engine === 'kea-account';
}

/**
 * What stopped a Claude Code run: 'limit' (the plan's usage limit), 'signedOut', or null (an ordinary failure, or a
 * stopped run). `text`: Claude Code's error output and failed result. `stopped`: the person (or Kea) stopped it.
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
 * Where School's own AI calls run, from the one engine choice in Settings → AI (engineChoice.cjs route()): 'kea'
 * (Kea's own AI through the Kea account), 'api' (the person's Claude API key), 'plan' (their own Claude plan through
 * Claude Code) or 'own' (another AI of theirs: OpenAI, Gemini, a local model…, with no Claude at all: ownRoute.cjs).
 */
const choice = () => require('./engineChoice.cjs');
const provider = () => choice().route();
// What School's own AI calls reach through here (a pack imports as few core files as it can):
/** A client for Kea's AI through the Kea account (keaAccountEngine.cjs client). */
const keaClient = (kind, tags) => require('./keaAccountEngine.cjs').client(kind, tags);
/** A refusal from Kea's AI in plain words (keaAccountEngine.cjs explain). */
const explainKea = (err) => require('./keaAccountEngine.cjs').explain(err);
/** The person's Claude API key, when the AI chosen in Settings → AI is on one (engineChoice.cjs), or ''. */
const claudeKey = () => choice().claudeKey();

module.exports = { keaClient, explainKea, claudeKey, provider, fallbackOn, fallbackReason, noteFor, NOTES, LIMIT, SIGNED_OUT };
