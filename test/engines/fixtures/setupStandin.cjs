// For the walk with pictures of Kea connecting an AI program in the real app (a development copy only):
// KEA_SETUP_STANDIN names this file, and electron/core/engine/setup.cjs takes its deps() in place of the real
// downloads, programs and status checks. Nothing real: the downloads are test/engines/standins/downloads.cjs, the
// programs' sign-in is test/engines/standins/fakeSignIn.cjs, the maker's site and the mailbox are
// test/connect/fixtures/fakeService.cjs. With KEA_CONNECT_STANDIN=test/connect/fixtures/standinEngine.cjs no AI runs.
//   SETUP_STANDIN_PLAN=free   the stand-in account has no paid plan (the card ends on "a plan is needed")
//   SETUP_STANDIN_SLOW=<ms>   a pause at each step, so a picture can be taken of it
'use strict';
const fs = require('fs');
const path = require('path');
const repo = path.resolve(__dirname, '../../..');
const R = (p) => require(path.join(repo, p));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const slow = () => sleep(Number(process.env.SETUP_STANDIN_SLOW) || 0);

function deps() {
  const { app } = require('electron');
  const I = R('electron/core/engine/install.cjs');
  const stateFile = (id) => path.join(app.getPath('userData'), `standin-${id}.json`);
  const signedIn = (id) => {
    try {
      return JSON.parse(fs.readFileSync(stateFile(id), 'utf8'));
    } catch {
      return { loggedIn: false };
    }
  };
  let inst = null;
  let site = null;
  const ready = (async () => {
    let email = 'sam@example.test';
    try {
      email = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'hub-account.json'), 'utf8')).email || email;
    } catch {}
    const downloads = await R('test/engines/standins/downloads.cjs').start();
    site = await R('test/connect/fixtures/fakeService.cjs').start({ vendorUsers: { [email]: { plan: process.env.SETUP_STANDIN_PLAN || 'pro' } } });
    process.env.KEA_CONNECT_FAKE_SITE = site.base;
    process.env.KEA_FAKE_MAIL_CODES = `${site.base}/debug/mail`;
    process.env.KEA_BROWSER_ALLOW_LOCAL = '1';
    inst = I.create({ dir: I.dir(), sources: downloads.sources, allowLocal: true, fetch: (u, o) => fetch(u, o), run: async () => ({ code: 0, out: '1.0.0' }), tries: 2, wait: 10 });
  })();
  const status = async (id) => {
    await ready;
    const s = signedIn(id);
    return { installed: !!inst.own(id), loggedIn: !!inst.own(id) && !!s.loggedIn, account: s.email || '', plan: s.plan || '', method: '', version: (inst.own(id) || {}).version || '', help: '' };
  };
  // (What the picker and the chat ask: the same stand-in answer.)
  for (const [id, file] of [['claude-code', 'claudeCodeEngine.cjs'], ['codex', 'codexEngine.cjs'], ['gemini-cli', 'geminiEngine.cjs'], ['antigravity', 'antigravityEngine.cjs']]) R(`electron/core/engine/${file}`).status = () => status(id);
  return {
    install: {
      ...I,
      own: (id) => (inst ? inst.own(id) : null),
      async install(id, o = {}) {
        await ready;
        return inst.install(id, {
          ...o,
          onProgress: (p) => {
            o.onProgress && o.onProgress(p);
          }
        }).then(async (r) => (await slow(), r));
      }
    },
    async program(id) {
      await ready;
      await slow();
      if (!inst.own(id)) return null;
      return { cmd: [process.execPath, path.join(repo, 'test/engines/standins/fakeSignIn.cjs'), id === 'codex' ? 'codex' : 'claude'], env: { ELECTRON_RUN_AS_NODE: '1', FAKE_VENDOR: site.base, FAKE_STATE: stateFile(id), FAKE_OPENED: path.join(app.getPath('userData'), `standin-${id}-opened.txt`) } };
    },
    status,
    account: () => {
      try {
        const a = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'hub-account.json'), 'utf8'));
        return { email: a.email, name: a.name || '', signedIn: true };
      } catch {
        return { email: 'sam@example.test', name: 'Sam Rivera', signedIn: true };
      }
    }
  };
}

module.exports = { deps };
