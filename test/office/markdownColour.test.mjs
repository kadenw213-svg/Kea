// Colour and highlights in Markdown files and notebooks (src/editors/doc/markdown.ts, Kea 0.127): saved as
// <span style="color:#hex"> and <mark data-color="#hex">, read back as colour; any other HTML stays plain text.
//   node --test test/office/markdownColour.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markdownToHtml, jsonToMarkdown } from '../../src/editors/doc/markdown.ts';

test('colour and highlight come back as colour; other HTML is shown as text, never run', () => {
  const html = markdownToHtml('Some **<span style="color: #d93025">red bold</span>** and <mark data-color="#fde68a">marked</mark>. <script>x</script> <span style="color:red">named</span> <img src=x onerror=alert(1)>');
  assert.match(html, /<strong><span style="color: #d93025">red bold<\/span><\/strong>/);
  assert.match(html, /<mark data-color="#fde68a">marked<\/mark>/);
  assert.ok(!html.includes('<script>') && !html.includes('<img'), html);
  assert.ok(html.includes('&lt;script&gt;'));
});

test('a notebook with bold, colour and highlight round-trips through Markdown', () => {
  const doc = { type: 'doc', content: [{ type: 'paragraph', content: [
    { type: 'text', text: 'red bold', marks: [{ type: 'bold' }, { type: 'textStyle', attrs: { color: '#d93025' } }] },
    { type: 'text', text: ' and ' },
    { type: 'text', text: 'hi', marks: [{ type: 'highlight', attrs: { color: '#fde68a' } }] },
    { type: 'text', text: ' plain', marks: [{ type: 'textStyle', attrs: { color: 'javascript:1' } }] }
  ] }] };
  const md = jsonToMarkdown(doc);
  assert.equal(md, '**<span style="color: #d93025">red bold</span>** and <mark data-color="#fde68a">hi</mark> plain\n');
  const html = markdownToHtml(md);
  assert.match(html, /<strong><span style="color: #d93025">red bold<\/span><\/strong> and <mark data-color="#fde68a">hi<\/mark> plain/);
});

test('a colour the browser hands back as rgb() is saved as hex', () => {
  const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'red', marks: [{ type: 'textStyle', attrs: { color: 'rgb(217, 48, 37)' } }] }] }] };
  assert.equal(jsonToMarkdown(doc), '<span style="color: #d93025">red</span>\n');
});
