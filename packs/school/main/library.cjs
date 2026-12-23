// The materials library (Kea 0.170): everything a class site shows, collected by code (no AI, no usage).
// A scan used to keep only what the calendar needed: 23 of BIO's 115 material links became text, and no slides at all.
// Now every content file is walked (the table of contents' modules and topics, announcement attachments, assignment
// folder attachments), downloaded once, and turned into text by code: PDF, Word, PowerPoint, and the site's own pages.
//
//   data/downloads/<CODE>/library/<module>/<title>.<real extension>   the file itself (kept; never pruned)
//   data/downloads/<CODE>/library/<module>/<title>.<ext>.txt          its text (a page's text is the .html itself)
//   data/library/<CODE>/materials.json                                the index: one record per file
//
// Each record: { key, source, module: [path], chapter, title, kind, url, path, text, bytes, chars, modified, size,
// fetched }. `kind` only labels (slides, reading, review sheet, study guide, objectives, vocab, practice exam, other):
// nothing is ever left out of the library for its name. Only what changed is fetched again (same address, same
// last-modified and size: skipped), so a daily check costs one request for the list and nothing more
// (memory/keep-cloud-traffic-low.md).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { safeCode, within, validCode } = require('../../../electron/core/packs/api.cjs').safePaths;

const VERSION = 1;
const MAX_BYTES = 80 * 1024 * 1024; // a file bigger than this is listed, not downloaded
const RETRY_FAILED_MS = 3 * 864e5; // a download that failed is tried again after three days (or when the file changes)
// Recordings and archives: listed in the index, never downloaded (no text to take from them, and they are large).
const MEDIA = /\.(mp4|mov|m4v|avi|wmv|webm|mkv|mp3|wav|m4a|zip|7z|rar|exe|msi|iso|dmg)(\?|#|$)/i;

const paths = () => require('./profiles.cjs').paths();
const hash = (s) => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 12);
const safeName = (s) => String(s ?? '').replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '').trim().slice(0, 80) || 'untitled';
// (An extension has a letter in it: "Lecture 3.14" has none.)
const extOf = (s) => (/\.((?=[a-z0-9]*[a-z])[a-z0-9]{2,5})(?:[?#]|$)/i.exec(String(s || '').split(/[?#]/)[0].split('/').pop() || '') || [])[1]?.toLowerCase() || '';
const readJson = (f, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return fallback;
  }
};
/** Written whole or not at all (a crash mid-write must not leave half an index). */
function writeJson(f, v) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(v, null, 1));
  fs.renameSync(`${f}.tmp`, f);
}

const libraryDir = (code, ws = paths().workspace) => within(path.join(ws, 'data', 'library'), safeCode(code));
const indexFile = (code, ws) => path.join(libraryDir(code, ws), 'materials.json');
/** A class's library index: { version, updated, files: [...] } (empty when nothing was collected yet). */
const read = (code, ws) => (validCode(code) ? readJson(indexFile(code, ws), null) : null) || { version: VERSION, updated: null, files: [] };

// ---------- What kind of material a file is (a label only) ----------
const KIND_RULES = [
  ['practice exam', /practice\s*(exam|test|quiz|midterm|final)|sample\s*(exam|test|midterm|final)|mock\s*(exam|test)|(old|past|previous)\s*(exam|test)s?/i],
  ['study guide', /study\s*guide|exam\s*guide|test\s*guide|review\s*guide|guided\s*reading|what to (know|study)/i],
  ['vocab', /vocab|glossary|key\s*terms|terms?\s*list|word\s*list|terminology/i],
  ['objectives', /objectives?|learning\s*(outcomes?|goals?|targets?)|\boutcomes\b/i],
  ['review sheet', /review|fun\s*sheet|work\s*sheet|answer\s*key|\bkey\b|practice\s*problems?|problem\s*set/i],
  ['slides', /slides?\b|lecture|power\s*point|\bppt\b|\bdeck\b/i],
  ['reading', /reading|chapter|\bch\.?\s*\d|textbook|article|notes?\b|handout|outline/i]
];
/** The label for a file, from its title and where it sits; a PowerPoint with no telling name is slides. */
function kindOf(title, ext = '', modulePath = []) {
  const name = String(title || '');
  const named = (text, all) => (KIND_RULES.find(([kind, re]) => (all || kind !== 'reading') && re.test(text)) || [])[0];
  // Its own name says most ("Exam 2 Study Guide"); then its type (a deck is slides); then its folder ("Lecture
  // Slides/Week 3.pdf"); a plain document is a reading.
  return named(name) || (/^(pptx?|key|odp)$/i.test(ext) ? 'slides' : null) || named([...modulePath].reverse().join(' / ')) || named(name, true) || (/^(pdf|docx?|html?|txt|md|rtf)$/i.test(ext) ? 'reading' : 'other');
}

