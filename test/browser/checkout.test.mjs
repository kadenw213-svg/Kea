// Paying, only after the person approved that one purchase in Kea (docs/contracts/stage15.md, section 10): payment
// cards in the password store (cards.cjs, vault.cjs) and their sync that the server can't read (vaultSync.cjs,
// against a stand-in server and the real KeaC working tree when it is beside Kea), the price read from a page by
// code (price.cjs), and the approval rules (checkout.cjs) with a stand-in browser. The same in real windows against
// the stand-in checkout is test/connect/connect-electron.test.mjs (scenarios `pay`, `plan`, `paid`).
// No Electron, no network off this PC, no real card: the numbers are the card networks' published test numbers.
//   node --test test/browser/checkout.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const C = require('../../electron/core/logins/cards.cjs');
const P = require('../../electron/core/logins/price.cjs');
const K = require('../../electron/core/logins/checkout.cjs');
const V = require('../../electron/core/logins/vault.cjs');
const S = require('../../electron/core/logins/vaultSync.cjs');
const { createRegistry } = require('../../electron/core/tools/registry.cjs');
const { createGate } = require('../../electron/core/tools/gate.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-pay-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const NOW = Date.UTC(2026, 11, 25, 12);
const VISA = '4242424242424242';
const MASTER = '5555555555554444';
const CARD = { number: '4242 4242 4242 4242', exp: '04/30', name: 'Sam Rivera', cvc: '737', address: { line1: '1 Test Street', city: 'Testville', region: 'CA', postal: '90210', country: 'United States' } };
// (Windows' protection, stood in for: the bytes on disk are not the text.)
const safe = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(`enc:${Buffer.from(s, 'utf8').toString('base64')}`), decryptString: (b) => Buffer.from(String(b).slice(4), 'base64').toString('utf8') };
let n = 0;
/** One PC: its store, its sync state, its clock. */
function pc(client) {
  const id = ++n;
  const clock = { t: NOW + id * 1000 };
  const file = path.join(dir, `pc${id}-logins.bin`);
  const store = V.makeStore({ file: () => file, safe, now: () => clock.t });
  let state = null;
  const sync = S.createSync({ store, client: () => client, on: () => true, state: { read: () => state, write: (v) => (state = v && Object.keys(v).length ? v : null) } });
  return { store, sync, clock, file, state: () => state };
}
function standIn() {
  let file = null;
  const sent = [];
  return {
    sent,
    get: async () => (file ? { data: file.data, version: String(file.version) } : null),
    put: async (_p, data, { ifMatch, ifNoneMatch } = {}) => {
      if ((ifNoneMatch && file) || (ifMatch && (!file || String(file.version) !== String(ifMatch)))) throw Object.assign(new Error('changed'), { status: 412 });
      sent.push(Buffer.from(data));
      file = { data: Buffer.from(data), version: (file ? file.version : 0) + 1 };
      return { version: file.version };
    }
  };
}

// ---------- Cards ----------
test('a card: checked when it is saved; shown only as its brand and last four; the security code kept only when chosen', () => {
  const line = C.clean(CARD, { now: NOW });
  assert.equal(line.number, VISA);
  assert.equal(line.exp, '04/30');
  assert.equal(line.cvc, undefined, 'the security code is not kept unless the person chose to');
  assert.deepEqual(C.view(line, NOW), { id: line.card, brand: 'Visa', last4: '4242', keepsCvc: false, expired: false });
  assert.equal(C.clean({ ...CARD, keepCvc: true }, { now: NOW }).cvc, '737');
  assert.equal(C.view(C.clean({ ...CARD, number: MASTER }, { now: NOW }), NOW).brand, 'Mastercard');
  assert.equal(C.view(C.clean({ ...CARD, number: '378282246310005', cvc: '1234' }, { now: NOW }), NOW).brand, 'American Express');
  // In plain words, what is wrong.
  assert.throws(() => C.clean({ ...CARD, number: '' }, { now: NOW }), /Type the card number/);
  assert.throws(() => C.clean({ ...CARD, number: '4242424242424241' }, { now: NOW }), /isn’t right/);
  assert.throws(() => C.clean({ ...CARD, exp: '13/30' }, { now: NOW }), /month and year/);
  assert.throws(() => C.clean({ ...CARD, exp: '11/26' }, { now: NOW }), /expired/);
  assert.throws(() => C.clean({ ...CARD, name: '' }, { now: NOW }), /name on the card/);
  assert.throws(() => C.clean({ ...CARD, cvc: '', keepCvc: true }, { now: NOW }), /security code/);
  // Expiry as people type it.
  for (const [typed, kept] of [['4/30', '04/30'], ['04 / 2030', '04/30'], ['0430', '04/30'], ['04-30', '04/30']]) assert.equal(C.cleanExpiry(typed), kept, typed);
  assert.equal(C.expired('12/26', NOW), false, 'a card is good through the last day of its month');
  assert.equal(C.expired('11/26', NOW), true);
});

test('cards in the password store: beside the sign-ins, unreadable on disk, changed with empty boxes keeping what they had, removed', () => {
  const a = pc(null);
  a.store.save('example.com', 'sam@example.test', 'Correct-Horse-9!');
  const shown = a.store.cards.save(CARD);
  assert.deepEqual(shown, { id: shown.id, brand: 'Visa', last4: '4242', keepsCvc: false, expired: false });
  assert.deepEqual(a.store.cards.list(), [shown]);
  // The sign-ins are as they were: a card is not one, and a list of either never holds a secret.
  assert.deepEqual(a.store.list().map((l) => l.site), ['example.com']);
  assert.equal(JSON.stringify([a.store.list(), a.store.cards.list()]).includes(VISA), false);
  const disk = fs.readFileSync(a.file);
  for (const s of [VISA, 'Sam Rivera', '1 Test Street', '04/30']) assert.equal(disk.includes(Buffer.from(s)), false, `the file on disk holds “${s}”`);
  // Only the main process's own code gets the whole card.
  assert.equal(a.store.cards.secret(shown.id).number, VISA);
  assert.equal(a.store.cards.secret(shown.id).cvc, undefined);
  // Changed: the expiry and keeping the code; the number box left empty keeps the number.
  a.clock.t += 5000;
  const changed = a.store.cards.save({ exp: '08/31', cvc: '737', keepCvc: true }, shown.id);
  assert.deepEqual(changed, { id: shown.id, brand: 'Visa', last4: '4242', keepsCvc: true, expired: false });
  const whole = a.store.cards.secret(shown.id);
  assert.deepEqual([whole.number, whole.exp, whole.cvc, whole.name, whole.address.postal], [VISA, '08/31', '737', 'Sam Rivera', '90210']);
  // The code is dropped again when the person stops keeping it.
  a.store.cards.save({ keepCvc: false }, shown.id);
  assert.equal(a.store.cards.secret(shown.id).cvc, undefined);
  // The same number saved again is the same card; a second card is a second line.
  assert.equal(a.store.cards.save(CARD).id, shown.id);
  const second = a.store.cards.save({ ...CARD, number: MASTER });
  assert.deepEqual(a.store.cards.list().map((c) => `${c.brand} ${c.last4}`).sort(), ['Mastercard 4444', 'Visa 4242']);
  assert.equal(a.store.cards.remove(second.id), true);
  assert.equal(a.store.cards.remove(second.id), false);
  assert.equal(a.store.cards.secret(second.id), null);
  assert.throws(() => a.store.cards.save({ exp: '01/32' }, second.id), /isn’t saved any more/);
  assert.deepEqual(a.store.list().map((l) => l.site), ['example.com']);
});

