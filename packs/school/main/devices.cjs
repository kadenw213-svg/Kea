// Your devices, one set of classes. Every computer running Kea with the same drive (OneDrive or Google Drive) keeps in
// step through one folder in it, and only the PRIMARY device ever looks at the class site or runs Claude, so a second
// install never doubles the usage. Any device can be made the primary with one button.
//
//   <drive>/Kea/<profile>/Devices/primary.json        which device scans { id, name, since, at, db, run, queue }
//   <drive>/Kea/<profile>/Devices/classes.db          the primary's class database
//   <drive>/Kea/<profile>/Devices/shared/...          its Inbox, scan news, grades, hand-ins, study sets, check baselines,
//                                                     study notebooks (study/Notebooks/*.md: notebookSync.cjs), and
//                                                     what Kea wrote for each class: concept maps, questions,
//                                                     lessons (scholar/data/library: librarySync.cjs, Kea 0.179)
//   <drive>/Kea/<profile>/Devices/devices/<id>.json   each device: name, when it was last on, its drive, and its own
//                                                     changes (checkmarks, read, deleted, study progress)
//   <drive>/Kea/<profile>/Devices/requests/*.json     scans, study sets and stops asked for on another device
//
// The others copy the primary's results in and
// send what was done on them back, the way the phone does. Their scan buttons ask the primary to run things, and they
// show the primary's progress bar live.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, BrowserWindow, Notification } = require('electron');
const profiles = require('./profiles.cjs');
const settings = require('../../../electron/core/packs/api.cjs').settings;
const cloud = require('./cloud.cjs');
const syncDrives = require('../../../electron/core/packs/api.cjs').drives;
const runner = require('./runner.cjs');
const precheck = require('./precheck.cjs');

// What the primary shares, relative to the profile folder. (kea.json and study progress are merged, not copied.)
// (Assignment guides are written only on the primary, so its copy is everyone's.)
const FILES = ['inbox.json', 'news.json', 'grades.json', 'submissions.json', 'precheck.json', 'sync-state.json', 'activity.json', 'extensions.json', 'withdrawn.json', 'archived.json', path.join('study', 'guides.json')];
const DIRS = [path.join('scholar', 'data', 'digests', 'kea-inbox'), path.join('study', 'sets'), path.join('study', 'images')];
const MERGED = ['kea.json', path.join('study', 'index.json'), ...require('./studyMerge.cjs').PROGRESS.map((f) => path.join('study', f))];
// Study notebooks (.md, notebookSync.cjs): the primary's in shared/study/Notebooks, the others' changes in their cards.
const NOTEBOOKS = path.join('study', 'Notebooks');
const notebookSync = require('./notebookSync.cjs');
const HEARTBEAT = 5 * 60000;
// A device not heard from in this long shows as off.
const ONLINE = 3 * HEARTBEAT;

let hooks = null;
/** index.cjs hands over what lives there: Kea's state for the profile, applying another device's changes, readiness to scan. */
function configure(h) {
  hooks = h;
}

function readJson(f, fallback) {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch (err) {
    // (A study file damaged by a crash: its last good copy, kept by study.cjs.)
    if (err.code === 'ENOENT') return fallback;
    try {
      return JSON.parse(fs.readFileSync(f + '.bak', 'utf8'));
    } catch {
      return fallback;
    }
  }
}
function writeJson(f, v) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f + '.tmp', JSON.stringify(v));
  fs.renameSync(f + '.tmp', f);
}
const sha = (f) => crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex');
const changed = () => BrowserWindow.getAllWindows().forEach((w) => w.webContents.send('scholar:changed'));
const ago = (iso) => Date.now() - new Date(iso || 0).getTime();

/** This device's id (made once) and the name other devices see. */
function me() {
  let id = settings.get('scholar.pcId', '');
  if (!id) {
    id = crypto.randomUUID().slice(0, 8);
    settings.set({ 'scholar.pcId': id });
  }
  return id;
}
const myName = () => settings.get('scholar.deviceName', '') || os.hostname();

/**
 * The Devices folder, or null when syncing between devices is off or there's no drive. Computers keep the first class
 * site in step; another class site is scanned on the computer it was connected on (its classes still reach the phone
 * with the rest), so for it there's no folder and this computer is its own primary.
 */
const firstSite = () => profiles.active() === profiles.home();
function folder() {
  if (settings.get('scholar.pcSync', true) === false || !firstSite()) return null;
  const t = cloud.target();
  return t ? path.join(t, 'Devices') : null;
}
const primaryInfo = (dir = folder()) => (dir ? readJson(path.join(dir, 'primary.json'), null) : null);

/**
 * The notebooks folder that syncs: the default one, study\Notebooks in the first class site's folder. Null when the
 * student chose a folder of their own (Settings → Study, Advanced): those notebooks stay on this PC.
 */
function notebookDir() {
  const own = String(settings.get('study.notebook.folder', '') || '').trim();
  if (own && path.isAbsolute(own)) return null;
  return path.join(profiles.paths(profiles.home()).dir, NOTEBOOKS);
}
// This device's own record of syncing (per profile, never shared).
const stateFile = () => path.join(profiles.paths().dir, 'devices.json');

/**
 * Whether this device may take its classes from a primary that isn't itself. Only when the student chose it ("Use
 * these classes", which names the other device), when this device was already part of the sync (Kea remembers the
 * primary it last followed or was: scholar.lastPrimary), or when the primary is the Kea account's worker running this
 * student's own job. A Devices folder that just happens to be in the drive under the same profile name is never
 * joined by itself: its classes would replace this computer's.
 */
function joined(p) {
  return !!settings.get('scholar.lastPrimary', '') || !!p?.worker;
}
const remember = (id) => settings.get('scholar.lastPrimary', '') !== id && settings.set({ 'scholar.lastPrimary': id });

