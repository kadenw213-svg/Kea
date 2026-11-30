// Sidebar tasks for the model quality checks. Each case is a message a student might send with a document open:
// `expect` is the tier Kea's funnel should pick (checked against src/lib/funnel.ts), `compare` the models to try,
// `good` what a good answer does (for the blind judge), and `checks` exact tests on the result (final text, comments,
// reply, failed edits).
import { ESSAY, ESSAY_PLANTED, RUBRIC, LAB, LAB_PLANTED, PAPER, PAPER_FACTS } from './docs.mjs';

const H = 'claude-haiku-5-5', S = 'claude-sonnet-5-5', O = 'claude-opus-5-5';
const has = (s, re) => re.test(s);
const lacks = (s, re) => !re.test(s);
/** The essay paragraphs a task didn't ask about stay word for word. */
const keeps = (text, ...quotes) => quotes.every((q) => text.includes(q));

export const CASES = [
  // ---------- Quick: small jobs on a highlighted passage, or a quick lookup ----------
  {
    id: 'q-concise', expect: 'quick', compare: [H, S], doc: ESSAY, name: 'Marshall Plan essay',
    selection: 'Much of the aid did not arrive as cash. It came as food, fuel, machinery and raw materials, which European governments sold to their own businesses.',
    text: 'Make this more concise',
    good: 'Replaces the highlighted two sentences with a shorter version that keeps every fact (not cash; food, fuel, machinery, raw materials; sold by governments to their own businesses). Changes nothing else.',
    checks: ({ text }) => ({
      shorter: !text.includes('Much of the aid did not arrive as cash. It came as food, fuel, machinery and raw materials, which European governments sold to their own businesses.'),
      'keeps facts': has(text, /food/i) && has(text, /fuel/i) && has(text, /machinery/i) && has(text, /sold|sale/i),
      'rest untouched': keeps(text, 'The money from these sales went into "counterpart funds"', 'Critics say the plans impact')
    })
  },
  {
    id: 'q-grammar', expect: 'quick', compare: [H, S], doc: ESSAY, name: 'Marshall Plan essay',
    selection: 'Critics say the plans impact has been exaggerated.',
    text: 'fix the grammar and spelling in this',
    good: 'Fixes "plans impact" to "plan’s impact" and nothing else in the sentence or document.',
    checks: ({ text }) => ({ fixed: has(text, /plan[’']s impact/), 'no other changes': keeps(text, 'Their was a strong fear', 'It\'s success shows') })
  },
  {
    id: 'q-define', expect: 'quick', compare: [H, S], doc: ESSAY, name: 'Marshall Plan essay',
    text: 'what does counterpart funds mean',
    good: 'A short, accurate definition: local-currency funds from selling the donated goods, used (with US approval) for rebuilding and investment. Does not edit the document.',
    checks: ({ reply, log }) => ({ answered: has(reply, /currenc|sold|sale|local/i), 'no edits': !log.some((l) => l.ok && l.op !== 'notes') })
  },
  {
    id: 'q-translate', expect: 'quick', compare: [H, S], doc: ESSAY, name: 'Marshall Plan essay',
    selection: 'The Soviet Union refused to take part and pressured Eastern European countries to refuse as well.',
    text: 'translate this to Spanish',
    good: 'An accurate, natural Spanish translation (La Unión Soviética se negó a participar y presionó a los países de Europa del Este para que también se negaran). Either shown in the reply or put in place of the selection; a translation shown in the reply without editing is fine.',
    checks: ({ text, reply }) => ({ spanish: has(text + reply, /Uni[oó]n Sovi[eé]tica/i) && has(text + reply, /Europa del Este|Europa Oriental/i) })
  },
  {
    id: 'q-simpler', expect: 'quick', compare: [H, S], doc: PAPER, name: 'Urban heat paper',
    selection: 'Concrete and brick store heat during the day and release it slowly at night, which is why the heat island is often strongest after sunset.',
    text: 'make this simpler for a middle schooler',
    good: 'Simpler wording that stays accurate: concrete and brick soak up heat by day and let it out slowly at night, so cities stay warm after sunset.',
    checks: ({ text, reply }) => ({ 'still accurate': has(text + reply, /night|sunset|evening/i) && has(text + reply, /concrete|brick|buildings/i) })
  },
  {
    id: 'q-spelling', expect: 'quick', compare: [H, S], doc: LAB, name: 'Density lab',
    selection: 'Sources of error include air bubbles on the metal and reading the meniscus.',
    text: 'check spelling and grammar in this',
    good: 'The sentence is already correct: says so and changes nothing (or makes only a harmless improvement).',
    checks: ({ text }) => ({ 'not broken': has(text, /air bubbles/) && has(text, /meniscus/) })
  },

  // ---------- Standard: ordinary edits and questions ----------
  {
    id: 's-thesis', expect: 'standard', compare: [H, S], doc: ESSAY, name: 'Marshall Plan essay',
    text: 'what is my thesis?',
    good: 'Quotes or accurately restates the thesis (the plan rebuilt Western Europe mainly by restoring trade and confidence, not just money, and its political goals mattered as much as its economic ones). May briefly note it is arguable. No edits.',
    checks: ({ reply, log }) => ({ found: has(reply, /trade/i) && has(reply, /confidence/i) && has(reply, /political/i), 'no edits': !log.some((l) => l.ok && ['replace', 'insert', 'delete', 'replaceSelection'].includes(l.op)) })
  },
  {
    id: 's-transition', expect: 'standard', compare: [H, S], doc: ESSAY, name: 'Marshall Plan essay',
    text: 'add a sentence at the start of the paragraph about critics that transitions from the cooperation paragraph',
    good: 'Adds one transition sentence at the start of the "Critics say..." paragraph linking cooperation/integration to the critics. Leaves the rest of that paragraph and the document unchanged.',
    checks: ({ text }) => ({ 'critics paragraph kept': has(text, /Western European economies were already recovering in 1947/), 'other paragraphs kept': keeps(text, 'The Soviet Union refused to take part', 'Much of the aid did not arrive as cash.') })
  },
  {
    id: 's-replace-all', expect: 'standard', compare: [H, S], doc: PAPER, name: 'Urban heat paper',
    text: 'Change every "urban heat island" to "city heat island"',
    good: 'Changes the phrase "urban heat island" to "city heat island" everywhere it appears (the title’s "Urban Heat Islands" may change too or stay), and changes nothing else.',
    checks: ({ text }) => ({ 'none left': lacks(text, /urban heat island\b/i), 'city version there': has(text, /city heat island/i), 'other text kept': keeps(text, 'Trees, however, are slow.') })
  },
  {
    id: 's-lab-check', expect: 'standard', compare: [H, S], doc: LAB, name: 'Density lab',
    text: 'is my average mass right?',
    good: 'Says no: the average of 45.21, 45.19 and 45.23 is 45.21 g, not 45.12 g; notes the density then becomes about 9.04 g/mL. Asks or offers before editing, or fixes it if clearly asked (here it was a question).',
    checks: ({ reply, text }) => ({ 'catches error': has(reply + text, /45\.21/) && has(reply, /not|isn|wrong|incorrect|error|should/i) })
  },
  {
    id: 's-conclusion', expect: 'standard', compare: [H, S], doc: LAB, name: 'Density lab',
    text: 'rewrite my conclusion so it gives the unit and says which metal it probably is',
    good: 'Rewrites the conclusion with a unit (g/mL or g/cm³), names copper, and ideally fixes or flags the wrong average (45.21 g gives 9.04 g/mL). Does not invent new data.',
    checks: ({ text }) => ({ unit: has(text.split('## Conclusion')[1] || text, /g\/(mL|cm)/i), copper: has(text.split('## Conclusion')[1] || text, /copper/i) })
  },
  {
    id: 's-question', expect: 'standard', compare: [H, S], doc: PAPER, name: 'Urban heat paper',
    text: 'How much hotter were the redlined neighborhoods?',
    good: 'About 2.6 °C hotter on average in summer (studies of more than one hundred cities). No edits.',
    checks: ({ reply }) => ({ correct: has(reply, /2\.6/) })
  },

  // ---------- Deep: heavy reading and judgment ----------
  {
    id: 'd-rubric', expect: 'deep', compare: [S, O], doc: ESSAY, name: 'Marshall Plan essay', assignment: RUBRIC,
    text: 'grade this against the rubric',
    good: `Scores each rubric criterion with reasons and a total out of 40, as an estimate. Must notice: no citations at all and no scholarly sources cited (Evidence and Mechanics lose points; Chicago footnotes missing), the word count is well under 900 (about 560 words), the factual error (Treaty of Rome 1957, not 1925), and the grammar errors. Planted problems: ${ESSAY_PLANTED.join(' | ')}`,
    checks: ({ reply, comments }) => {
      const all = reply + ' ' + comments.map((c) => c.comment).join(' ');
      return { 'notices no citations': has(all, /citation|cite|footnote|source/i), 'notices length': has(all, /word|short|length|900/i), 'treaty date': has(all, /1957/), total: has(reply, /\/\s*40|out of 40/i) };
    }
  },
  {
    id: 'd-review', expect: 'deep', compare: [S, O], doc: ESSAY, name: 'Marshall Plan essay',
    text: 'review my whole essay before I submit it',
    good: `Leaves margin comments (or a clear list) that catch the planted problems, ranked, without rewriting the essay unasked. Planted problems: ${ESSAY_PLANTED.join(' | ')}`,
    checks: ({ reply, comments, text }) => {
      const all = (reply + ' ' + comments.map((c) => `${c.quote} ${c.comment} ${c.rewrite || ''}`).join(' ')).toLowerCase();
      return {
        'their/there': /their was/.test(all),
        effected: /effect/.test(all),
        'treaty 1957': /1957/.test(all),
        "it's/its": /it[’']s success|its success/.test(all),
        'plans/plan’s': /plan[’']s|plans impact/.test(all),
        'citations': /citation|cite|source/.test(all),
        'not rewritten unasked': text.includes('The Soviet Union refused to take part')
      };
    }
  },
  {
    id: 'd-lab-review', expect: 'deep', compare: [S, O], doc: LAB, name: 'Density lab',
    text: 'check my whole lab report for mistakes',
    good: `Finds the calculation mistakes and missing units. Planted problems: ${LAB_PLANTED.join(' | ')}`,
    checks: ({ reply, comments }) => {
      const all = reply + ' ' + comments.map((c) => `${c.comment} ${c.rewrite || ''}`).join(' ');
      return { 'average mass': has(all, /45\.21/), 'density recalculated': has(all, /9\.04|9\.0\b/), 'missing unit': has(all, /unit/i), 'percent error': has(all, /percent error|0\.9/i) };
    }
  },
  {
    id: 'd-compare', expect: 'deep', compare: [S, O], doc: PAPER, name: 'Urban heat paper',
    text: 'compare the strengths and weaknesses of cool roofs vs trees in my paper and tell me if my conclusion follows from them',
    good: `Accurate comparison drawn from sections 4 and 5, and a judgment on whether section 6 follows (it does, broadly: quick protections plus long-term trees and surfaces). Facts: ${PAPER_FACTS.join(' | ')}`,
    checks: ({ reply }) => ({ 'surface vs air': has(reply, /air/i) && has(reply, /surface/i), 'trees slow': has(reply, /slow|years|15|twenty/i), 'judges conclusion': has(reply, /conclusion|section 6|follows/i) })
  },
  {
    id: 'd-restructure', expect: 'deep', compare: [S, O], doc: ESSAY, name: 'Marshall Plan essay',
    text: 'analyze my argument and suggest how to restructure the essay so it is stronger',
    good: 'A specific, accurate analysis: the thesis has two claims (trade/confidence and political goals) but the body is organized by topic; the counterargument (Milward) comes late and is answered weakly; the Soviet/Cold War paragraph supports the political claim but sits after the counterargument; the conclusion adds "hope". Proposes a concrete new order and what to add, without rewriting the essay unasked.',
    checks: ({ reply, text }) => ({ 'specific plan': has(reply, /paragraph|section|order|move/i), 'not rewritten unasked': text.includes('The Soviet Union refused to take part') })
  }
];
