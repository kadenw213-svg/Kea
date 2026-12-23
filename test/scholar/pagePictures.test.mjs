// Kea 0.139: a class page that is mostly a picture (a schedule or due-date table posted as an image) gives the scan its
// biggest pictures, so nothing posted only as an image is missed. Only when needed (owner's choice).
// Run: node --test test/scholar/pagePictures.test.mjs
// - pick(): page measurements in → which pictures go with the result (big content pictures only, where the page or its
//   content frame has little text or the picture fills it; never logos, icons, avatars, banners or tracking pixels; at
//   most 3, biggest first, each address once);
// - the MCP result: the page's JSON as text (with the note saying which pictures came) then image blocks
//   { type: 'image', data, mimeType }; the same for Kea's direct runs as Anthropic picture blocks;
// - d2l_open and page_click ask the browser for pictures only for a caller that can show them, with the setting on,
//   and only from the class site (or its school, or its file server).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electron = require('../worker/electronStub.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-pictures-test-'));
electron._paths.userData = dir;
electron._paths.appData = dir;
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const P = require('../../packs/school/main/pagePictures.cjs');
const settings = require('../../electron/core/settings.cjs');
const browser = require('../../packs/school/main/browser.cjs');
const mcp = require('../../packs/school/main/mcp.cjs');

const img = (src, w, h, extra = {}) => ({ src, w, h, nw: w * 2, nh: h * 2, alt: '', hint: '', chrome: false, shown: true, ...extra });
const SCHEDULE = 'https://d2l.school.edu/content/enforced/123-BIO1112/Week%209%20schedule.png';

test('a page that is mostly one big picture: that picture, and not the logo or the avatar beside it', () => {
  const page = {
    textChars: 120,
    pageArea: 1280 * 1600,
    images: [img(SCHEDULE, 900, 1100), img('https://d2l.school.edu/d2l/img/school-logo.png', 320, 210), img('https://d2l.school.edu/d2l/api/lp/1.0/profile/avatar.jpg', 320, 320), img('https://d2l.school.edu/x/photo.jpg', 64, 64)]
  };
  const got = P.pick([page]);
  assert.deepEqual(got.map((p) => p.src), [SCHEDULE]);
  assert.equal(got[0].w, 900);
});

test('a page with plenty of its own text and a small picture: nothing (the text already has it)', () => {
  const page = { textChars: 6000, pageArea: 1280 * 4000, images: [img('https://d2l.school.edu/content/diagram.png', 400, 300)] };
  assert.deepEqual(P.pick([page]), []);
});

test('…but a picture that fills most of a page counts even with some text around it', () => {
  const page = { textChars: 900, pageArea: 1280 * 1400, images: [img(SCHEDULE, 1200, 1000)] };
  assert.equal(P.pick([page]).length, 1);
});

test('the class page itself has menus and text, its content frame is one picture: the frame’s picture', () => {
  const shell = { frame: 'https://d2l.school.edu/d2l/le/content/123/viewContent/9/View', textChars: 2500, pageArea: 1280 * 3000, images: [img('https://d2l.school.edu/d2l/img/banner.jpg', 1200, 200)] };
  const frame = { frame: 'https://d2l.school.edu/content/enforced/123/topic.html', textChars: 40, pageArea: 1000 * 1300, images: [img(SCHEDULE, 980, 1250)] };
  const got = P.pick([shell, frame]);
  assert.deepEqual(got.map((p) => [p.src, p.frame]), [[SCHEDULE, frame.frame]]);
});

test('never furniture: icons, logos, avatars, banners, buttons, tracking pixels, hidden or menu pictures, strips', () => {
  const bad = [
    img('https://d2l.school.edu/icons/calendar-icon.png', 400, 400),
    img('https://d2l.school.edu/a.png', 400, 300, { alt: 'College logo' }),
    img('https://d2l.school.edu/b.png', 400, 300, { hint: 'd2l-user-avatar' }),
    img('https://d2l.school.edu/c.png', 400, 300, { chrome: true }),
    img('https://d2l.school.edu/d.png', 400, 300, { shown: false }),
    img('https://d2l.school.edu/pixel.gif', 400, 300),
    img('https://d2l.school.edu/e.gif', 400, 300, { nw: 1, nh: 1 }),
    img('https://d2l.school.edu/strip.png', 1600, 300),
    img('https://d2l.school.edu/small.png', 299, 400),
    img('https://d2l.school.edu/short.png', 400, 199),
    img('http://d2l.school.edu/plain-http.png', 600, 400),
    img('blob:https://d2l.school.edu/123', 600, 400),
    img('https://d2l.school.edu/hero-banner.jpg', 900, 400)
  ];
  for (const b of bad) assert.deepEqual(P.pick([{ textChars: 0, pageArea: 1e6, images: [b] }]), [], JSON.stringify(b));
  // (A picture in the page itself, as a data: address, is fine.)
  assert.equal(P.pick([{ textChars: 0, pageArea: 1e6, images: [img('data:image/png;base64,iVBORw0KGgo=', 600, 400)] }]).length, 1);
});

test('at most 3, biggest first, each address once', () => {
  const images = [1, 2, 3, 4, 5].map((n) => img(`https://d2l.school.edu/content/page-${n}.png`, 300 + n * 100, 400));
  images.push(img('https://d2l.school.edu/content/page-5.png', 800, 400));
  const got = P.pick([{ textChars: 10, pageArea: 1e7, images }]);
  assert.deepEqual(got.map((p) => p.src), ['https://d2l.school.edu/content/page-5.png', 'https://d2l.school.edu/content/page-4.png', 'https://d2l.school.edu/content/page-3.png']);
});

