// Study notebooks between devices, through the same Devices folder as the rest of study data (devices.cjs). Nothing
// here needs Electron: every function takes the folders and the device names.
//
// - The primary publishes its notebooks in Devices/shared/study/Notebooks (publish). It is the one copy everyone
//   agrees on.
// - Every other computer brings those in (pull) and sends its own changed or new notebooks back in its device card
//   (outgoing: { name: { text, base } }), which the primary takes in (takeIn).
// - `base` is the text (as a sha1) both sides last agreed on, kept per notebook on each follower. With it each side
//   can tell "only the other side changed it" (take theirs) from "only I changed it" (keep mine, it goes out) from
//   "both changed it" (a clash).
// - A clash keeps both: the other side's text is saved beside this one as "<name> (from <device>).md". No text is
//   ever overwritten unless it is the agreed text the other side started from.
// - Deletions and renames don't travel: a notebook deleted here and unchanged elsewhere stays deleted here; if it
//   changes elsewhere, it comes back (with that text).
// - The phone only reads them (forPhone, in the phone copy).
//
// Drawings (Kea 0.175, notes.cjs: a note drawn with the pen) are files in Notebooks/Drawings, a PNG and its strokes
// (JSON), each named after its own contents: a drawing never changes once saved, so they only ever need copying where
// they are missing. The primary shares its own (publish), the others bring those in (pull) and send the drawings their
// outgoing notebooks mention in their card (outgoingDrawings), which the primary takes in (takeDrawings).
//
// Names are checked with notebooks.cjs's rules on the side that receives them, every path stays directly inside the
// Notebooks folder, and nothing over notebooks.cjs's 5 MB is sent or taken in.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const notebooks = require('./notebooks.cjs');

const MAX_TEXT = notebooks.MAX_TEXT;
// (At most this many notebooks are taken in from one card, so a bad card can't fill the disk.)
const MAX_COUNT = 1000;
// The phone keeps its copy in the web view's storage, which is small: notebooks past this many bytes stay off it.
const PHONE_BUDGET = 2 * 1024 * 1024;

const sha = (text) => crypto.createHash('sha1').update(String(text), 'utf8').digest('hex');

/** The name when it's one notebooks.cjs would make itself (already trimmed), else null. */
function validName(name) {
  try {
    return typeof name === 'string' && notebooks.cleanName(name) === name ? name : null;
  } catch {
    return null;
  }
}