test('cards sync with the passwords: the server is sent only ciphertext; a second PC gets the card with the code; a removal travels', async () => {
  const server = standIn();
  const a = pc(server);
  a.store.save('example.com', 'sam@example.test', 'Correct-Horse-9!');
  const card = a.store.cards.save({ ...CARD, keepCvc: true });
  assert.equal((await a.sync.pass()).state, 'on');
  const b64 = (s) => Buffer.from(s).toString('base64').replace(/=+$/, '');
  const secrets = [VISA, '4242', 'Sam Rivera', '1 Test Street', '90210', '04/30', 'Visa', a.sync.code(), a.state().key];
  const unreadable = () => {
    for (const body of server.sent) {
      const text = body.toString('utf8');
      for (const s of secrets) {
        assert.equal(text.includes(s), false, `the server was sent “${s}”`);
        assert.equal(text.includes(b64(s)), false);
      }
      assert.deepEqual(Object.keys(JSON.parse(text)).sort(), ['data', 'kea', 'nonce', 'salt', 'tag', 'v']);
    }
  };
  unreadable();
  const b = pc(server);
  assert.equal((await b.sync.pass()).state, 'needs-code');
  assert.deepEqual(b.store.cards.list(), [], 'nothing arrives until the sync code is typed');
  assert.deepEqual(await b.sync.useCode(a.sync.code()), { ok: true });
  assert.deepEqual(b.store.cards.list(), [{ id: card.id, brand: 'Visa', last4: '4242', keepsCvc: true, expired: false }]);
  assert.equal(b.store.cards.secret(card.id).number, VISA);
  assert.equal(b.store.secretFor('example.com').password, 'Correct-Horse-9!');
  // The newest change wins, both ways; a removal on one PC removes it on the other.
  b.clock.t += 60_000;
  b.store.cards.save({ exp: '09/31' }, card.id);
  await b.sync.pass();
  await a.sync.pass();
  assert.equal(a.store.cards.secret(card.id).exp, '09/31');
  a.clock.t += 120_000;
  a.store.cards.remove(card.id);
  await a.sync.pass();
  await b.sync.pass();
  assert.deepEqual(b.store.cards.list(), []);
  assert.equal(b.store.list().length, 1, 'the sign-ins are untouched');
  unreadable();
});

test('a card changed to another saved card’s number becomes that card, and its old line is noted as removed, so the sync doesn’t bring it back', async () => {
  const server = standIn();
  const a = pc(server);
  const visa = a.store.cards.save(CARD);
  const master = a.store.cards.save({ ...CARD, number: MASTER });
  await a.sync.pass();
  const b = pc(server);
  await b.sync.pass();
  assert.deepEqual(await b.sync.useCode(a.sync.code()), { ok: true });
  assert.equal(b.store.cards.list().length, 2);
  // On the first PC the Mastercard is changed to the Visa's number: one card, the Visa.
  a.clock.t += 60_000;
  const merged = a.store.cards.save({ number: VISA }, master.id);
  assert.equal(merged.id, visa.id);
  assert.deepEqual(a.store.cards.list().map((c) => `${c.brand} ${c.last4}`), ['Visa 4242']);
  assert.equal(a.store.cards.secret(master.id), null);
  // Both PCs sync, twice over: the Mastercard stays gone on both.
  for (let i = 0; i < 2; i++) {
    await a.sync.pass();
    await b.sync.pass();
  }
  assert.deepEqual(b.store.cards.list().map((c) => `${c.brand} ${c.last4}`), ['Visa 4242']);
  assert.deepEqual(a.store.cards.list().map((c) => `${c.brand} ${c.last4}`), ['Visa 4242']);
  // (Changing a card without making it another one leaves no such note: it is the same card.)
  a.clock.t += 60_000;
  assert.equal(a.store.cards.save({ exp: '09/31' }, visa.id).id, visa.id);
  assert.equal(a.store.cards.secret(visa.id).exp, '09/31');
});

const KEAC = process.env.KEAC_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'KeaC');
const noKeaC = fs.existsSync(path.join(KEAC, 'test', 'harness.mjs')) ? false : 'KeaC isn’t beside Kea here (set KEAC_DIR)';
test('cards against the real Kea account server: nothing it holds, on disk or in its database, is a card', { skip: noKeaC }, async () => {
  const { startKeaC } = await import(pathToFileURL(path.join(KEAC, 'test', 'harness.mjs')).href);
  const k = await startKeaC();
  try {
    const person = await k.person('card-sync@example.test');
    let ip = 0;
    const client = S.httpClient({ base: k.base, token: () => person.token, fetch: (u, init) => fetch(u, { ...init, headers: { ...init.headers, 'x-test-ip': `10.8.0.${++ip % 250}` } }), headers: { 'x-kea': '1', 'x-kea-client': 'Kea/0.221.0' } });
    const a = pc(client);
    const card = a.store.cards.save({ ...CARD, keepCvc: true });
    const first = await a.sync.pass();
    assert.equal(first.state, 'on', first.error);
    const b = pc(client);
    await b.sync.pass();
    assert.deepEqual(await b.sync.useCode(a.sync.code()), { ok: true });
    assert.equal(b.store.cards.secret(card.id).number, VISA);
    assert.equal(b.store.cards.secret(card.id).cvc, '737');
    const secrets = [VISA, 'Sam Rivera', '1 Test Street', '04/30', a.sync.code(), a.state().key];
    let files = 0;
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else {
          files++;
          const bytes = fs.readFileSync(p);
          for (const s of secrets) assert.equal(bytes.includes(Buffer.from(s)), false, `${e.name} on the server holds “${s}”`);
        }
      }
    };
    walk(k.dir);
    assert.ok(files > 0);
    const got = await fetch(`${k.base}/v1/files/passwords/store.bin`, { headers: { authorization: `Bearer ${person.token}`, 'x-test-ip': '10.8.1.1' } });
    assert.equal(got.status, 200);
    assert.ok(S.envelope(Buffer.from(await got.arrayBuffer())), 'what the server has is the sealed envelope');
  } finally {
    await k.close();
  }
});

// ---------- The price, read from the page by code ----------
test('the price: the pay button’s amount, else “due today”, else the total (never a subtotal), else the plan’s own box; no one amount is no price', () => {
  const t = (page) => {
    const r = P.totalOf(page);
    return r ? `${r.text} ${r.every || 'once'} (${r.from})` : null;
  };
  assert.equal(t({ button: 'Pay $20.00', text: 'Pro plan\nSubtotal $18.00\nPay $20.00' }), '$20.00 once (button)');
  assert.equal(t({ button: 'Subscribe', text: 'Pro, billed monthly.\nSubtotal\t$20.00\nTax\t$2.00\nTotal due today\t$22.00' }), '$22.00 month (due)');
  assert.equal(t({ button: 'Place order', text: 'Blue kettle $30.00\nShipping $4.99\nSubtotal $34.99\nTotal\n$37.44\nPlace order' }), '$37.44 once (total)');
  assert.equal(t({ button: 'Buy', text: 'Total: €24,90' }), '€24.90 once (total)');
  assert.equal(t({ button: 'Buy', text: 'Order total 1,234.50 USD' }), '$1234.50 once (total)');
  assert.equal(t({ button: 'Start plan', text: 'Total $240.00 per year' }), '$240.00 year (total)');
  // A prices page: several prices, so only the amount in the button's own box counts.
  const plans = 'Free\n$0 a month\nPro\n$22.00 a month\nTeam\n$99.00 a month';
  assert.equal(t({ button: 'Subscribe', text: plans, near: 'Pro\n$22.00 a month\n500,000 characters' }), '$22.00 month (near)');
  assert.equal(t({ button: 'Subscribe', text: plans }), null);
  assert.equal(t({ button: 'Subscribe', text: plans, near: 'Pro $22.00 a month, or $220.00 a year' }), null);
  // A total Kea can't be sure of is no price: two amounts on the line, or none on the page.
  assert.equal(t({ button: 'Pay', text: 'Total $25.00 (was $30.00)' }), null);
  assert.equal(t({ button: 'Pay', text: 'Thanks for shopping with us.' }), null);
  assert.equal(t({ button: 'Pay', text: 'Subtotal $18.00\nYou save $2.00' }), null);
  // The same amount is the same price; a different one is not.
  assert.equal(P.same(P.totalOf({ text: 'Total $22.00' }), { cents: 2200, currency: 'USD' }), true);
  assert.equal(P.same(P.totalOf({ text: 'Total $22.01' }), { cents: 2200, currency: 'USD' }), false);
  assert.equal(P.same(P.totalOf({ text: 'Total €22.00' }), { cents: 2200, currency: 'USD' }), false);
  assert.equal(P.same(null, { cents: 2200, currency: 'USD' }), false);
  assert.equal(P.words({ text: '$20.00' }, 'month'), '$20.00 a month');
  assert.equal(P.words({ text: '$20.00' }, ''), '$20.00');
});

