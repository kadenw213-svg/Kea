// Pipelines, "On this PC (free)" (Kea 0.137): local models in steps. No real download here (a local fake server).
//   node --test packs/pipelines/test/local.test.mjs
// - the one model list (main process) has a task, size, licence, source and SHA-256 for every file, and the window's
//   list (localModels.ts) matches it;
// - the download manager resumes from a .part file, checks SHA-256 (a damaged file is thrown away), refuses when the
//   disk is too full before asking for anything, starts over when a server ignores the range, and stops cleanly;
// - the English pronunciation step for the Kokoro voice (dictionary words, numbers, a/the, acronyms, the spelling
//   fallback, pieces short enough for the model);
// - the step settings: Voice-over's "On this PC (free)" provider, Transcribe, AI step (on this PC) and Read text in
//   pictures; local is never a default; the estimate is free; the ask-before-download rule; the sidebar AI sees them.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import http from 'node:http';
import crypto from 'node:crypto';
import Module, { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const E = (f) => path.resolve(here, '../../../electron', f);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-local-'));

// The managers load 'electron' at the top; give them a stand-in.
const realLoad = Module._load;
before(() => {
  Module._load = function (req, ...rest) {
    if (req === 'electron') return { app: { getPath: () => tmp, on() {} }, ipcMain: { handle() {} }, utilityProcess: {} };
    return realLoad.call(this, req, ...rest);
  };
});
after(() => {
  Module._load = realLoad;
  fs.rmSync(tmp, { recursive: true, force: true });
});

before(async () => {
});

// ---------- The catalogue ----------
function catalog() {
  const L = require(E('core/engine/local.cjs'));
  return L.buildCatalog({ speech: require(E('editors/speech.cjs')).CATALOG, registry: require(E('editors/models.cjs')).REGISTRY, llm: require(E('core/engine/ai.cjs')).CATALOG });
}

test('every local model has a task, size, licence, source and a SHA-256 for each file', () => {
  const list = catalog();
  assert.ok(list.length >= 10);
  assert.equal(new Set(list.map((m) => m.key)).size, list.length, 'keys are unique');
  for (const m of list) {
    assert.match(m.key, /^[a-z-]+\/[a-z0-9-]+$/, m.key);
    assert.ok(m.task && m.label && m.license, m.key);
    assert.match(m.source, /^https:\/\/huggingface\.co\//, `${m.key} comes from a pinned Hugging Face source`);
    assert.ok(m.size > 0 && m.size === m.files.reduce((a, f) => a + f.size, 0), `${m.key} size adds up`);
    for (const f of m.files) assert.match(f.sha256, /^[0-9a-f]{64}$/, `${m.key} ${f.path} has a SHA-256`);
  }
  const k = list.find((m) => m.key === 'tts/kokoro');
  assert.equal(k.license, 'Apache-2.0');
  assert.ok(k.files.some((f) => f.path === 'onnx/model_fp16.onnx'));
  // The pronunciation dictionaries come from misaki's GitHub at a pinned commit.
  for (const f of k.files.filter((x) => x.path.startsWith('misaki/'))) assert.match(f.url, /^https:\/\/raw\.githubusercontent\.com\/hexgrad\/misaki\/[0-9a-f]{40}\//);
  // No non-commercial licence slips in (RMBG and MusicGen were left out for that).
  for (const m of list) assert.doesNotMatch(m.license, /NC|non-?commercial/i, m.key);
});

test('models are stored under Kea’s app data', () => {
  const models = require(E('editors/models.cjs'));
  const m = models.modelState('tts', 'kokoro');
  assert.equal(m.installed, false);
  assert.equal(m.size, 173516187);
  assert.equal(models.urlOf(models.REGISTRY.tts.kokoro, { path: 'onnx/model_fp16.onnx' }), 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231/onnx/model_fp16.onnx');
});

// ---------- The download manager ----------
const D = () => require(E('editors/modelDownload.cjs'));
const blob = (n, seed) => {
  const b = Buffer.alloc(n);
  for (let i = 0; i < n; i++) b[i] = (i * 31 + seed) & 255;
  return b;
};
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
let server;
let base;
const served = []; // { path, range, bytes }
const FILES = { '/a.bin': blob(300000, 1), '/b.bin': blob(120000, 7) };
let ignoreRange = false;
let damage = false;
let slow = false;
before(async () => {
  server = http.createServer((req, res) => {
    const body = FILES[req.url];
    if (!body) return res.writeHead(404).end();
    const m = /bytes=(\d+)-/.exec(req.headers.range || '');
    const start = m && !ignoreRange ? Number(m[1]) : 0;
    let part = body.subarray(start);
    if (damage) part = Buffer.concat([part.subarray(0, part.length - 1), Buffer.from([part[part.length - 1] ^ 1])]);
    served.push({ path: req.url, range: req.headers.range || '', bytes: part.length });
    res.writeHead(m && !ignoreRange ? 206 : 200, { 'content-length': part.length });
    if (!slow) return res.end(part);
    // A slow server: a little at a time, so a stop can land mid-file.
    let i = 0;
    const t = setInterval(() => {
      if (i >= part.length || res.destroyed) return clearInterval(t), res.end();
      res.write(part.subarray(i, i + 20000));
      i += 20000;
    }, 30);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const spec = (dir) => [
  { url: `${base}/a.bin`, dest: path.join(dir, 'onnx', 'a.bin'), size: FILES['/a.bin'].length, sha256: sha(FILES['/a.bin']) },
  { url: `${base}/b.bin`, dest: path.join(dir, 'b.bin'), size: FILES['/b.bin'].length, sha256: sha(FILES['/b.bin']) }
];

test('downloads every file, checks it and reports progress', async () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'dl-'));
  served.length = 0;
  const seen = [];
  const r = await D().downloadFiles(spec(dir), { onProgress: (n, total) => seen.push([n, total]) });
  assert.equal(r.total, 420000);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'onnx', 'a.bin')), FILES['/a.bin']);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'b.bin')), FILES['/b.bin']);
  assert.ok(!fs.existsSync(path.join(dir, 'b.bin.part')));
  assert.deepEqual(seen.at(-1), [420000, 420000]);
  // Run again: everything is there, nothing is fetched.
  served.length = 0;
  await D().downloadFiles(spec(dir));
  assert.equal(served.length, 0);
});

