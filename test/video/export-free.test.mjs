// Kea 0.151: real exports of free-format cuts (no preset), each measured against the quality floor through Kea's own
// editor, mixer and exporter in Electron: overlays clear of every platform's UI (for the cut's shape and a second
// export shape), nothing popping in or landing on a cut, clean type and transitions, no clicks or level jumps at any
// audio edit, the music faded in and out over musical lengths and ducked smoothly under the voice, loudness and true
// peak on target. Stand-in media (the voice starts and stops mid-sound on purpose), no AI, no money.
//   node --test test/video/export-free.test.mjs        (KEA_FREE_OUT=<folder> keeps the videos and the UI overlays)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { caseFrom, director, electronExe, floorChecks, runCases } from './freeRun.mjs';

const skip = !fs.existsSync(electronExe) ? 'Electron isn’t installed here' : process.env.KEA_SKIP_ELECTRON ? 'KEA_SKIP_ELECTRON is set' : false;

const shot = (n, seconds, o = {}) => ({ seconds, framing: 'Medium shot', camera: 'Slow push-in', action: `Action ${n}`, visual: `Picture ${n}`, cast: [], ...o });
// A slow, handwritten, lo-fi POV piece for TikTok/Reels/Shorts, from guidelines (no preset).
const SLOW = {
  title: 'Slow mornings',
  treatment: 'POV: the first quiet minutes.',
  style: { look: 'warm', palette: 'amber, cream', lens: '35mm', lighting: 'window light' },
  cast: [],
  music: { prompt: 'Lo-fi hip hop, 80 BPM, dusty drums, warm keys', instrumental: true },
  shots: [
    shot(1, 3.2, { line: { speaker: 'VO', text: "It's six, and the house is still asleep." }, onscreen: { text: 'pov: 6 am', role: 'hook' } }),
    shot(2, 3.4, { transition: 'dissolve' }),
    shot(3, 3.6, { line: { speaker: 'VO', text: 'Kettle on. Phone face down.' }, onscreen: { text: 'phone face down', role: 'benefit' } }),
    shot(4, 3.2, { line: { speaker: 'VO', text: 'Five minutes that are just mine.' } })
  ],
  edit: { pace: 'slow', transitions: 'dissolve', captions: 'clean', font: 'handwritten', textCase: 'lower', motion: 'push', bpm: 80 }
};
// A wide, credible explainer for LinkedIn/YouTube with an end card.
const WIDE = {
  title: 'Payroll, done',
  treatment: 'Three plain points and a calm close.',
  style: { look: 'cool', palette: 'navy, white', lens: '50mm', lighting: 'soft office light' },
  cast: [],
  music: { prompt: 'Light acoustic, 104 BPM', instrumental: true },
  shots: [
    shot(1, 2.6, { line: { speaker: 'VO', text: 'Payroll for small nonprofits.' }, onscreen: { text: 'Payroll in ten minutes', role: 'hook' } }),
    shot(2, 2.8, { line: { speaker: 'VO', text: "It files the forms you'd forget." }, onscreen: { text: 'Forms filed for you', role: 'benefit' } }),
    shot(3, 2.6, { line: { speaker: 'VO', text: 'And it shows you every number.' } }),
    shot(4, 2.4, { line: { speaker: 'VO', text: 'Try it free this month.' } })
  ],
  endCard: { brand: 'Ledgerly', offer: 'Free for your first month', cta: 'Try it free' },
  edit: { pace: 'medium', transitions: 'cuts', captions: 'clean', font: 'serif', treatment: 'plate' }
};

test('free-format cuts export clean: platform UI, motion, type, transitions, audio edits, music and loudness', { skip, timeout: 1_600_000 }, async () => {
  const D = await director();
  const keep = process.env.KEA_FREE_OUT;
  const dir = keep || fs.mkdtempSync(path.join(os.tmpdir(), 'kea-free-export-'));
  try {
    const slow = D.normalizeStoryboard(SLOW, { format: 'video', aspect: '9:16', guidelines: 'warm, unhurried, handwritten captions', formatNotes: 'trending: lo-fi POV morning routine, slow push-ins' }).storyboard;
    const wide = D.normalizeStoryboard(WIDE, { format: 'ad', aspect: '16:9', platforms: ['linkedin', 'youtube'] }).storyboard;
    assert.equal(slow.preset, undefined, 'no preset');
    const cases = [await caseFrom('slow-pov', slow, path.join(dir, 'media')), await caseFrom('wide-explainer', wide, path.join(dir, 'media'))];
    // The free style follows the storyboard: handwritten, lower case, slow, dissolves.
    assert.deepEqual([cases[0].style.id, cases[0].style.text.font, cases[0].style.text.case, cases[0].style.transitions], ['free', 'Segoe Print', 'lower', ['dissolve']]);
    assert.deepEqual([cases[1].style.text.font, cases[1].style.transitions], ['Georgia', []]);
    const rows = await runCases(dir, cases);
    fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify(rows, null, 1));
    assert.equal(rows.length, 2);
    for (const r of rows) {
      assert.ok(!r.error, r.error);
      const bad = floorChecks(r).filter(([, ok]) => !ok);
      assert.deepEqual(bad, [], `${r.name}: ${JSON.stringify(bad)}`);
      assert.ok(fs.existsSync(r.sheet), 'the UI overlay picture');
      // The text came out of the design system, eased in.
      assert.ok(r.texts.every((t) => t.in !== 'none'), JSON.stringify(r.texts));
    }
    const s = rows.find((r) => r.name === 'slow-pov');
    assert.ok(s.texts.some((t) => t.font === 'Segoe Print' && t.text === t.text.toLowerCase()), 'handwritten, lower-case text');
    assert.ok(s.transitions.every(([, type]) => type === 'dissolve'), JSON.stringify(s.transitions));
    const w = rows.find((r) => r.name === 'wide-explainer');
    assert.deepEqual(w.platforms, ['linkedin', 'youtube']);
    assert.ok(w.texts.some((t) => t.role === 'cta'), 'the end card’s call to action');
  } finally {
    if (!keep) fs.rmSync(dir, { recursive: true, force: true });
  }
});
