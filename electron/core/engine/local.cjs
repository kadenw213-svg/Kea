// Pipelines, "On this PC (free)" (Kea 0.137): the local models a pipeline step can use, in one list, and the work they
// do. Kea already had three model managers, and this builds on them instead of adding a fourth:
//   speech.cjs  Whisper (speech to text)            <userData>/speech
//   models.cjs  Kokoro voices, background removal,   <userData>/ai-models/<type>
//               the face finder
//   ai.cjs      text models for llama.cpp (Qwen,     <userData>/models
//               Llama)
// Every model is pinned (a fixed revision or file), SHA-256 checked, resumable, and stored under Kea's app data (never
// in OneDrive or on another drive). A model downloads only after the person picked it in a step and agreed to its size
// (the step's own button, or the question a manual run asks); a run started by a trigger never starts a download.
//
// The window talks to this over 'pipelines:local': catalog, state, ensure (download, then wait), pause, remove,
// speak (Kokoro → a WAV file) and llm (one answer from a text model).
'use strict';
const fs = require('fs');
const path = require('path');
const { roomProblem, freeBytes } = require('../../editors/modelDownload.cjs');

const MB = 1024 * 1024;

/**
 * The one list of local models, from the three managers' catalogues. Pure, so the tests check it: every entry has an
 * id, a task, its size, licence, where it comes from and a SHA-256 for every file.
 */
function buildCatalog({ speech = {}, registry = {}, llm = {} } = {}) {
  const out = [];
  for (const [id, c] of Object.entries(speech))
    out.push({
      key: `speech/${id}`,
      store: 'speech',
      id,
      task: 'speech-to-text',
      label: `Whisper: ${c.label}`,
      blurb: c.blurb,
      license: 'MIT',
      source: `https://huggingface.co/${c.repo}/tree/${c.rev}`,
      size: c.files.reduce((a, f) => a + f.size, 0),
      files: c.files.map((f) => ({ path: f.path, size: f.size, sha256: f.sha256 })),
      words: !!c.words,
      englishOnly: !!c.englishOnly
    });
  for (const [type, models] of Object.entries(registry))
    for (const [id, c] of Object.entries(models))
      out.push({
        key: `${type}/${id}`,
        store: 'models',
        type,
        id,
        task: c.task,
        label: c.label,
        blurb: c.blurb,
        license: c.license,
        source: `https://huggingface.co/${c.repo}/tree/${c.rev}`,
        size: c.files.reduce((a, f) => a + f.size, 0),
        files: c.files.map((f) => ({ path: f.path, size: f.size, sha256: f.sha256, ...(f.url ? { url: f.url } : {}) }))
      });
  for (const [tier, c] of Object.entries(llm))
    out.push({
      key: `llm/${tier}`,
      store: 'llm',
      id: tier,
      task: 'text',
      label: `${c.model} (${c.label})`,
      blurb: c.blurb,
      license: c.license,
      source: c.url,
      size: c.size,
      minRam: c.minRam,
      files: [{ path: c.file, size: c.size, sha256: c.sha256 }]
    });
  return out;
}

// ---------- The managers, behind one face ----------
const speechM = () => require('../../editors/speech.cjs');
const modelsM = () => require('../../editors/models.cjs');
const llmM = () => require('./ai.cjs');
const userData = () => require('electron').app.getPath('userData');

const catalog = () => buildCatalog({ speech: speechM().CATALOG, registry: modelsM().REGISTRY, llm: llmM().CATALOG });
const find = (key) => catalog().find((m) => m.key === key);

/** { installed, have (bytes on disk), download: { status, received, total, error } | null } for one model. */
function stateOf(m) {
  let s;
  if (m.store === 'speech') s = speechM().modelState(m.id);
  else if (m.store === 'models') s = modelsM().modelState(m.type, m.id);
  else {
    s = llmM().modelState(m.id);
    s.have = s.installed ? s.size : s.download?.received || 0;
  }
  const have = s.have ?? (s.installed ? m.size : s.download?.received || 0);
  return { key: m.key, installed: !!s.installed, size: m.size, have: s.installed ? m.size : have, download: s.installed ? null : s.download || null };
}

function startDownload(m) {
  if (m.store === 'speech') return speechM().download(m.id);
  if (m.store === 'models') return modelsM().download(m.type, m.id);
  return llmM().download(m.id);
}