test('the note tells the AI to copy every date, point value and due time, as for scanned PDF pages', () => {
  const n = P.note([{ src: SCHEDULE }, { src: 'data:' }]);
  assert.match(n, /mostly a picture/);
  assert.match(n, /every date, point value, due time/);
  assert.match(n, /\[unreadable\]/);
  assert.ok(n.includes(SCHEDULE) && /a picture in the page/.test(n));
  assert.equal(P.note([]), '');
  // (And the tool description says the same.)
  assert.match(mcp.TOOLS.find((t) => t.name === 'd2l_open').description, /copy every date, point value and due time/);
});

test('MCP result: the page as text (no picture data in it), then image blocks', () => {
  const out = { pictures: P.note([{ src: SCHEDULE }]), __pictures: [{ src: SCHEDULE, data: 'QUJD', mimeType: 'image/jpeg' }], url: 'https://d2l.school.edu/x', title: 'Week 9', text: 'Schedule', links: [] };
  const content = mcp.toContent(out);
  assert.equal(content.length, 2);
  assert.equal(content[0].type, 'text');
  const json = JSON.parse(content[0].text);
  assert.equal(json.title, 'Week 9');
  assert.match(json.pictures, /mostly a picture/);
  assert.equal(json.__pictures, undefined);
  assert.ok(!content[0].text.includes('QUJD'));
  assert.deepEqual(content[1], { type: 'image', data: 'QUJD', mimeType: 'image/jpeg' });
  // A page with no pictures: one text block, as before.
  assert.deepEqual(mcp.toContent({ title: 'x' }), [{ type: 'text', text: JSON.stringify({ title: 'x' }, null, 1) }]);
  assert.deepEqual(mcp.toContent('plain'), [{ type: 'text', text: 'plain' }]);
  // Kea's direct runs: Anthropic picture blocks, shown once (direct.cjs turns them into a note afterwards).
  const d = mcp.forDirect(out);
  assert.equal(d.__content[1].type, 'image');
  assert.deepEqual(d.__content[1].source, { type: 'base64', media_type: 'image/jpeg', data: 'QUJD' });
  assert.equal(JSON.parse(d.__content[0].text).__pictures, undefined);
  assert.deepEqual(mcp.forDirect({ a: 1 }), { a: 1 });
});

test('pictures are asked for only by a caller that can show them, with the setting on, and only from the class site', async () => {
  const schoolInfo = browser.schoolInfo;
  const open = browser.open;
  const click = browser.click;
  const calls = [];
  browser.schoolInfo = () => ({ home: 'https://d2l.school.edu/d2l/home', host: 'd2l.school.edu' });
  browser.open = async (url, offset, opts) => (calls.push(['open', url, opts]), { url, title: 'T', text: '', links: [] });
  browser.click = async (label, nth, allowed, opts) => (calls.push(['click', label, opts]), { url: 'https://d2l.school.edu/y', title: 'T', text: '', links: [] });
  try {
    settings.set({ 'scholar.pagePictures': true });
    await mcp.callTool('d2l_open', { url: 'https://d2l.school.edu/d2l/le/content/1/viewContent/2/View' }, {});
    assert.deepEqual(calls.pop()[2], {}, 'a caller that shows only text gets no pictures');
    await mcp.callTool('d2l_open', { url: 'https://d2l.school.edu/d2l/le/content/1/viewContent/2/View' }, { pictures: true });
    const o = calls.pop()[2].pictures;
    assert.equal(typeof o.mayFetch, 'function');
    for (const ok of ['https://d2l.school.edu/content/enforced/1/a.png', 'https://files.school.edu/a.png', 'https://inst-fs-iad-prod.inscloudgate.net/files/x', 'data:image/png;base64,AAAA']) assert.equal(o.mayFetch(ok), true, ok);
    for (const bad of ['https://evil.example/a.png', 'http://d2l.school.edu/a.png', 'https://www.aleks.com/a.png', 'file:///C:/a.png', 'nonsense']) assert.equal(o.mayFetch(bad), false, bad);
    await mcp.callTool('page_click', { text: 'Week 9' }, { pictures: true });
    assert.ok(calls.pop()[2].pictures, 'page_click too');
    settings.set({ 'scholar.pagePictures': false });
    await mcp.callTool('d2l_open', { url: 'https://d2l.school.edu/d2l/le/content/1/viewContent/2/View' }, { pictures: true });
    assert.deepEqual(calls.pop()[2], {}, 'Advanced setting off: no pictures');
    // The run's own calls (the MCP server) ask for them.
    settings.set({ 'scholar.pagePictures': true });
    await mcp.runCalls({}, null)('d2l_open', { url: 'https://d2l.school.edu/d2l/le/content/1/viewContent/2/View' });
    assert.ok(calls.pop()[2].pictures);
  } finally {
    browser.schoolInfo = schoolInfo;
    browser.open = open;
    browser.click = click;
    settings.set({ 'scholar.pagePictures': null });
  }
});

test('a guide turn keeps its pictures within the relay size: extra pictures become a note', async () => {
  const { createRequire } = await import('node:module');
  const req = createRequire(import.meta.url);
  req('../worker/electronStub.cjs');
  const { capPictures } = req('../../packs/school/main/direct.cjs')._test;
  const pic = (n) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'x'.repeat(n) } });
  const results = [
    { type: 'tool_result', tool_use_id: 'a', content: [{ type: 'text', text: '{}' }, pic(600_000), pic(600_000)] },
    { type: 'tool_result', tool_use_id: 'b', content: [pic(400_000)] }
  ];
  capPictures(results);
  const kinds = results.flatMap((r) => r.content.map((b) => b.type));
  assert.deepEqual(kinds, ['text', 'image', 'text', 'image']);
});
