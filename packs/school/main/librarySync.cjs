// What Kea wrote for a class (data/library), on every computer of the student (Kea 0.179, the 2026-12-15 audit, H1).
//
// The concept maps, the practice questions, the saved lessons and the text they are written from used to stay on the
// computer that wrote them: a second PC had none, wrote its own (paid for twice, different ideas under different
// ids), and the student's progress, which is kept by those ids, matched nothing there.
// Now one computer writes: the one that checks the class site (devices.cjs, the primary). It puts its copy in the
// shared folder of the student's Kea cloud; the others copy it in and write nothing of their own. Only files that
// changed are copied (same size and time: left alone), so the cloud moves only what changed.
//
//   <shared>/data/library/<CODE>/concept-maps/*.json    mirrored (what the primary lacks is removed)
//   <shared>/data/library/<CODE>/questions/*.json       mirrored
//   <shared>/data/library/<CODE>/lessons/*.json         added to, never removed; a newer copy here is kept (a lesson
//                                                       is taught live on each computer, and its place in the
//                                                       lesson travels with the study progress)
//   <shared>/data/library/<CODE>/materials.json, test_questions.json, test_notes.json
//   <shared>/<the text of each file in materials.json>  so a lesson taught on another computer quotes the same slides
// `ws`: the class site's workspace on this computer; `shared`: <drive>/Kea/<profile>/Devices/shared/scholar.
const fs = require('fs');
const path = require('path');
const { validCode } = require('../../../electron/core/packs/api.cjs').safePaths;

const MIRRORED = ['concept-maps', 'questions'];
const ADDED = ['lessons'];
const FILES = ['materials.json', 'test_questions.json', 'test_notes.json'];
// (A class file's text: only these kinds, and none past this size. The list comes from the drive, so it is checked.)
const TEXT = /\.(txt|html?|md)$/i;
const TEXT_MAX = 4 * 1024 * 1024;
const TEXTS_MAX = 2000;

const root = (base) => path.join(base, 'data', 'library');
const classesIn = (base) => {
  try {
    return fs.readdirSync(root(base), { withFileTypes: true }).filter((d) => d.isDirectory() && validCode(d.name)).map((d) => d.name);
  } catch {
    return [];
  }
};
/** Copy a to b unless b already is that file (same size, same time). Returns whether it was copied. */
function copyIfChanged(a, b) {
  const sa = fs.statSync(a);
  try {
    const sb = fs.statSync(b);
    if (sb.size === sa.size && Math.abs(sb.mtimeMs - sa.mtimeMs) < 2000) return false;
  } catch {}
  fs.mkdirSync(path.dirname(b), { recursive: true });
  fs.copyFileSync(a, `${b}.tmp`);
  fs.utimesSync(`${b}.tmp`, sa.atime, sa.mtime);
  fs.renameSync(`${b}.tmp`, b);
  return true;
}
const jsonFiles = (dir) => {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith('.json')).map((e) => e.name);
  } catch {
    return [];
  }
};
/** Make dst's .json files those of src. A src folder that isn't there (the drive not caught up) deletes nothing. */
function mirror(src, dst) {
  if (!fs.existsSync(src)) return 0;
  let n = 0;
  const have = new Set(jsonFiles(src));
  for (const f of have) if (copyIfChanged(path.join(src, f), path.join(dst, f))) n++;
  for (const f of jsonFiles(dst))
    if (!have.has(f)) {
      fs.rmSync(path.join(dst, f), { force: true });
      n++;
    }
  return n;
}
/** Copy in the .json files of src that dst lacks or has an older copy of. Nothing is removed. */
function add(src, dst) {
  let n = 0;
  for (const f of jsonFiles(src)) {
    const a = path.join(src, f);
    const b = path.join(dst, f);
    let newer = true;
    try {
      newer = fs.statSync(a).mtimeMs > fs.statSync(b).mtimeMs + 2000;
    } catch {}
    if (newer && copyIfChanged(a, b)) n++;
  }
  return n;
}
/** The text files a class's materials list names, as safe paths inside the workspace: ['classes/BIO/…/ch7.pptx.txt']. */
function textsOf(file) {
  let list = [];
  try {
    list = JSON.parse(fs.readFileSync(file, 'utf8')).files;
  } catch {}
  const out = new Set();
  for (const f of Array.isArray(list) ? list : []) {
    const rel = typeof f?.text === 'string' ? f.text.replace(/\\/g, '/') : '';
    if (!rel || rel.length > 400 || path.isAbsolute(rel) || /^[a-z]:/i.test(rel) || rel.split('/').some((p) => !p || p === '.' || p === '..') || !TEXT.test(rel)) continue;
    out.add(rel);
    if (out.size >= TEXTS_MAX) break;
  }
  return [...out];
}
const inside = (base, rel) => {
  const full = path.resolve(base, rel);
  return full.startsWith(path.resolve(base) + path.sep) ? full : null;
};
function copyTexts(listFile, from, to) {
  let n = 0;
  for (const rel of textsOf(listFile)) {
    const a = inside(from, rel);
    const b = inside(to, rel);
    try {
      if (!a || !b || fs.statSync(a).size > TEXT_MAX) continue;
      if (copyIfChanged(a, b)) n++;
    } catch {}
  }
  return n;
}

/** Both ways are the same walk: every class of `from`, into `to`. Returns how many files changed. */
function move(from, to) {
  let n = 0;
  for (const code of classesIn(from)) {
    const a = path.join(root(from), code);
    const b = path.join(root(to), code);
    try {
      for (const d of MIRRORED) n += mirror(path.join(a, d), path.join(b, d));
      for (const d of ADDED) n += add(path.join(a, d), path.join(b, d));
      for (const f of FILES) if (fs.existsSync(path.join(a, f)) && copyIfChanged(path.join(a, f), path.join(b, f))) n++;
      n += copyTexts(path.join(a, 'materials.json'), from, to);
    } catch (err) {
      console.error('Library sync', code, err?.message || err);
    }
  }
  return n;
}
/** On the computer that writes: its library, into the shared folder. */
const share = (ws, shared) => move(ws, shared);
/** On every other computer: the shared library, into this one's. */
const take = (shared, ws) => move(shared, ws);

module.exports = { MIRRORED, ADDED, FILES, share, take, _test: { mirror, add, textsOf, copyIfChanged } };
