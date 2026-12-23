// test_questions (Kea 0.170): the real questions from quizzes and exams the student has already handed in.
// A scan used to keep only a quiz's description. The attempt's review page shows what the test really asks: each
// question, its choices, what the student answered, the right answer when the teacher shows it, the points and the
// feedback. Kea saves that page as it is and reads the questions out of it by code (no AI).
//
//   data/library/<CODE>/reviews/<quiz>-<attempt>.html   the review page, kept (never pruned)
//   data/library/<CODE>/test_questions.json             { version, reviews, questions: [...], asks: [...] }
//
// Each question: { id, test, quiz_id, item_id, attempt, n, type, prompt, choices: [{ text, selected, correct }],
// answer: [what the student gave], correct: [the right answer] | null (not shown), points: { earned, of } | null,
// right: true | false | null, feedback, chapters: [the class's chapter labels] }.
//
// Kea NEVER starts an attempt. It lists attempts (a read) and opens only the review of one already submitted. A
// practice exam with no submitted attempt becomes an ask: "Take <name> once so Kea can learn its format".
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const guard = require('./attemptGuard.cjs');
const { validCode } = require('../../../electron/core/packs/api.cjs').safePaths;
const lib = require('./library.cjs');

const VERSION = 1;
const PARSER = 1; // bump when the page readers below change: saved pages are read again, nothing is fetched
const DAY = 864e5;
const hash = (s) => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 12);
const file = (code, ws) => path.join(lib.libraryDir(code, ws), 'test_questions.json');
const read = (code, ws) => (validCode(code) ? lib.readJson(file(code, ws), null) : null) || { version: VERSION, reviews: {}, questions: [], asks: [], checked: {} };

