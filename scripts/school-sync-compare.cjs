// The side-by-side check of School's class sync against the scan engine's class database, on a profile's own files.
// Nothing is fetched and nothing in the profile is written: it reads the class databases, the class site's answers
// the daily check saved, and the class sync's snapshots (packs/school/main/sync/sideBySide.cjs).
//
//   node scripts/school-sync-compare.cjs --profile "<a Kea profile folder>" [--out report.txt] [--json report.json] [--no-documents]
//
// Without --profile it reads this PC's own Kea profile (%APPDATA%\Kea), which is what the owner runs to decide
// whether the scan engine can go. A profile from before Kea 0.196 keeps its class sites in profiles\: both are read.
// Exit code: 0 every compared class matches, 1 one doesn't (or none could be compared), 2 it couldn't run.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : '';
};
const profile = path.resolve(arg('--profile') || path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Kea'));

(async () => {
  if (!fs.existsSync(profile)) throw new Error(`There is no folder ${profile}.`);
  const side = require('../packs/school/main/sync/sideBySide.cjs');
  const o = { documents: !args.includes('--no-documents') };
  let r = await side.compareProfile(profile, o);
  // (A profile from before the packs: its class sites are in profiles\.)
  if (!r.sites.length && fs.existsSync(path.join(profile, 'profiles'))) {
    const sites = [];
    for (const e of fs.readdirSync(path.join(profile, 'profiles'), { withFileTypes: true })) if (e.isDirectory() && fs.existsSync(path.join(profile, 'profiles', e.name, 'scholar', 'data', 'academic_sync.db'))) sites.push(await side.compareSite(path.join(profile, 'profiles', e.name), o));
    r = { sites, text: side.words(sites) };
  }
  const text = `Class sync against the class database\nProfile: ${profile}\n${new Date().toISOString()}\n\n${r.text}\n`;
  process.stdout.write(text);
  if (arg('--out')) fs.writeFileSync(path.resolve(arg('--out')), text);
  if (arg('--json')) fs.writeFileSync(path.resolve(arg('--json')), JSON.stringify(r.sites, null, 1));
  const compared = r.sites.flatMap((s) => s.classes).filter((c) => c.source !== 'none');
  process.exit(compared.length && compared.every((c) => c.result.ready) ? 0 : 1);
})().catch((e) => {
  console.error(String(e?.message || e));
  process.exit(2);
});
