// A lesson shown while it is still being written (Kea 0.176): the first idea in seconds, the rest behind it.
//
// lesson.cjs streams the lesson's JSON. tracker() reads it as it arrives (partialJson.cjs): the title and opening, then
// each idea as its object closes, then "What it's for" and Exam practice. Each part is repaired and checked by itself
// the moment it is whole (lessonChecks.checkPart: that part's own rules), and one that passes goes to the tutor at
// once, so the student reads idea 1 while the rest is written.
//
// The rules of what is shown:
//   - Nothing opens before the title, the opening and idea 1 are whole and pass their hard (BLOCK) rules: the tutor
//     walks the ideas in order, so a later idea never opens ahead of the first.
//   - Any other part that fails one of its own rules is held: it is not shown until the revision has fixed it. When
//     the whole lesson is in, it is checked as before (every lesson-wide rule too); the parts with nothing against
//     them are let through then, and the rest after the one revision.
//   - A part once shown is never changed for this student: the saved lesson may get a better version of it from the
//     revision, and that is what opens next time.
//   - "Go deeper" comes last and is shown with the finished lesson.
// What is saved, and what is sent to the class's lesson store, is the whole checked lesson exactly as before: this
// file only decides what the student sees meanwhile.
const PJ = require('./partialJson.cjs');
const C = require('./lessonChecks.cjs');

const NO_CHECK = { type: 'mc', q: '', choices: [], answer: 0, feedback: [] };
const NO_IDEA = { heading: '', reading: '', check: NO_CHECK, again: '', retry: NO_CHECK };
const NO_EXAM = { worked: { question: '', solution: '' }, turn: { question: '', start: '', check: NO_CHECK } };
/** The parts that open the lesson: held only by a hard rule (a soft failure there is kept with the lesson anyway). */
const OPENING = new Set(['intro', 'idea:1']);
const copy = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
const str = (v) => (typeof v === 'string' ? v : '');

const valueOf = (lesson, s) => {
  if (s === 'intro') return { title: str(lesson?.title), intro: str(lesson?.intro) };
  if (s === 'whatsFor') return str(lesson?.whatsFor);
  if (s === 'worked') return lesson?.exam?.worked;
  if (s === 'turn') return lesson?.exam?.turn;
  if (s === 'deeper') return Array.isArray(lesson?.deeper) ? lesson.deeper : [];
  return lesson?.ideas?.[Number(s.slice(5)) - 1];
};

/**
 * Follows one lesson from its first characters to the checked lesson.
 *   ctx      what the checks need: { items, depth, quote } (lesson.cjs)
 *   onPart   called with { lesson, pending, more, drawings } each time more of the lesson may be shown. `lesson` has
 *            the tutor's whole shape (parts not shown yet are empty); `pending` names them: 'idea:<n>', 'whatsFor',
 *            'worked', 'turn', 'deeper'; `more`: further ideas may still come.
 *   drawing  (idea, index) → the idea's drawing or null (Kea's own engine), awaited before the idea is shown
 */
