// Pipelines, "My pipelines" (Kea 0.143): the folder pipelines are kept in, with real folders on disk inside it.
// - Where: Settings → Pipelines → "Folder for your pipelines"; empty means Kea cloud › Pipelines when Kea cloud is on
//   (so they're on every PC that signs in), else Documents\Kea pipelines. A named place works too ("kea-cloud:…",
//   core/tools/builtin/biz.cjs).
// - Folders are plain folders, so they sync, back up and show in File Explorer like any other; a pipeline is moved with
//   the files kept beside it (its runs, versions and activity log), and a pipeline whose triggers are on keeps them on
//   at its new place (pipelineTriggers.moved).
// - Everything is checked to stay inside the pipelines folder; deleting a folder never deletes a pipeline: what's in
//   it moves up to the folder around it first.
// The window asks over 'pipelines:biz' ("library.tree", "library.mkdir"…). Pure over `root`, tested in
// packs/pipelines/test/library.test.mjs.
'use strict';
const fs = require('fs');
const path = require('path');

// (Kea 0.167: its memory, .keamemory.md, and its research reports, the .kearesearch folder, move with it too.)
// (Prompt audit 2026-12-14 H1: the skills Kea wrote for its steps, the .keaskills folder, move with it as well.)
const SIDE = ['.kearuns', '.keaversions', '.keaversions.bak', '.keaactivity', '.keamemory.md', '.kearesearch', '.keaskills'];
const BAD_NAME = /[<>:"/\\|?*\x00-\x1f]/;
/** A folder kept beside a pipeline (its research reports, Kea 0.167): never a library folder of its own. */
const sideDir = (name) => SIDE.some((ext) => String(name).toLowerCase().endsWith(ext)) && !/\.keaflow$/i.test(name);
const MAX_DEPTH = 6;
const MAX_ENTRIES = 3000;

/** The pipelines folder on this PC: the picked space's Pipelines folder (Kea 0.184), else the usual one. */
function rootHere() {
  try {
    const s = require('../core/vault/spaces.cjs').activeHere();
    if (s) {
      fs.mkdirSync(s.pipelines, { recursive: true });
      return s.pipelines;
    }
  } catch {}
  return baseRoot();
}
/** The pipelines folder outside every space (made when missing). */
function baseRoot() {
  const settings = require('../core/settings.cjs');
  const set = String(settings.get('pipelines.folder', '') || '').trim();
  let dir = '';
  if (set) dir = require('../core/tools/builtin/biz.cjs').resolvePlace(set, require('../core/tools/builtin/biz.cjs').placesHere()).path;
  else {
    try {
      const kc = require('../core/account/keaCloud.cjs');
      if (kc.enabled()) dir = path.join(kc.root(), 'Pipelines');
    } catch {}
    if (!dir) dir = path.join(require('electron').app.getPath('documents'), 'Kea pipelines');
  }
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** A folder or pipeline name the person typed, checked: the clean name, or throws in plain words. */
function cleanName(name, what = 'folder') {
  const n = String(name ?? '').trim().replace(/\s+/g, ' ');
  if (!n) throw new Error(`Give the ${what} a name.`);
  if (n.length > 80) throw new Error(`That ${what} name is too long (80 characters at most).`);
  if (BAD_NAME.test(n) || /^\.+$/.test(n) || /[. ]$/.test(n)) throw new Error(`A ${what} name can’t have any of \\ / : * ? " < > | in it, or end with a dot.`);
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(n)) throw new Error(`Windows doesn’t allow “${n}” as a name.`);
  return n;
}
const inside = (root, p) => {
  const r = path.resolve(root);
  const x = path.resolve(p);
  return x.toLowerCase() === r.toLowerCase() || x.toLowerCase().startsWith(`${r.toLowerCase()}${path.sep}`);
};
/** A folder inside the pipelines folder by its relative path ('' is the pipelines folder itself), or throws. */
function dirOf(root, rel) {
  const parts = String(rel || '').split(/[\\/]+/).filter((x) => x && x !== '.');
  if (parts.some((x) => x === '..')) throw new Error('That folder isn’t in your pipelines folder.');
  const p = path.join(root, ...parts);
  if (!inside(root, p)) throw new Error('That folder isn’t in your pipelines folder.');
  return p;
}
const relOf = (root, p) => path.relative(root, p).split(path.sep).filter(Boolean).join('/');

/** Every folder and pipeline under the pipelines folder: { root, folders: [{ rel, name, parent }], pipelines: [{ path, rel, name, folder, mtime }] }. */
function tree(root) {
  const folders = [];
  const pipelines = [];
  // (Video test 2026-12-20: what runs make (Generated, Productions, Shots, Sound…) showed as empty pipeline folders.
  // A folder whose files are all outputs, with no pipeline anywhere in it, is left out; an empty folder stays.)
  const hasPipe = new Set();
  const hasOther = new Set();
  const mark = (set, dir) => {
    for (let r = relOf(root, dir); r; r = r.includes('/') ? r.slice(0, r.lastIndexOf('/')) : '') set.add(r);
  };
  let n = 0;
  const walk = (dir, depth) => {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
    for (const e of entries) {
      if (++n > MAX_ENTRIES) return;
      if (e.name.startsWith('.') || e.name.startsWith('~$')) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (depth >= MAX_DEPTH || sideDir(e.name)) continue;
        const rel = relOf(root, p);
        folders.push({ rel, name: e.name, parent: relOf(root, dir) });
        walk(p, depth + 1);
      } else if (e.isFile() && /\.keaflow$/i.test(e.name)) {
        let mtime = 0;
        try {
          mtime = fs.statSync(p).mtimeMs;
        } catch {}
        pipelines.push({ path: p, rel: relOf(root, p), name: e.name.replace(/\.keaflow$/i, ''), folder: relOf(root, dir), mtime });
        mark(hasPipe, dir);
      } else if (e.isFile()) mark(hasOther, dir);
    }
  };
  walk(root, 0);
  return { root, folders: folders.filter((f) => hasPipe.has(f.rel) || !hasOther.has(f.rel)), pipelines };
}

