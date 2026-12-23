'use strict';
// Classes the student moved to Past classes themselves (Kea 0.166, owner 2026-12-12: "archive them and add them to past
// classes"). Archived is like withdrawn for everything that looks ahead (no upcoming work, guides, reminders, Missing,
// Study or class checks from the day it was archived) and like an ended class for the list: it shows under Past classes
// with all its work, grades and files, until the student moves it back or deletes it. Kept in the profile's
// archived.json ({ log: { courseId: { at, on } } }), which syncs with the profile like withdrawn.json.
const fs = require('fs');
const path = require('path');

const FILE = 'archived.json';
const file = (dir) => path.join(dir, FILE);

function read(dir) {
  try {
    const v = JSON.parse(fs.readFileSync(file(dir), 'utf8'));
    return v && typeof v.log === 'object' && v.log ? v : { log: {} };
  } catch {
    return { log: {} };
  }
}
function write(dir, v) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file(dir) + '.tmp', JSON.stringify(v, null, 1));
  fs.renameSync(file(dir) + '.tmp', file(dir));
}
/** The classes archived now: Map courseId → { at, by: 'archived' } (the same shape as withdrawn.cjs active). */
function active(dir) {
  const out = new Map();
  for (const [id, e] of Object.entries(read(dir).log)) if (e && e.on) out.set(id, { at: String(e.at || ''), by: 'archived' });
  return out;
}
/** Archive a class (on) or move it back (off). */
function set(dir, courseId, on, now = new Date()) {
  const v = read(dir);
  const was = v.log[courseId];
  if (!!was?.on === !!on) return v;
  v.log[courseId] = { at: on ? now.toISOString() : was?.at || now.toISOString(), on: !!on, ...(on ? {} : { back: now.toISOString() }) };
  write(dir, v);
  return v;
}

module.exports = { FILE, read, active, set };