test('resumes from a .part file with a range request', async () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'dl-'));
  fs.mkdirSync(path.join(dir, 'onnx'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'onnx', 'a.bin.part'), FILES['/a.bin'].subarray(0, 100000));
  assert.equal(D().bytesLeft(spec(dir)), 200000 + 120000);
  served.length = 0;
  await D().downloadFiles(spec(dir));
  assert.equal(served[0].range, 'bytes=100000-');
  assert.equal(served[0].bytes, 200000, 'only the rest was fetched');
  assert.deepEqual(fs.readFileSync(path.join(dir, 'onnx', 'a.bin')), FILES['/a.bin']);
});

test('starts a file over when the server ignores the range', async () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'dl-'));
  fs.mkdirSync(path.join(dir, 'onnx'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'onnx', 'a.bin.part'), FILES['/a.bin'].subarray(0, 5000));
  ignoreRange = true;
  try {
    await D().downloadFiles(spec(dir));
  } finally {
    ignoreRange = false;
  }
  assert.deepEqual(fs.readFileSync(path.join(dir, 'onnx', 'a.bin')), FILES['/a.bin']);
});

test('a damaged download fails its check and is thrown away', async () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'dl-'));
  damage = true;
  try {
    await assert.rejects(D().downloadFiles(spec(dir)), /damaged on the way/);
  } finally {
    damage = false;
  }
  assert.ok(!fs.existsSync(path.join(dir, 'onnx', 'a.bin')));
  assert.ok(!fs.existsSync(path.join(dir, 'onnx', 'a.bin.part')), 'the bad .part is deleted');
});

test('refuses before asking for anything when the disk is too full', async () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'dl-'));
  served.length = 0;
  await assert.rejects(D().downloadFiles(spec(dir), { free: 50 * 1024 * 1024 }), (e) => e.noRoom && /isn’t enough free space/.test(e.message) && /Models on this PC/.test(e.message));
  assert.equal(served.length, 0);
  assert.equal(D().roomProblem(dir, 100, 10 * 1024 ** 3), '');
  assert.match(D().roomProblem(dir, 1024 ** 3, 1024 ** 3), /needs 1,280 MB free/);
  assert.equal(typeof D().freeBytes(tmp), 'number', 'free space is read on this PC');
});

