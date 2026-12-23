// Your own generation service (Kea 0.152): the config-driven adapter against stand-in services on this PC (a local
// http server: sync and async ones), never a real provider and never money.
//   node --test packs/pipelines/test/gen-custom.test.mjs
// - sync answers: a file address, base64, the file itself; the body template's values typed and missing ones dropped;
// - async: a job id, polled until done, the result fetched; a failed status ends it in the service's own words;
// - every auth style (Bearer, Key, a header, in the address, none) and the key only for the service's own site;
// - errors, a time limit, the price cap refusing before anything is sent, and a job picked up after Kea "restarts"
//   without a second request (no double charge);
// - "Test it"; the window side: from curl and OpenAPI, the price maths matching the main process, the step's jobs and
//   estimate; and the "Key <key>" sign-in for fal.ai and Higgsfield in hand-built HTTP steps.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const G = (f) => require(path.resolve(here, '../../../electron/core/tools/builtin/generate', f));
const cred = require(path.resolve(here, '../../../electron/core/connect/credAdapter.cjs'));
const net = require(path.resolve(here, '../../../electron/core/connect/net.cjs'));
const keyServices = require(path.resolve(here, '../../../electron/core/connect/keyServices.cjs'));
const gen = G('index.cjs');
const custom = G('adapters/custom.cjs');
const services = G('services.cjs');
const { png, wav, mp4 } = require('./fakeProviders.cjs');

const KEY = 'sk-test-0123456789abcdef';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-gencustom-'));
const out = path.join(tmp, 'out');
let server;
let base;
let S; // the window side, bundled
const seen = []; // every request: { method, url, headers, body }
const jobs = new Map();
let hang = false;

