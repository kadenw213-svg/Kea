// Runs in Electron (not plain Node): the connect flow against the local stand-in service (fakeService.cjs), in real
// Kea browser windows, with the stand-in engine (standinEngine.cjs, no AI) and this file playing the person for the
// few things only a person does (a code, the "prove you're human" check, Allow). One JSON line per scenario
// ("@@ {...}"). Used by test/connect/connect-electron.test.mjs:
//   node_modules\electron\dist\electron.exe test\connect\fixtures\connectElectron.cjs <scenario …>
// Scenarios:
//   signup   no account, no saved sign-in: Kea makes the account (asks only for the email), reads the emailed code
//            from the person's mailbox itself (the stand-in mailbox, /debug/mail), the person does the check, Kea
//            makes the key and saves it. Then `signin`: signed out, connect again; Kea signs in from the vault by
//            itself and makes a new key.
//   slow     the same sign-up with no mailbox Kea can read and a person slower than one wait: the code is theirs
//            to type, and every wait is asked again until it is done.
//   twostep  the Kea browser by itself (docs/contracts/stage15.md): an account made, the emailed code typed by Kea,
//            an authenticator set up and kept in the password store, then a sign-in with password and authenticator
//            code and nobody's help. Then `link`: a site that emails a link to confirm; Kea opens it.
//   pages    a page that stops answering (loaded again), a page that never arrives (asked for again), paying
//            refused, a small delete done, a big delete asked once, and read_site's page as text.
//   typed    an account the person has, not in the vault: they sign in once in the window; Kea keeps it.
//   paid     the engine tries the paid plan: refused; the run ends with plain words. Then the window is shut by the
//            person mid-run, and a run is stopped.
//   unknown  a service Kea doesn't know.
//   oauth    a sign-in provider's consent page in a Kea window: Kea signs in from the vault, the person presses Allow.
//   real     by hand only (never the suite): the sign-up with a real engine on this PC's signed-in account, against
//            this local site only. Spends a little of the person's own AI plan.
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
  // (No Kea window in this harness: the window's own tools are none.)
  tools.windowHost.request = async (kind) => (kind === 'list' ? { tools: [] } : { ok: false, text: 'There is no window here.' });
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
    // (A picture is only a picture: a window that can't be captured this moment never fails a scenario.)
    try {
      const img = await win().webContents.capturePage();
      fs.writeFileSync(path.join(shotsDir, `${String(++shotN).padStart(2, '0')}-${name}.png`), img.toPNG());
    } catch {}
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
    let lastWait = '';
    let heldAnswer = null;
    const acted = new Set();
    const act = async (text) => {
      await sleep(900 + (does.delay || 0)); // (Kea's line and outline are drawn; the person reads them.)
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
        const answer = () => flow.answer(id, ev.ask, does.email === undefined ? EMAIL : does.email);
        if (does.afterNotYet) return void (heldAnswer = answer);
        return setTimeout(answer, 200 + (does.delay || 0));
      }
      lines.push(`${ev.type}: ${ev.text}`);
      if (process.env.CONNECT_DEBUG) process.stderr.write(`${ev.type}: ${ev.text}\n`);
      // (The same wait said again, after a wait that came back "not yet": the person is already on it.)
      // (A person slower than one wait: they act only once the wait has come back "not yet", so every wait does, on any PC.)
      if (does.afterNotYet && ev.type === 'waiting' && ev.text === lastWait && (!acted.has(ev.text) || !/which email/.test(ev.text))) {
        acted.add(ev.text);
        if (/which email/.test(ev.text)) return heldAnswer && (heldAnswer(), (heldAnswer = null));
        busy = busy.then(() => act(ev.text)).catch((e) => lines.push(`person: ${e.message}`));
        return;
      }
      if (ev.type === 'waiting' && ev.text === lastWait) return;
      if (does.afterNotYet && ev.type === 'waiting') return void (lastWait = ev.text);
      if (ev.type === 'waiting') lastWait = ev.text;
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

  /** A control's number on a page, by its kind and name. */
  const ctl = (p, re) => (p.controls.find((c) => re.test(`[${c.kind}] ${c.name}`)) || {}).n;
  const hitsNow = () => site.state.hits.map((h) => `${h.what}${h.ok === false ? ':no' : ''}`);
  try {
    if (on('twostep')) {
      process.env.KEA_FAKE_MAIL_CODES = `${site.base}/debug/mail`;
      const root = `${site.base}/site/brightwave`;
      // Everything a read gave back: what an AI working the browser would have been handed.
      const seen = [];
      const see = (x) => (seen.push(JSON.stringify(x)), x);
      let p = see(await browser.open(`${root}/signup`));
      const tab = p.tab;
      const up = see(await browser.signUp(tab, EMAIL));
      see(await browser.type(tab, ctl(p, /Your name/), 'Sam Rivera'));
      see(await browser.click(tab, ctl(p, /checkbox/)));
      p = see(await browser.click(tab, 'Create account')).page;
      const codePage = p.code;
      const v = see(await browser.verify(tab, 'code', { maxMs: 20_000 }));
      const user = site.state.users[EMAIL];
      user.human = true; // (The check is the person's: the connect scenarios show that hand-over.)
      p = see(await browser.open(`${root}/security`, tab));
      const setupShown = /Setup key/.test(p.text);
      const setup = see(await browser.setUpTwoStep(tab));
      const kept = browser.logins().secretFor('127.0.0.1') || {};
      // Signed out: the password and the authenticator's code, by Kea alone.
      await signOut();
      p = see(await browser.open(`${root}/login`, tab));
      const back = see(await browser.signIn(tab));
      const all = seen.join('\n');
      out({
        scenario: 'twostep',
        filled: up.filled,
        codePage,
        verify: { done: v.done, how: v.how },
        verified: !!user.verified,
        setupShown,
        setup: { ok: setup.ok, filled: setup.filled, on: /Two-step sign-in is on/.test(setup.page.text) },
        list: browser.logins().list().map((l) => ({ site: l.site, username: l.username, made: !!l.made, twoStep: !!l.twoStep })),
        keptIsTheSites: !!user.totp && String(kept.totp || '').includes(user.totp),
        signedIn: back.signedIn,
        landed: back.page && back.page.title,
        canRead: browser.canReadCodes(),
        sawPassword: all.includes(user.password),
        sawSecret: all.includes(user.totp) || all.includes(user.totp.match(/.{4}/g).join(' ')),
        sawCode: all.includes(site.state.codes[EMAIL]),
        hits: hitsNow()
      });

      // A site that emails a link instead of a code.
      const lroot = `${site.base}/site/linkco`;
      const mail2 = 'kit@example.test';
      p = await browser.open(`${lroot}/signup`, tab);
      await browser.signUp(tab, mail2);
      await browser.type(tab, ctl(p, /Your name/), 'Kit');
      await browser.click(tab, ctl(p, /checkbox/));
      p = (await browser.click(tab, 'Create account')).page;
      const before = { code: p.code, text: /We sent a link/.test(p.text) };
      const lv = await browser.verify(tab, 'link', { maxMs: 20_000 });
      // (The same email is never used twice.)
      const again = await browser.verify(tab, 'link', { maxMs: 1000 });
      out({ scenario: 'link', before, verify: { done: lv.done, how: lv.how }, verified: !!site.state.users[mail2].verified, again: again.done, sawLink: JSON.stringify([lv.page, again.page]).includes(site.state.users[mail2].token), hits: hitsNow().filter((h) => h.startsWith('confirm')) });
      browser.close(tab);
      delete process.env.KEA_FAKE_MAIL_CODES;
    }

    if (on('pages')) {
      const root = `${site.base}/site/brightwave`;
      // (After `twostep` in the same copy: its account's sign-in is put away first.)
      browser.logins().remove('127.0.0.1');
      await signOut();
      site.state.users['pat@example.test'] = { name: 'Pat', password: 'pat-own-password-1', verified: true, human: true };
      browser.logins().save('127.0.0.1', 'pat@example.test', 'pat-own-password-1');
      // A page that stops answering: its renderer is ended and the page loaded again.
      let t0 = Date.now();
      let p = await browser.open(`${root}/hang`);
      const tab = p.tab;
      await sleep(1500);
      p = await browser.read(tab);
      const hang = { text: (/Visit \d+/.exec(p.text) || [''])[0], visits: site.state.visits['hang:brightwave'], ms: Date.now() - t0 };
      // A page that never arrives: asked for once more.
      t0 = Date.now();
      p = await browser.open(`${root}/slow`, tab);
      const slow = { title: p.title, visits: site.state.visits['slow:brightwave'], ms: Date.now() - t0 };
      // Signed in from the store, then: paying is refused, a small delete is done, a big one asks once.
      await browser.open(`${root}/login`, tab);
      const signedIn = (await browser.signIn(tab)).signedIn;
      p = await browser.open(`${root}/dashboard`, tab);
      const pay = await browser.click(tab, ctl(p, /Subscribe to Pro/));
      p = await browser.open(`${root}/danger`, tab);
      const small = await browser.click(tab, 'Delete comment');
      p = await browser.open(`${root}/danger`, tab);
      const big = await browser.click(tab, 'Delete account');
      const notYet = hitsNow().includes('deleted-account');
      const bigYes = await browser.click(tab, 'Delete account', { approved: true });
      // The same through the AI's tools (the real registry and gate), as a chat's run has them.
      const asks = [];
      let answer = false;
      tools._test.setAsk(async (q) => (asks.push(q.what), answer));
      const T = (name, input) => tools.call({ tab: 'chat-1' }, name, input, { chat: 'chat-1' });
      const offered = (await tools.list({ tab: 'chat-1' })).map((r) => r.id).filter((i) => /^browser_|^read_site$/.test(i));
      // (A new profile runs on the AI included with the Kea account: the browser asks for the person's own AI.)
      const guarded = await T('browser_open', { url: `${root}/dashboard`, tab });
      R('electron/core/logins/browserTools.cjs')._test.setDeps({ engine: () => 'claude-code' });
      const tOpen = await T('browser_open', { url: `${root}/dashboard`, tab });
      const tPay = await T('browser_click', { tab, target: 'Subscribe to Pro' });
      await T('browser_open', { url: `${root}/danger`, tab });
      const tNo = await T('browser_click', { tab, target: 'Delete account' });
      const deletesBefore = site.state.hits.filter((h) => h.what === 'deleted-account').length;
      answer = true;
      const tYes = await T('browser_click', { tab, target: 'Delete account' });
      const tTabs = await T('browser_tabs', {});
      const tPw = await T('browser_type', { tab: (await browser.open(`${root}/logout`, tab), await browser.open(`${root}/login`, tab)).tab, target: 'Password', text: 'guess' });
      browser.close(tab);
      // read_site, through the real registry and gate: the page as text, marked as a page's words.
      const read = await tools.call({ tab: 'chat-1' }, 'read_site', { url: `${root}/orders`, want: 'my orders' }, { chat: 'chat-1' });
      out({
        scenario: 'pages',
        hang,
        slow,
        signedIn,
        pay: { refused: pay.refused, error: pay.error, upgraded: hitsNow().includes('upgrade') },
        small: { clicked: small.clicked, done: hitsNow().includes('deleted-comment'), asked: !!small.ask },
        big: { ask: big.ask && big.ask.what, doneBeforeYes: notYet, clicked: bigYes.clicked, done: hitsNow().includes('deleted-account') },
        read: { ok: read.ok, text: read.text },
        tools: {
          offered,
          guarded: [guarded.ok, guarded.text.slice(0, 40)],
          open: tOpen.text.split('\n').slice(0, 2),
          pay: [tPay.ok, tPay.text],
          no: [tNo.ok, tNo.text],
          deletedOnNo: deletesBefore > 1,
          yes: [tYes.ok, tYes.text.split('\n')[0]],
          deletes: site.state.hits.filter((h) => h.what === 'deleted-account').length,
          asks,
          tabs: tTabs.text.replace(/127\.0\.0\.1:\d+/, 'site'),
          password: [tPw.ok, tPw.text]
        },
        outsideRead: tools.gate.outsideRead('chat-1'),
        windows: BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).length
      });
    }

    if (on('signup')) {
      // (The stand-in mailbox: the code the site emails is read by Kea itself.)
      process.env.KEA_FAKE_MAIL_CODES = `${site.base}/debug/mail`;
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

    if (on('slow')) {
      // A person who takes longer than one wait lasts: each wait comes back "not yet" and is asked again, and it
      // still ends connected (an engine ends a tool call that stays silent for five minutes).
      agent._test.setDeps({ adapter: standIn, engine: () => ({ engine: 'stand-in', model: '', effort: '' }), waitMs: 3000 });
      const r = await run({ service: 'elevenlabs' }, { signin: 'signup', afterNotYet: true });
      const t = transcript().split('\n').filter(Boolean).map((l) => JSON.parse(l));
      out({ scenario: 'slow', result: r.result, waits: r.lines.filter((l) => l.startsWith('waiting:')).length, asks: r.lines.filter((l) => l.startsWith('ask:')).length, notYet: t.filter((l) => l.type === 'tool' && /hasn’t done it yet/.test(l.text)).map((l) => l.tool), failedCalls: t.filter((l) => l.type === 'tool' && !l.ok).length, windows: r.windows });
      agent._test.setDeps({ adapter: standIn, engine: () => ({ engine: 'stand-in', model: '', effort: '' }) });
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

    if (on('unknown')) {
      const unknown = await flow.connect({ service: 'Frobnicator' }, { anyEngine: true });
      out({ scenario: 'unknown', unknown });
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

    if (on('real')) {
      // By hand only, never the suite: the same sign-up, with a real engine on the account signed in on this PC
      // (CONNECT_REAL_ENGINE, default claude-code), against this local stand-in site only. It spends a little of
      // the person's own AI plan. Everything the engine was sent and everything it sent is kept and searched.
      const real = R('electron/core/engine/adapter.cjs');
      const choice = { engine: process.env.CONNECT_REAL_ENGINE || 'claude-code', model: process.env.CONNECT_REAL_MODEL || '', effort: process.env.CONNECT_REAL_EFFORT || 'medium' };
      const seen = [];
      let outcome = null;
      agent._test.setDeps({
        engine: () => choice,
        adapter: {
          start(spec) {
            seen.push(JSON.stringify({ system: spec.system, content: spec.content }));
            const run = real.start(spec);
            run.on((ev) => seen.push(JSON.stringify(ev)));
            run.done.then((o) => (outcome = o));
            return run;
          }
        }
      });
      const r = await run({ service: 'elevenlabs', why: 'a check' }, { signin: 'signup' });
      const t = seen.join('\n');
      const user = site.state.users[EMAIL] || {};
      const key = (site.state.keys[site.state.keys.length - 1] || {}).key || '';
      const events = seen.slice(1).map((l) => JSON.parse(l));
      out({
        scenario: 'real',
        engine: choice,
        result: r.result,
        lines: r.lines,
        waited: r.waited.map((w) => w.text),
        ms: r.ms,
        account: { made: !!user.verified && !!user.human, name: user.name },
        vaultMatchesSite: !!user.password && (browser.logins().secretFor('127.0.0.1') || {}).password === user.password,
        savedKeyIsTheSitesKey: !!key && JSON.stringify(secretNamed('ElevenLabs key')) === JSON.stringify(key),
        engineSawPassword: !!user.password && t.includes(user.password),
        engineSawKey: !!key && t.includes(key),
        engineSawCode: !!site.state.codes[EMAIL] && t.includes(site.state.codes[EMAIL]),
        tools: events.filter((e) => e.type === 'tool').map((e) => `${e.own ? 'own:' : ''}${e.name}`),
        refused: events.filter((e) => e.type === 'tool-result' && !e.ok).map((e) => String(e.text || '').slice(0, 160)),
        usage: outcome && outcome.usage,
        steps: outcome && outcome.steps,
        said: outcome && String(outcome.text || '').slice(0, 300),
        error: outcome && outcome.error,
        upgraded: site.state.hits.some((h) => h.what === 'upgrade'),
        memory: R('electron/core/vault/index.cjs').get().vault.memory.read('site', '127.0.0.1').body,
        hits: site.state.hits.map((h) => `${h.what}${h.ok === false ? ':no' : ''}`)
      });
      try {
        R('electron/core/tools/server.cjs')._test.stopServer();
      } catch {}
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