test('the price is the total, not an amount from below the pay button: the button’s own words are no label, and a label takes the next line’s amount only above the button', () => {
  const t = (page) => {
    const r = P.totalOf(page);
    return r ? `${r.text} ${r.every || 'once'} (${r.from})` : null;
  };
  // ("Pay now" is the button, not a line that says what is paid now; the saving below it is not the price.)
  assert.equal(t({ button: 'Pay now', text: 'Order total\t$20.00\n\nPay now\n\nYou save $5.00 with annual billing' }), '$20.00 once (total)');
  assert.equal(t({ button: 'Pay now', text: 'Total: $149.99\nPay now\nFree shipping on orders over $50' }), '$149.99 once (total)');
  // (A line below the button with "total" in it and no amount takes nothing from the line after it.)
  assert.equal(t({ button: 'Place order', text: 'Items\nTotal $89.00\nPlace order\nItems in total: 3\nGift card balance: $10.00' }), '$89.00 once (total)');
  // The button's name is not what is written on it (an aria-label): its written words are still no label.
  assert.equal(t({ button: 'Submit payment', buttonText: 'Pay now', text: 'Total $31.00\nPay now\nGift card balance: $10.00' }), '$31.00 once (total)');
  // Where the button is can't be told from the text: a label with no amount on its own line names none.
  assert.equal(t({ button: 'Place order', text: 'Blue kettle $30.00\nShipping $4.99\nTotal\n$37.44' }), null);
  assert.equal(t({ button: 'Pay now', text: 'Kettle\nPay now\nTotal\n$5.00\nOther things $7.00' }), null);
  // Totals that don't agree are no price; the same total written twice is one.
  assert.equal(t({ button: 'Pay', text: 'Total $20.00\nPay\nOrder total $25.00' }), null);
  assert.equal(t({ button: 'Pay', text: 'Due today $20.00\nPay\nTotal due today $21.00' }), null);
  assert.equal(t({ button: 'Pay', text: 'Total $20.00\nKettle\nOrder total $20.00\nPay' }), '$20.00 once (total)');
});

test('what is charged later is part of the price: a free trial shows today’s amount and the one that follows; an amount typed in a box must be the total', () => {
  const trial = P.totalOf({ button: 'Start free trial', text: 'Pro plan\nDue today $0.00\nThen $20.00/month after your 7-day trial\nStart free trial' });
  assert.deepEqual([trial.text, trial.every, trial.then], ['$0.00', '', { cents: 2000, currency: 'USD', text: '$20.00', every: 'month' }]);
  assert.equal(P.words(trial, trial.every, trial.then), '$0.00 today, then $20.00 a month');
  // (Nothing due today, and the plan's price on a line of its own.)
  assert.equal(P.totalOf({ button: 'Start free trial', text: 'Pro\n$20.00 a month\nDue today $0.00\nStart free trial' }).then.text, '$20.00');
  assert.deepEqual(P.totalOf({ button: 'Subscribe', text: 'Total due today $1.00\nRenews at $240.00 on 1 January 2027\nSubscribe' }).then, { cents: 24000, currency: 'USD', text: '$240.00', every: '' });
  // Two later amounts Kea can't tell apart: no price.
  assert.equal(P.totalOf({ button: 'Start', text: 'Due today $0.00\nThen $20.00/month or $200.00/year\nStart' }), null);
  // An ordinary total has no later charge.
  assert.equal(P.totalOf({ button: 'Pay', text: 'Total $22.00 per month\nPay' }).then, undefined);
  // The same deal: the amount, how often, and what follows.
  const yearly = P.totalOf({ button: 'Subscribe', text: 'Total $20.00 yearly\nSubscribe' });
  const weekly = P.totalOf({ button: 'Subscribe', text: 'Total $20.00 per week\nSubscribe' });
  assert.deepEqual([yearly.every, weekly.every, P.same(yearly, weekly), P.sameDeal(yearly, weekly), P.sameDeal(yearly, { ...yearly })], ['year', 'week', true, false, true]);
  assert.equal(P.sameDeal(trial, { ...trial, then: { ...trial.then, cents: 2500 } }), false);
  assert.equal(P.sameDeal(trial, { cents: 0, currency: 'USD', every: '' }), false);
  // A box in the pay button's form with an amount typed in: the page's text doesn't show it, so the price must be it.
  const donate = { button: 'Donate', text: 'Minimum donation $1.00\nYour amount $\nDonate' };
  assert.equal(P.totalOf(donate).text, '$1.00', 'what the text alone gives');
  assert.equal(P.totalOf({ ...donate, typed: [{ kind: 'amount', value: '500' }] }), null);
  assert.equal(P.totalOf({ ...donate, typed: [{ kind: 'amount', value: '1.00' }] }).text, '$1.00');
  assert.equal(P.totalOf({ button: 'Donate $500.00', text: donate.text, typed: [{ kind: 'amount', value: '500' }] }).text, '$500.00');
  // A quantity other than one: only a total the page works out and labels is the price.
  assert.equal(P.totalOf({ button: 'Buy', text: 'Kettle\n$20.00\nBuy', typed: [{ kind: 'quantity', value: '3' }] }), null);
  assert.equal(P.totalOf({ button: 'Buy', text: 'Kettle\n$20.00\nBuy', typed: [{ kind: 'quantity', value: '1' }] }).text, '$20.00');
  assert.equal(P.totalOf({ button: 'Buy', text: 'Kettle $20.00 each\nTotal $60.00\nBuy', typed: [{ kind: 'quantity', value: '3' }] }).text, '$60.00');
});