// ---------- What a downloaded file really is ----------
/**
 * The real extension of a downloaded file, from its bytes first (class sites send PowerPoint decks as a generic
 * download, and a deck saved as .docx was silently lost: study.cjs, before 0.170), then its content type and name.
 * Office files are zips: the folder inside says which one. null: not a document Kea can keep (a sign-in page counts).
 */
function sniff(buf, contentType = '', name = '') {
  const head = buf.subarray(0, 8).toString('latin1');
  const named = extOf(name);
  if (head.startsWith('%PDF')) return 'pdf';
  if (head.startsWith('PK')) {
    // (File names inside a zip are stored as plain text, in each entry's header and again in the directory at the end.)
    const has = (s) => buf.includes(Buffer.from(s, 'latin1'));
    if (has('ppt/slides/') || has('ppt/presentation.xml')) return 'pptx';
    if (has('word/document.xml')) return 'docx';
    if (has('xl/workbook.xml')) return 'xlsx';
    return ['pptx', 'docx', 'xlsx', 'zip', 'epub', 'odt', 'odp'].includes(named) ? named : 'zip';
  }
  if (head.startsWith('\xD0\xCF\x11\xE0')) return ['ppt', 'doc', 'xls'].includes(named) ? named : /powerpoint/i.test(contentType) ? 'ppt' : /excel/i.test(contentType) ? 'xls' : 'doc';
  if (head.startsWith('{\\rtf')) return 'rtf';
  const text = buf.subarray(0, 4096).toString('utf8');
  if (/html/i.test(contentType) || /^\s*(<!doctype html|<html[\s>])/i.test(text)) return /type=["']?password/i.test(buf.subarray(0, 200000).toString('utf8')) ? null : 'html';
  if (/^image\//i.test(contentType)) return (/image\/(png|jpe?g|gif|webp|svg)/i.exec(contentType) || [])[1]?.replace('jpeg', 'jpg') || named || null;
  if (/text\/plain/i.test(contentType) || ['txt', 'md', 'csv'].includes(named)) return named || 'txt';
  return named && !/^(download|d2l|aspx?|php)$/.test(named) ? named : null;
}

const xmlText = (s) => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_m, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, '&');
/**
 * A PowerPoint deck's text, slide by slide, in the engine's own layout (`doc-text`): "--- slide N ---", the slide's
 * title marked TITLE, its text, then the speaker notes. Kea's fallback when the engine can't run: a deck is a zip of XML.
 */
// (Kea 0.179, the 2026-12-15 audit: a deck from the class site is someone else's file. A small one can unpack to
// gigabytes, so each part is unpacked piece by piece and given up on past these sizes; nothing is ever unpacked whole
// before it is measured.)
const PPTX = { part: 8 * 1024 * 1024, slides: 600, total: 48 * 1024 * 1024 };
const TOO_BIG = 'That deck unpacks to more than Kea reads.';
/** One part of an opened zip as text, unpacked in pieces and refused past `max` bytes. */
function zipText(file, max) {
  return new Promise((resolve, reject) => {
    // (What the zip says the part unpacks to; checked again below against what really comes out.)
    const said = Number(file?._data?.uncompressedSize);
    if (Number.isFinite(said) && said > max) return reject(new Error(TOO_BIG));
    const chunks = [];
    let size = 0;
    let over = false;
    const stream = file.internalStream('uint8array');
    stream
      .on('data', (d) => {
        if (over) return;
        size += d.length;
        if (size > max) {
          over = true;
          try {
            stream.pause();
          } catch {}
          return reject(new Error(TOO_BIG));
        }
        chunks.push(Buffer.from(d));
      })
      .on('error', (e) => !over && reject(e))
      .on('end', () => !over && resolve(Buffer.concat(chunks).toString('utf8')))
      .resume();
  });
}
async function pptxText(buf, limits = PPTX) {
  const zip = await require('jszip').loadAsync(buf);
  const num = (n) => Number(/(\d+)\.xml$/.exec(n)[1]);
  const slides = Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => num(a) - num(b)).slice(0, limits.slides);
  let room = limits.total;
  const readPart = async (file) => {
    const xml = await zipText(file, Math.min(limits.part, room));
    room -= Buffer.byteLength(xml);
    return xml;
  };
  const paras = (xml) => (xml.match(/<a:p[\s>][\s\S]*?<\/a:p>/g) || []).map((p) => (p.match(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g) || []).map((t) => xmlText(t.replace(/<[^>]+>/g, ''))).join('').trim()).filter(Boolean);
  const parts = [];
  for (const n of slides) {
    const xml = await readPart(zip.file(n));
    const title = [];
    const body = [];
    for (const sp of xml.match(/<p:sp[\s>][\s\S]*?<\/p:sp>/g) || [xml]) {
      const isTitle = /<p:ph\b[^>]*type="(title|ctrTitle)"/.test(sp);
      (isTitle ? title : body).push(...paras(sp));
    }
    // (Tables and grouped shapes sit outside p:sp.)
    const outside = xml.replace(/<p:sp[\s>][\s\S]*?<\/p:sp>/g, '');
    if (/<p:sp[\s>]/.test(xml)) body.push(...paras(outside));
    const notesFile = zip.file(`ppt/notesSlides/notesSlide${num(n)}.xml`);
    const notes = notesFile ? paras(await readPart(notesFile)).filter((l) => !/^\d+$/.test(l)) : [];
    const block = [`--- slide ${num(n)} ---`];
    if (title.length) block.push(`TITLE: ${title.join(' ')}`);
    block.push(...body);
    if (notes.length) block.push(`Notes: ${notes.join(' ')}`);
    parts.push(block.join('\n'));
  }
  return parts.join('\n\n');
}

