// Comments and replies, the whole path with a real browser: an MCP client → the bridge → the service → Kea's own
// window, against stand-in social pages and stand-in APIs on this PC. No real site, account or post.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { scratch, cleanup, site, testService, mcpClient } from './helpers.mjs';

const require = createRequire(import.meta.url);
const { find } = require('../service/core/chrome.cjs');
const bridge = require('../plugin/server/bridge.cjs');
const has = !!find();

const idOf = (text, who) => {
  const m = new RegExp(`^\\s*(c[0-9a-f]{7}(?:-\\d+)?|yt-\\S+|ig-\\S+) · ${who}\\b`, 'm').exec(text);
  assert.ok(m, `${who} in:\n${text}`);
  return m[1];
};

test('comments and replies, with one approval for a batch', { skip: !has && 'no Chrome or Edge on this PC', timeout: 240_000 }, async (t) => {
  const home = scratch('social');
  const web = await site();
  const answers = { batch: null, secret: null };
  const svc = await testService({ home, replyGapMs: 1500, apis: { youtube: `${web.url}/api/youtube`, instagram: `${web.url}/api/meta` }, prompts: { approveBatch: (q) => (typeof answers.batch === 'function' ? answers.batch(q) : answers.batch), secret: () => answers.secret } });
  let elicitAnswer = 'cancel';
  const mcp = await mcpClient({ home, elicit: (m, p) => (typeof elicitAnswer === 'function' ? elicitAnswer(m, p) : elicitAnswer) });
  const plain = await mcpClient({ home }); // a client with no elicitation: Kea's own window asks
  t.after(async () => {
    await mcp.close();
    await plain.close();
    await svc.stop();
    await web.close();
    cleanup(home);
  });
  const T1 = 'It’s Port Isaac, in Cornwall. Thanks for watching!';
  const T2 = 'Second, actually.';
  const T3 = 'A Sony a6400 with the kit lens.';
  let sam, dee, mo;

  await t.test('comments: a studio’s list, each with who, what, when and an id', async () => {
    const { tools } = await mcp.request('tools/list');
    for (const n of ['comments', 'approve_batch', 'reply', 'connect_api']) assert.ok(tools.find((x) => x.name === n), n);
    const r = await mcp.call('comments', { url: `${web.url}/social/studio` });
    assert.ok(!r.isError, r.text);
    assert.match(r.text, /<page tab="\d+" url="http:\/\/127\.0\.0\.1:\d+\/social\/studio"/);
    assert.match(r.text, /c[0-9a-f]{7} · Sam Rivers · 2 days ago\n  Where is this harbour\?/);
    assert.match(r.text, /4 comments, read from the page in Kea’s window, by YouTube’s comment list\./);
    sam = idOf(r.text, 'Sam Rivers');
    dee = idOf(r.text, 'Dee');
    mo = idOf(r.text, 'Mo');
    assert.notEqual(mo, idOf(r.text, 'Lee'), 'the same words from two people are two comments');
    // (The same page read again gives the same ids.)
    const again = await mcp.call('comments', {});
    assert.equal(idOf(again.text, 'Sam Rivers'), sam);
  });

  await t.test('nothing approved: a reply is refused', async () => {
    const r = await mcp.call('reply', { to: sam, text: T1 });
    assert.ok(r.isError);
    assert.match(r.text, /Not sent: the person hasn’t approved a reply to this comment/);
    assert.deepEqual(web.hits.replies, []);
  });

  await t.test('nobody there to answer: nothing is approved and nothing is sent', async () => {
    elicitAnswer = 'cancel'; // what a run with no person gives back
    let r = await mcp.call('approve_batch', { items: [{ to: sam, text: T1 }] });
    assert.ok(r.isError);
    assert.match(r.text, /Nobody answered, so nothing is approved/);
    r = await mcp.call('reply', { to: sam, text: T1 });
    assert.ok(r.isError);
    assert.deepEqual(web.hits.replies, []);
  });

  await t.test('a batch of three: one question, a tick each; the person approves two', async () => {
    const before = mcp.elicited.length;
    elicitAnswer = () => ({ action: 'accept', content: { send_1: true, send_2: false, send_3: true } });
    const r = await mcp.call('approve_batch', { items: [{ to: sam, text: T1 }, { to: mo, text: T2 }, { to: dee, text: T3 }] });
    assert.ok(!r.isError, r.text);
    assert.equal(mcp.elicited.length, before + 1, 'one question for the three');
    const q = mcp.elicited.at(-1);
    assert.match(q.message, /Claude drafted 3 messages for other people to see/);
    assert.match(q.message, /1\. Reply on 127\.0\.0\.1:\d+ to Sam Rivers, who wrote “Where is this harbour\?”\n {3}“It’s Port Isaac, in Cornwall\. Thanks for watching!”/);
    assert.match(q.message, /3\. Reply on 127\.0\.0\.1:\d+ to Dee, who wrote “What camera did you use\?”/);
    assert.deepEqual(Object.keys(q.requestedSchema.properties), ['send_1', 'send_2', 'send_3']);
    assert.equal(q.requestedSchema.properties.send_2.type, 'boolean');
    assert.match(q.requestedSchema.properties.send_2.description, /Second, actually\./);
    assert.match(r.text, /The person approved 2 of 3: draft 1, draft 3\./);
    assert.match(r.text, /Not approved: draft 2\./);
    console.log(`--- the question the person saw ---\n${q.message}\n--- the form ---\n${JSON.stringify(q.requestedSchema.properties, null, 1)}\n--- their answer ---\n{"send_1":true,"send_2":false,"send_3":true}\n--- what Claude was told ---\n${r.text}`);
  });

  await t.test('only the two approved replies are posted; the unapproved one and a changed text are refused', async () => {
    let r = await mcp.call('reply', { to: sam, text: T1 });
    assert.ok(!r.isError, r.text);
    assert.match(r.text, /Sent in Kea’s window: “Reply” pressed, and the site took the reply to Sam Rivers\./);
    assert.match(r.text, /You replied\./);
    r = await mcp.call('reply', { to: mo, text: T2 });
    assert.ok(r.isError, 'the one the person left unticked');
    assert.match(r.text, /Not sent/);
    r = await mcp.call('reply', { to: dee, text: 'A Sony a6400 with the kit lens. Subscribe for more!' });
    assert.ok(r.isError, 'the approved text, changed');
    assert.match(r.text, /this isn’t the text the person approved for this comment\. They approved: “A Sony a6400 with the kit lens\.”/);
    r = await mcp.call('reply', { to: sam, text: T3 });
    assert.ok(r.isError, 'an approved text, on another comment');
    assert.equal(web.hits.replies.length, 1);
    r = await mcp.call('reply', { to: dee, text: T3 });
    assert.ok(!r.isError, r.text);
    // (The site put "@Dee " in the box itself; the approved text follows it unchanged.)
    assert.deepEqual(web.hits.replies.map((x) => [x.to, x.text]), [['k1', T1], ['k2', `@Dee ${T3}`]]);
    assert.ok(web.hits.replies[1].at - web.hits.replies[0].at >= 1400, 'one at a time, with a pause between');
    r = await mcp.call('reply', { to: sam, text: T1 });
    assert.ok(r.isError, 'an approval is used once');
    assert.equal(web.hits.replies.length, 2);
    console.log(`--- what the stand-in site received ---\n${JSON.stringify(web.hits.replies.map((x) => ({ to: x.to, text: x.text })), null, 1)}`);
  });

  await t.test('a page Kea doesn’t know: comments told apart by their Reply buttons; Kea’s own window asks', async () => {
    web.hits.replies.length = 0;
    let r = await plain.call('comments', { url: `${web.url}/social/feed` });
    assert.match(r.text, /c[0-9a-f]{7} · robin · 5h\n  Love this reel/);
    assert.match(r.text, /2 comments, read from the page in Kea’s window, by the Reply buttons on the page\./);
    const casey = idOf(r.text, 'casey\\.w');
    const robin = idOf(r.text, 'robin');
    answers.batch = (q) => q.items.map((it) => /casey/.test(it.heading));
    r = await plain.call('approve_batch', { items: [{ to: robin, text: 'Thank you!' }, { to: casey, text: 'It is. Good eye.' }] });
    assert.equal(svc.asked.approveBatch.length, 1);
    assert.deepEqual(svc.asked.approveBatch[0].items[1], { heading: 'Reply on 127.0.0.1:' + new URL(web.url).port + ' to casey.w, who wrote “Is that Port Isaac?”', text: 'It is. Good eye.' });
    assert.match(r.text, /approved 1 of 2: draft 2/);
    r = await plain.call('reply', { to: robin, text: 'Thank you!' });
    assert.ok(r.isError);
    r = await plain.call('reply', { to: casey, text: 'It is. Good eye.' });
    assert.ok(!r.isError, r.text);
    assert.match(r.text, /“Post” pressed/);
    assert.deepEqual(web.hits.replies.map((x) => [x.to, x.text.trim()]), [['f2', '@casey.w It is. Good eye.']]);
    // (The window closed with no answer: nothing approved.)
    answers.batch = null;
    r = await plain.call('approve_batch', { items: [{ to: robin, text: 'Thank you!' }] });
    assert.ok(r.isError);
    assert.match(r.text, /Nobody answered/);
  });

  await t.test('a message box: the approved text goes through the Send button once; any other text asks as before', async () => {
    const where = new URL(web.url).host;
    await mcp.call('open', { url: `${web.url}/social/inbox` });
    elicitAnswer = () => ({ action: 'accept', content: { send_1: true } });
    let r = await mcp.call('approve_batch', { items: [{ site: 'instagram', where: 'Robin’s message', text: 'x' }] });
    assert.ok(r.isError, 'a site is an address');
    r = await mcp.call('approve_batch', { items: [{ site: where, where: 'answer to Robin’s message about prints', text: 'Yes, from Monday.' }] });
    assert.match(mcp.elicited.at(-1).message, /1\. On 127\.0\.0\.1:\d+: answer to Robin’s message about prints\n {3}“Yes, from Monday\.”/);
    const asked = mcp.elicited.length;
    // (Another text in the box: the person is asked about that one message, and says no.)
    elicitAnswer = 'decline';
    await mcp.call('type', { target: 'Message', text: 'Yes, from Monday. Use code KEA10!' });
    r = await mcp.call('click', { target: 'Send' });
    assert.ok(r.isError);
    assert.equal(mcp.elicited.length, asked + 1);
    assert.deepEqual(web.hits.dms, []);
    await mcp.call('type', { target: 'Message', text: 'Yes, from Monday.' });
    r = await mcp.call('click', { target: 'Send' });
    assert.ok(!r.isError, r.text);
    assert.equal(mcp.elicited.length, asked + 1, 'no second question for the approved text');
    assert.deepEqual(web.hits.dms, ['Yes, from Monday.']);
    // (Once: the same text again is a new message.)
    await mcp.call('type', { target: 'Message', text: 'Yes, from Monday.' });
    r = await mcp.call('click', { target: 'Send' });
    assert.ok(r.isError);
    assert.deepEqual(web.hits.dms, ['Yes, from Monday.']);
  });

  await t.test('a connected API is used and named; the key never reaches Claude', async () => {
    answers.secret = 'bad-key-0000';
    let r = await mcp.call('connect_api', { service: 'youtube' });
    assert.ok(r.isError);
    assert.match(r.text, /turned that YouTube Data API key down/);
    assert.deepEqual(svc.vault.sites(), []);
    answers.secret = 'good-youtube-key-7731';
    r = await mcp.call('connect_api', { service: 'youtube' });
    assert.match(r.text, /Connected: the YouTube Data API accepted/);
    assert.match(svc.asked.secret[0].what, /YouTube Data API key/);
    r = await mcp.call('comments', { url: 'https://www.youtube.com/watch?v=abcdefghijk' });
    assert.match(r.text, /yt-Ugx1 · @samrivers · 2026-12-28\n  Where is this harbour\?\n  yt-Ugx1\.r1 · @dee/);
    assert.match(r.text, /read through the YouTube Data API/);
    assert.ok(web.hits.api.some((h) => h.path === '/api/youtube/commentThreads' && h.key === 'good-youtube-key-7731'));

    answers.secret = 'good-meta-token-4410';
    r = await mcp.call('connect_api', { service: 'instagram' });
    assert.match(r.text, /Connected: Meta’s Graph API accepted/);
    r = await mcp.call('comments', { site: 'instagram' });
    assert.match(r.text, /ig-C1 · robin · 2026-12-29 · on “Harbour at nine”\n  Love this reel/);
    assert.match(r.text, /read through Meta’s Graph API/);
    r = await mcp.call('reply', { to: 'ig-C1', text: 'Thank you, Robin!' });
    assert.ok(r.isError, 'the API route needs the approval too');
    assert.ok(!web.hits.api.some((h) => h.method === 'POST'));
    elicitAnswer = () => ({ action: 'accept', content: { send_1: true } });
    await mcp.call('approve_batch', { items: [{ to: 'ig-C1', text: 'Thank you, Robin!' }] });
    r = await mcp.call('reply', { to: 'ig-C1', text: 'Thank you, Robin!' });
    assert.match(r.text, /Sent through Meta’s Graph API/);
    assert.deepEqual(web.hits.api.filter((h) => h.method === 'POST').map((h) => [h.path, h.message]), [['/api/meta/C1/replies', 'Thank you, Robin!']]);

    const all = [...mcp.seen, ...plain.seen].join('\n');
    for (const k of ['good-youtube-key-7731', 'good-meta-token-4410', 'bad-key-0000']) assert.ok(!all.includes(k), 'no key in anything the server sent');
    r = await mcp.call('connect_api', { service: 'youtube', remove: true });
    assert.match(r.text, /forgot/);
    r = await mcp.call('comments', { url: `${web.url}/social/studio` });
    assert.match(r.text, /by YouTube’s comment list/);
  });

  await t.test('a plugin from before the ticks: one yes or no for the whole batch', async () => {
    const asked = [];
    process.env.KEA_HOME = home;
    const old = await bridge.tryConnect({ elicitation: true }, async (method, params) => (asked.push(params), { action: 'accept' }));
    try {
      const r = await mcp.call('comments', { url: `${web.url}/social/studio` });
      const lee = idOf(r.text, 'Lee');
      const res = await old.request('tools/call', { name: 'approve_batch', arguments: { items: [{ to: lee, text: 'Welcome!' }] } });
      assert.equal(asked[0].schema, undefined);
      assert.match(asked[0].message, /Kea sends them exactly as written, one at a time\.[\s\S]*Send all of them\?$/);
      assert.match(res.content[0].text, /approved 1 of 1/);
    } finally {
      old.close();
    }
  });
});
