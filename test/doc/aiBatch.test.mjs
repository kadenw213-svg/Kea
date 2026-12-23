// The AI's batch edits for a document (src/editors/doc/aiBatch.ts): rewrite, insert, delete, join, restyle and
// replace by ¶ number or heading, any mix of them in one call and one undo step, with a short result.
// Run on the editor's state alone (ProseMirror), with a schema that has the editor's node, mark and attribute names.
//   node --test test/doc/aiBatch.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { wordReport, partsOf } from './fixtures.mjs';
import { loadDoc, htmlToJson } from './harness.mjs';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../..');
let B, schema;
before(async () => {
  const out = path.join(os.tmpdir(), `kea-doc-batch-${process.pid}.cjs`);
  await require('esbuild').build({
    stdin: { contents: `export * from './src/editors/doc/aiBatch.ts'; export * from './packs/pipelines/lib/olderActions.ts'; export { Schema } from '@tiptap/pm/model'; export { EditorState } from '@tiptap/pm/state';`, resolveDir: repo, loader: 'ts' },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    logLevel: 'silent'
  });
  B = require(out);
  fs.rmSync(out, { force: true });
  const block = { textAlign: { default: null }, lineHeight: { default: null }, textIndent: { default: null }, indent: { default: 0 }, origin: { default: null } };
  schema = new B.Schema({
    nodes: {
      doc: { content: 'block+' },
      paragraph: { group: 'block', content: 'inline*', attrs: block },
      heading: { group: 'block', content: 'inline*', attrs: { ...block, level: { default: 1 } } },
      bulletList: { group: 'block', content: 'listItem+' },
      listItem: { content: 'paragraph block*' },
      blockquote: { group: 'block', content: 'block+' },
      citation: { group: 'inline', inline: true, atom: true, attrs: { text: { default: '' } } },
      text: { group: 'inline' }
    },
    marks: { bold: {}, italic: {}, underline: {}, strike: {}, highlight: { attrs: { color: { default: null } } }, textStyle: { attrs: { color: { default: null }, fontFamily: { default: null }, fontSize: { default: null } } } }
  });
});

const P = (text, attrs = {}, marks) => ({ type: 'paragraph', attrs, ...(text ? { content: [{ type: 'text', text, ...(marks ? { marks } : {}) }] } : {}) });
const H = (level, text, attrs = {}) => ({ type: 'heading', attrs: { level, ...attrs }, content: [{ type: 'text', text }] });
const UL = (...items) => ({ type: 'bulletList', content: items.map((t) => ({ type: 'listItem', content: [P(t)] })) });

