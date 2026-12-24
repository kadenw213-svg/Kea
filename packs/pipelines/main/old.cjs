// Bringing the older pipelines over (pack data move 1, moves/0001-pipeline-folders.cjs, and "Open" on an older file):
// each "<name>.keaflow" becomes the folder "<name>" beside it (convert.cjs writes its instructions), and the older
// file with everything kept beside it goes into the profile's backups, never deleted.
//
// What happens to what was beside it:
//   <name>.keamemory.md   → <name>/memory.md   (what the pipeline had learned; its instructions point at it)
//   <name>.keaskills/     → <name>/skills/     (the skills Kea had written for its steps)
//   <name>.kearesearch/   → <name>/research/<slug>.md, and a research note in the project's vault (the form research
//                           has since Stage 11: docs/contracts/stage11.md, section 1)
//   <name>.kearuns, .keaversions, .keaactivity → the backup only (the run log starts fresh)
//
// No Electron: where to look, the backup folder and what to do with a research report are handed in.
'use strict';
const fs = require('fs');
const path = require('path');
const F = require('./folder.cjs');
const { convert, SIDE } = require('./convert.cjs');

const OLD_EXT = /\.keaflow$/i;
const stemOf = (file) => String(file).replace(OLD_EXT, '');

/** Every older pipeline file under `root` (at most `depth` folders down; never inside a new pipeline's folder). */
function findOld(root, depth = 5) {
  const out = [];
  const walk = (dir, d) => {
    let list;
    try {
      list = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    if (list.some((e) => e.isFile() && e.name.toLowerCase() === F.FILE)) return;
    for (const e of list) {
      if (e.isFile() && OLD_EXT.test(e.name)) out.push(path.join(dir, e.name));
      else if (e.isDirectory() && d > 0 && !e.name.startsWith('.') && e.name !== 'node_modules' && !SIDE.some((x) => e.name.toLowerCase().endsWith(x)) && out.length < 5000) walk(path.join(dir, e.name), d - 1);
    }
  };
  walk(root, depth);
  return out;
}

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, e.name);
    const b = path.join(to, e.name);
    if (e.isDirectory()) copyDir(a, b);
    else if (e.isFile()) fs.copyFileSync(a, b);
  }
}
/** Move a file or folder (across drives too: copied, then removed). */
function moveTo(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  try {
    fs.renameSync(from, to);
    return;
  } catch {}
  if (fs.statSync(from).isDirectory()) copyDir(from, to);
  else fs.copyFileSync(from, to);
  fs.rmSync(from, { recursive: true, force: true });
}
/** A free name in the backup folder for an older file (two pipelines with the same name in different folders). */
function backupName(backups, name) {
  for (let i = 1; ; i++) {
    const n = i === 1 ? name : `${name} (${i})`;
    if (!fs.existsSync(path.join(backups, `${n}.keaflow`))) return n;
  }
}

