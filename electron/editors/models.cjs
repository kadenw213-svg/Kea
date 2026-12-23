// On-device AI models (beyond speech): downloaded once from a pinned Hugging Face revision, every file SHA-256
// checked, stored in <userData>/ai-models/<type>/<repo>/…, and served to the renderer from app://kea/__aimodels/…
// so inference runs entirely on this PC. Modelled on electron/editors/speech.cjs; kept separate so voice/LLM stay untouched.
// Keyed by model TYPE ('segmentation' now) so it can hold more kinds later.
const { app, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const { downloadFiles, plainDownloadError, sizeOn } = require('./modelDownload.cjs');
const { handleApp } = require('../core/ipc/ipcGuard.cjs');

const REGISTRY = {
  // Background removal / subject matting. Both licence-clean for a freely distributed app (RMBG is NOT — CC BY-NC).
  segmentation: {
    modnet: {
      repo: 'Xenova/modnet',
      rev: 'fa2fa546052fba4c08921230a26cc69a333fca12',
      label: 'Fast (MODNet)',
      blurb: 'Great for people and clear subjects. Small and quick.',
      license: 'Apache-2.0',
      task: 'background-removal',
      dtype: 'q8',
      default: true,
      // The Kea engine runs the fp16 file on both the graphics card (DirectML handles int8 badly) and the native CPU
      // (measured ~2x faster than int8 there); the in-window WASM fallback uses the int8 file.
      family: 'modnet',
      gpuFile: 'onnx/model_fp16.onnx',
      cpuFile: 'onnx/model_fp16.onnx',
      files: [
        { path: 'config.json', size: 83, sha256: 'e144d8af9b1f09649785c77f592a76bbc69504ae02e43700663b2a9f00d9c8a2' },
        { path: 'preprocessor_config.json', size: 365, sha256: '07d83634b1fdd20142ca6e3fe55ab92b558f56d1b0f005ff3a7926f1c9e1165d' },
        { path: 'onnx/model_quantized.onnx', size: 6632188, sha256: '92e49898c3e05a6d7a944fc67a8cb87c4aad754ffb6ebd949528c7d1105fee3a' },
        { path: 'onnx/model_fp16.onnx', size: 12984781, sha256: '25f165da9bfd30830a575f1f0490f1acd995975cb349bc02f3d79332e1fe5cf6' }
      ]
    },
    birefnet: {
      repo: 'onnx-community/BiRefNet-ONNX',
      rev: '534d3c82d3bb8b2f0867db6dfbc3a525b8e42f67',
      label: 'Best quality (BiRefNet)',
      blurb: 'Highest quality on any subject. Large download, slower.',
      license: 'MIT',
      task: 'background-removal',
      dtype: 'fp16',
      family: 'birefnet',
      gpuFile: 'onnx/model_fp16.onnx',
      cpuFile: 'onnx/model_fp16.onnx',
      files: [
        { path: 'config.json', size: 30, sha256: '88b20240c9078cf9cc3843dc7d69a42d274b8c242de56a3b2a41ef9995cb93bf' },
        { path: 'preprocessor_config.json', size: 391, sha256: '447d9ccb2c4129ab0ca045fc293e7d79dbc45e293ac1e94818d865db77f65a54' },
        { path: 'onnx/model_fp16.onnx', size: 489666272, sha256: '3654c741eb80bd926ada8fed1713b506ccf8d30eb1f6487e87eb9f234f33df09' }
      ]
    }
  },
  // Face detection, for face-tracked reframing (9:16 etc.) in the video editor. OpenCV's YuNet, MIT licence.
  faces: {
    yunet: {
      repo: 'opencv/face_detection_yunet',
      rev: '3cc26e7f1014a5ee5d74a42acee58bafc9d0a310',
      label: 'Face finder (YuNet)',
      blurb: 'Finds faces so Kea can keep the speaker in frame when reframing to vertical or square. Tiny and fast.',
      license: 'MIT',
      task: 'face-detection',
      dtype: 'fp32',
      default: true,
      family: 'yunet',
      gpuFile: 'face_detection_yunet_2023mar.onnx',
      cpuFile: 'face_detection_yunet_2023mar.onnx',
      files: [
        { path: 'face_detection_yunet_2023mar.onnx', size: 232589, sha256: '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4' },
        { path: 'LICENSE', size: 1085, sha256: 'c83b8120c50ccbd4c4f96edf53141bdd566ebb8f8e9227e415326aa1b1aba958' }
      ]
    }
  },
  // Text to speech, for Pipelines' Voice-over "On this PC (free)". Kokoro-82M (Apache-2.0), run by the Kea engine on the
  // CPU: the fp16 file measured fastest there (1.7 s for 6 s of speech on a Ryzen 7 7735U; the int8 file took 5 s, and
  // DirectML can't run its ConvTranspose layers). English voices only, because the pronunciation step (electron/editors/g2p.cjs)
  // is English: it uses misaki's US dictionaries (Apache-2.0), fetched from its GitHub at a pinned commit.
  tts: {
    kokoro: {
      repo: 'onnx-community/Kokoro-82M-v1.0-ONNX',
      rev: '1939ad2a8e416c0acfeecc08a694d14ef25f2231',
      label: 'Kokoro voices (English)',
      blurb: 'Natural-sounding English voice-overs made on this PC: 8 voices, American and British. About 3× faster than real time on a laptop CPU.',
      license: 'Apache-2.0',
      task: 'text-to-speech',
      dtype: 'fp16',
      default: true,
      family: 'kokoro',
      cpuFile: 'onnx/model_fp16.onnx',
      files: [
        { path: 'config.json', size: 44, sha256: 'df34b4f930b23447cd4dc410fabfb42eb3f24e803e6c3f97d618fb359380a36f' },
        { path: 'tokenizer.json', size: 3497, sha256: '77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34' },
        { path: 'onnx/model_fp16.onnx', size: 163234740, sha256: 'ba4527a874b42b21e35f468c10d326fdff3c7fc8cac1f85e9eb6c0dfc35c334a' },
        { path: 'voices/af_heart.bin', size: 522240, sha256: 'd583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b' },
        { path: 'voices/af_bella.bin', size: 522240, sha256: 'f69d836209b78eb8c66e75e3cda491e26ea838a3674257e9d4e5703cbaf55c8b' },
        { path: 'voices/af_nicole.bin', size: 522240, sha256: 'cd2191ab31b914ed7b318416b0e4440fdf392ddad9106a060819aa600a64f59a' },
        { path: 'voices/am_michael.bin', size: 522240, sha256: '1d1f21dd8da39c30705cd4c75d039d265e9bc4a2a93ed09bc9e1b1225eb95ba1' },
        { path: 'voices/am_fenrir.bin', size: 522240, sha256: 'c27989f741f7ee34d273a39d8a595cc0837d35f5ced9a29b7cc162614616df43' },
        { path: 'voices/am_puck.bin', size: 522240, sha256: 'fcf73c989033e9233e0b98713eca600c8c74dcc1614b37009d5450ff4a2274a0' },
        { path: 'voices/bf_emma.bin', size: 522240, sha256: '669fe0647f9dd04fcab92f1439a40eeb4c8b4ab1f82e4996fe3d918ce4a63b73' },
        { path: 'voices/bm_george.bin', size: 522240, sha256: 'c4b235a4c1f2cd3b939fed08b899ce9385638b763f7b73a59616c4fc9bd6c9bc' },
        { path: 'misaki/us_gold.json', size: 3000469, sha256: 'dc414872a49a28ae6c141463d502fd945f3b2fde040484fdc47d00cc4612686f', url: 'https://raw.githubusercontent.com/hexgrad/misaki/fba1236595f2d2bf21d414ba6e57d25256afada3/misaki/data/us_gold.json' },
        { path: 'misaki/us_silver.json', size: 3099517, sha256: 'de8f67be911bb6c659187b4a65fd966b6a30e56350e0f790d763210b053ac475', url: 'https://raw.githubusercontent.com/hexgrad/misaki/fba1236595f2d2bf21d414ba6e57d25256afada3/misaki/data/us_silver.json' }
      ]
    }
  }
};

const typeRoot = (type) => path.join(app.getPath('userData'), 'ai-models', type);
const catalog = (type) => REGISTRY[type] || {};
const entry = (type, id) => catalog(type)[id];
const dirOf = (type, id) => path.join(typeRoot(type), ...entry(type, id).repo.split('/'));
const fileOf = (type, id, rel) => path.join(dirOf(type, id), ...rel.split('/'));
const totalOf = (type, id) => entry(type, id).files.reduce((a, f) => a + f.size, 0);
/** Where a file comes from: its own address, else the model's pinned Hugging Face revision. */
const urlOf = (c, f) => f.url || `https://huggingface.co/${c.repo}/resolve/${c.rev}/${f.path}`;

const downloads = {}; // `${type}:${id}` -> { status, received, total, error, controller }
let getWindow = () => null;
let log = () => {};

function modelState(type, id) {
  const c = entry(type, id);
  const installed = c.files.every((f) => sizeOn(fileOf(type, id, f.path)) === f.size);
  const d = downloads[`${type}:${id}`];
  const have = c.files.reduce((a, f) => a + Math.min(f.size, sizeOn(fileOf(type, id, f.path)) || sizeOn(fileOf(type, id, f.path) + '.part')), 0);
  return {
    type,
    id,
    repo: c.repo,
    label: c.label,
    blurb: c.blurb,
    license: c.license,
    task: c.task,
    dtype: c.dtype,
    default: !!c.default,
    size: totalOf(type, id),
    have,
    installed,
    download: d ? { status: d.status, received: d.received, total: d.total, error: d.error } : !installed && have ? { status: 'paused', received: have, total: totalOf(type, id) } : null
  };
}

function emit(type, id) {
  const win = getWindow();
  if (win && !win.isDestroyed()) win.webContents.send('models:download', modelState(type, id));
}

/** Download a model (resumes; every file checked). Resolves when it's finished, stopped or failed: see modelState. */
async function download(type, id) {
  const c = entry(type, id);
  if (!c) throw new Error('Unknown model');
  const key = `${type}:${id}`;
  if (downloads[key]?.status === 'downloading') return downloads[key].promise;
  const controller = new AbortController();
  const d = (downloads[key] = { status: 'downloading', received: 0, total: totalOf(type, id), controller });
  emit(type, id);
  d.promise = (async () => {
    try {
      await downloadFiles(
        c.files.map((f) => ({ url: urlOf(c, f), dest: fileOf(type, id, f.path), size: f.size, sha256: f.sha256 })),
        {
          signal: controller.signal,
          onProgress: (received) => {
            d.received = received;
            emit(type, id);
          }
        }
      );
      delete downloads[key];
      emit(type, id);
    } catch (err) {
      if (controller.signal.aborted) d.status = 'paused';
      else {
        log('AI model download failed', type, id, err);
        d.status = 'error';
        d.error = plainDownloadError(err);
      }
      emit(type, id);
    }
  })();
  return d.promise;
}

/** Path on disk for app://kea/__aimodels/<type>/<repo>/<file>, or null if it isn't one of our model files. */
function resolveServed(rel) {
  const base = path.join(app.getPath('userData'), 'ai-models');
  const p = path.normalize(path.join(base, rel));
  return p.startsWith(base + path.sep) ? p : null;
}

/** On-disk files for the Kea engine (electron/editors/engine.cjs), or null if the model isn't fully installed. */
function engineModel(type, id) {
  const c = entry(type, id);
  if (!c || !c.files.every((f) => sizeOn(fileOf(type, id, f.path)) === f.size)) return null;
  return { family: c.family, gpu: c.gpuFile ? fileOf(type, id, c.gpuFile) : null, cpu: c.cpuFile ? fileOf(type, id, c.cpuFile) : null, dir: dirOf(type, id) };
}

/** Delete a model's files (a download in progress is stopped first). */
function remove(type, id) {
  if (!entry(type, id)) return false;
  downloads[`${type}:${id}`]?.controller?.abort();
  delete downloads[`${type}:${id}`];
  fs.rmSync(dirOf(type, id), { recursive: true, force: true });
  emit(type, id);
  return true;
}
const pause = (type, id) => downloads[`${type}:${id}`]?.controller?.abort();

function register(opts) {
  log = (opts && opts.log) || log;
  getWindow = (opts && opts.getWindow) || getWindow;
  handleApp(ipcMain, 'models:state', (_e, type) => Object.keys(catalog(type)).map((id) => modelState(type, id)));
  handleApp(ipcMain, 'models:download', (_e, type, id) => {
    download(type, id);
    return true;
  });
  handleApp(ipcMain, 'models:pause', (_e, type, id) => {
    pause(type, id);
    return true;
  });
  handleApp(ipcMain, 'models:delete', (_e, type, id) => remove(type, id));
}

module.exports = { register, resolveServed, engineModel, REGISTRY, modelState, download, remove, pause, urlOf };
