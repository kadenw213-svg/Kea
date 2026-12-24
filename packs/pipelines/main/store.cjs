// What the Pipelines pack keeps in its own folder of the profile (packs/pipelines/), beside the runs (run.cjs):
//   approved.json   which pipelines the person approved, by id: the hash of what they approved (folder.cjs hashOf).
//                   Kept here and not in the pipeline's folder, so nothing that can write a file there (the AI, a
//                   sync from another PC) can approve a pipeline or loosen what was approved.
//   known.json      pipeline folders outside the places Kea looks by itself (a project folder, one sent from another
//                   PC), so the dashboard lists them too; what Kea should tell the person about a pipeline (notes),
//                   and which pipelines turn their triggers back on once approved again.
//   convert.json    the order data move 1 left: bring the older pipelines over (index.cjs bringOver).
// No Electron.
'use strict';
const fs = require('fs');
const path = require('path');
const F = require('./folder.cjs');

function createStore({ dir, log = () => {} }) {
  const file = (name) => path.join(dir, name);
  const readJson = (name, fallback) => {
    try {
      const v = JSON.parse(fs.readFileSync(file(name), 'utf8'));
      return v && typeof v === 'object' ? v : fallback;
    } catch {
      return fallback;
    }
  };
  const writeJson = (name, value) => {
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(`${file(name)}.tmp`, JSON.stringify(value, null, 1));
      fs.renameSync(`${file(name)}.tmp`, file(name));
    } catch (e) {
      log('pipelines', `${name} couldn’t be saved:`, String(e?.message || e));
    }
  };
  let approved = readJson('approved.json', {});
  let known = readJson('known.json', {});
  known.dirs = Array.isArray(known.dirs) ? known.dirs.filter((d) => typeof d === 'string') : [];
  known.notes = known.notes && typeof known.notes === 'object' ? known.notes : {};
  known.resume = known.resume && typeof known.resume === 'object' ? known.resume : {};
  const saveKnown = () => writeJson('known.json', known);
  const key = (d) => path.resolve(String(d)).toLowerCase();

  return {
    // ---------- Approval ----------
    /** Approved as it is now. */
    isApproved: (p) => !!approved[p.id] && approved[p.id].hash === F.hashOf(p),
    /** Approved at some time (it was changed since, when isApproved says no). */
    everApproved: (p) => !!approved[p.id],
    approvedHash: (id) => approved[id]?.hash || '',
    approve(p) {
      approved[p.id] = { hash: F.hashOf(p), at: new Date().toISOString(), name: p.name };
      writeJson('approved.json', approved);
      delete known.notes[p.id];
      saveKnown();
    },

    // ---------- Which pipelines there are ----------
    /** Every pipeline folder: under the given folders, and the ones known from elsewhere that are still there. */
    all(roots) {
      const seen = new Map();
      for (const r of roots) for (const d of F.find(r)) seen.set(key(d), d);
      let dropped = false;
      for (const d of [...known.dirs]) {
        if (seen.has(key(d))) continue;
        if (F.isPipeline(d)) seen.set(key(d), d);
        else if (!fs.existsSync(path.dirname(d))) continue; // (a drive that isn't plugged in: kept)
        else {
          known.dirs = known.dirs.filter((x) => x !== d);
          dropped = true;
        }
      }
      if (dropped) saveKnown();
      return [...seen.values()];
    },
    know(d) {
      if (known.dirs.some((x) => key(x) === key(d))) return;
      known.dirs.push(path.resolve(String(d)));
      saveKnown();
    },
    moved(from, to) {
      known.dirs = [...known.dirs.filter((x) => key(x) !== key(from)), path.resolve(String(to))];
      saveKnown();
    },
    forget(d, id) {
      known.dirs = known.dirs.filter((x) => key(x) !== key(d));
      if (id) {
        delete known.notes[id];
        delete known.resume[id];
        delete approved[id];
        writeJson('approved.json', approved);
      }
      saveKnown();
    },

    // ---------- What the person should know about a pipeline (shown on its map until they approve it) ----------
    note(id, lines) {
      known.notes[id] = (Array.isArray(lines) ? lines : [lines]).map((l) => String(l)).filter(Boolean).slice(0, 8);
      saveKnown();
    },
    notesOf: (id) => known.notes[id] || [],
    /** Whether a pipeline's triggers come back on with its next approval (get), or setting that (true / false). */
    resumeAfterApproval(id, set) {
      if (set === undefined) return !!known.resume[id];
      if (set) known.resume[id] = true;
      else delete known.resume[id];
      saveKnown();
      return !!set;
    },

    // ---------- The older pipelines ----------
    order: () => readJson('convert.json', null),
    orderDone(result) {
      writeJson('convert.json', { ...(readJson('convert.json', {}) || {}), state: 'done', ...result });
    }
  };
}

module.exports = { createStore };
