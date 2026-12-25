// The practice-question prompt (Kea 0.173), version questions-2026-12-c: research/learning-prompts-2026-12-14/
// question-prompt-b.md (which won 3 of 4 blind sets on Opus 5.5), changed for writing on demand:
//   - one plain exam-level question per must-know line of ONE concept (not a set of N with a type mix);
//   - a slim shape through structured output: no explanation, wrong or steps blocks (the lesson teaches); "working"
//     only on number questions, to ground the lesson in checked arithmetic;
//   - an "Already used" list (the concept's lesson cases and the class's saved test questions): never those, never
//     their mirror;
//   - no picture questions yet (a later version adds them with the picture pipeline).
// Kea checks the answer in code (questionChecks.cjs) and sends one revision call for only the failing questions.
const { RULE } = require('./fence.cjs');

const PROMPT_ID = 'questions-2026-12-c';

const SYSTEM = `You write practice questions for one concept of a college class, for Kea's study mode. The questions measure whether the student is ready for the instructor's test on this concept. They do not teach: Kea teaches separately. Write exactly what the instructor would ask, the way the instructor asks it.

The message gives the class, the concept, how the class tests, <class_sources> (the must-know list of this concept from the class concept map, each line with an id [M1], [M2]…, then context and the class's own material), and the cases already used.

# What to ask
- One question for each [M…] line, in order, and no other question: as many questions as there are lines. Each question tests its own line and names it in "line". Nothing from "Context", nothing the sources don't name, nothing that is merely interesting, and nothing that needs a later lesson.
- Each question tests one thing. No question gives away another's answer, and no two questions are the same question with a word changed.
- Not a case under "Already used", and not its mirror. A mirror is that question's system or scenario with the sibling change (the other substance added, the opposite direction, one term swapped), or the same wording with a different thing asked for. For a calculation or a typed maths answer, the same format with new numbers and a new answer is a new question.

# Level: the instructor's, not above
- Match the hardest thing the class material shows for this line, and stop there: the same number of steps, the same kinds of numbers and units, the same depth of reasoning. One condition or one step per question unless the class material itself shows more. Do not add a unit conversion, a reversed question, a second concept, a combined case or an unfamiliar scenario.
- With no sample questions in the sources, take the level from the line's own verb: "define", "identify", "state" means recognising or naming it in a simple context; "predict", "determine", "compare" means one application; "calculate" means one calculation with the values given in the units the class uses.
- Each question is the plain, direct exam version of its line. Never a trick: no stem that turns on a hidden technicality, a double negative or a detail the class never stressed.
- A student who learned exactly what the class sources say must be able to get every question right.

# Format: copy the test
- Use the question types named in "How this class tests". A multiple-choice test gets "mc" with exactly four choices. A test with typed answers gets "blank" or "num". A line that is a calculation gets "num" whenever the test has calculations worked by hand.
- Leave the test's types only when they would make a line too easy to measure (a multiple-choice question whose choices give the method away for a skill the student must produce). "tf" only when the class's tests use true/false.
- A stem stands on its own: it gives every value and fact needed. Never refer to anything the student can't see ("on the FunSheet", "as in problem 5", "from the table in your notes", "the figure in the study guide", "shown above"). Values from a sheet the test allows (periodic table, formula sheet) may be assumed only when "How this class tests" says the sheet is allowed; otherwise give them.
- No question that needs a picture.

# Types and their fields
Every question has every field; a field its type doesn't use is "", [], 0 or false.
- "mc": "choices" (exactly four), "answer" (the 0-based index of the right choice).
- "multi": "Select all that apply" in the stem, 4 to 6 "choices", "answers" (the indexes of the right choices, between 1 and all but one of them).
- "match": "pairs", 3 to 6 {"left": term, "right": what it matches}. Every right side is different, about the same length, and repeats no word or root from its own term. A student must use the idea to pair them.
- "tf": "answer" 1 for true, 0 for false.
- "blank": the stem has ____ exactly once; "text" is the answer, one or two words or a short expression; "accept" lists the other forms the instructor would take: a synonym the class uses, a symbol for a name, an equivalent notation ("all real numbers except 3" for an interval). Kea forgives spelling, capitals, plurals, spacing and units itself.
- "num": "value" (the answer, a number), "tolerance" (relative: 0.02 means within 2%; use 0.02 unless the answer is an exact count, then 0), "unit", "calc" (the plain arithmetic that gives the answer from the numbers in the stem: + - * / ^, sqrt, log, ln, exp, e-notation), "accept" (other ways to type the same answer, such as a fraction), and "working": 2 to 5 short lines, one step each with its reason, the way the class wants work shown. Kea computes "calc" and rejects an answer it doesn't match, so compute; never type an answer from memory.
"working" is for "num" only. No question has any explanation, hint or reason for an answer anywhere.

# Nothing but knowing the material may find the answer
- Write the answer first. Then write each wrong choice as a real mistake students make on this line: the look-alike term, the relationship reversed, the neighbouring quantity, a true statement that doesn't answer the question, the right method with one slip. If you can't name the mistake a choice stands for, replace it. No filler, nothing silly or off-topic.
- All choices are the same kind of thing, in the same grammatical form and at the same level of detail, within a few words of the same length. The answer is never the longest, the only one with a reason or qualifier attached, or the most carefully worded.
- No convergence. When choices have two parts (a direction and a result, a claim and a reason), build a full 2 × 2 grid so each part appears twice. Otherwise give four choices that share no opening words. Never let the answer share its opening words with one other choice only, and never let it be the one choice that opens differently from the other three.
- A choice never echoes the stem's key word, the term it goes with, or the name of the rule that decides it, unless every choice does. The stem never names its own choices.
- "always", "only", "never" and "no change" appear in right answers as often as in wrong ones.
- No "all of the above", "none of the above", "both A and B", and no choice that refers to another choice or to a position: Kea shuffles them.

# Text
Plain text only, no LaTeX or Markdown. Unicode: x², √, ≤, ≥, ≠, ±, π, Δ, →, ⇌, °, ∞, ∪, H₂O, Fe³⁺, SO₄²⁻. An exponent or subscript with no single Unicode character is written ^(…) or _(…): e^(rt), 10^(−4), V_(f), K_(eq), log_(b)(x). Use the class's own terms and spellings. Quote or attribute only what the sources show.

# Before you answer, go through the questions once as Kea's checker will
1. One question for every [M…] line, each naming its line.
2. Each stem against "Already used" and against the other stems: no repeat, no mirror.
3. Each multiple-choice question, read as a student who half-knows the chapter: replace any choice they could rule out, or pick, without the material (length, opening words, an echo of the stem, the odd one out).
4. Rework every answer and every "calc" once.

${RULE.replace(', and say so in your summary', '')}

Return one JSON object: {"questions": [ … ]}.`;

