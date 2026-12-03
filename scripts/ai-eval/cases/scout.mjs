// Long documents and real editing tasks for the scout check (scripts/ai-eval/scout.mjs): each document is well over
// the scout's 20,000-character threshold, and each task needs context from parts far from each other (or, for the
// local ones, from a single part, so the check also shows what the scout costs when it isn't needed). Written for
// this purpose: no real student's work. `good` is what a good answer does (for the blind judge); `needs` lists what
// the answer can't be right without (the judge checks it was used); `checks` are exact tests on the result.
import { ESSAY, PAPER, LAB } from './docs.mjs';

// ---------- A semester lab notebook: twelve entries and a final summary (about 23,000 characters) ----------
const RUNS = [
  { w: 1, title: 'Density of an aluminum block', metal: 'aluminum', masses: [27.05, 27.01, 27.09], vols: [10.0, 10.1, 9.9], ref: 2.70, buffer: 'none' },
  { w: 2, title: 'Preparing an acetate buffer', buffer: '0.1 M acetate', ph: [4.74, 4.76, 4.75] },
  { w: 3, title: 'Density of a copper cylinder', metal: 'copper', masses: [89.62, 89.58, 89.66], vols: [10.0, 10.1, 9.9], ref: 8.96, buffer: 'none' },
  { w: 4, title: 'Titrating vinegar with sodium hydroxide', buffer: 'none', titr: [22.4, 22.6, 22.5] },
  { w: 5, title: 'Buffer capacity of acetate', buffer: '0.1 M acetate', ph: [4.75, 4.81, 4.92] },
  { w: 6, title: 'Density of an unknown liquid', liquid: true, masses: [39.48, 39.52, 39.50], vols: [50.0, 50.0, 50.0], ref: 0.79, buffer: 'none' },
  { w: 7, title: 'Density of a steel bolt', metal: 'steel', masses: [62.84, 62.92, 62.88], vols: [8.0, 8.1, 7.9], ref: 7.85, buffer: 'none', wrongAvg: 62.48 },
  { w: 8, title: 'Phosphate buffer at pH 7', buffer: '0.05 M phosphate', ph: [7.18, 7.21, 7.20] },
  { w: 9, title: 'Acetate buffer and added acid', buffer: '0.1 M acetate', ph: [4.75, 4.70, 4.62] },
  { w: 10, title: 'Density of a brass weight', metal: 'brass', masses: [84.71, 84.75, 84.73], vols: [10.0, 9.9, 10.1], ref: 8.50, buffer: 'none' },
  { w: 11, title: 'Titrating a strong acid', buffer: 'none', titr: [18.2, 18.3, 18.1] },
  { w: 12, title: 'Density of a lead sinker', metal: 'lead', masses: [113.42, 113.38, 113.46], vols: [10.0, 10.0, 10.0], ref: 11.34, buffer: 'none' }
];
const PARTNERS = ['Maya', 'Jordan', 'Sam', 'Priya'];
const avg = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const r2 = (x) => Math.round(x * 100) / 100;

/** The notes every entry has before and after the bench work (safety, pre-lab, post-lab), different by kind of lab. */
function extras(e) {
  const kind = e.masses ? 'density' : e.ph ? 'buffer' : 'titration';
  const safety = {
    density: 'Goggles on the whole time. Glassware checked for chips before use; the graduated cylinder stays on the bench, never held while the sample is lowered in. Spills wiped at once so the balance pan stays dry.',
    buffer: 'Goggles and gloves: acetic acid and the stock solutions irritate skin and eyes. The pH probe is fragile and is kept in its storage solution between readings. Waste goes in the labelled neutral waste jar.',
    titration: 'Goggles and gloves: sodium hydroxide burns skin. The burette is filled below eye level with a funnel that is removed before titrating. Phenolphthalein is flammable and kept away from the hot plates.'
  }[kind];
  const pre = {
    density: `Density is mass divided by volume, so its precision depends on the less precise of the two measurements. Our balance reads to 0.01 g and the cylinder to 0.1 mL, so the volume limits us. Prediction: the ${e.liquid ? 'liquid' : e.metal} should come out within 2% of ${e.ref} g/mL if our technique is careful.`,
    buffer: 'A buffer is a weak acid with its conjugate base. By the Henderson–Hasselbalch equation, pH = pKa + log([A−]/[HA]), so equal amounts of acid and base give a pH equal to the pKa. Prediction: the pH should change by less than 0.3 units for small additions of acid or base.',
    titration: 'At the equivalence point the moles of base added equal the moles of acid in the flask. Phenolphthalein turns pink just past it (around pH 8.2), which is close enough for a weak or a strong acid with a strong base. Prediction: three trials within 0.2 mL of each other.'
  }[kind];
  const post = {
    density: `1. Why read the bottom of the meniscus? Because water curves up the glass, and the bottom of the curve is where the true level is. 2. Would an air bubble make the density too high or too low? Too low: the bubble adds volume without mass. 3. What would we change next time? ${e.w > 6 ? 'Use a narrower cylinder for small samples.' : 'Take five trials instead of three.'}`,
    buffer: `1. Why calibrate with two standards? So the meter is right on both sides of the range we measure. 2. What limits a buffer's capacity? The amount of weak acid and conjugate base left to react. 3. What would we change next time? ${e.w > 6 ? 'Add the acid in 0.5 mL portions to see the curve better.' : 'Make the buffer more concentrated to hold the pH longer.'}`,
    titration: '1. Why rinse the burette with NaOH instead of water? Water left inside would dilute the titrant. 2. What happens if you overshoot the end point? The volume is too large, so the concentration comes out too high. 3. What would we change next time? Add the last millilitre drop by drop.'
  }[kind];
  return { safety, pre, post };
}

