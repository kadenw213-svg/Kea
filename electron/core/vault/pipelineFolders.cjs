// Where pipelines are on this PC, as far as the core has to know (the Pipelines pack owns what a pipeline is:
// packs/pipelines/main/folder.cjs). A pipeline is a folder with a "pipeline.keapipe" file in it. The core needs:
//   - the pipelines folder outside every workspace (also where the AI choices file travels, engine/aiChoices.cjs);
//   - the pipelines under a folder that is being renamed or moved, so their triggers follow;
//   - a clean name for a workspace or folder.
'use strict';
const fs = require('fs');
const path = require('path');

const FILE = 'pipeline.keapipe';
const BAD_NAME = /[\\/:*?"<>|\x00-\x1f]/;

/** The pipelines folder outside every workspace (made when missing): the one chosen in Settings, Kea cloud › Pipelines, or Documents. */
function baseRoot() {
  const settings = require('../settings.cjs');
  const set = String(settings.get('pipelines.folder', '') || '').trim();
  let dir = '';
  if (set) {
    const biz = require('../tools/builtin/biz.cjs');
    dir = biz.resolvePlace(set, biz.placesHere()).path;
  } else {
    try {
      const kc = require('../account/keaCloud.cjs');
      if (kc.enabled()) dir = path.join(kc.root(), 'Pipelines');
    } catch {}
    if (!dir) dir = path.join(require('electron').app.getPath('documents'), 'Kea pipelines');
  }
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** A folder or workspace name the person typed, checked: the clean name, or throws in plain words. */
function cleanName(name, what = 'folder') {
  const n = String(name ?? '').trim().replace(/\s+/g, ' ');
  if (!n) throw new Error(`Give the ${what} a name.`);
  if (n.length > 80) throw new Error(`That ${what} name is too long (80 characters at most).`);
  if (BAD_NAME.test(n) || /^\.+$/.test(n) || /[. ]$/.test(n)) throw new Error(`A ${what} name can’t have any of \\ / : * ? " < > | in it, or end with a dot.`);
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(n)) throw new Error(`Windows doesn’t allow “${n}” as a name.`);
  return n;
}

/** Whether a folder is a pipeline. */
const isPipeline = (dir) => {
  try {
    return fs.statSync(path.join(dir, FILE)).isFile();
  } catch {
    return false;
  }
};

/** The description file of every pipeline in or under a folder (the folder itself too). Hidden folders are skipped. */
function listPipelines(dir, depth = 6) {
  const out = [];
  const walk = (d, left) => {
    if (isPipeline(d)) return void out.push(path.join(d, FILE));
    if (left <= 0) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) if (e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules') walk(path.join(d, e.name), left - 1);
  };
  try {
    walk(dir, depth);
  } catch {}
  return out;
}

/** A pipeline's description file moved (its folder, or a folder above it, was renamed or moved): its triggers follow. */
function notifyMoved(from, to) {
  try {
    require('../jobs/pipelineTriggers.cjs').moved(from, to);
  } catch {}
}

module.exports = { FILE, baseRoot, cleanName, isPipeline, listPipelines, notifyMoved };