/** A notebook's text, or null when it isn't there, can't be read or is over the size limit. */
function readText(dir, name) {
  try {
    const file = notebooks.fileOf(dir, name);
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > MAX_TEXT) return null;
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/** Whether a file for that notebook is there at all (even one too big to travel). */
function exists(dir, name) {
  try {
    fs.statSync(notebooks.fileOf(dir, name));
    return true;
  } catch {
    return false;
  }
}

/** Every notebook in the folder that may travel: { name: text }. */
function readAll(dir) {
  const out = {};
  for (const e of notebooks.list(dir)) {
    if (e.size > MAX_TEXT) continue;
    const t = readText(dir, e.name);
    if (t != null) out[e.name] = t;
  }
  return out;
}

// ---------- Drawings ----------
const DRAWINGS = 'Drawings';
const DRAWING_NAME = /^[a-z0-9-]{1,120}\.(png|json)$/;
const MAX_DRAWING = 2 * 1024 * 1024;
// (At most this much of drawings in one card.)
const CARD_DRAWINGS = 4 * 1024 * 1024;
/** The drawings in a notebooks folder that may travel: [file names]. */
function drawingNames(dir) {
  try {
    return fs.readdirSync(path.join(dir, DRAWINGS), { withFileTypes: true }).filter((e) => e.isFile() && DRAWING_NAME.test(e.name)).map((e) => e.name);
  } catch {
    return [];
  }
}
const hasDrawing = (dir, name) => {
  try {
    return fs.statSync(path.join(dir, DRAWINGS, name)).isFile();
  } catch {
    return false;
  }
};
/** Copy the drawings `toDir` doesn't have yet from `fromDir` (both notebooks folders). Returns whether any were copied. */
function copyDrawings(fromDir, toDir) {
  let changed = false;
  for (const name of drawingNames(fromDir)) {
    if (hasDrawing(toDir, name)) continue;
    try {
      const from = path.join(fromDir, DRAWINGS, name);
      if (fs.statSync(from).size > MAX_DRAWING) continue;
      // (Another device's file: a PNG must be one, and strokes are written back in Kea's own shape.)
      const buf = checkedDrawing(name, fs.readFileSync(from));
      if (!buf) continue;
      fs.mkdirSync(path.join(toDir, DRAWINGS), { recursive: true });
      fs.writeFileSync(path.join(toDir, DRAWINGS, name), buf);
      changed = true;
    } catch {}
  }
  return changed;
}
/** Another computer: the drawings its outgoing notebooks (outgoing()) mention, for its device card: { file: base64 }. */
function outgoingDrawings(localDir, out) {
  const files = {};
  let left = CARD_DRAWINGS;
  for (const v of Object.values(out || {}))
    for (const m of String(v?.text || '').matchAll(/Drawings\/([a-z0-9-]{1,120})\.png/g))
      for (const name of [`${m[1]}.png`, `${m[1]}.json`]) {
        if (name in files) continue;
        try {
          const buf = fs.readFileSync(path.join(localDir, DRAWINGS, name));
          if (buf.length > MAX_DRAWING || buf.length > left) continue;
          left -= buf.length;
          files[name] = buf.toString('base64');
        } catch {}
      }
  return files;
}
/** The primary: another computer's drawings (from its card) that aren't here yet. Returns whether any were saved. */
function takeDrawings(localDir, incoming) {
  let changed = false;
  // (Kea 0.179, the 2026-12-15 audit: one card gives at most what a card may carry, CARD_DRAWINGS and TAKE_COUNT
  // files, not 400 files of 2 MB; and a strokes file is read and written back in the one shape the notebook draws.)
  let left = CARD_DRAWINGS;
  for (const [name, b64] of Object.entries(incoming && typeof incoming === 'object' ? incoming : {}).slice(0, TAKE_COUNT)) {
    if (!DRAWING_NAME.test(name) || typeof b64 !== 'string' || b64.length > MAX_DRAWING * 1.4 || hasDrawing(localDir, name)) continue;
    const raw = Buffer.from(b64, 'base64');
    if (!raw.length || raw.length > MAX_DRAWING || raw.length > left) continue;
    const buf = checkedDrawing(name, raw);
    if (!buf) continue;
    try {
      fs.mkdirSync(path.join(localDir, DRAWINGS), { recursive: true });
      fs.writeFileSync(path.join(localDir, DRAWINGS, name), buf);
      left -= buf.length;
      changed = true;
    } catch {}
  }
  return changed;
}
const TAKE_COUNT = 60;
/** A drawing file from another device as it may be saved here: a real PNG as it is, strokes cleaned; else null. */
function checkedDrawing(name, buf) {
  if (/\.png$/.test(name)) return buf.length >= 8 && buf.readUInt32BE(0) === 0x89504e47 && buf.readUInt32BE(4) === 0x0d0a1a0a ? buf : null;
  const clean = cleanDrawing(buf.toString('utf8'));
  return clean ? Buffer.from(clean, 'utf8') : null;
}
const MAX_STROKES = 5000;
const MAX_POINTS = 200_000;
/**
 * A drawing's strokes file from another device, as the text Kea saves itself (notes.cjs saveDrawing):
 * { size: [w, h] | null, strokes: [{ tool: 'pen' | 'eraser', width, points: [[x, y]] }] }. Anything else in it is
 * left out; null when it isn't a strokes file at all.
 */
function cleanDrawing(text) {
  let d;
  try {
    d = JSON.parse(text);
  } catch {
    return null;
  }
  if (!d || typeof d !== 'object') return null;
  const list = Array.isArray(d) ? d : d.strokes;
  if (!Array.isArray(list)) return null;
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.max(-100000, Math.min(100000, v)) * 10) / 10 : null);
  const strokes = [];
  let room = MAX_POINTS;
  for (const s of list.slice(0, MAX_STROKES)) {
    if (!s || typeof s !== 'object' || !Array.isArray(s.points)) continue;
    const points = [];
    for (const p of s.points) {
      if (room <= 0) break;
      const x = Array.isArray(p) ? num(p[0]) : null;
      const y = Array.isArray(p) ? num(p[1]) : null;
      if (x === null || y === null) continue;
      points.push([x, y]);
      room--;
    }
    if (points.length) strokes.push({ tool: s.tool === 'eraser' ? 'eraser' : 'pen', width: Math.max(1, Math.min(60, Number(s.width) || 3)), points });
  }
  const size = !Array.isArray(d) && Array.isArray(d.size) && d.size.length >= 2 && d.size.slice(0, 2).every((n) => typeof n === 'number' && Number.isFinite(n) && n > 0 && n <= 20000) ? d.size.slice(0, 2) : null;
  return JSON.stringify({ size, strokes });
}

