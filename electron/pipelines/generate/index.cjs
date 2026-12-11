// Pipelines, Generate steps (Kea 0.136): the main-process side of Voice-over, Music, Sound effect, Image, Video clip and
// Talking avatar. One small adapter per provider (adapters/*.cjs) behind one interface:
//   start(kind, params, h) → { done: true, outputs } | { done: false, state }   (a sync provider answers at once)
//   poll(state, h)         → { done: false, progress? } | { done: true, outputs }
// where outputs are [{ buf } | { url }] and h gives call() (signed, pinned to the provider's hosts, through net.cjs),
// download() (no key) and readInput() (a file the step was given: a first frame, a photo, a voice).
//
// Jobs survive Kea closing: each one is written to the job book (jobs.cjs) with its provider job id. When Kea starts,
// jobs still in progress are polled again in the background and their files downloaded. A run that asks for the same
// thing again (the same step, provider and settings: "Continue" after a restart) picks up that job instead of paying
// for a new one. A job is "claimed" once a run has its files, and isn't reused after that.
//
// The window talks to this over 'pipelines:gen': submit → wait (→ stop). The key never leaves this process.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { makeBook } = require('./jobs.cjs');
const { makeCaller, download, putFile, postForm, ProviderError, isFake } = require('./http.cjs');
const { asMedia, durationOf, VIDEO_KINDS } = require('./media.cjs');
const custom = require('./adapters/custom.cjs');
const services = require('./services.cjs');

const ADAPTERS = {};
for (const f of ['elevenlabs', 'openai', 'stability', 'fal', 'replicate', 'gemini', 'runway', 'kling', 'luma', 'heygen', 'hedra', 'higgsfield', 'ideogram', 'recraft', 'sync']) {
  const a = require(`./adapters/${f}.cjs`);
  ADAPTERS[a.id] = a;
}

let book = null;
const bookFile = () => {
  const { app } = require('electron');
  return path.join(app.getPath('userData'), 'pipeline-gen-jobs.json');
};
// (Audit 2026-12-11 H1: a job is booked 'submitting' before the provider is asked. If Kea was killed before the answer,
// the job stayed 'submitting' with no provider job, every later run of the same step "picked it up" and failed "The
// job didn't finish." for 7 days. Only one Kea runs on a profile (the single-instance lock; the scan worker has its own
// profile), so a 'submitting' job this Kea isn't sending is one an earlier Kea never finished sending: it's ended with
// a plain reason when the book is read and before each submit.)
const sending = new Set(); // ids of jobs this Kea is sending right now
const titleOf = (j) => (j.provider === 'custom' ? j.service?.name : ADAPTERS[j.provider]?.title) || j.provider || 'the provider';
const interruptedText = (j) => `Kea closed while sending this to ${titleOf(j)}, so Kea doesn’t know whether ${titleOf(j)} started it. Check your ${titleOf(j)} account before running the step again; running it again sends a new request${idempotent(j) ? ` with the same request id, so ${titleOf(j)} doesn’t charge for it twice` : ''}.`;
const idempotent = (j) => (j.provider === 'custom' ? false : !!ADAPTERS[j.provider]?.idempotent);
const expireInterrupted = (b) => b.expireSubmitting((j) => sending.has(j.id), interruptedText);
const theBook = () => {
  if (book) return book;
  book = makeBook(bookFile);
  expireInterrupted(book);
  return book;
};
/** For tests: keep the job book in this file (a fresh read, as when Kea starts). */
const _useBookFile = (file) => {
  book = makeBook(() => file);
  expireInterrupted(book);
  return book;
};

const active = new Map(); // job id → Promise of the finished job (one poller per job)
const aborts = new Map(); // run key → Set<AbortController>
const sleep = (ms, signal) =>
  new Promise((res, rej) => {
    if (signal?.aborted) return rej(new Error('Stopped.'));
    const t = setTimeout(res, ms);
    signal?.addEventListener('abort', () => (clearTimeout(t), rej(new Error('Stopped.'))), { once: true });
  });

