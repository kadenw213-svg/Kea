// The Kea browser (Kea 0.185, electron/core/logins/keaBrowser.cjs, keaBrowserLogins.cjs): which clicks ask the person first, which
// site a saved sign-in belongs to, and the saved sign-ins store (encrypted, never handing a password back in a list,
// refusing to save without Windows' protection). The whole flow (two-page sign-in, search, an order that asks first)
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
const L = require('../../electron/core/logins/keaBrowserLogins.cjs');

test('clicks that send, post, pay, delete or submit ask first; reading-type clicks don’t', () => {
  for (const name of ['Place order', 'Send', 'Post now', 'Pay $12.00', 'Delete account', 'Confirm', 'Sign up', 'Submit application', 'Buy now']) assert.equal(B.risky({ name }), true, name);
  for (const name of ['Next page', 'Orders', 'Settings', 'Search', 'Show more', 'Product details', 'Shop']) assert.equal(B.risky({ name }), false, name);
  assert.equal(B.risky({ name: 'Go', submits: true }), true, 'any button that submits a form');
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

test('the page scripts never read a password back and never let the AI type into one', () => {
  assert.match(B.PAGE.read(0), /e\.type !== 'password' \? e\.value/);
  assert.match(B.PAGE.type(3, 'x', false), /if \(el\.type === 'password' \|\| el\.type === 'file'\) return \{ ok: false, refused: true \}/);
  // (The saved password goes into the page as a value and only "filled" comes back.)
  const js = B.PAGE.signIn('me', 'pa"ss');
  assert.match(js, /"pa\\"ss"/);
  assert.match(js, /return \{ ok: true, filled, pressed: !!btn \}/);
});