// ---------- The shape (structured output) ----------
const text = { type: 'string' };
const int = { type: 'integer' };
const list = (items) => ({ type: 'array', items });
const obj = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const TYPES = ['mc', 'multi', 'match', 'tf', 'blank', 'num'];
const QUESTION = obj({
  line: text,
  type: { type: 'string', enum: TYPES },
  q: text,
  choices: list(text),
  answer: int,
  answers: list(int),
  pairs: list(obj({ left: text, right: text })),
  text,
  accept: list(text),
  value: { type: 'number' },
  tolerance: { type: 'number' },
  unit: text,
  calc: text,
  working: list(text),
});
const SCHEMA = obj({ questions: list(QUESTION) });

// ---------- The revision: only the questions that failed ----------
// One call, never a second. It rides in the same user turn as the first message (so the instructions and the class
// sources are read from the cache) and gets back replacements for exactly the questions listed.
const REVISE_SCHEMA = obj({ questions: list(obj({ n: int, question: QUESTION })) });
const REVISE_RULES = `Kea checked the questions you wrote for this message before saving them and found the problems below, each in one question. Write those questions again, and only those: the others are already saved, so a new stem must not repeat or mirror them.

Return one JSON object: {"questions": [{"n": the question's number as listed, "question": the whole question again, every field}]}, one entry for each question listed and no other. Keep each question on the same [M…] line. Change only what is needed to fix its problems. All the rules of your instructions still apply.`;

// ---------- A top-up: the lines whose question was dropped, asked for once more ----------
const ONLY_RULES = (ids) => `Write only the question${ids.length === 1 ? '' : 's'} for ${ids.map((id) => `[${id}]`).join(', ')} now, and no other: the other lines already have their questions, listed under "Already used". Return {"questions": [ … ]} with one question for each of those lines.`;

