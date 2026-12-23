// Notes on one idea, kept in the class notebook (Kea 0.175). Since 0.178 a lesson has no note step, and since 0.179
// there is no "Check my note" (the owner, 2026-12-15: the notebook is a plain place to write; nothing of it goes to an
// AI). What is here reads and files notes in the class's notebook (the one named after the class code,
// notebooks.cjs), under a section named after the idea's chapter and name, in the same "## heading" shape a made
// class's "explain it back" uses (madeStudy.cjs), so it syncs to the other computers the way notebooks do
// (notebookSync.cjs):
//
//   ## Chapter 3: Ohm's law
//
//   **My note** (2026-12-15, with a peek)
//
//   Voltage is current times resistance…
//
//   *My drawing: Drawings/che1011-ohm-s-law-1a2b3c4d.png*
//
// One note per idea: saving again replaces it. The notebook is the one copy: a note the student edits there is the
// note. A drawing is a PNG plus its strokes (JSON) in Notebooks/Drawings, named after its own contents, so a drawing
// never changes once saved and two computers can never clash over one. (A "**Kea’s check**" block an older Kea wrote
// under a note stays in the notebook as plain text; nothing reads it.)
//
// "Review your notes" (no AI): cover and recall. The idea's name shows, the student recalls, the note is shown, then
// "Got it" or "Not quite". Each is saved with the study answers (attempts.json, tag 'v+' or 'v-', right left null so
// no score counts it) and read by conceptStates.cjs as studied (Learning); writing a note is saved as tag 'w'.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { validCode } = require('../../../electron/core/packs/api.cjs').safePaths;

const DRAWINGS = 'Drawings';
const MAX_NOTE = 8000;
const MAX_PNG = 1.5 * 1024 * 1024;
const MAX_STROKES = 1024 * 1024;
/** One run of Kea: a note written and reviewed in the same run is the same session. */
const SESSION = `n${Date.now().toString(36)}`;

const deps = {
  workspace: () => require('./profiles.cjs').paths().workspace,
  maps: () => require('./conceptMaps.cjs'),
  notebooks: () => require('./notebooks.cjs'),
  notebookDir: () => {
    const d = require('./devices.cjs').notebookDir();
    return d || String(require('../../../electron/core/packs/api.cjs').settings.get('study.notebook.folder', '') || '').trim();
  },
  saveAttempt: (id, a) => require('./study.cjs').saveAttempt(id, a),
  now: () => new Date(),
  session: () => SESSION,
};

