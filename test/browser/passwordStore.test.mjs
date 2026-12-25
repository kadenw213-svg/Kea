// The one password store and what travels with it (docs/contracts/stage15.md, sections 1 to 3): authenticator codes
// (totp.cjs), the store's merge between PCs (vault.cjs), the sync through the Kea account that the server can't read
// (vaultSync.cjs, against a stand-in server here and against the real KeaC working tree when it is beside Kea),
// bringing passwords in from another browser's export (passwordImport.cjs), and codes and links from email
// (mailCodes.cjs). No Electron, no network off this PC, no real account.
//   node --test test/browser/passwordStore.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const totp = require('../../electron/core/logins/totp.cjs');
const V = require('../../electron/core/logins/vault.cjs');
const S = require('../../electron/core/logins/vaultSync.cjs');
const I = require('../../electron/core/logins/passwordImport.cjs');
const M = require('../../electron/core/logins/mailCodes.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-store-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
// (Windows' protection, stood in for: the bytes on disk are not the text.)
const safe = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(`enc:${Buffer.from(s, 'utf8').toString('base64')}`), decryptString: (b) => Buffer.from(String(b).slice(4), 'base64').toString('utf8') };
let n = 0;
/** One PC: its store, its sync state, its clock. */
function pc(client, { on = () => true } = {}) {
  const id = ++n;
  const clock = { t: Date.UTC(2026, 11, 24, 12) + id * 1000 };
  const store = V.makeStore({ file: () => path.join(dir, `pc${id}-logins.bin`), safe, now: () => clock.t });
  let state = null;
  const sync = S.createSync({ store, client: () => client, on, state: { read: () => state, write: (v) => (state = v && Object.keys(v).length ? v : null) } });
  return { store, sync, clock, state: () => state };
}
/** A stand-in for the Kea account's file routes: one file, versions, If-Match. Keeps every body it was ever sent. */
function standIn() {
  let file = null;
  const sent = [];
  return {
    sent,
    file: () => file,
    get: async () => (file ? { data: file.data, version: String(file.version) } : null),
    put: async (_p, data, { ifMatch, ifNoneMatch } = {}) => {
      if ((ifNoneMatch && file) || (ifMatch && (!file || String(file.version) !== String(ifMatch)))) throw Object.assign(new Error('changed'), { status: 412 });
      sent.push(Buffer.from(data));
      file = { data: Buffer.from(data), version: (file ? file.version : 0) + 1 };
      return { version: file.version };
    }
  };
}

// ---------- Authenticator codes ----------
test('authenticator codes: the RFC 6238 test values, and what a setup page gives', () => {
  const b32 = (s) => {
    const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    let bits = '';
    for (const c of Buffer.from(s)) bits += c.toString(2).padStart(8, '0');
    return (bits.match(/.{1,5}/g) || []).map((x) => A[parseInt(x.padEnd(5, '0'), 2)]).join('');
  };
  const sha1 = { secret: b32('12345678901234567890'), digits: 8, period: 30, algorithm: 'SHA1' };
  for (const [at, code] of [[59, '94287082'], [1111111109, '07081804'], [1234567890, '89005924'], [20000000000, '65353130']]) assert.equal(totp.code(sha1, at * 1000), code);
  assert.equal(totp.code({ secret: b32('12345678901234567890123456789012'), digits: 8, period: 30, algorithm: 'SHA256' }, 59_000), '46119246');
  assert.equal(totp.code({ secret: b32('1234567890123456789012345678901234567890123456789012345678901234'), digits: 8, period: 30, algorithm: 'SHA512' }, 59_000), '90693936');
  // A key typed by hand (spaces, dashes, lower case) and the address behind a QR code.
  assert.deepEqual(totp.parse('jbsw y3dp-ehpk 3pxp jbsw y3dp'), { secret: 'JBSWY3DPEHPK3PXPJBSWY3DP', digits: 6, period: 30, algorithm: 'SHA1' });
  assert.deepEqual(totp.parse('otpauth://totp/Acme:sam%40example.test?secret=JBSWY3DPEHPK3PXP&issuer=Acme&digits=8&period=60&algorithm=SHA256'), { secret: 'JBSWY3DPEHPK3PXP', digits: 8, period: 60, algorithm: 'SHA256' });
  for (const bad of ['', 'hello', 'otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP', 'JBSW', '1234567890123456']) assert.equal(totp.parse(bad), null, bad);
  assert.ok(totp.left({ period: 30 }, 29_000) === 1000);
});

