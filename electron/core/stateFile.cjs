// State files that must survive a crash or a full disk mid-write.
// Written to <file>.tmp and renamed over the file (a rename is all-or-nothing), with the last good copy kept as
// <file>.bak. A file cut short (Kea killed mid-write, a power cut) is read from the .bak instead, and one that can't be
// read at all is set aside (<file>.unreadable-<time>) before anything new is saved over it, never silently replaced.
const fs = require('fs');
const path = require('path');

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function renameRetry(a, b) {
  for (let i = 0; ; i++) {
    try {
      return fs.renameSync(a, b);
    } catch (err) {
      // (Windows: a virus scanner or the drive app can hold the file for a moment.)
      if (i >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) throw err;
      sleep(50 * (i + 1));
    }
  }
}
const parse = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

/**
 * Read a JSON state file. Returns { value, from }: from is 'file', 'bak' (the file was damaged or missing and its
 * backup was read), 'none' (neither exists yet; value is the fallback) or 'unreadable' (both damaged; value is the
 * fallback, and writeJsonSafe sets the damaged file aside before saving over it).
 */
function readJsonSafe(file, fallback) {
  try {
    return { value: parse(file), from: 'file' };
  } catch (err) {
    const missing = err.code === 'ENOENT';
    try {
      const value = parse(file + '.bak');
      console.error(`Kea: ${path.basename(file)} ${missing ? 'was missing' : 'could not be read'}; using its backup`);
      return { value, from: 'bak' };
    } catch {}
    if (missing) return { value: fallback, from: 'none' };
    console.error(`Kea: ${path.basename(file)} and its backup could not be read`, err.message);
    return { value: fallback, from: 'unreadable' };
  }
}

/** Write a JSON state file all-or-nothing, keeping the last good copy as .bak. */
function writeJsonSafe(file, value, space = 2) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const body = JSON.stringify(value, null, space);
  if (body === undefined) throw new Error(`Refusing to write nothing to ${path.basename(file)}`);
  if (fs.existsSync(file)) {
    let good = false;
    try {
      parse(file);
      good = true;
    } catch {}
    if (good) fs.copyFileSync(file, file + '.bak');
    else {
      // A damaged file is kept for a person to look at, and the good backup stays the backup.
      const aside = `${file}.unreadable-${new Date().toISOString().replace(/[:.]/g, '-')}`;
      try {
        fs.copyFileSync(file, aside);
        console.error(`Kea: set aside a damaged ${path.basename(file)} as ${path.basename(aside)}`);
      } catch {}
    }
  }
  const tmp = file + '.tmp';
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeFileSync(fd, body);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  renameRetry(tmp, file);
}

module.exports = { readJsonSafe, writeJsonSafe };
