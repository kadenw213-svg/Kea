// Builds Kea-Setup.exe and the file the service's updater reads, kea-update.json, into
// %LOCALAPPDATA%\KeaBuild\kea (KEA_BUILD_DIR replaces it). A release is those two files on a GitHub release.
// Never latest.yml: the Kea desktop app from before looks for that name in this repository.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const out = process.env.KEA_BUILD_DIR || path.join(process.env.LOCALAPPDATA, 'KeaBuild', 'kea');
const { version } = require('../package.json');

execFileSync(process.execPath, [path.join(__dirname, 'snapshot.cjs'), '--check'], { stdio: 'inherit' });
execFileSync(process.execPath, [path.join(root, 'node_modules', 'electron-builder', 'cli.js'), '--win', '--publish', 'never', `-c.directories.output=${out}`], { cwd: root, stdio: 'inherit' });

const exe = path.join(out, 'Kea-Setup.exe');
const sha512 = crypto.createHash('sha512').update(fs.readFileSync(exe)).digest('base64');
fs.writeFileSync(path.join(out, 'kea-update.json'), `${JSON.stringify({ version, file: 'Kea-Setup.exe', sha512, size: fs.statSync(exe).size }, null, 1)}\n`);
for (const f of fs.readdirSync(out)) if (/^latest.*\.yml$/.test(f)) fs.rmSync(path.join(out, f));
console.log(`\n${exe}\n${path.join(out, 'kea-update.json')} (version ${version})`);
