// Runs in Electron (not plain Node): Kea connecting an AI program (electron/core/engine/setup.cjs, through the one
// connect flow) with stand-ins for everything outside Kea. No real program, no real maker's site, no real account:
//   - the programs' downloads: test/engines/standins/downloads.cjs (Kea's real installer gets and checks them);
//   - the programs' own sign-in: test/engines/standins/fakeSignIn.cjs (it speaks as Claude Code and Codex do);
//   - the makers' sign-in pages and mailbox: test/connect/fixtures/fakeService.cjs (/vendor/…, /debug/mail);
//   - the AI that works the page: test/connect/fixtures/standinEngine.cjs (scripted, no AI).
// The real parts: install.cjs, setup.cjs, signIn.cjs, connectFlow.cjs, connectAgent.cjs, the tools and their gate,
// and the Kea browser in a real (hidden) window. One JSON line per scenario ("@@ {...}"). Used by
// test/engines/setup-electron.test.mjs:
//   node_modules\electron\dist\electron.exe test\engines\fixtures\setupElectron.cjs <scenario …>
// Scenarios:
//   claude   nothing installed, an Anthropic account on a paid plan, a mailbox Kea can read: Kea installs Claude
//            Code, signs in with the emailed code, presses Authorize and hands the page's code to the program.
//   codex    nothing installed, no ChatGPT account: the account is made with the person's email, and the sign-in
//            comes back to the program's own address on this PC.
//   plan     a free Anthropic account: everything is done, and the plan the program needs is offered with the
//            approval card ("Claude Code needs Claude Pro, $20/month. Set it up?"). The person approves (this file
//            plays them: a real press on a stand-in for Kea's window, a test card number): paid once at the
//            stand-in shop, the program is asked again, connected. Then the maker's own "needs a paid plan" page
//            during the sign-in: the engine tries the button (refused), reports the plan, and the person says no:
//            nothing is bought.
//   own      no mailbox Kea can read: the sign-in opens in the person's own browser (this file plays them).
//   stuck    the engine gives up on the page: the person gets the sign-in in their own browser instead.
//   again    already installed and signed in: nothing is downloaded and no sign-in starts.
'use strict';
const { app, BrowserWindow, net, session } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'kea-setup-'));
app.setPath('userData', userData);
process.env.KEA_SPACES_HOME = path.join(userData, 'spaces');
process.env.KEA_BROWSER_ALLOW_LOCAL = '1';
process.env.KEA_ENGINES_DIR = path.join(userData, 'engines');
process.env.CONNECT_TRANSCRIPT = path.join(userData, 'transcript.jsonl');
const repo = path.resolve(__dirname, '../../..');
const out = (o) => process.stdout.write(`@@ ${JSON.stringify(o)}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const EMAIL = 'sam@example.test';

app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const want = process.argv.slice(2).filter((a) => !a.startsWith('-') && !a.endsWith('.cjs'));
  const R = (p) => require(path.join(repo, p));
  try {
    fs.writeFileSync(path.join(userData, 'hub-account.json'), JSON.stringify({ email: EMAIL, name: 'Sam Rivera' }));
    const downloads = await R('test/engines/standins/downloads.cjs').start();
    const tools = R('electron/core/tools/index.cjs');
    tools._test.addBuiltins();
    tools.windowHost.request = async (kind) => (kind === 'list' ? { tools: [] } : { ok: false, text: 'There is no window here.' });
    const flow = R('electron/core/connect/connectFlow.cjs');
    const agent = R('electron/core/connect/connectAgent.cjs');
    const browser = R('electron/core/logins/keaBrowser.cjs');
    const setup = R('electron/core/engine/setup.cjs');
    const I = R('electron/core/engine/install.cjs');
    const standIn = R('test/connect/fixtures/standinEngine.cjs');
    agent._test.setDeps({ adapter: standIn, engine: () => ({ engine: 'stand-in', model: '', effort: '' }) });
    // Paying: a stand-in for Kea's own window, the person's real press on it, and a test card (fake money: the card
    // networks' published number for tests; the shop is test/connect/fixtures/fakeService.cjs).
    const checkout = R('electron/core/logins/checkout.cjs');
    const CARD = { number: '4242424242424242', exp: '12/30', cvc: '737', name: 'Sam Rivera', address: { line1: '1 Test Street', city: 'Testville', region: 'CA', postal: '90210', country: 'United States' } };
    let keaWin = null;
    const does = { buy: 'yes' };
    const approve = async (id, lines) => {
      try {
        await sleep(400);
        if (does.buy !== 'yes') return void (await checkout.main().decide(id, { approve: false }));
        // (Kea's page says where the card's Approve button is; here the test does, and the click is on it.)
        checkout._test.target(id, { x: 10, y: 10, w: 60, h: 40, focused: false });
        for (const type of ['mouseDown', 'mouseUp']) keaWin.webContents.sendInputEvent({ type, x: 30, y: 30, button: 'left', clickCount: 1 });
        await sleep(120);
        const card = browser.logins().cards.list()[0] || browser.logins().cards.save(CARD);
        await checkout.main().decide(id, { approve: true, card: card.id, cvc: CARD.cvc });
      } catch (e) {
        lines.push(`person: ${e.message}`);
      }
    };
    const emitTo = (lines, seen) => (ev) => {
      if (ev.type !== 'purchase') return void lines.push(`${ev.type}: ${ev.text}`);
      const c = checkout.main().view(ev.id);
      lines.push(`purchase: ${JSON.stringify(c && { vendor: c.vendor, item: c.item, price: c.price, every: c.every })}`);
      if (!seen.has(ev.id)) (seen.add(ev.id), void approve(ev.id, lines));
    };

    for (const name of want) {
      const site = await R('test/connect/fixtures/fakeService.cjs').start({
        vendorUsers: name === 'claude' || name === 'own' || name === 'stuck' || name === 'again' ? { [EMAIL]: { plan: 'pro' } } : name === 'plan' ? { [EMAIL]: { plan: 'free' } } : {}
      });
      process.env.KEA_CONNECT_FAKE_SITE = site.base;
      if (name === 'own') delete process.env.KEA_FAKE_MAIL_CODES;
      else process.env.KEA_FAKE_MAIL_CODES = `${site.base}/debug/mail`;
      process.env.CONNECT_SCRIPT = name === 'stuck' ? 'stuck' : '';
      fs.rmSync(process.env.CONNECT_TRANSCRIPT, { force: true });
      fs.rmSync(process.env.KEA_ENGINES_DIR, { recursive: true, force: true });
      await session.fromPartition(browser.PART).clearStorageData({ storages: ['cookies'] });
      const id = name === 'codex' ? 'codex' : 'claude-code';
      const who = id === 'codex' ? 'codex' : 'claude';
      const stateFile = path.join(userData, `${name}-signin.json`);
      const openedFile = path.join(userData, `${name}-opened.txt`);
      const signedIn = () => {
        try {
          return JSON.parse(fs.readFileSync(stateFile, 'utf8'));
        } catch {
          return { loggedIn: false };
        }
      };
      if (name === 'again') fs.writeFileSync(stateFile, JSON.stringify({ loggedIn: true, email: EMAIL, plan: 'pro' }));
      // Kea's real installer, pointed at the stand-in downloads, in this scenario's own engines folder.
      const inst = I.create({ dir: process.env.KEA_ENGINES_DIR, sources: downloads.sources, allowLocal: true, fetch: (u, o) => fetch(u, o), run: async () => ({ code: 0, out: '9.9.9' }), tries: 2, wait: 10 });
      const outside = [];
      let visible = 0;
      const watch = setInterval(() => (visible = Math.max(visible, BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && w.isVisible()).length)), 100);
      setup._test.setDeps({
        install: { ...I, ...inst },
        // (The installed file is the stand-in download: what Kea starts for the sign-in is the stand-in program.)
        program: async () => (inst.own(id) || name === 'again' ? { cmd: [process.execPath, path.join(repo, 'test/engines/standins/fakeSignIn.cjs'), who], env: { ELECTRON_RUN_AS_NODE: '1', FAKE_VENDOR: site.base, FAKE_STATE: stateFile, FAKE_OPENED: openedFile } } : null),
        // (The program asks its maker which plan the account is on: the stand-in maker's own record, once signed in.)
        status: async (e = id) => (e !== id ? { installed: false, loggedIn: false } : { installed: true, loggedIn: !!signedIn().loggedIn, account: signedIn().email || '', plan: signedIn().loggedIn ? (site.state.vendorUsers[signedIn().email] || {}).plan || signedIn().plan || '' : '' }),
        planWait: 200,
        chosen: () => ({ engine: 'kea-account', model: '', effort: 'medium' }),
        account: () => ({ email: EMAIL, name: 'Sam Rivera', signedIn: true }),
        // The person's own browser, played here: they are signed in to the maker there already, and press Authorize.
        openOutside: async (u) => void outside.push(u)
      });
      const person = (async () => {
        if (name !== 'own' && name !== 'stuck') return;
        // (Claude Code opens the person's browser itself: the stand-in writes down what it would have opened.)
        let url = '';
        for (let i = 0; i < 300 && !url; i++) {
          await sleep(100);
          url = outside[0] || (fs.existsSync(openedFile) ? fs.readFileSync(openedFile, 'utf8') : '');
        }
        if (!url) return;
        const jar = {};
        const step = async (u, init = {}) => {
          const r = await fetch(u, { redirect: 'manual', ...init, headers: { ...(init.headers || {}), cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ') } });
          for (const c of r.headers.getSetCookie()) jar[c.split('=')[0]] = c.split(';')[0].split('=').slice(1).join('=');
          return r.status >= 300 && r.status < 400 ? step(new URL(r.headers.get('location'), u).href) : { url: u, text: await r.text() };
        };
        const form = (o) => ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(o).toString() });
        let p = await step(url);
        if (/Sign in to/.test(p.text)) p = await step(p.url, form({ email: EMAIL }));
        if (/Check your email/.test(p.text)) p = await step(p.url, form({ code: site.state.codes[EMAIL] }));
        if (/wants to use your/.test(p.text)) await step(p.url, form({}));
      })();

      const lines = [];
      const t0 = Date.now();
      if (name === 'plan') {
        keaWin = new BrowserWindow({ show: false, width: 420, height: 300 });
        await keaWin.loadURL('about:blank');
        checkout.register({ getWindow: () => keaWin });
        site.state.price = 2000;
      }
      const result = await flow.connect({ engine: id }, { id: `run-${name}`, emit: emitTo(lines, new Set()) });
      await person;
      clearInterval(watch);
      const transcript = fs.existsSync(process.env.CONNECT_TRANSCRIPT) ? fs.readFileSync(process.env.CONNECT_TRANSCRIPT, 'utf8') : '';
      const starts = transcript.split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.type === 'start');
      const row = {
        scenario: name,
        result,
        lines: lines.map((l) => l.replace(/ \(\d+%\)$/, '')).filter((l, i, a) => l !== a[i - 1]),
        installed: (inst.own(id) || {}).version || '',
        downloads: downloads.hits.filter((h) => /\.(exe|gz|tgz)$/.test(h.url)).length,
        signedIn: signedIn(),
        hits: site.state.hits.map((h) => `${h.what}${h.ok === false ? ':no' : ''}`),
        accountMade: !!(site.state.vendorUsers[EMAIL] || {}).made,
        outside: outside.length + (fs.existsSync(openedFile) ? 1 : 0),
        visible: name === 'plan' ? undefined : visible,
        tools: transcript.split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.type === 'tool').map((l) => l.tool),
        feature: starts.map((s) => s.tags && s.tags.feature),
        engine: starts.map((s) => s.engine),
        // What the engine was handed: never the emailed code, never the code for the program.
        sawMailCode: !!site.state.codes[EMAIL] && transcript.includes(site.state.codes[EMAIL]),
        sawProgramCode: /[0-9a-f]{32}#[0-9a-f]{32}/.test(transcript),
        ms: Date.now() - t0
      };
      downloads.hits.length = 0;

      if (name === 'plan') {
        const pay = site.state.payments[0] || {};
        out({ ...row, payments: site.state.payments.length, paidWith: { number: pay.number === CARD.number, cents: pay.cents, shown: pay.shown }, sawCard: transcript.includes(CARD.number) || /\b737\b/.test(transcript), offered: starts.map((s) => s.first) });
        // The maker's own page says a plan is needed; the engine tries its button first. This time the person says no.
        does.buy = 'no';
        site.state.vendorUsers[EMAIL].plan = 'free';
        site.state.vendorPlanPage = true;
        process.env.CONNECT_SCRIPT = 'paid';
        fs.rmSync(process.env.CONNECT_TRANSCRIPT, { force: true });
        fs.rmSync(stateFile, { force: true });
        await session.fromPartition(browser.PART).clearStorageData({ storages: ['cookies'] });
        const lines2 = [];
        const r2 = await flow.connect({ engine: id }, { id: 'run-plan-page', emit: emitTo(lines2, new Set()) });
        const t2 = fs.readFileSync(process.env.CONNECT_TRANSCRIPT, 'utf8');
        out({ scenario: 'planPage', result: r2, lines: lines2, payments: site.state.payments.length, hits: site.state.hits.map((h) => h.what), refused: /Not clicked: that pays, buys or subscribes, and Kea pays only after the person approves the purchase\. If the account needs a paid plan, call connect_needs_plan/.test(t2), tools: t2.split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.type === 'tool').map((l) => l.tool) });
      } else out(row);
      setup._test.setDeps(null);
      await site.close();
    }
    await downloads.close();
  } catch (e) {
    out({ scenario: 'error', error: String((e && e.stack) || e) });
  }
  for (const w of BrowserWindow.getAllWindows()) w.destroy();
  try {
    fs.rmSync(userData, { recursive: true, force: true, maxRetries: 3 });
  } catch {}
  app.exit(0);
});
void net;