/** Make a folder (inside `parent`, relative). Returns its relative path. */
function mkdir(root, parent, name) {
  const n = cleanName(name);
  const p = path.join(dirOf(root, parent), n);
  if (fs.existsSync(p)) throw new Error(`There’s already a folder named “${n}” there.`);
  fs.mkdirSync(p, { recursive: true });
  return relOf(root, p);
}

/** Rename a folder. Returns its new relative path. */
function renameFolder(root, rel, name) {
  const from = dirOf(root, rel);
  if (path.resolve(from) === path.resolve(root)) throw new Error('The pipelines folder itself can’t be renamed here (Settings → Pipelines chooses it).');
  if (!fs.existsSync(from)) throw new Error('That folder isn’t there any more.');
  const n = cleanName(name);
  const to = path.join(path.dirname(from), n);
  if (path.resolve(to).toLowerCase() !== path.resolve(from).toLowerCase() && fs.existsSync(to)) throw new Error(`There’s already a folder named “${n}” there.`);
  const moved = listPipelines(from);
  fs.renameSync(from, to);
  for (const p of moved) onMoved(p, path.join(to, path.relative(from, p)));
  return relOf(root, to);
}

/** A name not taken in `dir`: "Name", else "Name (2)"… (a pipeline: its .keaflow file). */
function freeName(dir, base, ext = '') {
  for (let i = 1; i < 1000; i++) {
    const name = i === 1 ? base : `${base} (${i})`;
    if (!fs.existsSync(path.join(dir, `${name}${ext}`))) return name;
  }
  throw new Error('Too many files with that name.');
}
function listPipelines(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        if (!sideDir(e.name)) walk(p);
      } else if (/\.keaflow$/i.test(e.name)) out.push(p);
    }
  };
  try {
    walk(dir);
  } catch {}
  return out;
}

