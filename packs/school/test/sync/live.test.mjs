// The class sync as it runs in Kea (packs/school/main/sync/live.cjs), on the stored School profile with a recorded
// class site standing in for the class-site browser: a signed-in site is synced through its adapter and the class's
// notes are built; a site that isn't signed in is left alone (never a sign-in window from a background job); a
// follower device and a shared-Claude worker never sync.
//   node --test packs/school/test/sync/live.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { missing, openProfile } from '../../../../test/profileFixture.mjs';

const require = createRequire(import.meta.url);
const electron = require('../../../../test/worker/electronStub.cjs');
const R = require('./recorded.cjs');

test('a signed-in class site is read into snapshots and the class’s notes; nothing changed means nothing written', { skip: missing('school') }, async () => {
  const p = openProfile('school');
  try {
    electron._paths.userData = p.profile;
    electron._paths.appData = p.profile;
    fs.writeFileSync(path.join(p.profile, 'settings.json'), JSON.stringify({ 'scholar.cloud': 'off', 'scholar.pcSync': false, 'privacy.shareUsage': false }));
    require('../../../../electron/core/dataMoves.cjs').run({ profile: p.profile, app: 'test' });
    const { createVault } = require('../../../../electron/core/vault/vault.cjs');
    const ladder = require('../../../../electron/core/logins/ladder.cjs');
    const live = require('../../main/sync/live.cjs');
    const profiles = require('../../main/profiles.cjs');
    const home = path.join(p.dir, 'vault-home');
    const school = path.join(home, 'School');
    fs.mkdirSync(school, { recursive: true });
    const site = R.d2l();
    let signedIn = true;
    let follower = false;
    let worker = false;
    const d = live._test.deps;
    d.browser = () => ({
      schoolInfo: () => ({ home: R.HOME, host: 'classes.example.edu', platform: 'd2l' }),
      status: async () => ({ setUp: true, signedIn }),
      getJson: (rel) => site.t.getJson(rel),
      open: async (url) => {
        const page = await site.t.open(url);
        return page ? { ...page, links: [] } : null;
      },
      isClassSite: (url) => String(url).startsWith('https://classes.example.edu/')
    });
    d.db = () => ({ watchList: async () => [{ code: 'BIO1112', ou: 100001 }], courses: async () => [] });
    d.devices = () => ({ follower: () => follower });
    d.remote = () => ({ active: () => worker });
    d.guides = () => ({});
    d.vault = () => createVault({ root: home });
    d.schoolDir = () => school;
    d.ladder = () => ladder;
    const state = () => JSON.parse(fs.readFileSync(path.join(p.profile, 'packs', 'school', 'vault.json'), 'utf8'));
    assert.equal(state().build, 'pending');

    // The notes from the class database alone (School's start).
    const built = await live.buildVault();
    assert.deepEqual([built.classes.length, built.notes], [3, 6]);
    assert.equal(state().build, 'done');

    const first = await live.syncNow();
    assert.deepEqual(first.skipped, []);
    assert.deepEqual(first.sites.map((s) => [s.site, s.adapter, s.classes.map((c) => [c.code, c.wrote])]), [['school', 'd2l', [['BIO1112', true]]]]);
    const snap = path.join(profiles.paths('school').dir, 'sync', 'BIO1112.json');
    assert.ok(fs.existsSync(snap));
    assert.ok(snap.startsWith(path.join(p.profile, 'packs', 'school')), 'the snapshot is in the pack’s own folder');
    // The sync's finds joined the class's notes.
    const notes = path.join(school, 'BIO1112', '.kea-vault', 'notes');
    assert.ok(fs.readdirSync(path.join(notes, 'assignments')).some((f) => /^lab-report-1/.test(f)));
    assert.ok(fs.existsSync(path.join(notes, 'rubrics')));
    assert.ok(live.status().synced);

    const text = fs.readFileSync(snap, 'utf8');
    const asked = site.t.opened.length;
    const second = await live.syncNow();
    assert.deepEqual(second.sites[0].classes.map((c) => [c.wrote, c.changed]), [[false, false]]);
    assert.equal(fs.readFileSync(snap, 'utf8'), text);
    assert.equal(site.t.opened.length, asked, 'no page was opened again');

    signedIn = false;
    assert.deepEqual((await live.syncNow()).skipped, [{ site: 'school', why: 'not signed in' }]);
    signedIn = true;
    follower = true;
    assert.deepEqual(await live.syncNow(), { sites: [], skipped: [{ site: '*', why: 'another device is the primary' }] });
    follower = false;
    worker = true;
    assert.deepEqual(await live.syncNow(), { sites: [], skipped: [] });
  } finally {
    p.close();
  }
});