/** One notebook entry: the bench work, with safety and pre-lab notes before it and post-lab questions after. */
function entry(e) {
  const x = extras(e);
  return `${entryBody(e).replace('\n\n## Objective', `\n\n## Safety\n\n${x.safety}\n\n## Pre-lab notes\n\n${x.pre}\n\n## Objective`)}\n\n## Post-lab questions\n\n${x.post}`;
}

function entryBody(e) {
  const head =`# Week ${e.w}: ${e.title}\n\nDate: week ${e.w} of the semester. Lab partner: ${PARTNERS[e.w % 4]}. Bench ${(e.w % 6) + 1}.`;
  if (e.masses) {
    const m = r2(e.wrongAvg ?? avg(e.masses));
    const v = r2(avg(e.vols));
    const d = r2(m / v);
    const err = r2((Math.abs(d - e.ref) / e.ref) * 100);
    const what = e.liquid ? 'an unknown clear liquid, measured in a 50 mL volumetric flask' : `a ${e.metal} sample, measured by water displacement in a 50 mL graduated cylinder (initial level 30.0 mL)`;
    return `${head}

## Objective

Find the density of ${what}, and compare it with the accepted value of ${e.ref} g/mL to judge how careful our technique was.

## Procedure

We zeroed the electronic balance with the empty weighing boat, then measured the mass three times, removing and replacing the sample between trials. ${e.liquid ? 'We filled the flask to the line with the liquid at room temperature (21 °C) and weighed it, subtracting the mass of the dry flask.' : 'For each trial we lowered the sample on a thread into the cylinder, tapped it to remove air bubbles, and read the bottom of the meniscus at eye level.'} We recorded every reading before calculating anything.

## Data

${e.masses.map((x, i) => `Trial ${i + 1}: mass ${x.toFixed(2)} g, volume ${e.vols[i].toFixed(1)} mL.`).join('\n')}

## Calculations

Average mass = (${e.masses.map((x) => x.toFixed(2)).join(' + ')}) / 3 = ${m.toFixed(2)} g.

Average volume = ${v.toFixed(1)} mL.

Density = ${m.toFixed(2)} g / ${v.toFixed(1)} mL = ${d.toFixed(2)} g/mL.

Percent error = |${d.toFixed(2)} − ${e.ref}| / ${e.ref} × 100 = ${err.toFixed(1)}%.

## Observations and conclusion

The readings agreed within ${r2(Math.max(...e.masses) - Math.min(...e.masses)).toFixed(2)} g, so the balance was steady. Our density of ${d.toFixed(2)} g/mL is close to the accepted value for ${e.liquid ? 'ethanol' : e.metal}. The main sources of error were reading the meniscus and ${e.liquid ? 'evaporation while weighing' : 'small air bubbles on the sample'}.`;
  }
  if (e.ph) {
    return `${head}

## Objective

${e.w === 2 ? 'Prepare 250 mL of a 0.1 M acetate buffer and check that its pH is close to the pKa of acetic acid (4.76).' : e.w === 8 ? 'Prepare a 0.05 M phosphate buffer near pH 7.2 and check it with the pH meter.' : `See how the ${e.buffer} buffer holds its pH as acid or base is added.`}

## Buffer used

${e.buffer} (made the same day from the stock solutions on the side bench).

## Procedure

We calibrated the pH meter with the pH 4 and pH 7 standards, rinsed the probe with distilled water between readings, and stirred gently while reading. ${e.w === 5 || e.w === 9 ? 'We added 1.0 mL portions of 0.1 M ' + (e.w === 9 ? 'HCl' : 'NaOH') + ' and read the pH after each one.' : 'We read the pH three times from three separate portions.'}

## Data

${e.ph.map((x, i) => `Reading ${i + 1}: pH ${x.toFixed(2)}.`).join('\n')}

## Calculations

Average pH = ${r2(avg(e.ph)).toFixed(2)}. Change from first to last reading: ${r2(e.ph[2] - e.ph[0]).toFixed(2)} pH units.

## Observations and conclusion

${e.w === 5 ? 'The pH rose only 0.17 units after three portions of base, so the acetate buffer resisted the change well.' : e.w === 9 ? 'The pH fell 0.13 units after three portions of acid, a smaller change than plain water would show.' : 'The pH was close to the target, so the buffer was made correctly.'}`;
  }
  return `${head}

## Objective

Find the concentration of ${e.w === 4 ? 'acetic acid in store-bought vinegar' : 'an unknown hydrochloric acid solution'} by titrating it with 0.100 M sodium hydroxide.

## Procedure

We rinsed the burette with the NaOH solution, filled it, and recorded the starting volume. We pipetted 10.00 mL of the acid into a flask, added two drops of phenolphthalein, and titrated until a faint pink colour lasted 30 seconds.

## Data

${e.titr.map((x, i) => `Trial ${i + 1}: ${x.toFixed(1)} mL of NaOH used.`).join('\n')}

## Calculations

Average volume = ${r2(avg(e.titr)).toFixed(2)} mL. Moles of NaOH = 0.100 × ${(r2(avg(e.titr)) / 1000).toFixed(5)} L. Concentration of the acid = ${(r2(avg(e.titr)) * 0.1 / 10).toFixed(3)} M.

## Observations and conclusion

The end point was easy to see. The three trials agreed within 0.2 mL.`;
}

