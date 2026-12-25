// Kea's copy of a profile's Scholar data in the student's cloud drive (OneDrive by default, or Google Drive, or any
// folder), for Kea on their phone. Kept small and tidy on purpose: one folder per profile holding one data file and
// the question pictures, rewritten only when something changed, and anything that no longer belongs is deleted.
//
//   <drive>/Kea/<profile>/kea-data.json      classes, calendar, grades, inbox, what's handed in, study sets and progress
//   <drive>/Kea/<profile>/kea-library.zip    the question pictures (study/images/...)
//   <drive>/Kea/<profile>/phone.json         what the phone did (checkmarks, read, study progress, requests)
//
// The phone holds these three files by themselves (Android's Google Drive and OneDrive apps can't share a folder), so
// each is rewritten in place, never replaced: a replaced file is a new file to the drive, and the phone would lose it.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const profiles = require('./profiles.cjs');
const settings = require('../../../electron/core/packs/api.cjs').settings;
const { drive, serverDrive } = require('../../../electron/core/packs/api.cjs').drives;

/**
 * The folder Kea syncs into, or null when syncing is off or the drive isn't there. One folder for every class site:
 * the first site's (named as it always was, so the phone and other computers keep finding it), holding all of them.
 */
function target() {
  const root = drive()?.path;
  if (!root || !fs.existsSync(root)) return null;
  const name = profiles.nameOf(profiles.home()).replace(/[<>:"/\\|?*]+/g, '').trim() || 'School';
  return path.join(root, 'Kea', name);
}

/** The first class site's folder (the synced copy's own records live there). */
const H = () => profiles.paths(profiles.home());

const sha = (s) => crypto.createHash('sha1').update(s).digest('hex');
const readSig = () => {
  try {
    return fs.readFileSync(path.join(H().dir, 'library.sig'), 'utf8');
  } catch {
    return '';
  }
};

// ---------- The library: one zip the phone unpacks (stored, not compressed: the pictures are compressed already) ----------
const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Every file the library holds: [{ name (in the zip), file (on disk), size, mtime }], in a fixed order. */
function libraryFiles() {
  const P = H();
  const out = [];
  // (No textbook PDFs since Kea has no generated textbook, owner 2026-12-11: only the question pictures.)
  const seen = new Set();
  const walk = (dir, prefix, keep) => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full, `${prefix}${e.name}/`, keep);
      else if (keep(e.name) && !seen.has(`${prefix}${e.name}`)) {
        seen.add(`${prefix}${e.name}`);
        const st = fs.statSync(full);
        out.push({ name: `${prefix}${e.name}`, file: full, size: st.size, mtime: Math.round(st.mtimeMs) });
      }
    }
  };
  walk(path.join(P.dir, 'study', 'images'), 'study/images/', (n) => /\.(jpe?g|png|webp|gif|svg)$/i.test(n));
  return out;
}

/** Write a zip of `files` (stored) to `dest`, in place. */
function writeZip(files, dest) {
  const parts = [];
  const central = [];
  let offset = 0;
  const dos = (ms) => {
    const d = new Date(ms);
    return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() };
  };
  for (const f of files) {
    const data = fs.readFileSync(f.file);
    const name = Buffer.from(f.name, 'utf8');
    const crc = crc32(data);
    const { time, date } = dos(f.mtime);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(0, 8); // stored
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    parts.push(local, name, data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x0800, 8);
    c.writeUInt16LE(0, 10);
    c.writeUInt16LE(time, 12);
    c.writeUInt16LE(date, 14);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(data.length, 20);
    c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, name);
    offset += 30 + name.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  const zip = Buffer.concat([...parts, cd, end]);
  writeInPlace(dest, zip);
  return zip;
}