/**
 * Download a model the person agreed to, and wait until it's done. `onState` gets its progress. Throws in plain words
 * (no room, no connection, a damaged file); a stop leaves it paused, to carry on next time.
 */
async function ensure(key, { onState, signal } = {}) {
  const m = find(key);
  if (!m) throw new Error(`Kea doesn’t know the model “${key}”.`);
  let s = stateOf(m);
  if (s.installed) return s;
  const problem = roomProblem(userData(), m.size - (s.have || 0));
  if (problem) throw new Error(problem);
  const started = startDownload(m);
  for (;;) {
    await Promise.race([started, new Promise((r) => setTimeout(r, 400))]);
    s = stateOf(m);
    onState?.(s);
    if (signal?.aborted) {
      pause(key);
      throw new Error('Stopped. The download carries on from where it stopped next time.');
    }
    if (s.installed) return s;
    const st = s.download?.status;
    if (st === 'error') throw new Error(s.download.error || 'The download failed.');
    if (st === 'paused') throw new Error('The download was paused. Run the step again to carry on.');
  }
}

function pause(key) {
  const m = find(key);
  if (!m) return false;
  if (m.store === 'speech') speechM().pause(m.id);
  else if (m.store === 'models') modelsM().pause(m.type, m.id);
  else llmM().pause(m.id);
  return true;
}

async function remove(key) {
  const m = find(key);
  if (!m) return false;
  if (m.store === 'speech') return speechM().remove(m.id);
  if (m.store === 'models') return modelsM().remove(m.type, m.id);
  return llmM().removeModel(m.id);
}

/** A file name that isn't taken yet: "<base>.wav", "<base> (2).wav"… */
function freeName(folder, stem, ext) {
  const clean = String(stem || 'Voice-over').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 100) || 'Voice-over';
  let target = path.join(folder, `${clean}.${ext}`);
  for (let i = 2; fs.existsSync(target); i++) target = path.join(folder, `${clean} (${i}).${ext}`);
  return target;
}

/** Kokoro: text → a WAV file in `folder`. Resolves { path, seconds, bytes, ms, pieces }. */
async function speak({ model = 'kokoro', voice, text, speed, folder, name }) {
  if (!folder || !path.isAbsolute(String(folder))) throw new Error('There’s no folder to save the voice-over into.');
  if (!String(text || '').trim()) throw new Error('There’s no text to say.');
  const r = await require('../../editors/engine.cjs').speak(model, String(text), voice, speed);
  const { wavFromPcm } = require('../tools/builtin/generate/media.cjs');
  const buf = wavFromPcm(Buffer.from(r.pcm), r.sampleRate || 24000);
  fs.mkdirSync(folder, { recursive: true });
  const target = freeName(folder, name, 'wav');
  fs.writeFileSync(target, buf);
  return { path: target, seconds: Math.round(r.seconds * 100) / 100, bytes: buf.length, ms: r.ms, pieces: r.pieces };
}

/** One answer from a downloaded text model. */
async function llm(args) {
  try {
    return await llmM().generateText(args);
  } catch (e) {
    if (String(e?.message) === 'NO_MODEL') throw new Error('That text model isn’t on this PC yet.');
    throw e;
  }
}

const plain = (e) => ({ error: String(e?.message || e).replace(/^Error: /, '') });
function register({ getWindow } = {}) {
  const { ipcMain } = require('electron');
  const { handleApp } = require('../ipc/ipcGuard.cjs');
  handleApp(ipcMain, 'pipelines:local', async (_e, op, args = {}) => {
    try {
      if (op === 'catalog') {
        const list = catalog().map((m) => ({ ...m, ...stateOf(m) }));
        return { models: list, free: freeBytes(userData()), folder: userData() };
      }
      if (op === 'state') {
        const m = find(String(args.key || ''));
        return m ? stateOf(m) : { error: 'Unknown model.' };
      }
      if (op === 'ensure') {
        const win = getWindow?.();
        return await ensure(String(args.key || ''), { onState: (s) => win && !win.isDestroyed() && win.webContents.send('pipelines:local-state', s) });
      }
      if (op === 'pause') return pause(String(args.key || ''));
      if (op === 'remove') return await remove(String(args.key || ''));
      if (op === 'speak') return await speak(args);
      if (op === 'llm') return await llm(args);
      return { error: `Unknown operation “${op}”.` };
    } catch (e) {
      return plain(e);
    }
  });
}

module.exports = { register, buildCatalog, ensure, speak, freeName, MB };
