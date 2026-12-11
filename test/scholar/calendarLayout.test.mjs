// The School UI audit (2026-12-11): classes at the same time sit side by side in the week view instead of on top of
// each other (itemRules.timeLanes), and a class's chapters show as a brief list, one short line each
// (itemRules.chapterBrief), not a full expandable index.
// Run: node --test test/scholar/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { timeLanes, chapterBrief } from '../../src/components/scholar/itemRules.ts';

const lanes = (list) => Object.fromEntries([...timeLanes(list)].map(([id, v]) => [id, `${v.col}/${v.of}`]));

test('overlapping classes share the day in columns; separate ones keep the whole width', () => {
  // Two lectures from 9:00 and 9:30 (the overlap the owner saw), then a lab in the afternoon on its own.
  assert.deepEqual(
    lanes([
      { id: 'bio', start: '09:00', end: '10:15' },
      { id: 'chem', start: '09:30', end: '10:45' },
      { id: 'lab', start: '13:00', end: '15:50' }
    ]),
    { bio: '0/2', chem: '1/2', lab: '0/1' }
  );
  // Back to back is not an overlap.
  assert.deepEqual(lanes([{ id: 'a', start: '09:00', end: '10:00' }, { id: 'b', start: '10:00', end: '11:00' }]), { a: '0/1', b: '0/1' });
  // Three at once, and a column freed by an early end is used again within the same group.
  assert.deepEqual(
    lanes([
      { id: 'a', start: '09:00', end: '12:00' },
      { id: 'b', start: '09:00', end: '09:45' },
      { id: 'c', start: '09:15', end: '10:00' },
      { id: 'd', start: '10:00', end: '11:00' }
    ]),
    { a: '0/3', b: '1/3', c: '2/3', d: '1/3' }
  );
  // No end time: 50 minutes long.
  assert.deepEqual(lanes([{ id: 'a', start: '09:00' }, { id: 'b', start: '09:40', end: '10:00' }]), { a: '0/2', b: '1/2' });
  assert.equal(timeLanes([]).size, 0);
});

test('a chapter in one short line: the summary’s first sentence, else its sections, cut at a word', () => {
  assert.equal(chapterBrief('Thermochemistry studies heat. It covers enthalpy and calorimetry.'), 'Thermochemistry studies heat.');
  // (An abbreviation inside the sentence doesn't end it.)
  assert.equal(chapterBrief('Vectors, e.g. velocity, have a direction. Next part.'), 'Vectors, e.g. velocity, have a direction.');
  const long = chapterBrief('A very long first sentence that goes on about the electronic structure of atoms, the quantum numbers, orbitals and their shapes, and the aufbau principle that fills them in order.');
  assert.ok(long.length <= 140, long);
  assert.ok(long.endsWith('…') && !/\s…$/.test(long), long);
  assert.equal(chapterBrief('', ['Energy', 'Enthalpy', 'Calorimetry']), 'Energy, Enthalpy, Calorimetry');
  assert.equal(chapterBrief(null, []), '');
  assert.equal(chapterBrief('  Spaces\n and lines  '), 'Spaces and lines');
});