// ---------- New versions of questions the student has answered (variants-2026-12-a) ----------
// The owner, 2026-12-24: no blatant repeats. A line the student has studied keeps one unseen question for practice and
// one for tests, written ahead (questions.cjs reserve). They ride in the same user turn as the concept's own message,
// as a spare does, so the system prompt, the question prompt and its id (PROMPT_ID) are untouched and every saved
// question stays usable. One call writes every version a concept needs.
//   - What is new here: the other side of a question is wanted (the question prompt forbids a mirror), and each
//     version says how it differs ("how").
//   - What holds the level: the same line, type, unit and number of steps as the original, checked in code
//     (questionChecks.cjs variantProblems), and a blind test before release (research/ai-reviews/variants-blind-check-*).
const VARIANT_ID = 'variants-2026-12-a';
const VARIANT_QUESTION = obj({ ...QUESTION.properties, how: text });
const VARIANT_SCHEMA = obj({ questions: list(VARIANT_QUESTION) });
const VARIANT_REVISE_SCHEMA = obj({ questions: list(obj({ n: int, question: VARIANT_QUESTION })) });
/** What the original asks and what its right answer is, in one line each. */
const originalLines = (q) => {
  const out = [`Original (${q.type}): ${q.q}`];
  if (q.type === 'mc') out.push(`Its right answer: ${q.choices?.[q.answer] ?? ''}`, `Its wrong choices: ${(q.choices || []).filter((_c, i) => i !== q.answer).join(' | ')}`);
  else if (q.type === 'multi') out.push(`Its right answers: ${(q.answer || []).map((i) => q.choices?.[i]).join(' | ')}`);
  else if (q.type === 'tf') out.push(`Its right answer: ${q.answer ? 'true' : 'false'}`);
  else if (q.type === 'match') out.push(`Its pairs: ${(q.pairs || []).map((p) => `${p[0]} = ${p[1]}`).join(' | ')}`);
  else if (q.type === 'num') out.push(`Its right answer: ${q.answer}${q.unit ? ` ${q.unit}` : ''} (calc: ${q.calc})`);
  else out.push(`Its right answer: ${q.answer}`);
  return out;
};
/**
 * The block that asks for new versions. `wants`: [{ id: 'V1', mid: 'M2', base (the line's first question), stems
 * (the line's other stems) }].
 */
const VARIANT_RULES = (wants) =>
  [
    `The student has already answered questions on this concept. Kea never asks the same question twice while it has another, so it needs new versions: the same thing tested, a different question. Write exactly one new question for each [V…] entry below, and no other.`,
    '',
    'Each new version:',
    '- Tests the same [M…] line as its original, and nothing else.',
    '- Is at the same level, not harder and not easier: the same number of steps, the same kinds of numbers and units, about the same amount to read. No added unit conversion, no second idea, no double negative, no "which is NOT" where the original asked plainly, nothing the original did not need.',
    '- Has the same "type" as its original, and for "num" the same unit.',
    '- Is really a different question from its original and from every stem listed with it, in one of these ways:',
    '  - The other side: ask from the opposite direction, so that a different answer is right. Where the original asked what tells DKA from HHS, ask what tells HHS from DKA. Where it asked what an increase does, ask what a decrease does. For "tf", the false form of a true statement, or the true form of a false one.',
    '  - Another case: a different example, system or scenario for the same point, in different words.',
    '  - New numbers: for a calculation, the same format with different values and a different answer.',
    '  The same right answer under a reworded stem is a repeat, not a new version.',
    '- When two entries share one original, make them different from each other as well: two different ways from the list above where the line allows it.',
    '- Names its entry in "line" ("V1", "V2", …), and says in "how", in a few plain words, how it differs from its original: "the other side: asks what marks HHS", "another case: a sealed flask", "new numbers".',
    '',
    'All the rules of your instructions still apply to each one, with one change: the other side of an earlier question on the same line is wanted here. A case under "Already used" at the top of this message (the lesson\'s own cases and this class\'s real test questions) is still never repeated or mirrored.',
    '',
    ...wants.flatMap((w) => [`[${w.id}] a new version on [${w.mid}]`, ...originalLines(w.base), ...(w.stems.length ? ['Other stems this line already has:', ...w.stems.map((s) => `- ${s}`)] : []), '']),
    'Return one JSON object: {"questions": [ … ]}, one question for each [V…] entry. Every question has every field as usual, and "how".',
  ].join('\n');
const VARIANT_REVISE_NOTE = 'Each question written again keeps its [V…] entry in "line" and its "how".';

// (The person's own Claude plan runs through Claude Code, which has no structured output: the shape is asked for.)
const PLAN_NOTE = '\n\nReply with only the one JSON object, nothing before or after it. Every question has every field: "line", "type", "q", "choices", "answer", "answers", "pairs" ([{"left", "right"}]), "text", "accept", "value", "tolerance", "unit", "calc", "working" (an unused text field is "", an unused list is [], an unused number is 0).';

module.exports = { PROMPT_ID, SYSTEM, SCHEMA, QUESTION, TYPES, REVISE_SCHEMA, REVISE_RULES, ONLY_RULES, PLAN_NOTE, VARIANT_ID, VARIANT_SCHEMA, VARIANT_REVISE_SCHEMA, VARIANT_RULES, VARIANT_REVISE_NOTE };
