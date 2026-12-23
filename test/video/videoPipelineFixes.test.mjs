// Kea 0.187: the fixes from the video pipeline test of 2026-12-20 (each failed on the unchanged code).
//   node --test test/video/videoPipelineFixes.test.mjs
// - Captions with no speech model: the default model downloads (once) instead of the step failing.
// - Assemble's captions say so when there's nothing to caption, instead of a quiet Done.
// - A finished run reads back as finished as soon as the run ends (not the mid-run checkpoint, "Stopped").
// - A run waiting for an answer when Kea closed reads back as stopped, so Continue finishes it.
// - Folders of run outputs don't show as pipeline folders.
// - The director's defaults: one take per shot, and the cut stays in the background.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { bundleWith, src } from '../../packs/pipelines/test/stubBundle.mjs';
import { makeApp } from '../../packs/pipelines/test/appHarness.mjs';

const require = createRequire(import.meta.url);

// ---------- Speech model ----------
test('captions with no speech model: the default model downloads and the wait ends when it is installed', async () => {
  const calls = [];
  let polls = 0;
  globalThis.__speech = {
    state: async () => {
      polls++;
      const done = calls.length > 0 && polls > 3;
      return [
        { id: 'base', installed: false, download: null },
        { id: 'base-words', installed: done, download: calls.length && !done ? { status: 'downloading', received: 50, total: 100 } : null }
      ];
    },
    download: async (id) => {
      calls.push(id);
      return true;
    }
  };
  const T = await bundleWith(`export { ensureSpeechModel, AUTO_SPEECH_MODEL } from '${src('src/lib/transcribe.ts')}';`, {
    'src/lib/api': 'export const api = { speech: globalThis.__speech };',
    'src/core/settings': 'export const setting = () => undefined;'
  });
  const notes = [];
  await T.ensureSpeechModel((n) => notes.push(n), undefined, 1);
  assert.deepEqual(calls, ['base-words'], 'the word-timing model is downloaded, once');
  assert.ok(notes.some((n) => /Downloading the speech model/.test(n)), notes.join(' | '));
  assert.ok(notes.some((n) => /50%/.test(n)), 'progress is shown');
});

test('captions with no speech model: a failed download says why', async () => {
  globalThis.__speech = {
    state: async () => [{ id: 'base-words', installed: false, download: { status: 'error', received: 0, total: 1, error: 'Couldn’t reach the download server.' } }],
    download: async () => true
  };
  const T = await bundleWith(`export { ensureSpeechModel } from '${src('src/lib/transcribe.ts')}';`, {
    'src/lib/api': 'export const api = { speech: globalThis.__speech };',
    'src/core/settings': 'export const setting = () => undefined;'
  });
  await assert.rejects(T.ensureSpeechModel(undefined, undefined, 1), /speech model couldn’t download: Couldn’t reach/);
});

test('a model already installed: nothing downloads', async () => {
  let downloads = 0;
  globalThis.__speech = { state: async () => [{ id: 'base', installed: true, download: null }], download: async () => ++downloads };
  const T = await bundleWith(`export { ensureSpeechModel } from '${src('src/lib/transcribe.ts')}';`, {
    'src/lib/api': 'export const api = { speech: globalThis.__speech };',
    'src/core/settings': 'export const setting = () => undefined;'
  });
  await T.ensureSpeechModel();
  assert.equal(downloads, 0);
});

// ---------- Runs, the history, folders ----------
let app;
before(async () => {
  app = await makeApp();
});

test('Assemble captions: an index with no transcript is reported, one with a transcript is not', () => {
  const { captionNote } = app.K;
  assert.equal(captionNote('Indexing 1 clip (job abc123).\n[{"mediaId":"m1","transcript":"12 segments"}]'), '');
  assert.match(captionNote('Indexing 1 clip (job abc123).\n[{"mediaId":"m1","transcript":"No speech model is installed."}]'), /No speech model/);
  assert.match(captionNote('x\n[{"mediaId":"m1","transcript":"0 segments"}]'), /no speech was heard/);
  assert.match(captionNote('x\n[{"mediaId":"m1","transcript":"none"}]'), /couldn’t be transcribed/);
});

test('a finished run reads back as finished the moment the run ends (not "Stopped")', async () => {
  const { node, flow } = app;
  const f = flow('Slow one', [node('start', 'manual'), node('wait', 'wait', { mode: 'for', amount: 2, unit: 'seconds' }), node('w2', 'wait', { mode: 'for', amount: 0, unit: 'seconds' })], [['start', 'wait'], ['wait', 'w2']]);
  const p = app.save('Documents/Slow one', f);
  const r = await app.K.runPipeline(`bg:${p}:${Math.random()}`, f, { path: p, quiet: true });
  assert.equal(r.status, 'done');
  const h = await app.K.runHistory(p);
  assert.equal(h[0].status, 'done', `history right after the run: ${h.map((e) => e.status).join(',')}`);
});

test('a run waiting for an answer when Kea closed reads back as stopped, so Continue is offered', () => {
  const { parseRuns, serializeRuns } = app.K;
  const saved = serializeRuns([{ id: 'r1', trigger: 'manual', status: 'needs', startedAt: 1, nodes: { a: { status: 'done', items: [] }, b: { status: 'needs', items: [], note: 'Approve the cut' } } }], 20);
  const [run] = parseRuns(saved);
  assert.equal(run.status, 'stopped');
  assert.equal(run.nodes.a.status, 'done', 'what was done is kept (not paid for again)');
  assert.equal(run.nodes.b.status, 'failed');
  assert.match(run.nodes.b.error, /waiting for you/);
});

test('folders of run outputs are left out of the pipeline list; empty folders and pipeline folders stay', () => {
  const L = require('../../electron/pipelines/library.cjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-lib-'));
  const mk = (rel, body = 'x') => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), body);
  };
  mk('Ads.keaflow', '{}');
  mk('Generated/Voice-over.wav');
  mk('Productions/Basil/Shots/shot1.mp4');
  mk('Productions/Basil/Bible/bible.md');
  mk('Clients/Acme.keaflow', '{}');
  mk('Clients/Acme Output/cut.mp4');
  fs.mkdirSync(path.join(root, 'Ideas'));
  const t = L.tree(root);
  const rels = t.folders.map((f) => f.rel).sort();
  assert.deepEqual(rels, ['Clients', 'Ideas']);
  assert.equal(t.pipelines.length, 2);
  fs.rmSync(root, { recursive: true, force: true });
});

test('director defaults: one take per shot, and the cut is not opened', () => {
  const { defaultConfig } = app.K;
  assert.equal(defaultConfig('dir-shots').takes, 1);
  assert.equal(defaultConfig('dir-assemble').open, false);
});