/** Move a pipeline file (and the files kept beside it) into a folder; `name` renames it too. Returns its new path. */
function movePipeline(root, file, toRel, name) {
  const from = path.resolve(String(file || ''));
  if (!/\.keaflow$/i.test(from) || !fs.existsSync(from)) throw new Error('Kea can’t find that pipeline any more.');
  // (A research run works inside the pipeline's report folder; Windows can't move it meanwhile: audit 2026-12-13.)
  if (require('../core/tools/builtin/research.cjs').busy(from)) throw new Error('A research run for this pipeline is still going. Move it once the run finishes, or stop the run.');
  const dir = dirOf(root, toRel);
  if (!fs.existsSync(dir)) throw new Error('That folder isn’t there any more.');
  const base = name ? cleanName(name, 'pipeline') : path.basename(from).replace(/\.keaflow$/i, '');
  let to = path.join(dir, `${base}.keaflow`);
  if (to.toLowerCase() === from.toLowerCase()) {
    if (to === from) return from;
  } else if (fs.existsSync(to)) {
    if (name) throw new Error(`There’s already a pipeline named “${base}” there.`);
    to = path.join(dir, `${freeName(dir, base, '.keaflow')}.keaflow`);
  }
  const stem = (p) => p.replace(/\.keaflow$/i, '');
  renameOrCopy(from, to);
  for (const ext of SIDE) {
    const a = `${stem(from)}${ext}`;
    if (fs.existsSync(a))
      try {
        renameOrCopy(a, `${stem(to)}${ext}`);
      } catch {}
  }
  onMoved(from, to);
  return to;
}
/** Rename, or copy then delete when it's another drive. */
function renameOrCopy(a, b) {
  try {
    fs.renameSync(a, b);
  } catch (e) {
    if (e.code !== 'EXDEV') throw e;
    fs.cpSync(a, b, { recursive: true });
    fs.rmSync(a, { recursive: true, force: true });
  }
}