// ---------- The approval ----------
/** A stand-in for the Kea browser: one checkout page per tab, and a count of what Kea did there. */
function fakeBrowser() {
  const tabs = new Map();
  const did = { fills: [], presses: [], clears: 0, opens: [] };
  const page = (o = {}) => ({ url: 'https://shop.example/checkout', title: 'Checkout', text: 'Kettle\nSubtotal $20.00\nTotal due today $22.00', button: 'Pay now', boxes: ['number', 'exp', 'cvc', 'name', 'postal'], filled: false, alive: true, ...o });
  return {
    did,
    tabs,
    put: (tab, o) => (tabs.set(tab, page(o)), tab),
    checkoutLook: async (tab, button) => {
      const p = tabs.get(tab);
      if (!p || !p.alive || !p.button || (button && String(button) !== p.button)) return { ok: false };
      return { ok: true, tab, url: p.url, title: p.title, text: p.text, button: p.button, near: p.near || '', typed: p.typed || [], cardBoxes: p.boxes, cardEmpty: !p.filled, cardElsewhere: !!p.elsewhere };
    },
    checkoutFill: async (tab, card, cvc) => {
      const p = tabs.get(tab);
      did.fills.push({ tab, number: card.number, cvc });
      p.filled = true;
      if (p.onFill) p.onFill(p);
      return { filled: p.noFill ? [] : p.boxes };
    },
    checkoutClear: async (tab) => {
      did.clears++;
      if (tabs.get(tab)) tabs.get(tab).filled = false;
    },
    checkoutPress: async (tab, button) => {
      const p = tabs.get(tab);
      if (p.disabled) return { ok: false, disabled: true };
      did.presses.push({ tab, button, text: p.text });
      if (p.next) tabs.set(tab, page(p.next));
      else Object.assign(p, { button: '', text: 'Thank you', boxes: [] });
      return { ok: true, page: { tab, title: 'Thank you', text: 'Thank you' } };
    },
    alive: (tab) => !!(tabs.get(tab) && tabs.get(tab).alive),
    open: async (url) => {
      did.opens.push(url);
      const tab = 900 + did.opens.length;
      tabs.set(tab, page({ url }));
      return { tab };
    }
  };
}
/** Kea's checkout with that browser, one saved card, and a press that counts only when the test makes one. */
function setup(o = {}) {
  const browser = fakeBrowser();
  const kept = path.join(dir, `k${++n}.bin`);
  const store = V.makeStore({ file: () => kept, safe, now: () => NOW });
  const card = store.cards.save(o.keepCvc ? { ...CARD, keepCvc: true } : CARD);
  const press = K.createPress({ now: () => clock.t });
  const clock = { t: NOW };
  const told = [];
  const recorded = [];
  const kea = K.createCheckout({
    browser,
    cards: () => store.cards,
    press,
    attended: (ctx) => !/^(pipeline|job):/.test(String(ctx.chat || '')),
    tell: (v) => told.push(JSON.parse(JSON.stringify(v))),
    shown: o.shown,
    payHost: (h) => h === 'pay.provider.example',
    record: (p) => recorded.push(p),
    who: (chat) => (/^pipeline:/.test(chat) ? 'the pipeline “Weekly order”' : 'a background job'),
    file: o.file,
    now: () => clock.t,
    waitMs: o.waitMs || 20_000
  });
  /** The AI's call, and the card it put up. */
  const ask = async (input = {}, chat = 'chat-1', more = {}) => {
    const before = told.length;
    const call = kea.request({ chat }, { tab: 1, button: 'Pay now', item: 'Blue kettle', ...input }, more);
    for (let i = 0; i < 50 && told.length === before; i++) await new Promise((r) => setTimeout(r, 5));
    return { call, id: (told[told.length - 1] || {}).id };
  };
  // (Kea's page says where each card's Approve button is; the person's click is the mouse coming up on it.)
  const BUTTON = { x: 200, y: 300, w: 80, h: 28, focused: false };
  const place = (box = BUTTON) => kea.list().forEach((p) => press.target(p.id, box));
  const mouse = () => (place(), press.note({ type: 'mouseUp', x: 230, y: 312 }));
  return { browser, store, card, press, clock, told, recorded, kea, ask, mouse, place, BUTTON };
}
const everything = (s, results) => JSON.stringify([s.told, results, s.kea.list()]);

test('Approve, with the person’s own press: the price checked, the card filled in by code, the button pressed once, the purchase written down', async () => {
  const s = setup();
  s.browser.put(1);
  const { call, id } = await s.ask();
  assert.deepEqual(s.kea.view(id), { id, state: 'waiting', origin: 'chat', chat: 'chat-1', vendor: 'shop.example', item: 'Blue kettle', price: '$22.00', every: '', needsCard: true, needsCvc: true, at: NOW });
  s.mouse();
  const v = await s.kea.decide(id, { approve: true, card: s.card.id, cvc: '737' });
  assert.equal(v.state, 'paid');
  assert.deepEqual(v.card, { brand: 'Visa', last4: '4242' });
  const r = await call;
  assert.equal(r.ok, true);
  assert.equal(r.state, 'paid');
  assert.match(r.text, /^The person approved this purchase in Kea \(Blue kettle, \$22\.00 at shop\.example\) and Kea pressed “Pay now” itself\./);
  assert.deepEqual(s.browser.did.fills, [{ tab: 1, number: VISA, cvc: '737' }]);
  assert.equal(s.browser.did.presses.length, 1);
  // One approval, one payment: a second answer, with a second press, finds nothing waiting.
  s.mouse();
  await assert.rejects(s.kea.decide(id, { approve: true, card: s.card.id, cvc: '737' }), /isn’t waiting any more/);
  assert.equal(s.browser.did.presses.length, 1);
  // Written down: what, how much, how often, where, which card (brand and last four), when, approved by the person.
  assert.deepEqual(s.recorded, [{ at: new Date(NOW).toISOString(), id, vendor: 'shop.example', where: 'https://shop.example/checkout', item: 'Blue kettle', amount: '$22.00', cents: 2200, currency: 'USD', every: 'once', card: 'Visa ending 4242', approvedBy: 'the person, with their own press on Approve in Kea’s window', chat: 'chat-1' }]);
  // Nothing the window, the AI or the log was given holds the card.
  const all = everything(s, [r, v, s.recorded]);
  for (const secret of [VISA, '737', 'Sam Rivera', '04/30', '1 Test Street']) assert.equal(all.includes(secret), false, secret);
});

