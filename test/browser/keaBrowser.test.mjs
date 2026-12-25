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
