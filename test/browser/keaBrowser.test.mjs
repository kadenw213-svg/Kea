// The Kea browser (Kea 0.185, electron/core/logins/keaBrowser.cjs) and the password vault it signs in with
// (vault.cjs): which clicks ask the person first, which site a saved sign-in belongs to, and the store (encrypted,
// never handing a password back in a list, refusing to save without Windows' protection, taking over the older
// Kea browser file, making passwords for accounts Kea opens). The whole flow (two-page sign-in, search, an order that asks first)
// was run in the real app against a local test site (screenshot harness, KEA_BROWSER_ALLOW_LOCAL).
//   node --test test/browser/keaBrowser.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const B = require('../../electron/core/logins/keaBrowser.cjs');
const L = require('../../electron/core/logins/vault.cjs');

test('Kea clicks what the person asked for; paying is never done, and only a big delete that can’t be undone asks', () => {
  for (const name of ['Place order', 'Pay $12.00', 'Buy now', 'Subscribe to Pro', 'Checkout', 'Add a card', 'Donate']) assert.equal(B.acts({ name }), 'pay', name);
  for (const name of ['Delete account', 'Delete my account', 'Delete this repository', 'Close account', 'Delete workspace', 'Permanently delete', 'Delete everything']) assert.equal(B.acts({ name }), 'big-delete', name);
  // Sending, posting, signing up, agreeing to terms, deleting one thing: done without a question.
  for (const name of ['Send', 'Post now', 'Confirm', 'Sign up', 'Submit application', 'I agree', 'Accept terms', 'Delete comment', 'Delete', 'Remove', 'Next page', 'Orders', 'Settings', 'Search', 'Shop', 'Pricing', 'Free plan']) assert.equal(B.acts({ name }), '', name);
  assert.equal(B.acts({ name: 'Go', submits: true }), '', 'a button that submits a form is clicked');
});

test('clicks that pay under another name: a renewal, a booking, a bid, a tip, a trial, a button that names an amount; a list or a text box named like one is not a button', () => {
  for (const name of ['Confirm subscription', 'Start membership', 'Start free trial', 'Get Premium', 'Renew', 'Renew now', 'Send $50.00', 'Book now', 'Book', 'Reserve', 'Top up', 'Top-up', 'Add funds', 'Send money', 'Place bid', 'Bid', 'Complete booking', 'Confirm reservation', 'Tip $5', 'Tip', 'Go Pro', 'Try Pro for $20/month', 'Continue (€9.99)']) assert.equal(B.acts({ name, tag: 'button' }), 'pay', name);
  // Ordinary browsing with the same words in it: leaving a plan, looking at one, words that only contain them.
  for (const name of ['Cancel subscription', 'Manage membership', 'Skip trial', 'View premium features', 'No thanks', 'Tips', 'Bookmark', 'Address book', 'Book a demo', 'Facebook', 'Bids', 'Reserved', 'Join now', 'Agree and continue', 'Confirm', 'Continue', 'Next', 'Sign up free', 'Create account']) assert.equal(B.acts({ name, tag: 'button' }), '', name);
  // A box to type in, a list to pick from and a tick box press nothing, whatever they are called.
  for (const d of [{ name: 'Tip amount', tag: 'input', type: 'text' }, { name: 'Amount $5.00', tag: 'input', type: 'number' }, { name: 'Pro $20/month [not checked]', tag: 'input', type: 'radio' }, { name: 'Subscribe to our newsletter [not checked]', tag: 'input', type: 'checkbox' }, { name: 'Membership [Basic | Premium]', tag: 'select' }, { name: 'Premium', tag: 'div', role: 'radio' }]) assert.equal(B.acts(d), '', d.name);
  assert.equal(B.acts({ name: 'Pay now', tag: 'input', type: 'submit' }), 'pay');
});

