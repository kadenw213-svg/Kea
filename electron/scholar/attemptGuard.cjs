// Kea never starts a quiz or practice-exam attempt (owner's rule, 2026-12-13). An attempt belongs to the student: it
// can be timed, limited to one try, and graded. Kea reads only what the student already handed in (the attempt's
// review page), and when a practice exam has no review yet it asks the student to take it once.
// This is the address-level guard under every way a scan reaches the class site: Claude's tools (mcp.cjs allowedUrl),
// Kea's own fetches (browser.cjs request, every redirect of one included) and form posts (postForm). Clicks are refused
// separately by the read-only click's NEVER list (core/logins/pageRead.cjs) ("Start Quiz!", "Begin", "Resume", "Retake"). Pure, so it is tested without
// Electron.
//
// Kea 0.179 (the 2026-12-15 audit): the address is read the way the class site reads it. Its path is decoded until
// it stops changing ("%74ake" is "take", "%252E" is "."), `;parameters` are dropped from each part, and the patterns
// and the review exemption look at that path only (a query that merely names a review page exempts nothing).

// Pages that begin or continue an attempt when opened.
const START = [
  // D2L: the start frame and the attempt's own pages (…/quizzing/user/attempt/quiz_start_frame_auto.d2l, quiz_attempt_page_auto.d2l).
  /\/d2l\/lms\/quizzing\/user\/attempt\//i,
  /\/quiz_(start_frame|attempt_page|confirm_start|start)[\w]*\.d2l/i,
  // D2L surveys and self assessments have the same shape.
  /\/d2l\/lms\/(survey|selfassess)\/user\/attempt\//i,
  // Canvas Classic Quizzes: …/quizzes/<id>/take (also with ?user_id=, ?preview=).
  /\/quizzes\/\d+\/take(\/|\?|#|$)/i,
  // Moodle and Blackboard, for class sites Kea meets later: the same rule applies.
  /\/mod\/quiz\/(startattempt|attempt)\.php/i,
  /\/webapps\/assessment\/take\//i
];
// Reading an attempt the student already submitted is the point: never refused. (On the path only.)
const REVIEW = /quiz_submissions(_attempt)?\.d2l$|\/quizzes\/\d+\/(history|submissions\/\d+)\/?$|\/mod\/quiz\/review\.php$/i;
// Anything sent to a quiz (a POST) would start, answer or submit one.
const QUIZ_PLACE = /quizz|\/quizzes\/|\/mod\/quiz\//i;

/** Percent-decoding repeated until nothing changes (a bad escape is left as it is). */
function decodeAll(s) {
  let out = String(s ?? '');
  for (let i = 0; i < 6; i++) {
    const next = out.replace(/%([0-9a-f]{2})/gi, (_m, h) => String.fromCharCode(parseInt(h, 16)));
    if (next === out) break;
    out = next;
  }
  return out;
}
/**
 * The address's path as the class site will read it: decoded, backslashes as slashes, `;parameters` gone, "." and ".."
 * parts resolved, doubled slashes single. Never the query or the fragment.
 */
function pathOf(url) {
  const raw = String(url ?? '').trim();
  let path;
  try {
    path = new URL(raw, 'https://kea.invalid/').pathname;
  } catch {
    path = raw.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i, '').split(/[?#]/)[0];
  }
  const parts = [];
  for (const seg of decodeAll(path).replace(/\\/g, '/').split(/[?#]/)[0].split('/')) {
    const s = seg.split(';')[0];
    if (!s || s === '.') continue;
    if (s === '..') parts.pop();
    else parts.push(s);
  }
  return `/${parts.join('/')}`;
}

/** Whether opening (GET) or posting to this address would start, continue or change a quiz attempt. */
function startsAttempt(url, method = 'GET') {
  const path = pathOf(url);
  // (A POST: the whole address, decoded, so a quiz named anywhere in it counts.)
  if (String(method).toUpperCase() !== 'GET') return QUIZ_PLACE.test(path) || QUIZ_PLACE.test(decodeAll(url));
  if (REVIEW.test(path) && !START[0].test(path)) return false;
  return START.some((re) => re.test(path));
}

const MESSAGE = 'That address would start or continue a quiz attempt. Kea never starts an attempt: it reads only attempts the student already submitted. If a practice exam has no submitted attempt, record the ask ("Take <name> once so Kea can learn its format") and move on.';

/** Throws when the address would start an attempt; returns the address otherwise. */
function check(url, method = 'GET') {
  if (startsAttempt(url, method)) throw new Error(MESSAGE);
  return url;
}
/**
 * For a fetch that follows redirects: wraps the caller's own rule for a redirect (`allow(next, from)`) so one that
 * leads into an attempt is refused as well, wherever it came from.
 */
const hop = (allow) => (next, from) => !startsAttempt(next) && (typeof allow === 'function' ? allow(next, from) : true);

// (One pattern for the in-page click guard, which checks a link's own address: core/logins/pageRead.cjs clickIn.)
const START_SOURCE = START.map((re) => re.source).join('|');

module.exports = { startsAttempt, check, hop, pathOf, MESSAGE, START_SOURCE };
