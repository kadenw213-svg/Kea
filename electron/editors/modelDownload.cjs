// Downloads one on-device model's files: resumes a stopped download from its .part file (HTTP Range), checks every
// file's SHA-256 before it's used, and refuses to start when the disk hasn't room for what's left. Shared by the model
// managers (electron/editors/models.cjs; Pipelines' "On this PC" steps through electron/core/engine/local.cjs). No Electron here,
// and fetch and the free-space check can be swapped, so the tests run it against a fake server.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

/** Room kept free on the disk beyond the download itself. */
const SPARE = 256 * 1024 * 1024;

function sizeOn(file) {
  try {
    return fs.statSync(file).size;
  } catch {
    return 0;
  }
}

function hashFile(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file)
      .on('data', (d) => h.update(d))
      .on('end', () => resolve(h.digest('hex')))
      .on('error', reject);
  });
}

/** Free bytes on the disk that holds `dir` (its nearest existing parent), or null when it can't be told. */
function freeBytes(dir) {
  let d = path.resolve(dir);
  while (!fs.existsSync(d)) {
    const up = path.dirname(d);
    if (up === d) return null;
    d = up;
  }
  try {
    const s = fs.statfsSync(d);
    return Number(s.bavail) * Number(s.bsize);
  } catch {
    return null;
  }
}

const mb = (n) => `${Math.max(1, Math.round(n / (1024 * 1024))).toLocaleString('en-US')} MB`;

/** Bytes still to fetch for these files (what's whole on disk, or already in a .part, doesn't count). */
function bytesLeft(files) {
  return files.reduce((a, f) => {
    if (sizeOn(f.dest) === f.size) return a;
    return a + Math.max(0, f.size - Math.min(f.size, sizeOn(`${f.dest}.part`)));
  }, 0);
}

/** A plain message when the disk is too full for `need` more bytes in `dir`, else ''. */
function roomProblem(dir, need, free = freeBytes(dir)) {
  if (free == null || need <= 0) return '';
  if (free >= need + SPARE) return '';
  return `There isn’t enough free space on this PC for this model: it needs ${mb(need + SPARE)} free and there’s ${mb(free)}. Free up some space (or delete a model you don’t use in Settings → Pipelines → Models on this PC) and try again.`;
}

/**
 * Fetch `files` ([{ url, dest, size, sha256 }]) in order. Each one resumes from `<dest>.part`, is checked against its
 * SHA-256 and only then renamed into place; a file already whole is skipped. `onProgress(received, total)` is called
 * as bytes arrive (at most every 250 ms). Throws in plain words; a stop through `signal` throws an AbortError.
 * opts: { signal, fetch, free (bytes free, for tests), onProgress }
 */
async function downloadFiles(files, opts = {}) {
  const doFetch = opts.fetch || globalThis.fetch;
  const total = files.reduce((a, f) => a + f.size, 0);
  const dir = path.dirname(files[0]?.dest || '.');
  const problem = roomProblem(dir, bytesLeft(files), opts.free !== undefined ? opts.free : freeBytes(dir));
  if (problem) throw Object.assign(new Error(problem), { noRoom: true });
  let done = 0;
  let lastEmit = 0;
  const progress = (n, force) => {
    if (!opts.onProgress) return;
    if (!force && Date.now() - lastEmit < 250) return;
    lastEmit = Date.now();
    opts.onProgress(n, total);
  };
  for (const f of files) {
    if (sizeOn(f.dest) === f.size) {
      done += f.size;
      progress(done, true);
      continue;
    }
    fs.mkdirSync(path.dirname(f.dest), { recursive: true });
    const part = `${f.dest}.part`;
    let start = sizeOn(part);
    if (start > f.size) {
      fs.rmSync(part, { force: true });
      start = 0;
    }
    // A .part that's already whole (Kea closed while it was being checked) only needs its check; asking the server for
    // bytes past the end would get HTTP 416.
    if (start < f.size) {
      const res = await doFetch(f.url, { headers: start ? { Range: `bytes=${start}-` } : {}, signal: opts.signal, redirect: 'follow' });
      if (!res.ok && res.status !== 206) throw new Error(`The download failed (the server said ${res.status}). Try again later.`);
      if (start && res.status !== 206) start = 0; // the server ignored the range: start that file over
      const out = fs.createWriteStream(part, { flags: start ? 'a' : 'w' });
      let got = start;
      try {
        const reader = res.body.getReader();
        for (;;) {
          const { done: end, value } = await reader.read();
          if (end) break;
          if (got + value.length > f.size) throw new Error('The server sent more than expected. Try again.');
          if (!out.write(value)) await new Promise((r) => out.once('drain', r));
          got += value.length;
          progress(done + got);
        }
      } finally {
        // Closed before anything else can resume or delete it (a stray handle blocks deleting the model on Windows).
        await new Promise((r) => out.end(r));
      }
    }
    if ((await hashFile(part)) !== f.sha256) {
      fs.rmSync(part, { force: true });
      throw new Error('The download was damaged on the way (its check didn’t match), so Kea threw it away. Try again.');
    }
    fs.renameSync(part, f.dest);
    done += f.size;
    progress(done, true);
  }
  return { total };
}

/** A network failure in plain words. */
function plainDownloadError(err) {
  const m = String(err?.message || err);
  return /fetch failed|ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN|network/i.test(m) ? 'Couldn’t reach the download server. Check your internet connection; the download carries on where it stopped.' : m;
}

module.exports = { downloadFiles, freeBytes, roomProblem, bytesLeft, hashFile, plainDownloadError, sizeOn, SPARE };