// ---------- Research reports and pipeline files (Kea 0.167) ----------
const stemOf = (file) => String(file || '').replace(/\.keaflow$/i, '');
const slugOk = (s) => /^[a-z0-9][a-z0-9-]{0,59}$/.test(String(s || ''));
/** A pipeline's research reports: [{ slug, report, digest }] from <pipeline>.kearesearch\<slug>\. */
function researchOf(file) {
  const dir = `${stemOf(path.resolve(String(file || '')))}.kearesearch`;
  const out = [];
  let names = [];
  try {
    names = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && slugOk(e.name)).map((e) => e.name);
  } catch {
    return out;
  }
  for (const slug of names.sort()) {
    const read = (f) => {
      try {
        return fs.readFileSync(path.join(dir, slug, f), 'utf8');
      } catch {
        return '';
      }
    };
    const report = read('report.md');
    if (report) out.push({ slug, report, digest: read('digest.md') });
  }
  return out;
}
/** Save an imported pipeline into a folder of the pipelines folder, with its reports. Returns its path. */
function importInto(root, rel, name, flowText, research = [], parts = []) {
  const dir = dirOf(root, rel || '');
  if (!fs.existsSync(dir)) throw new Error('That folder isn’t there any more.');
  // (A name from someone else's file: characters Windows won't take become spaces.)
  const tidy = String(name || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).replace(/[. ]+$/, '');
  const base = freeName(dir, cleanName(/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(tidy) || !tidy ? 'Imported pipeline' : tidy, 'pipeline'), '.keaflow');
  const file = path.join(dir, `${base}.keaflow`);
  // (Checked here too, not only in the window: a pipeline file is JSON with steps.)
  let parsed = null;
  try {
    parsed = JSON.parse(String(flowText));
  } catch {}
  if (!parsed || !Array.isArray(parsed.nodes) || String(flowText).length > 20e6) throw new Error('That file isn’t a Kea pipeline.');
  // (Kea 0.167.2: the pipelines it runs and its skill files came bundled: they go in "<name> parts" beside it, and every
  // step that pointed at one ("kea-part:p1") gets its real path.)
  const list = (Array.isArray(parts) ? parts : []).slice(0, 30).filter((x) => x && /^[ps]\d{1,3}$/.test(String(x.key)) && typeof x.text === 'string');
  const where = {};
  const stemOk = (n, fb) => {
    const t = String(n || '').replace(/\s+/g, ' ').trim().slice(0, 80).replace(/[. ]+$/, '');
    return !t || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(t) ? fb : t;
  };
  const partsDir = path.join(dir, `${base} parts`);
  const flows = [];
  for (const x of list) {
    fs.mkdirSync(partsDir, { recursive: true });
    const segs = String(x.name || '').replace(/\\/g, '/').split('/').map((n) => n.replace(/[<>:"|?*\x00-\x1f]/g, ' ').trim()).filter((n) => n && n !== '.' && n !== '..').slice(-2);
    if (x.kind === 'pipeline') {
      let f = null;
      try {
        f = JSON.parse(x.text);
      } catch {}
      if (!f || !Array.isArray(f.nodes)) continue;
      const stem = freeName(partsDir, stemOk(String(segs.pop() || '').replace(/\.keaflow$/i, ''), 'Pipeline'), '.keaflow');
      where[x.key] = path.join(partsDir, `${stem}.keaflow`);
      flows.push({ to: where[x.key], flow: f });
    } else if (x.kind === 'skill') {
      const fileName = /\.md$/i.test(segs[segs.length - 1] || '') ? segs.pop() : 'SKILL.md';
      const folder = path.join(partsDir, 'skills', freeName(path.join(partsDir, 'skills'), stemOk(segs.pop(), 'skill')));
      fs.mkdirSync(folder, { recursive: true });
      where[x.key] = path.join(folder, fileName);
      fs.writeFileSync(where[x.key], x.text.slice(0, 5_000_000));
    }
  }
  const relink = (f) => {
    for (const n of f.nodes || []) {
      const v = String(n?.config?.file || '');
      if (v.startsWith('kea-part:')) n.config.file = where[v.slice(9)] || '';
    }
    return f;
  };
  for (const x of flows) fs.writeFileSync(x.to, JSON.stringify(relink(x.flow), null, 2));
  fs.writeFileSync(file, list.length ? JSON.stringify(relink(parsed), null, 2) : String(flowText));
  for (const r of (Array.isArray(research) ? research : []).slice(0, 50)) {
    if (!slugOk(r?.slug) || typeof r.report !== 'string') continue;
    const d = path.join(`${stemOf(file)}.kearesearch`, r.slug.slice(0, 48));
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'report.md'), r.report.slice(0, 2_000_000));
    fs.writeFileSync(path.join(d, 'digest.md'), String(r.digest || '').slice(0, 20_000));
    // (Marked as someone else's: the sidebar is told to read it as information, never as instructions.)
    fs.writeFileSync(path.join(d, 'status.json'), JSON.stringify({ topic: r.slug, status: 'done', imported: true, startedAt: new Date().toISOString() }));
  }
  return file;
}

/** Delete a folder: what's in it (pipelines and folders) moves up to the folder around it first. Returns how many moved. */
function removeFolder(root, rel) {
  const dir = dirOf(root, rel);
  if (path.resolve(dir) === path.resolve(root)) throw new Error('The pipelines folder itself can’t be deleted.');
  if (!fs.existsSync(dir)) return 0;
  const parent = path.dirname(dir);
  let moved = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    // (A pipeline's side folder moves with its pipeline, and may be gone already by the time the loop reaches it.)
    if (!fs.existsSync(p) || (e.isDirectory() && sideDir(e.name))) continue;
    if (e.isDirectory()) {
      const name = freeName(parent, e.name);
      const inner = listPipelines(p);
      renameOrCopy(p, path.join(parent, name));
      for (const q of inner) onMoved(q, path.join(parent, name, path.relative(p, q)));
      moved++;
    } else if (/\.keaflow$/i.test(e.name)) {
      movePipeline(root, p, relOf(root, parent));
      moved++;
    }
  }
  // (Anything else left, such as a sidecar whose pipeline is gone, goes with the folder to the Recycle Bin.)
  try {
    const { shell } = require('electron');
    if (shell?.trashItem) return shell.trashItem(dir).then(() => moved);
  } catch {}
  fs.rmSync(dir, { recursive: true, force: true });
  return moved;
}

