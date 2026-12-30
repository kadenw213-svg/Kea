// The service updates itself from Kea's GitHub releases.
// - It reads kea-update.json from the newest release: { version, file, sha512 }. Not latest.yml: the Kea desktop app
//   from before looks for that name in this same repository, and must never find an update here.
// - A newer installer is downloaded to Kea's folder, checked against the checksum, and run quietly when Kea's
//   browser window has not been used for a while. The installer starts the service again.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const RELEASES = 'https://github.com/kadenw213-svg/kea/releases/latest/download';
const FEED = 'kea-update.json';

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
  let ready = null; // { version, file }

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
      if (crypto.createHash('sha512').update(buf).digest('base64') !== meta.sha512) throw new Error('the download didn’t match the release’s checksum');
      fs.writeFileSync(file, buf);
    } catch (e) {
      log(`update ${meta.version}: ${e.message}`);
      return null;
    }
    // (Older downloads go.)
    for (const f of fs.readdirSync(dir)) if (/^Kea-Setup-.*\.exe$/.test(f) && path.join(dir, f) !== file) fs.rmSync(path.join(dir, f), { force: true });
    ready = { version: meta.version, file };
    log(`update ${meta.version} downloaded`);
    return ready;
  }
  return { check, ready: () => ready };
}

module.exports = { makeUpdater, newer, FEED, RELEASES };