/** True when another device is the primary, so this one mustn't scan, poll the class site or write the phone copy. */
function follower() {
  if (!firstSite()) return false;
  const p = primaryInfo();
  if (p && p.id) {
    if (p.id !== me() && !joined(p)) return false;
    // Remembered, so a drive that isn't mounted yet (or a file mid-sync) never turns this device into a scanner.
    remember(p.id);
    return p.id !== me();
  }
  const last = settings.get('scholar.lastPrimary', '');
  return settings.get('scholar.pcSync', true) !== false && !!last && last !== me();
}

/**
 * True when another device shares classes in this profile's folder and this one hasn't joined them: Kea keeps to
 * this computer's own classes, writes nothing into that folder (no device card, no phone copy) and asks the student.
 */
function standsAside() {
  const p = primaryInfo();
  return !!(p && p.id && p.id !== me() && !joined(p));
}
/** Whether this device writes the phone copy and takes in the phone's changes (it's the one that scans for the folder). */
const publishes = () => !follower() && !standsAside();

function copyIfChanged(a, b) {
  const sa = fs.statSync(a);
  try {
    const sb = fs.statSync(b);
    if (sb.size === sa.size && Math.abs(sb.mtimeMs - sa.mtimeMs) < 2000) return false;
  } catch {}
  fs.mkdirSync(path.dirname(b), { recursive: true });
  fs.copyFileSync(a, b + '.tmp');
  fs.utimesSync(b + '.tmp', sa.atime, sa.mtime);
  fs.renameSync(b + '.tmp', b);
  return true;
}

/** Make dst match src (files copied only when changed; anything src lacks is deleted). Returns whether anything changed. */
function copyTree(src, dst) {
  let any = false;
  const keep = new Set();
  const walk = (s, d) => {
    if (!fs.existsSync(s)) return;
    for (const e of fs.readdirSync(s, { withFileTypes: true })) {
      if (e.name.endsWith('.tmp')) continue;
      const a = path.join(s, e.name);
      const b = path.join(d, e.name);
      if (e.isDirectory()) walk(a, b);
      else {
        keep.add(path.resolve(b));
        if (copyIfChanged(a, b)) any = true;
      }
    }
  };
  // A shared folder that isn't there (the drive not caught up yet) is never a reason to delete what's here.
  if (!fs.existsSync(src)) return false;
  walk(src, dst);
  const prune = (d) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        prune(p);
        if (!fs.readdirSync(p).length) fs.rmdirSync(p);
      } else if (!keep.has(path.resolve(p))) {
        fs.rmSync(p, { force: true });
        any = true;
      }
    }
  };
  prune(dst);
  return any;
}

// ---------- This device's card in the folder ----------
const readIds = (read) => [...precheck.readInbox().items.filter((i) => !!i.read === read).map((i) => i.id), ...runner.news().filter((n) => !!n.read === read).map((n) => `scan:${n.id}`)];

/**
 * This device's changes for the primary. Read: only what was still unread in the primary's last copy (so an
 * announcement the teacher edits, which comes back unread, isn't marked read again by an old read here).
 */
function marksOf(st) {
  const s = hooks.readState();
  const study = path.join(profiles.paths().dir, 'study');
  const wasUnread = new Set(st.unread || []);
  const notebooks = notebookOut(st);
  return {
    done: s.doneLog || {},
    read: readIds(true).filter((id) => wasUnread.has(id)),
    deleted: precheck.readInbox().deletedKeys || [],
    study: progressOf(study),
    // (Classes withdrawn from here, or undone: the newer change wins on the primary.)
    withdrawn: require('./withdrawn.cjs').read(profiles.paths().dir).log,
    // Notebooks changed or made here since they were last the same as the primary's, with the text they started from.
    // (An older primary doesn't know this key and leaves it alone.)
    notebooks,
    // (The drawings those notebooks mention, notes.cjs: files in Notebooks/Drawings.)
    drawings: drawingsOut(notebooks)
  };
}
function drawingsOut(notebooks) {
  const nb = notebookDir();
  try {
    return nb ? notebookSync.outgoingDrawings(nb, notebooks) : {};
  } catch (err) {
    console.error('Devices: drawings', err.message);
    return {};
  }
}
function notebookOut(st) {
  const nb = notebookDir();
  try {
    return nb ? notebookSync.outgoing(nb, st.notebooks || {}) : {};
  } catch (err) {
    console.error('Devices: notebooks', err.message);
    return {};
  }
}

/** This device's study progress files ({ file: contents }), and the sets made here from saved questions. */
function progressOf(study) {
  const { PROGRESS } = require('./studyMerge.cjs');
  const out = Object.fromEntries(PROGRESS.map((f) => [f, readJson(path.join(study, f), {})]));
  // (Old devices sent only these two, under these names.)
  out.attempts = out['attempts.json'];
  out.cards = out['cards.json'];
  return out;
}

/** Write this device's card: who it is, that it's on, which drive it uses, and (on other devices) its changes. */
function writeCard(dir, marks) {
  const file = path.join(dir, 'devices', `${me()}.json`);
  const d = syncDrives.drive();
  // (`variants`: how many questions of one must-know line this Kea counts answers for in a class the student made:
  // variantRange below.)
  const card = { id: me(), name: myName(), version: app.getVersion(), variants: VARIANTS, drive: d ? { label: d.label, account: d.account } : null, ...(marks ? { marks } : {}) };
  const old = readJson(file, null);
  const { at, ...rest } = old || {};
  // "Still on" goes in a tiny file of its own every 5 minutes (Kea 0.116.2); the card, which carries this device's
  // changes and can be large, is rewritten only when it changes (and every 6 hours, for older Keas reading `at`). Each
  // rewrite uploads through the Kea account, so this keeps a person's traffic to almost nothing.
  const alive = path.join(dir, 'devices', `${me()}.alive`);
  if (ago(readJson(alive, null)?.at) >= HEARTBEAT) writeJson(alive, { at: new Date().toISOString() });
  if (old && JSON.stringify(rest) === JSON.stringify(card) && ago(at) < CARD_REFRESH) return;
  writeJson(file, { ...card, at: new Date().toISOString() });
}
const CARD_REFRESH = 6 * 3600e3;
// A class the student made counts its answers by listing every question's place (madeStudy.cjs overlay). A Kea from
// before question variants lists four a line; this one lists VARIANTS. Each computer says on its card how many it
// lists, and variants numbered past the old four are only written once every computer seen in the last 30 days lists
// them, so an answer given on one computer always counts on the others.
const VARIANTS = 8;
const VARIANTS_WAIT = 30 * 86400e3;
/** Whether every other computer of this profile (seen in the last 30 days) counts answers on variants numbered past 3. */
function variantRange(dir = folder(), mine = null) {
  if (!dir) return true;
  try {
    const id = mine || me();
    for (const f of fs.readdirSync(path.join(dir, 'devices')).filter((x) => x.endsWith('.json'))) {
      const c = readJson(path.join(dir, 'devices', f), null);
      if (!c?.id || c.id === id) continue;
      if (ago(lastOn(dir, c)) < VARIANTS_WAIT && !(Number(c.variants) >= VARIANTS)) return false;
    }
  } catch {}
  return true;
}
/** When a device was last on: its card or its "still on" file, whichever is newer. */
function lastOn(dir, c) {
  const a = readJson(path.join(dir, 'devices', `${c.id}.alive`), null)?.at;
  return a && (!c.at || Date.parse(a) > Date.parse(c.at)) ? a : c.at;
}