const INPUT_EXT = /\.(png|jpe?g|webp|gif|wav|mp3|m4a|ogg|flac|mp4|mov|webm)$/i;
const MAX_INPUT = 50 * 1024 * 1024;
/** A file the step hands the provider (a first frame, a photo, a voice): only media, at most 50 MB. */
function readInput(p) {
  const file = String(p || '');
  if (!path.isAbsolute(file) || !INPUT_EXT.test(file)) throw new ProviderError(`Kea only sends pictures, sound and video files to a provider (not ${path.basename(file) || 'that'}).`);
  const st = fs.statSync(file);
  if (st.size > MAX_INPUT) throw new ProviderError(`${path.basename(file)} is bigger than 50 MB, too big to send.`);
  const buf = fs.readFileSync(file);
  const ext = path.extname(file).slice(1).toLowerCase();
  const type = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', wav: 'audio/wav', mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg', flac: 'audio/flac', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' }[ext];
  return { buf, type, name: path.basename(file), dataUri: `data:${type};base64,${buf.toString('base64')}` };
}

/**
 * The adapter for a provider. "custom" (Kea 0.152): the person's own service, from its definition: the one saved under
 * that name when a job starts, the copy kept in the job when it's polled (so an edit never changes a running job).
 */
function adapterOf(provider, { service, snapshot } = {}) {
  if (provider !== 'custom') return ADAPTERS[provider] || null;
  const svc = snapshot || (service && typeof service === 'object' ? service : services.byName(String(service || '')));
  if (!svc) throw new ProviderError(`There’s no service called “${service || ''}” on this PC. Set it up in Settings → Connections → Your own generation service.`);
  return custom.makeAdapter(svc);
}

const helpers = (adapter, credential, signal, idempotencyKey = '') => {
  const caller = makeCaller(adapter, credential, { signal });
  return { idempotencyKey, call: caller.call, download: (url, o = {}) => download(url, { ...o, signal, local: adapter.local === true }), put: (url, buf, headers) => putFile(url, buf, headers, { signal }), postForm: (url, fields) => postForm(url, fields, { signal }), readInput, sleep: (ms) => sleep(ms, signal) };
};

/** Save a job's outputs into its folder: "<base>.<ext>", "<base> 2.<ext>"…; never over an existing file. */
async function saveOutputs(job, outputs, h) {
  fs.mkdirSync(job.folder, { recursive: true });
  const files = [];
  let n = 0;
  for (const o of outputs) {
    n++;
    const stem = `${job.base}${job.numbered ? ` ${job.n}` : ''}${outputs.length > 1 ? `${job.numbered ? '-' : ' '}${n}` : ''}`.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 100) || 'generated';
    const free = (ext) => {
      let target = path.join(job.folder, `${stem}.${ext}`);
      for (let i = 2; fs.existsSync(target); i++) target = path.join(job.folder, `${stem} (${i}).${ext}`);
      return target;
    };
    // (Kea 0.148: a transcript is text Kea wrote from the provider's answer: a .txt, .srt or .json, never fetched.)
    if (typeof o.text === 'string') {
      const ext = ['txt', 'srt', 'json', 'vtt'].includes(o.ext) ? o.ext : 'txt';
      const target = free(ext);
      fs.writeFileSync(target, o.text, 'utf8');
      files.push({ path: target, kind: 'text', mime: ext === 'json' ? 'application/json' : 'text/plain', bytes: Buffer.byteLength(o.text) });
      continue;
    }
    const raw = o.buf || (await h.download(o.url, { maxBytes: VIDEO_KINDS.has(job.kind) ? 500 * 1024 * 1024 : 100 * 1024 * 1024 }));
    const m = asMedia(raw, job.kind, { pcm: o.pcm, want: o.want || (job.kind === 'upscale' ? job.params?.media : undefined) });
    const target = free(m.ext);
    fs.writeFileSync(target, m.buf);
    const seconds = m.kind === 'image' ? null : durationOf(m.buf, m.ext);
    files.push({ path: target, kind: m.kind, mime: m.mime, bytes: m.buf.length, ...(seconds ? { seconds } : {}) });
  }
  return files;
}

