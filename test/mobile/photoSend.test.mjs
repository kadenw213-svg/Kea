// "Send photos to my PC" (mobile/src/photoSendCore.ts): names and the folder, skipping photos already sent, the size
// said before a big batch, the account's room, and the sender's handling of the server's answers (412, 429, 507,
// a broken connection, Stop). Then the whole way round against a real Kea Hub (KEAS_DIR, as test/hubsync does): a
// photo PUT the way PhotoSend.java sends it comes down byte for byte on the PC through hubsync.cjs, into
// Documents/Phone photos, with the scope Kea cloud uses either way (keaCloud.syncOptions).
//   node --test test/mobile/photoSend.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { registerAndSignIn } from '../hubRegister.mjs';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const { createSync, httpClient, safeLocal } = require('../../electron/core/account/hubsync.cjs');
const { syncOptions } = require('../../electron/core/account/keaCloud.cjs');

let P;
before(async () => {
  const out = path.join(os.tmpdir(), `kea-photosend-${process.pid}.cjs`);
  await require('esbuild').build({ entryPoints: [path.resolve(here, '../../mobile/src/photoSendCore.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
  P = require(out);
  fs.rmSync(out, { force: true });
});

const MB = 1024 * 1024;
const photo = (name, size, id = name, type = 'image/jpeg') => ({ id, name, size, type });

test('the folder and names: plain, Windows-safe, encoded the way Kea on the PC reads them', () => {
  assert.equal(P.cleanFolder(''), 'Phone photos');
  assert.equal(P.cleanFolder(null), 'Phone photos');
  assert.equal(P.cleanFolder('  Trip / Lake: 2026  '), 'Trip Lake 2026');
  assert.equal(P.cleanFolder('...'), 'Phone photos');
  assert.equal(P.cleanFolder('nul'), 'Phone photos');
  assert.equal(P.remoteDir(''), 'kea/Documents/Phone photos/');
  assert.equal(P.cleanName('PXL_20261206_101500123.jpg', 'image/jpeg'), 'PXL_20261206_101500123.jpg');
  assert.equal(P.cleanName('IMG_0001', 'image/heic'), 'IMG_0001.heic');
  assert.equal(P.cleanName('', 'image/png', 3), 'Photo 3.png');
  assert.equal(P.cleanName('a:b*c?.jpg', 'image/jpeg'), 'a_b_c_.jpg');
  assert.equal(P.cleanName('con.jpg', 'image/jpeg'), '_con.jpg');
  assert.ok(P.cleanName('x'.repeat(300) + '.jpg', 'image/jpeg').length <= 120);
  assert.ok(P.cleanName('x'.repeat(300) + '.jpg', 'image/jpeg').endsWith('.jpg'));
  // A name with characters Kea storage doesn't take is encoded as ~hex~, and the PC turns it back into the same name.
  const p = P.remotePath('Phone photos', 'Lake #2 [sunset].jpg');
  assert.match(p, /^kea\/Documents\/Phone photos\/Lake ~23~2 ~5b~sunset~5d~\.jpg$/);
  assert.equal(safeLocal(p), 'Documents/Phone photos/Lake #2 [sunset].jpg');
  assert.equal(P.numbered('IMG_1.jpg', 2), 'IMG_1 (2).jpg');
});

test('a photo already sent (same name and size) is skipped; a different one with that name gets the next free name', () => {
  const dir = P.remoteDir('Phone photos');
  const cloud = [
    { path: `${dir}IMG_1.jpg`, size: 3 * MB },
    { path: `${dir}IMG_2.jpg`, size: 2 * MB },
    { path: `${dir}IMG_2 (2).jpg`, size: 5 * MB },
    { path: `${dir}sub/IMG_3.jpg`, size: 1 * MB },
    { path: 'kea/Documents/Other/IMG_4.jpg', size: 1 * MB }
  ];
  const plan = P.planBatch([photo('IMG_1.jpg', 3 * MB), photo('img_2.JPG', 4 * MB), photo('IMG_3.jpg', 1 * MB), photo('IMG_4.jpg', 1 * MB), photo('IMG_4.jpg', 1 * MB, 'again'), photo('IMG_2.jpg', 5 * MB, 'b')], cloud, 'Phone photos');
  assert.deepEqual(plan.already.map((x) => x.id), ['IMG_1.jpg', 'again', 'b']);
  assert.deepEqual(plan.send.map((x) => x.name), ['img_2 (3).JPG', 'IMG_3.jpg', 'IMG_4.jpg']);
  assert.equal(plan.send[0].path, `${dir}img_2 (3).JPG`);
  assert.equal(plan.bytes, 6 * MB);
});

test('over 64 MB stays on the phone; over 100 MB in one go asks first, with the size; no room says so', () => {
  const plan = P.planBatch([photo('big.dng', 70 * MB), ...Array.from({ length: 12 }, (_, i) => photo(`P${i}.jpg`, 9 * MB))], [], '');
  assert.equal(plan.tooBig.length, 1);
  assert.equal(plan.send.length, 12);
  assert.ok(P.needsConfirm(plan));
  assert.equal(P.confirmText(plan), '12 photos, 108.0 MB in all, full quality. Send them to your PC?');
  assert.ok(!P.needsConfirm(P.planBatch([photo('a.jpg', 5 * MB)], [], '')));
  assert.equal(P.roomText(plan, 4.95 * 1024 * MB, 5 * 1024 * MB), 'These photos need 108.0 MB, and your Kea storage has 51.2 MB free (of 5.00 GB). Nothing was sent. Pick fewer photos, or delete some files to make room.');
  assert.equal(P.roomText(plan, 0, 5 * 1024 * MB), null);
  assert.equal(P.roomText(plan, null, null), null);
});

test('the finished message says what went, what was already there and what stayed', () => {
  assert.equal(P.doneText({ sent: 3, already: 0, tooBig: 0, failed: 0, folder: 'Phone photos' }), 'Sent 3 photos. On your PC they’re in Kea cloud → Documents → Phone photos.');
  assert.equal(P.doneText({ sent: 0, already: 2, tooBig: 0, failed: 0, folder: 'Phone photos' }), 'Those photos are already on your PC. On your PC they’re in Kea cloud → Documents → Phone photos.');
  assert.equal(P.doneText({ sent: 1, already: 1, tooBig: 1, failed: 0, folder: 'Trip' }), 'Sent 1 photo. On your PC they’re in Kea cloud → Documents → Trip. 1 was already there. 1 photo over 64.0 MB stayed on this phone (that’s the most Kea storage takes for one file).');
});

// ---------- The sender, with a stand-in phone and server ----------
function fakes({ picked = [], files = [], answers = {}, used = 0, quota = 5 * 1024 * MB, ready = true } = {}) {
  const calls = { sent: [], forgot: [], waits: [], stops: 0 };
  const deps = {
    ready: async () => ready,
    pick: async () => picked,
    list: async () => ({ files, used, quota }),
    async send(id, p) {
      calls.sent.push(p);
      const q = answers[p];
      const a = Array.isArray(q) ? q.shift() : q;
      if (a === 'throw') throw new Error('Connection reset');
      return a || { status: 201, body: '{"version":1}' };
    },
    stop: () => void calls.stops++,
    forget: (ids) => void calls.forgot.push(...ids),
    wait: async (ms) => void calls.waits.push(ms)
  };
  return { deps, calls };
}

test('the sender: sends each new photo once, skips the ones there, and forgets the picks after', async () => {
  const dir = P.remoteDir('');
  const { deps, calls } = fakes({ picked: [photo('A.jpg', 10), photo('B.jpg', 20)], files: [{ path: `${dir}B.jpg`, size: 20 }] });
  const s = P.createPhotoSender(deps);
  const seen = [];
  s.subscribe((x) => seen.push(x.phase));
  await s.start('');
  assert.deepEqual(calls.sent, [`${dir}A.jpg`]);
  assert.equal(s.get().phase, 'done');
  assert.equal(s.get().message, 'Sent 1 photo. On your PC they’re in Kea cloud → Documents → Phone photos. 1 was already there.');
  assert.deepEqual(calls.forgot.sort(), ['A.jpg', 'B.jpg']);
  assert.ok(seen.includes('checking') && seen.includes('sending'));
  s.dismiss();
  assert.equal(s.get().phase, 'idle');
});

test('the sender: not signed in says so before the picker; closing the picker does nothing', async () => {
  const a = fakes({ ready: false });
  const s = P.createPhotoSender(a.deps);
  await s.start();
  assert.equal(s.get().phase, 'failed');
  assert.equal(s.get().message, P.NOT_SIGNED_IN);
  const b = fakes({ picked: [] });
  const t = P.createPhotoSender(b.deps);
  await t.start();
  assert.equal(t.get().phase, 'idle');
  // Two quick taps open the picker once.
  const c = fakes({ picked: [photo('A.jpg', 10)] });
  let picks = 0;
  const pick = c.deps.pick;
  c.deps.pick = () => (picks++, pick());
  const u = P.createPhotoSender(c.deps);
  await Promise.all([u.start(), u.start()]);
  assert.equal(picks, 1);
  assert.equal(c.calls.sent.length, 1);
});

test('the sender: a big batch waits for Send; Cancel sends nothing', async () => {
  const picked = Array.from({ length: 11 }, (_, i) => photo(`P${i}.jpg`, 10 * MB));
  const a = fakes({ picked });
  const s = P.createPhotoSender(a.deps);
  await s.start();
  assert.equal(s.get().phase, 'confirm');
  assert.equal(s.get().message, '11 photos, 110.0 MB in all, full quality. Send them to your PC?');
  await s.cancel();
  assert.equal(s.get().phase, 'idle');
  assert.equal(a.calls.sent.length, 0);
  assert.equal(a.calls.forgot.length, 11);
  const b = fakes({ picked });
  const t = P.createPhotoSender(b.deps);
  await t.start();
  await t.confirm();
  assert.equal(b.calls.sent.length, 11);
  assert.equal(t.get().phase, 'done');
});

test('the sender: no room in Kea storage sends nothing and says how much is free', async () => {
  const a = fakes({ picked: [photo('A.jpg', 30 * MB)], used: 990 * MB, quota: 1000 * MB });
  const s = P.createPhotoSender(a.deps);
  await s.start();
  assert.equal(s.get().phase, 'failed');
  assert.match(s.get().message, /need 30\.0 MB, and your Kea storage has 10\.0 MB free/);
  assert.equal(a.calls.sent.length, 0);
});

test('the sender: a name taken meanwhile moves on; too many at once waits; storage full stops plainly', async () => {
  const dir = P.remoteDir('');
  const full = { status: 507, body: JSON.stringify({ error: 'Your Kea storage is full (5 GB). Delete some files to make room.', storageFull: true }) };
  const a = fakes({
    picked: [photo('A.jpg', 10), photo('B.jpg', 10), photo('C.jpg', 10), photo('D.jpg', 10)],
    answers: { [`${dir}A.jpg`]: { status: 412, body: '{}' }, [`${dir}B.jpg`]: [{ status: 429, body: '{"retryAfter":5}' }], [`${dir}C.jpg`]: full }
  });
  const s = P.createPhotoSender(a.deps);
  await s.start();
  assert.deepEqual(a.calls.sent, [`${dir}A.jpg`, `${dir}A (2).jpg`, `${dir}B.jpg`, `${dir}B.jpg`, `${dir}C.jpg`]);
  assert.deepEqual(a.calls.waits, [5000]);
  assert.equal(s.get().phase, 'failed');
  assert.equal(s.get().message, 'Your Kea storage is full (5 GB). Delete some files to make room. 2 photos sent, 2 photos not sent yet; photos already sent are skipped next time.');
});

test('the sender: a broken connection is tried again, then stops with a plain line', async () => {
  const dir = P.remoteDir('');
  const a = fakes({ picked: [photo('A.jpg', 10), photo('B.jpg', 10)], answers: { [`${dir}A.jpg`]: ['throw', { status: 201, body: '{}' }], [`${dir}B.jpg`]: ['throw', 'throw', 'throw', 'throw'] } });
  const s = P.createPhotoSender(a.deps);
  await s.start();
  assert.equal(a.calls.sent.filter((p) => p.endsWith('A.jpg')).length, 2);
  assert.equal(a.calls.sent.filter((p) => p.endsWith('B.jpg')).length, 4);
  assert.equal(s.get().phase, 'failed');
  assert.match(s.get().message, /^Can’t reach your Kea account right now\. .*1 photo sent, 1 photo not sent yet/);
});

test('the sender: Stop ends the batch after the photo going up', async () => {
  const picked = [photo('A.jpg', 10), photo('B.jpg', 10), photo('C.jpg', 10)];
  const { deps, calls } = fakes({ picked });
  let s;
  const send = deps.send;
  deps.send = async (id, p) => {
    const r = await send(id, p);
    if (p.endsWith('A.jpg')) await s.cancel();
    return r;
  };
  s = P.createPhotoSender(deps);
  await s.start();
  assert.equal(calls.sent.length, 1);
  assert.equal(calls.stops, 1);
  assert.equal(s.get().phase, 'done');
  assert.match(s.get().message, /^Stopped\./);
});

// ---------- The whole way: phone → Kea storage → PC ----------
const HUB = [process.env.KEAS_DIR && path.join(process.env.KEAS_DIR, 'hub/index.mjs'), path.resolve(here, '../../../KeaS/hub/index.mjs')].find((p) => p && fs.existsSync(p)) || '';
const haveHub = !!HUB;
let hub, base, token, dir;
before(async () => {
  if (!haveHub) return;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-photosend-hub-'));
  const { createHub } = await import(pathToFileURL(HUB).href);
  hub = createHub({ dataDir: path.join(dir, 'hub'), log: false, defaultQuotaBytes: 1024 ** 3 });
  const p = await hub.listen({ port: 0, ownerPort: 0 });
  base = `http://127.0.0.1:${p.port}`;
  const t = (await (await fetch(`${base}/v1/terms`)).json()).terms;
  const r = await registerAndSignIn(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'photos@example.com', password: 'lantern velvet orbit', displayName: 'Me', age13: true, birthYear: 1995, termsVersion: t.version, termsSections: t.sections.map((s) => s.id) }) });
  token = (await r.json()).token;
});
after(async () => {
  if (!haveHub) return;
  await hub.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a photo sent from the phone comes down on the PC, byte for byte, in Documents/Phone photos', { skip: !haveHub && 'no Kea Hub (KEAS_DIR)' }, async () => {
  const bytes = crypto.randomBytes(300 * 1024);
  const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
  // What PhotoSend.java does: PUT the photo's bytes as they are, only if nothing is there yet.
  const put = (name) => fetch(`${base}/v1/files/${enc(P.remotePath('', name))}`, { method: 'PUT', headers: { authorization: `Bearer ${token}`, 'x-kea': '1', 'content-type': 'application/octet-stream', 'if-none-match': '*' }, body: bytes });
  assert.equal((await put('PXL_20261206 #1.jpg')).status < 300, true);
  assert.equal((await put('PXL_20261206 #1.jpg')).status, 412, 'never replaces a photo already there');
  // The listing the phone checks before sending: the photo is there with its size, so picking it again skips it.
  const list = await (await fetch(`${base}/v1/files?prefix=${encodeURIComponent(P.remoteDir(''))}`, { headers: { authorization: `Bearer ${token}`, 'x-kea': '1' } })).json();
  assert.equal(P.planBatch([photo('PXL_20261206 #1.jpg', bytes.length)], list.files, '').already.length, 1);

  // The PC, with Kea cloud's scope either way: everything (classes sync through Kea cloud) or Documents only.
  for (const scholarOnHub of [true, false]) {
    const root = path.join(dir, `pc-${scholarOnHub}`, 'hub-sync');
    const pc = createSync({ root, stateFile: path.join(dir, `pc-${scholarOnHub}`, 'state.json'), client: httpClient({ base: () => base, token: () => token, fetchFn: fetch }), now: () => Date.now() + 10_000, ...syncOptions(() => scholarOnHub) });
    const c = await pc.cycle();
    assert.equal(c.down, 1);
    const got = fs.readFileSync(path.join(root, 'Documents', 'Phone photos', 'PXL_20261206 #1.jpg'));
    assert.ok(got.equals(bytes), 'the same bytes, full quality');
    // Nothing goes back up from the PC: it already matches.
    assert.equal((await pc.cycle()).up, 0);
  }
});
