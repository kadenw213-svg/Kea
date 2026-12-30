// The service updates itself from Kea's GitHub releases.
// - It reads kea-update.json from the newest release: { version, file, sha512 }. Not latest.yml: the Kea desktop app
//   from before looks for that name in this same repository, and must never find an update here.
// - It looks when the service starts and every three hours. Nobody is asked and nothing is clicked.
// - A newer installer is downloaded to Kea's folder and checked against the release's checksum. It is run quietly
//   once Claude isn't using Kea (no tool call running, none in the last few minutes); it is checked against the
//   checksum again just before. Then the service starts again, and the next tool call from Claude Code reaches it.
// - A version whose installer ran twice and didn't take is left alone until a newer one is released.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const RELEASES = 'https://github.com/kadenw213-svg/kea/releases/latest/download';
const FEED = 'kea-update.json';
const CHECK_EVERY_MS = 3 * 60 * 60_000;
const FIRST_CHECK_MS = 30_000;
const RETRY_MS = 60_000;
const IDLE_MS = 5 * 60_000;
const TRIES = 2;
const sumOf = (buf) => crypto.createHash('sha512').update(buf).digest('base64');

/** Is version a newer than b? ("0.10.0" is newer than "0.9.3".) */
function newer(a, b) {
  const p = (v) => String(v || '').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const [x, y] = [p(a), p(b)];
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

/** opts: { version, dir() → where the download goes, base?, fetch?, log? } */
function makeUpdater(opts) {
  const base = opts.base || process.env.KEA_RELEASE_URL || RELEASES;
  const get = opts.fetch || ((...a) => fetch(...a));
  const log = opts.log || (() => {});
  let ready = null; // { version, file, sha512 }

  /** Look for a newer release and download it. → { version, file } when one is ready to install, else null. */
  async function check() {
    if (ready && fs.existsSync(ready.file)) return ready;
    let meta;
    try {
      const res = await get(`${base}/${FEED}`, { redirect: 'follow' });
      if (!res.ok) return null;
      meta = await res.json();
    } catch (e) {
      log(`update check: ${e.message}`);
      return null;
    }
    if (!meta || !meta.version || !meta.file || !meta.sha512 || !/^[\w.-]+\.exe$/.test(meta.file) || !newer(meta.version, opts.version)) return null;
    const dir = opts.dir();
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `Kea-Setup-${meta.version}.exe`);
    try {
      const res = await get(`${base}/${meta.file}`, { redirect: 'follow' });
      if (!res.ok) throw new Error(`the download answered ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (sumOf(buf) !== meta.sha512) throw new Error('the download didn’t match the release’s checksum');
      fs.writeFileSync(file, buf);
    } catch (e) {
      log(`update ${meta.version}: ${e.message}`);
      return null;
    }
    // (Older downloads go.)
    for (const f of fs.readdirSync(dir)) if (/^Kea-Setup-.*\.exe$/.test(f) && path.join(dir, f) !== file) fs.rmSync(path.join(dir, f), { force: true });
    ready = { version: meta.version, file, sha512: meta.sha512 };
    log(`update ${meta.version} downloaded`);
    return ready;
  }
  /** The downloaded installer no longer matches (or is gone): it is deleted, and the next check downloads again. */
  function drop() {
    if (ready) fs.rmSync(ready.file, { force: true });
    ready = null;
  }
  return { check, drop, ready: () => ready };
}

/** Is Claude leaving Kea alone? No tool call running, none in the last `idleMs`, no window open for the person. */
function quiet({ active = 0, lastCall = 0, person = false } = {}, now = Date.now(), idleMs = IDLE_MS) {
  return !active && !person && now - lastCall >= idleMs;
}

/** Does the installer on disk still match the release's checksum? */
function intact(ready) {
  try {
    return sumOf(fs.readFileSync(ready.file)) === ready.sha512;
  } catch {
    return false;
  }
}

/**
 * How the installer is run: quietly, by a command window that outlives the service (the installer closes the
 * service's program), and that starts the service again when the installer has ended, whether or not it worked.
 */
function installCommand(file, exe) {
  return { command: 'cmd.exe', args: ['/d', '/s', '/c', `""${file}" /S & start "" "${exe}" --hidden"`], options: { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true } };
}

/**
 * The whole of updating, with nobody asked.
 * opts: { updater, activity() → { active, lastCall, person }, install(ready) → runs the installer and ends the service,
 *         triedFile?, idleMs?, now?, log? }
 * → { tick() → 'none' | 'waiting' | 'installing', watch() → stop() }
 */
function makeAutoUpdate(opts) {
  const log = opts.log || (() => {});
  const now = opts.now || (() => Date.now());
  const tried = () => {
    try {
      return JSON.parse(fs.readFileSync(opts.triedFile, 'utf8'));
    } catch {
      return {};
    }
  };
  async function tick() {
    const ready = await opts.updater.check();
    if (!ready) return 'none';
    const t = tried();
    if (t.version === ready.version && t.tries >= TRIES) return 'none';
    if (!quiet(opts.activity(), now(), opts.idleMs)) return 'waiting';
    if (!intact(ready)) {
      log(`update ${ready.version}: the downloaded installer no longer matches the release’s checksum; not run`);
      opts.updater.drop();
      return 'none';
    }
    if (opts.triedFile) {
      try {
        fs.writeFileSync(opts.triedFile, JSON.stringify({ version: ready.version, tries: t.version === ready.version ? (t.tries || 0) + 1 : 1 }));
      } catch {}
    }
    log(`installing update ${ready.version}`);
    await opts.install(ready);
    return 'installing';
  }
  /** Look now and then: soon after starting, every three hours, and each minute while an update waits for quiet. */
  function watch({ firstMs = FIRST_CHECK_MS, everyMs = CHECK_EVERY_MS, retryMs = RETRY_MS, timer = setTimeout } = {}) {
    let stopped = false;
    const go = async () => {
      if (stopped) return;
      let r = 'none';
      try {
        r = await tick();
      } catch (e) {
        log(`update: ${e.message}`);
      }
      if (r === 'installing') return;
      const t = timer(go, r === 'waiting' ? retryMs : everyMs);
      if (t && t.unref) t.unref();
    };
    const t = timer(go, firstMs);
    if (t && t.unref) t.unref();
    return () => (stopped = true);
  }
  return { tick, watch };
}

module.exports = { makeUpdater, makeAutoUpdate, quiet, intact, installCommand, newer, FEED, RELEASES, CHECK_EVERY_MS, IDLE_MS };