/** A page's readable text: scripts, styles and tags gone, block ends as line breaks. */
const htmlText = (s) =>
  xmlText(
    String(s)
      .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, '')
      .replace(/<\/(p|div|li|tr|h[1-6]|section|article|table)>|<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

/**
 * Make a saved file's text copy (`<file>.txt`), by code: the engine's `doc-text` for PDF, Word and PowerPoint; Kea's
 * own reader for a deck when the engine can't. A page (.html, .txt) is its own text. Returns the text file's absolute
 * path, or null when the file has no text Kea can take (a picture, a spreadsheet, a scan).
 */
async function toText(file, docText) {
  const ext = extOf(file);
  if (['html', 'htm', 'txt', 'md'].includes(ext)) return file;
  if (!['pdf', 'docx', 'pptx'].includes(ext)) return null;
  const out = `${file}.txt`;
  if (docText) await Promise.resolve(docText(file)).catch(() => null);
  if (!fs.existsSync(out) && ext === 'pptx') {
    const text = await pptxText(fs.readFileSync(file)).catch(() => '');
    if (text) fs.writeFileSync(out, text);
  }
  return fs.existsSync(out) ? out : null;
}

// ---------- Everything the class site lists ----------
const abs = (url, home) => {
  try {
    return new URL(url, home || undefined).href;
  } catch {
    return '';
  }
};
/**
 * Every file and page the class site shows, from the lists a check already saved (no request is made here):
 * `toc` (content/toc: modules, their topics, modules inside modules), `news` (announcements) and `dropbox`
 * (assignment folders) with their attachments. Canvas arrives in the same shape (canvas.cjs). Each entry:
 * { key, source, module, title, url, get: { how, url } | null, modified, size, note }. `get` is null for what is
 * only listed (a link to another site, a tool, a recording). Hidden modules and topics are left alone.
 */
function entries({ toc, news, dropbox, ou, home = '', le = '1.0' } = {}) {
  const out = [];
  const push = (e) => {
    const stamp = `${e.modified || ''}|${e.size ?? ''}`;
    out.push({ module: [], modified: null, size: null, note: null, ...e, stamp });
  };
  const walk = (mods, trail) => {
    for (const m of mods || []) {
      if (m.IsHidden) continue;
      const here = [...trail, String(m.Title || '').trim()].filter(Boolean);
      for (const t of m.Topics || []) {
        if (t.IsHidden) continue;
        const id = t.TopicId ?? t.Identifier;
        const url = abs(t.Url || '', home);
        const base = { key: `content:${id}`, source: 'content', module: here, title: String(t.Title || '').trim(), url, modified: t.LastModifiedDate || null };
        if (t.KeaType) {
          // Canvas: a file or a page is material; assignments, quizzes, discussions and tools are only listed.
          if (t.KeaType === 'File' && t.KeaApiUrl) push({ ...base, get: { how: 'canvas-file', url: t.KeaApiUrl } });
          else if (t.KeaType === 'Page' && t.KeaApiUrl) push({ ...base, get: { how: 'canvas-page', url: t.KeaApiUrl } });
          else push({ ...base, get: null, note: `${t.KeaType} (listed, not a file)` });
          continue;
        }
        // D2L: a File topic (its address is inside the class's own content folder) downloads through the topic.
        const isFile = t.TypeIdentifier === 'File' || /^\/content\//i.test(String(t.Url || ''));
        if (!isFile) push({ ...base, get: null, note: 'A link or tool (listed, not a file)' });
        else if (MEDIA.test(String(t.Url || ''))) push({ ...base, get: null, note: 'A recording or archive (listed, not downloaded)' });
        else push({ ...base, get: { how: 'download', url: abs(`/d2l/le/content/${ou}/topics/files/download/${id}/DirectFileTopicDownload`, home) } });
      }
      walk(m.Modules, here);
    }
  };
  walk(toc?.Modules, []);
  const attach = (source, where, owner, list, urlOf) => {
    for (const a of list || []) {
      const name = String(a.FileName || a.Name || '').trim();
      if (!name || a.FileId == null) continue;
      const url = a.KeaUrl || urlOf(a);
      const base = { key: `${source}:${owner}:${a.FileId}`, source, module: where, title: name, url: abs(url, home), size: a.Size ?? null, modified: a.KeaModified || null };
      if (MEDIA.test(name) || (a.Size ?? 0) > MAX_BYTES) push({ ...base, get: null, note: 'A recording, archive or very large file (listed, not downloaded)' });
      else push({ ...base, get: { how: 'download', url: abs(url, home) } });
    }
  };
  for (const n of Array.isArray(news) ? news : []) if (!n.IsHidden) attach('announcement', ['Announcements', String(n.Title || '').trim()].filter(Boolean), n.Id, n.KeaFiles || n.Attachments, (a) => `/d2l/api/le/${le}/${ou}/news/${n.Id}/attachments/${a.FileId}`);
  for (const f of Array.isArray(dropbox) ? dropbox : []) if (!f.IsHidden) attach('dropbox', ['Assignments', String(f.Name || '').trim()].filter(Boolean), f.Id, f.KeaFiles?.length ? f.KeaFiles : f.Attachments, (a) => `/d2l/api/le/${le}/${ou}/dropbox/folders/${f.Id}/attachments/${a.FileId}`);
  return out;
}

/** The class chapter a file belongs to, from where it sits and what it's called (chapterLinks.cjs); null when none. */
function chapterFor(e, chapters) {
  if (!(chapters || []).length) return null;
  const { resolve, numbersIn } = require('./chapterLinks.cjs');
  // The file's own name first ("Ch 7 Slides"), then its folders from the inside out ("Chapter 7: Membranes").
  for (const text of [e.title, ...[...(e.module || [])].reverse()]) {
    const m = /\b(chapters?|chaps?\.?|chs?\.?|modules?|units?)\s*\d+[a-z]?(?:\s*(?:-|–|&|and|,)\s*\d+[a-z]?)*/i.exec(String(text || ''));
    const hit = resolve([m ? m[0] : String(text || '')], chapters).chapters;
    // (One chapter only: a file for "Chapters 5-8" belongs to no single chapter.)
    if (hit.length === 1 && (m || !numbersIn(text).nums.length)) return hit[0];
    if (m && hit.length > 1) return null;
  }
  return null;
}

// ---------- Collecting ----------
/**
 * Bring a class's library up to date. Lists come from the day's saved check (`toc`, `news`, `dropbox`); only entries
 * that are new or changed are downloaded (at most `max` a run: the rest wait for the next check), each sniffed for
 * its real type, saved under its real extension and turned into text. `browser`: { download(url, rel), getJson(rel) };
 * `docText(file)`: the engine's converter. Returns { total, fetched, failed, waiting, index }.
 */
async function sync(code, { toc, news, dropbox, ou, home = '', le = '1.0', chapters = [], browser, docText = null, max = 40, gapMs = 150, ws = paths().workspace, now = () => Date.now(), log = () => {} } = {}) {
  if (!validCode(code)) return { total: 0, fetched: 0, failed: 0, waiting: 0, index: read(code, ws) };
  const index = read(code, ws);
  const had = new Map(index.files.map((f) => [f.key, f]));
  const listed = entries({ toc, news, dropbox, ou, home, le });
  const downloads = path.join(ws, 'data', 'downloads');
  const dirRel = (e) => `${safeCode(code)}/library/${safeName(e.source === 'content' ? e.module[0] || 'Content' : e.source === 'announcement' ? 'Announcements' : 'Assignments')}`;
  const taken = new Set(index.files.map((f) => f.path).filter(Boolean));
  const files = [];
  let fetched = 0;
  let failed = 0;
  let waiting = 0;
  for (const e of listed) {
    const old = had.get(e.key);
    had.delete(e.key);
    const rec = { ...(old || {}), key: e.key, source: e.source, module: e.module, title: e.title, url: e.url, modified: e.modified, size: e.size };
    delete rec.gone;
    files.push(rec);
    if (!e.get) {
      Object.assign(rec, { kind: 'link', note: e.note, path: rec.path || null, text: rec.text || null });
      continue;
    }
    const kept = old?.path && fs.existsSync(path.join(ws, old.path));
    // Unchanged (same address, same last-modified and size) and still on disk: nothing to do.
    // (Addresses compare without their query: Canvas adds a fresh access token to a file's address on every list.)
    const bare = (u) => String(u || '').split(/[?#]/)[0];
    if (kept && old.stamp === e.stamp && bare(old.url) === bare(e.url)) continue;
    // (A failed download waits a few days unless the file itself changed.)
    if (old?.error && old.stamp === e.stamp && now() - Date.parse(old.tried || 0) < RETRY_FAILED_MS) continue;
    if (fetched + failed >= max) {
      waiting++;
      continue;
    }
    rec.tried = new Date(now()).toISOString();
    try {
      if (fetched + failed) await new Promise((r) => setTimeout(r, gapMs));
      let from = e.get.url;
      let page = null;
      if (e.get.how === 'canvas-file') {
        const j = (await browser.getJson(from))?.data;
        if (!j?.url) throw new Error('The class site did not give the file’s address.');
        if ((j.size ?? 0) > MAX_BYTES || MEDIA.test(j.display_name || j.filename || '')) {
          Object.assign(rec, { kind: 'link', note: 'A recording, archive or very large file (listed, not downloaded)', stamp: e.stamp, get: e.get.url });
          continue;
        }
        from = j.url;
        if (!extOf(rec.title) && (j.display_name || j.filename)) rec.title = `${rec.title} (${j.display_name || j.filename})`;
      } else if (e.get.how === 'canvas-page') {
        const j = (await browser.getJson(from))?.data;
        if (typeof j?.body !== 'string') throw new Error('The class site did not give the page.');
        page = `<!doctype html><html><head><meta charset="utf-8"><title>${safeName(j.title || rec.title)}</title></head><body>${j.body}</body></html>`;
      }
      const tmpRel = `${dirRel(e)}/${hash(e.key)}.download`;
      let buf;
      let contentType = 'text/html';
      if (page != null) buf = Buffer.from(page, 'utf8');
      else {
        const r = await browser.download(from, tmpRel);
        contentType = r.contentType || '';
        buf = fs.readFileSync(path.join(downloads, tmpRel));
      }
      const ext = sniff(buf, contentType, [rec.title, e.url, from].find((x) => extOf(x)) || '');
      if (!ext) {
        fs.rmSync(path.join(downloads, tmpRel), { force: true });
        throw new Error(`The class site sent ${contentType || 'something that isn’t a document'} (or its sign-in page).`);
      }
      // Its own name with its real extension ("Ch 7 Review.pptx", never ".docx" for a deck); a second file of the
      // same name in the same folder keeps both.
      const stem = safeName(extOf(rec.title) ? rec.title.replace(/\.[a-z0-9]{2,5}$/i, '') : rec.title);
      let rel = `${dirRel(e)}/${stem}.${ext}`;
      if (old?.path && old.path !== `data/downloads/${rel}`) {
        // (The file changed type or name: its old copy and text go, the new one takes its place.)
        for (const f of [old.path, `${old.path}.txt`]) fs.rmSync(path.join(ws, f), { force: true });
        taken.delete(old.path);
      }
      if (taken.has(`data/downloads/${rel}`) && old?.path !== `data/downloads/${rel}`) rel = `${dirRel(e)}/${stem} (${hash(e.key).slice(0, 6)}).${ext}`;
      const dest = path.join(downloads, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      if (page != null) fs.writeFileSync(dest, buf);
      else fs.renameSync(path.join(downloads, tmpRel), dest);
      fs.rmSync(`${dest}.txt`, { force: true });
      const textFile = await toText(dest, docText);
      const relWs = (f) => path.relative(ws, f).replace(/\\/g, '/');
      const chars = textFile ? (ext === 'html' || ext === 'htm' ? htmlText(fs.readFileSync(textFile, 'utf8')).length : fs.statSync(textFile).size) : 0;
      Object.assign(rec, { kind: kindOf(rec.title, ext, rec.module), ext, path: relWs(dest), text: textFile ? relWs(textFile) : null, bytes: buf.length, chars, stamp: e.stamp, get: e.get.url, fetched: new Date(now()).toISOString() });
      delete rec.error;
      delete rec.note;
      if (!textFile) rec.note = 'No text could be taken from this file by code (a picture, a scan or a spreadsheet).';
      taken.add(rec.path);
      fetched++;
    } catch (err) {
      failed++;
      rec.error = String(err?.message || err).slice(0, 160);
      rec.stamp = e.stamp;
      if (!rec.kind) rec.kind = kindOf(rec.title, extOf(rec.title), rec.module);
      log(`Library ${code}: "${rec.title}" not collected: ${rec.error}`);
    }
  }
  // What the class site no longer lists stays in the library (marked), with its file: the teacher taking a review
  // sheet down doesn't take it from the student.
  for (const f of had.values()) files.push(f.source === 'scan' ? f : { ...f, gone: f.gone || new Date(now()).toISOString() });
  // Files a scan saved into the library's folder itself (something only reachable by opening a page): indexed too.
  await adopt(code, files, { ws, docText, now });
  for (const f of files) f.chapter = chapterFor(f, chapters);
  const next = { version: VERSION, updated: new Date(now()).toISOString(), files };
  if (JSON.stringify(next.files) !== JSON.stringify(index.files)) writeJson(indexFile(code, ws), next);
  return { total: files.length, fetched, failed, waiting, index: next };
}

/**
 * Add what sits in `data/downloads/<CODE>/library/` without a record (saved there by a scan with d2l_download) to
 * `files`, each with its text copy. Its folder is its module. Text copies and half-finished downloads are not files.
 */
async function adopt(code, files, { ws = paths().workspace, docText = null, now = () => Date.now() } = {}) {
  const root = path.join(ws, 'data', 'downloads', safeCode(code), 'library');
  const known = new Set(files.flatMap((f) => [f.path, f.text]).filter(Boolean));
  const relWs = (f) => path.relative(ws, f).replace(/\\/g, '/');
  const walk = async (dir, trail) => {
    for (const e of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (trail.length < 3) await walk(full, [...trail, e.name]);
        continue;
      }
      const rel = relWs(full);
      if (known.has(rel) || /\.download$|\.tmp$/i.test(e.name) || /\.(pdf|docx|pptx)\.txt$/i.test(e.name)) continue;
      const ext = extOf(e.name);
      const textFile = await toText(full, docText).catch(() => null);
      files.push({ key: `scan:${hash(rel)}`, source: 'scan', module: trail, title: e.name, kind: kindOf(e.name, ext, trail), ext, url: null, path: rel, text: textFile ? relWs(textFile) : null, bytes: fs.statSync(full).size, chars: textFile ? fs.statSync(textFile).size : 0, modified: null, size: null, fetched: new Date(now()).toISOString() });
    }
  };
  await walk(root, []);
}

/** One library file's plain text (a page's tags stripped), or '' when it has none. */
function textOf(rec, ws = paths().workspace) {
  if (!rec?.text) return '';
  try {
    const body = fs.readFileSync(path.join(ws, rec.text), 'utf8');
    return /\.html?$/i.test(rec.text) ? htmlText(body) : body;
  } catch {
    return '';
  }
}

/** The chapter each collected file belongs to, by its workspace path (and its text copy's): for the chapters' notes. */
function chapterByPath(code, ws) {
  const out = new Map();
  for (const f of read(code, ws).files) {
    if (!f.path) continue;
    out.set(f.path, f);
    if (f.text) out.set(f.text, f);
  }
  return out;
}

module.exports = { VERSION, read, sync, entries, kindOf, sniff, pptxText, htmlText, toText, textOf, chapterFor, chapterByPath, libraryDir, indexFile, writeJson, readJson, safeName, extOf };
