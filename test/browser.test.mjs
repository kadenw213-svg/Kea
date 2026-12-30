// The whole path with a real browser: an MCP client → the bridge → the service → Kea's own Chrome or Edge window,
// against a stand-in site on this PC. The window is kept off the screen. Skipped on a PC with no Chrome or Edge.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { scratch, cleanup, site, testService, mcpClient, sleep } from './helpers.mjs';

const require = createRequire(import.meta.url);
const { find } = require('../service/core/chrome.cjs');
const has = !!find();

test('Kea’s browser window through the MCP server', { skip: !has && 'no Chrome or Edge on this PC', timeout: 240_000 }, async (t) => {
  const home = scratch('browser');
  const web = await site();
  const answers = { signIn: null, approve: false };
  const svc = await testService({ home, prompts: { signIn: (q) => (typeof answers.signIn === 'function' ? answers.signIn(q) : answers.signIn), approve: () => answers.approve } });
  let elicitAnswer = 'decline';
  const mcp = await mcpClient({ home, elicit: () => elicitAnswer });
  const plain = await mcpClient({ home }); // a client with no elicitation: Kea's own prompt window is used
  t.after(async () => {
    await mcp.close();
    await plain.close();
    await svc.stop();
    await web.close();
    cleanup(home);
  });

  await t.test('the server says what it is and lists the tools', async () => {
    assert.equal(mcp.init.serverInfo.name, 'kea');
    assert.match(mcp.init.instructions, /sign_in/);
    const { tools } = await mcp.request('tools/list');
    for (const n of ['open', 'read', 'click', 'type', 'press', 'select', 'script', 'screenshot', 'tabs', 'close_tab', 'wait', 'sign_in', 'vault_list', 'show_window', 'upload']) assert.ok(tools.find((x) => x.name === n), n);
  });

  await t.test('open and read: text, controls, marked as the page’s', async () => {
    const r = await mcp.call('open', { url: web.url });
    assert.match(r.text, /<page tab="\d+" url="http:\/\/127\.0\.0\.1:\d+\/" title="Stand-in home">/);
    assert.match(r.text, /The harbour opens at nine\./);
    assert.match(r.text, /\d+ link “Sign in”/);
    assert.match(r.text, /\d+ button “Press me”/);
    const links = await mcp.call('read', { links: true, match: 'account' });
    assert.match(links.text, /Your account → http:\/\/127\.0\.0\.1:\d+\/account/);
    const hit = await mcp.call('read', { match: 'harbour' });
    assert.match(hit.text, /The harbour opens at nine/);
  });

  await t.test('the browser is not disguised and runs on Kea’s own profile', async () => {
    const r = await mcp.call('script', { code: 'navigator.webdriver + " " + navigator.userAgent' });
    assert.match(r.text, /^<page[^>]*>\ntrue Mozilla/m, 'navigator.webdriver is left as the browser reports it');
    assert.ok(fs.existsSync(path.join(home, 'Browser')), 'the profile is in Kea’s folder');
  });

  await t.test('click, type, select, press', async () => {
    let r = await mcp.call('click', { target: 'Press me' });
    assert.match(r.text, /Clicked “Press me”\./);
    assert.match(r.text, /Pressed 1 times/);
    r = await mcp.call('type', { target: 'Nickname', text: 'Robin' });
    assert.match(r.text, /Hello Robin/);
    r = await mcp.call('select', { target: 'Colour', option: 'blue' });
    assert.match(r.text, /Picked “Blue”/);
    assert.match(r.text, /Picked Blue/);
    // (Real keys into what has the keyboard.)
    await mcp.call('click', { target: 'Key box' });
    r = await mcp.call('press', { keys: 'Control+A' });
    assert.match(r.text, /Key Control\+a/i);
    r = await mcp.call('type', { text: 'typed with keys' });
    r = await mcp.call('script', { code: 'document.getElementById("keys").value' });
    assert.match(r.text, /typed with keys/);
    // (A search box's Enter is not a message to anyone: nobody is asked.)
    r = await mcp.call('type', { target: 'Search', text: 'compass', enter: true });
    assert.match(r.text, /Results for compass/);
    assert.equal(mcp.elicited.length, 0);
    r = await mcp.call('open', { url: 'back' });
    assert.match(r.text, /Stand-in site/);
  });

  await t.test('script, screenshot, wait', async () => {
    let r = await mcp.call('script', { code: 'const a = [...document.querySelectorAll("a")].length; return { links: a };' });
    assert.match(r.text, /"links": 4/);
    r = await mcp.call('script', { code: 'nope(' });
    assert.ok(r.isError);
    r = await mcp.call('screenshot');
    assert.equal(r.images.length, 1);
    assert.ok(r.images[0].data.length > 2000, 'a picture came back');
    await mcp.call('script', { code: 'setTimeout(() => { document.body.insertAdjacentHTML("beforeend", "<p>The ferry has arrived</p>") }, 1200); 1' });
    r = await mcp.call('wait', { for_text: 'ferry has arrived', seconds: 15 });
    assert.match(r.text, /“ferry has arrived” is on the page/);
  });

  await t.test('tabs: a link that opens a new tab, list, close', async () => {
    await mcp.call('click', { target: 'More (new tab)' });
    await sleep(1200);
    let r = await mcp.call('tabs');
    const m = /^(\d+): More · /m.exec(r.text);
    assert.ok(m, r.text);
    r = await mcp.call('read', { tab: Number(m[1]) });
    assert.match(r.text, /The second page\./);
    r = await mcp.call('close_tab', { tab: Number(m[1]) });
    assert.match(r.text, /Closed tab/);
    r = await mcp.call('tabs');
    assert.doesNotMatch(r.text, /More · /);
  });

  await t.test('sign_in: none saved, so the person is asked once; Kea types it and saves it', async () => {
    let r = await mcp.call('open', { url: `${web.url}/account` });
    assert.match(r.text, /This page asks for a sign-in: call sign_in\./);
    r = await mcp.call('vault_list');
    assert.match(r.text, /no saved sign-ins/);
    // (Claude can't type a password itself.)
    r = await mcp.call('type', { target: 'Password', text: 'guess' });
    assert.ok(r.isError);
    assert.match(r.text, /Call sign_in/);
    // (First a wrong one: the site turns it down, nothing is saved, the person is asked again.)
    let n = 0;
    answers.signIn = (q) => (++n === 1 ? { username: web.account.username, password: 'wrong-Passw0rd' } : { username: web.account.username, password: web.account.password });
    r = await mcp.call('sign_in');
    assert.equal(n, 2);
    assert.match(svc.asked.signIn[0].site, /^127\.0\.0\.1:\d+$/);
    assert.match(svc.asked.signIn[1].note, /didn’t accept/);
    assert.match(r.text, /Signed in to 127\.0\.0\.1:\d+: Kea typed the sign-in the person gave, and saved it/);
    assert.match(r.text, /Member number 7731/);
    // (The site shows the password back; Kea's answer hides it.)
    assert.match(r.text, /password=\[hidden\]/);
    r = await mcp.call('vault_list');
    assert.match(r.text, /^127\.0\.0\.1:\d+$/m);
    assert.doesNotMatch(r.text, /pat@example/);
    // (On disk: not in plain text.)
    const raw = fs.readFileSync(path.join(home, 'vault.bin'), 'latin1');
    assert.ok(!raw.includes(web.account.password));
  });

  await t.test('sign_in: the saved sign-in is typed with nobody asked', async () => {
    await mcp.call('open', { url: `${web.url}/logout` });
    const before = svc.asked.signIn.length;
    let r = await mcp.call('open', { url: `${web.url}/account` });
    assert.match(r.text, /call sign_in/);
    r = await mcp.call('sign_in');
    assert.equal(svc.asked.signIn.length, before, 'the person was not asked');
    assert.match(r.text, /Kea typed the saved sign-in/);
    assert.match(r.text, /Welcome back/);
    // (A script that reads the page still gets no password.)
    r = await mcp.call('script', { code: 'document.body.innerText' });
    assert.ok(!r.text.includes(web.account.password));
  });

  await t.test('sign_in: a saved sign-in is only for its own site', async () => {
    const other = await site({ account: { username: 'x', password: 'y' } });
    try {
      await mcp.call('open', { url: `${other.url}/login` });
      const before = svc.asked.signIn.length;
      answers.signIn = null; // the person closes the prompt
      const r = await mcp.call('sign_in');
      assert.equal(svc.asked.signIn.length, before + 1, 'another site: the person is asked, the saved one is not typed');
      assert.match(r.text, /closed Kea’s sign-in window/);
      assert.deepEqual(other.hits.logins, []);
    } finally {
      await other.close();
    }
  });

  await t.test('a purchase waits for the person: no means nothing is pressed', async () => {
    await mcp.call('open', { url: `${web.url}/shop` });
    elicitAnswer = 'decline';
    let r = await mcp.call('click', { target: 'Place order' });
    assert.ok(r.isError);
    assert.match(r.text, /did not approve/);
    assert.equal(web.hits.orders, 0);
    const q = mcp.elicited.at(-1);
    assert.match(q.message, /press “Place order” on 127\.0\.0\.1/);
    assert.match(q.message, /a purchase/);
    assert.match(q.message, /\$19\.99/);
    assert.deepEqual(q.requestedSchema, { type: 'object', properties: {} });
    // (The coupon button beside it is an ordinary click.)
    const asked = mcp.elicited.length;
    r = await mcp.call('click', { target: 'Apply' });
    assert.match(r.text, /Coupon applied/);
    assert.equal(mcp.elicited.length, asked);
  });

  await t.test('a purchase the person approves is pressed', async () => {
    await mcp.call('open', { url: `${web.url}/shop` });
    elicitAnswer = 'accept';
    const r = await mcp.call('click', { target: 'Place order' });
    assert.match(r.text, /Order placed/);
    assert.equal(web.hits.orders, 1);
  });

  await t.test('a message to someone waits for the person: the button, and Enter', async () => {
    await mcp.call('open', { url: `${web.url}/compose` });
    await mcp.call('type', { target: 'Message', text: 'See you at nine' });
    elicitAnswer = 'decline';
    let r = await mcp.call('click', { target: 'Send' });
    assert.ok(r.isError);
    assert.deepEqual(web.hits.sent, []);
    assert.match(mcp.elicited.at(-1).message, /a message or post that other people will see/);
    r = await mcp.call('type', { target: 'To', text: 'sam@example.test', enter: true });
    assert.ok(r.isError, 'Enter in the form is the Send button');
    assert.deepEqual(web.hits.sent, []);
    elicitAnswer = 'accept';
    r = await mcp.call('click', { target: 'Send' });
    assert.match(r.text, /Message sent/);
    assert.deepEqual(web.hits.sent, ['See you at nine']);
  });

  await t.test('a large delete waits for the person; a small one doesn’t; a click by its place is judged too', async () => {
    await mcp.call('open', { url: `${web.url}/danger` });
    elicitAnswer = 'decline';
    let r = await mcp.call('click', { target: 'Delete account' });
    assert.ok(r.isError);
    assert.equal(web.hits.deleted, 0);
    const at = await mcp.call('script', { code: 'const r = document.querySelector("button").getBoundingClientRect(); return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)]' });
    const [x, y] = JSON.parse(/\[[\s\d,]+\]/.exec(at.text)[0]);
    r = await mcp.call('click', { x, y });
    assert.ok(r.isError, 'a click on the same button by its place asks too');
    assert.equal(web.hits.deleted, 0);
    const asked = mcp.elicited.length;
    r = await mcp.call('click', { target: 'Remove note' });
    assert.match(r.text, /Note removed/);
    assert.equal(mcp.elicited.length, asked);
  });

  await t.test('a client with no elicitation: Kea’s own prompt asks', async () => {
    await plain.call('open', { url: `${web.url}/danger` });
    answers.approve = false;
    const before = svc.asked.approve.length;
    let r = await plain.call('click', { target: 'Delete account' });
    assert.ok(r.isError);
    assert.equal(svc.asked.approve.length, before + 1);
    assert.equal(svc.asked.approve.at(-1).kind, 'delete');
    assert.equal(web.hits.deleted, 0);
    answers.approve = true;
    r = await plain.call('click', { target: 'Delete account' });
    assert.match(r.text, /Account deleted/);
    assert.equal(web.hits.deleted, 1);
  });

  await t.test('page_markdown: the page’s main part as markdown', async () => {
    const r = await mcp.call('page_markdown', { url: `${web.url}/docs/setup` });
    assert.match(r.text, /^# Setup$/m);
    assert.match(r.text, /```\nnpm install thing\n```/);
    assert.match(r.text, /\| Key \| Value \|\n\| --- \| --- \|\n\| port \| 8080 \|/);
    assert.match(r.text, /\[Advanced\]\(http:\/\/127\.0\.0\.1:\d+\/docs\/setup\/advanced\)/);
    assert.doesNotMatch(r.text, /Footer words|Docs home/, 'menus and footers are left out');
    const home = await mcp.call('page_markdown', { url: `${web.url}/docs` });
    assert.match(home.text, /Start \*\*here\*\*\. See \[Setup\]/);
    assert.match(home.text, /- One\n- Two\n  - Nested/);
  });

  await t.test('crawl: links, depth, the sitemap, include and exclude, into a folder; going on later', async () => {
    web.hits.crawled = [];
    let r = await mcp.call('crawl', { url: `${web.url}/docs`, depth: 2, include: ['/docs'], exclude: ['/private'], pause_seconds: 0.5, max_pages: 3 });
    assert.match(r.text, /Crawled 3 pages of 127\.0\.0\.1 into /);
    const dir = /into (.+?) \(3 in the folder/.exec(r.text)[1];
    assert.ok(fs.existsSync(path.join(dir, '001-docs.md')));
    assert.match(fs.readFileSync(path.join(dir, '001-docs.md'), 'utf8'), /^---\nurl: http:\/\/127\.0\.0\.1:\d+\/docs\ntitle: "Guide"\n---\n\n# Guide/);
    assert.match(r.text, /more addresses are waiting/);
    r = await mcp.call('crawl', { url: `${web.url}/docs`, depth: 2, include: ['/docs'], exclude: ['/private'], pause_seconds: 0.5, folder: dir });
    assert.match(r.text, /Nothing is left to read/);
    const index = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
    const paths = index.pages.map((p) => new URL(p.url).pathname).sort();
    assert.deepEqual(paths, ['/docs', '/docs/orphan', '/docs/setup', '/docs/setup/advanced', '/docs/usage'], 'the sitemap’s page is in; too deep, excluded, off the include list and files are out');
    assert.equal(new Set(web.hits.crawled).size, web.hits.crawled.length, 'no page was read twice');
    assert.ok(!web.hits.crawled.includes('/docs/private/secret'));
  });

  // ---------- Uploading ----------
  // (Beside Kea's folder, not in it: Kea gives a page nothing from its own folder.)
  const media = scratch('media');
  t.after(() => cleanup(media));
  const clip = path.join(media, 'clip.mp4');
  const pic = path.join(media, 'cover.png');
  fs.writeFileSync(clip, crypto.randomBytes(300_000));
  fs.writeFileSync(pic, crypto.randomBytes(2048));

  await t.test('upload: a file box by its name; several boxes are listed; one file at a time where the box says so', async () => {
    await mcp.call('open', { url: `${web.url}/files` });
    let r = await mcp.call('upload', { files: [clip], target: 'Attachment' });
    assert.ok(!r.isError, r.text);
    assert.match(r.text, /Gave the page “clip\.mp4” \(300 KB\) through “Attachment”/);
    assert.match(r.text, /Picked: clip\.mp4 \(300000 bytes\)/);
    r = await mcp.call('upload', { files: [pic] });
    assert.ok(r.isError);
    assert.match(r.text, /2 file boxes[\s\S]*2 “Photos” takes image\/\* \(several files\)/);
    r = await mcp.call('upload', { files: [pic, clip], input: 2 });
    assert.match(r.text, /Picked: cover\.png \(2048 bytes\), clip\.mp4 \(300000 bytes\)/);
    r = await mcp.call('upload', { files: [pic, clip], input: 1 });
    assert.ok(r.isError);
    assert.match(r.text, /one file at a time/);
  });

  await t.test('upload: a button that opens the file chooser, and the page’s hidden file box', async () => {
    await mcp.call('open', { url: `${web.url}/chooser` });
    let r = await mcp.call('upload', { files: [pic], target: 'Select files' });
    assert.ok(!r.isError, r.text);
    assert.match(r.text, /through “Select files”/);
    assert.match(r.text, /Picked: cover\.png \(2048 bytes\)/);
    r = await mcp.call('upload', { files: [clip] });
    assert.match(r.text, /through its file box/);
    assert.match(r.text, /Picked: clip\.mp4/);
    r = await mcp.call('upload', { files: [clip], target: 'Help' });
    assert.ok(r.isError);
    assert.match(r.text, /opened no file chooser/);
    // (The chooser is only taken during the call: afterwards a person's own click gets Windows' chooser again.)
    assert.equal(svc.browser.tabs().some((x) => x.chooser), false);
  });

  await t.test('upload: what is never given to a page', async () => {
    fs.writeFileSync(path.join(home, 'secret-copy.txt'), 'x');
    let r = await mcp.call('upload', { files: [path.join(home, 'secret-copy.txt')] });
    assert.ok(r.isError);
    assert.match(r.text, /doesn’t give a website a file from its own folder/);
    r = await mcp.call('upload', { files: ['clip.mp4'] });
    assert.match(r.text, /isn’t a full path/);
    r = await mcp.call('upload', { files: [path.join(media, 'nothing.mp4')] });
    assert.match(r.text, /There is no file at/);
  });

  await t.test('a studio: the video goes up and a draft is saved with nobody asked; Publish and Share wait for the person', async () => {
    await mcp.call('open', { url: `${web.url}/studio` });
    const asked = mcp.elicited.length;
    let r = await mcp.call('upload', { files: [clip], target: 'Select files' });
    assert.ok(!r.isError, r.text);
    r = await mcp.call('wait', { for_text: 'Upload complete', seconds: 20 });
    assert.match(r.text, /Upload complete: clip\.mp4/);
    assert.deepEqual(web.hits.uploads, [{ name: 'clip.mp4', size: 300000, sha: crypto.createHash('sha256').update(fs.readFileSync(clip)).digest('hex') }], 'the site received the file’s own bytes');
    await mcp.call('type', { target: 'Title', text: 'Harbour at nine' });
    await mcp.call('select', { target: 'Visibility', option: 'Private' });
    r = await mcp.call('click', { target: 'Save draft' });
    assert.match(r.text, /Draft saved/);
    assert.deepEqual(web.hits.drafts, [{ file: 'clip.mp4', title: 'Harbour at nine', visibility: 'Private' }]);
    assert.equal(mcp.elicited.length, asked, 'uploading and saving a draft asked the person nothing');
    elicitAnswer = 'decline';
    r = await mcp.call('click', { target: 'Publish' });
    assert.ok(r.isError);
    assert.match(r.text, /did not approve/);
    assert.match(mcp.elicited.at(-1).message, /press “Publish”[\s\S]*other people will see/);
    r = await mcp.call('click', { target: 'Share' });
    assert.ok(r.isError, 'Share in the box a post is made in');
    r = await mcp.call('upload', { files: [clip], target: 'Publish' });
    assert.ok(r.isError);
    assert.match(r.text, /Press it with click/);
    assert.equal(web.hits.published + web.hits.shared, 0, 'nothing was published');
    assert.equal(mcp.elicited.length, asked + 2);
  });

  await t.test('show_window brings the window forward and sends it back', async () => {
    let r = await mcp.call('show_window', {});
    assert.match(r.text, /in front of the person/);
    assert.equal(svc.browser.isFront(), true);
    r = await mcp.call('show_window', { front: false });
    assert.equal(svc.browser.isFront(), false);
  });

  await t.test('the password never reached the MCP client', () => {
    const all = [...mcp.seen, ...plain.seen].join('\n');
    assert.ok(all.length > 5000);
    assert.ok(!all.includes(web.account.password), 'the saved password is in no message the server sent');
    assert.ok(!all.includes('wrong-Passw0rd'), 'nor is one the site turned down');
  });

  await t.test('the person closes Kea’s window: the next call starts it again', async () => {
    await svc.browser.stop();
    const r = await mcp.call('open', { url: web.url });
    assert.match(r.text, /Stand-in site/);
    // (Still signed in: the sign-in is in Kea's profile... a session cookie is not kept, so only the page is checked.)
  });
});