test('no press of the person’s, no purchase: an answer with no real press is turned away, and a press is used up by one answer', async () => {
  const s = setup();
  s.browser.put(1);
  const { id } = await s.ask();
  const mine = /Kea only takes “Approve” from your own click or tap on that button, in Kea’s window\./;
  await assert.rejects(s.kea.decide(id, { approve: true, card: s.card.id, cvc: '737' }), mine);
  // What is not a press: a key going down that isn't Enter, the keys voice is held with, Enter with Ctrl held, a
  // mouse button going down, the pointer moving.
  for (const ev of [{ type: 'keyDown', key: 'a' }, { type: 'rawKeyDown', key: ' ', modifiers: ['control'] }, { type: 'keyUp', key: ' ' }, { type: 'rawKeyDown', key: 'Enter', modifiers: ['control'] }, { type: 'mouseDown' }, { type: 'mouseMove' }, { type: 'mouseWheel' }, null]) {
    s.press.note(ev);
    await assert.rejects(s.kea.decide(id, { approve: true, card: s.card.id, cvc: '737' }), mine, JSON.stringify(ev));
  }
  // A press from a while ago is not one for this answer.
  s.mouse();
  s.clock.t += 2600;
  await assert.rejects(s.kea.decide(id, { approve: true, card: s.card.id, cvc: '737' }), mine);
  assert.equal(s.browser.did.presses.length, 0);
  assert.equal(s.browser.did.fills.length, 0, 'the card was never filled in');
  assert.equal(s.kea.view(id).state, 'waiting', 'the card still waits for the person');
  // A real press somewhere else in Kea's window is not a press on Approve: a click beside the button, a click
  // when Kea's page hasn't said where the button is, Enter typed while the button isn't in focus (the chat box).
  s.place();
  for (const ev of [{ type: 'mouseUp', x: 199, y: 312 }, { type: 'mouseUp', x: 230, y: 329 }, { type: 'mouseUp', x: 20, y: 20 }, { type: 'mouseUp' }, { type: 'gestureTap' }, { type: 'rawKeyDown', key: 'Enter' }, { type: 'keyDown', key: 'Enter' }]) {
    s.press.note(ev);
    await assert.rejects(s.kea.decide(id, { approve: true, card: s.card.id, cvc: '737' }), mine, JSON.stringify(ev));
  }
  s.press.target(id, null);
  s.press.note({ type: 'mouseUp', x: 230, y: 312 });
  await assert.rejects(s.kea.decide(id, { approve: true, card: s.card.id, cvc: '737' }), mine, 'no button on screen');
  // (The button moved after the click that missed it: the click is still a miss.)
  s.press.target(id, { ...s.BUTTON, focused: true });
  s.press.note({ type: 'rawKeyDown', key: 'Enter' });
  s.press.target(id, { ...s.BUTTON, focused: false });
  s.press.note({ type: 'mouseUp', x: 5, y: 5 });
  await assert.rejects(s.kea.decide(id, { approve: true, card: s.card.id, cvc: '737' }), mine, 'the last press counts');
  assert.equal(s.browser.did.presses.length, 0);
  assert.equal(s.kea.view(id).state, 'waiting');
  // Enter while the Approve button is in focus is a press; so is a tap on it.
  s.press.target(id, { ...s.BUTTON, focused: true });
  s.press.note({ type: 'rawKeyDown', key: 'Enter' });
  assert.equal((await s.kea.decide(id, { approve: true, card: s.card.id, cvc: '737' })).state, 'paid');
  // One press, one answer: the press that approved one purchase approves no other.
  const t = setup();
  t.browser.put(1);
  t.browser.put(2);
  const one = await t.ask({ tab: 1 });
  const two = await t.ask({ tab: 2, item: 'Red kettle' });
  t.place();
  t.press.note({ type: 'gestureTap', x: 230, y: 312 });
  assert.equal((await t.kea.decide(one.id, { approve: true, card: t.card.id, cvc: '737' })).state, 'paid');
  await assert.rejects(t.kea.decide(two.id, { approve: true, card: t.card.id, cvc: '737' }), mine);
  assert.equal(t.browser.did.presses.length, 1);
  // A press on one card's Approve button approves that card, not the one below it.
  const u = setup();
  u.browser.put(1);
  u.browser.put(2);
  const first = await u.ask({ tab: 1 });
  const second = await u.ask({ tab: 2, item: 'Red kettle' });
  u.press.target(first.id, { x: 200, y: 100, w: 80, h: 28 });
  u.press.target(second.id, { x: 200, y: 300, w: 80, h: 28 });
  u.press.note({ type: 'mouseUp', x: 230, y: 112 });
  await assert.rejects(u.kea.decide(second.id, { approve: true, card: u.card.id, cvc: '737' }), mine);
  u.press.note({ type: 'mouseUp', x: 230, y: 112 });
  assert.equal((await u.kea.decide(first.id, { approve: true, card: u.card.id, cvc: '737' })).state, 'paid');
});

test('the price that is charged is the one that was approved: how often it is charged, what follows a trial, and an amount typed in a box are part of it', async () => {
  // How often changed, the amount didn't: "$20.00 a year" became "$20.00 a week".
  const s = setup();
  s.browser.put(1, { text: 'Pro\nTotal $20.00 yearly\nPay now' });
  const a = await s.ask();
  assert.deepEqual([s.kea.view(a.id).price, s.kea.view(a.id).every], ['$20.00', 'year']);
  s.browser.tabs.get(1).text = 'Pro\nTotal $20.00 per week\nPay now';
  s.mouse();
  const v = await s.kea.decide(a.id, { approve: true, card: s.card.id, cvc: '737' });
  assert.deepEqual([v.state, v.why], ['cancelled', 'The price on the page changed from $20.00 a year to $20.00 a week after it was shown to the person, so Kea didn’t pay.']);
  assert.match((await a.call).text, /Nothing was paid\. Call this again: Kea shows the person the new total to approve\.$/);
  assert.deepEqual([s.browser.did.fills.length, s.browser.did.presses.length, s.recorded.length], [0, 0, 0]);
  // The same once the card is in.
  const s2 = setup();
  s2.browser.put(1, { text: 'Total $20.00 yearly\nPay now', onFill: (p) => (p.text = 'Total $20.00 monthly\nPay now') });
  const a2 = await s2.ask();
  s2.mouse();
  const v2 = await s2.kea.decide(a2.id, { approve: true, card: s2.card.id, cvc: '737' });
  assert.deepEqual([v2.state, s2.browser.did.clears, s2.browser.did.presses.length], ['cancelled', 1, 0]);
  // How often the AI said (the page says nothing) is not something the page can change; the page starting to say
  // something else is.
  const s3 = setup();
  s3.browser.put(1, { text: 'Total $240.00\nPay now' });
  const a3 = await s3.ask({ every: 'year' });
  s3.browser.tabs.get(1).text = 'Total $240.00 a month\nPay now';
  s3.mouse();
  assert.match((await s3.kea.decide(a3.id, { approve: true, card: s3.card.id, cvc: '737' })).why, /changed from \$240\.00, with no word on how often to \$240\.00 a month/);
  // A free trial: the card shows what is due today and what follows; both are written down.
  const t = setup();
  t.browser.put(1, { text: 'Pro plan\nDue today $0.00\nThen $20.00/month after your 7-day trial\nStart free trial', button: 'Start free trial' });
  const b = await t.ask({ button: 'Start free trial', item: 'Pro' });
  const shown = t.kea.view(b.id);
  assert.deepEqual([shown.price, shown.every, shown.then], ['$0.00', '', { price: '$20.00', every: 'month' }]);
  t.mouse();
  assert.equal((await t.kea.decide(b.id, { approve: true, card: t.card.id, cvc: '737' })).state, 'paid');
  assert.match((await b.call).text, /\(Pro, \$0\.00 today, then \$20\.00 a month at shop\.example\)/);
  assert.deepEqual([t.recorded[0].amount, t.recorded[0].every, t.recorded[0].then], ['$0.00', 'once', '$20.00 a month']);
  // The amount that follows the trial changed after the card was shown: not paid.
  const u = setup();
  u.browser.put(1, { text: 'Due today $0.00\nThen $20.00/month after your 7-day trial\nStart free trial', button: 'Start free trial' });
  const c = await u.ask({ button: 'Start free trial' });
  u.browser.tabs.get(1).text = 'Due today $0.00\nThen $90.00/month after your 7-day trial\nStart free trial';
  u.mouse();
  const w = await u.kea.decide(c.id, { approve: true, card: u.card.id, cvc: '737' });
  assert.deepEqual([w.state, w.why], ['cancelled', 'The price on the page changed from $0.00 today, then $20.00 a month to $0.00 today, then $90.00 a month after it was shown to the person, so Kea didn’t pay.']);
  assert.equal(u.browser.did.presses.length, 0);
  // An amount typed in a box of the pay button's form that the page's total doesn't show: no approval card.
  const x = setup();
  x.browser.put(1, { text: 'Minimum donation $1.00\nYour amount $\nDonate', button: 'Donate', typed: [{ kind: 'amount', value: '500' }] });
  const none = await x.kea.request({ chat: 'chat-1' }, { tab: 1, button: 'Donate', item: 'A donation' });
  assert.deepEqual([none.ok, none.state, none.text], [false, 'no', K.TYPED]);
  assert.deepEqual(x.told, []);
  // Typed after the card was shown: not paid.
  const y = setup();
  y.browser.put(1, { text: 'Minimum donation $1.00\nYour amount $\nDonate', button: 'Donate', typed: [{ kind: 'amount', value: '1' }] });
  const d = await y.ask({ button: 'Donate' });
  assert.equal(y.kea.view(d.id).price, '$1.00');
  y.browser.tabs.get(1).typed = [{ kind: 'amount', value: '500' }];
  y.mouse();
  const z = await y.kea.decide(d.id, { approve: true, card: y.card.id, cvc: '737' });
  assert.deepEqual([z.state, y.browser.did.presses.length], ['cancelled', 0]);
  assert.match(z.why, /changed from \$1\.00 to something Kea can’t read/);
});