function respond(res, status, body, type = 'application/json') {
  res.writeHead(status, { 'content-type': type });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
const PNG = png();
before(async () => {
  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      const u = new URL(req.url, 'http://x');
      let body = null;
      try {
        body = raw ? JSON.parse(raw) : null;
      } catch {}
      seen.push({ method: req.method, path: u.pathname, query: Object.fromEntries(u.searchParams), headers: req.headers, body });
      if (u.pathname === '/files/apple.png') return respond(res, 200, PNG, 'image/png');
      if (u.pathname === '/files/clip.mp4') return respond(res, 200, mp4(), 'video/mp4');
      if (u.pathname === '/sync/url') return respond(res, 200, { data: [{ url: `${base}/files/apple.png` }] });
      if (u.pathname === '/sync/b64') return respond(res, 200, { images: [PNG.toString('base64')] });
      if (u.pathname === '/sync/auto') return respond(res, 200, { output: { result: { image: `data:image/png;base64,${PNG.toString('base64')}` } } });
      if (u.pathname === '/sync/file') return respond(res, 200, wav(1), 'audio/wav');
      if (u.pathname === '/sync/500') return respond(res, 500, { error: { message: 'the GPU fell over' } });
      if (u.pathname === '/sync/slow') {
        if (hang) return; // never answers
      }
      if (u.pathname === '/jobs' && req.method === 'POST') {
        const id = `job${jobs.size + 1}`;
        jobs.set(id, { polls: 0, fail: /fail/.test(body?.prompt || '') });
        return respond(res, 200, { task: { id }, status: 'queued' });
      }
      const m = /^\/jobs\/(\w+)$/.exec(u.pathname);
      if (m) {
        const j = jobs.get(m[1]);
        if (!j) return respond(res, 404, { error: 'no such job' });
        j.polls++;
        if (j.fail) return respond(res, 200, { state: 'FAILED', reason: 'content policy' });
        if (j.polls < 3) return respond(res, 200, { state: 'RUNNING', pct: j.polls * 30 });
        return respond(res, 200, { state: 'SUCCEEDED', file_id: `f-${m[1]}` });
      }
      const f = /^\/files\/(f-\w+)$/.exec(u.pathname);
      if (f) return respond(res, 200, { file: { download_url: `${base}/files/clip.mp4` } });
      respond(res, 404, { error: 'unknown' });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  gen._useBookFile(path.join(tmp, 'jobs.json'));
  services._useFile(path.join(tmp, 'services.json'));
  cred._setStoreForTests({ 'Svc key': { value: KEY, hosts: ['127.0.0.1'] }, 'Elsewhere key': { value: 'sk-other-123456789', hosts: ['api.example.com'] } });
  const bundle = path.join(os.tmpdir(), `kea-gencustom-${process.pid}.cjs`);
  await require('esbuild').build({ stdin: { contents: "export * from './genCustom'; export * from './genSpecs'; export * from '../../../src/core/connect/genPrices'; export * from '../../../src/core/connect/apiImport';", resolveDir: path.resolve(here, '../lib'), loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', outfile: bundle, logLevel: 'silent' });
  S = require(bundle);
  fs.rmSync(bundle, { force: true });
});
after(async () => {
  cred._setStoreForTests(null);
  services._useFile(null);
  await new Promise((r) => server.close(r));
  fs.rmSync(tmp, { recursive: true, force: true });
});

const svc = (over = {}) => ({ name: 'Stand-in', kinds: ['image', 'video', 'voice'], request: { method: 'POST', url: `${base}/sync/url`, body: '{"prompt":"{{prompt}}","duration":"{{seconds}}","w":"{{width}}","h":"{{height}}","seed":"{{seed}}","note":"made by {{model}} at {{aspect}}"}' }, auth: { type: 'bearer' }, connection: 'Svc key', mode: 'sync', result: {}, async: {}, price: { amount: 0.04, unit: 'image' }, defaults: { longSide: 1024, model: 'm1' }, timeoutSeconds: 10, ...over });
let n = 0;
async function run(def, kind, params, extra = {}) {
  services.save(def, def.name);
  const s = await gen.submit({ provider: 'custom', kind, params: { service: def.name, ...params }, credential: def.connection, folder: out, base: 'custom', key: `c${++n}`, ...extra });
  const w = await gen.wait({ id: s.id, pollMs: 20, timeoutMs: 15000 });
  return { s, w };
}
const last = (p) => [...seen].reverse().find((r) => r.path === p);

test('sync with the file’s address: Bearer key, the body template typed, missing values dropped, file downloaded with no key', async () => {
  const before = seen.length;
  const { s, w } = await run(svc(), 'image', { prompt: 'a red "apple"', aspect: '16:9' });
  assert.equal(s.cost, 0.04);
  const r = last('/sync/url');
  assert.equal(r.headers.authorization, `Bearer ${KEY}`);
  assert.deepEqual(r.body, { prompt: 'a red "apple"', w: 1024, h: 576, note: 'made by m1 at 16:9' }); // duration and seed had nothing: left out
  const dl = seen.slice(before).find((x) => x.path === '/files/apple.png');
  assert.equal(dl.headers.authorization, undefined);
  assert.equal(w.files.length, 1);
  assert.equal(w.files[0].kind, 'image');
  assert.ok(fs.readFileSync(w.files[0].path).subarray(1, 4).toString() === 'PNG');
});

test('sync base64 at a path, a key in a header; the file found by itself when no path is given; a sound file answered directly with the key in the address', async () => {
  const a = await run(svc({ name: 'B64', request: { method: 'POST', url: `${base}/sync/b64`, body: '{"prompt":"{{prompt}}"}' }, auth: { type: 'header', header: 'X-Key' }, result: { base64Path: 'images[0]' } }), 'image', { prompt: 'x' });
  assert.equal(last('/sync/b64').headers['x-key'], KEY);
  assert.equal(a.w.files[0].kind, 'image');
  const b = await run(svc({ name: 'Auto', request: { method: 'POST', url: `${base}/sync/auto`, body: '{"prompt":"{{prompt}}"}' }, auth: { type: 'key' } }), 'image', { prompt: 'x' });
  assert.equal(last('/sync/auto').headers.authorization, `Key ${KEY}`);
  assert.equal(b.w.files[0].kind, 'image');
  const c = await run(svc({ name: 'Speech', kinds: ['voice'], request: { method: 'POST', url: `${base}/sync/file`, body: '{"text":"{{text}}","speed":1}' }, auth: { type: 'query', param: 'api_key' }, price: { amount: 0.1, unit: '1k-chars' } }), 'voice', { text: 'Hello there.' });
  assert.equal(last('/sync/file').query.api_key, KEY);
  assert.deepEqual(last('/sync/file').body, { text: 'Hello there.', speed: 1 });
  assert.equal(c.w.files[0].kind, 'audio');
  assert.equal(c.s.cost, 0.0001 * 12 > 0 ? Math.round(0.1 * (12 / 1000) * 10000) / 10000 : 0);
});

test('a service with no key sends none and needs no Connection', async () => {
  const { w } = await run(svc({ name: 'Local SD', auth: { type: 'none' }, connection: '', price: { amount: 0, unit: 'image' } }), 'image', { prompt: 'x' }, { credential: '' });
  assert.equal(last('/sync/url').headers.authorization, undefined);
  assert.equal(w.files.length, 1);
});

const ASYNC = () => svc({ name: 'Async', kinds: ['video'], request: { method: 'POST', url: `${base}/jobs`, body: '{"prompt":"{{prompt}}","duration":"{{seconds}}"}' }, mode: 'async', async: { idPath: 'task.id', pollUrl: `${base}/jobs/{{id}}`, statusPath: 'state', done: 'SUCCEEDED', failed: 'FAILED', errorPath: 'reason', progressPath: 'pct', resultUrl: `${base}/files/{{poll.file_id}}`, everySeconds: 0.5 }, result: { urlPath: 'file.download_url' }, price: { amount: 0.1, unit: 'second' } });

test('async: a job id, polled until done, the result fetched from its own address; priced per second', async () => {
  const { s, w } = await run(ASYNC(), 'video', { prompt: 'waves', seconds: 4 });
  assert.equal(s.cost, 0.4);
  assert.equal(last('/jobs').body.duration, 4);
  assert.ok(w.polls >= 3);
  assert.equal(w.files[0].kind, 'video');
});

test('async: a failed status ends the job with the service’s own words', async () => {
  await assert.rejects(run(ASYNC(), 'video', { prompt: 'please fail', seconds: 2 }), /the job failed: content policy/);
});

test('errors in plain words; a time limit; a wrong kind refused before anything is sent', async () => {
  await assert.rejects(run(svc({ name: 'Broken', request: { method: 'POST', url: `${base}/sync/500`, body: '{"prompt":"{{prompt}}"}' } }), 'image', { prompt: 'x' }), /Broken answered with an error \(500\): the GPU fell over/);
  hang = true;
  const t0 = Date.now();
  await assert.rejects(run(svc({ name: 'Slow', request: { method: 'POST', url: `${base}/sync/slow`, body: '{}' }, timeoutSeconds: 1 }), 'image', { prompt: 'x' }), /Slow/);
  assert.ok(Date.now() - t0 < 8000);
  hang = false;
  const before = seen.length;
  services.save(svc({ name: 'Pictures only', kinds: ['image'] }));
  await assert.rejects(gen.submit({ provider: 'custom', kind: 'music', params: { service: 'Pictures only', prompt: 'x' }, credential: 'Svc key', folder: out, key: `c${++n}` }), /can’t make this kind|isn’t set up/);
  await assert.rejects(gen.submit({ provider: 'custom', kind: 'image', params: { service: 'Nobody', prompt: 'x' }, credential: 'Svc key', folder: out, key: `c${++n}` }), /no service called “Nobody”/);
  assert.equal(seen.length, before);
});

test('the price cap refuses before sending; a service with no price sends nothing', async () => {
  const before = seen.length;
  await assert.rejects(run(svc({ name: 'Pricey', price: { amount: 0.5, unit: 'image' } }), 'image', { prompt: 'x', capLeft: 0.2 }), /would charge about \$0\.50.*more than this step may still spend \(\$0\.20\)/);
  services.save(svc({ name: 'Unpriced' }), 'Unpriced');
  const list = JSON.parse(fs.readFileSync(path.join(tmp, 'services.json'), 'utf8'));
  list.services.find((x) => x.name === 'Unpriced').price.amount = null; // (as if edited by hand: save() refuses it)
  fs.writeFileSync(path.join(tmp, 'services.json'), JSON.stringify(list));
  await assert.rejects(gen.submit({ provider: 'custom', kind: 'image', params: { service: 'Unpriced', prompt: 'x' }, credential: 'Svc key', folder: out, key: `c${++n}` }), /price/);
  assert.equal(seen.length, before);
  assert.throws(() => services.save(svc({ name: 'Unpriced 2', price: { amount: null, unit: 'image' } })), /price/);
});

test('the key only goes to the service’s own site, from a Connection allowed there', async () => {
  const before = seen.length;
  services.save(svc({ name: 'Wrong key', connection: 'Elsewhere key' }));
  await assert.rejects(gen.submit({ provider: 'custom', kind: 'image', params: { service: 'Wrong key', prompt: 'x' }, credential: 'Elsewhere key', folder: out, key: `c${++n}` }), /no Connection called “Elsewhere key” allowed for 127\.0\.0\.1/);
  assert.equal(seen.length, before);
  // A status address an answer gives on another site doesn't get the key.
  const a = custom.makeAdapter(svc({ mode: 'async', async: { pollUrlPath: 'next', statusPath: 'status' } }));
  assert.deepEqual(a.hosts, ['127.0.0.1']);
  assert.equal(custom.isLocal(svc()), true);
  assert.deepEqual(custom.problemsOf(svc({ request: { method: 'POST', url: 'http://api.example.com/x', body: '{}' } })), ['Only a service on this PC (localhost) may use http://; any other needs https://.']);
  assert.match(custom.problemsOf(svc({ request: { method: 'POST', url: 'https://api.example.com/x', body: '{"prompt": {{prompt}}}' } }))[0], /isn’t valid JSON/);
});

test('a job still running when Kea closes is picked up again, not sent (or paid for) twice', async () => {
  services.save(ASYNC(), 'Async');
  const key = `restart-${Date.now()}`;
  const posts = () => seen.filter((r) => r.path === '/jobs' && r.method === 'POST').length;
  const p0 = posts();
  const first = await gen.submit({ provider: 'custom', kind: 'video', params: { service: 'Async', prompt: 'restart me', seconds: 2 }, credential: 'Svc key', folder: out, key });
  assert.equal(first.state, 'pending');
  // "Kea restarts": the book is read again from its file, and the service's settings change meanwhile.
  gen._useBookFile(path.join(tmp, 'jobs.json'));
  services.save({ ...ASYNC(), price: { amount: 9, unit: 'second' } }, 'Async');
  const again = await gen.submit({ provider: 'custom', kind: 'video', params: { service: 'Async', prompt: 'restart me', seconds: 2 }, credential: 'Svc key', folder: out, key });
  assert.equal(again.reused, true);
  assert.equal(again.id, first.id);
  const w = await gen.wait({ id: again.id, pollMs: 20, timeoutMs: 15000 });
  assert.equal(w.files.length, 1);
  assert.equal(posts(), p0 + 1);
  // (The job ran with the settings it started with: its own copy, kept in the book.)
  const book = JSON.parse(fs.readFileSync(path.join(tmp, 'jobs.json'), 'utf8')).jobs.find((j) => j.id === first.id);
  assert.equal(book.service.price.amount, 0.1);
  assert.equal(JSON.stringify(book).includes(KEY), false);
  services.save(ASYNC(), 'Async');
});

test('Test it: one small request, the file with a preview, what was sent (never the key)', async () => {
  const r = await gen.testService({ service: svc({ name: 'Try' }), kind: 'image', folder: path.join(tmp, 'tests') });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.kind, 'image');
  assert.match(r.preview, /^data:image\/png;base64,/);
  assert.equal(r.cost, 0.04);
  assert.equal(JSON.stringify(r.sent).includes(KEY), false);
  const bad = await gen.testService({ service: svc({ name: 'Try 500', request: { method: 'POST', url: `${base}/sync/500`, body: '{}' } }), folder: path.join(tmp, 'tests') });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /the GPU fell over/);
  const asy = await gen.testService({ service: ASYNC(), folder: path.join(tmp, 'tests') });
  assert.equal(asy.ok, true, asy.error);
  assert.ok(asy.polls >= 2);
  assert.equal(JSON.stringify(fs.readdirSync(tmp)).includes(KEY), false);
});

test('template filling and paths', () => {
  assert.deepEqual(custom.fillJson('{"a":"{{n}}","b":"x {{n}} y","c":["{{gone}}",1],"d":{"e":"{{gone}}"},"f":"{{poll.x[0]}}"}', { n: 5, poll: { x: ['deep'] } }), { a: 5, b: 'x 5 y', c: [1], d: {}, f: 'deep' });
  assert.equal(custom.at({ data: [{ url: 'u' }] }, 'data[0].url'), 'u');
  assert.equal(custom.at({ images: ['a'] }, 'images.0'), 'a');
  assert.deepEqual(custom.sizeFor('9:16', 1280), [720, 1280]);
  assert.deepEqual(custom.sizeFor('1:1'), [1024, 1024]);
  assert.equal(custom.fillUrl('https://x/jobs/{{id}}?q={{p}}', { id: 'a/b', p: 'c d' }), 'https://x/jobs/a%2Fb?q=c%20d');
});

test('the window side: from curl and OpenAPI, the price maths (same as the main process), the step’s jobs and estimate', () => {
  const { service, secret } = S.serviceFromCurl(`curl -X POST https://api.pixels.example/v2/generate -H "Authorization: Key abc123secretvalue" -H "Content-Type: application/json" -d '{"prompt":"a cat","width":512,"height":512,"steps":30,"image_url":"https://x/y.png"}'`);
  assert.equal(service.request.url, 'https://api.pixels.example/v2/generate');
  assert.deepEqual(JSON.parse(service.request.body), { prompt: '{{prompt}}', width: '{{width}}', height: '{{height}}', steps: 30, image_url: '{{image_url}}' });
  assert.equal(service.auth.type, 'key');
  assert.equal(secret.value, 'abc123secretvalue');
  assert.equal(service.request.body.includes('abc123'), false);
  const spec = JSON.stringify({ openapi: '3.0.0', info: { title: 'Clipmaker' }, servers: [{ url: 'https://api.clipmaker.example' }], components: { securitySchemes: { k: { type: 'apiKey', in: 'header', name: 'X-Api-Key' } } }, paths: { '/v1/status': { get: { summary: 'Status' } }, '/v1/videos': { post: { operationId: 'createVideo', summary: 'Generate a video', requestBody: { content: { 'application/json': { schema: { type: 'object', required: ['prompt'], properties: { prompt: { type: 'string' }, duration: { type: 'integer', default: 5 }, style: { type: 'string' } } } } } } } } } });
  const o = S.serviceFromOpenApi(spec);
  assert.equal(o.kinds[0], 'video');
  assert.equal(o.request.url, 'https://api.clipmaker.example/v1/videos');
  assert.deepEqual(JSON.parse(o.request.body), { prompt: '{{prompt}}', duration: '{{seconds}}' });
  assert.deepEqual(o.auth, { type: 'header', header: 'X-Api-Key' });
  // The price: the same answer on both sides, for every unit.
  for (const unit of ['request', 'image', 'second', 'minute', '1k-chars']) for (const p of [{ seconds: 7 }, { text: 'x'.repeat(2500) }, {}]) assert.equal(S.priceCustom({ price: { amount: 0.3, unit } }, p), custom.priceOf({ price: { amount: 0.3, unit } }, p), `${unit} ${JSON.stringify(p)}`);
  // The step's jobs carry the service and its price; the estimate uses them.
  S.setCustomServices([svc({ name: 'Mine', price: { amount: 0.05, unit: 'image' } })]);
  const jobs = S.planJobs('image', { provider: 'custom', service: 'Mine', prompt: 'a lamp', aspect: '1:1', split: 'one' });
  assert.equal(jobs[0].params.service, 'Mine');
  assert.equal(jobs[0].params.unitPrice, 0.05);
  assert.equal(S.priceJob('image', 'custom', jobs[0].params).dollars, 0.05);
  const est = S.estimateStep('gen-image', { provider: 'custom', service: 'Mine', prompt: 'a lamp', split: 'one' });
  assert.equal(est.dollars, 0.05);
  assert.match(est.text, /on Mine, about \$0\.05/);
  assert.equal(S.connectionOf({ provider: 'custom', service: 'Mine' }), 'Svc key');
  assert.match(S.estimateStep('gen-image', { provider: 'custom', service: 'Nobody', prompt: 'x', split: 'one' }).text, /no price yet/);
  assert.ok(S.SERVICE_PRESETS.every((p) => S.serviceProblems({ ...p.make(), name: p.make().name || 'x', connection: 'k', request: { ...p.make().request, url: p.make().request.url || 'https://a.example/x' }, price: { ...p.make().price, amount: p.make().price.amount ?? 0.04 } }).length === 0), 'every starting point is valid once named and priced');
});

test('fal.ai and Higgsfield keys: “Authorization: Key …” in hand-built HTTP steps (and in a pasted curl)', () => {
  const r = net.applyAuth({ method: 'GET', url: 'https://queue.fal.run/x', headers: {} }, { type: 'key' }, 'id:secret');
  assert.equal(r.headers.authorization, 'Key id:secret');
  assert.equal(keyServices.byId('fal').kind, 'key');
  assert.equal(keyServices.byId('higgsfield').kind, 'key');
  const { secret } = S.parseCurl('curl https://queue.fal.run/fal-ai/flux -H "Authorization: Key 1234:abcd5678"');
  assert.deepEqual(secret, { value: '1234:abcd5678', kind: 'key' });
});