/** A stand-in for the editor: its state, how many transactions were applied (undo steps), and the batch tools. */
function editor(content) {
  const s = { state: B.EditorState.create({ schema, doc: schema.nodeFromJSON({ type: 'doc', content }) }), steps: 0 };
  const ctx = {
    state: () => s.state,
    dispatch: (tr) => ((s.state = s.state.apply(tr)), s.steps++),
    // (The app parses Markdown; here "# x" is a heading, "- x" a list item, and every other line a paragraph.)
    parse: (text) => {
      const out = [];
      for (const l of text.split(/\n+/).map((x) => x.trim()).filter(Boolean)) {
        const h = /^(#{1,3})\s+(.*)$/.exec(l);
        const li = /^[-*]\s+(.*)$/.exec(l);
        if (h) out.push(H(h[1].length, h[2]));
        else if (li && out.at(-1)?.type === 'bulletList') out.at(-1).content.push({ type: 'listItem', content: [P(li[1])] });
        else if (li) out.push(UL(li[1]));
        else out.push(P(l));
      }
      return schema.nodeFromJSON({ type: 'doc', content: out }).content;
    },
    findQuote: (q) => {
      let hit = null;
      s.state.doc.descendants((n, pos) => {
        if (hit || !n.isTextblock) return !hit;
        const i = n.textContent.indexOf(q);
        if (i >= 0) hit = { from: pos + 1 + i, to: pos + 1 + i + q.length };
        return false;
      });
      return hit;
    }
  };
  const tools = B.docBatchTools(ctx);
  const edit = (edits) => String(tools.find((t) => t.name === 'apply_edits').run({ edits }));
  const lines = () => B.blocksOf(s.state.doc).map((b) => `${b.node.type.name === 'heading' ? `H${b.node.attrs.level} ` : b.item ? '• ' : ''}${b.node.textContent}`);
  const node = (n) => B.blocksOf(s.state.doc).find((b) => b.n === n).node;
  return { s, tools, edit, lines, node };
}
const ESSAY = () => [
  H(1, 'Rivers'),
  P('Rivers shape the land they cross.', { origin: 'p2', textIndent: 0.5 }),
  H(2, 'Erosion'),
  P('Water wears rock away slowly.', { origin: 'p4' }),
  P('Floods move the most sediment.', { origin: 'p5' }),
  UL('Banks collapse', 'Beds deepen'),
  H(2, 'Deposition'),
  P('Slow water drops its sediment.', { origin: 'p9' }),
  { type: 'blockquote', content: [P('A river is never the same twice.')] }
];

test('the tools: apply_edits is pinned and names every edit; find_replace beside it', () => {
  const e = editor(ESSAY());
  assert.deepEqual(e.tools.map((t) => [t.name, !!t.pinned]), [['apply_edits', true], ['find_replace', false]]);
  for (const op of ['rewrite', 'insert', 'delete', 'join', 'style', 'replace']) assert.match(e.tools[0].description, new RegExp(`op:"${op}"`));
  for (const t of e.tools) assert.deepEqual(t.tags, ['document', 'editor', 'batch']);
});

test('paragraphs are numbered as read_document numbers them: list items and quoted paragraphs one each', () => {
  const e = editor(ESSAY());
  assert.deepEqual(e.lines(), ['H1 Rivers', 'Rivers shape the land they cross.', 'H2 Erosion', 'Water wears rock away slowly.', 'Floods move the most sediment.', '• Banks collapse', '• Beds deepen', 'H2 Deposition', 'Slow water drops its sediment.', 'A river is never the same twice.']);
});

test('rewrite one paragraph: one call, one undo step; the paragraph keeps its own node, formatting and place in the file', () => {
  const e = editor(ESSAY());
  assert.equal(e.edit([{ op: 'rewrite', para: 2, text: 'Rivers carve and build the land they cross.' }]), '1 edit made. Rewrote ¶2.');
  assert.equal(e.s.steps, 1);
  assert.equal(e.node(2).textContent, 'Rivers carve and build the land they cross.');
  assert.deepEqual([e.node(2).attrs.origin, e.node(2).attrs.textIndent], ['p2', 0.5], 'docxPatch.ts still finds the paragraph it was read from');
  // Typed over bold text, the new words are bold too.
  const b = editor([P('Old words', {}, [{ type: 'bold' }])]);
  b.edit([{ op: 'rewrite', para: 1, text: 'New words' }]);
  assert.deepEqual(b.node(1).firstChild.marks.map((m) => m.type.name), ['bold']);
  // Two paragraphs for two: each keeps its node. Three lines for one: it becomes three paragraphs.
  e.edit([{ op: 'rewrite', para: 4, to: 5, text: 'Water wears rock.\nFloods carry it off.' }]);
  assert.deepEqual([e.node(4).attrs.origin, e.node(5).attrs.origin, e.node(5).textContent], ['p4', 'p5', 'Floods carry it off.']);
  assert.match(e.edit([{ op: 'rewrite', para: 9, text: 'One.\nTwo.\nThree.' }]), /Rewrote ¶9 as 3 paragraphs\./);
  assert.deepEqual(e.lines().slice(8, 11), ['One.', 'Two.', 'Three.']);
});

test('fix every heading’s style in one edit; restyle a section, the body, or one quoted phrase', () => {
  const e = editor(ESSAY());
  assert.equal(e.edit([{ op: 'style', all: 'heading2', font: 'Georgia', size: 16, bold: true, color: '#1f3864', align: 'left' }]), '1 edit made. Styled 2 paragraphs.');
  assert.equal(e.s.steps, 1);
  for (const n of [3, 8]) {
    const run = e.node(n).firstChild;
    assert.deepEqual({ ...run.marks.find((m) => m.type.name === 'textStyle').attrs }, { color: '#1f3864', fontFamily: 'Georgia', fontSize: '16pt' });
    assert.ok(run.marks.some((m) => m.type.name === 'bold'));
    assert.equal(e.node(n).attrs.textAlign, 'left');
  }
  assert.equal(e.node(1).firstChild.marks.length, 0, 'the title is not a heading 2');
  // A size on top keeps the colour and font that were there.
  e.edit([{ op: 'style', para: 3, size: 18 }]);
  assert.deepEqual({ ...e.node(3).firstChild.marks.find((m) => m.type.name === 'textStyle').attrs }, { color: '#1f3864', fontFamily: 'Georgia', fontSize: '18pt' });
  assert.match(e.edit([{ op: 'style', all: 'headings', style: 'heading3' }]), /Styled 3 paragraphs/);
  assert.deepEqual([1, 3, 8].map((n) => e.node(n).attrs.level), [3, 3, 3]);
  assert.match(e.edit([{ op: 'style', all: 'body', line_spacing: 2, first_line_indent: 0.5 }]), /Styled 5 paragraphs/);
  assert.deepEqual([e.node(4).attrs.lineHeight, e.node(4).attrs.textIndent, e.node(4).attrs.origin], ['2', 0.5, 'p4']);
  assert.equal(e.node(6).attrs.lineHeight, null, 'list items are not body paragraphs');
  assert.match(e.edit([{ op: 'style', section: 'Erosion', align: 'justify' }]), /Styled 5 paragraphs/);
  assert.equal(e.node(8).attrs.textAlign, 'left', 'the next section is left alone');
  assert.match(e.edit([{ op: 'style', quote: 'most sediment', italic: true }]), /Styled the passage/);
  const runs = [];
  e.node(5).forEach((c) => runs.push([c.text, c.marks.map((m) => m.type.name).join()]));
  assert.deepEqual(runs, [['Floods move the ', ''], ['most sediment', 'italic'], ['.', '']]);
  assert.match(e.edit([{ op: 'style', para: 2, style: 'normal' }, { op: 'style', para: 2 }]), /^1 of 2 edits made, 1 failed[\s\S]*say what to change/);
});

test('find and replace across the document in one call; formatting around it stays; nothing found says so', () => {
  const e = editor([P('The river and the River.', {}, [{ type: 'italic' }]), H(2, 'River notes'), UL('a river bank', 'driver')]);
  const tool = e.tools.find((t) => t.name === 'find_replace');
  assert.equal(tool.run({ find: 'river', replace: 'stream', whole_word: true }), 'Replaced 4 matches.');
  assert.equal(e.s.steps, 1);
  assert.deepEqual(e.lines(), ['The stream and the stream.', 'H2 stream notes', '• a stream bank', '• driver']);
  assert.deepEqual(e.node(1).firstChild.marks.map((m) => m.type.name), ['italic']);
  assert.throws(() => tool.run({ find: 'Stream', replace: 'Creek', match_case: true }), /wasn’t found/);
  assert.equal(tool.run({ find: 'stream', replace: 'creek', para: 1 }), 'Replaced 2 matches.');
  assert.equal(e.node(2).textContent, 'stream notes', 'only inside ¶1');
  assert.throws(() => tool.run({ find: 'glacier', replace: 'x' }), /“glacier” wasn’t found/);
  // One exact passage (what replace_text did), and a deletion.
  assert.equal(e.edit([{ op: 'replace', find: 'a stream bank', with: 'the bank', all: false }, { op: 'replace', find: ' notes', with: '' }]), '2 edits made. Replaced 1 match. Replaced 1 match.');
  assert.deepEqual(e.lines().slice(1, 3), ['H2 stream', '• the bank']);
});

test('insert and delete by ¶ number or heading; a list item goes whole; numbers stay the ones that were read', () => {
  const e = editor(ESSAY());
  const out = e.edit([
    { op: 'delete', para: 2 },
    { op: 'insert', after: 5, text: 'Storms do the same.\n- Trees fall' },
    { op: 'rewrite', para: 9, text: 'Still water drops its load.' },
    { op: 'delete', para: 6 },
    { op: 'insert', section: 'Deposition', text: 'Deltas form at the mouth.' },
    { op: 'insert', at: 'start', text: '# Notes' }
  ]);
  assert.equal(e.s.steps, 1, 'one undo step for all six');
  assert.match(out, /^6 edits made\. Deleted ¶2\. Inserted 2 blocks after ¶5\. Rewrote ¶9\. Deleted ¶6\. Inserted 1 block at the end of “Deposition”\. Inserted 1 block at the start\.$/);
  assert.deepEqual(e.lines(), ['H1 Notes', 'H1 Rivers', 'H2 Erosion', 'Water wears rock away slowly.', 'Floods move the most sediment.', 'Storms do the same.', '• Trees fall', '• Beds deepen', 'H2 Deposition', 'Still water drops its load.', 'A river is never the same twice.', 'Deltas form at the mouth.']);
  // A paragraph an earlier edit removed can't be edited after it: that edit fails, the others stay.
  const f = editor(ESSAY());
  assert.match(f.edit([{ op: 'delete', para: 4 }, { op: 'rewrite', para: 4, text: 'x' }, { op: 'join', para: 9 }]), /^1 of 3 edits made, 2 failed[\s\S]*Edit 2 \(rewrite\) FAILED: ¶4 \(para\) was removed by an earlier edit[\s\S]*Edit 3 \(join\) FAILED/);
  assert.equal(f.lines().length, 9);
  // Restyled, then rewritten, in one list: still the same paragraph.
  assert.match(f.edit([{ op: 'style', para: 2, style: 'heading2' }, { op: 'rewrite', para: 2, text: 'How rivers shape land' }, { op: 'style', para: 2, italic: true }]), /^3 edits made/);
  assert.equal(f.lines()[1], 'H2 How rivers shape land');
  assert.equal(f.node(2).attrs.origin, 'p2');
  // Joining two paragraphs.
  const g = editor([P('First half'), P('second half.')]);
  g.edit([{ op: 'join', para: 1 }]);
  assert.deepEqual(g.lines(), ['First half second half.']);
});

test('what can’t be done is said, and a list that all fails changes nothing', () => {
  const e = editor(ESSAY());
  assert.throws(() => e.edit([{ op: 'rewrite', para: 40, text: 'x' }]), /Nothing was changed\.\nEdit 1 \(rewrite\) FAILED: there is no ¶40: the document has ¶1–¶10\./);
  assert.throws(() => e.edit([{ op: 'style', section: 'Glaciers', bold: true }]), /there is no heading “Glaciers” \(headings: “Rivers”, “Erosion”, “Deposition”\)/);
  assert.throws(() => e.edit([{ op: 'paint', para: 1 }]), /there is no edit “paint” \(rewrite, insert, delete, join, style, replace\)/);
  assert.throws(() => e.edit([]), /Give a list of edits/);
  assert.equal(e.s.steps, 0);
  // Deleting everything leaves an empty paragraph, not an empty document.
  e.edit([{ op: 'delete', para: 1, to: 10 }]);
  assert.deepEqual(e.lines(), ['']);
  // Into an empty document: the empty line is taken by the text.
  e.edit([{ op: 'insert', at: 'end', text: 'Fresh start.' }]);
  assert.deepEqual(e.lines(), ['Fresh start.']);
});

test('a pipeline step saved before the batch edits still makes the same change', () => {
  const e = editor(ESSAY());
  const run = (tool, input) => {
    const now = B.currentAction(tool, input);
    assert.equal(now.tool, 'apply_edits');
    return String(e.tools.find((t) => t.name === now.tool).run(now.input));
  };
  assert.match(run('format_paragraphs', { quote: 'Water wears', through_quote: 'Floods move', line_spacing: 2, align: 'justify' }), /Styled 2 paragraphs/);
  assert.deepEqual([e.node(4).attrs.lineHeight, e.node(5).attrs.textAlign, e.node(2).attrs.textAlign], ['2', 'justify', null]);
  assert.match(run('format_paragraphs', { all_body: true, first_line_indent: 0.5 }), /Styled 5 paragraphs/);
  assert.match(run('format_text', { quote: 'most sediment', bold: true, heading: 0, align: 'center' }), /Styled 1 paragraph/);
  assert.equal(e.node(5).attrs.textAlign, 'center');
  assert.deepEqual(e.node(5).child(1).marks.map((m) => m.type.name), ['bold'], 'bold on the quoted words only');
  assert.equal(e.node(5).child(0).marks.length, 0);
  assert.match(run('join_paragraphs', { quote: 'Water wears' }), /Joined ¶4/);
  assert.match(run('delete_text', { quote: ' slowly' }), /Replaced 1 match/);
  assert.match(run('delete_text', { quote: 'Slow water', whole_paragraphs: true }), /Deleted ¶8/);
  assert.ok(!e.lines().some((l) => /Slow water/.test(l)));
  assert.deepEqual(B.currentAction('set_cells', { start: 'B2', rows: [[1, 2]], sheet: 'Q1' }), { tool: 'set_range', input: { range: 'B2', values: [[1, 2]], sheet: 'Q1' } });
  assert.deepEqual(B.currentAction('add_slide', { layout: 'title', title: 'x' }, ['apply_edits', 'check_design']), { tool: 'apply_edits', input: { edits: [{ layout: 'title', title: 'x', op: 'add_slide' }] } });
  assert.deepEqual(B.currentAction('rough_cut', { keep: 3 }, ['rough_cut', 'apply_edits']), { tool: 'rough_cut', input: { keep: 3 } });
});

// ---------- With the Word file it came from ----------
/** A schema for whatever a document's JSON holds: its node, mark and attribute names, nothing more (the test's stand-in for the editor's). */
function schemaFor(json) {
  const nodes = { doc: { content: 'block+' }, text: { group: 'inline' } };
  const marks = {};
  const INLINE = new Set();
  const seen = (n, parent) => {
    if (n.type === 'text') {
      for (const m of n.marks || []) marks[m.type] = { attrs: { ...(marks[m.type]?.attrs || {}), ...Object.fromEntries(Object.keys(m.attrs || {}).map((k) => [k, { default: null }])) } };
      return;
    }
    if (parent && (parent.content || []).some((c) => c.type === 'text')) INLINE.add(n.type);
    if (n.type !== 'doc') nodes[n.type] = { attrs: { ...(nodes[n.type]?.attrs || {}), ...Object.fromEntries(Object.keys(n.attrs || {}).map((k) => [k, { default: null }])) }, kids: nodes[n.type]?.kids || !!n.content?.length };
    for (const c of n.content || []) seen(c, n);
  };
  seen(json, null);
  for (const [name, spec] of Object.entries(nodes)) {
    if (name === 'doc' || name === 'text') continue;
    const text = name === 'paragraph' || name === 'heading';
    const inline = INLINE.has(name) && !text;
    nodes[name] = { attrs: spec.attrs, ...(inline ? { group: 'inline', inline: true, atom: true } : { group: 'block', ...(text ? { content: 'inline*' } : spec.kids ? { content: 'block+' } : { atom: true }) }) };
  }
  return new B.Schema({ nodes, marks });
}

test('batch edits to a Word document are saved into the file it came from: only the edited paragraphs change', async () => {
  const { IMPORT, PATCH, EXPORT } = await loadDoc();
  const bytes = await wordReport();
  const d = await IMPORT.docxToDoc(bytes);
  const sch = schemaFor(htmlToJson(d.html));
  let state = B.EditorState.create({ schema: sch, doc: sch.nodeFromJSON(htmlToJson(d.html)) });
  // (As in the app: the document as the editor holds it when the file is opened.)
  const base = { source: d.source, json: state.doc.toJSON(), meta: JSON.parse(JSON.stringify(d.meta)) };
  const blocks = B.blocksOf(state.doc);
  const body = blocks.find((b) => b.node.type.name === 'paragraph' && !b.item && b.node.textContent.length > 40 && b.top.node === b.node);
  const word = body.node.textContent.split(' ').find((w) => /^[a-z]{5,}$/.test(w));
  const other = blocks.find((b) => b !== body && b.node.isTextblock && b.top.node === b.node && b.node.textContent.includes(' ') && !b.node.textContent.includes(word));
  const ctx = { state: () => state, dispatch: (tr) => (state = state.apply(tr)), parse: () => { throw new Error('not used'); }, findQuote: () => null };
  const out = B.applyDocEdits(ctx, [
    { op: 'rewrite', para: other.n, text: 'Rewritten by the batch edit.' },
    { op: 'replace', find: word, with: 'REPLACED', para: body.n },
    { op: 'style', para: body.n, italic: true }
  ]);
  assert.match(out, /^3 edits made\. Rewrote ¶\d+\. Replaced \d+ match(es)?\. Styled 1 paragraph\.$/);
  let whole = false;
  const saved = await PATCH.saveDocx(base, state.doc.toJSON(), d.meta, 'Test', (j, m, t) => {
    if (!String(j.content?.[0]?.content?.[0]?.text || '').startsWith('\uE000')) whole = true;
    return EXPORT.jsonToDocx(j, m, t);
  });
  assert.equal(whole, false, 'patched into the original file, not written whole');
  const was = await partsOf(bytes);
  const now = await partsOf(saved);
  assert.deepEqual(Object.keys(now).filter((k) => now[k] !== was[k]), ['word/document.xml'], 'every other part of the file is as it was');
  const xml = now['word/document.xml'];
  assert.match(xml, /Rewritten by the batch edit\./);
  assert.match(xml, /REPLACED/);
  // The paragraphs that weren't edited are the very text they were.
  const paras = (x) => x.match(/<w:p[ >][\s\S]*?<\/w:p>/g) || [];
  const kept = paras(was['word/document.xml']).filter((p) => paras(xml).includes(p)).length;
  assert.ok(kept >= paras(was['word/document.xml']).length - 2, `only the two edited paragraphs differ (${kept} of ${paras(was['word/document.xml']).length} kept)`);
});