// ---------- Reading a review page ----------
const decode = (s) => String(s).replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_m, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, '&');
/** A piece of page as plain text: pictures as their description, tags gone, spaces tidied. */
const plain = (html) =>
  decode(
    String(html || '')
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
      .replace(/<img\b[^>]*\balt="([^"]*)"[^>]*>/gi, (_m, alt) => (alt && !/^(correct|incorrect)\b/i.test(alt) ? ` [picture: ${alt}] ` : ' '))
      .replace(/<\/(p|div|li|tr|h[1-6]|td)>|<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
const num = (s) => (s == null || s === '' ? null : Number(s));
const pointsIn = (text) => {
  const m = /(-?\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*(?:points?|pts?)\b/i.exec(text);
  return m ? { earned: num(m[1]), of: num(m[2]) } : null;
};
const tidy = (q) => {
  const answer = q.choices.length ? q.choices.filter((c) => c.selected).map((c) => c.text) : q.answer || [];
  const shown = q.choices.filter((c) => c.correct === true).map((c) => c.text);
  const correct = shown.length ? shown : q.correct?.length ? q.correct : null;
  const right = q.right ?? (q.points && q.points.of > 0 ? (q.points.earned >= q.points.of ? true : q.points.earned <= 0 ? false : null) : null);
  return { n: q.n, type: q.type || (q.choices.length ? 'choice' : 'written'), prompt: q.prompt, choices: q.choices, answer, correct, points: q.points || null, right, feedback: q.feedback || '' };
};

/** A Canvas quiz's results page (…/quizzes/<id>/history): one `display_question` block per question. */
function parseCanvas(html) {
  const out = [];
  const parts = String(html).split(/<div[^>]*\bclass="[^"]*\bdisplay_question\b/i).slice(1);
  parts.forEach((raw, i) => {
    const cls = (/^([^"]*)"/.exec(raw) || [])[1] || '';
    const type = (/\b(\w+)_question\b/.exec(cls.replace('display_question', '')) || [])[1] || '';
    const inner = (name) => (new RegExp(`<div[^>]*\\bclass="[^"]*\\b${name}\\b[^"]*"[^>]*>([\\s\\S]*?)</div>`, 'i').exec(raw) || [])[1];
    const earned = /class="[^"]*\buser_points\b[^"]*"[^>]*>\s*(-?[\d.]+)?\s*\/\s*(?:<span[^>]*>)?\s*([\d.]+)/i.exec(raw);
    const choices = raw
      .split(/<div[^>]*\bclass="(?=[^"]*\banswer\b(?!_))/i)
      .slice(1)
      .map((a) => {
        const c = (/^([^"]*)"/.exec(a) || [])[1] || '';
        const text = plain((/<div[^>]*\bclass="[^"]*\banswer_(?:text|html)\b[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(a) || [])[1] ?? (/<input[^>]*\bvalue="([^"]*)"/i.exec(a) || [])[1] ?? '');
        return { text, selected: /\bselected_answer\b/.test(c) || /<input[^>]*\bchecked\b/i.test(a.split(/<div[^>]*\bclass="[^"]*\bquiz_comment/i)[0]), correct: /\bcorrect_answer\b/.test(c) ? true : null };
      })
      .filter((c) => c.text);
    // (Right answers are shown only when the teacher allows: with none marked, "correct" stays unknown.)
    const anyShown = choices.some((c) => c.correct);
    for (const c of choices) if (anyShown && c.correct == null) c.correct = false;
    const comments = [...raw.matchAll(/<div[^>]*\bclass="[^"]*\b(?:question_comment_html|question_comment_text|quiz_comment)\b[^"]*"[^>]*>([\s\S]*?)<\/div>/gi)].map((m) => plain(m[1])).filter(Boolean);
    out.push(
      tidy({
        n: i + 1,
        type: type.replace(/_/g, ' '),
        prompt: plain(inner('question_text') || ''),
        choices,
        points: earned ? { earned: num(earned[1]), of: num(earned[2]) } : null,
        right: /\bincorrect\b/.test(cls) ? false : /\bcorrect\b/.test(cls) ? true : null,
        feedback: [...new Set(comments)].join('\n')
      })
    );
  });
  return out;
}

/**
 * A D2L attempt's review page (quiz_submissions_attempt.d2l): a "Question N" heading per question, its points, the
 * question's words, then a row per choice (the student's pick is the checked box; a "Correct Response" or "Incorrect
 * Response" mark sits on a row when the teacher shows answers), or the written answer, then any feedback.
 */
function parseD2L(html) {
  // (D2L keeps rich text in an attribute: <d2l-html-block html="&lt;p&gt;…">.)
  const page = String(html)
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<d2l-html-block\b[^>]*\bhtml="([^"]*)"[^>]*>(?:\s*<\/d2l-html-block>)?/gi, (_m, h) => `<div class="kea-block">${decode(h)}</div>`);
  const marks = [...page.matchAll(/<(h[1-6]|legend|strong|b|span|div|label)\b[^>]*>\s*Question\s+(\d+)\s*(?:<\/\1>|<)/gi)];
  const out = [];
  marks.forEach((m, i) => {
    // (The same heading can appear twice, once for screen readers: the block runs to the next question's number.)
    if (i && +marks[i - 1][2] === +m[2]) return;
    const next = marks.slice(i + 1).find((x) => +x[2] !== +m[2]);
    const block = page.slice(m.index + m[0].length, next ? next.index : undefined);
    const fbAt = block.search(/>\s*(?:View\s+|Hide\s+)?(?:Question\s+|Overall\s+)?Feedback\s*:?\s*</i);
    const body = fbAt < 0 ? block : block.slice(0, fbAt);
    const rows = [...body.matchAll(/<tr\b[\s\S]*?<\/tr>|<li\b[\s\S]*?<\/li>/gi)].map((r) => r[0]).filter((r) => /<input\b[^>]*type="?(radio|checkbox)/i.test(r));
    const mark = (r) => {
      const said = [...r.matchAll(/\b(?:alt|title|aria-label|text)="([^"]*)"/gi)].map((x) => x[1]).join(' | ');
      return /\bincorrect\b/i.test(said) ? false : /\bcorrect\b/i.test(said) ? true : null;
    };
    const choices = rows.map((r) => ({ text: plain(r).replace(/^\s*(?:\(?[a-z0-9]{1,2}[.)])\s+/i, ''), selected: /<input\b[^>]*\bchecked\b/i.test(r), correct: mark(r) })).filter((c) => c.text);
    // D2L marks the right row "Correct" and a wrong pick "Incorrect"; an unmarked row beside a marked one is wrong.
    const anyShown = choices.some((c) => c.correct === true);
    for (const c of choices) if (anyShown && c.correct == null) c.correct = false;
    const firstRow = rows.length ? body.indexOf(rows[0]) : -1;
    const before = plain(firstRow < 0 ? body : body.slice(0, firstRow));
    const points = pointsIn(before) || pointsIn(plain(body));
    let prompt = before.replace(/^.*?\d\s*\/\s*[\d.]+\s*(?:points?|pts?)\b\s*/is, '').trim() || before;
    let answer = [];
    let correct = [];
    if (!choices.length) {
      // A written or short answer: the student's words sit in a text box or after "Answer:", the right ones after
      // "Correct Answer:" when shown.
      const typed = [...body.matchAll(/<textarea\b[^>]*>([\s\S]*?)<\/textarea>|<input\b[^>]*type="?text"?[^>]*\bvalue="([^"]*)"/gi)].map((x) => plain(x[1] ?? x[2] ?? '')).filter(Boolean);
      const said = /(?:^|\n)\s*(?:Your\s+)?(?:Answer|Response)\s*:\s*([^\n]+)/i.exec(prompt);
      const key = /(?:^|\n)\s*Correct\s+Answers?\s*:\s*([^\n]+)/i.exec(prompt);
      answer = typed.length ? typed : said ? [said[1].trim()] : [];
      correct = key ? [key[1].trim()] : [];
      prompt = prompt.replace(/\n\s*(?:(?:Your\s+)?(?:Answer|Response)|Correct\s+Answers?)\s*:[\s\S]*$/i, '').trim();
    }
    out.push(tidy({ n: +m[2], prompt, choices, answer, correct, points, feedback: fbAt < 0 ? '' : plain(block.slice(fbAt)).replace(/^[\s\S]*?Feedback\s*:?\s*/i, '').trim() }));
  });
  return out;
}

/** A saved review page's questions, whichever class site wrote it. */
const parse = (html) => (/\bdisplay_question\b/.test(html) ? parseCanvas(html) : parseD2L(html));

// ---------- Which quizzes to read, and what to ask the student ----------
const PRACTICE = /\b(practice|sample|mock|trial|pre-?test)\b/i;
/** A practice exam or quiz (by its name, or an ungraded Canvas practice quiz). */
const isPractice = (q) => !!q?.KeaPractice || PRACTICE.test(q?.Name || '');
/** The ask for a practice exam nobody has taken yet, in the app's words. */
const askFor = (q) => ({ quiz_id: String(q.QuizId), name: q.Name, text: `Take ${q.Name} once so Kea can learn its format`, url: q.KeaUrl || null });

/** The review page's address for a submitted attempt (a read: checked by the attempt guard like every other). */
const reviewUrl = {
  d2l: (ou, quizId, attemptId) => `/d2l/lms/quizzing/user/quiz_submissions_attempt.d2l?isprv=&qi=${quizId}&ai=${attemptId}&isInPopup=0&cfql=0&fromQB=0&fromSubmissionsList=1&ou=${ou}`,
  canvas: (ou, quizId, attempt) => `/courses/${ou}/quizzes/${quizId}/history?version=${attempt}`
};

/** The test on the calendar a class-site quiz is, by name: its { id, title, chapters }, or null. */
function testFor(name, tests) {
  const key = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const k = key(name);
  return (tests || []).find((t) => key(t.title) === k) || (tests || []).find((t) => k && (key(t.title).includes(k) || k.includes(key(t.title))) && key(t.title).length > 3) || null;
}

/**
 * Save the review of every quiz the student has submitted and hasn't been read yet, and list the practice exams to
 * ask about. `quizzes`: the class site's quiz list as the daily check saved it; `tests`: the calendar's tests with
 * their checked chapters; `browser`: { getJson(rel), pageHtml(rel, expect) }. At most `max` pages a run; a quiz is
 * looked at again daily while it is open or recent, weekly after. Returns { saved, asks, questions }.
 */
async function collect(code, { ou, le = '1.0', platform = 'd2l', quizzes = [], tests = [], chapters = [], browser, max = 6, ws, now = () => Date.now(), log = () => {} } = {}) {
  if (!validCode(code)) return { saved: 0, asks: [], questions: 0 };
  const state = read(code, ws);
  state.checked = state.checked || {};
  const before = JSON.stringify(state);
  const resolve = require('./chapterLinks.cjs').resolve;
  const linkOf = (name) => {
    const t = testFor(name, tests);
    return { item_id: t?.id ?? null, chapters: t?.chapters?.length ? t.chapters : resolve(require('./db.cjs').chaptersIn(name), chapters).chapters };
  };
  const dir = path.join(lib.libraryDir(code, ws), 'reviews');
  const asks = [];
  let saved = 0;
  for (const q of quizzes) {
    const id = String(q.QuizId);
    const had = Object.values(state.reviews).filter((r) => r.quiz_id === id);
    const due = Date.parse(q.DueDate || q.EndDate || '') || 0;
    const live = !due || Math.abs(now() - due) < 28 * DAY;
    const every = !had.length && (live || isPractice(q)) ? DAY : 7 * DAY;
    const last = Date.parse(state.checked[id] || '') || 0;
    let attempt = null; // { id, n } of the newest submitted attempt, when the site was asked
    if (now() - last >= every * 0.9 && saved < max) {
      state.checked[id] = new Date(now()).toISOString();
      try {
        if (platform === 'canvas') {
          // (Classic Quizzes only: a New Quizzes attempt lives in an outside tool Kea can't read by code.)
          const classic = /\/quizzes\/\d+/.test(q.KeaUrl || '');
          let s = q.KeaSubmission;
          if (classic && !s) s = ((await browser.getJson(guard.check(`/api/v1/courses/${ou}/quizzes/${id}/submission`)))?.data?.quiz_submissions || [])[0];
          const done = s && (s.submitted_at || s.finished_at || s.workflow_state === 'complete' || s.workflow_state === 'graded' || s.workflow_state === 'pending_review');
          if (classic && done && (s.attempt ?? 1) > 0) attempt = { id: String(s.attempt ?? 1), n: s.attempt ?? 1 };
        } else {
          const r = await browser.getJson(guard.check(`/d2l/api/le/${le}/${ou}/quizzes/${id}/attempts/`));
          const list = Array.isArray(r?.data) ? r.data : r?.data?.Objects || [];
          // Only an attempt that was handed in (never one still open).
          const done = list.filter((a) => a.AttemptId != null && (a.Completed || a.CompletedDate || a.IsCompleted || !('Completed' in a || 'CompletedDate' in a || 'IsCompleted' in a)));
          const newest = done.sort((a, b) => (a.AttemptNumber ?? 0) - (b.AttemptNumber ?? 0)).pop();
          if (newest) attempt = { id: String(newest.AttemptId), n: newest.AttemptNumber ?? done.length + 1 };
        }
      } catch (err) {
        log(`Test questions ${code}: couldn't list attempts for "${q.Name}": ${String(err?.message || err).slice(0, 100)}`);
      }
      // (Taken, even when its review shows nothing: the student is never asked to take it again.)
      if (attempt) (state.taken = state.taken || {})[id] = true;
      const key = attempt && `${id}:${attempt.id}`;
      if (key && !state.reviews[key]) {
        try {
          const rel = guard.check(reviewUrl[platform === 'canvas' ? 'canvas' : 'd2l'](ou, id, attempt.id));
          const html = await browser.pageHtml(rel, /Question\s*\d|display_question/i);
          const qs = html ? parse(html) : [];
          if (qs.length) {
            fs.mkdirSync(dir, { recursive: true });
            const name = `${id}-${attempt.id}.html`.replace(/[^\w.-]/g, '_');
            fs.writeFileSync(path.join(dir, name), html);
            state.reviews[key] = { quiz_id: id, attempt: attempt.n, name: q.Name, file: `reviews/${name}`, at: new Date(now()).toISOString(), count: qs.length, parser: PARSER };
            saved++;
          } else log(`Test questions ${code}: "${q.Name}" has a submitted attempt, but its review shows no questions (the teacher may hide them).`);
        } catch (err) {
          log(`Test questions ${code}: couldn't read the review of "${q.Name}": ${String(err?.message || err).slice(0, 100)}`);
        }
      }
    }
    // A practice exam still open with nothing handed in: ask the student to take it once. Kea never starts it.
    const open = !q.EndDate || Date.parse(q.EndDate) > now();
    if (isPractice(q) && open && !state.taken?.[id] && !Object.values(state.reviews).some((r) => r.quiz_id === id)) {
      const old = (state.asks || []).find((a) => a.quiz_id === id);
      asks.push({ ...askFor(q), since: old?.since || new Date(now()).toISOString() });
    }
  }
  state.asks = asks;
  // A review page a scan saved itself (an outside platform's, or one only reachable by opening it):
  // data/downloads/<CODE>/reviews/<test name>.html. It is copied beside the others and read the same way.
  try {
    const dropped = path.join(ws || require('./profiles.cjs').paths().workspace, 'data', 'downloads', require('../../../electron/core/packs/api.cjs').safePaths.safeCode(code), 'reviews');
    for (const name of fs.existsSync(dropped) ? fs.readdirSync(dropped).filter((n) => /\.html?$/i.test(n)) : []) {
      const key = `file:${name}`;
      if (state.reviews[key]) continue;
      const html = fs.readFileSync(path.join(dropped, name), 'utf8');
      if (!parse(html).length) continue;
      fs.mkdirSync(dir, { recursive: true });
      const safe = `scan-${name.replace(/[^\w.-]/g, '_')}`;
      fs.writeFileSync(path.join(dir, safe), html);
      state.reviews[key] = { quiz_id: key, attempt: 1, name: name.replace(/\.html?$/i, ''), file: `reviews/${safe}`, at: new Date(now()).toISOString(), count: 0, parser: PARSER };
      saved++;
    }
  } catch (err) {
    log(`Test questions ${code}: ${String(err?.message || err).slice(0, 100)}`);
  }
  // The questions are read again from every saved page (cheap, by code): a better reader or a corrected chapter
  // link reaches old tests without another visit to the class site.
  const questions = [];
  for (const [key, r] of Object.entries(state.reviews)) {
    let qs = [];
    try {
      qs = parse(fs.readFileSync(path.join(lib.libraryDir(code, ws), r.file), 'utf8'));
    } catch {
      qs = state.questions.filter((x) => x.review === key);
    }
    const link = linkOf(r.name);
    for (const x of qs) questions.push({ id: hash(`${key}:${x.n}`), review: key, test: r.name, quiz_id: r.quiz_id, item_id: link.item_id, attempt: r.attempt, ...x, chapters: link.chapters });
    r.count = qs.length;
    r.parser = PARSER;
  }
  state.questions = questions;
  state.version = VERSION;
  if (JSON.stringify(state) !== before) lib.writeJson(file(code, ws), state);
  return { saved, asks, questions: questions.length };
}

/** What the app shows: the practice exams to take once, for one class. */
const asks = (code, ws) => read(code, ws).asks || [];

module.exports = { VERSION, read, collect, asks, parse, parseD2L, parseCanvas, isPractice, askFor, reviewUrl, testFor, file };