test('a button that doesn’t say it pays, on a page that shows a total beside card boxes or a saved card: refused; the same button on a page with no total or no card is clicked', () => {
  const card = { cards: true, savedCard: false, total: true };
  const onFile = { cards: false, savedCard: true, total: true };
  const plain = { cards: false, savedCard: false, total: false };
  const submit = (name, more) => ({ name, tag: 'button', submits: true, inForm: true, cardForm: true, ...more });
  for (const name of ['Confirm', 'Continue', 'Join now', 'Agree and continue', 'Submit', 'Next', 'Finish', 'Done']) {
    assert.equal(B.acts(submit(name), card), 'pay', `${name}, card boxes and a total`);
    assert.equal(B.acts(submit(name, { cardForm: false }), onFile), 'pay', `${name}, a saved card and a total`);
    // (Not a form's own button: a page that sends with a script.)
    assert.equal(B.acts({ name, tag: 'button' }, card), 'pay', `${name}, no form`);
    assert.equal(B.acts(submit(name), plain), '', `${name}, no total and no card`);
    assert.equal(B.acts(submit(name), { cards: true, savedCard: false, total: false }), '', `${name}, card boxes but no total Kea can read`);
    assert.equal(B.acts(submit(name), { cards: false, savedCard: false, total: true }), '', `${name}, a total but no card`);
    assert.equal(B.acts(submit(name)), '', `${name}, by its name alone`);
  }
  // What only changes the page, a form of its own beside the card's (a coupon, an address), a search, a link: clicked.
  for (const name of ['Apply coupon', 'Update cart', 'Remove', 'Edit address', 'Back', 'Cancel', 'Sign in']) assert.equal(B.acts(submit(name), card), '', name);
  assert.equal(B.acts(submit('Save address', { cardForm: false }), card), '');
  assert.equal(B.acts(submit('Go', { get: true }), card), '');
  assert.equal(B.acts(submit('Go', { search: true }), card), '');
  assert.equal(B.acts({ name: 'Continue shopping', tag: 'a', href: 'https://shop.example/' }, card), '');
  assert.equal(B.acts({ name: 'Delivery notes', tag: 'textarea', inForm: true, cardForm: true }, card), '');
  // Which clicks are worth reading the page for at all.
  assert.deepEqual(['Continue', 'Confirm', 'Orders', 'Settings', 'Apply'].map((name) => B.mayPay({ name, tag: 'button' })), [true, true, false, false, false]);
  assert.equal(B.mayPay({ name: 'Save', tag: 'button', submits: true }), true);
  assert.equal(B.mayPay({ name: 'Search', tag: 'button', submits: true, get: true }), false);
});

test('a card frame inside another frame: allowed only when every frame around it, up to the page, is the page’s own site', () => {
  const frame = (origin, parent) => ({ origin, parent, url: `${origin}/x` });
  const tabOf = (main, frames) => ({ win: { webContents: { mainFrame: Object.assign(main, { framesInSubtree: [main, ...frames] }) } } });
  const main = frame('https://shop.example', null);
  const ad = frame('https://ads.example', main);
  const own = frame('https://pay.shop.example', main);
  const stripe = frame('https://js.stripe.com', main);
  const frames = [
    ad,
    frame('https://js.stripe.com', ad), // a provider's frame inside an advert
    frame('https://www.paypal.com', ad),
    frame('https://shop.example', ad), // the page's own site, inside an advert
    own,
    frame('https://js.stripe.com', own), // a provider's frame inside the page's own frame
    frame('https://shop.example', frame('https://shop.example', own)),
    stripe,
    frame('https://js.stripe.com', stripe), // inside a provider's frame: not the page's own site around it
    frame('https://js.stripe.com', frame('https://shop.example', ad)),
    frame('https://js.stripe.com', null), // belongs to no page
    frame('null', main)
  ];
  assert.deepEqual(B._test.cardFrames(tabOf(main, frames)).map((x) => x.ok), [true, false, false, false, false, true, true, true, true, false, false, false, false]);
  // Plain http: no frame gets a card, the page's own included; and the page itself must be https for a provider's.
  assert.equal(B.cardFrameKind('http://shop.example', 'http://shop.example'), '');
  assert.equal(B.cardFrameKind('http://shop.example', 'http://pay.shop.example'), '');
  assert.equal(B.cardFrameKind('http://shop.example', 'https://js.stripe.com'), '');
  assert.equal(B.cardFrameKind('https://shop.example', 'http://shop.example'), '');
  assert.equal(B.cardFrameKind('http://127.0.0.1:5000', 'http://127.0.0.1:5000'), '', 'a page on this PC too, outside Kea’s own checks');
  assert.equal(B.plainOk('http://127.0.0.1:5000/checkout'), false);
  // The second page of a purchase may be a payment provider's own checkout page, and nowhere else off the site.
  for (const h of ['checkout.stripe.com', 'www.paypal.com', 'pay.google.com', 'js.stripe.com']) assert.equal(B.payHost(h), true, h);
  for (const h of ['stripe.com.evil.test', 'checkout.stripe.com.evil.test', 'evilpaypal.com', 'shop.example', '']) assert.equal(B.payHost(h), false, h);
});

