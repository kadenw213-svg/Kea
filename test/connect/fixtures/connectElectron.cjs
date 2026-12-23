// Runs in Electron (not plain Node): the connect flow against the local stand-in service (fakeService.cjs), in real
// Kea browser windows, with the stand-in engine (standinEngine.cjs, no AI) and this file playing the person for the
// few things only a person does (a code, the "prove you're human" check, Allow). One JSON line per scenario
// ("@@ {...}"). Used by test/connect/connect-electron.test.mjs:
//   node_modules\electron\dist\electron.exe test\connect\fixtures\connectElectron.cjs <scenario …>
// Scenarios:
//   signup   no account, no saved sign-in: Kea makes the account (asks only for the email), the person types the
//            emailed code and does the check, Kea makes the key and saves it. Then `signin`: signed out, connect
//            again; Kea signs in from the vault by itself and makes a new key.
//   typed    an account the person has, not in the vault: they sign in once in the window; Kea keeps it.
//   paid     the engine tries the paid plan: refused; the run ends with plain words. Then the window is shut by the
//            person mid-run, and a run is stopped.
//   ownai    on Kea's included AI the agentic run doesn't start (it needs the person's own AI).
//   oauth    a sign-in provider's consent page in a Kea window: Kea signs in from the vault, the person presses Allow.
//   mcp      credentials.cjs's IPC handlers keep answering (a plain smoke check of the rewired sign-in path).
// CONNECT_SHOTS=<folder>: a picture of the window at each step. A throwaway userData folder in the temp folder.
'use strict';
const { app, BrowserWindow, session } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-connect-'));
app.setPath('userData', userData);
process.env.KEA_SPACES_HOME = path.join(userData, 'spaces');
process.env.KEA_BROWSER_ALLOW_LOCAL = '1';
process.env.CONNECT_TRANSCRIPT = path.join(userData, 'transcript.jsonl');
const repo = path.resolve(__dirname, '../../..');
const out = (o) => process.stdout.write(`@@ ${JSON.stringify(o)}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shotsDir = process.env.CONNECT_SHOTS || '';
const EMAIL = 'sam@example.test';

app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const want = process.argv.slice(2).filter((a) => !a.startsWith('-') && !a.endsWith('.cjs'));
  const on = (s) => want.includes(s);
  const site = await require('./fakeService.cjs').start({
    users: on('typed') ? { 'pat@example.test': { name: 'Pat', password: 'pat-own-password-1', verified: true, human: true } } : {},
    oauthUsers: { 'sam@example.test': { password: 'cloud-password-77' } }
  });
  process.env.KEA_KEYCHECK_FAKE = site.base;
  process.env.KEA_CONNECT_FAKE_SITE = site.base;
  const R = (p) => require(path.join(repo, p));
  const tools = R('electron/core/tools/index.cjs');
  tools._test.addBuiltins();
  const flow = R('electron/core/connect/connectFlow.cjs');
  const agent = R('electron/core/connect/connectAgent.cjs');
  const browser = R('electron/core/logins/keaBrowser.cjs');
  const creds = R('electron/core/connect/credentials.cjs');
  const standIn = require('./standinEngine.cjs');
  agent._test.setDeps({ adapter: standIn, engine: () => ({ engine: 'stand-in', model: '', effort: '' }) });

  const win = () => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.isVisible()) || null;
  const js = (code) => win().webContents.executeJavaScript(code, true);
  let shotN = 0;
  async function shot(name) {
    if (!shotsDir || !win()) return;
    fs.mkdirSync(shotsDir, { recursive: true });
    await sleep(350);
    if (!win()) return;
    const img = await win().webContents.capturePage();
    fs.writeFileSync(path.join(shotsDir, `${String(++shotN).padStart(2, '0')}-${name}.png`), img.toPNG());
  }
  const transcript = () => (fs.existsSync(process.env.CONNECT_TRANSCRIPT) ? fs.readFileSync(process.env.CONNECT_TRANSCRIPT, 'utf8') : '');
  const signOut = () => session.fromPartition(browser.PART).clearStorageData({ storages: ['cookies'] });

  /**
   * One connect, with this file as the person. `does`: what the person does for each thing Kea waits on
   * ({ signin: 'signup' | 'type' | 'shut', … }). → the result, the lines, what was waited on.
   */
  async function run(input, does = {}, o = {}) {
    const id = `run-${Date.now()}`;
    const lines = [];
    const waited = [];
    let busy = Promise.resolve();
    const act = async (text) => {
      await sleep(900); // (Kea's line and outline are drawn; the person reads them.)
      const line = win() ? await js(`(() => { const k = document.querySelector('kea-line'); return k ? { kind: k.getAttribute('data-kea-line'), text: k.innerText, button: (k.querySelector('[data-kea-choice]') || {}).innerText || '' } : null })()`).catch(() => null) : null;
      const outlined = win() ? await js(`(() => { const e = document.querySelector('[data-kea-outline]'); return e ? (e.tagName + ':' + (e.id || e.name || e.className || e.innerText || '')).slice(0, 60) : '' })()`).catch(() => '') : '';
      waited.push({ text, line, outlined, title: win() ? win().getTitle() : '' });
      if (/sign in to/.test(text)) {
        await shot('sign-in-handed-over');
        if (does.signin === 'signup') return js(`document.querySelector('[data-kea-choice]').click()`);
        if (does.signin === 'shut') return win().close();
        if (does.signin === 'type') return js(`(() => { const set = (id, v) => { const e = document.getElementById(id); e.focus(); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }; set('email', 'pat@example.test'); set('password', 'pat-own-password-1'); document.querySelector('button[type=submit]').click(); })()`);
      }
      if (/code/.test(text)) {
        await shot('code-handed-over');
        return js(`(() => { const e = document.getElementById('code'); e.value = ${JSON.stringify(site.state.codes[EMAIL] || '')}; e.form.requestSubmit(); })()`);
      }
      if (/human/.test(text)) {
        await shot('check-handed-over');
        const frame = win().webContents.mainFrame.frames.find((f) => /human-frame/.test(f.url));
        return frame.executeJavaScript(`document.getElementById('human').click()`, true);
      }
      if (/press Allow/.test(text)) {
        await shot('allow-outlined');
        if (does.allow === 'no') return js(`[...document.querySelectorAll('button')].find((b) => b.innerText === 'Cancel').click()`);
        return js(`[...document.querySelectorAll('button')].find((b) => b.innerText === 'Allow').click()`);
      }
    };
    const emit = (ev) => {
      if (ev.type === 'ask') {
        lines.push(`ask: ${ev.question}`);
        return setTimeout(() => flow.answer(id, ev.ask, does.email === undefined ? EMAIL : does.email), 200);
      }
      lines.push(`${ev.type}: ${ev.text}`);
      if (process.env.CONNECT_DEBUG) process.stderr.write(`${ev.type}: ${ev.text}\n`);
      if (ev.type === 'waiting' && !/which email/.test(ev.text)) busy = busy.then(() => act(ev.text)).catch((e) => lines.push(`person: ${e.message}`));
      else if (/Looking at|Saving the key|Making your/.test(ev.text)) busy = busy.then(() => shot(ev.text.replace(/[^a-z]+/gi, '-').toLowerCase().slice(0, 30)));
      if (o.stopAt && o.stopAt.test(ev.text)) setTimeout(() => flow.stop(id), 50);
    };
    const t0 = Date.now();
    const result = await (o.start ? o.start(emit) : flow.connect(input, { id, emit, anyEngine: !o.includedAi, ...(o.includedAi ? { engine: () => ({ engine: 'kea-account' }) } : {}) }));
    await busy;
    return { result, lines, waited, ms: Date.now() - t0, windows: BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).length };
  }
  const store = () => creds._test.main();
  const secretNamed = (name) => {
    const c = store().list().find((x) => x.name === name);
    return c ? store().secretOf(c.id) : null;
  };

  try {
    if (on('signup')) {
      const r = await run({ service: 'elevenlabs', why: 'for the voice-over step' }, { signin: 'signup' });
      const t = transcript();
      const user = site.state.users[EMAIL] || {};
      const key = (site.state.keys[0] || {}).key || '';
      const vault = browser.logins();
      const mem = R('electron/core/vault/index.cjs').get().vault.memory.read('site', '127.0.0.1');
      const startLine = JSON.parse(t.split('\n')[0]);
      out({
        scenario: 'signup',
        ...r,
        account: { made: !!user.verified && !!user.human, name: user.name },
        vault: vault.list(),
        vaultMatchesSite: !!user.password && (vault.secretFor('127.0.0.1') || {}).password === user.password,
        passwordLength: (user.password || '').length,
        savedKeyIsTheSitesKey: !!key && JSON.stringify(secretNamed('ElevenLabs key')) === JSON.stringify(key),
        connections: store().list().map((c) => ({ name: c.name, kind: c.kind, hosts: c.allowedHosts })),
        engineSawPassword: !!user.password && t.includes(user.password),
        engineSawKey: !!key && t.includes(key),
        engineSawCode: t.includes(site.state.codes[EMAIL]),
        spec: { tools: startLine.tools, web: startLine.web, feature: startLine.tags?.feature, callFeature: startLine.tags?.call?.feature, offered: startLine.offered, chat: /^connect:/.test(startLine.chat) },
        calls: t.split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.type === 'tool').map((l) => `${l.tool}${l.ok ? '' : ' (refused)'}`),
        memory: { body: mem.body, urls: mem.urls },
        memoryHasSecret: !!key && JSON.stringify(mem).includes(key),
        hits: site.state.hits.map((h) => `${h.what}${h.ok === false ? ':no' : ''}`)
      });

      // Signed out; connect again: Kea signs in from the vault by itself.
      fs.writeFileSync(process.env.CONNECT_TRANSCRIPT, '');
      await signOut();
      const before = site.state.keys.length;
      const r2 = await run({ service: 'elevenlabs', again: true });
      const t2 = transcript();
      const key2 = (site.state.keys[site.state.keys.length - 1] || {}).key || '';
      const already = await flow.connect({ service: 'ElevenLabs' }, { anyEngine: true });
      out({
        scenario: 'signin',
        ...r2,
        newKey: site.state.keys.length === before + 1,
        savedKeyIsTheNewKey: !!key2 && key2 !== key && JSON.stringify(secretNamed('ElevenLabs key')) === JSON.stringify(key2),
        connections: store().list().length,
        engineSawPassword: t2.includes(user.password),
        engineSawKey: t2.includes(key2),
        memoryUsed: /Kea’s notes about this site from before/.test(JSON.parse(t2.split('\n')[0]).system),
        calls: t2.split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.type === 'tool').map((l) => l.tool),
        already
      });
    }

    if (on('typed')) {
      const r = await run({ service: 'elevenlabs' }, { signin: 'type' });
      const t = transcript();
      const key = (site.state.keys[0] || {}).key || '';
      out({
        scenario: 'typed',
        ...r,
        vault: browser.logins().list(),
        vaultHasTyped: (browser.logins().secretFor('127.0.0.1') || {}).password === 'pat-own-password-1',
        engineSawPassword: t.includes('pat-own-password-1'),
        engineSawKey: !!key && t.includes(key),
        saved: !!key && JSON.stringify(secretNamed('ElevenLabs key')) === JSON.stringify(key)
      });
    }

    if (on('paid')) {
      site.state.users['pat@example.test'] = { name: 'Pat', password: 'pat-own-password-1', verified: true, human: true };
      browser.logins().save('127.0.0.1', 'pat@example.test', 'pat-own-password-1');
      process.env.CONNECT_SCRIPT = 'paid';
      const r = await run({ service: 'elevenlabs' });
      out({ scenario: 'paid', ...r, upgraded: site.state.hits.some((h) => h.what === 'upgrade'), connections: store().list().length });
      process.env.CONNECT_SCRIPT = '';
      // The person shuts the window while Kea waits for them.
      browser.logins().remove('127.0.0.1');
      await signOut();
      const shut = await run({ service: 'elevenlabs' }, { signin: 'shut' });
      out({ scenario: 'shut', ...shut });
      // Stop, from the Connect line.
      const stopped = await run({ service: 'elevenlabs' }, {}, { stopAt: /Looking at/ });
      out({ scenario: 'stop', ...stopped });
    }

    if (on('ownai')) {
      const r = await run({ service: 'elevenlabs' }, {}, { includedAi: true });
      const unknown = await flow.connect({ service: 'Frobnicator' }, { anyEngine: true });
      out({ scenario: 'ownai', ...r, unknown });
    }

    if (on('oauth')) {
      const oauth = R('electron/core/connect/oauth.cjs');
      const setup = { preset: 'custom', authUrl: `${site.base}/oauth/authorize`, tokenUrl: `${site.base}/oauth/token`, clientId: 'kea-test', clientSecret: '', builtIn: false, scopes: 'files', redirectHost: '127.0.0.1', tokenAuth: 'body', scopeInToken: false, extra: {} };
      browser.logins().save('127.0.0.1', 'sam@example.test', 'cloud-password-77');
      const signIn = (emit) => flow.withSignIn('Fake Cloud', emit, (open) => oauth.signIn(setup, { open, timeoutMs: 60_000 })).then((tokens) => ({ ok: true, saved: store().saveOAuth({ name: 'Fake Cloud', allowedHosts: ['127.0.0.1'], setup, tokens }).name, hasToken: !!tokens.accessToken }), (e) => ({ ok: false, error: e.message }));
      const r = await run(null, {}, { start: signIn });
      out({ scenario: 'oauth', ...r, hits: site.state.hits.map((h) => `${h.what}${h.ok === false ? ':no' : ''}`), connections: store().list().map((c) => ({ name: c.name, kind: c.kind })), tokenWorks: site.state.tokens.length === 1 });
      // The person presses Cancel instead: plain words, nothing saved.
      const no = await run(null, { allow: 'no' }, { start: signIn });
      out({ scenario: 'oauth-denied', ...no, connections: store().list().length });
      // The person shuts the window: the sign-in ends at once, not after its five minutes.
      const shut = await run(null, {}, { start: (emit) => signIn((ev) => (emit({ ...ev, type: ev.type === 'waiting' ? 'line' : ev.type }), ev.type === 'waiting' && setTimeout(() => win() && win().close(), 600))) });
      out({ scenario: 'oauth-shut', ...shut });
    }
  } catch (e) {
    out({ scenario: 'error', error: String((e && e.stack) || e) });
  }
  await site.close();
  for (const w of BrowserWindow.getAllWindows()) w.destroy();
  try {
    fs.rmSync(userData, { recursive: true, force: true });
  } catch {}
  app.exit(0);
});