// ---------- The store ----------
test('the store: sign-ins, the account’s authenticator, removal; nothing on disk is readable and a list never holds a secret', () => {
  const a = pc(null);
  a.store.save('https://www.Example.com/login', 'Sam@Example.test', 'pw-one-1234', { made: true });
  a.store.setTotp('example.com', 'sam@example.test', 'JBSWY3DPEHPK3PXP');
  a.store.save('shop.example.org', 'sam', 'pw-two-5678');
  assert.deepEqual(a.store.list().map((l) => [l.site, l.username, !!l.made, !!l.twoStep]), [['example.com', 'Sam@Example.test', true, true], ['shop.example.org', 'sam', false, false]]);
  assert.equal(JSON.stringify(a.store.list()).includes('pw-one-1234'), false);
  assert.equal(JSON.stringify(a.store.list()).includes('JBSWY3DP'), false);
  // (A changed password keeps the authenticator and that Kea made the account.)
  a.store.save('example.com', 'sam@example.test', 'pw-one-changed');
  const s = a.store.secretFor('accounts.example.com');
  assert.deepEqual([s.username, s.password, s.totp, s.made], ['sam@example.test', 'pw-one-changed', 'JBSWY3DPEHPK3PXP', true]);
  assert.equal(a.store.secretFor('example.com.evil.test'), null, 'only its own site and subdomains');
  const raw = fs.readFileSync(path.join(dir, 'pc1-logins.bin'), 'utf8');
  assert.equal(/pw-one|example\.com/.test(raw), false);
  a.store.remove('shop.example.org', 'sam');
  assert.equal(a.store.list().length, 1);
  assert.equal(a.store.snapshot().filter((x) => x.gone).length, 1, 'a removed sign-in leaves a line saying when it went');
});

test('two PCs’ stores merge: the newest change wins, a removal included, and old removal notes are dropped', () => {
  const t = (d) => new Date(Date.UTC(2026, 11, d)).toISOString();
  const mine = [
    { site: 'a.com', username: 'sam', password: 'old', updated: t(1) },
    { site: 'b.com', username: 'sam', password: 'mine-newer', updated: t(9) },
    { site: 'c.com', username: 'sam', password: 'still here', updated: t(2) },
    { site: 'd.com', username: 'sam', gone: t(8) }
  ];
  const theirs = [
    { site: 'a.com', username: 'SAM', password: 'new', updated: t(5), totp: 'JBSWY3DPEHPK3PXP' },
    { site: 'b.com', username: 'sam', password: 'theirs-older', updated: t(3) },
    { site: 'c.com', username: 'sam', gone: t(6) },
    { site: 'd.com', username: 'sam', password: 'older than its removal', updated: t(7) },
    { site: 'e.com', username: 'kit', password: 'only theirs', updated: t(4) },
    { site: 'f.com', username: 'x', gone: '2025-01-01T00:00:00.000Z' }
  ];
  const merged = V.merge(mine, theirs, Date.UTC(2026, 11, 24));
  const out = merged.list;
  assert.equal(merged.changed, true);
  assert.equal(V.merge(out, theirs, Date.UTC(2026, 11, 24)).changed, false, 'merging the same again changes nothing');
  const by = Object.fromEntries(out.map((x) => [x.site, x]));
  assert.equal(by['a.com'].password, 'new');
  assert.equal(by['a.com'].totp, 'JBSWY3DPEHPK3PXP');
  assert.equal(by['b.com'].password, 'mine-newer');
  assert.ok(by['c.com'].gone && !by['c.com'].password, 'removed on the other PC after it was last changed here');
  assert.ok(by['d.com'].gone, 'removed here after the other PC last changed it');
  assert.equal(by['e.com'].password, 'only theirs');
  assert.equal(by['f.com'], undefined, 'a removal note older than 180 days is dropped');
  // (The same either way round.)
  const flat = (l) => JSON.stringify(l.map((x) => [x.site, x.password || '', x.gone || '']).sort());
  assert.equal(flat(V.merge(theirs, mine, Date.UTC(2026, 11, 24)).list), flat(out));
});

