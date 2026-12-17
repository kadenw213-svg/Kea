// Phase E, part 2 (Kea 0.173): the bar, and the calm look.
// A real class's must-know ideas go Not started → Learning → Mastered (Kea 0.179: no Almost; Mastered is earned in a
// quiz, never in practice) from the saved answers (electron/scholar/conceptStates.cjs); red is only for a miss on a
// real test; the bar counts only must-know ideas.
// Also here: the save log's "Teach me this" note, the session id on a save, the words under the bar, the contrast of
// the colours this part sets, and the calm-miss rules in the styles. No AI is called.
// Run: node --test test/scholar/phaseE2.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createLog, historyFrom } from '../../src/lib/studyQueue.ts';
import { addCounts, countStates, countsLabel, countsWords, readyPct } from '../../src/lib/conceptBar.ts';

const require = createRequire(import.meta.url);
const electron = require('../worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-phasee2-test-'));
electron._paths.userData = dir;
electron._paths.appData = dir;
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
// (Source files are read with CRLF normalized: a release checkout has CRLF.)
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');

const C = require('../../electron/scholar/conceptStates.cjs');
const lib = require('../../electron/scholar/library.cjs');
const study = require('../../electron/scholar/study.cjs');

// ---------- A small class: one chapter, three must-know ideas and one that is background ----------
const CODE = 'CHE1011';
const CH = 'Chapter 7';
// (k → where it belongs. `a1` and `a2` are two must-know lines of idea A; `as` is a spare on line a1.)
const WHERE = {
  a1: { concept: 'A', line: 'm1' },
  a2: { concept: 'A', line: 'm2' },
  as: { concept: 'A', line: 'm1', spare: true },
  b1: { concept: 'B', line: 'm3' },
  c1: { concept: 'C', line: 'm4' },
};
const where = (k) => WHERE[k] || null;
const DAY = 864e5;
const T0 = Date.parse('2026-12-01T10:00:00Z');
const at = (days, mins = 0) => new Date(T0 + days * DAY + mins * 60000).toISOString();
/** One save: a session, a time, its items. */
const save = (sid, when, ...items) => ({ at: when, sid, items });
const stateOf = (attempts, key, opts = {}) => C.linesFrom(C.eventsFrom(attempts), where, { now: T0 + 30 * DAY, ...opts }).lines.get(key)?.state || 'n';
/** n answers to other questions (not concept questions), right. */
const others = (n) => Array.from({ length: n }, (_x, i) => [`other-${i}`, true]);

// ---------- The bar's counts for a class ----------
const MAP = {
  chapter: CH,
  label: 'Chapter 7: Equilibrium',
  concepts: [
    { id: 'A', name: 'Le Chatelier’s principle', mustKnow: true },
    { id: 'B', name: 'The equilibrium constant', mustKnow: true },
    { id: 'C', name: 'Dynamic equilibrium', mustKnow: true },
    { id: 'D', name: 'Reaction quotient', mustKnow: true },
    { id: 'H', name: 'The history of the Haber process', mustKnow: false },
  ],
  mustKnow: ['A', 'B', 'C', 'D'],
  lines: [
    { id: 'm1', text: 'Predict the shift when a reactant is added', from: 'study guide' },
    { id: 'm4', text: 'At equilibrium, which statement about the forward and reverse rates is true?', from: 'test question' },
    { id: 'm9', text: 'Compare Q with K to predict the direction', from: 'test question' },
  ],
  covers: { A: ['m1', 'm2'], B: ['m3'], C: ['m4'], D: ['m9'] },
};
const item = (k, conceptId, line, extra = {}) => ({ k, id: k, conceptId, line, chapter: CH, section: MAP.concepts.find((c) => c.id === conceptId).name, type: 'mc', q: 'q', ...extra });
const ITEMS = [item('a1', 'A', 'm1'), item('a2', 'A', 'm2'), item('as', 'A', 'm1', { spare: true }), item('b1', 'B', 'm3'), item('c1', 'C', 'm4'), item('h1', 'H', 'h1')];
function fixture({ attempts = {}, tests = [], items = ITEMS, map = MAP } = {}) {
  const d = C._test.deps;
  d.questions = () => ({ forClass: () => items });
  d.maps = () => ({ list: () => [{ chapter: map.chapter }], get: () => map });
  d.testQuestions = () => tests;
  d.attempts = () => attempts;
  return (opts = {}) => C.forClass(CODE, { ws: dir, now: T0 + 30 * DAY, ...opts });
}