/** "Ana's PC #2" -> "Ana s PC 2": only characters notebook names may have. */
function deviceLabel(name) {
  const s = String(name || '')
    .replace(/[^A-Za-z0-9 _\-()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 30)
    .trim();
  return s || 'another device';
}

/**
 * A free name for the other side's copy: "<name> (from <device>)", then "... 2" and up. The name is shortened to stay
 * within notebooks.cjs's 80 characters. `taken(name)` says whether a notebook has that name already.
 */
function copyName(name, device, taken) {
  const who = deviceLabel(device);
  for (let n = 1; n < 1000; n++) {
    const tail = ` (from ${who}${n > 1 ? ` ${n}` : ''})`;
    let head = name.slice(0, Math.max(1, notebooks.MAX_NAME - tail.length)).trim();
    // (A dot left at the end by shortening isn't allowed in a name.)
    head = head.replace(/[. ]+$/, '') || 'Notebook';
    const cand = validName(`${head}${tail}`);
    if (cand && !taken(cand)) return cand;
  }
  return null;
}

/**
 * Save the other side's text beside this one. Returns the copy's name, true when a notebook here already has exactly
 * that text (nothing to save), or null when no free name was found.
 */
function keepBoth(dir, name, text, device, have) {
  if (Object.values(have).some((t) => t === text)) return true;
  const to = copyName(name, device, (n) => n in have || exists(dir, n));
  if (!to) return null;
  notebooks.write(dir, to, text);
  have[to] = text;
  return to;
}

/**
 * The primary: make Devices/shared/study/Notebooks match its own notebooks (written only when the text changed). That
 * folder is the primary's own, so a notebook it no longer has goes from there; followers never delete theirs because
 * of it. Returns whether anything changed.
 */
function publish(localDir, sharedDir) {
  const mine = readAll(localDir);
  let changed = false;
  for (const [name, text] of Object.entries(mine)) {
    if (readText(sharedDir, name) === text) continue;
    notebooks.write(sharedDir, name, text);
    changed = true;
  }
  let entries = [];
  try {
    entries = fs.readdirSync(sharedDir, { withFileTypes: true });
  } catch {}
  for (const e of entries) {
    if (!e.isFile()) continue;
    const name = /\.md$/i.test(e.name) ? validName(e.name.slice(0, -3)) : null;
    if (name && name in mine) continue;
    fs.rmSync(path.join(sharedDir, e.name), { force: true });
    changed = true;
  }
  if (copyDrawings(localDir, sharedDir)) changed = true;
  return changed;
}

/**
 * Another computer: bring in the primary's notebooks (from `sharedDir`). `base` ({ name: sha1 }, this device's own
 * record) is updated in place. `from` is the primary's name, for a clash copy. Returns { changed, copies }.
 */
function pull(localDir, sharedDir, base, from) {
  const theirs = readAll(sharedDir);
  const have = readAll(localDir);
  const copies = [];
  let changed = copyDrawings(sharedDir, localDir);
  const clashes = [];
  for (const [name, text] of Object.entries(theirs)) {
    const sh = sha(text);
    const local = name in have ? have[name] : null;
    // (A file here that can't travel, too big or named with other capitals: never written over.)
    if (local == null && exists(localDir, name)) continue;
    if (local == null) {
      // Deleted (or renamed) here and unchanged there: it stays gone here. New, or changed there since: it comes in.
      if (base[name] === sh) continue;
      notebooks.write(localDir, name, text);
      have[name] = text;
      base[name] = sh;
      changed = true;
    } else if (local === text) base[name] = sh;
    else if (base[name] === sh) continue; // (Only changed here: it goes out with this device's card.)
    else if (base[name] === sha(local)) {
      // Only changed there.
      notebooks.write(localDir, name, text);
      have[name] = text;
      base[name] = sh;
      changed = true;
    } else clashes.push([name, text, sh]);
  }
  // Both sides changed it. (After the rest, so a copy the primary already made of this device's text is here first.)
  for (const [name, text, sh] of clashes) {
    const local = have[name];
    if (Object.entries(have).some(([n, t]) => n !== name && t === local)) {
      // This device's text is already here under another name (the primary kept it as a copy, and that copy has just
      // come in): take the primary's version of this one too.
      notebooks.write(localDir, name, text);
      have[name] = text;
    } else {
      const to = keepBoth(localDir, name, text, from, have);
      // (No free name for a copy: left as a clash, so this device's text isn't sent over the primary's.)
      if (!to) continue;
      if (typeof to === 'string') copies.push({ name, copy: to });
    }
    // (Either way, the primary's text is now the one this device started from: this device's own goes out next.)
    base[name] = sh;
    changed = true;
  }
  return { changed, copies };
}

/** Another computer: its notebooks that changed (or are new) since they were last agreed, for its device card. */
function outgoing(localDir, base) {
  const out = {};
  for (const [name, text] of Object.entries(readAll(localDir))) {
    if (base[name] === sha(text)) continue;
    out[name] = { text, base: base[name] || null };
  }
  return out;
}

/**
 * The primary: another computer's notebooks (`incoming`, from its card) taken in here. `from` is that computer's name,
 * for a clash copy. `seen` ({ name: version }, kept per device by the caller, updated in place) is what was already taken
 * in from that computer, so the same card read again later (its heartbeat) doesn't count as a new change: a notebook
 * changed here since would otherwise get a needless copy of the old text. Returns { changed, copies }.
 */
function takeIn(localDir, incoming, from, seen = {}) {
  const copies = [];
  let changed = false;
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) return { changed, copies };
  const have = readAll(localDir);
  let n = 0;
  for (const [raw, v] of Object.entries(incoming)) {
    if (++n > MAX_COUNT) break;
    const name = validName(raw);
    if (!name || !v || typeof v.text !== 'string' || Buffer.byteLength(v.text, 'utf8') > MAX_TEXT) continue;
    const text = v.text;
    const base = typeof v.base === 'string' ? v.base : null;
    const version = `${sha(text)}:${base || ''}`;
    if (seen[name] === version) continue;
    const local = name in have ? have[name] : null;
    // (A file here that can't travel, too big or named with other capitals: never written over.)
    if (local == null && exists(localDir, name)) continue;
    if (local !== text) {
      if (local == null || sha(local) === base) {
        // New here, or changed only there (from the text this device has now).
        notebooks.write(localDir, name, text);
        have[name] = text;
        changed = true;
      } else {
        // Both changed it: this device's text stays, theirs goes beside it.
        const to = keepBoth(localDir, name, text, from, have);
        if (!to) continue; // (No free name: looked at again with the next card.)
        if (typeof to === 'string') {
          copies.push({ name, copy: to });
          changed = true;
        }
      }
    }
    seen[name] = version;
  }
  return { changed, copies };
}

/**
 * The notebooks for the phone copy, newest first: [{ name, modified, text }]. Past the phone's budget a notebook is
 * listed with `text: null, tooBig: true`, so the phone can say where to read it.
 */
function forPhone(dir) {
  let left = PHONE_BUDGET;
  const out = [];
  for (const e of notebooks.list(dir)) {
    const text = e.size <= left ? readText(dir, e.name) : null;
    if (text != null) {
      left -= Buffer.byteLength(text, 'utf8');
      out.push({ name: e.name, modified: e.modified, text });
    } else out.push({ name: e.name, modified: e.modified, text: null, tooBig: true });
  }
  return out;
}

module.exports = { sha, validName, deviceLabel, copyName, publish, pull, outgoing, takeIn, forPhone, outgoingDrawings, takeDrawings, copyDrawings, cleanDrawing, PHONE_BUDGET };