// ---------- The sync ----------
test('sync: the first PC makes the code; the server gets only ciphertext; a second PC needs the code once, then both agree', async () => {
  const server = standIn();
  const a = pc(server);
  a.store.save('example.com', 'sam@example.test', 'Correct-Horse-9!', { made: true });
  a.store.setTotp('example.com', 'sam@example.test', 'JBSWY3DPEHPK3PXP');
  assert.equal((await a.sync.pass()).state, 'on');
  const code = a.sync.code();
  assert.match(code, /^([A-HJ-NP-Z2-9]{4}-){5}[A-HJ-NP-Z2-9]{4}$/);
  assert.deepEqual(Object.keys(a.sync.status()).sort(), ['at', 'error', 'hasCode', 'state'], 'the status never carries the code or the key');
  // What the server has: no site, user name, password, authenticator secret, code or key, in any encoding it could read.
  const b64 = (s) => Buffer.from(s).toString('base64');
  for (const body of server.sent) {
    const text = body.toString('utf8');
    for (const secret of ['example.com', 'sam@example.test', 'Correct-Horse-9!', 'JBSWY3DPEHPK3PXP', code, code.replace(/-/g, ''), a.state().key]) {
      assert.equal(text.includes(secret), false, `the server was sent “${secret}”`);
      assert.equal(text.includes(b64(secret).replace(/=+$/, '')), false);
    }
    assert.deepEqual(Object.keys(JSON.parse(text)).sort(), ['data', 'kea', 'nonce', 'salt', 'tag', 'v']);
  }
  // A second PC, with a sign-in of its own: nothing is sent or taken until the code is typed.
  const b = pc(server);
  b.store.save('other.org', 'sam', 'pw-b-12345');
  assert.equal((await b.sync.pass()).state, 'needs-code');
  assert.equal(server.sent.length, 1);
  assert.equal(b.store.list().length, 1);
  assert.equal((await b.sync.useCode('AAAA-BBBB-CCCC-DDDD-EEEE-FFFF')).ok, false);
  assert.match((await b.sync.useCode('nope')).error, /isn’t a sync code/);
  assert.deepEqual(await b.sync.useCode(code.toLowerCase().replace(/-/g, ' ')), { ok: true });
  assert.deepEqual(b.store.list().map((l) => [l.site, !!l.twoStep]).sort(), [['example.com', true], ['other.org', false]]);
  assert.equal(b.store.secretFor('example.com').password, 'Correct-Horse-9!');
  assert.equal(b.store.secretFor('example.com').totp, 'JBSWY3DPEHPK3PXP');
  // The first PC gets the second's; a removal on one goes to the other; nothing more is sent when nothing changed.
  await a.sync.pass();
  assert.equal(a.store.secretFor('other.org').password, 'pw-b-12345');
  const sentBefore = server.sent.length;
  await a.sync.pass();
  await b.sync.pass();
  assert.equal(server.sent.length, sentBefore, 'no write when both already agree');
  b.clock.t += 60_000;
  b.store.remove('example.com', 'sam@example.test');
  await b.sync.pass();
  await a.sync.pass();
  assert.deepEqual(a.store.list().map((l) => l.site), ['other.org']);
  for (const body of server.sent) assert.equal(/example\.com|other\.org|pw-b-12345/.test(body.toString('utf8')), false);
});

test('sync: two PCs writing at once never overwrite each other; switched off or signed out sends nothing', async () => {
  const server = standIn();
  const a = pc(server);
  a.store.save('one.com', 'sam', 'pw-1-abcdef');
  await a.sync.pass();
  const b = pc(server);
  await b.sync.useCode(a.sync.code());
  // Both change something, and the second's write loses the race once.
  a.clock.t += 5000;
  b.clock.t += 6000;
  a.store.save('two.com', 'sam', 'pw-2-abcdef');
  b.store.save('three.com', 'sam', 'pw-3-abcdef');
  const realGet = server.get;
  let raced = false;
  server.get = async () => {
    const r = await realGet();
    if (!raced) {
      raced = true;
      await a.sync.pass(); // (the other PC writes between this PC's read and its write)
    }
    return r;
  };
  assert.equal((await b.sync.pass()).state, 'on');
  server.get = realGet;
  await a.sync.pass();
  for (const p of [a, b]) assert.deepEqual(p.store.list().map((l) => l.site).sort(), ['one.com', 'three.com', 'two.com']);
  // Switched off (Settings → AI → Advanced), or signed out.
  const quiet = standIn();
  const off = pc(quiet, { on: () => false });
  off.store.save('x.com', 'sam', 'pw-x-abcdef');
  assert.equal((await off.sync.pass()).state, 'off');
  const out = pc(null);
  assert.equal((await out.sync.pass()).state, 'signed-out');
  assert.equal(quiet.sent.length, 0);
  // A file that isn't Kea's is never overwritten.
  const odd = standIn();
  await odd.put('', Buffer.from('not ours'));
  const c = pc(odd);
  c.store.save('y.com', 'sam', 'pw-y-abcdef');
  assert.equal((await c.sync.pass()).state, 'error');
  assert.equal(odd.file().data.toString(), 'not ours');
});