// ---------- What is saved ----------
test('a save keeps its session and the Teach me this note; neither counts in a question’s history', () => {
  study.saveAttempt('stream-test', { score: 1, total: 1, n: 1, sid: 's-abc123', items: [['q1', true], ['q1', null, 't'], ['q2', false, 'r'], ['q3', true, 'zz']] });
  const saved = study.attempts()['stream-test'].at(-1);
  assert.equal(saved.sid, 's-abc123');
  assert.deepEqual(saved.items, [['q1', true], ['q1', null, 't'], ['q2', false, 'r'], ['q3', true]]);
  const h = study.history();
  assert.equal(h.q1.seen, 1);
  assert.equal(h.q2, undefined);
  assert.equal(study.marks().q1, 'm');
  // (A session id that is not a plain token is dropped, never saved as it came.)
  study.saveAttempt('stream-test', { score: 0, total: 0, n: 0, sid: '<script>', items: [] });
  assert.equal(study.attempts()['stream-test'].at(-1).sid, undefined);
  // The phone's history reads the same file.
  assert.equal(historyFrom(study.attempts()).q1.seen, 1);
});

test('the save log: the note goes after the card’s own answer, and waits behind an answer still being marked', () => {
  const log = createLog();
  log.add('q1', true, false);
  log.note('q1');
  const i = log.add('q2', null, false, true);
  log.note('q2');
  assert.deepEqual(log.take(), [['q1', true], ['q1', null, 't']]);
  log.mark(i, false);
  assert.deepEqual(log.take(), [['q2', false], ['q2', null, 't']]);
});

// ---------- The words ----------
test('the bar’s words: plain labels with counts, the same on the computer and in the main process', () => {
  const c = { m: 12, l: 8, x: 0, n: 8 };
  assert.equal(countsWords(c), '12 mastered · 8 learning · 8 not started');
  assert.equal(countsWords(c), C.countsText(c));
  assert.equal(countsWords({ ...c, x: 2 }), '12 mastered · 8 learning · 2 missed · 8 not started');
  assert.equal(countsWords({ ...c, x: 2 }), C.countsText({ ...c, x: 2 }));
  assert.equal(countsWords({ m: 0, l: 0, x: 0, n: 4 }), '0 mastered · 0 learning · 4 not started');
  assert.equal(countsWords({ m: 0, l: 0, x: 0, n: 0 }), 'No ideas listed yet');
  assert.equal(countsLabel(c, 'Ch 7'), 'Ch 7: 12 of 28 ideas mastered. 8 learning, 8 not started.');
  assert.equal(readyPct(c), 43);
  assert.deepEqual(addCounts([c, null, { m: 1, l: 0, x: 1, n: 0 }]), { m: 13, l: 8, x: 1, n: 8 });
  // (A state an older Kea or another computer still sends, "a" for Almost, is counted as Learning; junk as Not started.)
  assert.deepEqual(countStates(['m', 'a', 'l', 'x', 'n', undefined, 'zz']), { m: 1, l: 2, x: 1, n: 3 });
  // No Almost anywhere: the names, the bar's parts, the swatches.
  assert.deepEqual(C.ORDER, ['m', 'l', 'x', 'n']);
  assert.ok(!('a' in C.NAMES));
  for (const f of ['src/lib/conceptBar.ts', 'src/components/scholar/ConceptBar.tsx', 'src/styles/conceptBar.css', 'src/components/scholar/StudyHub.tsx', 'src/components/scholar/StudyStream.tsx', 'src/components/scholar/MadeClass.tsx']) {
    // (Comments may say that it is gone.)
    const src = read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    assert.ok(!/almost/i.test(src), f);
  }
  assert.ok(!/--cb-a\b|\.cbar-seg\.a\b/.test(read('src/styles/conceptBar.css')));
});