/**
 * Start a job (or pick up the unclaimed one for the same request). args: { provider, kind, params, credential,
 * folder, base (file name), n, key (what makes two requests the same), run }. Resolves { id, reused, state }.
 */
async function submit(args) {
  const svc = args.provider === 'custom' ? services.byName(String(args.params?.service || '')) : null;
  const adapter = adapterOf(args.provider, { service: args.params?.service, snapshot: svc });
  if (!adapter) throw new ProviderError(`Kea doesn’t know the provider “${args.provider}”.`);
  if (!(adapter.kinds || []).includes(args.kind)) throw new ProviderError(`${adapter.title} can’t make this kind of file in Kea.`);
  if (!String(args.credential || '').trim() && !(svc && (svc.auth?.type || 'none') === 'none')) throw new ProviderError(`Name the Connection that holds your ${adapter.title} key (Settings → Pipelines → Connections).`);
  if (!args.folder || !path.isAbsolute(String(args.folder))) throw new ProviderError('There’s no folder to save the generated files into.');
  const key = crypto.createHash('sha256').update(JSON.stringify([args.key || '', args.provider, args.kind, { ...(args.params || {}), capLeft: undefined }, args.n || 1])).digest('hex').slice(0, 32);
  const b = theBook();
  expireInterrupted(b);
  const have = b.unclaimed(key);
  if (have) return { id: have.id, reused: true, state: have.state, providerJob: have.providerJob || '' };
  // (An earlier try of this same request that Kea closed in the middle of: its request id is sent again, so a provider
  // that supports idempotency keys answers with the job it already has instead of charging for a new one.)
  const before = b.interrupted(key);
  if (before) b.update(before.id, { retried: true });
  const job = { id: crypto.randomBytes(8).toString('hex'), key, provider: adapter.id, kind: args.kind, credential: String(args.credential).trim(), folder: String(args.folder), base: String(args.base || args.kind), n: Number(args.n) || 1, numbered: !!args.numbered, ...(svc ? { service: svc } : {}), state: 'submitting', claimed: false, createdAt: Date.now(), updatedAt: Date.now(), polls: 0, params: args.params, requestId: before?.requestId || crypto.randomUUID() };
  sending.add(job.id);
  b.put(job);
  const ctl = new AbortController();
  track(args.run, ctl);
  const interrupted = before ? { interrupted: { at: before.createdAt, provider: titleOf(before), sameRequestId: !!adapter.idempotent } } : {};
  try {
    const h = helpers(adapter, job.credential, ctl.signal, adapter.idempotent ? job.requestId : '');
    const r = await adapter.start(args.kind, args.params || {}, h);
    if (r.done) {
      const files = await saveOutputs(job, r.outputs, h);
      b.update(job.id, { state: 'done', files, meta: r.meta || null, ...(r.cost != null ? { cost: r.cost } : {}) });
    } else b.update(job.id, { state: 'pending', poll: r.state, providerJob: r.state?.id || '', ...(r.cost != null ? { cost: r.cost } : {}) });
    // (The price a provider gave when the job was asked for, e.g. Hedra's: the step counts it at once. Audit M6.)
    const cost = b.get(job.id).cost;
    return { id: job.id, reused: false, state: b.get(job.id).state, providerJob: b.get(job.id).providerJob || '', ...(cost != null ? { cost } : {}), ...interrupted };
  } catch (e) {
    b.update(job.id, { state: 'failed', error: String(e.message || e) });
    throw e;
  } finally {
    sending.delete(job.id);
    untrack(args.run, ctl);
  }
}

function track(run, ctl) {
  if (!run) return;
  if (!aborts.has(run)) aborts.set(run, new Set());
  aborts.get(run).add(ctl);
}
const untrack = (run, ctl) => run && aborts.get(run)?.delete(ctl);

