// Moving an organization to another PC (docs/contracts/stage13.md, section 5): its owner exports it to one file here
// and imports that file in Kea on the other PC. The file holds the organization's database, its keys and the payroll
// vault (still sealed with its passphrase), each with its hash, so a damaged or cut-off file is refused whole.
// After an export that moves it, the folder here is renamed (never deleted) so two PCs don't run the same
// organization; an import refuses an organization this PC already has.
// No Electron in here: the tests run it as it is.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');

const KIND = 'kea-organization';
const FILES = ['org.db', 'org-data.key', 'identity.pem', 'payroll/payroll-vault.db'];
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const fail = (m) => { throw Object.assign(new Error(m), { status: 400 }); };

/** A whole, consistent copy of a database that may be open (its -wal folded in). */
function snapshot(file, tmpDir) {
  const { DatabaseSync } = require('node:sqlite');
  const out = path.join(tmpDir, `${crypto.randomBytes(6).toString('hex')}.db`);
  const db = new DatabaseSync(file, { readOnly: true });
  try { db.exec(`VACUUM INTO '${out.replace(/'/g, "''")}'`); } finally { db.close(); }
  const buf = fs.readFileSync(out);
  fs.rmSync(out, { force: true });
  return buf;
}

/**
 * Writes the organization to `file`. `vaults`: so Payroll is closed first. `move`: the organization stops running
 * here afterwards (its folder renamed "<id>.moved-<date>"), and `relay` tells the Kea account server it left this PC.
 */
async function exportOrg({ host, vaults = null, relay = null, now = () => Date.now() }, orgId, file, { move = false } = {}) {
  const o = host.org(orgId);
  const folder = o.folder;
  const name = o.row().name;
  await vaults?.forget(orgId);
  const tmp = fs.mkdtempSync(path.join(path.dirname(folder), '_export-'));
  try {
    const zip = new JSZip();
    const manifest = { kind: KIND, v: 1, orgId, name, exportedAt: new Date(now()).toISOString(), files: {} };
    for (const rel of FILES) {
      const src = path.join(folder, rel);
      if (!fs.existsSync(src)) continue;
      const buf = rel.endsWith('.db') ? snapshot(src, tmp) : fs.readFileSync(src);
      manifest.files[rel] = { sha256: sha(buf), bytes: buf.length };
      zip.file(rel, buf);
    }
    zip.file('manifest.json', JSON.stringify(manifest, null, 1));
    const data = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    fs.writeFileSync(file, data);
    // (Read back: the file on disk is the one that was meant.)
    await readExport(file);
    let moved = null;
    if (move) {
      await host.closeOrg(orgId);
      moved = `${folder}.moved-${new Date(now()).toISOString().slice(0, 10)}-${crypto.randomBytes(3).toString('hex')}`;
      fs.renameSync(folder, moved);
      await relay?.remove(orgId);
    }
    return { file, orgId, name, bytes: data.length, moved };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** The manifest and the files of an export, checked against their hashes. */
async function readExport(file) {
  let zip;
  try { zip = await JSZip.loadAsync(fs.readFileSync(file)); } catch { fail('That file isn’t an organization exported from Kea.'); }
  let manifest;
  try { manifest = JSON.parse(await zip.file('manifest.json').async('string')); } catch { fail('That file isn’t an organization exported from Kea.'); }
  if (manifest?.kind !== KIND || manifest.v !== 1 || !/^[\w-]{6,64}$/.test(String(manifest.orgId)) || !manifest.files?.['org.db']) fail('That file isn’t an organization exported from Kea.');
  const files = {};
  for (const [rel, want] of Object.entries(manifest.files)) {
    if (!FILES.includes(rel)) fail('That file has something in it Kea doesn’t expect, so nothing was brought in.');
    const buf = await zip.file(rel)?.async('nodebuffer');
    if (!buf || sha(buf) !== want.sha256) fail('That file is damaged or incomplete, so nothing was brought in. Export it again.');
    files[rel] = buf;
  }
  return { manifest, files };
}

/** Brings an exported organization onto this PC. Refused when it is already here. */
async function importOrg({ host, relay = null }, file) {
  const { manifest, files } = await readExport(file);
  if (host.has(manifest.orgId)) fail(`${manifest.name} is already on this computer.`);
  const dest = path.join(host.dir, manifest.orgId);
  if (fs.existsSync(dest)) fail(`A folder for ${manifest.name} is already here (${dest}). Move it away first.`);
  const tmp = path.join(host.dir, `_import-${crypto.randomBytes(6).toString('hex')}`);
  try {
    for (const [rel, buf] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
      fs.writeFileSync(path.join(tmp, rel), buf, { mode: 0o600 });
    }
    fs.renameSync(tmp, dest);
  } catch (e) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw e;
  }
  let id;
  try { id = host.openFolder(dest); } catch (e) { fs.renameSync(dest, `${dest}.not-imported-${crypto.randomBytes(3).toString('hex')}`); throw e; }
  relay?.wake();
  return { orgId: id, name: manifest.name, payroll: !!files['payroll/payroll-vault.db'] };
}

module.exports = { exportOrg, importOrg, readExport };
