// The AI's batch tool for a presentation (src/editors/slides/aiBatch.ts): slide and element edits, a restyle of every
// title and find/replace, any mix in one call and one undo step.
//   node --test test/slides/aiBatch.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
let B;
before(async () => {
  const out = path.join(os.tmpdir(), `kea-slides-batch-${process.pid}.cjs`);
  await require('esbuild').build({ entryPoints: [path.resolve(here, '../../src/editors/slides/aiBatch.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
  B = require(out);
  fs.rmSync(out, { force: true });
});

const text = (id, role, html, more = {}) => ({ id, type: 'text', role, x: 40, y: 40, w: 600, h: 80, size: 32, color: '#202124', html, ...more });
const DECK = () => ({
  w: 960,
  h: 540,
  font: 'Calibri',
  slides: [
    { id: 's1', bg: '#ffffff', notes: 'Open with the river story.', els: [text('t1', 'title', '<p style="text-align:center"><b>Rivers</b></p>'), text('b1', 'subtitle', '<p>How a river shapes land</p>'), { id: 'art', type: 'image', locked: true, x: 0, y: 0, w: 960, h: 540, src: 'x' }] },
    { id: 's2', bg: '#ffffff', notes: '', els: [text('t2', 'title', '<p><span style="font-size:40px;color:#ff0000">Erosion &amp; rivers</span></p>'), text('b2', 'body', '<ul><li>A river cuts rock</li><li>Floods move <i>river</i> sediment</li></ul>'), { id: 'r1', type: 'shape', shape: 'rect', x: 700, y: 400, w: 200, h: 100, fill: '#1a73e8' }] }
  ]
});

/** A stand-in for the editor: a deck with undo steps counted as the editor counts them, and two of its edit tools. */
function editor() {
  const s = { deck: DECK(), steps: 0, batch: null, n: 0 };
  const ctx = {
    get: () => s.deck,
    commit: (d) => {
      if (!(s.batch && s.batch.n++)) s.steps++;
      s.deck = d;
    },
    begin: () => (s.batch = { n: 0 }),
    end: () => (s.batch = null)
  };
  const change = (i, fn) => ctx.commit({ ...s.deck, slides: s.deck.slides.map((sl, j) => (j === i ? { ...sl, els: fn(sl.els) } : sl)) });
  const tools = B.slidesBatchTools(
    [
      {
        name: 'add_text_box',
        description: 'Put a text box anywhere on a slide.',
        input_schema: { type: 'object', properties: { slide: { type: 'integer' }, x: { type: 'number' }, y: { type: 'number' }, text: { type: 'string' }, valign: { type: 'string', enum: ['top', 'middle'] } }, required: ['x', 'y'] },
        run: ({ slide = 1, x, y, text: t }) => {
          const id = `n${++s.n}`;
          change(slide - 1, (els) => [...els, { id, type: 'text', x, y, w: 100, h: 40, html: `<p>${t}</p>` }]);
          return `Added text box ${id} on slide ${slide}.`;
        }
      },
      {
        name: 'update_element',
        description: 'Change an element.',
        input_schema: { type: 'object', properties: { slide: { type: 'integer' }, id: { type: 'string' }, x: { type: 'number' } }, required: ['id'] },
        run: async ({ slide = 1, id, x }) => {
          if (!s.deck.slides[slide - 1].els.some((e) => e.id === id)) throw new Error(`No element ${id} on slide ${slide}.`);
          change(slide - 1, (els) => els.map((e) => (e.id === id ? { ...e, x } : e)));
          return `Updated ${id}.`;
        }
      },
      { name: 'describe_slide', description: 'See a slide as data.', input_schema: { type: 'object', properties: {} }, run: () => 'x' }
    ],
    ctx
  );
  const call = async (name, input) => String(await tools.find((t) => t.name === name).run(input));
  const el = (id) => s.deck.slides.flatMap((sl) => sl.els).find((e) => e.id === id);
  return { s, tools, call, el };
}

test('the tools: apply_edits in front and pinned, the edits folded into it with their fields, the readers beside it', () => {
  const e = editor();
  assert.deepEqual(e.tools.map((t) => [t.name, !!t.pinned]), [['apply_edits', true], ['find_replace', false], ['describe_slide', false]]);
  const d = e.tools[0].description;
  assert.match(d, /- add_text_box \{slide\?, x, y, text\?, valign\?: top\|middle\}: Put a text box anywhere on a slide\./);
  assert.match(d, /- update_element \{slide\?, id, x\?\}: Change an element\./);
  assert.match(d, /- style \{role: title\|body\|subtitle\|text\|all/);
  assert.match(d, /- replace \{find, with/);
  assert.equal(B.SLIDE_EDITS.length, 11);
});

test('several edits, one undo step; an element added in the list is named and used later in it', async () => {
  const e = editor();
  const out = await e.call('apply_edits', {
    edits: [
      { op: 'add_text_box', slide: 2, x: 10, y: 20, text: 'Caption', as: 'cap' },
      { op: 'update_element', slide: 2, id: 'cap', x: 300 },
      { op: 'update_element', slide: 2, id: 'r1', x: 50 },
      { op: 'style', role: 'title', size: 44, color: '#1f3864', font: 'Georgia', bold: true, align: 'left' },
      { op: 'replace', find: 'river', with: 'stream' }
    ]
  });
  assert.equal(out, '5 edits made. Added text box n1 on slide 2. Updated n1. Updated r1. Restyled 2 text boxes. Replaced 6 matches on 2 slides.');
  assert.equal(e.s.steps, 1);
  assert.equal(e.el('n1').x, 300);
  assert.equal(e.el('r1').x, 50);
  // Every title: the box's own size, colour and font, with the letters' old ones out of the way.
  assert.deepEqual([e.el('t1').size, e.el('t1').color, e.el('t1').font], [44, '#1f3864', 'Georgia']);
  assert.equal(e.el('t1').html, '<p><b>Streams</b></p>'.replace('Streams', 'streams'));
  assert.equal(e.el('t2').html, '<p><b><span>Erosion &amp; streams</span></b></p>');
  assert.equal(e.el('b2').size, 32, 'bodies are not titles');
  assert.equal(e.el('b2').html, '<ul><li>A stream cuts rock</li><li>Floods move <i>stream</i> sediment</li></ul>', 'formatting stays');
  assert.equal(e.s.deck.slides[0].notes, 'Open with the stream story.');
});

test('a failed edit is named and the rest are still made; all failing changes nothing', async () => {
  const e = editor();
  const out = await e.call('apply_edits', { edits: [{ op: 'update_element', id: 'zz', x: 1 }, { op: 'spin', id: 't1' }, { op: 'update_element', id: 't1', x: 5 }] });
  assert.match(out, /^1 of 3 edits made, 2 failed \(redo only those\):\nEdit 1 \(update_element\) FAILED: No element zz on slide 1\.\nEdit 2 \(spin\) FAILED: there is no edit “spin” \(add_text_box, update_element, style, replace\)\.\nMade: Updated t1\.$/);
  assert.equal(e.s.steps, 1);
  await assert.rejects(() => e.call('apply_edits', { edits: [{ op: 'style', role: 'heading', size: 3 }] }), /Nothing was changed\.\nEdit 1 \(style\) FAILED: `role` is title, body/);
  await assert.rejects(() => e.call('apply_edits', { edits: [] }), /Give a list of edits/);
  assert.equal(e.s.steps, 1);
  assert.equal(e.s.batch, null, 'the batch is closed whatever happened');
});

test('find_replace on one slide, whole words, and what is not there', async () => {
  const e = editor();
  assert.equal(await e.call('find_replace', { find: 'Rivers', replace: 'Streams', slide: 1, match_case: true }), 'Replaced 1 match on 1 slide.');
  assert.equal(e.el('t2').html.includes('rivers'), true);
  assert.equal(await e.call('find_replace', { find: 'river', replace: 'creek', whole_word: true }), 'Replaced 4 matches on 2 slides.');
  assert.match(e.el('t2').html, /Erosion &amp; rivers/, '“rivers” is another word');
  await assert.rejects(async () => e.call('find_replace', { find: 'glacier', replace: 'x' }), /“glacier” wasn’t found/);
  await assert.rejects(async () => e.call('find_replace', { find: 'x', replace: 'y', slide: 9 }), /there's no slide 9; the deck has 2/);
  assert.deepEqual(B.replaceInHtml('<p>a &lt; b</p>', '<', 'under'), { html: '<p>a under b</p>', n: 1 });
});

test('what the AI reads: every slide’s elements with their ids, places and text', () => {
  const t = B.deckText(DECK());
  assert.match(t, /^\[Presentation: 2 slides, 960 × 540 pt, font Calibri\./);
  assert.match(t, /\nSlide 1 \[background #ffffff\]:\nt1 \[title, at 40,40 size 600×80, 32pt #202124\] Rivers\nb1 \[subtitle, [^\]]*\] How a river shapes land\nSpeaker notes: Open with the river story\.\n/);
  assert.match(t, /\nb2 \[body, [^\]]*\] A river cuts rock \/ Floods move river sediment\nr1 \[rect, at 700,400 size 200×100, fill #1a73e8\]$/);
  assert.doesNotMatch(t, /art \[/, 'layout art that can’t be changed is left out');
});