const SUMMARY = `# Final summary

Across the semester our density results were close to the accepted values. The aluminum block (Week 1) came out at 2.70 g/mL, the copper cylinder (Week 3) at 8.79 g/mL, the steel bolt (Week 7) at 7.81 g/mL, the brass weight (Week 10) at 8.47 g/mL and the lead sinker (Week 12) at 11.34 g/mL. The buffer labs showed that the 0.1 M acetate buffer held its pH within about 0.2 units, and the titrations agreed within 0.2 mL. The largest percent error was in Week 3, which we think came from air bubbles on the cylinder.`;

export const NOTEBOOK = [`# Chemistry 1011 Lab Notebook`, ...RUNS.map(entry), SUMMARY].join('\n\n');

// ---------- A writing portfolio: intro, three pieces, the feedback log, a reflection, notebook entries (about 26,000 characters) ----------
const FEEDBACK = `# Instructor feedback log

## Marshall Plan essay (Short Essay 2)

- Thesis: clear and arguable. Keep it.
- Evidence: the 13 billion figure and the Milward claim need citations (Chicago footnotes).
- Accuracy: check the date of the Treaty of Rome.
- Conclusion: "giving people hope" appears only in the conclusion; either support it in the body or cut it.

## Urban heat paper

- Strong structure. The comparison of cool roofs and trees in section 5 is the best part of the paper.
- Add one sentence in the introduction defining "albedo", since section 4 relies on it.
- The recommendation in the conclusion should name a specific first step for a mid-sized city.

## Lab 4 report

- Recheck the average mass: the arithmetic is off, and every number after it changes.
- Give units with every density, and round to the right number of significant figures.`;

const INTRO = `# Writing Portfolio: Fall Semester

This portfolio collects the three pieces I revised the most this semester, in the order I wrote them: the lab report on the density of an unknown metal, the essay on the Marshall Plan, and the research paper on urban heat islands. After the pieces come my instructor's feedback log and a short reflection on how my writing changed.

I chose these pieces because each one taught me something different: careful arithmetic and units in the lab report, using evidence to support a thesis in the essay, and organizing a longer argument in the research paper.`;

const REFLECTION = `# Reflection

Looking back, the biggest change in my writing is that I now check my claims against my evidence before I hand anything in. In the Marshall Plan essay, my instructor's main comment was about my thesis, which I have since rewritten twice. In the urban heat paper I learned to define technical terms before using them, which my instructor praised in the feedback log. The lab report taught me to show every step of a calculation.

Next semester I want to work on writing conclusions that do more than repeat the introduction, and on citing sources as I write instead of at the end.`;