/** The older pipeline's research reports: [{ slug, report, digest }]. */
function researchOf(file) {
  const dir = `${stemOf(file)}.kearesearch`;
  const out = [];
  let names = [];
  try {
    names = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && /^[a-z0-9][a-z0-9-]{0,59}$/.test(e.name)).map((e) => e.name).sort();
  } catch {}
  for (const slug of names) {
    const report = F.readText(path.join(dir, slug, 'report.md'));
    if (report) out.push({ slug, report, digest: F.readText(path.join(dir, slug, 'digest.md')) });
  }
  return out;
}
/** An older report as one note: what it learned first (the digest), then the report as it was written. */
const reportTitle = (r) => (/^#\s+(.+)$/m.exec(r.report) || [])[1]?.trim().slice(0, 120) || r.slug.replace(/-/g, ' ');
const reportNote = (r) => [`# ${reportTitle(r)}`, '', r.digest.trim() ? `## In short\n${r.digest.trim()}\n` : '', '## The report', r.report.replace(/^#\s+.+\r?\n+/, '').trim(), ''].filter((l) => l !== '').join('\n');

/**
 * Convert one older pipeline file. → { from, dir, file (the new description), name, id, notes, research, backup }.
 *   o.backups   the folder the older files go into (made when needed)
 *   o.fill      (description) → void: last changes before it is written (the pack names each step's AI)
 *   o.research  ({ dir, slug, title, text, report }) → void: keep a report in the project's notes (optional)
 * Nothing of the older pipeline is removed before the new folder is whole on disk.
 */
function convertFile(file, o = {}) {
  const full = path.resolve(String(file));
  const text = fs.readFileSync(full, 'utf8');
  const made = convert(text, { file: full });
  const parent = path.dirname(full);
  const stem = stemOf(full);
  const want = path.join(parent, made.description.name);
  // (The folder named after it is free unless something else is there already.)
  const dir = !fs.existsSync(want) || (fs.statSync(want).isDirectory() && !fs.readdirSync(want).length) ? want : F.freeDir(parent, made.description.name);
  const research = researchOf(full);
  const memory = F.readText(`${stem}.keamemory.md`).trim();
  const hasSkills = fs.existsSync(`${stem}.keaskills`);
  const d = made.description;
  const more = [];
  if (memory) more.push('- What this pipeline learned in earlier runs is in memory.md in its folder. Read it before you start, and add to it what a later run should know.');
  if (hasSkills) more.push('- The skills written for its steps are in the skills folder, one folder each with a SKILL.md. A step that names a skill works by that file.');
  if (research.length) more.push(`- Its research is in the research folder (${research.map((r) => `${r.slug}.md`).join(', ')}), and in the project’s notes under research. Use it; don’t research the same again.`);
  if (more.length) d.instructions = `${d.instructions}\n${more.join('\n')}`;
  o.fill?.(d);
  const p = F.write(dir, d);
  if (memory) F.writeText(path.join(dir, 'memory.md'), `${memory}\n`);
  if (hasSkills) copyDir(`${stem}.keaskills`, path.join(dir, 'skills'));
  for (const r of research) {
    F.writeText(path.join(dir, 'research', `${r.slug}.md`), reportNote(r));
    try {
      o.research?.({ dir, slug: r.slug, title: reportTitle(r), text: reportNote(r), report: r });
    } catch {}
  }
  // The older file and what was beside it: into the backup, as they were.
  let backup = '';
  if (o.backups) {
    const name = backupName(o.backups, path.basename(stem));
    backup = path.join(o.backups, `${name}.keaflow`);
    moveTo(full, backup);
    for (const ext of SIDE) if (fs.existsSync(`${stem}${ext}`)) moveTo(`${stem}${ext}`, path.join(o.backups, `${name}${ext}`));
  }
  return { from: full, dir, file: p.file, name: p.name, id: p.id, notes: made.notes, research: research.map((r) => r.slug), backup };
}

/**
 * Convert every older pipeline under the given folders (and the single files named). → { done: [convertFile's
 * answers], failed: [{ from, error }] }. A file that can't be converted is left exactly where it is.
 */
function convertAll({ roots = [], files = [], backups, research, fill, log = () => {} } = {}) {
  const seen = new Set();
  const list = [];
  for (const f of [...roots.flatMap((r) => findOld(r)), ...files]) {
    const k = path.resolve(String(f)).toLowerCase();
    if (seen.has(k) || !OLD_EXT.test(k) || !fs.existsSync(f)) continue;
    seen.add(k);
    list.push(path.resolve(String(f)));
  }
  const done = [];
  const failed = [];
  for (const f of list) {
    try {
      done.push(convertFile(f, { backups, research, fill }));
    } catch (e) {
      failed.push({ from: f, error: String(e?.message || e) });
      log('pipelines', 'couldn’t convert', f, String(e?.message || e));
    }
  }
  return { done, failed };
}

module.exports = { findOld, convertFile, convertAll, researchOf, reportNote, OLD_EXT };
