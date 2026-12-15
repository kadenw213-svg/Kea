// Kea never starts a quiz or practice-exam attempt (owner's rule, 2026-12-13). An attempt belongs to the student: it
// can be timed, limited to one try, and graded. Kea reads only what the student already handed in (the attempt's
// review page), and when a practice exam has no review yet it asks the student to take it once.
// This is the address-level guard under every way a scan reaches the class site: Claude's tools (mcp.cjs allowedUrl),
// Kea's own fetches (browser.cjs request) and form posts (postForm). Clicks are refused separately by the browser's
// NEVER list ("Start Quiz!", "Begin", "Resume", "Retake"). Pure, so it is tested without Electron.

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
// Reading an attempt the student already submitted is the point: never refused.
const REVIEW = /quiz_submissions(_attempt)?\.d2l|\/quizzes\/\d+\/(history|submissions\/\d+)(\?|$)|\/mod\/quiz\/review\.php/i;
// Anything sent to a quiz (a POST) would start, answer or submit one.
const QUIZ_PLACE = /quizz|\/quizzes\/|\/mod\/quiz\//i;

/** Whether opening (GET) or posting to this address would start, continue or change a quiz attempt. */
function startsAttempt(url, method = 'GET') {
  const u = String(url || '');
  if (String(method).toUpperCase() !== 'GET') return QUIZ_PLACE.test(u);
  if (REVIEW.test(u) && !START.slice(0, 1).some((re) => re.test(u))) return false;
  return START.some((re) => re.test(u));
}

const MESSAGE = 'That address would start or continue a quiz attempt. Kea never starts an attempt: it reads only attempts the student already submitted. If a practice exam has no submitted attempt, record the ask ("Take <name> once so Kea can learn its format") and move on.';

/** Throws when the address would start an attempt; returns the address otherwise. */
function check(url, method = 'GET') {
  if (startsAttempt(url, method)) throw new Error(MESSAGE);
  return url;
}

// (One pattern for the in-page click guard, which checks a link's own address: browser.cjs clickIn.)
const START_SOURCE = START.map((re) => re.source).join('|');

module.exports = { startsAttempt, check, MESSAGE, START_SOURCE };