function tracker(ctx, { onPart = () => {}, drawing = async () => null } = {}) {
  const started = Date.now();
  const top = PJ.top();
  const ideasIn = PJ.reader('ideas');
  const got = {}; // the answer's own fields that are whole
  const ideas = []; // the ideas that are whole, as written
  const seen = new Set(); // parts looked at already
  const ok = new Map(); // part → what is shown for it (never changed once sent)
  const checked = []; // [{ section, rules, held }]: what each part's own check said (the log and the tests)
  const drawn = new Map(); // idea index → { draw, d }
  let closed = false; // the ideas' list has ended: their number is known
  let sent = false;
  let firstMs = null;
  let dead = false;
  let final = null;
  let queue = Promise.resolve();

  const open = () => ok.has('intro') && ok.has('idea:1');
  /** What the tutor is given: the parts let through, and empty stand-ins for the rest. */
  function view() {
    const n = final ? (final.ideas || []).length : ideas.length;
    const pending = [];
    const part = (s, none) => {
      if (ok.has(s)) return ok.get(s);
      if (final) return valueOf(final, s);
      pending.push(s);
      return none;
    };
    const head = part('intro', { title: '', intro: '' });
    const lesson = {
      title: head.title,
      intro: head.intro,
      ideas: Array.from({ length: n }, (_x, i) => part(`idea:${i + 1}`, NO_IDEA)),
      whatsFor: part('whatsFor', ''),
      exam: { worked: part('worked', NO_EXAM.worked), turn: part('turn', NO_EXAM.turn) },
      deeper: part('deeper', []),
    };
    return { lesson, pending, more: !closed && !final };
  }
  function emit() {
    if (!open()) return;
    sent = true;
    const snap = view();
    const shownIdeas = snap.lesson.ideas.map((x, i) => (ok.has(`idea:${i + 1}`) || final ? i : -1)).filter((i) => i >= 0);
    queue = queue
      .then(async () => {
        for (const i of shownIdeas) {
          const idea = snap.lesson.ideas[i];
          const draw = str(idea?.draw).trim();
          if (!draw || drawn.get(i)?.draw === idea.draw) continue;
          drawn.set(i, { draw: idea.draw, d: (await Promise.resolve(drawing(idea, i)).catch(() => null)) || null });
        }
        if (firstMs == null) firstMs = Date.now() - started;
        const drawings = {};
        for (const i of shownIdeas) if (drawn.get(i)?.d && drawn.get(i).draw === snap.lesson.ideas[i]?.draw) drawings[i] = drawn.get(i).d;
        onPart({ ...snap, drawings });
      })
      .catch(() => {});
  }
  /** Looks at the parts that just became whole, in `lesson` (repaired); `failures` are the ones that count for them. */
  function judge(lesson, fresh, failuresOf) {
    for (const s of fresh) {
      if (ok.has(s)) continue;
      const fails = failuresOf(s);
      const hold = OPENING.has(s) ? fails.some((f) => f.kind === 'BLOCK') : fails.length > 0;
      checked.push({ section: s, rules: fails.map((f) => f.rule), held: hold });
      if (!hold) ok.set(s, copy(valueOf(lesson, s)));
    }
  }

  return {
    /** `text`: the whole answer so far. */
    push(text) {
      if (dead || final) return;
      try {
        const fresh = [];
        Object.assign(got, top.push(text));
        const take = (s) => !seen.has(s) && (seen.add(s), fresh.push(s));
        if (typeof got.title === 'string' && typeof got.intro === 'string') take('intro');
        for (const idea of ideasIn.push(text)) ideas.push(idea), take(`idea:${ideas.length}`);
        const wasClosed = closed;
        if (Array.isArray(got.ideas)) closed = true;
        if (typeof got.whatsFor === 'string') take('whatsFor');
        if (got.exam && typeof got.exam === 'object') take('worked'), take('turn');
        if (!fresh.length && wasClosed === closed) return;
        if (fresh.length) {
          // (Repaired over everything so far, so the answers' positions are spread the way the whole lesson's are.)
          const lesson = C.repair({ title: got.title, intro: got.intro, ideas, whatsFor: got.whatsFor, exam: got.exam }).lesson;
          judge(lesson, fresh, (s) => C.checkPart(lesson, s, ctx));
        }
        emit();
      } catch {
        // (Anything unexpected in a half-written answer: nothing more is shown early; the whole lesson decides.)
        dead = true;
      }
    },
    /**
     * The whole lesson is in (repaired) and checked: every part with nothing against it is let through; the others
     * wait for the revision.
     */
    settle(lesson, failures = []) {
      if (final) return;
      try {
        // (Nothing was shown yet: the whole lesson's own repairs and checks decide every part.)
        if (!sent) ok.clear();
        closed = true;
        ideas.length = 0;
        ideas.push(...(Array.isArray(lesson?.ideas) ? lesson.ideas : []));
        const core = failures.filter((f) => f.section === 'core');
        const all = ['intro', ...ideas.map((_x, i) => `idea:${i + 1}`), 'whatsFor', 'worked', 'turn', 'deeper'];
        judge(lesson, all, (s) => (s === 'deeper' ? failures.filter((f) => f.section.startsWith('deeper:')) : s.startsWith('idea:') ? failures.filter((f) => f.section === s).concat(core) : failures.filter((f) => f.section === s)));
        dead = false;
        emit();
      } catch {
        dead = true;
      }
    },
    /**
     * The lesson that is kept (after the revision, if there was one): everything not shown yet is shown from it.
     * Resolves { lesson, drawn, shown, early } once the tutor has it: `lesson` is what this student sees (the parts
     * shown earlier as they were shown), `shown` the ideas (0-based) shown before the lesson was finished, `early`
     * whether anything was.
     */
    async finish(lesson) {
      if (!sent) ok.clear();
      const shown = [...ok.keys()].filter((s) => s.startsWith('idea:')).map((s) => Number(s.slice(5)) - 1);
      const early = sent;
      final = lesson;
      ok.set('intro', ok.get('intro') || copy(valueOf(lesson, 'intro')));
      ok.set('idea:1', ok.get('idea:1') || copy(valueOf(lesson, 'idea:1')));
      emit();
      await queue;
      return { lesson: view().lesson, drawn, shown, early };
    },
    /** Whether anything has gone to the tutor. */
    get sent() {
      return sent;
    },
    /** How long after the start the first part went to the tutor (ms), or null. */
    get firstMs() {
      return firstMs;
    },
    /** The parts that waited for the revision (each named once). */
    get held() {
      return [...new Set(checked.filter((c) => c.held).map((c) => c.section))];
    },
    checked,
  };
}

module.exports = { tracker, OPENING, NO_IDEA, NO_EXAM };