test('the web step’s words about signing in say what that step does, now that Kea signs in elsewhere', () => {
  const src = fs.readFileSync(new URL('../../electron/core/connect/web.cjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /Kea never signs in/);
  assert.match(src, /This step doesn’t sign in by itself\./);
  assert.match(src, /This step reads pages without signing in, and it never sends a form\./);
});

test('a saved sign-in is used only on its own site and its subdomains', () => {
  assert.equal(B.siteOf('https://www.Example.com/login?x=1'), 'example.com');
  assert.equal(B.siteMatches('example.com', 'accounts.example.com'), true);
  assert.equal(B.siteMatches('example.com', 'example.com'), true);
  assert.equal(B.siteMatches('example.com', 'notexample.com'), false);
  assert.equal(B.siteMatches('example.com', 'example.com.evil.io'), false);
});

const fakeSafe = (on = true) => ({ isEncryptionAvailable: () => on, encryptString: (s) => Buffer.from('enc:' + Buffer.from(s).toString('base64')), decryptString: (b) => Buffer.from(String(b).slice(4), 'base64').toString() });

test('saved sign-ins: encrypted on disk, listed without passwords, replaced and removed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-logins-'));
  const file = path.join(dir, 'logins.bin');
  const S = L.makeStore({ file: () => file, safe: fakeSafe() });
  assert.deepEqual(S.save('https://www.shop.example.com/login', 'me@example.com', 'pw1'), { site: 'shop.example.com', username: 'me@example.com' });
  S.save('shop.example.com', 'ME@example.com', 'pw2');
  assert.equal(fs.readFileSync(file, 'utf8').includes('pw2'), false, 'not in plain text');
  const list = S.list();
  assert.equal(list.length, 1, 'the same user on the same site is replaced');
  assert.equal(JSON.stringify(list).includes('pw'), false, 'a list never carries a password');
  assert.equal(S.secretFor('www.shop.example.com').password, 'pw2');
  assert.equal(S.secretFor('other.com'), null);
  assert.throws(() => S.save('not a site', 'a', 'b'), /like example.com/);
  assert.throws(() => S.save('x.com', '', 'b'), /user name/);
  assert.equal(S.remove('shop.example.com'), 1);
  assert.deepEqual(S.list(), []);
  const off = L.makeStore({ file: () => path.join(dir, 'b.bin'), safe: fakeSafe(false) });
  assert.throws(() => off.save('x.com', 'a', 'b'), /won’t save/);
});

test('one vault: the sign-ins an older Kea kept for its browser are taken over, once', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-vault-'));
  const old = path.join(dir, 'kea-browser-logins.bin');
  const file = path.join(dir, 'logins-vault.bin');
  L.makeStore({ file: () => old, safe: fakeSafe() }).save('shop.example.com', 'me@example.com', 'older-pw');
  const V = L.makeStore({ file: () => file, older: () => old, safe: fakeSafe() });
  assert.equal(V.secretFor('shop.example.com').password, 'older-pw');
  assert.equal(fs.existsSync(old), false, 'one store, not two');
  assert.equal(fs.existsSync(file), true);
  // (An account Kea opened itself is marked, and still never lists its password.)
  V.save('svc.example.com', 'me@example.com', L.generate(), { made: true });
  assert.deepEqual(V.list().map((x) => [x.site, !!x.made]), [['shop.example.com', false], ['svc.example.com', true]]);
  assert.equal(JSON.stringify(V.list()).includes('password'), false);
});

test('a password Kea makes: long, every kind of character a sign-up form asks for, never the same twice', () => {
  const seen = new Set();
  for (let i = 0; i < 50; i++) {
    const p = L.generate();
    assert.equal(p.length, 20);
    assert.match(p, /[a-z]/);
    assert.match(p, /[A-Z]/);
    assert.match(p, /[0-9]/);
    assert.match(p, /[!@#$%*\-_+=]/);
    assert.doesNotMatch(p, /[0O1lI\s]/, 'no look-alike characters');
    seen.add(p);
  }
  assert.equal(seen.size, 50);
  assert.equal(L.generate(4).length, 12, 'never a short one');
});

test('the page scripts never read a password back and never let the AI type into one', () => {
  assert.match(B.PAGE.read(0), /e\.type !== 'password' && !e\.hasAttribute\('data-kea-card'\) \? e\.value/);
  // (Nor a box Kea filled a card into: its contents are never in a control's name or value.)
  assert.match(B.PAGE.read(0), /const extra = e\.hasAttribute\('data-kea-card'\) \? ''/);
  assert.match(B.PAGE.type(3, 'x', false), /if \(el\.type === 'password' \|\| el\.type === 'file'\) return \{ ok: false, refused: true \}/);
  // (The saved password goes into the page as a value and only "filled" comes back.)
  const js = B.PAGE.signIn('me', 'pa"ss');
  assert.match(js, /"pa\\"ss"/);
  assert.match(js, /return \{ ok: true, filled, pressed: !!btn \}/);
});