/**
 * Rewrite a file's contents without replacing the file (so the drive keeps it as the same file the phone holds). Every
 * byte is written (fs.writeSync may write less than asked), over the old contents first and only then cut to length,
 * so the file is never briefly empty. A copy cut short anyway (Kea killed mid-write) fails the phone's length and
 * sha256 check (see sync: `integrity` in kea-data.json, `library` for the zip).
 */
function writeInPlace(file, body) {
  const buf = typeof body === 'string' ? Buffer.from(body, 'utf8') : body;
  const fd = fs.openSync(file, fs.existsSync(file) ? 'r+' : 'w');
  try {
    let off = 0;
    while (off < buf.length) {
      const n = fs.writeSync(fd, buf, off, buf.length - off, off);
      if (n <= 0) throw new Error(`Could not write ${path.basename(file)} (${off} of ${buf.length} bytes)`);
      off += n;
    }
    fs.ftruncateSync(fd, buf.length);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/**
 * kea-data.json's text with its own check on the end: `"integrity":{"length":N,"sha256":"..."}` is the last key, and
 * covers the UTF-8 bytes of everything before `,"integrity":` plus the closing `}` (that is, JSON.stringify of the
 * data without it). The phone checks it before using the file.
 */
function withIntegrity(body) {
  const bytes = Buffer.from(body, 'utf8');
  return `${body.slice(0, -1)},"integrity":{"length":${bytes.length},"sha256":"${sha256(bytes)}"}}`;
}
/** The data part of a kea-data.json text (without the integrity key), or null when it fails its own check. */
function verified(text) {
  const i = text.lastIndexOf(',"integrity":');
  if (i < 0) return null;
  const core = text.slice(0, i) + '}';
  try {
    const { length, sha256: want } = JSON.parse(text.slice(i + 13, -1));
    const bytes = Buffer.from(core, 'utf8');
    return bytes.length === length && sha256(bytes) === want ? core : null;
  } catch {
    return null;
  }
}

/** What Kea last wrote as the library zip: { sig, size, sha256 } (profile folder, never shared). */
const libMetaFile = () => path.join(H().dir, 'library.json');
function readLibMeta() {
  try {
    return JSON.parse(fs.readFileSync(libMetaFile(), 'utf8'));
  } catch {
    return null;
  }
}

let timer = null;
// (School turned off: nothing more is scheduled until it is on again.)
let stopped = false;
const stop = (on = true) => ((stopped = on), on && clearTimeout(timer));
let running = false;
// A sync asked for while one was running: run again after it, so a change made meanwhile isn't left out.
let again = null;
/** Sync soon (several changes in a row become one sync). */
function schedule(build, delay = 20000) {
  clearTimeout(timer);
  if (stopped) return;
  timer = setTimeout(() => sync(build).catch((err) => console.error('Cloud sync', err)), delay);
}

/** Write the data file and the library zip (each only if it changed). `build()` returns the snapshot object. */
async function sync(build) {
  const dir = target();
  if (!dir) return null;
  if (running) {
    again = build;
    return null;
  }
  running = true;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const snap = await build();
    if (serverDrive(drive()?.id)) return syncHub(dir, snap);
    // The library first, only when a picture changed (its list of names, sizes and times), so the data
    // file can name the zip it goes with: { size, sha256 }, checked by the phone before unpacking.
    const lib = libraryFiles();
    const sig = sha(JSON.stringify(lib.map((f) => [f.name, f.size, f.mtime])));
    const libFile = path.join(dir, 'kea-library.zip');
    let meta = readLibMeta();
    let onDrive = -1;
    try {
      onDrive = fs.statSync(libFile).size;
    } catch {}
    if (lib.length && (!meta || meta.sig !== sig || sig !== readSig() || onDrive !== meta.size)) {
      const zip = writeZip(lib, libFile);
      meta = { sig, size: zip.length, sha256: sha256(zip) };
      fs.writeFileSync(path.join(H().dir, 'library.sig'), sig);
      fs.writeFileSync(libMetaFile(), JSON.stringify(meta));
    }
    const body = JSON.stringify({ ...snap, library: lib.length && meta ? { size: meta.size, sha256: meta.sha256 } : null });
    const file = path.join(dir, 'kea-data.json');
    let old = '';
    try {
      old = fs.readFileSync(file, 'utf8');
    } catch {}
    // The time stamp alone changing isn't a change worth uploading (nor is a copy that fails its own check left alone).
    const strip = (s) => (s || '').replace(/"synced":"[^"]*"/, '');
    if (strip(verified(old)) !== strip(body)) writeInPlace(file, withIntegrity(body));
    // The phone's own file is made here, empty, so it can be chosen with the other two when the phone is set up.
    const phone = path.join(dir, 'phone.json');
    if (!fs.existsSync(phone)) fs.writeFileSync(phone, '{}');
    // Anything else in Kea's folder (left from an older version, like the Textbooks folder before the library) goes too.
    // (Devices is where computers sharing these classes keep in step: devices.cjs. An older version's PCs folder goes.)
    for (const e of fs.readdirSync(dir)) if (!['kea-data.json', 'kea-library.zip', 'phone.json', 'Devices'].includes(e)) fs.rmSync(path.join(dir, e), { recursive: true, force: true });
    return { dir, hash: sha(body) };
  } finally {
    running = false;
    if (again) {
      const b = again;
      again = null;
      schedule(b, 5000);
    }
  }
}

/**
 * Through Kea cloud: the phone feed (phoneFeed.cjs, small files, only the changed ones rewritten). (A Textbooks/ folder
 * an older Kea put there, of generated textbook chapters, is cleared out below.)
 */
function syncHub(dir, snap) {
  const body = JSON.stringify({ ...snap, library: null });
  // (Since Kea 0.122 the phone reads only the feed below: the whole-snapshot kea-data.json went up again on every
  // change. An older phone still reads kea-data.json, so it gets a small one with no classes: which Kea the computer
  // runs (its "update Kea" hint) and a message saying to update the phone app. It changes only with the version.)
  const stub = JSON.stringify({ kea: 1, keaVersion: snap?.keaVersion || '', synced: '', profile: snap?.profile || '', home: snap?.home || '', platform: snap?.platform, courses: [], items: [], details: [], grades: {}, inbox: [{ id: 'kea-update-phone', kind: 'update', course: '', title: 'Update Kea on this phone', body: 'Your classes now come to the phone in a new way. Update Kea for Android to see them again.', at: '2026-12-01T00:00:00.000Z', url: '', read: false }], inboxDeleted: [], mail: [], doneLog: {}, withdrawn: {}, study: {}, library: null, updatePhone: true });
  const stubFile = path.join(dir, 'kea-data.json');
  let had = '';
  try {
    had = fs.readFileSync(stubFile, 'utf8');
  } catch {}
  if (verified(had) !== stub) {
    fs.writeFileSync(`${stubFile}.tmp`, withIntegrity(stub));
    fs.renameSync(`${stubFile}.tmp`, stubFile);
  }
  // The phone feed (Kea 0.121): the same data as small files, only the changed ones rewritten (phoneFeed.cjs).
  try {
    require('./phoneFeed.cjs').write(dir, snap, { device: settings.get('scholar.deviceName', '') || os.hostname() });
  } catch (err) {
    console.error('Phone feed', err);
  }
  // (Shared/ is course material the Kea Hub put there from the Kea account's worker: sharedMaterial.cjs takes it in.)
  for (const e of fs.readdirSync(dir)) if (!['kea-data.json', 'Devices', 'phone.json', 'Shared', 'feed'].includes(e)) fs.rmSync(path.join(dir, e), { recursive: true, force: true });
  return { dir, hash: sha(body) };
}

module.exports = { target, sync, schedule, stop, libraryFiles, writeZip, verified, _test: { writeInPlace, withIntegrity } };
