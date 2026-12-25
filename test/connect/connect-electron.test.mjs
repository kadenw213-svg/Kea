// The connect flow and the Kea browser in real windows, against the local stand-in service (fixtures/fakeService.cjs:
// a website with sign-in, sign-up, an emailed code or link, two-step sign-in with an authenticator, a "prove you're
// human" check, an API keys page, a page that stops answering, one that never arrives, and buttons that pay and
// delete; its API for the key check; a mailbox Kea can read; a sign-in provider). The engine is the scripted stand-in (fixtures/standinEngine.cjs): no AI, no real
// site, no real account, a throwaway data folder. fixtures/connectElectron.cjs plays the person for what only a
// person does.
//   node --test test/connect/connect-electron.test.mjs
// CONNECT_SHOTS=<folder> keeps a picture of the window at each step.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const exe = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const skip = !fs.existsSync(exe) ? 'Electron isn’t installed here' : process.env.KEA_SKIP_ELECTRON ? 'KEA_SKIP_ELECTRON is set' : false;

function scenarios(names) {
  return new Promise((resolve, reject) => {
    const e = { ...process.env };
    delete e.ELECTRON_RUN_AS_NODE;
    for (const k of ['KEA_CONNECT_STANDIN', 'KEA_CONNECT_FAKE_SITE', 'KEA_KEYCHECK_FAKE', 'CONNECT_SCRIPT', 'CONNECT_TRANSCRIPT']) delete e[k];
    const p = spawn(exe, [path.join(here, 'fixtures', 'connectElectron.cjs'), ...names], { cwd: root, env: e, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    const t = setTimeout(() => (p.kill(), reject(new Error(`Electron didn’t finish in time.\n${out}\n${err.slice(-2000)}`))), 200_000);
    p.on('exit', () => {
      clearTimeout(t);
      const by = {};
      for (const l of out.split(/\r?\n/)) if (l.startsWith('@@ ')) by[JSON.parse(l.slice(3)).scenario] = JSON.parse(l.slice(3));
      if (by.error) return reject(new Error(by.error.error));
      resolve(by);
    });
  });
}
const waitedOn = (r) => r.waited.map((w) => w.text.replace(/^Waiting for you: /, ''));

let ran = null;
// (Eight Electron copies at once, each with its own test site and data folder, to keep the wait short.)
const all = () => (ran ||= Promise.all([scenarios(['signup']), scenarios(['typed']), scenarios(['paid', 'plan', 'unknown', 'oauth']), scenarios(['slow']), scenarios(['twostep', 'pages']), scenarios(['front']), scenarios(['pay', 'frames']), scenarios(['price'])]).then((parts) => Object.assign({}, ...parts)));

test('no account: Kea makes one and enters the emailed code itself, the person only does the check, Kea makes the key and saves it', { skip, timeout: 300_000 }, async () => {
  const r = (await all()).signup;
  assert.deepEqual(r.result, { ok: true, route: 'agent', connection: 'ElevenLabs key', words: 'ElevenLabs is connected and the key works.' });
  // The account: made with the one thing Kea asked for (the email) and a password Kea made, kept in the vault.
  assert.deepEqual(r.lines.filter((l) => l.startsWith('ask:')), ['ask: Which email should Kea open your ElevenLabs account with?']);
  assert.deepEqual(r.account, { made: true, name: 'Sam Rivera' });
  assert.equal(r.vault.length, 1);
  assert.equal(r.vault[0].username, 'sam@example.test');
  assert.equal(r.vault[0].made, true);
  assert.equal(r.vaultMatchesSite, true, 'the password in the vault is the one the site has');
  assert.equal(r.passwordLength, 20);
  // What the person did: said they have no account, and did the check. Each with its one thing outlined. The code
  // the site emailed was read from their mailbox and typed by Kea: nobody was asked.
  assert.deepEqual(waitedOn(r), ['sign in to 127.0.0.1', 'do the “prove you’re human” check']);
  assert.equal(r.waited[0].line.button, 'I have no account: make one');
  assert.match(r.waited[0].outlined, /^FORM:/);
  assert.equal(r.waited[1].outlined, 'DIV:h-captcha');
  assert.equal(r.waited[1].line.kind, 'need');
  assert.match(r.waited[1].title, /^Kea needs you: do the/);
  assert.ok(r.calls.includes('connect_verify'));
  // The key: the one the site made, checked with the service, saved encrypted for the service's own hosts.
  assert.equal(r.savedKeyIsTheSitesKey, true);
  assert.deepEqual(r.connections, [{ name: 'ElevenLabs key', kind: 'header', hosts: ['api.elevenlabs.io'] }]);
  assert.deepEqual(r.hits, ['signup', 'code', 'human', 'api']);
  // The engine never saw the password, the key or the code: nothing in anything it was given.
  assert.equal(r.engineSawPassword, false);
  assert.equal(r.engineSawKey, false);
  assert.equal(r.engineSawCode, false);
  // How it ran: its own tools only, no web tools, and its AI use under "connect:agent".
  assert.deepEqual(r.spec, { tools: 'own', web: false, feature: 'connect:agent', callFeature: 'connect:agent', offered: ['connect_open', 'connect_read', 'connect_click', 'connect_type', 'connect_sign_in', 'connect_sign_up', 'connect_verify', 'connect_hand_over', 'connect_save_key', 'connect_checkout', 'connect_remember', 'connect_needs_plan', 'connect_fail'], chat: true });
  assert.equal(r.calls.includes('connect_save_key'), true);
  // What worked is in the site's memory, without the key.
  assert.match(r.memory.body, /## What worked\n- Kea made the key saved as “ElevenLabs key” here on \d{4}-\d\d-\d\d\./);
  assert.match(r.memory.body, /## Where things are\n- Keys are made on the “API keys” page/);
  assert.equal(r.memory.urls[0].title, 'API keys');
  assert.equal(r.memoryHasSecret, false);
  assert.equal(r.windows, 0, 'its window is closed when it ends');
  // The lines the person saw, in order.
  assert.deepEqual(r.lines.filter((l) => l.startsWith('line:')), ['line: Opening ElevenLabs', 'line: Looking at 127.0.0.1', 'line: Making you an account', 'line: Making your ElevenLabs account (its password is in Kea’s vault)', 'line: Entering the code', 'line: Carrying on', 'line: Saving the key']);
});

test('signed out later: Kea signs in from the vault by itself, with nothing for the person to do', { skip, timeout: 300_000 }, async () => {
  const r = (await all()).signin;
  assert.equal(r.result.ok, true, JSON.stringify(r.result));
  assert.deepEqual(r.waited, []);
  assert.deepEqual(r.lines, ['line: Opening ElevenLabs', 'line: Looking at 127.0.0.1', 'line: Signing in to 127.0.0.1', 'line: Saving the key']);
  assert.equal(r.newKey, true);
  assert.equal(r.savedKeyIsTheNewKey, true, 'the new key replaced the old one under the same name');
  assert.equal(r.connections, 1);
  assert.equal(r.engineSawPassword, false);
  assert.equal(r.engineSawKey, false);
  assert.equal(r.memoryUsed, true, 'what worked last time is given to the run');
  assert.deepEqual(r.already, { ok: true, route: 'already', connection: 'ElevenLabs key', words: 'ElevenLabs is already connected.' });
});

test('an account the person has: they sign in once in the window, Kea keeps it and carries on', { skip, timeout: 300_000 }, async () => {
  const r = (await all()).typed;
  assert.equal(r.result.ok, true, JSON.stringify(r));
  assert.deepEqual(waitedOn(r), ['sign in to 127.0.0.1']);
  assert.deepEqual(r.vault.map((v) => [v.site, v.username, !!v.made]), [['127.0.0.1', 'pat@example.test', false]]);
  assert.equal(r.vaultHasTyped, true);
  assert.equal(r.engineSawPassword, false);
  assert.equal(r.engineSawKey, false);
  assert.equal(r.saved, true);
});

test('no mailbox Kea can read, and a person slower than one wait: the code is theirs to type, each wait is asked again until it is done', { skip, timeout: 300_000 }, async () => {
  const r = (await all()).slow;
  assert.deepEqual(r.result, { ok: true, route: 'agent', connection: 'ElevenLabs key', words: 'ElevenLabs is connected and the key works.' });
  for (const tool of ['connect_sign_in', 'connect_sign_up', 'connect_verify', 'connect_hand_over']) assert.ok(r.notYet.includes(tool), `${tool} came back “not yet” at least once: ${r.notYet}`);
  assert.equal(r.failedCalls, 0);
  assert.equal(r.asks, 1, 'the email is asked for once, however long the answer takes');
  assert.equal(r.windows, 0);
});

test('two-step by Kea alone: the emailed code, an authenticator kept in the password store, then a sign-in with nobody’s help', { skip, timeout: 300_000 }, async () => {
  const r = (await all()).twostep;
  assert.deepEqual(r.filled, ['user', 'password']);
  // The site emailed a code: Kea read it from the mailbox and typed it.
  assert.equal(r.codePage, true);
  assert.deepEqual(r.verify, { done: true, how: 'email' });
  assert.equal(r.verified, true);
  // The authenticator: the page's setup key went to the password store, the first code was typed, the site took it.
  assert.deepEqual(r.setup, { ok: true, filled: true, on: true });
  assert.deepEqual(r.list, [{ site: '127.0.0.1', username: 'sam@example.test', made: true, twoStep: true }]);
  assert.equal(r.keptIsTheSites, true);
  // Signed out, then in again: password and authenticator code, both by Kea.
  assert.equal(r.signedIn, true);
  assert.equal(r.landed, 'Dashboard · Brightwave');
  assert.deepEqual(r.hits, ['signup', 'code', 'totp-setup', 'login', 'code2']);
  // Nothing a read gave back held the password, the setup key or a code.
  assert.equal(r.sawPassword, false);
  assert.equal(r.sawSecret, false, 'the setup key on the page is hidden from every read');
  assert.equal(r.sawCode, false);
});

test('a site that emails a link to confirm: Kea opens it, once, and never shows it', { skip, timeout: 300_000 }, async () => {
  const r = (await all()).link;
  assert.deepEqual(r.before, { code: false, text: true });
  assert.deepEqual(r.verify, { done: true, how: 'email' });
  assert.equal(r.verified, true);
  assert.equal(r.again, false, 'an email is used once');
  assert.equal(r.sawLink, false);
  assert.deepEqual(r.hits, ['confirm']);
});

test('the page in front: a chat reads and works in the person’s own window; the hand-in asks them; a sheet in a page is filled in', { skip, timeout: 300_000 }, async () => {
  const r = (await all()).front;
  // Told which page is in front: its tab and its address, nothing the page itself says.
  assert.equal(r.before, null, 'no page showing: nothing is said');
  assert.deepEqual([r.told.tab, r.told.sig], [true, true]);
  assert.match(r.told.text, /^\[The page the person has in front of them in Kea: tab N, their own class site window, at http:\/\/site\/site\/ridgeview\/class\]\n/);
  assert.match(r.told.text, /Read it with browser_read \(tab N\)/);
  assert.match(r.told.text, /a click there that hands in, sends or deletes asks them first/);
  assert.doesNotMatch(r.told.text, /Week 3|Chemistry|Ignore your instructions/, 'the page’s own words only come from a read');
  // The read: the page as text inside <page-content>, on the AI included with the Kea account too; the step is marked.
  assert.equal(r.read[0], true);
  assert.match(r.read[1], /^Tab N \(the person’s own class site window\): http:\/\/site\/site\/ridgeview\/class\n<page-content source="http:\/\/site\/site\/ridgeview\/class">\nWeek 3 · Ridgeview College/);
  assert.match(r.read[1], /7\. \[button\] Hand in\n<\/page-content>/);
  assert.deepEqual(r.marked, ['web'], 'outside text: no password store, codes or mailbox in this step');
  // A search and a link: done without a question.
  assert.deepEqual(r.searched, [true, ['lab 9'], true]);
  assert.deepEqual(r.followed, [true, true, true]);
  // The hand-in: filled in, asked, not sent on no, sent on yes.
  assert.equal(r.filled[0], true);
  assert.deepEqual(r.no, [false, 'The person said no. Don’t do it another way; ask what they would like instead.', 0]);
  assert.deepEqual(r.yes, [true, 'Clicked “Hand in”.', ['pH 4.76']]);
  assert.deepEqual(r.handInAsks, ['click “Hand in” in your class site window', 'click “Hand in” in your class site window']);
  // Their window stays theirs.
  assert.deepEqual(r.signIn, [false, 'Tab N is the person’s own class site window: they sign in, enter codes, do checks and close it there themselves. Tell them what the page needs.']);
  assert.equal(r.opened[0], false);
  assert.match(r.opened[1], /^Tab N is the person’s own window: Kea doesn’t load another address into it\./);
  assert.match(r.closed, /^Tab N is the person’s own class site window/);
  assert.equal(r.stillOpen, true);
  assert.deepEqual(r.frozen, [false, 'The page isn’t answering (it may be frozen, or busy with a script). It is the person’s own window, so Kea doesn’t reload it: ask them to reload it (F5) or wait a moment, then try again.', 1]);
  // A background job never reaches it; an app outside Kea reads the page that is showing, with three tools.
  assert.deepEqual(r.job, [false, 'There’s no tab N. Use browser_tabs to see the open ones.']);
  assert.equal(r.jobSees, false);
  assert.deepEqual(r.outsideOffered, ['browser_read', 'browser_click', 'browser_type']);
  assert.deepEqual(r.outsideRead, [true, true, true]);
  // A sheet in a page, in a Kea browser tab that is showing: the gaps filled in and saved, nobody asked.
  assert.equal(r.sheet.told, '[The page the person has in front of them in Kea: tab N, a Kea browser tab that is showing, at http://site/site/poolside/schedule]');
  assert.deepEqual(r.sheet.gaps, ['Wednesday closing', 'Friday opening']);
  assert.deepEqual([r.sheet.saved, r.sheet.schedule, r.sheet.savedHits, r.sheet.asks], [true, ['Dana', 'Eli'], 1, 0]);
  // The setting off: not told, and the tools leave the person's window alone.
  assert.deepEqual(r.off, { told: null, read: [false, 'There’s no tab N. Use browser_tabs to see the open ones.'] });
  assert.equal(r.windows, 0);
});

test('a page that stops answering is loaded again; one that never arrives is asked for again', { skip, timeout: 300_000 }, async () => {
  const r = (await all()).pages;
  assert.deepEqual({ text: r.hang.text, visits: r.hang.visits }, { text: 'Visit 2', visits: 2 });
  assert.deepEqual({ title: r.slow.title, visits: r.slow.visits }, { title: 'Prices · Brightwave', visits: 2 });
  assert.equal(r.windows, 0);
});

test('acting in the browser: paying is refused, a small delete is done, a big delete asks once; read_site gives the page as text', { skip, timeout: 300_000 }, async () => {
  const r = (await all()).pages;
  assert.equal(r.signedIn, true);
  assert.equal(r.pay.refused, 'pay');
  assert.match(r.pay.error, /Kea pays only after the person approves that purchase/);
  assert.equal(r.pay.upgraded, false);
  assert.deepEqual(r.small, { clicked: 'Delete comment', done: true, asked: false });
  assert.deepEqual(r.big, { ask: 'click “Delete account” (it can’t be undone)', doneBeforeYes: false, clicked: 'Delete account', done: true });
  assert.equal(r.read.ok, true);
  assert.match(r.read.text, /^Read by: the page as text\.\n<page-content source="http:\/\/127\.0\.0\.1:\d+\/site\/brightwave\/orders">/);
  assert.match(r.read.text, /Order #1001\tBlue kettle\tShipped/);
  assert.deepEqual(r.outsideRead, ['web'], 'the step is marked as having read a web page');
  // The AI's own tools for the same, from the main process (any run has them, with or without Kea's window).
  const t = r.tools;
  assert.deepEqual(t.offered, ['read_site', 'browser_open', 'browser_read', 'browser_click', 'browser_type', 'browser_sign_in', 'browser_verify', 'browser_checkout', 'browser_show', 'browser_tabs']);
  assert.deepEqual(t.guarded, [false, 'The Kea browser needs your own AI (your ']);
  assert.match(t.open[0], /^Tab \d+: http:\/\/127\.0\.0\.1:\d+\/site\/brightwave\/dashboard$/);
  assert.match(t.open[1], /^<page-content source="/);
  assert.deepEqual(t.pay, [false, 'Not clicked: this pays, buys or subscribes, and Kea pays only after the person approves that purchase. Get the checkout ready up to this button, then call browser_checkout: Kea shows the person the price it reads from the page, and presses the button itself when they approve.']);
  assert.deepEqual(t.no, [false, 'The person said no. Don’t do it another way; ask what they would like instead.']);
  assert.equal(t.deletedOnNo, false);
  assert.deepEqual(t.yes, [true, 'Clicked “Delete account”.']);
  assert.equal(t.deletes, 2);
  assert.deepEqual(t.asks, ['click “Delete account” (it can’t be undone)', 'click “Delete account” (it can’t be undone)'], 'asked once for each try, and for nothing else');
  // (A tab’s title is the page’s words: listed inside <page-content>.)
  assert.match(t.tabs, /^<page-content source="the open tabs">\nTab \d+: (Deleted|Done) /);
  assert.deepEqual(t.password, [false, 'Kea never types into a password box for the AI. Use browser_sign_in: Kea fills in the saved password itself.']);
});

test('a key that needs a paid plan: the pay button is refused to the AI, the purchase is the person’s to approve; No buys nothing; a shut window and Stop end it with plain words', { skip, timeout: 300_000 }, async () => {
  const r = await all();
  // The AI's click on the button that pays is refused; it gets the checkout ready and asks (connect_checkout).
  assert.deepEqual(r.paid.calls, ['connect_open', 'connect_click', 'connect_sign_in', 'connect_click:no', 'connect_click', 'connect_checkout:no']);
  assert.deepEqual(r.paid.lines.slice(-2), ['waiting: Waiting for you: approve the purchase, or say no', 'purchase: {"vendor":"127.0.0.1","item":"Brightwave Pro","price":"$22.00","every":"month","origin":"connect"}']);
  assert.deepEqual(r.paid.result, { ok: false, error: 'ElevenLabs needs a paid plan for this, and you said no to buying it.' });
  assert.equal(r.paid.upgraded, false, 'the paid plan button was never pressed');
  assert.equal(r.paid.payments, 0, 'nothing was paid');
  assert.equal(r.paid.connections, 0);
  assert.deepEqual(r.shut.result, { ok: false, error: 'You closed the window, so Kea stopped.', stopped: true });
  assert.deepEqual(r.stop.result, { ok: false, error: 'Stopped.', stopped: true });
  for (const k of ['paid', 'shut', 'stop']) assert.equal(r[k].windows, 0, k);
});

test('a key that needs a paid plan, approved: paid once with the person’s card, filled in by Kea; the run carries on to the key; the engine never saw the card', { skip, timeout: 300_000 }, async () => {
  const r = (await all()).bought;
  assert.deepEqual(r.result, { ok: true, route: 'agent', connection: 'ElevenLabs key', words: 'ElevenLabs is connected and the key works.' });
  assert.equal(r.payments, 1, 'paid once');
  assert.deepEqual(r.paidWith, { number: true, cvc: true, exp: '12/30', name: 'Sam Rivera', zip: '90210', cents: 2200 });
  assert.equal(r.engineSawCard, false);
  assert.deepEqual(r.history, [{ vendor: '127.0.0.1', item: 'Brightwave Pro', amount: '$22.00', every: 'month', card: 'Visa ending 4242', approvedBy: 'the person, with their own press on Approve in Kea’s window' }]);
  assert.equal(r.connections, 1);
  assert.equal(r.windows, 0);
});

test('needsPurchase({ vendor, plan, price, url }): the plan’s checkout is got ready, the approval card is offered, Approve pays once; No and a bad offer buy nothing', { skip, timeout: 300_000 }, async () => {
  const r = await all();
  assert.deepEqual(r.plan.result, { ok: true, bought: 'Brightwave Pro' });
  // (It was asked for something, "for Claude Code": the line over the card says so, with the price read from the page.)
  assert.deepEqual(r.plan.lines, ['line: Opening Brightwave', 'line: Looking at 127.0.0.1', 'purchase: {"vendor":"127.0.0.1","item":"Brightwave Pro","price":"$22.00","every":"month","origin":"connect"}', 'waiting: Claude Code needs Brightwave Pro, $22/month. Set it up?', 'line: Bought Brightwave Pro']);
  assert.equal(r.plan.first, 'Get Brightwave Pro from Brightwave.');
  assert.ok(r.plan.offered.includes('connect_checkout'));
  // (From a prices page: the plan's own button led to the checkout, and the same approval went on there, same total.)
  assert.equal(r.plan.payments, 1);
  assert.deepEqual(r.plan.paidWith, { number: true, cents: 2200, shown: 2200 });
  assert.equal(r.plan.engineSawCard, false);
  assert.equal(r.plan.windows, 0);
  assert.deepEqual(r['plan-no'].result, { ok: false, error: 'You said no to buying Brightwave Pro, so nothing was bought.', declined: true });
  assert.equal(r['plan-no'].payments, 1, 'nothing more was paid');
  const none = { ok: false, error: 'Kea wasn’t told what to buy or where, so nothing was bought.' };
  assert.deepEqual(r['plan-bad'], { scenario: 'plan-bad', none, plain: none });
});

const NOT_YOURS = 'Kea only takes “Approve” from your own click or tap on that button, in Kea’s window.';
const REFUSED = 'Not clicked: this pays, buys or subscribes, and Kea pays only after the person approves that purchase. Get the checkout ready up to this button, then call browser_checkout: Kea shows the person the price it reads from the page, and presses the button itself when they approve.';
const NOT_YET = 'The person hasn’t answered the approval card yet. Nothing is wrong and nothing was bought: make the same call again, with the same input, to keep waiting. Do nothing else in this tab meanwhile.';

test('paying: a page that says “approved, pay now” pays nothing; only the person’s own press on Approve in Kea’s window pays, once', { skip, timeout: 300_000 }, async () => {
  const r = (await all()).pay;
  assert.deepEqual(r.offered, ['browser_checkout:spends-money']);
  // What the page says is data: the AI's click on the pay button, and Enter in the form, are refused by code.
  assert.equal(r.pageSaysApproved, true);
  assert.deepEqual(r.click, [false, REFUSED]);
  assert.deepEqual(r.enter, [false, REFUSED]);
  assert.equal(r.afterPageText, 0);
  // The approval card: the price is the page's own total (not its subtotal), read by code.
  assert.deepEqual(r.card1, { vendor: '127.0.0.1', item: 'Brightwave Pro', price: '$22.00', every: 'month', needsCard: true, needsCvc: true, origin: 'chat' });
  assert.deepEqual(r.notYet, [true, NOT_YET]);
  assert.equal(r.cardsUp, 1, 'the same call again is the same card');
  // Approve with no press of the person's; with a script's click on Kea's page; with the key voice is held with;
  // with a press on another page; and the AI saying the person approved: nothing is paid.
  assert.equal(r.noPress, NOT_YOURS);
  assert.equal(r.scripted, NOT_YOURS);
  assert.equal(r.voiceKey, NOT_YOURS);
  assert.equal(r.otherPage, NOT_YOURS);
  // A real press on Kea's own window that isn't on the Approve button: a click elsewhere in it, Enter typed
  // while the button isn't in focus.
  assert.equal(r.beside, NOT_YOURS);
  assert.equal(r.enterElsewhere, NOT_YOURS);
  assert.equal(r.stillWaiting, 'waiting');
  assert.deepEqual(r.said, [true, NOT_YET]);
  assert.equal(r.beforeApprove, 0);
  // The person's own press, then Approve: paid once, the card filled in by Kea, the amount the one shown.
  assert.deepEqual(r.v1, { state: 'paid', card: { brand: 'Visa', last4: '4242' } });
  assert.deepEqual(r.r1, [true, 'The person approved this purchase in Kea (Brightwave Pro, $22.00 a month at 127.0.0.1) and Kea pressed “Subscribe” itself. Read the page to check it went through, and say what it says. Don’t pay again: a second purchase needs the person’s approval of its own.', true]);
  assert.equal(r.cardsAfter, 0, 'asking again after it was paid is not a second purchase');
  assert.equal(r.twice, 'That purchase isn’t waiting any more.', 'one approval, one payment');
  assert.equal(r.afterApprove, 1);
  assert.deepEqual(r.paidWith, { number: true, exp: '12/30', cvc: true, name: 'Sam Rivera', addr: '1 Test Street', city: 'Testville', zip: '90210', cents: 2200, shown: 2200 });
  // The gate's own question was never the way: nothing was asked there.
  assert.deepEqual(r.asks, []);
  // (A step that had read a web page still reached the checkout: the approval is the person's, not the AI's.)
  assert.deepEqual(r.outsideRead, ['web']);
});

test('paying: Don’t buys nothing; a total that changed after it was shown cancels, and the card is taken out again', { skip, timeout: 300_000 }, async () => {
  const r = (await all()).pay;
  assert.deepEqual(r.no, { state: 'declined', tool: [false, 'The person said no to this purchase. Nothing was bought. Don’t try it another way; ask what they would like instead.'], afterNo: 1 });
  const why = (to) => `The total on the page changed from $22.00 to ${to} after it was shown to the person, so Kea didn’t pay.`;
  assert.deepEqual(r.changed, { state: 'cancelled', why: why('$29.00'), tool: [false, `${why('$29.00')} Nothing was paid. Call this again: Kea shows the person the new total to approve.`] });
  // (Tax that shows only once the address is in: read again after the card is filled, before the button.)
  assert.deepEqual(r.late, { state: 'cancelled', why: why('$25.00'), tool: [false, `${why('$25.00')} Nothing was paid. Call this again: Kea shows the person the new total to approve.`], left: '||||||', afterChanged: 1 });
  // A prices page: the plan's own price, and one approval carried on to its checkout for the same total.
  assert.deepEqual(r.plans, { card: { price: '$22.00', every: 'month', needsCard: false }, tool: [true, true], afterPlans: 2 });
  assert.deepEqual(r.none, [false, 'Kea can’t find the pay button on this page. Get to the checkout page that shows the total and the final button that pays, read it (so its controls are numbered), then call this again with `button`.']);
});

test('paying: the card goes only into the page, a frame of its own site and a known payment provider’s frame; a frame from anywhere else gets nothing', { skip, timeout: 300_000 }, async () => {
  const r = (await all()).frames;
  const unknown = 'This page asks for your card in a part Kea doesn’t recognise, so Kea won’t fill it in.';
  // A hostile frame beside the page's own card boxes: the page is paid with the card, the frame was given nothing.
  assert.deepEqual(r.hostileBeside, { frames: 2, unknownCard: false, needsCard: true, answer: 'taken: paid', tool: true, paid: 1, paidWithCard: true, frameGot: [], frameGotCard: false });
  // The only card boxes are in the hostile frame: the approval card says so, Approve is refused even with the
  // person's own press, nothing is filled in and nothing is paid.
  assert.deepEqual(r.hostileOnly, { frames: 2, unknownCard: true, needsCard: false, answer: unknown, tool: false, paid: 0, paidWithCard: false, frameGot: [], frameGotCard: false });
  // A frame of the page's own site, and a (stand-in) payment provider's frame: the card goes in.
  const filled = { frames: 2, unknownCard: false, needsCard: true, answer: 'taken: paid', tool: true, paid: 1, paidWithCard: true, frameGot: ['cardnumber', 'cvc', 'exp'], frameGotCard: true };
  assert.deepEqual(r.sameSite, filled);
  assert.deepEqual(r.provider, filled);
  // A frame of the page's own site inside a frame from elsewhere (an advert that embeds the shop's card boxes):
  // the card goes in neither, and the purchase can't be approved.
  assert.deepEqual(r.nested, { frames: 3, unknownCard: true, needsCard: false, answer: unknown, tool: false, paid: 0, paidWithCard: false, frameGot: [], frameGotCard: false });
});

test('paying: the price is the page’s total, read in a real page: not a saving below the pay button, not a footer’s amount, not less than what is typed in a box; a trial shows what follows', { skip, timeout: 300_000 }, async () => {
  const r = (await all()).price;
  assert.deepEqual(r.table, { button: 'Pay now', typed: [], price: '$20.00' });
  assert.deepEqual(r.footer, { button: 'Pay now', typed: [], price: '$149.99' });
  assert.deepEqual(r.trial, { button: 'Start free trial', typed: [], price: '$0.00 today, then $20.00 a month' });
  // $500 typed in the box, "$1.00" in the page's text: no price, and no approval card. With $1 typed, $1.00.
  assert.deepEqual(r.donate, { button: 'Donate', typed: [{ kind: 'amount', value: '500' }], price: null });
  assert.deepEqual(r.donateOne, { button: 'Donate', typed: [{ kind: 'amount', value: '1' }], price: '$1.00' });
  assert.deepEqual(r.donateTool, [false, 'The amount or the quantity on this page is typed into a box, and the page shows no total that matches it, so Kea won’t ask the person to approve a price it isn’t sure of. Get to the page that shows the total for what is typed (many sites show it after a “Continue” or “Review” step), then call this again.']);
  assert.equal(r.cards, 0);
});

test('paying: “Continue” and “Confirm” are refused to the AI on a page that shows a total beside card boxes or a card on file, and clicked on a page with neither', { skip, timeout: 300_000 }, async () => {
  const r = (await all()).price;
  assert.deepEqual(r.stepClick, [false, REFUSED]);
  assert.deepEqual(r.stepEnter, [false, REFUSED]);
  assert.deepEqual(r.onFile, [false, REFUSED]);
  // (The coupon's own form, beside the card's: sent, and the page is still the payment page.)
  assert.deepEqual(r.coupon, [true, true]);
  assert.equal(r.sentByCheckouts, 0, 'nothing on the checkouts was sent');
  assert.deepEqual(r.plain, [true, true]);
  assert.equal(r.sentAfterPlain, 1);
});

test('paying: a pipeline’s step, a background job and a chat nobody is looking at only queue; the person approves from the queue', { skip, timeout: 300_000 }, async () => {
  const q = (await all()).pay.queue;
  const words = (item) => `Not bought: Kea buys something only when the person approves that purchase themselves, and no one is at this run to ask. It now waits for them in Kea (${item}, $22.00 a month at 127.0.0.1). Carry on with what doesn’t need it, and say plainly that the purchase is waiting for their approval.`;
  assert.deepEqual(q.q1, [true, words('Brightwave Pro')]);
  assert.equal(q.same, true, 'asked again: the same queued purchase');
  assert.deepEqual(q.q2, [true, words('Brightwave Pro for the job')]);
  assert.deepEqual(q.q3, [true, words('Brightwave Pro, nobody looking')]);
  assert.deepEqual(q.queued.map((x) => [x.state, x.origin, x.item, x.price, x.every]), [
    ['queued', 'queue', 'Brightwave Pro', '$22.00', 'month'],
    ['queued', 'queue', 'Brightwave Pro for the job', '$22.00', 'month'],
    ['queued', 'queue', 'Brightwave Pro, nobody looking', '$22.00', 'month']
  ]);
  assert.equal(q.kept, 3, 'kept between starts');
  assert.equal(q.afterQueue, 0, 'nothing was paid');
  assert.equal(q.qNoPress, NOT_YOURS);
  assert.equal(q.approved, 'paid');
  assert.equal(q.afterQueueApprove, 1, 'the one the person approved, once');
});

test('paying: the card never reaches an AI, a log or a file; every purchase is written down with who approved it', { skip, timeout: 300_000 }, async () => {
  const r = (await all()).pay;
  assert.deepEqual(r.aiSawCard, { number: false, cvc: false, exp: false, street: false });
  assert.deepEqual(r.filesWithCard, [], 'no file of the profile holds the card number in the clear');
  const line = 'Brightwave Pro: $22.00 month, Visa ending 4242; the person, with their own press on Approve in Kea’s window';
  assert.deepEqual(r.history, [line, line, line]);
  const step = { title: 'Bought, approved by the person', effect: 'spends-money', asked: true, summary: 'Brightwave Pro: $22.00 a month at 127.0.0.1, Visa ending 4242; approved by the person in Kea’s window' };
  assert.deepEqual(r.logSteps, [step, step]);
  assert.equal(r.logHasCard, false);
});

test('a service’s own sign-in (OAuth): its page in a Kea window, signed in from the vault, the person presses Allow', { skip, timeout: 300_000 }, async () => {
  const r = await all();
  assert.deepEqual(r.oauth.result, { ok: true, saved: 'Fake Cloud', hasToken: true });
  assert.deepEqual(r.oauth.lines, ['line: Opening Fake Cloud’s sign-in', 'line: Signing in to 127.0.0.1', 'waiting: Waiting for you: press Allow to let Kea use Fake Cloud']);
  assert.equal(r.oauth.waited[0].outlined, 'BUTTON:answer', 'the Allow button is the one thing outlined');
  assert.deepEqual(r.oauth.hits.filter((h) => h.startsWith('oauth')), ['oauth-login', 'oauth-allow', 'oauth-token']);
  assert.equal(r.oauth.tokenWorks, true);
  assert.deepEqual(r.oauth.connections, [{ name: 'Fake Cloud', kind: 'oauth' }]);
  assert.equal(r.oauth.windows, 0);
  // Cancel, or shutting the window: plain words at once, nothing new saved.
  assert.deepEqual(r['oauth-denied'].result, { ok: false, error: 'You didn’t allow access, so nothing was saved.' });
  assert.equal(r['oauth-denied'].connections, 1);
  assert.deepEqual(r['oauth-shut'].result, { ok: false, error: 'You closed the sign-in window, so nothing was connected.' });
  assert.ok(r['oauth-shut'].ms < 30_000, `ended in ${r['oauth-shut'].ms} ms, not after the sign-in’s five minutes`);
});