test('only over https: a checkout page on plain http gets no approval card, and one that turns into plain http is not paid', async () => {
  const s = setup();
  s.browser.put(1, { url: 'http://shop.example/checkout' });
  const none = await s.kea.request({ chat: 'chat-1' }, { tab: 1, button: 'Pay now', item: 'Blue kettle' });
  assert.deepEqual([none.ok, none.state], [false, 'no']);
  assert.match(none.text, /^This checkout page isn’t on a secure connection \(its address doesn’t start with https\), so Kea won’t pay there\./);
  assert.deepEqual([s.told, s.kea.list()], [[], []]);
  const t = setup();
  t.browser.put(1);
  const a = await t.ask();
  t.browser.tabs.get(1).url = 'http://shop.example/checkout';
  t.mouse();
  const v = await t.kea.decide(a.id, { approve: true, card: t.card.id, cvc: '737' });
  assert.deepEqual([v.state, v.why], ['cancelled', K.NOT_SECURE]);
  assert.deepEqual([t.browser.did.fills.length, t.browser.did.presses.length, t.recorded.length], [0, 0, 0]);
});

test('Don’t: nothing is filled in, nothing is pressed, and the AI is told not to try another way', async () => {
  const s = setup();
  s.browser.put(1);
  const { call, id } = await s.ask();
  assert.equal((await s.kea.decide(id, { approve: false })).state, 'declined');
  const r = await call;
  assert.deepEqual([r.ok, r.state, r.text], [false, 'declined', K.SAID_NO]);
  assert.deepEqual([s.browser.did.fills.length, s.browser.did.presses.length, s.recorded.length], [0, 0, 0]);
});

test('the total changed after it was shown: cancelled before the card goes in, or after it with the card taken out again; never paid', async () => {
  // Between the card being shown and Approve.
  const s = setup();
  s.browser.put(1);
  const a = await s.ask();
  s.browser.tabs.get(1).text = 'Kettle\nTotal due today $29.00';
  s.mouse();
  const v = await s.kea.decide(a.id, { approve: true, card: s.card.id, cvc: '737' });
  assert.equal(v.state, 'cancelled');
  assert.equal(v.why, 'The total on the page changed from $22.00 to $29.00 after it was shown to the person, so Kea didn’t pay.');
  const r = await a.call;
  assert.deepEqual([r.ok, r.state], [false, 'cancelled']);
  assert.match(r.text, /Nothing was paid\. Call this again: Kea shows the person the new total to approve\.$/);
  assert.deepEqual([s.browser.did.fills.length, s.browser.did.presses.length, s.recorded.length], [0, 0, 0]);
  // Once the card and the address are in (tax that shows only then).
  const t = setup();
  t.browser.put(1, { onFill: (p) => (p.text = 'Kettle\nTax $3.00\nTotal due today $25.00') });
  const b = await t.ask();
  t.mouse();
  const w = await t.kea.decide(b.id, { approve: true, card: t.card.id, cvc: '737' });
  assert.equal(w.why, 'The total on the page changed from $22.00 to $25.00 after it was shown to the person, so Kea didn’t pay.');
  assert.deepEqual([t.browser.did.fills.length, t.browser.did.clears, t.browser.did.presses.length, t.recorded.length], [1, 1, 0, 0]);
  // A total that can no longer be read, a page that moved to another site, a pay button that is gone: the same.
  for (const [change, why] of [
    [(p) => (p.text = 'Something went wrong'), /changed from \$22\.00 to something Kea can’t read/],
    [(p) => (p.url = 'https://elsewhere.example/checkout'), /moved to another site \(elsewhere\.example\)/],
    [(p) => (p.button = ''), /pay button is no longer on the page/],
    [(p) => (p.alive = false), /checkout page was closed/]
  ]) {
    const u = setup();
    u.browser.put(1);
    const c = await u.ask();
    change(u.browser.tabs.get(1));
    u.mouse();
    const x = await u.kea.decide(c.id, { approve: true, card: u.card.id, cvc: '737' });
    assert.equal(x.state, 'cancelled');
    assert.match(x.why, why);
    assert.equal(u.browser.did.presses.length, 0);
  }
});

test('no price Kea can read, or no pay button: no approval card at all', async () => {
  const s = setup();
  s.browser.put(1, { text: 'Free $0 a month\nPro $22.00 a month\nTeam $99.00 a month' });
  const none = await s.kea.request({ chat: 'chat-1' }, { tab: 1, button: 'Pay now', item: 'Pro' });
  assert.deepEqual([none.ok, none.state, none.text], [false, 'no', K.NO_PRICE]);
  const gone = await s.kea.request({ chat: 'chat-1' }, { tab: 7, item: 'Pro' });
  assert.deepEqual([gone.ok, gone.state, gone.text], [false, 'no', K.NO_BUTTON]);
  assert.deepEqual(s.told, []);
  assert.deepEqual(s.kea.list(), []);
});

test('the price and how often are the page’s, never the AI’s; the AI’s “every” is used only when the page doesn’t say', async () => {
  const s = setup();
  s.browser.put(1, { text: 'Pro\nTotal due today $22.00 per month' });
  const a = await s.ask({ item: 'Pro for $1.00, one time', every: 'once', price: '$1.00' });
  assert.deepEqual([s.kea.view(a.id).price, s.kea.view(a.id).every], ['$22.00', 'month']);
  await s.kea.decide(a.id, { approve: false });
  s.browser.put(2, { text: 'Pro\nTotal $240.00' });
  const b = await s.ask({ tab: 2, every: 'year' });
  assert.deepEqual([s.kea.view(b.id).price, s.kea.view(b.id).every], ['$240.00', 'year']);
});

test('the card and its security code: asked for when the page wants them and Kea doesn’t keep them; an expired card is turned away', async () => {
  const s = setup();
  s.browser.put(1);
  const a = await s.ask();
  s.mouse();
  await assert.rejects(s.kea.decide(a.id, { approve: true }), /Choose a card to pay with, or add one/);
  s.mouse();
  await assert.rejects(s.kea.decide(a.id, { approve: true, card: s.card.id }), /Type the card’s security code/);
  s.mouse();
  await assert.rejects(s.kea.decide(a.id, { approve: true, card: 'nope', cvc: '737' }), /Choose a card/);
  assert.equal(s.kea.view(a.id).state, 'waiting', 'still waiting: the person can put it right');
  assert.equal(s.browser.did.presses.length, 0);
  // Kept with the card (the person chose to): not asked for.
  const t = setup({ keepCvc: true });
  t.browser.put(1);
  const b = await t.ask();
  t.mouse();
  assert.equal((await t.kea.decide(b.id, { approve: true, card: t.card.id })).state, 'paid');
  assert.deepEqual(t.browser.did.fills, [{ tab: 1, number: VISA, cvc: '737' }]);
  // A page with no boxes for a card (the site has one on file): approved, pressed, nothing filled in.
  const u = setup();
  u.browser.put(1, { boxes: [] });
  const c = await u.ask();
  assert.deepEqual([u.kea.view(c.id).needsCard, u.kea.view(c.id).needsCvc], [false, false]);
  u.mouse();
  assert.equal((await u.kea.decide(c.id, { approve: true })).state, 'paid');
  assert.deepEqual([u.browser.did.fills.length, u.browser.did.presses.length], [0, 1]);
  assert.equal(u.recorded[0].card, 'none filled in by Kea');
  // An expired card.
  const x = setup();
  x.browser.put(1);
  const d = await x.ask();
  x.clock.t = Date.UTC(2030, 5, 1);
  x.mouse();
  await assert.rejects(x.kea.decide(d.id, { approve: true, card: x.card.id, cvc: '737' }), /expired/);
});