// ---------- Contrast (WCAG 2.1) of the colours this part sets, in every theme ----------
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
const lum = (h) => {
  const [r, g, b] = hex(h);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test('contrast: text on the panels is 4.5:1 or more, the bar’s parts 3:1 or more, in every theme', () => {
  const themes = JSON.parse(read('electron/themes.json'));
  const report = [];
  for (const [name, t] of Object.entries(themes)) {
    const c = t.c;
    const panels = [c.surface, c['surface-2']];
    for (const panel of panels) {
      // The bar's words, the helper lines raised from --text-3, and the calm "miss" colour where it is text.
      for (const [what, colour] of [['--text', c.text], ['--text-2 (helper text, the bar’s words)', c['text-2']], ['--info (a miss, as text)', c.info]]) {
        const r = ratio(colour, panel);
        report.push(`${name} ${what} on ${panel}: ${r.toFixed(2)}`);
        assert.ok(r >= 4.5, `${name}: ${what} on ${panel} is ${r.toFixed(2)}:1`);
      }
    }
    // The bar's parts against the panel and against the track (the "not started" part).
    const track = c['surface-3'];
    for (const [what, colour] of [['mastered', c.good], ['almost', c.warn], ['learning', c.info], ['missed on a test', c.danger]]) {
      for (const [bg, against] of [['the panel', c.surface], ['the track', track]]) {
        const r = ratio(colour, against);
        report.push(`${name} bar ${what} against ${bg}: ${r.toFixed(2)}`);
        assert.ok(r >= 3, `${name}: the bar’s ${what} against ${bg} is ${r.toFixed(2)}:1`);
      }
    }
  }
  // (Why the helper text was raised: the lightest grey is under 4.5:1 on a panel in at least one theme.)
  assert.ok(Object.values(themes).some((t) => ratio(t.c['text-3'], t.c['surface-2']) < 4.5));
  if (process.env.KEA_PE2_REPORT) fs.writeFileSync(process.env.KEA_PE2_REPORT, report.join('\n'));
});

// ---------- The look and the wiring, in the sources ----------
test('misses in practice are calm: no red inside the Study stream; the bar keeps its own red for a real-test miss', () => {
  const css = read('src/styles/studyStream.css');
  const calm = css.slice(css.indexOf('Calm practice'));
  assert.match(calm, /\.st-stream,\n\.st-q\.ms-q \{\n  --st-miss: var\(--info, var\(--accent\)\);\n  --danger: var\(--st-miss\);\n\}/);
  assert.ok(!css.includes('Your pick ✗'), 'no cross beside the pick');
  // The explanation after a miss: the body size, about 70 characters a line.
  assert.match(calm, /font-size: 15px;\n  line-height: 1\.6;\n  max-width: 70ch;/);
  // Helper text raised to the stronger grey, and the loose lines on panels.
  assert.match(calm, /\.st-stream :is\(\.muted[^)]*\)[\s\S]*?color: var\(--text-2\);/);
  assert.match(calm, /\.st-stream > \.st-progress,\n\.st-stream > \.sch-empty,\n\.hub > \.hub-head,[\s\S]*?background: var\(--glass-sheen, none\), var\(--card\);/);
  const bar = read('src/styles/conceptBar.css');
  assert.match(bar, /:root \{\n  --test-miss: var\(--danger\);\n\}/);
  assert.match(bar, /--cb-x: var\(--test-miss\);/);
  assert.ok(!/--cb-x: var\(--danger\)/.test(bar), 'the bar’s red does not follow the calmed --danger');
  // Solid colours, no patterns (the owner, 2026-12-17); never colour alone: the key under the main bars names each.
  for (const part of ['l', 'x']) assert.match(bar, new RegExp(`\\.cbar-seg\\.${part},\\n\\.cbar-swatch\\.${part} \\{\\n  background: var\\(--cb-${part}\\);`));
  assert.ok(!/gradient/.test(bar), 'no patterns in the bar');
  assert.match(read('src/components/scholar/ConceptBar.tsx'), /className="cbar-key"/);
});

