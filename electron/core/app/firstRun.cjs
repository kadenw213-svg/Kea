// The first start of a Kea that was installed for one thing ("Kea for School"): the same app, with that pack on and
// its own workspace, so its setup, shown first. Which pack comes from how this Kea was started or built:
//   --for=<pack id>  on the command line (the "Kea for School" shortcut and installer pass --for=school);
//   KEA_FOR          the same, from the environment;
//   "for"            in electron/buildConfig.json, for a build made for it.
// Only on a profile's first start with it: the choice is written to the settings once (firstRun.done), the window
// opens that workspace once (firstRun.open, cleared by the window), and from then on Kea starts as the person left
// it. The core names no pack: any pack's id works.
'use strict';
const fs = require('fs');
const path = require('path');

const ID = /^[a-z][a-z0-9-]{0,40}$/;
/** The pack this Kea is for, or ''. */
function wanted({ argv = process.argv, env = process.env, buildFile = path.join(__dirname, '..', '..', 'buildConfig.json') } = {}) {
  const arg = (argv.find((a) => /^--for=/.test(String(a))) || '').slice(6);
  let built = '';
  try {
    built = String(JSON.parse(fs.readFileSync(buildFile, 'utf8')).for || '');
  } catch {}
  const id = String(arg || env.KEA_FOR || built || '').trim().toLowerCase();
  return ID.test(id) ? id : '';
}

/**
 * Before the packs start. `o`: { settings: { get, set }, has(id) → whether that pack is in this Kea, ...wanted's }.
 * → the pack it set up for, or '' (nothing asked for, already done once, or no such pack).
 */
function apply(o) {
  const id = wanted(o);
  if (!id || o.settings.get('firstRun.done', false) === true) return '';
  if (!o.has(id)) return '';
  o.settings.set({ [`packs.${id}.on`]: true, 'firstRun.open': id, 'firstRun.done': true });
  return id;
}

module.exports = { wanted, apply };