const KEAC = process.env.KEAC_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'KeaC');
const noKeaC = fs.existsSync(path.join(KEAC, 'test', 'harness.mjs')) ? false : 'KeaC isn’t beside Kea here (set KEAC_DIR)';
test('sync against the real Kea account server: it stores the file and can read none of it; no server change is needed', { skip: noKeaC }, async () => {
  const { startKeaC } = await import(pathToFileURL(path.join(KEAC, 'test', 'harness.mjs')).href);
  const k = await startKeaC();
  try {
    const person = await k.person('store-sync@example.test');
    let ip = 0;
    const client = S.httpClient({ base: k.base, token: () => person.token, fetch: (u, init) => fetch(u, { ...init, headers: { ...init.headers, 'x-test-ip': `10.9.0.${++ip % 250}` } }), headers: { 'x-kea': '1', 'x-kea-client': 'Kea/0.213.0' } });
    const a = pc(client);
    a.store.save('example.com', 'sam@example.test', 'Correct-Horse-9!');
    a.store.setTotp('example.com', 'sam@example.test', 'JBSWY3DPEHPK3PXP');
    const first = await a.sync.pass();
    assert.equal(first.state, 'on', first.error);
    const b = pc(client);
    assert.equal((await b.sync.pass()).state, 'needs-code');
    assert.deepEqual(await b.sync.useCode(a.sync.code()), { ok: true });
    assert.equal(b.store.secretFor('example.com').password, 'Correct-Horse-9!');
    b.clock.t += 60_000;
    b.store.save('second.org', 'sam', 'pw-from-b-1');
    await b.sync.pass();
    await a.sync.pass();
    assert.equal(a.store.secretFor('second.org').password, 'pw-from-b-1');
    // Everything the server holds, on disk and in its database: none of it readable.
    const secrets = ['example.com', 'sam@example.test', 'Correct-Horse-9!', 'JBSWY3DPEHPK3PXP', 'second.org', 'pw-from-b-1', a.sync.code(), a.sync.code().replace(/-/g, ''), a.state().key];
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
    // The server has the file, as bytes it can only hand back; another account can't have it.
    const got = await fetch(`${k.base}/v1/files/passwords/store.bin`, { headers: { authorization: `Bearer ${person.token}`, 'x-test-ip': '10.9.1.1' } });
    assert.equal(got.status, 200);
    assert.ok(S.envelope(Buffer.from(await got.arrayBuffer())));
    const other = await k.person('someone-else@example.test');
    const theirs = await fetch(`${k.base}/v1/files/passwords/store.bin`, { headers: { authorization: `Bearer ${other.token}`, 'x-test-ip': '10.9.1.2' } });
    assert.equal(theirs.status, 404);
  } finally {
    await k.close();
  }
});