test('the bar is above the question, on the chapter page and on the class page; each answer of a real class is saved with its session', () => {
  const stream = read('src/components/scholar/StudyStream.tsx');
  assert.match(stream, /<div className="st-bar" data-testid="st-bar">[\s\S]*?<ConceptBar counts=\{barCounts\} label=\{barLabel\} words \/>/);
  assert.match(stream, /sid: sid\.current/);
  assert.match(stream, /if \(concept\.current \|\| log\.current\.waiting\(\) >= 10\) flush\(false\);/);
  assert.match(stream, /if \(c\.served\.item\.conceptId && taughtOn\.current\.has\(c\.served\.at\)\) log\.current\.note\(c\.served\.item\.k\);/);
  // (Practice: "p-…". Only a quiz's answers, "quiz-…", can make an idea Mastered; nothing is asked once more later.)
  assert.match(stream, /const sid = useRef\(`p-\$\{Date\.now\(\)\.toString\(36\)\}`\);/);
  assert.ok(!/recheck/.test(stream));
  assert.match(read('src/components/scholar/PracticeTest.tsx'), /sid: `quiz-\$\{began\.toString\(36\)\}`, final: true/);
  assert.match(read('mobile/src/data/study.ts'), /sid: `p-phone-\$\{at\.slice\(0, 10\)\}`/);
  assert.ok(!/mastered this round/.test(stream), '"mastered" is the bar’s word, not the round counter’s');
  assert.ok(!/counts as missed/.test(stream) && !/counts as missed/.test(read('src/components/scholar/Study.tsx')));
  const hub = read('src/components/scholar/StudyHub.tsx');
  assert.match(hub, /<ConceptBar className="hub-ch-bar" label=\{label\} counts=\{ideas\.counts\} \/>/);
  // The declutter of 2026-12-15 (Kea Suite memory/no-reclutter.md): the bar says it. No count line under a bar, no
  // legend, no sentence repeating it; an idea's row is its name (the button that opens its lesson) and a swatch.
  const cls = read('src/components/scholar/ScholarScreen.tsx');
  const bar = read('src/components/scholar/ConceptBar.tsx');
  const made = read('src/components/scholar/MadeClass.tsx');
  assert.match(bar, /export function ConceptBar\(\{ counts, label, size = 'md', words = false,/);
  assert.match(bar, /export function IdeasBar\(\{ courseId, chapters, label, size = 'md', words = false,/);
  assert.match(bar, /role="img" aria-label=\{countsLabel\(counts, label\)\} title=/, 'the counts stay on hover and for screen readers');
  for (const [name, src] of [['StudyStream', stream], ['StudyHub', hub], ['MadeClass', made], ['ScholarScreen', cls], ['ConceptBar', bar]]) {
    assert.ok(!/<(ConceptLegend|MasteryLegend)|countsWords\(ideas|words=\{true\}/.test(src), `${name}: no legend and no count line`);
  }
  // (The key under the main bars, 2026-12-17: each colour's name and count, so the bar is understood at a glance.)
  assert.match(stream, /<ConceptBar counts=\{barCounts\} label=\{barLabel\} words \/>/);
  assert.ok(!/right this round<|st-bar-head/.test(stream.split('st-progress')[0]), 'above the question: one row, the bar and "0 of 7"');
  assert.ok(!/must-know ideas on \{chapterRange/.test(hub), 'a test card: the percent and the bar');
  assert.ok(!/then Start'|hub-wk-now|hub-wk-cont|hub-also|continues this week|No new chapters this week/.test(hub));
  assert.ok(!/best learned|\$\{t\.passMark\}% passes\. If you/.test(made));
  assert.match(hub, /<button className=\{`hub-concept-name hub-concept-open [^>]*onClick=\{\(\) => side\.tutor!\(\{ code, chapter, courseId, conceptId: c\.id, name: c\.name \}\)\}/);
  assert.match(hub, /<StateSwatch className="hub-concept-state"/);
  assert.match(made, /<button className="md-cname md-cname-open" onClick=\{\(\) => setLesson\(\{ id: c\.id, name: c\.name \}\)\}/);
  assert.ok(!/<GraduationCap size=\{13\} \/> Teach me this/.test(hub), 'no button per idea row');
  assert.ok(!/Other ways to study|Kea lists this chapter’s must-know ideas when you start'|Bookmark any question to keep it here|most in \$\{/.test(hub));
  assert.match(hub, /\{bookmarked > 0 && \(/, 'no Bookmarked row while it is empty');
  assert.ok(!/\{main\.why\}<\/p>|md-test-link|No teaching yet, and no answers shown/.test(made));
  assert.match(hub, /<ConceptBar className="ready-cbar" counts=\{ideas\} label=\{test\.title\} words \/>/);

  assert.match(cls, /<IdeasBar courseId=\{c\.id\} label=\{c\.code\} className="cls-go-bar" words \/>/);
  assert.match(cls, /<IdeasBar courseId=\{c\.id\} chapters=\{\[r\.chapter\]\}/);
  assert.match(read('electron/scholar/index.cjs'), /handleApp\(ipcMain, 'scholar:conceptStates'/);
  assert.match(read('electron/preload.cjs'), /conceptStates: \(req\) => ipcRenderer\.invoke\('scholar:conceptStates', req\)/);
});

// ---------- The ladder (Kea 0.179; the owner, 2026-12-15) ----------
test('practice is Learning and never Mastered, however often it is right and on however many days', () => {
  assert.equal(stateOf({}, 'A|m1'), 'n');
  assert.equal(stateOf({ x: [save('p-1', at(0), ['a1', false])] }, 'A|m1'), 'l');
  assert.equal(stateOf({ x: [save('p-1', at(0), ['a1', true])] }, 'A|m1'), 'l', 'right the first time in practice is not "known cold"');
  const days = [save('p-1', at(0), ['a1', true]), save('p-2', at(1), ['a1', true]), save('p-3', at(2), ['a1', true], ...others(9), ['a1', true]), save('p-4', at(9), ['a1', true])];
  assert.equal(stateOf({ x: days }, 'A|m1'), 'l');
  // (Audit M1: closing and reopening the screen a minute apart used to be "a later session" and made it Mastered.)
  const reopened = [save('p-a', at(0), ['a1', false]), save('p-b', at(0, 1), ['a1', true]), save('p-c', at(0, 2), ['a1', true])];
  assert.equal(stateOf({ x: reopened }, 'A|m1'), 'l');
  // The phone's answers are practice too.
  assert.equal(stateOf({ x: [save('p-phone-2026-12-01', at(0), ['a1', true]), save('p-phone-2026-12-02', at(1), ['a1', true])] }, 'A|m1'), 'l');
});

test('Mastered is earned in a quiz: right there is Mastered, a miss there is Learning; practice changes nothing a quiz earned', () => {
  assert.ok(C.isQuiz('quiz-abc') && !C.isQuiz('p-abc') && !C.isQuiz('s123') && !C.isQuiz(''));
  const quiz = save('quiz-1', at(3), ['a1', true]);
  assert.equal(stateOf({ x: [quiz] }, 'A|m1'), 'm', 'with or without a lesson before it');
  assert.equal(stateOf({ x: [save('p-1', at(0), ['a1', false]), quiz] }, 'A|m1'), 'm');
  // A miss in a quiz: Learning, whatever it was.
  assert.equal(stateOf({ x: [save('quiz-1', at(3), ['a1', false])] }, 'A|m1'), 'l');
  assert.equal(stateOf({ x: [quiz, save('quiz-2', at(5), ['a1', false])] }, 'A|m1'), 'l');
  assert.equal(stateOf({ x: [quiz, save('quiz-2', at(5), ['a1', false]), save('quiz-3', at(6), ['a1', true])] }, 'A|m1'), 'm');
  // Practice afterwards, right or wrong, leaves it Mastered; a relearn answer in a quiz is help, not proof.
  assert.equal(stateOf({ x: [quiz, save('p-2', at(5), ['a1', false]), save('p-3', at(6), ['a1', true])] }, 'A|m1'), 'm');
  assert.equal(stateOf({ x: [save('quiz-1', at(3), ['a1', true, 'r'])] }, 'A|m1'), 'l');
  // A concept is as far along as its least-known line; there is no state between Learning and Mastered.
  assert.equal(C.conceptState([]), 'n');
  assert.equal(C.conceptState([], true), 'l', 'its lesson was finished, no question answered yet');
  assert.equal(C.conceptState(['n', 'n']), 'n');
  assert.equal(C.conceptState(['m', 'n']), 'l');
  assert.equal(C.conceptState(['m', 'l']), 'l');
  assert.equal(C.conceptState(['m', 'm']), 'm');
});

test('answers saved by an older Kea keep what they earned: Mastered stays Mastered, Almost reads as Learning', () => {
  // (Session ids before 0.179: "s…", "m…", "t…", or none, which counts by day.)
  const start = save('s1', at(0), ['a1', false]);
  const almost = [start, save('s2', at(1), ['a1', true])];
  assert.equal(stateOf({ x: almost }, 'A|m1'), 'l', 'what was Almost');
  assert.equal(stateOf({ x: [...almost, save('s3', at(2), ['a1', true])] }, 'A|m1'), 'm', 'right again in a later session, as that Kea counted it');
  assert.equal(stateOf({ x: [start, save('s2', at(1), ['a1', true], ...others(8), ['a1', true])] }, 'A|m1'), 'm');
  assert.equal(stateOf({ x: [save('s1', at(0), ['a1', true])] }, 'A|m1'), 'm', 'known cold then');
  const byDay = { x: [{ at: at(0), items: [['a1', false], ['a1', true]] }, { at: at(1), items: [['a1', true]] }] };
  assert.equal(stateOf(byDay, 'A|m1'), 'm');
  assert.equal(C.eventsFrom({ x: [{ at: at(0), items: [['a1', null], ['a1', null, 'r'], 'junk', [7, true]] }] }).length, 0);
  // What was Almost moves on only by a quiz now: practice after the update leaves it Learning.
  assert.equal(stateOf({ x: [...almost, save('p-9', at(5), ['a1', true]), save('p-10', at(6), ['a1', true])] }, 'A|m1'), 'l');
  assert.equal(stateOf({ x: [...almost, save('quiz-9', at(5), ['a1', true])] }, 'A|m1'), 'm');
  // What was Mastered: a practice miss after the update keeps it, a quiz miss is Learning.
  const mastered = [save('s1', at(0), ['a1', true])];
  assert.equal(stateOf({ x: [...mastered, save('p-9', at(5), ['a1', false])] }, 'A|m1'), 'm');
  assert.equal(stateOf({ x: [...mastered, save('quiz-9', at(5), ['a1', false])] }, 'A|m1'), 'l');
});

test('a finished lesson is Learning (audit H6); a lesson file by itself is nothing (L4); the bar counts only must-know ideas', () => {
  // Idea B's lesson was finished in the chat: saved with the study answers, as tag 't' under the lesson's key.
  const done = { at: at(0), sid: 'run1', score: 0, total: 0, n: 0, items: [[C.lessonKey(CH, 'B'), null, 't']] };
  let r = fixture({ attempts: { [C.lessonBucket(CODE)]: [done] } })();
  assert.equal(r.chapters[CH].concepts.find((c) => c.id === 'B').state, 'l');
  assert.equal(r.chapters[CH].concepts.find((c) => c.id === 'C').state, 'n');
  assert.equal(C.lessonBucket(CODE), 'stream-notes-che1011');
  assert.ok(study.isStream(C.lessonBucket(CODE)), 'never listed as a set');
  // Then right in practice: still Learning. (Before: a lesson read in sections left it Not started, and the first
  // right answer made it Mastered "known cold".)
  r = fixture({ attempts: { [C.lessonBucket(CODE)]: [done], x: [save('p-1', at(1), ['b1', true])] } })();
  assert.equal(r.chapters[CH].concepts.find((c) => c.id === 'B').state, 'l');
  // A lesson written and never read: Not started. Neither the older whole file nor the live messages' file counts.
  const lessons = path.join(lib.libraryDir(CODE, dir), 'lessons');
  fs.mkdirSync(lessons, { recursive: true });
  fs.writeFileSync(path.join(lessons, 'B.json'), '{}');
  fs.writeFileSync(path.join(lessons, 'C.chunks.json'), '{}');
  r = fixture()();
  assert.deepEqual(Object.fromEntries(r.chapters[CH].concepts.map((c) => [c.id, c.state])), { A: 'n', B: 'n', C: 'n', D: 'n' });
  // Answers an older Kea saved after such a file was there were not "known cold" then, and are not now (both files).
  const past = new Date(T0 - DAY);
  for (const f of ['B.json', 'C.chunks.json']) fs.utimesSync(path.join(lessons, f), past, past);
  r = fixture({ attempts: { x: [save('s1', at(0), ['b1', true], ['c1', true])] } })();
  assert.deepEqual([r.chapters[CH].concepts.find((c) => c.id === 'B').state, r.chapters[CH].concepts.find((c) => c.id === 'C').state], ['l', 'l']);
  fs.rmSync(lessons, { recursive: true, force: true });
  // The bar: only must-know ideas, each in one state; nothing is asked "once more" later.
  const run = fixture({ attempts: { x: [save('quiz-1', at(0), ['a1', true], ['a2', false], ['b1', true], ['h1', true]), save('p-2', at(1), ['c1', true])] } });
  r = run();
  const ch = r.chapters[CH];
  assert.equal(ch.total, 4, 'the background idea is not on the bar');
  assert.ok(!ch.concepts.some((c) => c.id === 'H'));
  assert.deepEqual(Object.fromEntries(ch.concepts.map((c) => [c.id, c.state])), { A: 'l', B: 'm', C: 'l', D: 'n' });
  // (On the bar A is red: its last answer, a2, was wrong.)
  assert.deepEqual(Object.fromEntries(ch.concepts.map((c) => [c.id, c.shown])), { A: 'x', B: 'm', C: 'l', D: 'n' });
  assert.deepEqual(ch.counts, { m: 1, l: 1, x: 1, n: 1 });
  assert.equal(C.countsText(ch.counts), '1 mastered · 1 learning · 1 missed · 1 not started');
  assert.deepEqual(r.recheck, []);
  assert.deepEqual(Object.keys(run({ chapters: ['Chapter 9'] }).chapters), []);
  C._test.deps.maps = () => ({ list: () => [], get: () => null });
  assert.deepEqual(run().chapters, {});
});

test('red on the bar: the last answer was wrong (until one is right), or a miss on a real test (until Mastered)', () => {
  const missedOnTest = [{ id: 't1', test: 'Exam 2', right: false, chapters: [CH], prompt: 'At equilibrium, which statement about the forward and reverse rates is true?' }];
  const gotOnTest = [{ ...missedOnTest[0], right: true }, { id: 't2', test: 'Exam 2', right: null, chapters: [CH], prompt: 'Compare Q with K to predict the direction' }];
  // A practice miss: Learning on the ladder, red on the bar (the owner, 2026-12-17), until it is answered right.
  let r = fixture({ attempts: { x: [save('p-1', at(0), ['c1', false])] } })().chapters[CH];
  assert.equal(r.counts.x, 1);
  assert.equal(r.concepts.find((c) => c.id === 'C').state, 'l');
  assert.equal(r.concepts.find((c) => c.id === 'C').shown, 'x');
  r = fixture({ attempts: { x: [save('p-1', at(0), ['c1', false]), save('p-2', at(1), ['c1', true])] } })().chapters[CH];
  assert.deepEqual(r.counts, { m: 0, l: 1, x: 0, n: 3 });
  // Its lesson finished clears it too; a made class's "What do you already know?" miss never makes it red.
  r = fixture({ attempts: { x: [save('p-1', at(0), ['c1', false]), save('p-2', at(1), [C.lessonKey(CH, 'C'), null, 't'])] } })().chapters[CH];
  assert.equal(r.concepts.find((c) => c.id === 'C').shown, 'l');
  r = fixture({ attempts: { x: [save('quiz-probe-1', at(0), ['c1', false])] } })().chapters[CH];
  assert.equal(r.counts.x, 0);
  // The idea's question was missed on the real test: red, studied or not, practised or not.
  r = fixture({ tests: missedOnTest })().chapters[CH];
  assert.deepEqual(r.counts, { m: 0, l: 0, x: 1, n: 3 });
  assert.deepEqual(r.concepts.find((c) => c.id === 'C'), { id: 'C', name: 'Dynamic equilibrium', state: 'x', shown: 'x', test: true });
  assert.equal(C.countsText(r.counts), '0 mastered · 0 learning · 1 missed · 3 not started');
  r = fixture({ tests: missedOnTest, attempts: { x: [save('p-1', at(0), ['c1', false]), save('p-2', at(1), ['c1', true])] } })().chapters[CH];
  assert.equal(r.concepts.find((c) => c.id === 'C').state, 'x');
  // Right in a quiz: Mastered, and no longer red.
  r = fixture({ tests: missedOnTest, attempts: { x: [save('quiz-2', at(1), ['c1', true])] } })().chapters[CH];
  assert.equal(r.concepts.find((c) => c.id === 'C').state, 'm');
  assert.equal(r.counts.x, 0);
  // Right on the test, or not marked: nothing is red. Another chapter's test miss is not this chapter's.
  assert.equal(fixture({ tests: gotOnTest })().chapters[CH].counts.x, 0);
  assert.equal(fixture({ tests: [{ ...missedOnTest[0], chapters: ['Chapter 8'] }] })().chapters[CH].counts.x, 0);
});