// ---------- Which device is the primary ----------
function claim(dir, id = me(), name = myName(), extra = {}) {
  const p = primaryInfo(dir);
  writeJson(path.join(dir, 'primary.json'), { id, name, since: new Date().toISOString(), at: new Date().toISOString(), db: p?.db || null, run: null, queue: [], ...extra });
  remember(id);
  console.log(`Devices: ${id === me() ? 'this device' : name} is now the primary`);
}

/**
 * Decide (and, when nobody is, take) the primary role. Returns 'primary', 'follower', 'offer' (another device shares
 * classes here and this one hasn't joined: the student is asked) or 'alone' (nothing to do in the folder yet).
 */
async function decide(dir) {
  const p = primaryInfo(dir);
  const hasDb = fs.existsSync(profiles.paths().db);
  if (p?.id === me()) return 'primary';
  // The Kea account's worker ran a job as this profile's primary and handed the role back when it finished: the student's
  // own device (one with the classes) takes it again.
  if (p?.worker && p.released && hasDb && !require('./remote.cjs').active()) return claim(dir), 'primary';
  if (p?.id && !joined(p)) return 'offer';
  if (!p) {
    // Kea 0.27 kept this in a PCs folder: the device that scanned there stays the primary.
    const old = readJson(path.join(path.dirname(dir), 'PCs', 'scanner.json'), null);
    if (old?.id && old.id !== me() && ago(old.at) < 864e5) return joined() ? 'follower' : 'alone';
    // Another device scanned before and its file just can't be read right now (mid-sync): stay a follower.
    const last = settings.get('scholar.lastPrimary', '');
    if (last && last !== me()) return 'follower';
    // Nobody scans yet: the first device with classes does.
    if (hasDb) return claim(dir), 'primary';
    return joined() ? 'follower' : 'alone';
  }
  // Taking over from a primary that's been off for a long time, only if the student chose that (Settings → Advanced).
  const hours = Number(settings.get('scholar.pcTakeover', '0'));
  if (hours > 0 && ago(lastOn(dir, p)) > hours * 3600e3 && hasDb && (await hooks.ready())) return claim(dir), 'primary';
  return 'follower';
}

/** Make a device the primary (this one, or another listed in the folder). That device starts scanning; this one follows. */
function makePrimary(id) {
  const dir = folder();
  if (!dir) throw new Error('Choose where your things sync first (Settings → Kea cloud).');
  const card = readJson(path.join(dir, 'devices', `${id}.json`), null);
  if (id !== me() && !card) throw new Error('That device isn’t in the folder any more.');
  // (A device that hasn't joined these classes can't take them over either.)
  if (standsAside()) throw new Error(`${primaryInfo(dir).name} shares these classes and this device hasn’t joined them. Use its classes here first.`);
  if (id === me() && !fs.existsSync(profiles.paths().db)) throw new Error('This device has no classes yet. Bring them in from your other device first, then make it the primary.');
  claim(dir, id, id === me() ? myName() : card.name);
  soon(500);
  changed();
  return status();
}

// ---------- The primary: share results, take in the others' changes, run what they asked for ----------
/**
 * A consistent copy of the class database in the profile folder (returns its path, or null to try again next round).
 * SQLite's backup API, through the engine's own Python, copies one committed state even while the pre-check writes,
 * and the copy is checked before it's shared. Without the engine's Python, a plain copy is used only when the database
 * didn't change while it was copied and no write is in progress (no -journal / -wal beside it).
 */
async function snapshotDb(P) {
  const out = path.join(P.dir, 'classes.snapshot.db');
  fs.rmSync(out, { force: true });
  const py = path.join(P.workspace, '.venv', 'Scripts', 'python.exe');
  if (fs.existsSync(py)) {
    const code = [
      'import sqlite3, sys',
      'src = sqlite3.connect(sys.argv[1], timeout=30)',
      'dst = sqlite3.connect(sys.argv[2])',
      'src.backup(dst)',
      'ok = dst.execute("pragma quick_check").fetchone()[0]',
      'dst.close(); src.close()',
      'sys.exit(0 if ok == "ok" else 3)'
    ].join('\n');
    try {
      await new Promise((resolve, reject) =>
        require('child_process').execFile(py, ['-I', '-c', code, P.db, out], { windowsHide: true, timeout: 120000 }, (err) => (err ? reject(err) : resolve()))
      );
      return out;
    } catch (err) {
      console.error('Devices: could not snapshot the class database', err.message);
      fs.rmSync(out, { force: true });
      return null;
    }
  }
  const before = fs.statSync(P.db);
  if (fs.existsSync(P.db + '-journal') || fs.existsSync(P.db + '-wal')) return null;
  fs.copyFileSync(P.db, out);
  const after = fs.statSync(P.db);
  if (after.mtimeMs !== before.mtimeMs || after.size !== before.size || fs.existsSync(P.db + '-journal')) {
    fs.rmSync(out, { force: true });
    return null;
  }
  return out;
}

