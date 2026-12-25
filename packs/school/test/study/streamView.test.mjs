// What the Study stream shows after an answer and around a session (the teaching review, 2026-12-13): the header's
// chips (each option of a select-all, each pair of a matching question), the recap on Exit, whether an AI lesson can
// be written (never one that would only fail, signed out), the start on "I don't know" that gives nothing away, and the
// queue's spacing, rounds and Try one like it.
// Run: node --test packs/school/test/study/streamView.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerChips, recapOf, aiStateOf, whereLine, hintOf, refersByPosition, roundText, nameList, savedLessonFor } from '../../ui/lesson/streamView.ts';
import { createQueue } from '../../lib/studyQueue.ts';

const seeded = (s = 1) => () => {
  s |= 0;
  s = (s + 0x6d2b79f5) | 0;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

test('a matching miss shows every term with your match and the right one', () => {
  const q = { type: 'match', pairs: [['CuS', 'insoluble'], ['NaCl', 'soluble'], ['AgCl', 'insoluble (halide)']] };
  // Shown order: position 0 = pair 2's right side, 1 = pair 0's, 2 = pair 1's.
  const order = [2, 0, 1];
  // The student matched CuS with position 2 (pair 1's: "soluble", wrong), NaCl with 2 too (right), AgCl not at all.
  const c = answerChips(q, order, [2, 2, -1], false);
  assert.equal(c.right, null);
  assert.deepEqual(c.rows, [
    { term: 'CuS', yours: 'soluble', right: 'insoluble', ok: false },
    { term: 'NaCl', yours: 'soluble', right: 'soluble', ok: true },
    { term: 'AgCl', yours: null, right: 'insoluble (halide)', ok: false }
  ]);
  // (Before: no right answer at all for matching.)
  assert.ok(c.rows.every((r) => r.right));
});

test('a select-all miss marks every option that matters, in letter order', () => {
  const q = { type: 'multi', choices: ['alpha', 'beta', 'gamma', 'delta', 'epsilon'], answer: [0, 2, 4] };
  // Shown: A=delta(3) B=alpha(0) C=epsilon(4) D=beta(1) E=gamma(2). Picked D (beta, wrong) then B (alpha, right).
  const order = [3, 0, 4, 1, 2];
  const c = answerChips(q, order, [3, 1], false);
  assert.deepEqual(c.marks, [
    { letter: 'B', text: 'alpha', state: 'right' },
    { letter: 'C', text: 'epsilon', state: 'missed' },
    { letter: 'D', text: 'beta', state: 'wrong' },
    { letter: 'E', text: 'gamma', state: 'missed' }
  ]);
  // A (delta: neither picked nor right) isn't a chip.
  assert.ok(!c.marks.some((m) => m.letter === 'A'));
});

test('multiple choice chips have one space after the letter; "I don\'t know" shows no pick', () => {
  const q = { type: 'mc', choices: ['one', 'two', 'three'], answer: 1 };
  const c = answerChips(q, [2, 1, 0], 0, false);
  assert.equal(c.yours, 'A three');
  assert.equal(c.right, 'B two');
  assert.deepEqual(answerChips(q, [2, 1, 0], null, true), { yours: 'I don’t know', right: 'B two' });
  // Learning first: the right answer isn't in the header yet.
  assert.equal(answerChips(q, [2, 1, 0], null, true, true).right, null);
  assert.deepEqual(answerChips({ type: 'multi', choices: ['a', 'b'], answer: [0] }, [0, 1], null, true, true).marks, []);
});

test('the recap counts answers, rights and the misses that went to Weak spots (relearn answers aside)', () => {
  const answers = [
    { k: 'a', ok: true },
    { k: 'b', ok: false },
    { k: 'c', ok: null },
    { k: 'b', ok: true, r: true },
    { k: 'd', ok: false },
    { k: 'd', ok: false, r: true },
    { k: 'b', ok: false }
  ];
  const topics = { a: 'Rates', b: 'Rates', d: 'Equilibrium' };
  const r = recapOf(answers, (k) => topics[k] || '');
  assert.equal(r.answered, 7);
  assert.equal(r.right, 2);
  assert.deepEqual(r.missed, ['b', 'd']);
  assert.deepEqual(r.topics, ['Rates', 'Equilibrium']);
  assert.deepEqual(recapOf([]), { answered: 0, right: 0, missed: [], topics: [] });
});

test('no AI lesson is started that would fail: signed out of Kea\'s AI is "signin", not "ready"', () => {
  assert.equal(aiStateOf('kea', false), 'signin');
  assert.equal(aiStateOf('kea', true), 'ready');
  assert.equal(aiStateOf('kea', null), 'loading');
  assert.equal(aiStateOf(null, true), 'loading');
  assert.equal(aiStateOf('none', true), 'none');
  assert.equal(aiStateOf('shared', false), 'signin');
  // Your own key or Claude plan doesn't need the Kea account.
  assert.equal(aiStateOf('key', false), 'ready');
  assert.equal(aiStateOf('own', false), 'ready');
});

test('where a lesson was written never shows for the Kea account while signed out; with no AI of their own the state is the offer to set one up', () => {
  assert.equal(whereLine('kea', false, 'Sonnet'), '');
  assert.equal(whereLine('kea', null, 'Sonnet'), '');
  assert.equal(whereLine('kea', true, 'Sonnet'), 'On Kea’s included AI');
  assert.equal(whereLine('shared', true, 'Sonnet'), 'Through your Kea account · Sonnet');
  assert.equal(whereLine('shared', false, 'Sonnet'), '');
  // No AI of their own (teachRoute's `setup`): the offer, signed in or not, never a lesson that would only be refused.
  assert.equal(aiStateOf('kea', true, true), 'setup');
  assert.equal(aiStateOf('kea', false, true), 'setup');
  assert.equal(aiStateOf('kea', true, false), 'ready');
  assert.equal(whereLine('key', false, 'Opus'), 'On your API key · Opus');
});

test('the start on "I don\'t know" gives nothing away: step headings only, none holding the answer', () => {
  const q = {
    type: 'num',
    answer: 0.0035,
    asks: 'The average rate at which A is used up.',
    steps: [{ title: 'Find the change in concentration', math: '0.430-0.850' }, { title: 'Divide by the time: 0.0035 M/s', text: '...' }, 'a plain step']
  };
  assert.deepEqual(hintOf(q), { asks: 'The average rate at which A is used up.', plan: ['Find the change in concentration'] });
  const mc = { type: 'mc', choices: ['surface area', 'temperature'], answer: 0, asks: 'Why does surface area matter?' };
  assert.equal(hintOf(mc).asks, '');
});

test('a small topic never asks the same question back to back, and spaces repeats', () => {
  for (const n of [2, 3, 4, 6])
    for (let seed = 1; seed <= 20; seed++) {
      const items = Array.from({ length: n }, (_, i) => ({ k: `q${i}`, type: 'mc', chapter: 'Ch 7', section: '7.3' }));
      const q = createQueue(items, { rand: seeded(seed) });
      const seq = [];
      const again = [];
      for (let i = 0; i < 30; i++) {
        const s = q.next();
        seq.push(s.item.k);
        again.push(s.relearn);
        q.answer(s, (i + seed) % 3 !== 0);
      }
      for (let i = 1; i < seq.length; i++) assert.notEqual(seq[i], seq[i - 1], `n=${n} seed=${seed}: ${seq.join(' ')}`);
      // (With three or more, a question doesn't come round again within two questions of itself; a miss coming back
      // to be relearned is the one planned exception, two or more questions later.)
      if (n >= 3) for (let i = 2; i < seq.length; i++) if (!again[i]) assert.notEqual(seq[i], seq[i - 2], `n=${n} seed=${seed} at ${i}: ${seq.join(' ')}`);
    }
});

test('a round ends once every question has been asked with no miss waiting; progress counts first-time rights', () => {
  const items = Array.from({ length: 4 }, (_, i) => ({ k: `q${i}`, type: 'mc', chapter: 'Ch 7', section: '7.3' }));
  const q = createQueue(items, { rand: seeded(3) });
  assert.equal(q.roundDone(), false);
  let s = q.next();
  q.answer(s, false); // a miss: it has to come back before the round is done
  for (let i = 0; i < 3; i++) {
    s = q.next();
    q.answer(s, true);
  }
  assert.equal(q.roundDone(), false, 'a miss is still waiting to come back');
  assert.deepEqual(q.progress(), { total: 4, asked: 4, learned: 3 });
  s = q.next();
  assert.equal(s.relearn, true);
  q.answer(s, true);
  assert.equal(q.roundDone(), true);
  // (A right relearn answer isn't "learned": it doesn't count towards what's learned.)
  assert.equal(q.progress().learned, 3);
  q.newRound();
  assert.equal(q.roundDone(), false);
  assert.deepEqual(q.progress(), { total: 4, asked: 0, learned: 0 });
});

test('Try one like it: an unseen question on the same topic, served next', () => {
  const items = [
    { k: 'a1', type: 'mc', chapter: 'Ch 1', section: 'A' },
    { k: 'a2', type: 'mc', chapter: 'Ch 1', section: 'A' },
    { k: 'a3', type: 'mc', chapter: 'Ch 1', section: 'A' },
    { k: 'b1', type: 'mc', chapter: 'Ch 1', section: 'B' }
  ];
  const q = createQueue(items, { rand: seeded(1), history: { a3: { seen: 2, right: 1, last: '2026-12-01', lastRight: true } } });
  const first = q.next();
  q.answer(first, false);
  const like = q.unseenLike('a1');
  if (first.item.k === 'a1') assert.equal(like.k, 'a2');
  else assert.ok(like && like.k !== 'a3' && like.k.startsWith('a'));
  assert.equal(q.unseenLike('b1'), null, 'no other question on topic B');
  q.serveNext('a2');
  const s = q.next();
  assert.equal(s.item.k, 'a2');
  assert.equal(s.relearn, false);
});

// Retest 2026-12-13: the real-gases select-all's explanation said "the reverse of the fourth statement" while its
// options were shuffled. A question that names its choices by position keeps them in the written order.
test('questions that name their choices by position are found (and ordinary ones are not)', () => {
  const realGases = {
    type: 'multi',
    q: 'Select all that apply: which statements correctly explain why real gases do not behave exactly like an ideal gas?',
    choices: ['Attractions between real gas molecules are never exactly zero', 'Polar molecules attract each other more strongly', 'At high pressure the molecules are pushed close together', 'Real gases deviate most at high temperature', 'Collisions create extra kinetic energy'],
    answer: [0, 1, 2],
    explain: 'Attractions matter most when molecules are close together (high pressure) and moving slowly (low temperature), so gases act most ideally at low pressure and high temperature, the reverse of the fourth statement.'
  };
  assert.equal(refersByPosition(realGases), true);
  const base = { type: 'mc', q: 'Which is right?', choices: ['a', 'b', 'c', 'd'], answer: 0 };
  for (const explain of [
    'So statements 1 and 2 are correct.',
    'So the first three statements are correct.',
    'The first three: ectoderm outside, endoderm lining the gut.',
    'The second choice swaps the two ions.',
    'The last one is the most tempting.',
    'Only the first and third options hold.',
    'Option C confuses mass with weight.',
    'The answer is B.',
    'Statements I and III are true.'
  ])
    assert.equal(refersByPosition({ ...base, explain }), true, explain);
  // In a wrong-answer note or a step, too; and choices that point at other choices.
  assert.equal(refersByPosition({ ...base, wrong: ['', 'Unlike the first choice, this ignores friction.', '', ''] }), true);
  assert.equal(refersByPosition({ ...base, steps: [{ title: 'Rule out the rest', text: 'The third option fails because…' }] }), true);
  assert.equal(refersByPosition({ ...base, choices: ['Mitosis', 'Meiosis', 'Both A and B', 'Neither'] }), true);
  assert.equal(refersByPosition({ ...base, choices: ['Mitosis', 'Meiosis', 'Binary fission', 'All of the above'] }), true);
  assert.equal(refersByPosition({ ...base, choices: ['A and C', 'B only', 'C', 'D'] }), true);
  // Not about the choices' places.
  for (const explain of [
    'Rule out the other choices: a segmented body belongs to annelids.',
    'The tempting choice names the right phylum but the wrong layers.',
    'Group the first two and last two terms, then factor.',
    'The first law of thermodynamics says energy is conserved.',
    'In the second step, divide both sides by 2.',
    'An option a student might pick is the larger value.',
    'Vitamin A and vitamin C are both antioxidants.',
    'Type A blood has A antigens.'
  ])
    assert.equal(refersByPosition({ ...base, explain }), false, explain);
  // (Questions without choices never need it.)
  assert.equal(refersByPosition({ type: 'num', q: 'x?', explain: 'the fourth statement', answer: 3 }), false);
});

test('the end of a round says what went right, what was put right, and what is still to fix', () => {
  // Retest: a miss, then right when it came back: before, "3 of 4 right the first time … Keep going to work on the rest".
  const r1 = roundText([{ k: 'a', ok: true }, { k: 'b', ok: false }, { k: 'c', ok: true }, { k: 'b', ok: true, r: true }, { k: 'd', ok: true }], 4);
  assert.deepEqual(r1.lines, ['3 of 4 right the first time.', 'The one you missed, you got right when it came back.', 'Nothing left to practise again this round. Keep going for another round in a new order, or stop here.']);
  assert.equal(r1.still, 0);
  // Missed twice: still to fix, by topic, and it comes first.
  const topics = { b: 'Le Chatelier', c: 'Kinetics', e: 'Kinetics' };
  const r2 = roundText([{ k: 'a', ok: true }, { k: 'b', ok: false }, { k: 'c', ok: false }, { k: 'e', ok: false }, { k: 'b', ok: false, r: true }, { k: 'c', ok: true, r: true }, { k: 'e', ok: false, r: true }], 4, (k) => topics[k] || '');
  assert.deepEqual(r2.lines, ['1 of 4 right the first time.', 'You put 1 of the 3 you missed right when it came back.', 'To practise again: 2 questions (Le Chatelier, Kinetics). Keep going and they come first.']);
  assert.equal(r2.still, 2);
  // Everything right.
  assert.deepEqual(roundText([{ k: 'a', ok: true }, { k: 'b', ok: true }], 2).lines, ['All 2 right the first time.', 'Keep going for another round in a new order, or stop here.']);
});

test('scope names: a run of chapters, short lists in full, long ones shortened', () => {
  assert.equal(nameList(['Ch 3']), 'Ch 3');
  assert.equal(nameList(['Ch 3', 'Ch 4']), 'Ch 3 and Ch 4');
  assert.equal(nameList(['Ch 3', 'Ch 4', 'Ch 5']), 'Ch 3–5');
  assert.equal(nameList(['Ch 3', 'Ch 5', 'Ch 9']), 'Ch 3, Ch 5 and Ch 9');
  assert.equal(nameList(['7.1 Energy', '7.2 Rates', '7.4 Equilibrium', '7.5 Le Chatelier']), '7.1 Energy, 7.2 Rates and 2 more');
});

test('after any miss, a saved lesson on the question is offered (not only after "I don\'t know")', () => {
  // The rule Teach uses (Teach.tsx lessonFits): the same answer, or "I don't know" for "I don't know".
  const fits = (l, s) => (s.hide ? !!l.asked?.hide : l.focus ? true : l.asked ? l.asked.dunno === !!s.dunno && (!!s.dunno || JSON.stringify(l.asked.answer) === JSON.stringify(s.answer ?? null)) : !!s.dunno);
  const dunnoLesson = { focus: '', asked: { dunno: true, answer: null, right: false } };
  const wrong = { k: 'q', answer: 2, right: false, dunno: false };
  // Retest: a wrong pick (choice 2) on a question with a lesson saved for "I don't know": before, nothing was offered.
  const s = savedLessonFor([dunnoLesson], wrong, fits);
  assert.ok(s, 'offered');
  assert.ok(fits(dunnoLesson, s), 'and the subject it opens with finds that lesson');
  assert.equal(s.k, 'q');
  // The same answer's own lesson first, unchanged.
  const mine = { focus: '', asked: { dunno: false, answer: 2, right: false } };
  assert.equal(savedLessonFor([dunnoLesson, mine], wrong, fits), wrong);
  // A lesson written after a different wrong pick fits too (newest first).
  const other = { focus: '', asked: { dunno: false, answer: 1, right: false } };
  assert.deepEqual(savedLessonFor([other], wrong, fits).answer, 1);
  // Never after a right answer; never one written for a right answer; never one that hides the answer.
  assert.equal(savedLessonFor([dunnoLesson], { ...wrong, right: true, answer: 0 }, fits), null);
  assert.equal(savedLessonFor([{ focus: '', asked: { dunno: false, answer: 0, right: true } }], wrong, fits), null);
  assert.equal(savedLessonFor([{ focus: '', asked: { dunno: true, answer: null, right: false, hide: true } }], wrong, fits), null);
  assert.equal(savedLessonFor([], wrong, fits), null);
});