// ---------- Passwords from another browser ----------
test('bringing in a browser’s exported passwords: Chrome, Edge and Firefox files; only website sign-ins; the file goes to the Recycle Bin', async () => {
  const chrome = 'name,url,username,password,note\r\nExample,https://www.example.com/login,sam@example.test,"pw,with ""quotes""",\r\nApp,android://abc@com.app/,sam,apppw,\r\nNo password,https://nopw.example.org/,sam,,\r\n';
  assert.deepEqual(I.parse(chrome), { items: [{ site: 'example.com', username: 'sam@example.test', password: 'pw,with "quotes"' }], skipped: 2 });
  const firefox = '"url","username","password","httpRealm","formActionOrigin","guid","timeCreated","timeLastUsed","timePasswordChanged"\n"https://accounts.firefox.example","kit","fx-pw-1",,"https://accounts.firefox.example","{1}","1","2","3"\n';
  assert.deepEqual(I.parse(firefox).items, [{ site: 'accounts.firefox.example', username: 'kit', password: 'fx-pw-1' }]);
  assert.throws(() => I.parse('a,b,c\n1,2,3\n'), /isn’t a passwords file/);
  const a = pc(null);
  a.store.save('example.com', 'sam@example.test', 'the one Kea has');
  const file = path.join(dir, 'Chrome Passwords.csv');
  fs.writeFileSync(file, `${chrome}Other,https://other.example.net,sam,other-pw-1,\r\n`);
  const trashed = [];
  const r = await I.importFile(file, { store: a.store, trash: async (f) => (trashed.push(f), fs.rmSync(f)) });
  assert.deepEqual(r, { added: 1, kept: 1, skipped: 2, removed: true });
  assert.equal(a.store.secretFor('example.com').password, 'the one Kea has', 'a sign-in Kea already has is left as it is');
  assert.equal(a.store.secretFor('other.example.net').password, 'other-pw-1');
  assert.deepEqual(trashed, [file]);
  assert.equal(JSON.stringify(r).includes('pw'), false, 'only counts come back');
});

// ---------- Codes and links from email ----------
test('codes and links from email: only the site’s own mail, only after Kea asked, each email once, links only to the site', async () => {
  const now = Date.UTC(2026, 11, 24, 12);
  const mail = [
    { id: 'old', from: 'Acme <no-reply@acme.com>', subject: 'Your Acme code', text: 'Your code is 111111', at: now - 3600_000 },
    { id: 'stranger', from: 'Totally Acme <security@acme-login.test>', subject: 'Acme verification code', text: 'Your Acme verification code is 999999', at: now + 1000 },
    { id: 'news', from: 'news@acme.com', subject: 'Acme in 2026', text: 'Our 2026 plans. Order 55512 shipped. © 2026 Acme', at: now + 2000 },
    { id: 'code', from: 'Acme <no-reply@mail.acme.com>', subject: 'Sign in to Acme', text: 'Hello Sam,\nUse 482 913 as your verification code. It ends in 10 minutes.', at: now + 3000 },
    { id: 'link', from: 'noreply@sendgrid.example', subject: 'Confirm your email', text: '', html: '<a href="https://app.acme.com/confirm?token=abc&amp;u=1">Confirm</a> <a href="https://evil.test/confirm?token=zzz">or here</a> <a href="https://acme.com/unsubscribe-prefs">prefs</a>', at: now + 4000 }
  ];
  const q = { host: 'www.acme.com', since: now };
  assert.deepEqual(M.find(mail, { ...q, want: 'code' }), { id: 'code', code: '482913' });
  assert.deepEqual(M.find(mail, { ...q, want: 'link' }), { id: 'link', link: 'https://app.acme.com/confirm?token=abc&u=1' });
  assert.equal(M.find(mail, { ...q, want: 'code', used: new Set(['code']) }), null, 'not the stranger’s, the newsletter’s or the old one');
  assert.equal(M.find(mail, { host: 'other.org', since: now, want: 'any' }), null);
  assert.equal(M.baseOf('mail.accounts.example.co.uk'), 'example.co.uk');
  // The reader: waits for the email, uses it once, and is off when the setting is.
  let box = [];
  let on = true;
  const reader = M.createReader({ sources: () => [async () => box], on: () => on, sleep: async () => (box = mail) });
  assert.equal(reader.available(), true);
  assert.deepEqual(await reader.waitFor({ host: 'acme.com', since: now, want: 'code', maxMs: 5000, everyMs: 10 }), { code: '482913' });
  assert.equal(await reader.waitFor({ host: 'acme.com', since: now, want: 'code', maxMs: 30, everyMs: 10 }), null, 'the same email is never used twice');
  on = false;
  assert.equal(reader.available(), false);
  assert.equal(await reader.waitFor({ host: 'acme.com', since: now, want: 'any', maxMs: 30, everyMs: 10 }), null);
});