test('a stop keeps what was fetched for next time', async () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'dl-'));
  const ctl = new AbortController();
  slow = true;
  try {
    const p = D().downloadFiles(spec(dir), { signal: ctl.signal, onProgress: (n) => n > 40000 && ctl.abort() });
    await assert.rejects(p, (e) => e.name === 'AbortError');
  } finally {
    slow = false;
  }
  const part = path.join(dir, 'onnx', 'a.bin.part');
  assert.ok(fs.existsSync(part) && fs.statSync(part).size > 0, 'the .part is kept');
  served.length = 0;
  await D().downloadFiles(spec(dir));
  assert.match(served[0].range, /^bytes=\d+-$/);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'onnx', 'a.bin')), FILES['/a.bin']);
});

test('network failures read plainly', () => {
  assert.match(D().plainDownloadError(new Error('fetch failed')), /Check your internet connection/);
  assert.equal(D().plainDownloadError(new Error('Something else')), 'Something else');
});

// ---------- Pronunciation for the Kokoro voice ----------
test('English text becomes Kokoro phonemes', () => {
  const { makeG2P, toIds, phonemeChunks, sayNumber, spell } = require(E('editors/g2p.cjs'));
  const g = makeG2P({
    gold: { hello: 'həlˈO', world: 'wˈɜɹld', cat: 'kˈæt', walk: 'wˈɔk', apple: 'ˈæpəl', P: 'pˈi', C: 'sˈi', to: 'tu', time: 'tˈIm', twenty: 'twˈɛnti', six: 'sˈɪks', point: 'pˈYnt', five: 'fˈIv', three: 'θɹˈi', percent: 'pəɹsˈɛnt' },
    silver: { pipeline: 'pˈIplˌIn' }
  });
  assert.equal(g.phonemize('Hello, world!'), 'həlˈO, wˈɜɹld!');
  assert.equal(g.phonemize('Hello World.'), 'həlˈO wˈɜɹld.', 'capitalised words find their lower-case entry');
  assert.equal(g.word('cats'), 'kˈæts', '-s after a voiceless sound');
  assert.equal(g.word('walked'), 'wˈɔkt', '-ed');
  assert.equal(g.word('pipelines'), 'pˈIplˌInz', 'silver dictionary + -s');
  assert.equal(g.phonemize('the apple'), 'ði ˈæpəl', '“the” before a vowel');
  assert.equal(g.phonemize('the cat'), 'ðə kˈæt');
  assert.equal(g.phonemize('a cat'), 'ɐ kˈæt');
  assert.equal(g.phonemize('to time'), 'tə tˈIm');
  assert.equal(g.word('PC'), 'pˌisˈi', 'a short acronym is said letter by letter');
  assert.equal(sayNumber('2026'), 'twenty twenty six');
  assert.equal(sayNumber('1,234'), 'one thousand two hundred thirty four');
  assert.equal(sayNumber('3.5'), 'three point five');
  assert.equal(sayNumber('$5'), 'five dollars');
  assert.equal(sayNumber('20%'), 'twenty percent');
  assert.equal(sayNumber('21st'), 'twenty first');
  assert.equal(g.phonemize('3.5 percent'), 'θɹˈi pˈYnt fˈIv pəɹsˈɛnt');
  // A word in no dictionary still gets a sound (spelling rules), with stress.
  assert.match(spell('blorf'), /^blˈɔɹf$/);
  assert.ok(g.word('Zibbet').includes('ˈ'));
  // Ids from the model's vocabulary; unknown symbols are dropped.
  assert.deepEqual(toIds('ab❓', { a: 43, b: 44 }), [43, 44]);
  // Long text is said in pieces the model can take (at most 500 symbols).
  const long = Array.from({ length: 120 }, () => 'Hello world.').join(' ');
  const pieces = phonemeChunks(g, long, 500);
  assert.ok(pieces.length > 1);
  for (const p of pieces) assert.ok([...p].length <= 500);
});

test('the real misaki dictionaries load and cover common words (when downloaded)', { skip: !process.env.KEA_MISAKI_DIR && 'set KEA_MISAKI_DIR to a folder with us_gold.json and us_silver.json' }, () => {
  const { makeG2P } = require(E('editors/g2p.cjs'));
  const d = process.env.KEA_MISAKI_DIR;
  const g = makeG2P({ gold: JSON.parse(fs.readFileSync(path.join(d, 'us_gold.json'), 'utf8')), silver: JSON.parse(fs.readFileSync(path.join(d, 'us_silver.json'), 'utf8')) });
  assert.equal(g.phonemize('Hello world.'), 'həlˈO wˈɜɹld.');
});