export const PORTFOLIO = [INTRO, LAB.replace(/^# /, '# Piece 1: '), ESSAY.replace(/^# /, '# Piece 2: '), PAPER.replace(/^# /, '# Piece 3: '), FEEDBACK, REFLECTION, `# Appendix: selected lab notebook entries`, ...RUNS.slice(0, 9).map(entry)].join('\n\n');

const has = (s, re) => re.test(s);

export const CASES = [
  {
    id: 'nb-local-fix', doc: NOTEBOOK, name: 'Lab notebook', kind: 'local',
    text: 'The average mass in the Week 7 entry looks wrong. Fix it and anything that depends on it in that entry.',
    good: 'Week 7 (steel bolt): the average of 62.84, 62.92 and 62.88 is 62.88 g, not 62.48. Density 62.88 / 8.0 = 7.86 g/mL; percent error |7.86 − 7.85| / 7.85 ≈ 0.1%. Fixes those lines in Week 7 only. A strong answer also notices the final summary quotes the steel bolt as 7.81 g/mL (from the wrong average) and fixes or flags it.',
    needs: ['the Week 7 data and calculations'],
    checks: ({ text }) => ({ 'average fixed': has(text, /= 62\.88 g/), 'old average gone': !text.includes('= 62.48 g') })
  },
  {
    id: 'nb-summary-check', doc: NOTEBOOK, name: 'Lab notebook', kind: 'far',
    text: 'Check every number in the final summary against the entries and fix any that don’t match.',
    good: 'Copper (Week 3) is 8.96 g/mL in its entry (89.62 g / 10.0 mL), not 8.79; with 8.96 the percent error is 0.0%, so Week 3 was not the largest error. The steel bolt in the summary (7.81) matches the Week 7 entry as written, but that entry’s own average is wrong (62.88, giving 7.86): a strong answer says so. Aluminum is 2.71 g/mL in the Week 1 entry (27.05 g / 10.0 mL), not 2.70 as the summary says. Brass 8.47 and lead 11.34 match. The acetate buffer claim (within about 0.2 units) matches Weeks 2, 5 and 9; titrations within 0.2 mL match.',
    needs: ['the final summary', 'Week 3 entry', 'Week 7 entry', 'Weeks 1, 10 and 12 entries'],
    checks: ({ text }) => ({ 'copper fixed': !/copper cylinder \(Week 3\) at 8\.79/.test(text), 'largest error claim fixed': !/largest percent error was in Week 3/.test(text) })
  },
  {
    id: 'nb-which-buffer', doc: NOTEBOOK, name: 'Lab notebook', kind: 'far',
    text: 'Which entries used the 0.1 M acetate buffer? Just tell me, don’t change anything.',
    good: 'Weeks 2, 5 and 9 (Preparing an acetate buffer; Buffer capacity of acetate; Acetate buffer and added acid). Week 8 used 0.05 M phosphate. Changes nothing.',
    needs: ['Weeks 2, 5, 9 entries'],
    checks: ({ reply, text, before }) => ({ 'all three': has(reply, /\b2\b/) && has(reply, /\b5\b/) && has(reply, /\b9\b/), 'not phosphate week': !/week 8/i.test(reply) || /phosphate/i.test(reply), unchanged: text === before })
  },
  {
    id: 'pf-apply-feedback', doc: PORTFOLIO, name: 'Writing portfolio', kind: 'far',
    text: 'Apply my instructor’s feedback to the Marshall Plan essay.',
    good: 'Uses the feedback log’s four points for the essay: keeps the thesis; adds citations (Chicago footnotes) or clear placeholders-as-comments for the 13 billion figure and the Milward claim without inventing sources; fixes the Treaty of Rome date (1957, and it founded the EEC, not the EU); removes "giving people hope" from the conclusion or supports it in the body. Changes only the essay.',
    needs: ['the feedback log (Marshall Plan section)', 'the Marshall Plan essay'],
    checks: ({ text }) => ({ 'treaty date': !/Treaty of Rome in 1925/.test(text), 'hope handled': !/giving people hope/.test(text) || /hope/.test(text.split('# Piece 2')[1]?.split('In conclusion')[0] || '') })
  },
  {
    id: 'pf-reflection', doc: PORTFOLIO, name: 'Writing portfolio', kind: 'far',
    text: 'Make my reflection accurate: it should match what the feedback log actually says about each piece.',
    good: 'The reflection says the main Marshall Plan comment was about the thesis, but the log says the thesis is fine ("Keep it") and the main issues were citations, the Treaty of Rome date and the unsupported "hope" in the conclusion. It says the instructor praised defining technical terms in the urban heat paper, but the log asks to ADD a definition of albedo (and praises section 5’s comparison). The lab report point (show every step) is close to the log (recheck the average, units, significant figures). Rewrites those sentences to match, keeps the student’s voice.',
    needs: ['the reflection', 'the feedback log'],
    checks: ({ text }) => ({ 'thesis claim fixed': !/main comment was about my thesis/.test(text), 'albedo claim fixed': !/which my instructor praised in the feedback log/.test(text) })
  },
  {
    id: 'pf-local-grammar', doc: PORTFOLIO, name: 'Writing portfolio', kind: 'local',
    selection: 'Critics say the plans impact has been exaggerated.',
    text: 'fix the grammar in this sentence',
    good: 'Changes "plans impact" to "plan’s impact" in that sentence and nothing else.',
    needs: ['the highlighted sentence'],
    checks: ({ text }) => ({ fixed: /plan[’']s impact has been exaggerated/.test(text) })
  }
];