/** Poll one job until it's done (one poller per job, shared by every caller). Resolves the finished job. */
function pollJob(id, { pollMs = 5000, until = Infinity, signal } = {}) {
  if (active.has(id)) return active.get(id);
  const p = (async () => {
    const b = theBook();
    let job = b.get(id);
    const adapter = adapterOf(job.provider, { snapshot: job.service });
    const h = helpers(adapter, job.credential, signal);
    let fails = 0;
    while (job.state === 'pending') {
      if (Date.now() > until) throw Object.assign(new ProviderError(`${adapter.title} hasn’t finished yet (job ${job.providerJob || job.id}). It keeps working: run this step again (or Continue) later to pick it up without paying again.`), { stillRunning: true });
      let r;
      try {
        r = await adapter.poll(job.poll, h);
        fails = 0;
      } catch (e) {
        // (Ad stress test 2026-12-09: a stop or a step's time limit aborted the poll, and it was counted as a network
        // hiccup and tried again 3 times with the aborted signal, then the job was marked failed: a job the provider was
        // still making, already paid for, couldn't be picked up by Continue. A stop leaves it pending.)
        if (signal?.aborted) throw e;
        // A provider that says the job failed ends it; a network hiccup is tried again (3 times in a row at most).
        if (e.jobFailed || (e.status && e.status !== 429 && e.status < 500) || ++fails >= 4) {
          b.update(id, { state: 'failed', error: String(e.message || e) });
          throw e;
        }
        r = { done: false };
      }
      if (r.done) {
        const files = await saveOutputs(job, r.outputs, h);
        // (What the provider says it charged, when it says: Runway's credits, OpenAI's tokens. Kea 0.148.)
        job = b.update(id, { state: 'done', files, meta: r.meta || null, polls: (job.polls || 0) + 1, ...(r.cost != null && job.cost == null ? { cost: r.cost } : {}) });
        break;
      }
      job = b.update(id, { polls: (job.polls || 0) + 1, progress: r.progress ?? job.progress ?? null, ...(r.state ? { poll: r.state } : {}) });
      // (A provider's own minimum gap between checks, e.g. Runway's 5 s; the local fake server has none.)
      await sleep(isFake() ? pollMs : Math.max(adapter.minPollMs || 1000, pollMs), signal);
      job = b.get(id);
    }
    return job;
  })().finally(() => active.delete(id));
  active.set(id, p);
  return p;
}

/**
 * Wait for a job and hand its files to the run (the job is then claimed). args: { id, pollMs, timeoutMs, run }.
 * Resolves { files, meta, polls }.
 */
async function wait(args) {
  const b = theBook();
  let job = b.get(args.id);
  if (!job) throw new ProviderError('That job isn’t in Kea’s list any more.');
  if (job.state === 'failed') throw new ProviderError(job.error || 'The job failed.');
  if (job.state === 'submitting') throw new ProviderError(`Kea is still sending this to ${titleOf(job)}.`);
  if (job.state === 'pending') {
    const ctl = new AbortController();
    track(args.run, ctl);
    try {
      // (A background poller from Kea's start may already be on it: share it, but stop waiting at this run's limit.)
      const until = Date.now() + Math.max(10000, Number(args.timeoutMs) || 20 * 60000);
      const shared = active.get(job.id);
      const fresh = () => pollJob(job.id, { pollMs: Number(args.pollMs) || 5000, until, signal: ctl.signal });
      // (Ad stress test 2026-12-09: a step that ran out of time stopped its poller, and Continue, sharing that poller,
      // failed at once with "Stopped.". A poller another run stopped is started again for this one.)
      job = shared
        ? await Promise.race([shared, sleep(until - Date.now(), ctl.signal).then(() => Promise.reject(new ProviderError('It took longer than this step’s time limit. The provider keeps working: run the step again later to pick it up.')))]).catch((e) => (!ctl.signal.aborted && /(^|: )Stopped\.?$/.test(String(e?.message || '')) ? fresh() : Promise.reject(e)))
        : await fresh();
    } finally {
      untrack(args.run, ctl);
    }
  }
  if (job.state !== 'done') throw new ProviderError(job.error || 'The job didn’t finish.');
  const missing = (job.files || []).filter((f) => !fs.existsSync(f.path));
  if (missing.length) throw new ProviderError(`The generated file ${path.basename(missing[0].path)} isn’t there any more.`);
  b.update(job.id, { claimed: true });
  return { files: job.files, meta: job.meta || null, polls: job.polls || 0, ...(job.cost != null ? { cost: job.cost } : {}) };
}