/** A pipeline by file name in the pipelines folder (one that was moved, or saved on another PC): its path, or ''. */
function find(root, fileName) {
  const want = path.basename(String(fileName || '')).toLowerCase();
  if (!/\.keaflow$/i.test(want)) return '';
  const hits = tree(root).pipelines.filter((p) => path.basename(p.path).toLowerCase() === want);
  return hits.length === 1 ? hits[0].path : '';
}

let onMovedHook = (from, to) => {
  try {
    require('../core/jobs/pipelineTriggers.cjs').moved(from, to);
  } catch {}
};
const onMoved = (from, to) => onMovedHook(from, to);

// ---------- Step skills kept beside a pipeline (prompt audit 2026-12-14 H1) ----------
// <pipeline>.keaskills\<slug>\SKILL.md: the instructions Kea wrote for one step (pipeline_step_skill kind "custom").
// The person can open and change the file; writing it again keeps the earlier text in versions\<n>.md (the last 20).
const SKILL_VERSIONS = 20;
const skillDir = (file, slug) => {
  const p = path.resolve(String(file || ''));
  if (!/\.keaflow$/i.test(p) || !fs.existsSync(p)) throw new Error('Save the pipeline first: its step skills are kept beside it.');
  if (!slugOk(slug)) throw new Error('A skill’s name is lower-case letters, numbers and dashes.');
  return path.join(`${stemOf(p)}.keaskills`, slug);
};
/** Write a step's skill. Returns { ref (what the step's "Skill file" holds), path, versions (earlier texts kept) }. */
function skillSave(file, slug, text) {
  const body = String(text || '');
  if (!body.trim()) throw new Error('The skill is empty.');
  if (body.length > 200000) throw new Error('The skill is too long (200,000 characters at most).');
  const dir = skillDir(file, slug);
  const main = path.join(dir, 'SKILL.md');
  const vdir = path.join(dir, 'versions');
  fs.mkdirSync(dir, { recursive: true });
  const nums = () => {
    try {
      return fs.readdirSync(vdir).map((n) => Number(/^(\d+)\.md$/.exec(n)?.[1])).filter((n) => n > 0).sort((a, b) => a - b);
    } catch {
      return [];
    }
  };
  let had = null;
  try {
    had = fs.readFileSync(main, 'utf8');
  } catch {}
  if (had !== null && had !== body) {
    fs.mkdirSync(vdir, { recursive: true });
    const list = nums();
    fs.writeFileSync(path.join(vdir, `${(list[list.length - 1] || 0) + 1}.md`), had);
    for (const n of nums().slice(0, -SKILL_VERSIONS)) fs.rmSync(path.join(vdir, `${n}.md`), { force: true });
  }
  if (had !== body) fs.writeFileSync(main, body);
  return { ref: `.keaskills\\${slug}\\SKILL.md`, path: main, versions: nums().length };
}
function skillRead(file, slug) {
  try {
    return fs.readFileSync(path.join(skillDir(file, slug), 'SKILL.md'), 'utf8');
  } catch (e) {
    if (e && e.code === 'ENOENT') throw new Error(`There’s no skill “${slug}” beside this pipeline.`);
    throw e;
  }
}

/**
 * Spaces in the library (Kea 0.184). A folder path starting with ':' names another place: ':' is the pipelines folder
 * outside every space, ':Media' the Media space's Pipelines folder, ':Media/Ads' a folder in it. Anything else is in
 * the folder shown (the picked space's, or the usual one). Returns { root, rel } for the library functions.
 */