const one = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const slug = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'note';
const dayOf = (d) => d.toISOString().slice(0, 10);
const notebookName = (code) => String(code || '').replace(/[^A-Za-z0-9 _.()-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'My class';
/** The notebook section a concept's note is under: its chapter and name. */
const headingOf = (map, concept) => one(`${map.label || map.chapter}: ${concept.name}`.replace(/[#*_`]/g, ''), 160);
/** The key a note's events are saved under with the study answers. */
const noteKey = (chapter, conceptId) => `note:${chapter}\u0000${conceptId}`;
const bucketOf = (code) => `stream-notes-${slug(code)}`;

// ---------- The notebook's text ----------
const BLOCK = /^\*\*(.+?)\*\*\s*\(([^)]*)\)\s*$/;
const isNote = (title) => title === 'My note';
const isCheck = (title) => /^Kea.s check$/.test(title);
const DRAWING_LINE = /^[*_]?My drawing: Drawings\/([a-z0-9-]{1,120}\.png)[*_]?$/;

/** A section's place in the notebook's lines: { lines, at, end } (at -1 when it isn't there). */
function sectionOf(text, heading) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const at = lines.findIndex((l) => l.trim() === `## ${heading}`);
  let end = at < 0 ? -1 : lines.findIndex((l, i) => i > at && /^#{1,2} /.test(l));
  if (at >= 0 && end < 0) end = lines.length;
  return { lines, at, end };
}
/** A section's body as what comes before its first block, then its blocks: { pre: [lines], blocks: [{ title, about, lines }] }. */
function blocksOf(body) {
  const pre = [];
  const blocks = [];
  for (const l of body) {
    const m = BLOCK.exec(l.trim());
    if (m) blocks.push({ title: m[1], about: m[2], lines: [l] });
    else if (blocks.length) blocks[blocks.length - 1].lines.push(l);
    else pre.push(l);
  }
  return { pre, blocks };
}
const trimLines = (lines) => lines.join('\n').replace(/^\n+|\s+$/g, '');
/** The notebook's text with the section's blocks changed by `change(blocks)` (the section is added at the end when it isn't there). */
function withSection(text, heading, change) {
  const { lines, at, end } = sectionOf(text, heading);
  const src = lines.join('\n');
  const { pre, blocks } = at < 0 ? { pre: [], blocks: [] } : blocksOf(lines.slice(at + 1, end));
  const parts = [trimLines(pre), ...change(blocks).map((b) => trimLines(b.lines))].filter(Boolean);
  const section = `## ${heading}\n\n${parts.join('\n\n')}\n`;
  if (at < 0) return `${src.trim() ? `${src.replace(/\s+$/, '')}\n\n` : ''}${section}`;
  const head = lines.slice(0, at).join('\n').replace(/\s+$/, '');
  const tail = lines.slice(end).join('\n').replace(/^\n+/, '');
  return `${head ? `${head}\n\n` : ''}${section}${tail ? `\n${tail}` : ''}`;
}

/** The words a student's note is saved as: nothing that would read as a heading or as one of Kea's own blocks. */
const cleanNote = (text) =>
  String(text || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.replace(/^\s*#{1,6}\s+/, '').replace(/\s+$/, ''))
    .map((l) => (BLOCK.test(l.trim()) || DRAWING_LINE.test(l.trim()) ? l.replace(/\*\*/g, '') : l))
    .join('\n')
    .trim()
    .slice(0, MAX_NOTE);

const noteBlock = ({ text, drawing, peek, day }) => ({ title: 'My note', lines: [`**My note** (${day}${peek ? ', with a peek' : ''})`, '', ...(text ? [text, ''] : []), ...(drawing ? [`*My drawing: ${DRAWINGS}/${drawing}*`, ''] : [])] });
/**
 * The note under `heading` in the notebook's text, or null:
 * { text, day, peek, drawing: file name | null }.
 */
function readNote(text, heading) {
  const { lines, at, end } = sectionOf(text, heading);
  if (at < 0) return null;
  const { blocks } = blocksOf(lines.slice(at + 1, end));
  const note = blocks.find((b) => isNote(b.title));
  if (!note) return null;
  let drawing = null;
  const body = [];
  for (const l of note.lines.slice(1)) {
    const m = DRAWING_LINE.exec(l.trim());
    if (m) drawing = m[1];
    else body.push(l);
  }
  const [day = '', ...rest] = note.about.split(',').map((x) => x.trim());
  return { text: trimLines(body), day, peek: rest.some((x) => /peek/i.test(x)), drawing };
}

// ---------- Drawings ----------
const drawingsDir = (dir) => path.join(dir, DRAWINGS);
const DRAWING_NAME = /^[a-z0-9-]{1,120}\.(png|json)$/;
/** A drawing's file, checked to be directly inside Notebooks/Drawings. */
function drawingFile(dir, name) {
  if (!DRAWING_NAME.test(String(name))) throw new Error('That drawing’s name isn’t one Kea made.');
  return path.join(drawingsDir(dir), name);
}
/** The PNG's bytes from a data URL (or plain base64), or an error saying what's wrong. */
function pngBytes(png) {
  const b64 = String(png || '').replace(/^data:image\/png;base64,/, '');
  if (!b64 || /[^A-Za-z0-9+/=\s]/.test(b64)) throw new Error('That drawing couldn’t be read.');
  const buf = Buffer.from(b64, 'base64');
  if (buf.length < 8 || buf.readUInt32BE(0) !== 0x89504e47) throw new Error('That drawing couldn’t be read.');
  if (buf.length > MAX_PNG) throw new Error('That drawing is too big to save. Undo a few strokes or clear part of it.');
  return buf;
}
/** A drawing's strokes as they are saved: [{ tool: 'pen' | 'eraser', width, points: [[x, y]] }]. */
function cleanStrokes(strokes) {
  const out = [];
  for (const s of Array.isArray(strokes) ? strokes.slice(0, 5000) : []) {
    const points = (Array.isArray(s?.points) ? s.points : []).filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])).map((p) => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]);
    if (points.length) out.push({ tool: s.tool === 'eraser' ? 'eraser' : 'pen', width: Math.max(1, Math.min(60, Number(s.width) || 3)), points });
  }
  return out;
}
/** Save a drawing (PNG + strokes) in Notebooks/Drawings. Returns the PNG's file name. */
function saveDrawing(dir, notebook, concept, { png, strokes, size }) {
  const buf = pngBytes(png);
  const data = JSON.stringify({ size: Array.isArray(size) ? size.slice(0, 2).map(Number) : null, strokes: cleanStrokes(strokes) });
  if (Buffer.byteLength(data) > MAX_STROKES) throw new Error('That drawing is too big to save. Undo a few strokes or clear part of it.');
  const base = `${slug(notebook)}-${slug(concept)}-${crypto.createHash('sha1').update(buf).digest('hex').slice(0, 10)}`;
  fs.mkdirSync(drawingsDir(dir), { recursive: true });
  fs.writeFileSync(drawingFile(dir, `${base}.png`), buf);
  fs.writeFileSync(drawingFile(dir, `${base}.json`), data, 'utf8');
  return `${base}.png`;
}
/** A saved drawing for the screen: { file, src (a data URL), size, strokes }, or null when its file isn't on this computer. */
function readDrawing(dir, name) {
  try {
    const buf = fs.readFileSync(drawingFile(dir, name));
    // (Its strokes file may have come from another computer: only what Kea itself would have saved is read;
    // anything else and the drawing is refused. notebookSync.cjs cleanDrawing.)
    let more = {};
    let text = null;
    try {
      text = fs.readFileSync(drawingFile(dir, name.replace(/\.png$/, '.json')), 'utf8');
    } catch {}
    if (text != null) {
      const clean = require('./notebookSync.cjs').cleanDrawing(text);
      if (clean == null) return null;
      more = JSON.parse(clean);
    }
    return { file: name, src: `data:image/png;base64,${buf.toString('base64')}`, size: more.size || null, strokes: Array.isArray(more.strokes) ? more.strokes : [] };
  } catch {
    return null;
  }
}

// ---------- Which idea ----------
/** { code, map, concept, heading, notebook, dir } for a target ({ code, chapter, conceptId | outlineId }), or { error }. */
function place(target = {}) {
  const ws = target.ws || deps.workspace();
  const code = String(target.code || '');
  const chapter = String(target.chapter || '');
  if (!validCode(code) || !chapter) return { error: 'Kea doesn’t know which class and chapter this note is for.' };
  const map = deps.maps().get(code, chapter, { ws });
  const concept = map?.concepts?.find((c) => (target.conceptId ? c.id === target.conceptId : target.outlineId ? c.outlineId === target.outlineId : false));
  if (!concept) return { error: 'Kea couldn’t find this idea in the chapter.' };
  return { ws, code, map, concept, heading: headingOf(map, concept), notebook: notebookName(code), dir: deps.notebookDir() };
}
const event = (p, tag) => {
  try {
    deps.saveAttempt(bucketOf(p.code), { score: 0, total: 0, n: 0, items: [[noteKey(p.map.chapter, p.concept.id), null, tag]], sid: deps.session() });
  } catch {}
};
const shown = (p, note) => ({ ...note, drawing: note.drawing && p.dir ? readDrawing(p.dir, note.drawing) || { file: note.drawing, src: '', size: null, strokes: [], missing: true } : null });

/** A concept's note: { ok, concept, heading, notebook, note | null, canSave }. */
function get(target = {}) {
  const p = place(target);
  if (p.error) return { ok: false, error: p.error };
  let note = null;
  if (p.dir) {
    try {
      note = readNote(deps.notebooks().read(p.dir, p.notebook), p.heading);
    } catch {}
  }
  return { ok: true, concept: { id: p.concept.id, name: p.concept.name, chapter: p.map.chapter, code: p.code }, heading: p.heading, notebook: p.notebook, note: note ? shown(p, note) : null, canSave: !!p.dir };
}

/**
 * Save a concept's note: `text` (typed), `drawing` ({ png, strokes, size }, a new drawing) or `keepDrawing` (the file
 * name of the drawing already saved), `peek` (the lesson was looked at while writing).
 * { ok, notebook, heading, note } or { ok: false, error }.
 */
function save(target = {}, { text = '', drawing = null, keepDrawing = '', peek = false } = {}) {
  const p = place(target);
  if (p.error) return { ok: false, error: p.error };
  if (!p.dir) return { ok: false, error: 'Kea has no notebook folder to save this in. Choose one in Settings → Study.' };
  const words = cleanNote(text);
  if (!words && !drawing?.png && !keepDrawing) return { ok: false, error: 'Write or draw something first, or skip this step.' };
  const N = deps.notebooks();
  try {
    const file = drawing?.png ? saveDrawing(p.dir, p.notebook, p.concept.name, drawing) : DRAWING_NAME.test(String(keepDrawing)) && /\.png$/.test(keepDrawing) ? keepDrawing : null;
    const block = noteBlock({ text: words, drawing: file, peek: !!peek, day: dayOf(deps.now()) });
    const was = N.read(p.dir, p.notebook);
    // (One note per idea: the older one goes, and with it a check an older Kea wrote of it.)
    N.write(p.dir, p.notebook, withSection(was, p.heading, (blocks) => [...blocks.filter((b) => !isNote(b.title) && !isCheck(b.title)), block]), was);
  } catch (e) {
    return { ok: false, error: `Kea couldn’t save this to your notebook: ${String(e?.message || e)}` };
  }
  event(p, 'w');
  return { ok: true, notebook: p.notebook, heading: p.heading, note: get(target).note };
}

// ---------- Review your notes ----------
/**
 * The ideas of a class that have a note, in chapter order: [{ code, chapter, label, conceptId, name, heading, day }].
 * `chapters`: only those chapters.
 */
function reviewList(code, { chapters = null, ws = deps.workspace() } = {}) {
  if (!validCode(code)) return [];
  const dir = deps.notebookDir();
  if (!dir) return [];
  let text = '';
  try {
    text = deps.notebooks().read(dir, notebookName(code));
  } catch {}
  if (!/\*\*My note\*\*/.test(text)) return [];
  const want = chapters && chapters.length ? new Set(chapters) : null;
  const maps = deps.maps();
  const out = [];
  for (const row of maps.list(code, { ws })) {
    if (want && !want.has(row.chapter)) continue;
    const map = maps.get(code, row.chapter, { ws });
    for (const c of map?.concepts || []) {
      const heading = headingOf(map, c);
      const note = readNote(text, heading);
      if (note && (note.text || note.drawing)) out.push({ code, chapter: map.chapter, label: map.label || map.chapter, conceptId: c.id, name: c.name, heading, day: note.day });
    }
  }
  return out;
}
/** One note reviewed: "Got it" (`got`) or "Not quite". Saved with the study answers for the bar (conceptStates.cjs). */
function review(target = {}, { got = false } = {}) {
  const p = place(target);
  if (p.error) return { ok: false, error: p.error };
  event(p, got ? 'v+' : 'v-');
  return { ok: true };
}

function register(ipcMain, handleApp) {
  const t = (x) => {
    const { ws: _ws, ...clean } = x && typeof x === 'object' ? x : {};
    return clean;
  };
  handleApp(ipcMain, 'scholar:noteGet', (_e, target) => get(t(target)));
  handleApp(ipcMain, 'scholar:noteSave', (_e, target, note) => save(t(target), note && typeof note === 'object' ? note : {}));
  handleApp(ipcMain, 'scholar:noteReviewList', (_e, code, chapters) => reviewList(String(code || ''), { chapters: Array.isArray(chapters) ? chapters.map(String) : null }));
  handleApp(ipcMain, 'scholar:noteReview', (_e, target, r) => review(t(target), { got: r?.got === true }));
}

module.exports = { register, get, save, reviewList, review, readNote, headingOf, noteKey, bucketOf, _test: { deps, withSection, cleanNote, saveDrawing, readDrawing } };