let lastRunWrite = 0;
let lastDbShare = 0;
async function lead(dir) {
  const P = profiles.paths();
  const st = readJson(stateFile(), {});
  st.seen = st.seen || {};
  writeCard(dir, null);
  // What the other devices did (checkmarks, read and deleted messages, study progress), each version taken in once.
  const cards = path.join(dir, 'devices');
  if (fs.existsSync(cards)) {
    for (const f of fs.readdirSync(cards).filter((x) => x.endsWith('.json') && x !== `${me()}.json`)) {
      const m = fs.statSync(path.join(cards, f)).mtimeMs;
      if (st.seen[f] === m) continue;
      st.seen[f] = m;
      writeJson(stateFile(), st);
      const card = readJson(path.join(cards, f), null);
      const marks = card?.marks;
      if (marks && hooks.applyMarks(marks)) hooks.syncSoon(5000);
      // Its notebooks: a clash keeps both (theirs saved as "<name> (from <device>)").
      const nb = notebookDir();
      if (nb && marks?.drawings) {
        try {
          if (notebookSync.takeDrawings(nb, marks.drawings)) hooks.syncSoon(5000);
        } catch (err) {
          console.error('Devices: drawings from another device', err.message);
        }
      }
      if (nb && marks?.notebooks) {
        try {
          st.nbSeen = st.nbSeen || {};
          const seen = (st.nbSeen[f] = st.nbSeen[f] || {});
          const r = notebookSync.takeIn(nb, marks.notebooks, card.name || 'another device', seen);
          writeJson(stateFile(), st);
          for (const c of r.copies) console.log(`Devices: notebook “${c.name}” changed here and on ${card.name}; theirs is kept as “${c.copy}”`);
          if (r.changed) {
            changed();
            hooks.syncSoon(5000);
          }
        } catch (err) {
          console.error('Devices: notebooks from another device', err.message);
        }
      }
    }
  }
  // Scans, study sets and stops asked for on another device.
  const reqDir = path.join(dir, 'requests');
  if (fs.existsSync(reqDir)) {
    for (const f of fs.readdirSync(reqDir).filter((x) => x.endsWith('.json')).sort()) {
      const full = path.join(reqDir, f);
      const r = readJson(full, null);
      fs.rmSync(full, { force: true });
      if (!r?.task) continue;
      // Only from a device that's part of this sync, only Kea's own kinds of request, and only an argument shaped like
      // the ones Kea's own buttons send (a class code, "missing CODE", chapter names), never free text: an argument
      // becomes the start of a Claude prompt, and the folder is only as private as the cloud account.
      const from = f.replace(/\.json$/, '').split('-').slice(1).join('-');
      if (!from || !fs.existsSync(path.join(dir, 'devices', `${from}.json`))) {
        console.error(`Devices: ignored a request from an unknown device (${f})`);
        continue;
      }
      await serveRequest(r);
    }
  }
  const p = primaryInfo(dir) || {};
  const now = runner.status();
  let db = p.db || null;
  // Results are shared between runs only, never half-written.
  if (!now.running && fs.existsSync(P.db)) {
    const ds = fs.statSync(P.db);
    // (Kea 0.116.2: at most every 10 minutes, except right after a run ends, and only when what's in it changed: the
    // database is megabytes, and every share uploads it through the Kea account.)
    const runEnded = !!p.run;
    if ((!db || db.mtime !== ds.mtimeMs || (db.srcSize ?? db.size) !== ds.size) && (!db || runEnded || Date.now() - lastDbShare > 10 * 60e3)) {
      // A consistent snapshot (the daily pre-check can be writing the database between runs), and the hash of what is
      // actually shared, so the other devices check the very bytes they receive.
      const snap = await snapshotDb(P);
      if (snap) {
        const h = sha(snap);
        if (db && db.sha === h) {
          // Touched, not changed: nothing to share; only the note of the file's date moves.
          db = { ...db, mtime: ds.mtimeMs, srcSize: ds.size };
        } else {
          fs.copyFileSync(snap, path.join(dir, 'classes.db.tmp'));
          fs.renameSync(path.join(dir, 'classes.db.tmp'), path.join(dir, 'classes.db'));
          db = { mtime: ds.mtimeMs, srcSize: ds.size, size: fs.statSync(snap).size, sha: h };
          lastDbShare = Date.now();
        }
        fs.rmSync(snap, { force: true });
      }
    }
    for (const f of [...FILES, ...MERGED]) if (fs.existsSync(path.join(P.dir, f))) copyIfChanged(path.join(P.dir, f), path.join(dir, 'shared', f));
    for (const d of DIRS) copyTree(path.join(P.dir, d), path.join(dir, 'shared', d));
    // (Kea 0.179: the maps, questions and lessons written here are every computer's. Changed files only.)
    try {
      require('./librarySync.cjs').share(P.workspace, path.join(dir, 'shared', 'scholar'));
    } catch (err) {
      console.error('Devices: sharing the class library', err);
    }
  }
  // Notebooks, whether or not a scan is running (they're the student's, not a scan's). With a folder of the student's
  // own chosen here, the shared copy is left as it was.
  const nb = notebookDir();
  if (nb) {
    try {
      notebookSync.publish(nb, path.join(dir, 'shared', NOTEBOOKS));
    } catch (err) {
      console.error('Devices: sharing notebooks', err.message);
    }
  }
  // What's running (for the other devices' progress bars) and that this device is still on.
  const r = now.running;
  const run = r ? { label: r.label, arg: r.arg, start: r.start, phase: r.phase, claudeStart: r.claudeStart, expectedMs: r.expectedMs, expectedTurns: r.expectedTurns, turns: r.turns, percent: r.percent, batch: r.batch, step: r.steps[r.steps.length - 1]?.message || '' } : null;
  const queue = now.queued.map((q) => ({ label: q.label, arg: q.arg, expectedMs: q.expectedMs }));
  const runChanged = JSON.stringify(run && { ...run, turns: Math.floor(run.turns / 3) }) !== JSON.stringify(p.run && { ...p.run, turns: Math.floor(p.run.turns / 3) }) || JSON.stringify(queue) !== JSON.stringify(p.queue || []);
  if (db !== p.db || (runChanged && Date.now() - lastRunWrite > 15000) || (!run && p.run) || p.name !== myName() || ago(p.at) > CARD_REFRESH) {
    lastRunWrite = Date.now();
    writeJson(path.join(dir, 'primary.json'), { ...p, id: me(), name: myName(), at: new Date().toISOString(), db, run, queue, pending: runner.pending() });
  }
  // The 0.27 folder isn't used any more.
  fs.rmSync(path.join(path.dirname(dir), 'PCs'), { recursive: true, force: true });
}

