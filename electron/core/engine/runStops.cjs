// Why an AI run stopped and when to try it again: a usage limit (and when it resets), or a server or connection
// problem that passes by itself. Read only from what reports errors, never from what the model wrote.
const LIMIT = /hit your (?:session |usage |weekly |daily |5-hour |opus )?limit|usage limit reached|limit (?:will )?resets?|Claude AI usage limit/i;
// A problem that passes by itself (Claude Code has already retried it a few times by the time it gives up).
const TRANSIENT = /API Error|overloaded|\b(?:500|502|503|504|529)\b|internal server error|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|socket hang up|fetch failed|connection error|network error|request timed out|timed out|rate.?limit/i;
/**
 * The server or connection problem a run ended on (the matched words), or null. Read only from what reports errors:
 * Claude Code's error output, a failed result's kind, and an error message of Claude Code's own ("API Error: 529 …",
 * "Request timed out") as a failed result's text or the last message. Never Claude's own writing, where "500 points"
 * or "the quiz timed out" are just words.
 */
const ERROR_TEXT = /^\s*(?:API Error|[A-Za-z]*Error:|Request timed out|Connection error|fetch failed|overloaded|internal server error)/i;
function transientError(result, lastText, errText) {
  const resultText = String(result?.result || '');
  const sources = [
    errText,
    result?.is_error && ERROR_TEXT.test(resultText) ? resultText : '',
    result?.subtype && result.subtype !== 'success' ? String(result.subtype) : '',
    // (Claude Code's own message for a failed request, never anything Claude wrote.)
    /^\s*API Error\b/i.test(lastText || '') ? lastText : ''
  ];
  for (const s of sources) {
    const m = s && String(s).match(TRANSIENT);
    if (m) return m[0];
  }
  return null;
}
// How many times a run that hit server problems is tried again, and how long apart.
const RETRIES = 3;
const RETRY_MINUTES = [10, 30, 60];

/** Whether a limit message names its reset: "resets 3:20pm", "resets at 8pm", "It resets about 3:20 PM", or the older "…|1760035200". */
const NAMES_RESET = /\|\d{10}\b|resets?\s+(?:(?:at|about)\s+)?\d{1,2}(?::\d{2}\s*(?:am|pm)?|\s*(?:am|pm))/i;
/** When a "resets 8:10pm" message means the limit is over (local time), or in an hour when it can't be read. */
function resetTime(msg, now = new Date()) {
  // (Older Claude Code: "Claude AI usage limit reached|1760035200", the reset time in seconds.)
  const epoch = /\|(\d{10})\b/.exec(msg || '');
  if (epoch) return new Date(Number(epoch[1]) * 1000 + 3 * 60000);
  const m = /resets?\s+(?:(?:at|about)\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.exec(msg || '');
  if (!m) return new Date(now.getTime() + 60 * 60000);
  let h = Number(m[1]) % 12;
  if ((m[3] || '').toLowerCase() === 'pm') h += 12;
  if (!m[3] && Number(m[1]) === 12) h = 12;
  const at = new Date(now);
  at.setHours(h, Number(m[2] || 0), 0, 0);
  if (at <= now) at.setDate(at.getDate() + 1);
  // A couple of minutes' grace so the limit has really reset.
  return new Date(at.getTime() + 3 * 60000);
}

/**
 * Whether a run on another AI stopped on a problem that passes by itself (the provider busy or rate-limiting, the
 * connection dropping): read only from the provider's error, never from anything the model wrote.
 */
const ownTransient = (errText) => /overloaded|busy|\b(?:429|500|502|503|504|529)\b|internal server error|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|socket hang up|fetch failed|connection error|network error|couldn’t reach|timed out|too many requests|rate.?limit/i.test(String(errText || ''));

module.exports = { LIMIT, TRANSIENT, ERROR_TEXT, transientError, RETRIES, RETRY_MINUTES, NAMES_RESET, resetTime, ownTransient };