/** Stop a run's requests and waits. A job already accepted by a provider is left to finish there (it's paid for). */
function stop(run) {
  for (const c of aborts.get(run) || []) c.abort();
  aborts.delete(run);
  return true;
}

/** When Kea starts: poll every job still in progress (up to a day old) in the background, so its files are ready. */
function resumeAll({ pollMs = 15000 } = {}) {
  const started = [];
  for (const j of theBook().all()) {
    if (j.state !== 'pending' || Date.now() - j.createdAt > 24 * 3600 * 1000 || active.has(j.id)) continue;
    started.push(j.id);
    pollJob(j.id, { pollMs, until: j.createdAt + 24 * 3600 * 1000 }).catch(() => {});
  }
  return started;
}

/** Jobs for the window's list (no keys are in the book). */
/**
 * Give jobs back for picking up (Ad stress test 2026-12-09): a step that failed part-way in a run (its spending limit,
 * a provider error on the 4th clip) had claimed the clips it made, so Continue paid for them again. Only finished jobs
 * whose files are still there.
 */
function unclaim(ids) {
  const b = theBook();
  let n = 0;
  for (const id of Array.isArray(ids) ? ids : []) {
    const j = b.get(String(id));
    if (j && j.state === 'done' && j.claimed && (j.files || []).every((f) => fs.existsSync(f.path))) (b.update(j.id, { claimed: false }), n++);
  }
  return n;
}

const list = () => theBook().all().map((j) => ({ id: j.id, provider: j.provider, kind: j.kind, state: j.state, claimed: j.claimed, createdAt: j.createdAt, providerJob: j.providerJob || '', ...(j.interrupted ? { interrupted: true } : {}), files: (j.files || []).map((f) => f.path), error: j.error || '' }));

/** A media file's length in seconds (WAV, MP4/MOV/M4A, MP3), or null when Kea can't tell. Only media files. */
function probe(p) {
  try {
    const f = readInput(p);
    const ext = path.extname(String(p)).slice(1).toLowerCase().replace('jpeg', 'jpg');
    return { seconds: durationOf(f.buf, ext === 'm4a' ? 'm4a' : ext) };
  } catch {
    return { seconds: null };
  }
}

/**
 * "Test it" (Kea 0.152): one small real request to a service (saved, or the settings being set up), straight through,
 * not in the job book. Saved into a test folder; gives back the file (a preview when it's small), how long it took,
 * what it cost at the service's price, and what was sent (the address and body, never the key).
 * args: { service (a definition or a name), kind, credential, folder?, timeoutMs? }.
 */