// ---------- Another device: copy the results in, send this one's changes out ----------
/**
 * Study progress from another device (a computer or the phone), merged by studyMerge.cjs: every attempt, the newer
 * flashcard, star and review progress, the higher Learn level, the faster Match. Sets made there from saved questions
 * (`made`: [{ entry, set }]) are added here too, so their attempts show with them.
 */
function mergeStudy(other) {
  if (!other) return false;
  const { PROGRESS, mergeProgress } = require('./studyMerge.cjs');
  const study = path.join(profiles.paths().dir, 'study');
  const base = Object.fromEntries(PROGRESS.map((f) => [f, readJson(path.join(study, f), {})]));
  // (Older devices send attempts and cards under short names.)
  const theirs = { ...other, 'attempts.json': other['attempts.json'] || other.attempts, 'cards.json': other['cards.json'] || other.cards };
  const { files, changed } = mergeProgress(base, theirs);
  if (changed) for (const f of PROGRESS) writeJson(path.join(study, f), files[f]);
  let any = changed;
  let index = readJson(path.join(study, 'index.json'), []);
  // Sets deleted on the other device go here too.
  const gone = files['deleted.json'] || {};
  if (index.some((x) => gone[x.id])) {
    for (const x of index.filter((e) => gone[e.id])) for (const d of ['sets', 'local', 'mine']) fs.rmSync(path.join(study, d, `${x.id}.json`), { force: true });
    index = index.filter((e) => !gone[e.id]);
    any = true;
  }
  for (const m of Array.isArray(other.made) ? other.made : []) {
    const e = m?.entry;
    if (!e || typeof e.id !== 'string' || !/^(exam|cards)-[a-z0-9-]+$/.test(e.id) || index.some((x) => x.id === e.id) || gone[e.id]) continue;
    if (!m.set || typeof m.set !== 'object') continue;
    writeJson(path.join(study, 'sets', `${e.id}.json`), m.set);
    index.push({ ...e, status: 'ready', source: 'saved' });
    any = true;
  }
  if (any) writeJson(path.join(study, 'index.json'), index);
  return any;
}

/**
 * Do what another device (a computer or the phone) asked for. Only Kea's own kinds of request, and only an argument
 * shaped like the ones Kea's own buttons send (a class code, "missing CODE", chapter names), never free text: an
 * argument becomes the start of a Claude prompt, and the drive folder is only as private as the cloud account.
 */