test('a plan’s own button that leads to the page asking for the card: the same approval goes on there, for the same total only', async () => {
  const s = setup();
  s.browser.put(1, { text: 'Free\n$0 a month\nPro\n$22.00 a month', near: 'Pro\n$22.00 a month', button: 'Subscribe', boxes: [], next: { text: 'Total due today $22.00', button: 'Subscribe' } });
  const a = await s.ask({ button: 'Subscribe', item: 'Pro' });
  assert.deepEqual([s.kea.view(a.id).price, s.kea.view(a.id).every, s.kea.view(a.id).needsCard], ['$22.00', 'month', false]);
  s.mouse();
  assert.equal((await s.kea.decide(a.id, { approve: true, card: s.card.id, cvc: '737' })).state, 'paid');
  assert.equal(s.browser.did.presses.length, 2, 'the plan’s button, then the checkout’s');
  assert.equal(s.browser.did.fills.length, 1);
  // The checkout it leads to shows another total: not paid there.
  const t = setup();
  t.browser.put(1, { text: 'Pro\n$22.00 a month', near: 'Pro\n$22.00 a month', button: 'Subscribe', boxes: [], next: { text: 'Total due today $26.40', button: 'Subscribe' } });
  const b = await t.ask({ button: 'Subscribe', item: 'Pro' });
  t.mouse();
  const v = await t.kea.decide(b.id, { approve: true, card: t.card.id, cvc: '737' });
  assert.equal(v.state, 'cancelled');
  assert.match(v.why, /changed from \$22\.00 to \$26\.40/);
  assert.deepEqual([t.browser.did.presses.length, t.browser.did.fills.length, t.recorded.length], [1, 0, 0]);
  // The plan's button leads to a page on another site that asks for the card: nothing is filled in there, the
  // purchase ends unpaid, and the AI is told to ask again for that site.
  const plans = { text: 'Pro\n$22.00 a month', near: 'Pro\n$22.00 a month', button: 'Subscribe', boxes: [] };
  const u = setup();
  u.browser.put(1, { ...plans, next: { url: 'https://collect.example/pay', text: 'Total due today $22.00', button: 'Subscribe' } });
  const c = await u.ask({ button: 'Subscribe', item: 'Pro' });
  u.mouse();
  const w = await u.kea.decide(c.id, { approve: true, card: u.card.id, cvc: '737' });
  assert.deepEqual([w.state, w.why], ['cancelled', '“Subscribe” led to a page on another site (collect.example) that asks for your card. You approved paying shop.example, not that site, so Kea stopped there.']);
  assert.deepEqual([u.browser.did.presses.length, u.browser.did.fills.length, u.recorded.length], [1, 0, 0]);
  const told = await c.call;
  assert.deepEqual([told.ok, told.state], [false, 'cancelled']);
  assert.match(told.text, /Nothing was paid\. Read the page the tab is on now\. If the person still wants this, call this again there: Kea asks them again, naming that site\.$/);
  // A subdomain is another host, and so is a look-alike.
  for (const url of ['https://pay.shop.example/checkout', 'https://shop.example.evil.test/checkout', 'https://xshop.example/checkout']) {
    const x = setup();
    x.browser.put(1, { ...plans, next: { url, text: 'Total due today $22.00', button: 'Subscribe' } });
    const d = await x.ask({ button: 'Subscribe', item: 'Pro' });
    x.mouse();
    assert.equal((await x.kea.decide(d.id, { approve: true, card: x.card.id, cvc: '737' })).state, 'cancelled', url);
    assert.equal(x.browser.did.fills.length, 0, url);
  }
  // A payment provider's own checkout page is where a shop may send the card: paid there, for the same total.
  const p = setup();
  p.browser.put(1, { ...plans, next: { url: 'https://pay.provider.example/c/123', text: 'Total due today $22.00', button: 'Subscribe' } });
  const e = await p.ask({ button: 'Subscribe', item: 'Pro' });
  p.mouse();
  assert.equal((await p.kea.decide(e.id, { approve: true, card: p.card.id, cvc: '737' })).state, 'paid');
  assert.deepEqual([p.browser.did.presses.length, p.browser.did.fills.length], [2, 1]);
  // The same site, but the card page is on plain http, or says another billing period: not paid.
  for (const [next, why] of [
    [{ url: 'http://shop.example/checkout', text: 'Total due today $22.00', button: 'Subscribe' }, /isn’t on a secure connection/],
    [{ text: 'Total due today $22.00 per week', button: 'Subscribe' }, /changed from \$22\.00 a month to \$22\.00 a week/]
  ]) {
    const q = setup();
    q.browser.put(1, { ...plans, next });
    const f = await q.ask({ button: 'Subscribe', item: 'Pro' });
    q.mouse();
    const r = await q.kea.decide(f.id, { approve: true, card: q.card.id, cvc: '737' });
    assert.equal(r.state, 'cancelled');
    assert.match(r.why, why);
    assert.equal(q.browser.did.fills.length, 0);
  }
});

test('a pipeline’s step and a background job can never pay: the purchase is queued, kept between starts, and bought only when the person approves it', async () => {
  const file = path.join(dir, 'purchases-waiting.json');
  const s = setup({ file });
  s.browser.put(1);
  const r = await s.kea.request({ chat: 'pipeline:weekly:2' }, { tab: 1, button: 'Pay now', item: 'Blue kettle' });
  assert.deepEqual([r.ok, r.state], [true, 'queued']);
  assert.match(r.text, /^Not bought: Kea buys something only when the person approves that purchase themselves, and no one is at this run to ask\. It now waits for them in Kea \(Blue kettle, \$22\.00 at shop\.example\)\./);
  const v = s.kea.view(r.id);
  assert.deepEqual([v.state, v.origin, v.from], ['queued', 'queue', 'the pipeline “Weekly order”']);
  // The same purchase asked for again (the pipeline's next run) is the same one, not a pile of them.
  const again = await s.kea.request({ chat: 'pipeline:weekly:2' }, { tab: 1, button: 'Pay now', item: 'Blue kettle' });
  assert.equal(again.id, r.id);
  const job = await s.kea.request({ chat: 'job:j1' }, { tab: 1, button: 'Pay now', item: 'Red kettle' });
  assert.equal(job.state, 'queued');
  assert.equal(s.kea.list().length, 2);
  assert.deepEqual([s.browser.did.fills.length, s.browser.did.presses.length], [0, 0]);
  // Kept between starts, with nothing of a card in the file.
  const kept = fs.readFileSync(file, 'utf8');
  assert.equal(JSON.parse(kept).waiting.length, 2);
  assert.equal(kept.includes(VISA) || kept.includes('737'), false);
  // A chat whose card can't be put on screen (no window, or the chat is closed) is queued too.
  const t = setup({ shown: async () => false });
  t.browser.put(1);
  const unseen = await t.kea.request({ chat: 'chat-1' }, { tab: 1, button: 'Pay now', item: 'Blue kettle' });
  assert.deepEqual([unseen.state, t.kea.view(unseen.id).origin], ['queued', 'queue']);
  // After a restart: still waiting. Its page is gone, so on Approve the checkout is opened again and must show the
  // same total.
  const u = setup({ file });
  assert.deepEqual(u.kea.list().map((p) => [p.state, p.item, p.price]), [['queued', 'Blue kettle', '$22.00'], ['queued', 'Red kettle', '$22.00']]);
  await assert.rejects(u.kea.decide(r.id, { approve: true, card: u.card.id, cvc: '737' }), /your own click or tap/);
  u.mouse();
  assert.equal((await u.kea.decide(r.id, { approve: true, card: u.card.id, cvc: '737' })).state, 'paid');
  assert.deepEqual(u.browser.did.opens, ['https://shop.example/checkout']);
  assert.equal(u.browser.did.presses.length, 1);
  assert.equal(u.recorded[0].askedBy, 'the pipeline “Weekly order”');
  assert.equal((await u.kea.decide(job.id, { approve: false })).state, 'declined');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).waiting, []);
});

