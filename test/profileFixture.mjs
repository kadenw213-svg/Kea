// Stored profiles from released Keas, for testing data moves on real shapes of data (stand-in data, no real person's).
//
// They are kept outside the repo, in KEA_FIXTURES_DIR (scripts/test.cjs sets it to %LOCALAPPDATA%\KeaBuild\fixtures
// when that folder is there). Each is a folder:
//   <name>/complete        marks a whole copy
//   <name>/fixture.json    which Kea made it, when, and what is in it
//   <name>/profile/        the profile folder (what KEA_USERDATA points at)
//   <name>/spaces/         the workspaces folder (what KEA_SPACES_HOME points at), when it has one
//
// A test never works on the stored copy: openProfile() gives it a copy of its own in the temp folder.
//
//   import { missing, openProfile } from '../profileFixture.mjs';
//   test('…', { skip: missing('school') }, () => {
//     const p = openProfile('school');
//     try { … p.profile … } finally { p.close(); }
//   });
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

/** The stored profiles, by the short name tests use. */
export const FIXTURES = {
  /** Kea 0.195 with School in use: two classes from a class site and one made class, study sets, lessons, mastery. */
  school: 'kea-0.195-school',
  /** Kea 0.195 with workspaces, pipelines (one with a trigger), document chats, notes, and a Work organization. */
  work: 'kea-0.195-spaces-work'
};

const home = () => process.env.KEA_FIXTURES_DIR || '';

/** The stored copy's folder, or null when it isn't on this PC. */
export function fixtureDir(name) {
  const folder = FIXTURES[name] || name;
  const dir = home() ? path.join(home(), folder) : '';
  return dir && fs.existsSync(path.join(dir, 'complete')) && fs.existsSync(path.join(dir, 'profile')) ? dir : null;
}

/** false when the stored profile is here; else why not, as a test's skip reason. */
export function missing(name) {
  if (fixtureDir(name)) return false;
  const folder = FIXTURES[name] || name;
  return home() ? `KEA_FIXTURES_DIR (${home()}) has no ${folder}` : `KEA_FIXTURES_DIR isn't set (the stored profile ${folder})`;
}

/** What fixture.json says about a stored profile. */
export const about = (name) => JSON.parse(fs.readFileSync(path.join(fixtureDir(name), 'fixture.json'), 'utf8'));

/**
 * A copy of a stored profile to work on: { profile, spaces, dir, env, close() }.
 * `env`: what to give a Kea started on it (KEA_USERDATA, KEA_SPACES_HOME). close() deletes the copy.
 */
export function openProfile(name) {
  const from = fixtureDir(name);
  if (!from) throw new Error(missing(name));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `kea-profile-${FIXTURES[name] || name}-`));
  fs.cpSync(from, dir, { recursive: true, preserveTimestamps: true });
  const profile = path.join(dir, 'profile');
  const spaces = path.join(dir, 'spaces');
  return {
    dir,
    profile,
    spaces,
    env: { KEA_USERDATA: profile, ...(fs.existsSync(spaces) ? { KEA_SPACES_HOME: spaces } : {}) },
    close: () => fs.rmSync(dir, { recursive: true, force: true })
  };
}

/** Every file under a folder with a hash of what's in it: Map of 'a/b.json' → sha1. `skip(rel)` leaves paths out. */
export function snapshot(dir, skip = () => false) {
  const out = new Map();
  const walk = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (skip(r)) continue;
      if (e.isDirectory()) walk(path.join(d, e.name), r);
      else out.set(r, crypto.createHash('sha1').update(fs.readFileSync(path.join(d, e.name))).digest('hex'));
    }
  };
  walk(dir, '');
  return out;
}

/** What differs between two snapshots: { added, removed, changed } (sorted paths). */
export function changes(before, after) {
  const added = [...after.keys()].filter((k) => !before.has(k)).sort();
  const removed = [...before.keys()].filter((k) => !after.has(k)).sort();
  const changed = [...after.keys()].filter((k) => before.has(k) && before.get(k) !== after.get(k)).sort();
  return { added, removed, changed };
}
