// Pipelines become folders (the rebuild's Stage 12): each older pipeline, a "<name>.keaflow" file of steps on a
// canvas run by Kea's step engine, becomes a folder with its instructions, what starts it and a short description
// (packs/pipelines/main/folder.cjs), run as background jobs.
//
// The pipelines themselves are outside the profile (in each workspace's Pipelines folder, Kea cloud or Documents),
// and where that is isn't known until Kea has read its settings. So this move does the part that belongs to the
// profile: it leaves the order packs/pipelines/convert.json, with the pipelines whose triggers were on. A few
// seconds after Pipelines starts it converts every older pipeline it finds (main/old.cjs), moves each older file
// with what was kept beside it into the profile's backups/<day>/pipelines-0001-pipeline-folders/, and marks the
// order done with what it did. A converted pipeline waits for the person's approval; one that was on turns back on
// with it. A file that can't be converted stays exactly where it is.
'use strict';

const ORDER = 'packs/pipelines/convert.json';

module.exports = {
  id: 1,
  name: 'pipeline-folders',
  about: 'Each older pipeline (a .keaflow file of steps) becomes a pipeline folder with its instructions. The older file is kept in the backups.',
  touches: () => [ORDER],
  run(ctx) {
    // (Which pipelines started by themselves, read from the trigger service's own file: only read, never changed here.)
    const reg = ctx.readJson('pipeline-triggers.json', null);
    const all = Object.values((reg && reg.pipelines) || {}).filter((p) => p && typeof p.path === 'string' && /\.keaflow$/i.test(p.path));
    const on = all.filter((p) => p.active).map((p) => p.path);
    ctx.writeJson(ORDER, { v: 1, state: 'pending', asked: new Date().toISOString(), on, files: all.map((p) => p.path) });
    return { known: all.length, on: on.length };
  }
};