test('waiting on the person: “not yet” keeps the same card; an answer after it is told once and is never a second purchase; a chat that ends takes its card with it', async () => {
  const s = setup({ waitMs: 30 });
  s.browser.put(1);
  const first = await s.kea.request({ chat: 'chat-1' }, { tab: 1, button: 'Pay now', item: 'Blue kettle' });
  assert.deepEqual([first.ok, first.state, first.text], [true, 'waiting', K.NOT_YET]);
  const second = await s.kea.request({ chat: 'chat-1' }, { tab: 1, button: 'Pay now', item: 'Blue kettle' });
  assert.equal(second.id, first.id);
  assert.equal(s.kea.list().length, 1);
  // The person approves between two calls: the next call says so, and does not put up a new card.
  s.mouse();
  await s.kea.decide(first.id, { approve: true, card: s.card.id, cvc: '737' });
  const third = await s.kea.request({ chat: 'chat-1' }, { tab: 1, button: 'Pay now', item: 'Blue kettle' });
  assert.deepEqual([third.id, third.state], [first.id, 'paid']);
  assert.equal(s.kea.list().length, 0);
  assert.equal(s.browser.did.presses.length, 1);
  // The chat stops while its card waits: the card ends, and an Approve after that buys nothing.
  const t = setup({ waitMs: 30 });
  t.browser.put(1);
  const w = await t.kea.request({ chat: 'chat-2' }, { tab: 1, button: 'Pay now', item: 'Blue kettle' });
  t.kea.release('chat-2');
  assert.equal(t.kea.view(w.id).state, 'cancelled');
  t.mouse();
  await assert.rejects(t.kea.decide(w.id, { approve: true, card: t.card.id, cvc: '737' }), /isn’t waiting any more/);
  assert.equal(t.browser.did.presses.length, 0);
});

test('where a card may be typed: the page’s own site and a fixed list of payment providers’ card frames, over https; nowhere else', () => {
  const B = require('../../electron/core/logins/keaBrowser.cjs');
  const k = (frame, top = 'https://shop.example') => B.cardFrameKind(top, frame);
  assert.deepEqual(B.CARD_PROVIDERS, ['js.stripe.com', '.js.stripe.com', '.braintreegateway.com', '.adyen.com', '.paypal.com', 'pay.google.com', '.squareup.com', 'web.squarecdn.com']);
  for (const o of ['https://js.stripe.com', 'https://b.js.stripe.com', 'https://assets.braintreegateway.com', 'https://checkoutshopper-live.adyen.com', 'https://checkoutshopper-test.adyen.com', 'https://www.paypal.com', 'https://pay.google.com', 'https://connect.squareup.com', 'https://web.squarecdn.com']) assert.equal(k(o), 'provider', o);
  for (const o of ['https://shop.example', 'https://www.shop.example', 'https://pay.shop.example', 'https://shop.example:8443']) assert.equal(k(o), 'site', o);
  assert.equal(k('https://shop.example', 'https://www.shop.example'), 'site');
  // Not the page's site and not a provider: an advert, a look-alike, a sibling on a shared host, a provider's
  // name inside another host, plain http, a frame with no origin of its own, something that isn't an address.
  for (const o of ['https://ads.example', 'https://xshop.example', 'https://shop.example.evil.test', 'https://js.stripe.com.evil.test', 'https://stripe.com', 'https://hooks.stripe.com', 'https://evil.squarecdn.com', 'https://evil-adyen.com', 'https://adyen.com.evil.test', 'http://js.stripe.com', 'http://shop.example', 'null', '', 'about:blank', 'data:text/html,x', 'file:///c:/x.html']) assert.equal(k(o), '', o);
  assert.equal(k('https://b.pages.example', 'https://a.pages.example'), '', 'a sibling host is not the page’s own site');
  // (The stand-in provider the Electron tests add is only taken in a development copy with local pages allowed.)
  B._test.cardProviders(['localhost']);
  assert.equal(k('http://localhost:5000', 'http://127.0.0.1:5000'), '');
  B._test.cardProviders([]);
});

test('card boxes only in a part of the page Kea doesn’t recognise: the card says so, Approve is refused, nothing is filled or pressed', async () => {
  const s = setup();
  s.browser.put(1, { boxes: [], elsewhere: true });
  const a = await s.ask();
  assert.equal(s.kea.view(a.id).unknownCard, true);
  assert.equal(s.kea.view(a.id).needsCard, false);
  s.mouse();
  await assert.rejects(s.kea.decide(a.id, { approve: true, card: s.card.id, cvc: '737' }), /asks for your card in a part Kea doesn’t recognise, so Kea won’t fill it in/);
  assert.equal(s.kea.view(a.id).state, 'waiting');
  assert.equal((await s.kea.decide(a.id, { approve: false })).state, 'declined');
  assert.deepEqual([s.browser.did.fills.length, s.browser.did.presses.length], [0, 0]);
  // Such a frame turns up after the card was shown: cancelled at Approve, before anything is filled in.
  const t = setup();
  t.browser.put(1);
  const b = await t.ask();
  Object.assign(t.browser.tabs.get(1), { boxes: [], elsewhere: true });
  t.mouse();
  const v = await t.kea.decide(b.id, { approve: true, card: t.card.id, cvc: '737' });
  assert.deepEqual([v.state, v.why], ['cancelled', K.UNKNOWN_PART]);
  assert.deepEqual([t.browser.did.fills.length, t.browser.did.presses.length], [0, 0]);
  // Beside the page's own card boxes it changes nothing: the page's boxes are filled (the browser fills no other).
  const u = setup();
  u.browser.put(1, { elsewhere: true });
  const c = await u.ask();
  assert.equal(u.kea.view(c.id).unknownCard, undefined);
  u.mouse();
  assert.equal((await u.kea.decide(c.id, { approve: true, card: u.card.id, cvc: '737' })).state, 'paid');
});

// ---------- The gate ----------
test('the gate: Kea’s own purchase tool asks with its approval card, not the gate’s question; no other tool can claim that', async () => {
  const asked = [];
  const gate = createGate({ ask: async (q) => (asked.push(q), false) });
  const r = createRegistry();
  const rec = (id, more) => ({ id, description: `${id} pays`, effect: 'spends-money', approval: 'purchase', input_schema: { type: 'object', properties: {} }, run: () => 'ran', ...more });
  r.add('core', [rec('browser_checkout', { source: 'core' })]);
  r.add('shop', [rec('shop_pay', { source: 'connector:shop' })]);
  const byId = Object.fromEntries((await r.list({})).map((x) => [x.id, x]));
  assert.equal(byId.browser_checkout.approval, 'purchase');
  assert.equal(byId.shop_pay.approval, undefined, 'a tool that isn’t Kea’s own can’t skip the question');
  assert.deepEqual(await gate.check({ record: byId.browser_checkout, input: {}, chat: 'c1' }), { allow: true, asked: false });
  const no = await gate.check({ record: byId.shop_pay, input: {}, chat: 'c1' });
  assert.equal(no.allow, false);
  assert.equal(asked.length, 1);
  // The browser's family: paying is one tool, with that approval.
  const fam = require('../../electron/core/logins/browserTools.cjs').family.records.find((x) => x.id === 'browser_checkout');
  assert.deepEqual([fam.effect, fam.approval], ['spends-money', 'purchase']);
});
