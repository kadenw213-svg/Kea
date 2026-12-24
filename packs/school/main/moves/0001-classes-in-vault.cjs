// Classes live in the vault (the rebuild's Stage 9): each class becomes a project in the School workspace, with its
// assignments, rubrics, readings and the class site's pages as linked notes (classVault.cjs).
//
// The notes themselves are outside the profile (where workspaces are kept: Kea cloud or Documents), and where that is
// isn't known until Kea has read its settings. So this move does the part that belongs to the profile:
//   - a copy of every class database is taken first (the backup every move gets), so the notes can always be built
//     again from exactly what this Kea found;
//   - packs/school/vault.json is written with the class sites whose classes are to be built: { build: 'pending' }.
// School builds the notes from the class databases a few seconds after it starts (sync/live.cjs), marks the order
// done, and from then on keeps them current after every scan and sync. The class databases are only read.
// Study and mastery data are not part of this: they stay in the pack's own data folder.
'use strict';

const HOME = 'packs/school';
const SITES = `${HOME}/profiles`;
const ORDER = `${HOME}/vault.json`;
const DB = 'scholar/data/academic_sync.db';

/** The class sites that have a class database. */
const sites = (ctx) => ctx.list(SITES).filter((n) => /^[a-z0-9-]+$/.test(n) && ctx.exists(`${SITES}/${n}/${DB}`));

/** How many classes a class database holds (null: this Kea can't open it here; the count is only for the record). */
function classCount(file) {
  let db = null;
  try {
    const { DatabaseSync } = require('node:sqlite');
    db = new DatabaseSync(file, { readOnly: true });
    return Number(db.prepare("SELECT count(*) AS n FROM courses WHERE course_code != 'MESSAGES'").get().n);
  } catch {
    return null;
  } finally {
    try {
      db?.close();
    } catch {}
  }
}

module.exports = {
  id: 1,
  name: 'classes-in-vault',
  about: 'Each class becomes a project in the School workspace, with its assignments, rubrics, readings and class-site pages as linked notes. A copy of every class database is kept first.',
  touches: (ctx) => [ORDER, ...sites(ctx).map((s) => `${SITES}/${s}/${DB}`)],
  run(ctx) {
    const list = sites(ctx);
    const classes = {};
    for (const s of list) classes[s] = classCount(ctx.path(`${SITES}/${s}/${DB}`));
    // (No class site yet: nothing to build, and nothing is written. School builds a class's notes when it is first scanned.)
    if (!list.length) return { sites: [], classes };
    ctx.writeJson(ORDER, { v: 1, build: 'pending', sites: list, asked: new Date().toISOString() });
    return { sites: list, classes };
  }
};