/** A study-ahead or count-right request with every field as Kea itself sends it, or null. */
function libraryRequest(r) {
  const q = r?.req;
  const { validCode } = require('../../../electron/core/packs/api.cjs').safePaths;
  if (!q || typeof q !== 'object' || !validCode(q.code)) return null;
  if (r.task === 'study-ahead') {
    const chapters = Array.isArray(q.chapters) ? q.chapters : null;
    if (!chapters || !chapters.length || chapters.length > 12 || chapters.some((c) => typeof c !== 'string' || !c || c.length > 120 || !/^[\w .,:#()&'/+-]+$/.test(c))) return null;
    return { code: q.code, chapters };
  }
  const id = (v) => typeof v === 'string' && /^[\w.-]{1,120}$/.test(v);
  if (!id(q.conceptId) || !id(q.id) || typeof q.wording !== 'string' || !q.wording.trim() || q.wording.length > 200 || /[\r\n<>`\u0000-\u001f]/.test(q.wording)) return null;
  return { code: q.code, conceptId: q.conceptId, id: q.id, wording: q.wording };
}
async function serveRequest(r) {
  const TASKS = ['stop', 'resume', 'banks', 'inbox', 'practice', 'daily', 'sync', 'import', 'curriculum', 'steps', 'transcribe', 'guides', 'ownclass-items', 'study-ahead', 'count-right'];
  const arg = String(r?.arg || '');
  // (Kea 0.179. A computer that only reads asks this one, which writes: a chapter's questions, or a wording the
  // student counted right. Both are checked field by field; neither carries free text into a prompt.)
  const libraryAsk = r && (r.task === 'study-ahead' || r.task === 'count-right') ? libraryRequest(r) : null;
  if (r && (r.task === 'study-ahead' || r.task === 'count-right') && !libraryAsk) {
    console.error(`Devices: ignored a ${r.task} request that isn't shaped like Kea's own`);
    return false;
  }
  if (!r || !TASKS.includes(r.task) || arg.length > 300 || /[\r\n<>`$|;]/.test(arg) || (arg && !/^[\w .,:#()&'/+-]+$/.test(arg))) {
    console.error(`Devices: ignored a request it doesn't recognize (${r?.task})`);
    return false;
  }
  console.log(`Devices: ${r.from || 'another device'} asked for ${r.task}`);
  try {
    if (r.task === 'stop') runner.stop();
    // (Only what's set aside to continue: the last run of a task may have finished, and mustn't start over.)
    else if (r.task === 'resume') {
      if (runner.pending()) runner.resume();
    }
    else if (r.task === 'banks') hooks.banks?.();
    else if (r.task === 'study-ahead') {
      if (!follower())
        require('./questions.cjs')
          .writeFor(libraryAsk)
          .then((x) => x.wrote && soon(2000))
          .catch((err) => console.error('Devices study-ahead', err));
    } else if (r.task === 'count-right') {
      if (!follower() && require('./questions.cjs').countRight(libraryAsk).ok) soon(2000);
    }
    // (A made class's questions, asked for on another device: written here only when this PC made the class.)
    else if (r.task === 'ownclass-items') profiles.within(profiles.home(), () => require('./mastery.cjs').serveAsk(arg));
    // (Teach isn't taken from other devices any more: a lesson runs on the device's own Claude, and the phone has none.)
    else if (r.task === 'inbox') (hooks.pollAll || precheck.pollAnnouncements)().then((ok) => ok && hooks.syncSoon(5000)).catch(() => {});
    else if (r.task === 'practice') {
      // (A set for a class on another class site is made in that site's folder: the class's id says which.)
      const { ws, id: courseId } = profiles.split(r.req?.courseId || '');
      await profiles.within(ws, async () => {
        const { id, ready } = await require('./study.cjs').request({ ...(r.req || {}), ...(r.req?.courseId ? { courseId } : {}) });
        if (ready) soon(1000);
        else runner.run('practice', id, 'manual').then(() => (soon(3000), hooks.syncSoon(3000)));
      });
    } else if (runner.TASKS[r.task] && r.task !== 'probe') (hooks.run || runner.run)(r.task, r.arg || '', 'manual').then(() => soon(3000));
    return true;
  } catch (err) {
    console.error('Devices request', err);
    return false;
  }
}

async function follow(dir) {
  const P = profiles.paths();
  const st = readJson(stateFile(), {});
  // This device's own changes first, so nothing done here is lost when the primary's copies come in.
  const mine = marksOf(st);
  writeCard(dir, mine);

  const p = primaryInfo(dir);
  let any = false;
  const shared = path.join(dir, 'classes.db');
  // The class database, once it has fully arrived (the drive may still be bringing it down).
  st.waiting = null;
  if (p?.db?.sha && p.db.sha !== st.pulledSha && p.db.sha !== st.refusedDb?.sha) {
    const size = fs.existsSync(shared) ? fs.statSync(shared).size : -1;
    if (size === p.db.size && sha(shared) === p.db.sha) {
      fs.mkdirSync(path.dirname(P.db), { recursive: true });
      // (The copy is what's checked and used, so the file can't change in between.)
      fs.copyFileSync(shared, P.db + '.tmp');
      // A class whose course code isn't a plain folder name ("BIO1010\..\..\x") would send Kea's and the engine's
      // paths out of the workspace: such a database is never taken in.
      const bad = await require('./db.cjs').badCourseCodes(P.db + '.tmp').catch(() => ['(unreadable)']);
      if (bad.length) {
        fs.rmSync(P.db + '.tmp', { force: true });
        st.refusedDb = { sha: p.db.sha, codes: bad.slice(0, 5).map((c) => String(c).slice(0, 60)), at: new Date().toISOString() };
        console.error('Devices: not taking in the class database, its course codes can’t be folder names:', st.refusedDb.codes.join(', '));
      } else {
        // The first time, this device's own database is kept aside in case it's wanted back.
        if (!st.pulledSha && fs.existsSync(P.db)) fs.copyFileSync(P.db, P.db.replace(/\.db$/, '.before-device-sync.db'));
        fs.renameSync(P.db + '.tmp', P.db);
        st.pulledSha = p.db.sha;
        st.pulledAt = new Date().toISOString();
        st.refusedDb = null;
        any = true;
      }
    } else st.waiting = { since: st.waiting?.since || new Date().toISOString(), have: Math.max(0, size), of: p.db.size };
  }
  st.pulled = st.pulled || {};
  for (const f of FILES) {
    const a = path.join(dir, 'shared', f);
    if (!fs.existsSync(a)) continue;
    const m = fs.statSync(a).mtimeMs;
    if (st.pulled[f] === m || readJson(a, undefined) === undefined) continue;
    fs.mkdirSync(path.dirname(path.join(P.dir, f)), { recursive: true });
    fs.copyFileSync(a, path.join(P.dir, f));
    st.pulled[f] = m;
    any = true;
  }
  const study = path.join(P.dir, 'study');
  const before = new Map(readJson(path.join(study, 'index.json'), []).map((e) => [e.id, e]));
  for (const d of DIRS) if (copyTree(path.join(dir, 'shared', d), path.join(P.dir, d))) any = true;
  // (Kea 0.179: the primary's maps, questions and lessons. This computer reads them and writes none of its own.)
  try {
    if (require('./librarySync.cjs').take(path.join(dir, 'shared', 'scholar'), P.workspace)) any = true;
  } catch (err) {
    console.error('Devices: taking the class library', err);
  }
  // Study sets: the primary's list, plus ones asked for here that it hasn't started yet.
  const theirs = readJson(path.join(dir, 'shared', 'study', 'index.json'), null);
  if (theirs) {
    // Sets the student made or imported belong to the device they were made on (kept in study/mine, never synced
    // over): this device's own stay, and the primary's own aren't listed here.
    const shared = theirs.filter((e) => e.source !== 'mine');
    const ids = new Set(shared.map((e) => e.id));
    // (A set from saved questions is ready here at once; it stays until the primary's copy of it arrives.)
    const waiting = [...before.values()].filter((e) => !ids.has(e.id) && (((e.status === 'making' || e.source === 'saved') && ago(e.createdAt) < 6 * 3600e3) || e.source === 'mine'));
    const list = [...shared, ...waiting];
    if (JSON.stringify(list) !== JSON.stringify([...before.values()])) {
      writeJson(path.join(study, 'index.json'), list);
      any = true;
      for (const e of shared) {
        // (A set the student asked for on this computer, only while Kea isn't in front: Kea's own sets are filed quietly.)
        if (e.status === 'ready' && before.get(e.id)?.status === 'making' && !e.auto && !e.bank && !BrowserWindow.getAllWindows().some((w) => w.isFocused()) && Notification.isSupported()) new Notification({ title: e.title, body: `${e.count} ${e.kind === 'exam' ? 'questions' : 'cards'}, ready in Study.` }).show();
      }
    }
  }
  const { PROGRESS } = require('./studyMerge.cjs');
  if (mergeStudy(Object.fromEntries(PROGRESS.map((f) => [f, readJson(path.join(dir, 'shared', 'study', f), {})])))) any = true;
  // Notebooks: the primary's, each checked against the text both last had (st.notebooks); a clash keeps both. (An older
  // primary shares none: this device's stay as they are.)
  const nb = notebookDir();
  if (nb && fs.existsSync(path.join(dir, 'shared', NOTEBOOKS))) {
    try {
      st.notebooks = st.notebooks || {};
      const r = notebookSync.pull(nb, path.join(dir, 'shared', NOTEBOOKS), st.notebooks, p?.name || 'your other computer');
      for (const c of r.copies) console.log(`Devices: notebook “${c.name}” changed here and on ${p?.name}; theirs is kept as “${c.copy}”`);
      if (r.changed) any = true;
    } catch (err) {
      console.error('Devices: notebooks from the primary', err.message);
    }
  }
  // Checkmarks: newest change wins; when checks last ran comes from the primary (so a new primary doesn't rescan today).
  const theirState = readJson(path.join(dir, 'shared', 'kea.json'), null);
  if (theirState) {
    if (hooks.applyMarks({ done: theirState.doneLog || {} })) any = true;
    const ks = hooks.readState();
    if (JSON.stringify(ks.lastRuns || {}) !== JSON.stringify(theirState.lastRuns || {})) {
      ks.lastRuns = theirState.lastRuns || {};
      hooks.writeState(ks);
    }
  }
  // (No textbooks from the primary any more: they were generated textbook chapters, and Kea has none, owner 2026-12-11.)
  if (any) {
    st.unread = readIds(false);
    // What was done here and the primary hasn't taken in yet stays done here.
    hooks.applyMarks({ ...mine, study: null });
    writeCard(dir, marksOf(st));
  }
  writeJson(stateFile(), st);
  if (any) changed();
}

// ---------- Finding classes shared by another device ----------
/** The places a Devices folder could be: every drive on this computer, plus the chosen other folder. */
function places() {
  const out = syncDrives.drives().map((d) => ({ drive: d.id, label: d.label, account: d.account, root: d.path }));
  const custom = settings.get('scholar.cloudPath', '');
  if (custom && fs.existsSync(custom)) out.push({ drive: 'custom', label: 'Your folder', account: '', root: custom });
  return out;
}

/**
 * Look in every drive for classes another device shares: each Kea/<profile>/Devices with its primary and whether its
 * classes have fully arrived. Also says what's missing when nothing is found, so the student knows what to fix.
 */
function find() {
  const found = [];
  const notes = [];
  const drives = places();
  if (!drives.length) notes.push('Nothing to look in yet. Sign in to the same Kea account as your other device (Kea cloud), or install the drive it syncs through and let it finish syncing.');
  for (const d of drives) {
    const kea = path.join(d.root, 'Kea');
    const who = d.account ? `${d.label} (${d.account})` : d.label;
    if (!fs.existsSync(kea)) {
      notes.push(`${who}: no Kea folder. If your other device uses ${d.label}, sign in here with the same account and let it finish syncing.`);
      continue;
    }
    for (const name of fs.readdirSync(kea)) {
      const pdir = path.join(kea, name);
      try {
        if (!fs.statSync(pdir).isDirectory()) continue;
      } catch {
        continue;
      }
      const dir = path.join(pdir, 'Devices');
      const p = readJson(path.join(dir, 'primary.json'), null);
      if (!p?.id) {
        if (fs.existsSync(path.join(pdir, 'PCs'))) notes.push(`${who}: “${name}” is shared by an older Kea. Update Kea on your other device and leave it open for a minute.`);
        continue;
      }
      let ready = false;
      try {
        ready = !!p.db && fs.statSync(path.join(dir, 'classes.db')).size === p.db.size;
      } catch {}
      found.push({ drive: d.drive, label: d.label, account: d.account, root: d.root, profile: name, primary: p.name, at: p.at, mine: p.id === me(), ready });
    }
  }
  return { found, notes, me: myName() };
}

/**
 * Use the classes shared in that folder on this device: Kea syncs through that drive and profile from now on and
 * follows the primary (this device's own older classes, if any, are kept aside), and the first copy is made right away.
 */
async function join({ drive, root, profile, confirmed }) {
  // Only ever on the student's say-so, after Kea named the device whose classes come in (ScansView asks).
  if (confirmed !== true) throw new Error('Kea needs you to confirm which device’s classes to use first.');
  const patch = { 'scholar.pcSync': true, 'scholar.cloud': drive };
  if (drive === 'custom') patch['scholar.cloudPath'] = root;
  // A share this device started by itself (under another drive or profile name) stops, so it doesn't keep scanning.
  const old = folder();
  if (old && path.resolve(old) !== path.resolve(root, 'Kea', profile, 'Devices') && primaryInfo(old)?.id === me()) {
    fs.rmSync(old, { recursive: true, force: true });
    try {
      if (!fs.readdirSync(path.dirname(old)).length) fs.rmdirSync(path.dirname(old));
    } catch {}
  }
  settings.set(patch);
  // The drive folder is named after the profile, so this profile takes that name.
  if (profiles.all().list.find((x) => x.id === profiles.active())?.name !== profile) profiles.rename(profiles.active(), profile);
  const dir = folder();
  if (!dir || !fs.existsSync(path.join(dir, 'primary.json'))) throw new Error('That folder isn’t there any more. Check that it’s still syncing, then try again.');
  const p = primaryInfo(dir);
  remember(p.id);
  if (p.id === me()) return { ok: true, primary: true };
  while (busy) await new Promise((r) => setTimeout(r, 200));
  await step();
  const got = readJson(stateFile(), {}).pulledSha === p.db?.sha && fs.existsSync(profiles.paths().db);
  return got ? { ok: true, from: p.name } : { ok: false, from: p.name, waiting: `Your classes from ${p.name} are still arriving. Leave Kea open; they appear by themselves.` };
}

// ---------- Running it ----------
let busy = false;
let lastRole = null;
async function step() {
  const dir = folder();
  if (!dir || busy || !hooks) return;
  busy = true;
  try {
    // (Classes another device shares, under this profile's name or another, are never joined by themselves: the
    // Devices card offers them, naming that device, and the student chooses.)
    const role = await decide(dir);
    if (role !== lastRole) {
      lastRole = role;
      changed();
    }
    if (role === 'primary') await lead(dir);
    else if (role === 'follower') await follow(dir);
  } catch (err) {
    console.error('Devices', err);
  } finally {
    busy = false;
  }
}
let timer = null;
// (School turned off: nothing more is scheduled until it is on again.)
let stopped = false;
const stop = (on = true) => ((stopped = on), on && clearTimeout(timer));
function soon(delay = 5000) {
  clearTimeout(timer);
  if (stopped) return;
  timer = setTimeout(step, delay);
}

/** Ask the primary to run something (a scan, a study set, a stop). Returns its name and whether it's on. */
function relay(req) {
  const dir = folder();
  const p = primaryInfo(dir);
  if (!dir || !p) throw new Error('No device is set to scan your classes yet.');
  writeJson(path.join(dir, 'requests', `${Date.now()}-${me()}.json`), { ...req, from: myName(), at: new Date().toISOString() });
  return { relayed: p.name, online: ago(lastOn(dir, p)) < ONLINE };
}

/**
 * Everything the Devices card shows: the drive (and its account), every device with the primary marked and whether
 * it's on, the phone, what the primary is running (for this device's progress bar), and anything needing attention.
 */
function status() {
  const d = syncDrives.drive();
  const base = { on: settings.get('scholar.pcSync', true) !== false, me: { id: me(), name: myName() }, drive: d, drives: syncDrives.drives(), choice: settings.get('scholar.cloud', 'kea-hub') };
  const dir = folder();
  if (!dir) return { ...base, role: 'alone', devices: [], primary: null, phone: null, run: null, queue: [], elsewhere: [], waiting: null };
  const p = primaryInfo(dir);
  const devices = [];
  try {
    for (const f of fs.readdirSync(path.join(dir, 'devices')).filter((x) => x.endsWith('.json'))) {
      const c = readJson(path.join(dir, 'devices', f), null);
      if (!c?.id) continue;
      const on = lastOn(dir, c);
      devices.push({ id: c.id, name: c.name, at: on, version: c.version, drive: c.drive, primary: c.id === p?.id, me: c.id === me(), online: c.id === me() || ago(on) < ONLINE });
    }
  } catch {}
  if (!devices.some((x) => x.me)) devices.push({ id: me(), name: myName(), at: new Date().toISOString(), version: app.getVersion(), drive: d ? { label: d.label, account: d.account } : null, primary: p?.id === me(), me: true, online: true });
  devices.sort((a, b) => Number(b.primary) - Number(a.primary) || Number(b.me) - Number(a.me));
  let phone = null;
  try {
    phone = { at: fs.statSync(path.join(path.dirname(dir), 'phone.json')).mtime.toISOString() };
  } catch {}
  let elsewhere = [];
  try {
    elsewhere = find().found.filter((x) => !x.mine && path.resolve(x.root, 'Kea', x.profile, 'Devices') !== path.resolve(dir));
  } catch {}
  const st = readJson(stateFile(), {});
  const role = !p ? 'alone' : p.id === me() ? 'primary' : joined(p) ? 'follower' : 'offer';
  if (role === 'offer') {
    // Another device's classes, offered by name; nothing of theirs is shown or taken in until the student says yes.
    let ready = false;
    try {
      ready = !!p.db && fs.statSync(path.join(dir, 'classes.db')).size === p.db.size;
    } catch {}
    const offer = { drive: d.id, label: d.label, account: d.account, root: d.path, profile: path.basename(path.dirname(dir)), primary: p.name, at: p.at, mine: false, ready };
    return { ...base, role, folder: path.dirname(dir), primary: { id: p.id, name: p.name, at: lastOn(dir, p), online: ago(lastOn(dir, p)) < ONLINE }, devices: [], phone: null, run: null, queue: [], pending: null, elsewhere: [], offer, waiting: null, pulledAt: null };
  }
  return { ...base, role, folder: path.dirname(dir), primary: p ? { id: p.id, name: p.name, at: lastOn(dir, p), online: p.id === me() || ago(lastOn(dir, p)) < ONLINE } : null, devices, phone, run: role === 'follower' ? p.run || null : null, queue: role === 'follower' ? p.queue || [] : [], pending: role === 'follower' ? p.pending || null : null, elsewhere, waiting: role === 'follower' ? st.waiting || null : null, pulledAt: st.pulledAt || null };
}

/** Worker mode: this copy is the primary for the student's profile while it runs their job. */
function claimHere() {
  const dir = folder();
  if (!dir) throw new Error('No sync folder.');
  fs.mkdirSync(dir, { recursive: true });
  claim(dir, me(), 'A job for your Kea account', { worker: true });
}
/** Worker mode, at the end of the job: hand the primary role back (the student's own device takes it at its next step). */
function releaseHere() {
  const dir = folder();
  const p = dir && primaryInfo(dir);
  if (!p || p.id !== me()) return;
  writeJson(path.join(dir, 'primary.json'), { ...p, at: new Date().toISOString(), run: null, queue: [], released: true });
}
/** Worker mode: leave no device card behind in the student's folder. */
function forgetHere() {
  const dir = folder();
  if (dir) fs.rmSync(path.join(dir, 'devices', `${me()}.json`), { force: true });
}

module.exports = { notebookDir, serveRequest, configure, follower, standsAside, publishes, variantRange, step, soon, relay, status, stop, mergeStudy, find, join, makePrimary, claimHere, releaseHere, forgetHere };