async function testService(args = {}) {
  const svc = args.service && typeof args.service === 'object' ? services.clean(args.service) : services.byName(String(args.service || ''));
  if (!svc) throw new ProviderError('There’s no service to test.');
  const bad = custom.problemsOf(svc);
  if (bad.length) throw new ProviderError(bad[0]);
  const kind = svc.kinds.includes(args.kind) ? args.kind : svc.kinds[0];
  const params = { image: { prompt: 'A small red apple on a white table, soft window light, photo', aspect: '1:1' }, video: { prompt: 'A slow push-in on a cup of coffee on a wooden table, morning light', aspect: '16:9', seconds: Number(args.seconds) || 2 }, voice: { text: 'Hello, this is a test from Kea.' }, music: { prompt: 'A short calm piano phrase', seconds: 5 }, sfx: { prompt: 'A single soft door knock', seconds: 1 } }[kind];
  const adapter = custom.makeAdapter(svc);
  const ctl = new AbortController();
  const run = `test:${svc.id}`;
  track(run, ctl);
  const t0 = Date.now();
  const sent = { method: svc.request.method, url: custom.fillUrl(svc.request.url, {}).replace(/\?.*$/, (q) => q.replace(/=[^&]*/g, '=…')), body: String(svc.request.body || '').slice(0, 600) };
  try {
    const h = helpers(adapter, String(args.credential || svc.connection || '').trim() || '-', ctl.signal);
    let r = await adapter.start(kind, params, h);
    const until = Date.now() + Math.max(10000, Number(args.timeoutMs) || 5 * 60000);
    let polls = 0;
    while (!r.done) {
      if (Date.now() > until) throw new ProviderError(`${svc.name} hasn’t finished after ${Math.round((Date.now() - t0) / 1000)} s (${polls} checks). The job may still finish on the service.`);
      await sleep(adapter.minPollMs, ctl.signal);
      polls++;
      const p = await adapter.poll(r.state, h);
      r = p.done ? { ...p, cost: r.cost } : { ...r, progress: p.progress };
    }
    const folder = String(args.folder || '') || path.join(require('os').tmpdir(), 'kea-service-tests');
    const files = await saveOutputs({ folder, base: `${svc.name} test`, kind, numbered: false, n: 1, params }, r.outputs, h);
    const f = files[0];
    const preview = f && f.bytes <= 6 * 1024 * 1024 ? `data:${f.mime};base64,${fs.readFileSync(f.path).toString('base64')}` : '';
    return { ok: true, file: f?.path || '', kind: f?.kind || '', mime: f?.mime || '', bytes: f?.bytes || 0, seconds: f?.seconds || null, preview, ms: Date.now() - t0, polls, cost: r.cost ?? custom.priceOf(svc, params), sent };
  } catch (e) {
    return { ok: false, error: String(e?.message || e).replace(/^Error: /, ''), ms: Date.now() - t0, sent };
  } finally {
    untrack(run, ctl);
  }
}

const plainError = (e) => ({ error: String(e?.message || e).replace(/^Error: /, ''), ...(e?.stillRunning ? { stillRunning: true } : {}) });
function register() {
  const { ipcMain } = require('electron');
  const { handleApp } = require('../../ipcGuard.cjs');
  handleApp(ipcMain, 'pipelines:gen', async (_e, op, args = {}) => {
    try {
      if (op === 'submit') return await submit(args);
      if (op === 'wait') return await wait(args);
      if (op === 'stop') return stop(String(args.run || ''));
      if (op === 'jobs') return list();
      // (Kea 0.148: how long a sound or video file that comes in is, so the steps priced by length keep to the limit.)
      if (op === 'probe') return probe(args.path);
      if (op === 'unclaim') return unclaim(args.ids);
      // (Your own generation services, Kea 0.152.)
      if (op === 'services') return services.all();
      if (op === 'service-save') return services.save(args.service, args.replaceName);
      if (op === 'service-remove') return { removed: services.remove(String(args.name || '')) };
      if (op === 'service-test') return await testService(args);
      if (op === 'providers') return Object.values(ADAPTERS).map((a) => ({ id: a.id, title: a.title, kinds: a.kinds, hosts: a.hosts }));
      return { error: `Unknown generate operation “${op}”.` };
    } catch (e) {
      return plainError(e);
    }
  });
  // (After the window is up, so a slow provider never delays Kea's start.)
  setTimeout(() => {
    try {
      resumeAll();
    } catch {}
  }, 8000);
}

module.exports = { register, submit, wait, stop, resumeAll, list, probe, unclaim, ADAPTERS, _useBookFile, readInput, testService, services };