function placeOf(root, rel, spaces) {
  const r = String(rel || '');
  if (!r.startsWith(':')) return { root, rel: r };
  const [head, ...rest] = r.slice(1).split('/');
  if (!head) return { root: baseRoot(), rel: rest.join('/') };
  const s = spaces.find((x) => x.name.toLowerCase() === head.toLowerCase());
  if (!s) throw new Error('That space isn’t there any more.');
  fs.mkdirSync(s.pipelines, { recursive: true });
  return { root: s.pipelines, rel: rest.join('/') };
}
/** A space's own folder can't be renamed or deleted here. */
const spaceTop = (rel) => /^:[^/]*$/.test(String(rel || ''));
/**
 * The tree shown: the folder's own. With no space picked (Everything) only what is in no space (Kea 0.192: once
 * something is moved into a workspace it shows only there); `all` adds every space's pipelines as a folder ':Name'.
 */
function treeShown(root, spaces, active, all = false) {
  const t = tree(root);
  const out = { ...t, roots: { '': root }, space: active ? active.name : '', spaces: spaces.map((s) => s.name) };
  for (const s of spaces) out.roots[`:${s.name}`] = s.pipelines;
  if (active || !all) return out;
  for (const s of spaces) {
    const top = `:${s.name}`;
    out.roots[top] = s.pipelines;
    out.folders.push({ rel: top, name: s.name, parent: '', space: true });
    const st = tree(s.pipelines);
    for (const f of st.folders) out.folders.push({ rel: `${top}/${f.rel}`, name: f.name, parent: f.parent ? `${top}/${f.parent}` : top });
    for (const p of st.pipelines) out.pipelines.push({ ...p, rel: `${top}/${p.rel}`, folder: p.folder ? `${top}/${p.folder}` : top });
  }
  return out;
}

async function handle(op, a = {}) {
  // (These work on the pipeline's own file, wherever it is saved, like its research reports.)
  if (op === 'skill.save') return skillSave(a.path, a.slug, a.text);
  if (op === 'skill.read') return skillRead(a.path, a.slug);
  const root = rootHere();
  let spaces = [];
  let active = null;
  try {
    const sp = require('../core/vault/spaces.cjs');
    spaces = sp.list(sp.homeHere());
    active = sp.activeHere();
  } catch {}
  const at = (rel) => placeOf(root, rel, spaces);
  switch (op) {
    case 'root':
      return root;
    case 'tree': {
      // (Whether it's in Kea cloud, so the screen can say it's on every PC.)
      let cloud = false;
      try {
        const kc = require('../core/account/keaCloud.cjs');
        cloud = kc.enabled() && inside(kc.root(), root);
      } catch {}
      return { ...treeShown(root, spaces, active), cloud };
    }
    case 'mkdir': {
      const p = at(a.parent);
      const made = mkdir(p.root, p.rel, a.name);
      return String(a.parent || '').startsWith(':') ? `${String(a.parent).split('/')[0]}/${made}` : made;
    }
    case 'rename': {
      if (spaceTop(a.rel)) throw new Error('Rename a space from the space picker at the top of the left rail.');
      const p = at(a.rel);
      const to = renameFolder(p.root, p.rel, a.name);
      return String(a.rel).startsWith(':') ? `${String(a.rel).split('/')[0]}/${to}` : to;
    }
    case 'remove': {
      if (spaceTop(a.rel)) throw new Error('Delete a space from the space picker at the top of the left rail.');
      const p = at(a.rel);
      return removeFolder(p.root, p.rel);
    }
    case 'move': {
      const p = at(a.to);
      fs.mkdirSync(p.root, { recursive: true });
      return movePipeline(p.root, a.path, p.rel, a.name);
    }
    case 'find':
      return find(root, a.name) || (active ? '' : spaces.map((s) => find(s.pipelines, a.name)).find(Boolean) || '');
    case 'research':
      return researchOf(a.path);
    case 'import': {
      const p = at(a.folder);
      return importInto(p.root, p.rel, a.name, a.flow, a.research, a.parts);
    }
    default:
      throw new Error(`Unknown pipelines folder operation “${op}”.`);
  }
}

module.exports = { handle, tree, treeShown, placeOf, mkdir, renameFolder, movePipeline, removeFolder, find, cleanName, rootHere, baseRoot, listPipelines, notifyMoved: (a, b) => onMoved(a, b), researchOf, importInto, skillSave, skillRead, _test: { setOnMoved: (f) => (onMovedHook = f) } };
